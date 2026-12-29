"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { db, auth } from "@/lib/firebase";
import { collection, query, orderBy, getDocs, where, limit } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { DEFAULT_PAGE_SIZE } from "@/lib/firestoreQuery";
import { ArrowLeft, FileText, Eye, X, Loader2, Shield, Search } from "lucide-react";

interface Dokumen {
  id: string;
  nama: string;
  url: string;
  createdAt?: { toDate: () => Date } | Date | null;
  // Struktur akses dokumen (sama dengan admin/informasi/dokumen)
  akses?: "privat" | "umum";
  targetTipe?: "siswa" | "guru";
  cabang?: string;
  kelas?: string;
  siswaId?: string;
  siswaNama?: string;
  guruId?: string;
  guruNama?: string;
}

// Sentinel yang dipakai halaman admin saat menyimpan pilihan "Semua ..."
const SEMUA_CABANG = "__SEMUA_CABANG__";
const SEMUA_KELAS = "__SEMUA_KELAS__";
const SEMUA_SISWA = "__SEMUA_SISWA__";
const SEMUA_GURU = "__SEMUA_GURU__";

/**
 * Cek apakah dokumen boleh dilihat oleh user (staff/guru/siswa).
 *
 * Aturan:
 * - Admin & Direktur: boleh semua (privat maupun umum).
 * - Selain itu, dokumen privat -> TIDAK boleh.
 * - Kepala Sekolah: boleh seluruh dokumen umum di cabangnya.
 * - Staff/guru (selain KS): dokumen umum target GURU -> boleh bila:
 *     * target Semua Cabang + Semua Guru,
 *     * target cabang user + Semua Guru,
 *     * target dirinya (guruId == id user) di cabang mana pun.
 * - Siswa: dokumen umum target SISWA -> boleh bila:
 *     * target dirinya (siswaId == id siswa) di cabang/kelas mana pun,
 *     * Semua Cabang + Semua Kelas + Semua Siswa,
 *     * Cabang siswa + Semua Kelas + Semua Siswa,
 *     * Cabang siswa + Kelas siswa + Semua Siswa.
 */
interface UserInfo {
  id?: string;
  nama?: string;
  role?: string;
  cabang?: string;
  kelas?: string;
  email?: string;
}

function bolehLihatDokumen(doc: Dokumen, user: UserInfo | null): boolean {
  const role = user?.role;

  // Admin & Direktur melihat semua dokumen (termasuk privat)
  if (role === "Admin" || role === "Direktur") return true;

  // User non Admin/Direktur tidak boleh melihat dokumen privat
  if (doc.akses === "privat") return false;

  // Data lama tanpa field akses: tidak ada aturan target -> tidak tampil
  if (doc.akses !== "umum") return false;

  const userCabang = user?.cabang || "";
  const userId = user?.id || "";
  const isAllCabang = doc.cabang === SEMUA_CABANG;
  const isCabangMatch = !!userCabang && doc.cabang === userCabang;

  // Kepala Sekolah: boleh melihat SEMUA dokumen umum di cabangnya sendiri
  // (baik target siswa maupun guru, termasuk siswa/kelas tertentu).
  if (role === "Kepala Sekolah" && isCabangMatch) return true;

  // === Aturan untuk SISWA ===
  if (role === "Siswa") {
    if (doc.targetTipe !== "siswa") return false;

    const userKelas = user?.kelas || "";
    const isSemuaSiswa = doc.siswaId === SEMUA_SISWA || doc.siswaNama === "Semua Siswa" || !doc.siswaId;
    const isSemuaKelas = doc.kelas === SEMUA_KELAS;
    const isKelasMatch = !!userKelas && doc.kelas === userKelas;

    // 1. Ditujukan untuk dirinya sendiri (di cabang/kelas mana pun)
    if (doc.siswaId && userId && doc.siswaId === userId) return true;
    if (!doc.siswaId && doc.siswaNama && user?.nama && doc.siswaNama === user.nama) return true;

    // 2. Semua Cabang + Semua Kelas + Semua Siswa
    if (isAllCabang && isSemuaKelas && isSemuaSiswa) return true;

    // 3. Cabang siswa + Semua Kelas + Semua Siswa
    if (isCabangMatch && isSemuaKelas && isSemuaSiswa) return true;

    // 4. Cabang siswa + Kelas siswa + Semua Siswa
    if (isCabangMatch && isKelasMatch && isSemuaSiswa) return true;

    return false;
  }

  // === Aturan untuk staff/guru (selain Admin, Direktur, KS) ===
  // Dokumen umum untuk siswa tidak relevan di halaman staff/guru
  if (doc.targetTipe !== "guru") return false;

  // 1. Dokumen ditujukan untuk dirinya sendiri (di cabang mana pun)
  if (doc.guruId && userId && doc.guruId === userId) return true;
  // Fallback: cocokkan nama (data lama yang mungkin belum punya guruId)
  if (!doc.guruId && doc.guruNama && user?.nama && doc.guruNama === user.nama) return true;

  // 2. Semua cabang + semua guru
  if (isAllCabang && (doc.guruId === SEMUA_GURU || doc.guruNama === "Semua Guru" || !doc.guruId)) {
    return true;
  }

  // 3. Cabang user + semua guru
  if (isCabangMatch && (doc.guruId === SEMUA_GURU || doc.guruNama === "Semua Guru" || !doc.guruId)) {
    return true;
  }

  return false;
}

