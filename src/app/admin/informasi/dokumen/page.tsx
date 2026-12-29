"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { db, storage, auth } from "@/lib/firebase";
import {
  collection,
  query,
  orderBy,
  getDocs,
  addDoc,
  deleteDoc,
  doc,
  updateDoc,
  serverTimestamp,
  where,
  limit,
  Timestamp,
  deleteField,
  QueryConstraint,
} from "firebase/firestore";
import {
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
} from "firebase/storage";
import {
  FileText,
  Eye,
  Download,
  Pencil,
  Trash2,
  Plus,
  X,
  Loader2,
  Save,
  UploadCloud,
  Search,
  Lock,
  Globe,
} from "lucide-react";
import { DEFAULT_PAGE_SIZE, MASTER_MAX } from "@/lib/firestoreQuery";
import { useUser } from "@/contexts/UserContext";
import { onAuthStateChanged } from "firebase/auth";

// Nilai special untuk opsi "Tanpa Kelas" pada pilih kelas
const TANPA_KELAS = "__TANPA_KELAS__";
// Nilai special untuk opsi "Semua Cabang" / "Semua Kelas"
const SEMUA_CABANG = "__SEMUA_CABANG__";
const SEMUA_KELAS = "__SEMUA_KELAS__";
// Nilai special untuk opsi "Semua Siswa" / "Semua Guru" pada dropdown target
const SEMUA_SISWA = "__SEMUA_SISWA__";
const SEMUA_GURU = "__SEMUA_GURU__";

// --- TIPE DATA ---
type AksesDokumen = "privat" | "umum";
type TargetTipe = "siswa" | "guru";

interface Dokumen {
  id: string;
  nama: string;
  url: string;
  storagePath: string;
  createdAt?: Timestamp | { toDate: () => Date } | Date | null;
  // Struktur akses dokumen (field baru; data lama belum memilikinya)
  akses?: AksesDokumen;          // "privat" | "umum"
  targetTipe?: TargetTipe;       // "siswa" | "guru" (hanya bila umum)
  cabang?: string;               // nama cabang (hanya bila umum)
  kelas?: string;                // nama kelas atau "-" untuk tanpa kelas (hanya bila target siswa & umum)
  siswaId?: string;              // ID siswa, atau SEMUA_SISWA (hanya bila target siswa & umum)
  siswaNama?: string;            // nama siswa, atau "Semua Siswa"
  guruId?: string;               // ID guru, atau SEMUA_GURU (hanya bila target guru & umum)
  guruNama?: string;             // nama guru, atau "Semua Guru"
}

interface CabangOption {
  id: string;
  nama: string;
}

interface KelasOption {
  id: string;
  namaKelas: string;
  cabang: string;
}

interface GuruOption {
  id: string;
  nama: string;
  cabang?: string;
}

interface SiswaOption {
  id: string;
  nama: string;
  cabang?: string;
  kelas?: string;
  status?: string;
}

interface FormState {
  nama: string;
  akses: AksesDokumen;
  targetTipe: TargetTipe;
  cabang: string;
  kelas: string;
  siswaId: string;
  guruId: string;
}

const initialFormState: FormState = {
  nama: "",
  akses: "umum",
  targetTipe: "siswa",
  cabang: "",
  kelas: "",
  siswaId: "",
  guruId: "",
};

/** Cek apakah dokumen boleh dilihat user berdasarkan aturan akses. */
function bolehLihatDokumen(doc: Dokumen, user: { id?: string; role?: string; cabang?: string; nama?: string } | null): boolean {
  const role = user?.role;
  // Admin & Direktur melihat semua dokumen (termasuk privat)
  if (role === "Admin" || role === "Direktur") return true;
  // Non Admin/Direktur: privat tidak boleh
  if (doc.akses === "privat") return false;
  if (doc.akses !== "umum") return false;

  const userCabang = user?.cabang || "";
  const userId = user?.id || "";
  const isAllCabang = doc.cabang === SEMUA_CABANG;
  const isCabangMatch = !!userCabang && doc.cabang === userCabang;

  // Kepala Sekolah: boleh melihat SEMUA dokumen umum di cabangnya sendiri
  // (baik target siswa maupun guru, termasuk siswa/kelas tertentu).
  if (role === "Kepala Sekolah" && isCabangMatch) return true;

  // Dokumen umum target siswa tidak tampil di halaman staff
  if (doc.targetTipe !== "guru") return false;

  // 1. Ditujukan untuk dirinya (di cabang mana pun)
  if (doc.guruId && userId && doc.guruId === userId) return true;
  if (!doc.guruId && doc.guruNama && user?.nama && doc.guruNama === user.nama) return true;
  // 2. Semua cabang + semua guru
  if (isAllCabang && (doc.guruId === SEMUA_GURU || doc.guruNama === "Semua Guru" || !doc.guruId)) return true;
  // 3. Cabang user + semua guru
  if (isCabangMatch && (doc.guruId === SEMUA_GURU || doc.guruNama === "Semua Guru" || !doc.guruId)) return true;

  return false;
}

