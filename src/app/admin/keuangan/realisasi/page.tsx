// src/app/admin/keuangan/realisasi/page.tsx
"use client";

import { useState, useEffect } from "react";
import { db, auth, storage } from "@/lib/firebase";
import { ref, uploadBytes, getDownloadURL, deleteObject } from "firebase/storage";
import { collection, getDocs, query, orderBy, where, doc, updateDoc, addDoc, limit, startAfter, QueryDocumentSnapshot, DocumentData, QueryConstraint } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { DEFAULT_PAGE_SIZE, MASTER_MAX } from "@/lib/firestoreQuery";
import { setBadgeCounts } from "@/lib/badgeCounts";
import { toArusKasTimestamp } from "@/lib/arusKasTanggal";
import { FileText, Filter, X, Save, Eye, Wallet, TrendingUp, TrendingDown, ChevronLeft, ChevronRight, FileSpreadsheet, Trash2, Loader2 } from "lucide-react";
import * as XLSX from "xlsx";
import { isGuruRole, isRoleIn } from "@/lib/roles";

interface Pengajuan {
  id: string;
  tanggal: string;
  pengaju: string;
  cabang: string;
  barang: string;
  total: number;
  status: string;
  realisasi?: number;
  selisih?: number;
  buktiRealisasi?: string;
  // Daftar URL bukti (maks. MAKS_BUKTI). Field lama `buktiRealisasi` tetap diisi URL pertama
  // agar data lama / pembaca lain tetap kompatibel.
  buktiRealisasiList?: string[];
  arusKasId?: string;
  nomenklatur?: string;
  tanggalRealisasi?: string;
  jenisPengajuan?: string;
}