export default function GuruDokumenPage() {
  const router = useRouter();
  const [dokumenList, setDokumenList] = useState<Dokumen[]>([]);
  const [loading, setLoading] = useState(true);
  const [userData, setUserData] = useState<UserInfo | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  
  // Modal View State
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [selectedDocUrl, setSelectedDocUrl] = useState("");
  const [selectedDocName, setSelectedDocName] = useState("");

  // 1. Cek Auth & Role
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        router.push("/login");
        return;
      }

      try {
        // Cek data user di collection 'guru' (untuk Guru, KS, Direktur, Yayasan)
        const qGuru = query(collection(db, "guru"), where("email", "==", currentUser.email));
        const snapGuru = await getDocs(qGuru);

        if (!snapGuru.empty) {
          // Sertakan id dokumen guru agar bisa dicocokkan dengan guruId pada dokumen
          const guruData = snapGuru.docs[0].data();
          const guruId = snapGuru.docs[0].id;
          setUserData({ ...guruData, id: guruId });
        } else {
          // Jika tidak ada di guru, cek di siswa untuk memastikan role
          const qSiswa = query(collection(db, "siswa"), where("email", "==", currentUser.email));
          const snapSiswa = await getDocs(qSiswa);
          if (!snapSiswa.empty) {
            const siswaData = snapSiswa.docs[0].data();
            const siswaId = snapSiswa.docs[0].id;
            setUserData({
              ...siswaData,
              id: siswaId,
              role: siswaData.role || "Siswa",
            });
          } else {
             setUserData({ role: "Unknown" });
          }
        }
      } catch (error) {
        console.error("Error fetching user:", error);
      }
    });
    return () => unsubscribe();
  }, [router]);

  // 2. Fetch Dokumen (berlaku untuk semua role; filter visibilitas di sisi klien)
  useEffect(() => {
    if (!userData) return;

    const fetchDokumen = async () => {
      try {
        const q = query(collection(db, "dokumen_sekolah"), orderBy("createdAt", "desc"), limit(DEFAULT_PAGE_SIZE));
        const snapshot = await getDocs(q);
        const data = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        })) as Dokumen[];
        // Hanya tampilkan dokumen yang boleh dilihat akun ini
        setDokumenList(data.filter((d) => bolehLihatDokumen(d, userData)));
      } catch (error) {
        console.error("Error fetching documents:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchDokumen();
  }, [userData]);

  const handleView = (doc: Dokumen) => {
    setSelectedDocUrl(doc.url);
    setSelectedDocName(doc.nama);
    setIsViewModalOpen(true);
  };

  const formatDate = (timestamp: Dokumen["createdAt"]) => {
    if (!timestamp) return "-";
    const date =
      typeof timestamp === "object" && timestamp !== null && "toDate" in timestamp
        ? timestamp.toDate()
        : new Date(timestamp as Date);
    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date);
  };

  const filteredDokumen = dokumenList.filter((doc) =>
    doc.nama.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="w-8 h-8 animate-spin text-[#581c87]" />
      </div>
    );
  }

  // Tampilan Akses Ditolak hanya untuk user yang role-nya tidak dikenali
  if (userData?.role === "Unknown") {
    return (
      <div className="min-h-screen bg-gray-50 flex justify-center items-center p-4">
        <div className="bg-white p-8 rounded-xl shadow-lg text-center max-w-sm">
          <Shield className="w-16 h-16 text-red-500 mx-auto mb-4" />
          <h2 className="text-xl font-bold text-gray-800 mb-2">Akses Ditolak</h2>
          <p className="text-gray-600 mb-6">Halaman ini hanya dapat diakses oleh Pengguna Sekolah yang terdaftar.</p>
          <button onClick={() => router.push("/")} className="bg-[#581c87] text-white px-6 py-2 rounded-lg hover:bg-[#45156b] transition">
            Kembali ke Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex justify-center">
      <div className="w-full max-w-lg bg-white min-h-screen shadow-xl flex flex-col">
        {/* Header */}
        <header className="bg-white p-4 shadow-sm sticky top-0 z-10 flex items-center gap-3">
          <button onClick={() => router.push("/?tab=home")} className="p-2 hover:bg-gray-100 rounded-full transition">
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <div>
            <h1 className="text-lg font-bold text-gray-800">Dokumen Sekolah</h1>
            <p className="text-xs text-gray-500">Arsip dan panduan akademik</p>
          </div>
        </header>

        {/* Search Bar */}
        <div className="px-4 pb-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Cari dokumen..."
              className="w-full pl-10 pr-4 py-2 border rounded-lg focus:ring-2 focus:ring-[#581c87] outline-none text-sm bg-gray-50"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
        </div>

        {/* Content List */}
        <div className="p-4 space-y-3 flex-1 overflow-y-auto">
          {filteredDokumen.length === 0 ? (
            <div className="text-center py-10 text-gray-500 italic">{searchTerm ? "Dokumen tidak ditemukan." : "Belum ada dokumen yang tersedia."}</div>
          ) : (
            filteredDokumen.map((doc) => (
              <div key={doc.id} className="bg-white border border-gray-100 rounded-xl p-4 shadow-sm flex items-center justify-between hover:shadow-md transition">
                <div className="flex items-center gap-3 overflow-hidden">
                  <div className="bg-red-50 p-2.5 rounded-lg text-red-600 shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-medium text-gray-800 truncate pr-2">{doc.nama}</h3>
                    <p className="text-xs text-gray-500">{formatDate(doc.createdAt)}</p>
                  </div>
                </div>
                <button onClick={() => handleView(doc)} className="p-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100 transition shrink-0" title="Lihat Dokumen">
                  <Eye className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Modal View PDF */}
        {isViewModalOpen && (
          <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl h-[80vh] flex flex-col">
              <div className="p-4 border-b flex justify-between items-center bg-gray-50 rounded-t-xl">
                <h3 className="font-bold text-gray-800 flex items-center gap-2 truncate pr-4">
                  <FileText className="w-4 h-4 text-red-600 shrink-0" /> 
                  <span className="truncate">{selectedDocName}</span>
                </h3>
                <button onClick={() => setIsViewModalOpen(false)} className="text-gray-500 hover:text-gray-800 bg-gray-200 p-1 rounded-full shrink-0">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 bg-gray-100 p-1">
                <iframe src={selectedDocUrl} className="w-full h-full rounded-b-lg border-none" title="PDF Viewer" />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}