export default function DokumenPage() {
  const { userData } = useUser();
  const [dokumenList, setDokumenList] = useState<Dokumen[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");

  // Paginasi tabel: 10 baris per halaman
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 10;

  // Pencarian berdasarkan nama penerima (siswa/guru)
  const [targetSearchTerm, setTargetSearchTerm] = useState("");

  // Batas ambil data: bertambah saat "Muat Lebih Banyak" diklik
  const [fetchLimit, setFetchLimit] = useState(DEFAULT_PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);

  // State untuk Modal Tambah/Edit
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<FormState>(initialFormState);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Master data untuk form akses dokumen
  const [masterLoading, setMasterLoading] = useState(false);
  const [cabangList, setCabangList] = useState<CabangOption[]>([]);
  const [kelasList, setKelasList] = useState<KelasOption[]>([]);
  const [guruList, setGuruList] = useState<GuruOption[]>([]);
  const [siswaList, setSiswaList] = useState<SiswaOption[]>([]);
  const [siswaLoading, setSiswaLoading] = useState(false);

  // State untuk Modal View PDF
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [selectedDocUrl, setSelectedDocUrl] = useState<string>("");
  const [selectedDocName, setSelectedDocName] = useState<string>("");

  // Fetch Data Dokumen
  const fetchDokumen = async (limitValue: number = fetchLimit) => {
    setLoading(true);
    try {
      const q = query(
        collection(db, "dokumen_sekolah"),
        orderBy("createdAt", "desc"),
        limit(limitValue)
      );
      const snapshot = await getDocs(q);
      const data = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })) as Dokumen[];
      setDokumenList(data);
      // Jika jumlah hasil == batas yang diminta, mungkin masih ada data lagi
      setHasMore(data.length >= limitValue);
    } catch (error) {
      console.error("Error fetching documents:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDokumen(fetchLimit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchLimit]);

  // Klik "Muat Lebih Banyak": tambah batas ambil 500 dokumen lagi
  const handleLoadMore = () => {
    setFetchLimit((prev) => prev + DEFAULT_PAGE_SIZE);
    setCurrentPage(1);
  };

  // Ambil ID dokumen guru milik user login (layout tidak selalu menyertakan id)
  const [authUserId, setAuthUserId] = useState<string>("");
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (!u?.email) return setAuthUserId("");
      try {
        const snap = await getDocs(query(collection(db, "guru"), where("email", "==", u.email), limit(1)));
        if (!snap.empty) setAuthUserId(snap.docs[0].id);
      } catch (e) {
        console.error("Gagal memuat ID user:", e);
      }
    });
    return () => unsub();
  }, []);

  // Gabungkan data user + id untuk pengecekan visibilitas
  const viewer = useMemo(
    () => ({
      id: (userData?.id as string | undefined) || authUserId,
      role: userData?.role as string | undefined,
      cabang: userData?.cabang as string | undefined,
      nama: userData?.nama as string | undefined,
    }),
    [userData, authUserId]
  );

  // Fetch master data (cabang/kelas/guru) saat modal dibuka
  const fetchMasterData = async () => {
    setMasterLoading(true);
    try {
      const [cabangSnap, kelasSnap, guruSnap] = await Promise.all([
        getDocs(query(collection(db, "cabang"), orderBy("nama", "asc"), limit(MASTER_MAX))),
        getDocs(query(collection(db, "kelas"), orderBy("namaKelas", "asc"), limit(MASTER_MAX))),
        getDocs(query(collection(db, "guru"), orderBy("nama", "asc"), limit(MASTER_MAX))),
      ]);

      setCabangList(
        cabangSnap.docs
          .map((d) => ({ id: d.id, nama: d.data().nama }))
          .filter((c): c is CabangOption => !!c.nama)
      );
      setKelasList(
        kelasSnap.docs.map((d) => ({
          id: d.id,
          namaKelas: d.data().namaKelas,
          cabang: d.data().cabang,
        }))
      );
      setGuruList(
        guruSnap.docs
          .map((d) => ({
            id: d.id,
            nama: d.data().nama,
            cabang: d.data().cabang,
          }))
          .filter((g) => g.nama)
      );
    } catch (error) {
      console.error("Error fetching master data:", error);
      alert("Gagal memuat data cabang/kelas/guru.");
    } finally {
      setMasterLoading(false);
    }
  };

  // Fetch siswa berdasarkan cabang + kelas (mendukung semua cabang / semua kelas / tanpa kelas)
  const fetchSiswa = async (cabang: string, kelas: string) => {
    if (!cabang || !kelas) {
      setSiswaList([]);
      return;
    }
    const tanpaKelas = kelas === TANPA_KELAS;
    const semuaCabang = cabang === SEMUA_CABANG;
    const semuaKelas = kelas === SEMUA_KELAS;

    setSiswaLoading(true);
    try {
      const constraints: QueryConstraint[] = [];
      // Catatan: gabungan equality di banyak field butuh composite index di Firestore,
      // jadi untuk kasus "Semua Cabang"/"Semua Kelas" cukup filter di sisi klien.
      const pakaiFilterServer = !semuaCabang;
      if (pakaiFilterServer) constraints.push(where("cabang", "==", cabang));

      if (tanpaKelas) {
        constraints.push(where("status", "==", "Aktif"));
      } else if (!semuaKelas) {
        constraints.push(where("kelas", "==", kelas));
      }

      const q = constraints.length > 0
        ? query(collection(db, "siswa"), ...constraints, limit(MASTER_MAX))
        : query(collection(db, "siswa"), limit(MASTER_MAX));

      const snap = await getDocs(q);
      const kosong = (v?: string) => !v || !v.trim() || v.trim() === "-";
      const data = snap.docs
        .map((d) => ({
          id: d.id,
          nama: d.data().nama,
          cabang: d.data().cabang,
          kelas: d.data().kelas,
          status: d.data().status,
        }))
        .filter((s) =>
          !!s.nama &&
          (semuaCabang || s.cabang === cabang) &&
          (tanpaKelas ? (s.status === "Aktif" && kosong(s.kelas)) : semuaKelas || s.kelas === kelas)
        )
        .sort((a, b) => a.nama.localeCompare(b.nama));
      setSiswaList(data);
    } catch (error) {
      console.error("Error fetching siswa:", error);
      alert("Gagal memuat data siswa.");
    } finally {
      setSiswaLoading(false);
    }
  };

  // Opsi dropdown yang bergantung pada pilihan form
  const kelasOptions = useMemo(() => {
    // Bila cabang = Semua Cabang, tampilkan semua kelas dari semua cabang (dedupe by nama)
    if (formData.cabang === SEMUA_CABANG) {
      const seen = new Set<string>();
      return kelasList.filter((k) => {
        if (seen.has(k.namaKelas)) return false;
        seen.add(k.namaKelas);
        return true;
      });
    }
    return kelasList.filter((k) => !formData.cabang || k.cabang === formData.cabang);
  }, [kelasList, formData.cabang]);

  const guruOptions = useMemo(() =>
    guruList.filter((g) =>
      formData.cabang === SEMUA_CABANG || !formData.cabang || g.cabang === formData.cabang
    ),
    [guruList, formData.cabang]
  );

  // Generate nama target (untuk disimpan & ditampilkan)
  const hitungTargetNama = (f: FormState): string => {
    if (f.targetTipe === "siswa") {
      if (f.siswaId === SEMUA_SISWA) return "Semua Siswa";
      const s = siswaList.find((x) => x.id === f.siswaId);
      return s?.nama || "";
    } else {
      if (f.guruId === SEMUA_GURU) return "Semua Guru";
      const g = guruList.find((x) => x.id === f.guruId);
      return g?.nama || "";
    }
  };

  // Handle File Select
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (file.type !== "application/pdf") {
        alert("Mohon upload file berformat PDF.");
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
      setSelectedFile(file);
    }
  };

  // Perubahan pada field form selektif (reset dependensi)
  const handleAksesChange = (akses: AksesDokumen) => {
    setFormData((prev) => ({
      ...prev,
      akses,
      // Bila kembali ke privat, bersihkan pilihan target agar tidak tersisa
      targetTipe: prev.targetTipe,
      cabang: akses === "privat" ? "" : prev.cabang,
      kelas: akses === "privat" ? "" : prev.kelas,
      siswaId: akses === "privat" ? "" : prev.siswaId,
      guruId: akses === "privat" ? "" : prev.guruId,
    }));
    if (akses === "privat") setSiswaList([]);
  };

  const handleTargetTipeChange = (targetTipe: TargetTipe) => {
    setFormData((prev) => ({
      ...prev,
      targetTipe,
      kelas: "",
      siswaId: "",
      guruId: "",
    }));
    setSiswaList([]);
  };

  const handleCabangChange = (cabang: string) => {
    setFormData((prev) => ({
      ...prev,
      cabang,
      kelas: "",
      siswaId: "",
      guruId: "",
    }));
    setSiswaList([]);
  };

  const handleKelasChange = (kelas: string) => {
    setFormData((prev) => ({ ...prev, kelas, siswaId: "" }));
    fetchSiswa(formData.cabang, kelas);
  };

  // Handle Submit (Add/Edit)
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!auth.currentUser) {
      alert("Sesi Anda telah berakhir. Silakan login ulang.");
      return;
    }

    if (!formData.nama.trim()) return alert("Nama dokumen wajib diisi.");
    if (!editingId && !selectedFile) return alert("Silakan pilih file PDF.");

    // Validasi struktur akses
    if (formData.akses === "umum") {
      if (!formData.cabang) return alert("Pilih cabang terlebih dahulu.");
      if (formData.targetTipe === "siswa") {
        if (!formData.kelas) return alert("Pilih kelas terlebih dahulu.");
        if (!formData.siswaId) return alert("Pilih siswa terlebih dahulu.");
      } else {
        if (!formData.guruId) return alert("Pilih guru terlebih dahulu.");
      }
    }

    setIsUploading(true);
    // Data akses yang akan disimpan
    const aksesPayload: Record<string, unknown> = {
      akses: formData.akses,
    };
    if (formData.akses === "umum") {
      aksesPayload.targetTipe = formData.targetTipe;
      aksesPayload.cabang = formData.cabang;
      if (formData.targetTipe === "siswa") {
        const kelasSimpan = formData.kelas === TANPA_KELAS ? "-" : formData.kelas;
        aksesPayload.kelas = kelasSimpan;
        aksesPayload.siswaId = formData.siswaId;
        aksesPayload.siswaNama = hitungTargetNama(formData);
        // Bersihkan field guru agar tidak tersisa data lama saat edit
        aksesPayload.guruId = deleteField();
        aksesPayload.guruNama = deleteField();
      } else {
        aksesPayload.guruId = formData.guruId;
        aksesPayload.guruNama = hitungTargetNama(formData);
        // Bersihkan field siswa agar tidak tersisa data lama saat edit
        aksesPayload.kelas = deleteField();
        aksesPayload.siswaId = deleteField();
        aksesPayload.siswaNama = deleteField();
      }
    } else {
      // Privat: hapus field target agar tidak tersisa data lama saat edit
      aksesPayload.targetTipe = deleteField();
      aksesPayload.cabang = deleteField();
      aksesPayload.kelas = deleteField();
      aksesPayload.siswaId = deleteField();
      aksesPayload.siswaNama = deleteField();
      aksesPayload.guruId = deleteField();
      aksesPayload.guruNama = deleteField();
    }

    try {
      let url = "";
      let storagePath = "";

      // Jika ada file baru yang dipilih (untuk Add atau Edit replace file)
      if (selectedFile) {
        // 1. Upload File ke Firebase Storage
        const fileName = `${Date.now()}_${selectedFile.name}`;
        storagePath = `dokumen_sekolah/${fileName}`;
        const storageRef = ref(storage, storagePath);

        await uploadBytes(storageRef, selectedFile);
        url = await getDownloadURL(storageRef);

        // Jika sedang Edit dan upload file baru, hapus file lama
        if (editingId) {
          const oldDoc = dokumenList.find((d) => d.id === editingId);
          if (oldDoc?.storagePath) {
            const oldRef = ref(storage, oldDoc.storagePath);
            await deleteObject(oldRef).catch((err) => console.log("Old file not found", err));
          }
        }
      }

      // 2. Simpan Metadata ke Firestore
      if (editingId) {
        const updateData: Record<string, unknown> = {
          nama: formData.nama.trim(),
          ...aksesPayload,
          updatedAt: serverTimestamp(),
        };
        if (url) {
          updateData.url = url;
          updateData.storagePath = storagePath;
        }
        await updateDoc(doc(db, "dokumen_sekolah", editingId), updateData);
        alert("Dokumen berhasil diperbarui!");
      } else {
        // Untuk dokumen baru, jangan sertakan sentinel deleteField()
        const cleanPayload = Object.fromEntries(
          Object.entries(aksesPayload).filter(
            ([, v]) => !(v && typeof v === "object" && "_methodName" in (v as object))
          )
        );
        await addDoc(collection(db, "dokumen_sekolah"), {
          nama: formData.nama.trim(),
          url,
          storagePath,
          ...cleanPayload,
          createdAt: serverTimestamp(),
        });
        alert("Dokumen berhasil diupload!");
      }

      handleCloseModal();
      fetchDokumen();
    } catch (error) {
      console.error("Error uploading:", error);
      alert("Gagal menyimpan dokumen.");
    } finally {
      setIsUploading(false);
    }
  };

  // Handle Delete
  const handleDelete = async (item: Dokumen) => {
    if (!confirm(`Yakin ingin menghapus dokumen "${item.nama}"?`)) return;

    try {
      // 1. Hapus file dari Storage
      if (item.storagePath) {
        const storageRef = ref(storage, item.storagePath);
        await deleteObject(storageRef).catch((err) => console.log("File storage not found", err));
      }

      // 2. Hapus data dari Firestore
      await deleteDoc(doc(db, "dokumen_sekolah", item.id));

      setDokumenList((prev) => prev.filter((d) => d.id !== item.id));
      alert("Dokumen berhasil dihapus.");
    } catch (error) {
      console.error("Error deleting:", error);
      alert("Gagal menghapus dokumen.");
    }
  };

  // Buka modal Edit: prefill struktur akses dari data yang ada
  const handleEdit = (item: Dokumen) => {
    setEditingId(item.id);
    setSelectedFile(null);

    const akses: AksesDokumen = item.akses === "privat" ? "privat" : "umum";
    const targetTipe: TargetTipe = item.targetTipe === "guru" ? "guru" : "siswa";

    setFormData({
      nama: item.nama || "",
      akses,
      targetTipe,
      cabang: item.cabang || "",
      // "-" pada data lama = tanpa kelas
      kelas: item.kelas === "-" ? TANPA_KELAS : item.kelas || "",
      siswaId: item.siswaId || "",
      guruId: item.guruId || "",
    });

    setIsModalOpen(true);
    // Muat master lalu isi ulang siswa bila target siswa & sudah ada cabang/kelas
    fetchMasterData().then(() => {
      if (akses === "umum" && targetTipe === "siswa" && item.cabang && (item.kelas || "-")) {
        fetchSiswa(item.cabang, item.kelas === "-" ? TANPA_KELAS : item.kelas || "");
      }
    });
  };

  // Buka modal Tambah
  const handleAdd = () => {
    setEditingId(null);
    setFormData(initialFormState);
    setSelectedFile(null);
    setSiswaList([]);
    setIsModalOpen(true);
    fetchMasterData();
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setEditingId(null);
    setFormData(initialFormState);
    setSelectedFile(null);
    setSiswaList([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleView = (item: Dokumen) => {
    setSelectedDocUrl(item.url);
    setSelectedDocName(item.nama);
    setIsViewModalOpen(true);
  };

  // Format Tanggal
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

  // Label ringkasan akses untuk tampilan tabel
  const getAksesLabel = (item: Dokumen): string => {
    if (!item.akses || item.akses === "privat") {
      return item.akses === "privat" ? "Privat (Admin & Direktur)" : "Umum";
    }
    const cabangLabel = item.cabang === SEMUA_CABANG ? "Semua Cabang" : item.cabang || "-";
    if (item.targetTipe === "guru") {
      return `Umum • Guru • ${cabangLabel} • ${item.guruNama || "Semua Guru"}`;
    }
    const kelasLabel =
      item.kelas === "-"
        ? "Tanpa Kelas"
        : item.kelas === SEMUA_KELAS
        ? "Semua Kelas"
        : item.kelas || "-";
    return `Umum • Siswa • ${cabangLabel} • ${kelasLabel} • ${item.siswaNama || "Semua Siswa"}`;
  };

  const filteredDokumen = dokumenList.filter((doc) => {
    const namaMatch = doc.nama.toLowerCase().includes(searchTerm.toLowerCase());
    const q = targetSearchTerm.trim().toLowerCase();
    const targetMatch =
      !q ||
      (doc.siswaNama || "").toLowerCase().includes(q) ||
      (doc.guruNama || "").toLowerCase().includes(q);
    return namaMatch && targetMatch && bolehLihatDokumen(doc, viewer);
  });

  // Reset ke halaman pertama setiap kali pencarian berubah
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, targetSearchTerm]);

  // Paginasi: hanya 10 baris per halaman
  const totalPages = Math.max(1, Math.ceil(filteredDokumen.length / PAGE_SIZE));
  // Jaga agar currentPage tidak melebihi totalPages (mis. setelah filter/hapus)
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * PAGE_SIZE;
  const pagedDokumen = filteredDokumen.slice(startIndex, startIndex + PAGE_SIZE);

  // Navigasi halaman: tampilkan ringkasan kecil nomor halaman di sekitar halaman aktif
  const pageNumbers = useMemo(() => {
    const pages: number[] = [];
    for (let i = 1; i <= totalPages; i++) {
      if (
        i === 1 ||
        i === totalPages ||
        Math.abs(i - safeCurrentPage) <= 2
      ) {
        pages.push(i);
      }
    }
    return pages;
  }, [totalPages, safeCurrentPage]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Dokumen Sekolah</h1>
          <p className="text-gray-500 text-sm">Kelola arsip dan dokumen digital sekolah (PDF).</p>
        </div>
        <button
          onClick={handleAdd}
          className="bg-[#581c87] text-white px-4 py-2 rounded-lg hover:bg-[#45156b] transition flex items-center gap-2 shadow-lg shadow-purple-200"
        >
          <Plus className="w-4 h-4" />
          Tambah Dokumen
        </button>
      </div>

      {/* Search Bar */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            placeholder="Cari nama dokumen..."
            className="w-full pl-10 pr-4 py-2 border rounded-lg focus:ring-2 focus:ring-[#581c87] outline-none text-sm"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            placeholder="Cari berdasarkan nama penerima (siswa/guru)..."
            className="w-full pl-10 pr-4 py-2 border rounded-lg focus:ring-2 focus:ring-[#581c87] outline-none text-sm"
            value={targetSearchTerm}
            onChange={(e) => setTargetSearchTerm(e.target.value)}
          />
        </div>
      </div>

      {/* Tabel Dokumen */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4 w-12 text-center">No</th>
                <th className="p-4">Nama Dokumen</th>
                <th className="p-4">Akses</th>
                <th className="p-4 w-48">Tanggal Upload</th>
                <th className="p-4 w-48 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center">
                    <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#581c87]" />
                  </td>
                </tr>
              ) : filteredDokumen.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-gray-500 italic">
                    {searchTerm || targetSearchTerm ? "Tidak ada dokumen yang ditemukan." : "Belum ada dokumen yang diupload."}
                  </td>
                </tr>
              ) : (
                pagedDokumen.map((doc, index) => (
                  <tr key={doc.id} className="hover:bg-gray-50 transition">
                    <td className="p-4 text-center align-top">{startIndex + index + 1}</td>
                    <td className="p-4 align-top">
                      <div className="flex items-center gap-3">
                        <div className="bg-red-50 p-2 rounded-lg text-red-600 shrink-0">
                          <FileText className="w-5 h-5" />
                        </div>
                        <span className="font-medium text-gray-800">{doc.nama}</span>
                      </div>
                    </td>
                    <td className="p-4 align-top">
                      <div className="flex items-center gap-2">
                        {doc.akses === "privat" ? (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-red-50 text-red-700">
                            <Lock className="w-3 h-3" /> Privat
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-green-50 text-green-700">
                            <Globe className="w-3 h-3" /> Umum
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-500 mt-1">{getAksesLabel(doc)}</p>
                    </td>
                    <td className="p-4 align-top">{formatDate(doc.createdAt)}</td>
                    <td className="p-4 align-top">
                      <div className="flex justify-center items-center gap-2">
                        <button onClick={() => handleView(doc)} className="p-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100 transition" title="Lihat">
                          <Eye className="w-4 h-4" />
                        </button>
                        <a href={doc.url} target="_blank" rel="noopener noreferrer" className="p-2 bg-green-50 text-green-600 rounded-lg hover:bg-green-100 transition" title="Download">
                          <Download className="w-4 h-4" />
                        </a>
                        <button onClick={() => handleEdit(doc)} className="p-2 bg-orange-50 text-orange-600 rounded-lg hover:bg-orange-100 transition" title="Edit">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button onClick={() => handleDelete(doc)} className="p-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition" title="Hapus">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Info & Navigasi Paginasi */}
      {!loading && filteredDokumen.length > 0 && (
        <div className="flex flex-col sm:flex-row justify-between items-center gap-3 bg-white rounded-xl shadow-sm border border-gray-100 px-4 py-3">
          <p className="text-sm text-gray-600">
            Menampilkan <span className="font-semibold">{startIndex + 1}</span>–
            <span className="font-semibold">{Math.min(startIndex + PAGE_SIZE, filteredDokumen.length)}</span> dari{" "}
            <span className="font-semibold">{filteredDokumen.length}</span> dokumen
          </p>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={safeCurrentPage <= 1}
              className="px-3 py-1.5 text-sm rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Sebelumnya
            </button>
            {pageNumbers.map((n, idx) => {
              const prev = pageNumbers[idx - 1];
              return (
                <span key={n} className="flex items-center">
                  {prev !== undefined && n - prev > 1 && (
                    <span className="px-1 text-gray-400 text-sm">…</span>
                  )}
                  <button
                    onClick={() => setCurrentPage(n)}
                    className={`min-w-9 px-3 py-1.5 text-sm rounded-lg border transition ${
                      n === safeCurrentPage
                        ? "bg-[#581c87] text-white border-[#581c87]"
                        : "border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    {n}
                  </button>
                </span>
              );
            })}
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={safeCurrentPage >= totalPages}
              className="px-3 py-1.5 text-sm rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Berikutnya
            </button>
          </div>
        </div>
      )}

      {/* Tombol Muat Lebih Banyak: untuk dokumen yang melebihi batas ambil awal */}
      {!loading && hasMore && (
        <div className="flex justify-center">
          <button
            onClick={handleLoadMore}
            className="px-4 py-2 text-sm font-medium bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition"
          >
            Muat Lebih Banyak Dokumen
          </button>
        </div>
      )}

      {/* Modal Tambah/Edit */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50 rounded-t-xl">
              <h3 className="font-bold text-gray-800">{editingId ? "Edit Dokumen" : "Upload Dokumen Baru"}</h3>
              <button onClick={handleCloseModal} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              {/* Nama Dokumen */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nama Dokumen</label>
                <input
                  type="text"
                  required
                  className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  placeholder="Contoh: Kalender Akademik 2024"
                  value={formData.nama}
                  onChange={(e) => setFormData({ ...formData, nama: e.target.value })}
                />
              </div>

              {/* Pilihan Akses: Privat / Umum */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Akses Dokumen</label>
                <div className="flex items-center gap-6">
                  <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                    <input
                      type="radio"
                      name="akses"
                      checked={formData.akses === "privat"}
                      onChange={() => handleAksesChange("privat")}
                      className="w-4 h-4 accent-[#581c87]"
                    />
                    Privat
                  </label>
                  <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                    <input
                      type="radio"
                      name="akses"
                      checked={formData.akses === "umum"}
                      onChange={() => handleAksesChange("umum")}
                      className="w-4 h-4 accent-[#581c87]"
                    />
                    Umum
                  </label>
                </div>
                {formData.akses === "privat" ? (
                  <p className="text-xs text-gray-500 mt-1">Hanya Admin dan Direktur yang dapat melihat dokumen ini.</p>
                ) : (
                  <p className="text-xs text-gray-500 mt-1">Dokumen dapat dilihat oleh target yang dipilih di bawah.</p>
                )}
              </div>

              {/* Bagian Umum: target siswa/guru → cabang → (kelas untuk siswa) → target */}
              {formData.akses === "umum" && (
                <div className="space-y-4 border-t border-gray-100 pt-4">
                  {masterLoading ? (
                    <div className="flex justify-center items-center py-6 gap-2 text-gray-500">
                      <Loader2 className="w-5 h-5 animate-spin text-[#581c87]" />
                      <span>Memuat data...</span>
                    </div>
                  ) : (
                    <>
                      {/* Pilih Siswa atau Guru */}
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Ditunjukkan Untuk</label>
                        <div className="flex items-center gap-6">
                          <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                            <input
                              type="radio"
                              name="targetTipe"
                              checked={formData.targetTipe === "siswa"}
                              onChange={() => handleTargetTipeChange("siswa")}
                              className="w-4 h-4 accent-[#581c87]"
                            />
                            Siswa
                          </label>
                          <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                            <input
                              type="radio"
                              name="targetTipe"
                              checked={formData.targetTipe === "guru"}
                              onChange={() => handleTargetTipeChange("guru")}
                              className="w-4 h-4 accent-[#581c87]"
                            />
                            Guru
                          </label>
                        </div>
                      </div>

                      {/* Pilih Cabang */}
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Cabang</label>
                        <select
                          className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                          value={formData.cabang}
                          onChange={(e) => handleCabangChange(e.target.value)}
                        >
                          <option value="">Pilih Cabang</option>
                          <option value={SEMUA_CABANG}>Semua Cabang</option>
                          {cabangList.map((c) => (
                            <option key={c.id} value={c.nama}>{c.nama}</option>
                          ))}
                        </select>
                      </div>

                      {/* Pilih Kelas — hanya untuk Siswa */}
                      {formData.targetTipe === "siswa" && formData.cabang && (
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Kelas</label>
                          <select
                            className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                            value={formData.kelas}
                            onChange={(e) => handleKelasChange(e.target.value)}
                          >
                            <option value="">Pilih Kelas</option>
                            <option value={SEMUA_KELAS}>Semua Kelas</option>
                            <option value={TANPA_KELAS}>Tanpa Kelas</option>
                            {kelasOptions.map((k) => (
                              <option key={k.id} value={k.namaKelas}>{k.namaKelas}</option>
                            ))}
                          </select>
                        </div>
                      )}

                      {/* Pilih Siswa — untuk Siswa, setelah kelas dipilih */}
                      {formData.targetTipe === "siswa" && formData.kelas && (
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Siswa</label>
                          <select
                            className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                            value={formData.siswaId}
                            onChange={(e) => setFormData({ ...formData, siswaId: e.target.value })}
                            disabled={siswaLoading}
                          >
                            <option value="">{siswaLoading ? "Memuat siswa..." : "Pilih Siswa"}</option>
                            <option value={SEMUA_SISWA}>Semua Siswa</option>
                            {siswaList.map((s) => (
                              <option key={s.id} value={s.id}>{s.nama}</option>
                            ))}
                          </select>
                          {!siswaLoading && siswaList.length === 0 && (
                            <p className="text-xs text-gray-500 mt-1">
                              {formData.kelas === TANPA_KELAS
                                ? "Tidak ada siswa aktif tanpa kelas di cabang ini."
                                : formData.kelas === SEMUA_KELAS || formData.cabang === SEMUA_CABANG
                                ? "Tidak ada siswa pada pilihan ini."
                                : "Tidak ada siswa pada kelas ini."}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Pilih Guru — untuk Guru, setelah cabang dipilih */}
                      {formData.targetTipe === "guru" && formData.cabang && (
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Guru</label>
                          <select
                            className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                            value={formData.guruId}
                            onChange={(e) => setFormData({ ...formData, guruId: e.target.value })}
                          >
                            <option value="">Pilih Guru</option>
                            <option value={SEMUA_GURU}>Semua Guru</option>
                            {guruOptions.map((g) => (
                              <option key={g.id} value={g.id}>{g.nama}</option>
                            ))}
                          </select>
                          {guruOptions.length === 0 && (
                            <p className="text-xs text-gray-500 mt-1">Tidak ada guru pada cabang ini.</p>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* File PDF */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">File PDF</label>
                <div className="border-2 border-dashed border-gray-300 rounded-lg p-4 text-center hover:bg-gray-50 transition cursor-pointer relative">
                  <input
                    type="file"
                    accept="application/pdf"
                    ref={fileInputRef}
                    onChange={handleFileChange}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    disabled={isUploading}
                  />
                  <div className="flex flex-col items-center gap-2 text-gray-500">
                    <UploadCloud className="w-8 h-8 text-[#581c87]" />
                    <span className="text-sm">{selectedFile ? selectedFile.name : "Klik untuk pilih file PDF"}</span>
                  </div>
                </div>
                {editingId && !selectedFile && <p className="text-xs text-gray-400 mt-1">*Biarkan kosong jika tidak ingin mengganti file.</p>}
              </div>

              <button
                type="submit"
                disabled={isUploading}
                className="w-full bg-[#581c87] text-white py-2 rounded-lg hover:bg-[#45156b] transition font-medium flex justify-center items-center gap-2 disabled:opacity-70"
              >
                {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {isUploading ? "Mengupload..." : "Simpan Dokumen"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal View PDF */}
      {isViewModalOpen && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-5xl h-[90vh] flex flex-col">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50 rounded-t-xl">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <FileText className="w-4 h-4 text-red-600" /> {selectedDocName}
              </h3>
              <button onClick={() => setIsViewModalOpen(false)} className="text-gray-500 hover:text-gray-800 bg-gray-200 p-1 rounded-full">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 bg-gray-100 p-1">
              <iframe
                src={selectedDocUrl}
                className="w-full h-full rounded-b-lg border-none"
                title="PDF Viewer"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}