export default function RealisasiPage() {
  const now = new Date();
  const formatDate = (d: Date) => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const [startDate, setStartDate] = useState(formatDate(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [endDate, setEndDate] = useState(formatDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
  const [filterCabang, setFilterCabang] = useState("");
  const [filterNama, setFilterNama] = useState("");
  const [filterNomenklatur, setFilterNomenklatur] = useState("");
  const [cabangList, setCabangList] = useState<any[]>([]);
  const [nomenklaturList, setNomenklaturList] = useState<any[]>([]);
  const [dataList, setDataList] = useState<Pengajuan[]>([]);
  // Dokumen terakhir yang dimuat, untuk mengambil halaman berikutnya (startAfter).
  const [nextCursor, setNextCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<any>(null);

  // State untuk Modal Laporan
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<Pengajuan | null>(null);
  const [realisasiInput, setRealisasiInput] = useState<number>(0);
  const [realisasiDate, setRealisasiDate] = useState<string>("");
  const [buktiList, setBuktiList] = useState<string[]>([]);
  const [uploadingBukti, setUploadingBukti] = useState(false);
  const [viewBukti, setViewBukti] = useState<string[] | null>(null);
  const [viewBuktiIndex, setViewBuktiIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Realisasi tidak boleh melebihi total anggaran agar selisih (sisa) tidak minus
  const isRealisasiMelebihi = selectedItem ? realisasiInput > selectedItem.total : false;

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  // Batas jumlah bukti gambar per realisasi (termasuk saat edit)
  const MAKS_BUKTI = 5;

  // Ambil daftar bukti dari item: utamakan field array, fallback ke field lama (string)
  const getBuktiList = (item: Pengajuan): string[] => {
    if (Array.isArray(item.buktiRealisasiList) && item.buktiRealisasiList.length > 0) {
      return item.buktiRealisasiList.filter(Boolean);
    }
    return item.buktiRealisasi ? [item.buktiRealisasi] : [];
  };

  useEffect(() => {
    const fetchCabang = async () => {
      try {
        const q = query(collection(db, "cabang"), orderBy("nama", "asc"), limit(MASTER_MAX));
        const querySnapshot = await getDocs(q);
        const data = querySnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        setCabangList(data);
      } catch (error) {
        console.error("Error fetching cabang:", error);
      }
    };
    fetchCabang();
  }, []);

  useEffect(() => {
    const fetchNomenklatur = async () => {
      try {
        const q = query(collection(db, "nomenklatur_keuangan"), orderBy("nama", "asc"), limit(MASTER_MAX));
        const querySnapshot = await getDocs(q);
        const data = querySnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        setNomenklaturList(data);
      } catch (error) {
        console.error("Error fetching nomenklatur:", error);
      }
    };
    fetchNomenklatur();
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        try {
          let userDoc: any = null;
          let defaultRole = "User";

          const guruQuery = query(collection(db, "guru"), where("email", "==", user.email));
          const guruSnap = await getDocs(guruQuery);
          
          if (!guruSnap.empty) {
            userDoc = guruSnap.docs[0];
            defaultRole = 'Guru';
          } else {
            const caregiverQuery = query(collection(db, "caregivers"), where("email", "==", user.email));
            const caregiverSnap = await getDocs(caregiverQuery);
            if (!caregiverSnap.empty) {
              userDoc = caregiverSnap.docs[0];
              defaultRole = 'Caregiver';
            }
          }

          if (userDoc) {
            const docData = userDoc.data();
            const role = docData.role || defaultRole;
            setCurrentUser({
              id: userDoc.id,
              uid: user.uid,
              ...docData,
              role: role,
            });
            if (isRoleIn(role, ["Kepala Sekolah", "Guru", "Caregiver"]) && docData.cabang) {
              setFilterCabang(docData.cabang);
            }
          } else {
             setCurrentUser({ id: user.uid, uid: user.uid, email: user.email, role: "Admin" }); 
          }
        } catch (error) {
          console.error("Error fetching user data:", error);
          setCurrentUser({ id: user.uid, email: user.email, role: "Admin" });
        }
      } else {
        setCurrentUser(null);
      }
    });
    return () => unsubscribe();
  }, []);

  // Susun constraint query pengajuan sesuai role & filter cabang yang aktif.
  // Dipakai untuk halaman pertama (fetchData) maupun halaman berikutnya (loadMore).
  const buildRealisasiConstraints = (): QueryConstraint[] => {
    const constraints: QueryConstraint[] = [where("status", "in", ["Disetujui", "Disetujui (Realokasi)"])];

    // Filter cabang WAJIB di server-side. Tanpa `orderBy`, Firestore memotong hasil
    // secara arbitrer (urutan internal) sehingga data Admin bisa terbuang oleh limit
    // sebelum sempat difilter di klien. Untuk Admin, cabang hanya difilter bila dipilih.
    let cabangConstraint: string | null = null;
    if (isGuruRole(currentUser.role) || currentUser.role === "Caregiver") {
      constraints.push(where("userId", "==", currentUser.uid || currentUser.id));
    } else if (currentUser.role === "Kepala Sekolah" && currentUser.cabang) {
      cabangConstraint = currentUser.cabang;
    } else if (filterCabang) {
      // Admin (dan role lain tanpa batas cabang) yang memilih cabang tertentu.
      cabangConstraint = filterCabang;
    }

    if (cabangConstraint) {
      constraints.push(where("cabang", "==", cabangConstraint));
    }
    return constraints;
  };

  const fetchData = async () => {
    if (!currentUser) return;
    setLoading(true);
    setHasMore(false);
    setNextCursor(null);
    try {
      // Ambil data pengajuan yang sudah disetujui
      const pengajuanCollection = collection(db, "pengajuan");

      // Selalu urutkan di server agar hasil deterministik (terbaru dulu) dan tidak
      // ada dokumen yang "hilang" hanya karena urutan internal Firestore.
      // Halaman pertama: DEFAULT_PAGE_SIZE data terbaru. Data yang lebih lama
      // dimuat lewat tombol "Muat lebih banyak" (startAfter).
      const q = query(
        pengajuanCollection,
        ...buildRealisasiConstraints(),
        orderBy("tanggal", "desc"),
        limit(DEFAULT_PAGE_SIZE)
      );
      const querySnapshot = await getDocs(q);
      const data = querySnapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })) as Pengajuan[];
      
      // Sudah terurut dari server (orderBy tanggal desc); getDocs/limit mempertahankan urutan ini.
      // Tidak perlu sort klien lagi karena `tanggal` disimpan sebagai string "YYYY-MM-DD".
      
      setDataList(data);
      setNextCursor(querySnapshot.docs.length === DEFAULT_PAGE_SIZE
        ? querySnapshot.docs[querySnapshot.docs.length - 1]
        : null);
      setHasMore(querySnapshot.docs.length === DEFAULT_PAGE_SIZE);
      // Badge sidebar: jumlah anggaran disetujui yang belum dilaporkan realisasinya.
      setBadgeCounts({
        realisasi: data.filter(item => !item.realisasi).length,
      });
    } catch (error) {
      console.error("Error fetching realisasi:", error);
    } finally {
      setLoading(false);
    }
  };

  /** Ambil DEFAULT_PAGE_SIZE pengajuan berikutnya (lebih lama) dan gabungkan ke daftar. */
  const loadMore = async () => {
    if (!nextCursor || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const q = query(
        collection(db, "pengajuan"),
        ...buildRealisasiConstraints(),
        orderBy("tanggal", "desc"),
        startAfter(nextCursor),
        limit(DEFAULT_PAGE_SIZE)
      );
      const snapshot = await getDocs(q);
      const more = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      })) as Pengajuan[];
      setDataList(prev => {
        const existing = new Set(prev.map(item => item.id));
        return [...prev, ...more.filter(item => !existing.has(item.id))];
      });
      setNextCursor(snapshot.docs.length === DEFAULT_PAGE_SIZE
        ? snapshot.docs[snapshot.docs.length - 1]
        : null);
      setHasMore(snapshot.docs.length === DEFAULT_PAGE_SIZE);
    } catch (error) {
      console.error("Error loading more realisasi:", error);
      alert("Gagal memuat data berikutnya. Coba lagi.");
    } finally {
      setIsLoadingMore(false);
    }
  };

  useEffect(() => {
    if (currentUser) {
      fetchData();
    }
    // Refetch saat Admin mengganti filter cabang agar filter cabang diterapkan di
    // server (bukan dipotong limit). Untuk Kepala Sekolah/Guru filter cabang dikunci.
  }, [currentUser, filterCabang]);

  const filteredData = dataList.filter((item) => {
    const matchDate = (!startDate || item.tanggal >= startDate) && (!endDate || item.tanggal <= endDate);
    const matchNama = filterNama ? (item.pengaju || "").toLowerCase().includes(filterNama.toLowerCase()) : true;
    const matchNomenklatur = filterNomenklatur ? item.nomenklatur === filterNomenklatur : true;
    const matchCabang = filterCabang ? item.cabang === filterCabang : true;

    return matchDate && matchCabang && matchNama && matchNomenklatur;
  });

  // Pagination Logic
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentItems = filteredData.slice(indexOfFirstItem, indexOfLastItem);
  const totalPages = Math.ceil(filteredData.length / itemsPerPage);

  useEffect(() => {
    setCurrentPage(1);
  }, [startDate, endDate, filterCabang, filterNomenklatur, filterNama]);

  // ===== Ringkasan Kartu Atas =====
  // Total Anggaran: tetap seperti logika sebelumnya — hanya pengajuan berstatus 'Baru'
  // (status 'Disetujui'), item 'Realokasi' tidak ikut dihitung.
  const totalAnggaran = filteredData
    .filter(item => item.status !== 'Disetujui (Realokasi)')
    .reduce((acc, curr) => acc + (curr.total || 0), 0);

  // Total Realisasi: SEMUA nominal realisasi yang sudah dilaporkan, baik dari pengajuan
  // biasa (status 'Disetujui') maupun dari pengajuan Realokasi (status 'Disetujui (Realokasi)').
  const totalRealisasi = filteredData.reduce((acc, curr) => acc + (curr.realisasi || 0), 0);

  const totalSelisih = totalAnggaran - totalRealisasi;


  const handleOpenModal = (item: Pengajuan) => {
    setSelectedItem(item);
    setRealisasiInput(item.realisasi || 0);
    setRealisasiDate(item.tanggalRealisasi || new Date().toISOString().split("T")[0]);
    setBuktiList(getBuktiList(item));
    setIsModalOpen(true);
  };

  const handleSubmitLaporan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;
    // Validasi terakhir: realisasi tidak boleh melebihi anggaran (selisih tidak boleh minus)
    if (realisasiInput > selectedItem.total) {
      alert(`Jumlah realisasi tidak boleh melebihi anggaran disetujui (Rp ${selectedItem.total.toLocaleString("id-ID")}).`);
      return;
    }
    setSubmitting(true);
    try {
      const selisih = selectedItem.total - realisasiInput;
      
      // Logic: Catat ke Arus Kas sebagai Pengeluaran
      // `tanggal` WAJIB berupa Timestamp: dulu ditulis sebagai string "YYYY-MM-DD",
      // dan Firestore mengurutkan string di bawah Timestamp sehingga data ini
      // terpotong oleh limit di halaman Arus Kas (pemasukan tampil 0).
      const baseArusKasData = {
        tanggal: toArusKasTimestamp(realisasiDate),
        cabang: selectedItem.cabang,
        nomenklatur: selectedItem.nomenklatur || "Realisasi Pengajuan", // Ambil dari pengajuan
        keterangan: selectedItem.barang, // Nama kegiatan/barang
        jenis: "Keluar",
        nominal: realisasiInput,
      };

      let arusKasId = selectedItem.arusKasId;

      if (arusKasId) {
        // Jika sudah ada ID arus kas (edit realisasi), update datanya
        await updateDoc(doc(db, "arus_kas", arusKasId), baseArusKasData).catch(async () => {
           // Jika dokumen arus kas tidak ditemukan (misal terhapus manual), buat baru
           const newDoc = await addDoc(collection(db, "arus_kas"), { ...baseArusKasData, createdAt: new Date() });
           arusKasId = newDoc.id;
        });
      } else {
        // Buat data arus kas baru
        const newDoc = await addDoc(collection(db, "arus_kas"), { ...baseArusKasData, createdAt: new Date() });
        arusKasId = newDoc.id;
      }

      await updateDoc(doc(db, "pengajuan", selectedItem.id), {
        realisasi: realisasiInput,
        selisih: selisih,
        buktiRealisasi: buktiList[0] || "", // Kompatibilitas data lama: URL pertama
        buktiRealisasiList: buktiList, // Semua bukti gambar
        arusKasId: arusKasId, // Simpan referensi ID Arus Kas
        tanggalRealisasi: realisasiDate
      });
      // Bersihkan file bukti yang dihapus dari Storage setelah data berhasil disimpan
      const buktiLama = getBuktiList(selectedItem);
      const dihapus = buktiLama.filter((u) => !buktiList.includes(u));
      await Promise.all(dihapus.map((u) => deleteBuktiFromStorage(u)));
      alert("Laporan realisasi berhasil disimpan dan tercatat di Arus Kas!");
      setIsModalOpen(false);
      fetchData();
    } catch (error) {
      console.error("Error saving realisasi:", error);
      alert("Gagal menyimpan laporan.");
    } finally {
      setSubmitting(false);
    }
  };

  // Upload satu atau beberapa gambar sekaligus ke Firebase Storage
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    // Kosongkan input agar file yang sama bisa dipilih ulang setelah dihapus
    e.target.value = "";
    if (files.length === 0) return;

    const sisaSlot = MAKS_BUKTI - buktiList.length;
    if (sisaSlot <= 0) {
      alert(`Maksimal ${MAKS_BUKTI} gambar bukti. Hapus salah satu gambar terlebih dahulu untuk menambah yang baru.`);
      return;
    }

    let filesToUpload = files;
    if (files.length > sisaSlot) {
      alert(`Maksimal ${MAKS_BUKTI} gambar. Hanya ${sisaSlot} gambar pertama yang akan diupload.`);
      filesToUpload = files.slice(0, sisaSlot);
    }

    setUploadingBukti(true);
    try {
      const uploaded: string[] = [];
      for (const file of filesToUpload) {
        if (!file.type.startsWith("image/")) continue;
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const storageRef = ref(storage, `bukti_realisasi/${selectedItem?.id || "umum"}/${Date.now()}_${safeName}`);
        await uploadBytes(storageRef, file);
        uploaded.push(await getDownloadURL(storageRef));
      }
      if (uploaded.length > 0) {
        setBuktiList((prev) => [...prev, ...uploaded]);
      }
    } catch (error) {
      console.error("Error uploading bukti:", error);
      alert("Gagal mengupload gambar bukti.");
    } finally {
      setUploadingBukti(false);
    }
  };

  // Hapus gambar dari daftar di modal. File di Storage baru dihapus saat laporan disimpan
  // (agar batal/tutup modal tidak menghilangkan bukti yang sudah tersimpan).
  const handleRemoveBukti = (url: string) => {
    if (!confirm("Hapus gambar bukti ini?")) return;
    setBuktiList((prev) => prev.filter((u) => u !== url));
  };

  // Hapus file di Firebase Storage berdasarkan download URL
  const deleteBuktiFromStorage = async (url: string) => {
    if (!url.includes("firebasestorage.googleapis.com")) return;
    try {
      const decoded = decodeURIComponent(url);
      const match = decoded.match(/\/o\/([^?]+)/);
      if (match && match[1]) {
        await deleteObject(ref(storage, match[1])).catch(() => {});
      }
    } catch {
      // Abaikan: file mungkin sudah terhapus / tidak bisa diakses
    }
  };

  const handleOpenViewBukti = (item: Pengajuan) => {
    const list = getBuktiList(item);
    if (list.length === 0) return;
    setViewBukti(list);
    setViewBuktiIndex(0);
  };

  // --- DOWNLOAD EXCEL (mengikuti filter tanggal/cabang/nomenklatur/nama yang aktif) ---
  const handleDownloadExcel = () => {
    if (filteredData.length === 0) {
      alert("Tidak ada data untuk didownload.");
      return;
    }

    try {
      const dataToExport = filteredData.map((item, i) => ({
        // Semua kolom yang tampil di tabel + kolom tambahan yang tersimpan di data
        "No": i + 1,
        "Tanggal Pengajuan": item.tanggal,
        "Nama Pengaju": item.pengaju,
        "Barang / Jasa": item.barang,
        "Nomenklatur": item.nomenklatur || "-",
        "Cabang": item.cabang,
        "Jenis Pengajuan": item.jenisPengajuan || "Baru",
        "Status Approval": item.status,
        "Anggaran (Rp)": item.total || 0,
        "Tanggal Realisasi": item.tanggalRealisasi || "-",
        "Realisasi (Rp)": item.realisasi || 0,
        "Selisih / Sisa (Rp)": item.selisih !== undefined ? item.selisih : "-",
        "Bukti Realisasi": getBuktiList(item).length > 0 ? `Ada (${getBuktiList(item).length} gambar)` : "-",
        "ID Arus Kas": item.arusKasId || "-",
      }));

      const worksheet = XLSX.utils.json_to_sheet(dataToExport);
      worksheet["!cols"] = [
        { wch: 5 },  // No
        { wch: 16 }, // Tanggal Pengajuan
        { wch: 22 }, // Nama Pengaju
        { wch: 32 }, // Barang / Jasa
        { wch: 22 }, // Nomenklatur
        { wch: 18 }, // Cabang
        { wch: 14 }, // Jenis Pengajuan
        { wch: 22 }, // Status Approval
        { wch: 16 }, // Anggaran
        { wch: 16 }, // Tanggal Realisasi
        { wch: 16 }, // Realisasi
        { wch: 18 }, // Selisih
        { wch: 14 }, // Bukti
        { wch: 20 }, // ID Arus Kas
      ];

      // Format angka ribuan untuk kolom nominal (Anggaran, Realisasi, Selisih)
      const range = XLSX.utils.decode_range(worksheet["!ref"] as string);
      for (let r = range.s.r + 1; r <= range.e.r; r++) {
        for (const c of [8, 10, 11]) {
          const cell = worksheet[XLSX.utils.encode_cell({ r, c })];
          if (cell && cell.t === "n") {
            cell.z = "#,##0";
          }
        }
      }

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Realisasi Anggaran");

      const cabangNama = filterCabang ? filterCabang.replace(/\s+/g, "_") : "Semua_Cabang";
      XLSX.writeFile(
        workbook,
        `Laporan_Realisasi_${cabangNama}_${startDate || "awal"}-${endDate || "sekarang"}.xlsx`
      );
    } catch (error) {
      console.error("Gagal membuat Excel:", error);
      alert("Gagal mendownload Excel. Pastikan library xlsx terinstall (npm install xlsx).");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-gray-800">Realisasi Anggaran</h1>
        
        {/* Filter Area */}
        <div className="flex flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">Dari:</span>
            <input 
              type="date" 
              className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900"
              value={startDate} 
              onChange={(e) => setStartDate(e.target.value)}
            />
            <span className="text-sm text-gray-600">Sampai:</span>
            <input 
              type="date" 
              className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900"
              value={endDate} 
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
          <select 
            className={`border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900 ${["Kepala Sekolah", "Guru", "Caregiver"].includes(currentUser?.role) ? "bg-gray-100 cursor-not-allowed" : ""}`} 
            value={filterCabang} 
            onChange={(e) => setFilterCabang(e.target.value)}
            disabled={isRoleIn(currentUser?.role, ["Kepala Sekolah", "Guru", "Caregiver"])}
          >
            {!isRoleIn(currentUser?.role, ["Kepala Sekolah", "Guru", "Caregiver"]) && <option value="">Semua Cabang</option>}
            {cabangList.map((c) => <option key={c.id} value={c.nama}>{c.nama}</option>)}
          </select>
          <select className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900" value={filterNomenklatur} onChange={(e) => setFilterNomenklatur(e.target.value)}>
            <option value="">Semua Nomenklatur</option>
            {nomenklaturList.map((n) => (
              <option key={n.id} value={n.nama}>{n.nama}</option>
            ))}
          </select>
          <input 
            type="text" 
            placeholder="Cari Nama Pengaju" 
            className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900"
            value={filterNama}
            onChange={(e) => setFilterNama(e.target.value)}
          />
          <button className="bg-gray-100 p-2 rounded-lg text-gray-600 hover:bg-gray-200">
            <Filter className="w-4 h-4" />
          </button>
          <button
            onClick={handleDownloadExcel}
            disabled={loading || filteredData.length === 0}
            className="bg-emerald-600 text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-emerald-700 transition text-sm disabled:opacity-50 disabled:cursor-not-allowed"
            title="Download semua data (sesuai filter) ke Excel"
          >
            <FileSpreadsheet className="w-4 h-4" /> Download Excel
          </button>
        </div>
      </div>

      {/* Cards Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Card Total Anggaran */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 rounded-full bg-blue-50 text-blue-600">
            <Wallet className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm text-gray-500">Total Anggaran</p>
            <h3 className="text-xl font-bold text-gray-800">Rp {totalAnggaran.toLocaleString("id-ID")}</h3>
          </div>
        </div>

        {/* Card Total Realisasi */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 rounded-full bg-green-50 text-green-600">
            <TrendingUp className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm text-gray-500">Total Realisasi</p>
            <h3 className="text-xl font-bold text-green-600">Rp {totalRealisasi.toLocaleString("id-ID")}</h3>
          </div>
        </div>

        {/* Card Total Selisih */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 rounded-full bg-orange-50 text-orange-600">
            <TrendingDown className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm text-gray-500">Total Selisih (Sisa)</p>
            <h3 className={`text-xl font-bold ${totalSelisih < 0 ? "text-red-600" : "text-orange-600"}`}>Rp {totalSelisih.toLocaleString("id-ID")}</h3>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600 min-w-[900px]">
          <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
            <tr>
              <th className="p-4">No</th>
              <th className="p-4">Nama Pengaju</th>
              <th className="p-4">Kegiatan / Nomenklatur</th>
              <th className="p-4">Cabang</th>
              <th className="p-4">Anggaran</th>
              <th className="p-4">Realisasi</th>
              <th className="p-4">Selisih</th>
              <th className="p-4">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {loading ? (
              <tr><td colSpan={7} className="p-8 text-center">Memuat data...</td></tr>
            ) : filteredData.length === 0 ? (
              <tr><td colSpan={7} className="p-8 text-center">Tidak ada data anggaran disetujui pada periode ini.</td></tr>
            ) : (
              currentItems.map((item, index) => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="p-4">{indexOfFirstItem + index + 1}</td>
                  <td className="p-4">
                    <div className="font-medium text-gray-900">{item.pengaju}</div>
                    {item.tanggal && (
                      <div className="text-xs text-gray-500 mt-0.5">{item.tanggal}</div>
                    )}
                  </td>
                  <td className="p-4">
                    <div className="font-medium text-gray-900">{item.barang}</div>
                    <div className="text-xs text-gray-500">{item.nomenklatur}</div>
                  </td>
                  <td className="p-4">{item.cabang}</td>
                  <td className="p-4">
                    <div>Rp {item.total.toLocaleString("id-ID")}</div>
                    {item.jenisPengajuan && (
                      <div className={`text-xs font-medium mt-1 ${item.jenisPengajuan === 'Realokasi' ? 'text-blue-600' : 'text-gray-500'}`}>{item.jenisPengajuan}</div>
                    )}
                  </td>
                  <td className={`p-4 font-medium ${item.realisasi ? "text-green-600" : "text-gray-400"}`}>
                    {item.realisasi ? `Rp ${item.realisasi.toLocaleString("id-ID")}` : "-"}
                  </td>
                  <td className={`p-4 ${item.selisih && item.selisih < 0 ? "text-red-500" : "text-gray-500"}`}>
                    {item.selisih !== undefined ? `Rp ${item.selisih.toLocaleString("id-ID")}` : "-"}
                  </td>
                  <td className="p-4 flex items-center gap-2">
                    <button 
                      onClick={() => handleOpenModal(item)}
                      className="p-2 text-[#581c87] hover:bg-[#581c87]/10 rounded-lg flex items-center gap-1" 
                      title="Lapor Realisasi"
                    >
                      <FileText className="w-4 h-4" />
                    </button>
                    {getBuktiList(item).length > 0 && (
                      <button 
                        onClick={() => handleOpenViewBukti(item)}
                        className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg flex items-center gap-1 relative" 
                        title={`Lihat Bukti (${getBuktiList(item).length} gambar)`}
                      >
                        <Eye className="w-4 h-4" />
                        {getBuktiList(item).length > 1 && (
                          <span className="absolute -top-1 -right-1 bg-blue-600 text-white text-[10px] font-bold rounded-full min-w-[16px] h-4 flex items-center justify-center px-1">
                            {getBuktiList(item).length}
                          </span>
                        )}
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </div>

      {/* Muat halaman berikutnya (data lebih lama) */}
      {hasMore && !loading && (
        <div className="flex justify-center">
          <button
            onClick={loadMore}
            disabled={isLoadingMore}
            className="px-4 py-2 rounded-lg border border-[#581c87] text-[#581c87] text-sm font-medium hover:bg-[#581c87]/5 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {isLoadingMore ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            {isLoadingMore ? "Memuat data..." : "Muat lebih banyak"}
          </button>
        </div>
      )}

      {/* Pagination */}
      {!loading && filteredData.length > 0 && (
        <div className="flex flex-col md:flex-row justify-between items-center gap-4">
          <p className="text-sm text-gray-600">
            Menampilkan {indexOfFirstItem + 1} hingga {Math.min(indexOfLastItem, filteredData.length)} dari {filteredData.length} data
            {hasMore && " (data lebih lama belum dimuat)"}
          </p>
          
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
              disabled={currentPage === 1}
              className="p-2 border rounded-lg hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1">
              {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
                let pageNum;
                if (totalPages <= 5) {
                  pageNum = i + 1;
                } else if (currentPage <= 3) {
                  pageNum = i + 1;
                } else if (currentPage >= totalPages - 2) {
                  pageNum = totalPages - 4 + i;
                } else {
                  pageNum = currentPage - 2 + i;
                }

                return (
                  <button
                    key={pageNum}
                    onClick={() => setCurrentPage(pageNum)}
                    className={`w-8 h-8 flex items-center justify-center rounded-lg text-sm font-medium transition ${
                      currentPage === pageNum
                        ? "bg-[#581c87] text-white"
                        : "text-gray-600 hover:bg-gray-100"
                    }`}
                  >
                    {pageNum}
                  </button>
                );
              })}
            </div>

            <button
              onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
              disabled={currentPage === totalPages}
              className="p-2 border rounded-lg hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Modal Laporan Realisasi */}
      {isModalOpen && selectedItem && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">Laporan Realisasi</h3>
              <button onClick={() => setIsModalOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitLaporan} className="p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Tanggal Realisasi</label>
                  <input required type="date" className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                    value={realisasiDate} onChange={(e) => setRealisasiDate(e.target.value)} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Kegiatan / Barang</label>
                  <input disabled type="text" className="w-full border rounded-lg p-2 bg-gray-100 text-gray-600" value={selectedItem.barang} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Nomenklatur</label>
                  <input disabled type="text" className="w-full border rounded-lg p-2 bg-gray-100 text-gray-600" value={selectedItem.nomenklatur || "-"} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Anggaran Disetujui</label>
                  <input disabled type="text" className="w-full border rounded-lg p-2 bg-gray-100 text-gray-800 font-bold" value={`Rp ${selectedItem.total.toLocaleString("id-ID")}`} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Jumlah Realisasi (Rp)</label>
                  <input required type="text" className={`w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900 ${isRealisasiMelebihi ? "border-red-400 focus:ring-red-300" : ""}`}
                    value={realisasiInput === 0 ? "" : realisasiInput.toLocaleString("id-ID")}
                    onChange={(e) => {
                      const rawValue = e.target.value.replace(/\./g, "");
                      const numeric = Number(rawValue);
                      if (!isNaN(numeric)) {
                        // Cegah input melebihi total anggaran agar selisih (sisa) tidak minus
                        const maxAllowed = selectedItem.total;
                        setRealisasiInput(numeric > maxAllowed ? maxAllowed : numeric);
                      }
                    }}
                    placeholder="0" />
                  <p className={`text-xs mt-1 ${isRealisasiMelebihi ? "text-red-600" : "text-gray-400"}`}>
                    Maksimal: Rp {selectedItem.total.toLocaleString("id-ID")}
                    {isRealisasiMelebihi && " — melebihi batas, otomatis dipotong."}
                  </p>
                </div>
                <div className="bg-blue-50 p-3 rounded-lg border border-blue-100">
                  <label className="block text-xs font-medium text-blue-600 mb-1">Selisih (Sisa Anggaran)</label>
                  <div className={`text-lg font-bold ${(selectedItem.total - realisasiInput) < 0 ? "text-red-600" : "text-blue-700"}`}>
                    Rp {(selectedItem.total - realisasiInput).toLocaleString("id-ID")}
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Bukti Realisasi (Gambar) <span className="text-xs font-normal text-gray-500">({buktiList.length}/{MAKS_BUKTI})</span>
                </label>
                <input 
                  type="file" 
                  accept="image/*"
                  multiple
                  onChange={handleFileChange}
                  disabled={uploadingBukti || buktiList.length >= MAKS_BUKTI}
                  className="w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-purple-50 file:text-[#581c87] hover:file:bg-purple-100 disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <p className="text-xs text-gray-400 mt-1">Bisa pilih lebih dari 1 gambar sekaligus (maks. {MAKS_BUKTI}).</p>
                {uploadingBukti && (
                  <div className="mt-2 flex items-center gap-2 text-sm text-[#581c87]">
                    <Loader2 className="w-4 h-4 animate-spin" /> Mengupload gambar...
                  </div>
                )}
                {buktiList.length > 0 && (
                  <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {buktiList.map((url, idx) => (
                      <div key={`${url}-${idx}`} className="relative group border rounded-lg overflow-hidden bg-gray-50">
                        <img src={url} alt={`Bukti ${idx + 1}`} className="w-full h-24 object-cover cursor-pointer" onClick={() => { setViewBukti(buktiList); setViewBuktiIndex(idx); }} />
                        <button
                          type="button"
                          onClick={() => handleRemoveBukti(url)}
                          className="absolute top-1 right-1 bg-red-500 text-white rounded-full p-1 hover:bg-red-600 shadow"
                          title="Hapus gambar"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <button disabled={submitting || uploadingBukti} type="submit" className="w-full bg-[#581c87] text-white py-2 rounded-lg hover:bg-[#45156b] transition font-medium mt-2 flex justify-center items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed">
                <Save className="w-4 h-4" /> {submitting ? "Menyimpan..." : (selectedItem.arusKasId ? "Perbarui Realisasi" : "Kirim Realisasi")}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Lihat Bukti */}
      {viewBukti && viewBukti.length > 0 && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setViewBukti(null)}>
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">
                Bukti Realisasi {viewBukti.length > 1 && <span className="text-sm font-normal text-gray-500">({viewBuktiIndex + 1} / {viewBukti.length})</span>}
              </h3>
              <button onClick={() => setViewBukti(null)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="relative p-4 flex justify-center items-center bg-gray-100">
              {viewBukti.length > 1 && (
                <button
                  type="button"
                  onClick={() => setViewBuktiIndex((i) => (i - 1 + viewBukti.length) % viewBukti.length)}
                  className="absolute left-3 bg-white/90 hover:bg-white rounded-full p-2 shadow text-gray-700 z-10"
                  title="Sebelumnya"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              <img src={viewBukti[viewBuktiIndex]} alt={`Bukti ${viewBuktiIndex + 1}`} className="max-h-[70vh] object-contain rounded-lg shadow-sm" />
              {viewBukti.length > 1 && (
                <button
                  type="button"
                  onClick={() => setViewBuktiIndex((i) => (i + 1) % viewBukti.length)}
                  className="absolute right-3 bg-white/90 hover:bg-white rounded-full p-2 shadow text-gray-700 z-10"
                  title="Berikutnya"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>
            {viewBukti.length > 1 && (
              <div className="p-3 border-t bg-white flex gap-2 overflow-x-auto">
                {viewBukti.map((url, idx) => (
                  <button
                    key={`${url}-${idx}`}
                    type="button"
                    onClick={() => setViewBuktiIndex(idx)}
                    className={`shrink-0 w-16 h-16 rounded-md overflow-hidden border-2 transition ${idx === viewBuktiIndex ? "border-[#581c87]" : "border-transparent opacity-70 hover:opacity-100"}`}
                  >
                    <img src={url} alt={`Thumbnail ${idx + 1}`} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
