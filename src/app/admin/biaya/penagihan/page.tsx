"use client";

import { useState, useEffect, useMemo, useRef } from 'react';
import { useUser } from '@/contexts/UserContext';
import { readPenagihanFilter, writePenagihanFilter } from '@/lib/penagihanFilter';
import { db, auth } from "@/lib/firebase";
import { MASTER_MAX } from '@/lib/firestoreQuery';
import {
  collection,
  query,
  orderBy,
  limit,
  getDocs,
  doc,
  where,
  writeBatch,
} from "firebase/firestore";
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { format } from 'date-fns';
import Link from 'next/link';
import { Eye, Send, Loader2, Plus, X, Search } from 'lucide-react';

// --- INTERFACES ---
interface Siswa {
  id: string;
  nama: string;
  cabang: string;
  kelas: string;
  noWA?: string;
}

interface Tagihan {
  id: string;
  siswaId: string;
  bulan: string;
  tahun: string;
  status: 'Lunas' | 'Belum Lunas';
  nominal?: number;
  dibayar?: number;
  jenisBiaya?: string;
  // Riwayat/status notifikasi penagihan terakhir (ditulis oleh API /api/notifikasi/tagihan)
  notifikasiTagihan?: {
    status?: 'terkirim' | 'gagal' | 'dilewati' | string;
    sentAt?: { toDate?: () => Date } | Date | string;
    recipient?: string;
    reason?: string;
  };
}

interface Cabang {
  id: string;
  nama: string;
}

interface Kelas {
  id: string;
  namaKelas: string;
  cabang: string;
}

interface JenisBiaya {
  id: string;
  nama: string;
  nominal: number;
  diskon?: number; // Persentase diskon (0-100)
  penerapan: 'semua' | 'cabang_tertentu' | 'kelas_tertentu';
  cabangIds?: string[];
  kelasIds?: string[];
}

// Hitung nominal setelah diskon
const hitungSetelahDiskon = (nominal: number, diskon?: number) => {
  const nilaiDiskon = Math.min(Math.max(diskon || 0, 0), 100);
  return Math.round(nominal * (1 - nilaiDiskon / 100));
};

interface SiswaWithStatus extends Siswa {
  statusPembayaran: 'Lunas' | 'Belum Lunas';
}

// Cek apakah nama tagihan (jenis biaya) mengandung kata "SPP" (mis. "SPP Bulanan", "SPP + Kegiatan")
const isTagihanSPP = (tagihan: Pick<Tagihan, 'jenisBiaya'>) =>
  /\bSPP\b/i.test(tagihan.jenisBiaya || '');

const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const currentYear = new Date().getFullYear();
const years = Array.from({ length: 5 }, (_, i) => (currentYear - 2 + i).toString());

// Ambil Date dari nilai timestamp Firestore / Date / string
type DateLike = Date | { toDate: () => Date } | { seconds: number } | string | null | undefined;
const toDate = (value: DateLike): Date | null => {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'string') {
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  if (typeof (value as { seconds: number }).seconds === 'number') {
    return new Date((value as { seconds: number }).seconds * 1000);
  }
  return null;
};

export default function PenagihanPage() {
  // Data user (role & cabang) sudah dimuat admin layout & di-cache di localStorage.
  // Dibaca dari konteks agar halaman ini tidak perlu query `guru` lagi (hemat 1 round-trip).
  const { userData } = useUser();

  // --- STATE MANAGEMENT ---
  const [siswaList, setSiswaList] = useState<Siswa[]>([]);
  // Tagihan untuk periode (bulan+tahun) terpilih, diambil penuh tanpa batas 500 dokumen
  const [tagihanPeriodeList, setTagihanPeriodeList] = useState<Tagihan[]>([]);
  const [cabangList, setCabangList] = useState<Cabang[]>([]);
  const [kelasList, setKelasList] = useState<Kelas[]>([]);
  const [jenisBiayaList, setJenisBiayaList] = useState<JenisBiaya[]>([]);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  // Filter State
  const [filterTahun, setFilterTahun] = useState<string>(currentYear.toString());
  const [filterBulan, setFilterBulan] = useState<string>(months[new Date().getMonth()]);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all'|'paid'|'unpaid'>('all');
  const [filterCabang, setFilterCabang] = useState<string>("");
  const [userRole, setUserRole] = useState<string>("");
  const [userCabangNama, setUserCabangNama] = useState<string>("");
  const [filterKelas, setFilterKelas] = useState<string>("");
  // Hanya SPP: hanya hitung tagihan yang nama tagihannya (jenisBiaya) mengandung kata "SPP"
  const [hanyaSPP, setHanyaSPP] = useState<boolean>(false);
  const [filteredSiswaList, setFilteredSiswaList] = useState<SiswaWithStatus[]>([]);
  const [kelasOptions, setKelasOptions] = useState<Kelas[]>([]);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 15;

  // Bulk Add Modal State
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [sendingTagihanId, setSendingTagihanId] = useState<string | null>(null);

  // Tagihan pada periode (bulan/tahun) terpilih, mengikuti filter "Hanya SPP".
  // Sumber data: satu query per periode (cukup; tidak perlu listener realtime
  // seluruh koleksi yang boros dan membuat loading lambat).
  const tagihanPeriode = useMemo(() => {
    return tagihanPeriodeList.filter(t => {
      if (t.bulan !== filterBulan || t.tahun !== filterTahun) return false;
      if (hanyaSPP && !isTagihanSPP(t)) return false;
      return true;
    });
  }, [tagihanPeriodeList, filterBulan, filterTahun, hanyaSPP]);

  // Peta siswaId -> daftar SEMUA tagihan siswa pada periode terpilih.
  // Satu periode bisa berisi beberapa tagihan (mis. SPP + Kegiatan + Uang Gedung),
  // jadi jangan hanya menyimpan satu tagihan per siswa.
  const tagihanBySiswa = useMemo(() => {
    const map: Record<string, Tagihan[]> = {};
    tagihanPeriode.forEach(t => {
      if (!map[t.siswaId]) map[t.siswaId] = [];
      map[t.siswaId].push(t);
    });
    return map;
  }, [tagihanPeriode]);

  // Tagihan yang dipakai untuk status/ringkasan/notifikasi siswa:
  // - prioritas: tagihan yang masih ada sisa pembayaran (nominal - dibayar > 0)
  // - jika semua sudah lunas: tagihan pertama (agar kolom "Terkirim" tetap tampil)
  const getTagihanUtama = (siswaId: string): Tagihan | undefined => {
    const list = tagihanBySiswa[siswaId];
    if (!list || list.length === 0) return undefined;
    return list.find(t => (t.nominal || 0) - (t.dibayar || 0) > 0) || list[0];
  };

  // Ringkasan sesuai filter: jumlah siswa & total nominal tagihan
  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(value);
  };
  const ringkasan = useMemo(() => {
    const jumlahSiswa = filteredSiswaList.length;
    // Total nominal = jumlahkan SEMUA tagihan (per jenis biaya) milik siswa yang
    // tampil, bukan hanya satu tagihan per siswa.
    let totalNominal = 0;
    filteredSiswaList.forEach(s => {
      const list = tagihanBySiswa[s.id];
      if (list) list.forEach(t => { totalNominal += t.nominal || 0; });
    });
    // Sisa tagihan belum dibayar (nominal - dibayar) untuk periode & siswa terpilih
    let totalSisa = 0;
    filteredSiswaList.forEach(s => {
      const list = tagihanBySiswa[s.id];
      if (list) list.forEach(t => { totalSisa += Math.max((t.nominal || 0) - (t.dibayar || 0), 0); });
    });
    return { jumlahSiswa, totalNominal, totalSisa };
  }, [filteredSiswaList, tagihanBySiswa]);

  // --- KIRIM NOTIFIKASI TAGIHAN ---
  const handleKirimTagihan = async (siswaId: string) => {
    // Kirim untuk tagihan periode terpilih yang masih ada sisa pembayaran.
    // Dulu hanya tagihan pertama yang diambil, sehingga tagihan lain pada
    // periode yang sama (mis. Kegiatan) tidak pernah tertagih.
    const daftarTagihan = (tagihanBySiswa[siswaId] || []).filter(
      t => (t.nominal || 0) - (t.dibayar || 0) > 0
    );

    if (daftarTagihan.length === 0) {
      alert(`Tidak ada tagihan belum lunas untuk ${filterBulan} ${filterTahun}.`);
      return;
    }

    setSendingTagihanId(daftarTagihan[0].id);
    const gagal: string[] = [];
    try {
      for (const tagihan of daftarTagihan) {
        const response = await fetch('/api/notifikasi/tagihan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tagihanId: tagihan.id }),
        });
        const data = await response.json();
        if (data.error || data.skipped) {
          gagal.push(`${tagihan.jenisBiaya || tagihan.id}: ${data.error || data.reason || 'dilewati'}`);
        }
      }

      if (gagal.length === 0) {
        alert(`Notifikasi tagihan (${daftarTagihan.length} tagihan) berhasil dikirim ke WhatsApp siswa.`);
      } else if (gagal.length === daftarTagihan.length) {
        alert(`Gagal mengirim notifikasi:\n${gagal.join('\n')}`);
      } else {
        alert(`Sebagian notifikasi terkirim. Gagal:\n${gagal.join('\n')}`);
      }
    } catch (error) {
      console.error('Error mengirim notifikasi tagihan:', error);
      alert('Terjadi kesalahan saat mengirim notifikasi.');
    } finally {
      setSendingTagihanId(null);
    }
  };

  // --- DATA FETCHING & AUTH ---
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
    return () => unsubscribe();
  }, []);

  // Role & cabang user dibaca dari UserContext (sudah di-cache admin layout di
  // localStorage) agar halaman ini tidak perlu query `guru` lagi saat dibuka.
  useEffect(() => {
    if (userData?.role) setUserRole(userData.role);
    if (userData?.cabang) setUserCabangNama(userData.cabang);
  }, [userData]);

  // Pulihkan filter tersimpan (mis. saat kembali dari halaman detail tagihan
  // siswa) agar cabang/kelas/tahun/bulan/status/pencarian dan halaman aktif
  // tidak hilang. Hanya dilakukan sekali setelah email user diketahui.
  const restoredRef = useRef(false);
  const restoringRef = useRef(true);
  useEffect(() => {
    if (!currentUser) return; // tunggu auth siap (email belum ada)
    if (restoredRef.current) return;
    restoredRef.current = true;
    const saved = readPenagihanFilter(currentUser.email);
    if (saved) {
      if (typeof saved.filterTahun === 'string' && saved.filterTahun) setFilterTahun(saved.filterTahun);
      if (typeof saved.filterBulan === 'string' && saved.filterBulan) setFilterBulan(saved.filterBulan);
      if (typeof saved.searchTerm === 'string') setSearchTerm(saved.searchTerm);
      if (saved.statusFilter === 'all' || saved.statusFilter === 'paid' || saved.statusFilter === 'unpaid') {
        setStatusFilter(saved.statusFilter);
      }
      if (typeof saved.filterCabang === 'string') setFilterCabang(saved.filterCabang);
      if (typeof saved.filterKelas === 'string') setFilterKelas(saved.filterKelas);
      if (typeof saved.hanyaSPP === 'boolean') setHanyaSPP(saved.hanyaSPP);
      if (typeof saved.currentPage === 'number' && saved.currentPage > 0) setCurrentPage(saved.currentPage);
    }
    // Buka kunci penulisan setelah satu tick agar nilai state hasil restore
    // sudah ter-commit sebelum penyimpanan otomatis berjalan.
    const t = window.setTimeout(() => { restoringRef.current = false; }, 0);
    return () => window.clearTimeout(t);
  }, [currentUser]);

  // Simpan filter setiap kali berubah supaya tetap ada saat user pindah ke
  // halaman detail tagihan siswa lalu kembali ke sini.
  useEffect(() => {
    if (!currentUser || restoringRef.current) return;
    writePenagihanFilter(currentUser.email, {
      filterTahun,
      filterBulan,
      searchTerm,
      statusFilter,
      filterCabang,
      filterKelas,
      hanyaSPP,
      currentPage,
    });
  }, [currentUser, filterTahun, filterBulan, searchTerm, statusFilter, filterCabang, filterKelas, hanyaSPP, currentPage]);

  // Paksa simpan segera saat link ke detail diklik, agar filter/pencarian tidak
  // hilang walau user langsung bolak-balik tanpa menunggu state ter-commit.
  const persistFilterNow = () => {
    if (!currentUser) return;
    writePenagihanFilter(currentUser.email, {
      filterTahun,
      filterBulan,
      searchTerm,
      statusFilter,
      filterCabang,
      filterKelas,
      hanyaSPP,
      currentPage,
    });
  };

  // Kunci filter cabang sesuai cabang Kepala Sekolah (butuh cabangList untuk resolve ID)
  useEffect(() => {
    if (userRole === "Kepala Sekolah" && userCabangNama && cabangList.length > 0) {
      const cabangKS = cabangList.find(c => c.nama === userCabangNama);
      if (cabangKS) setFilterCabang(cabangKS.id);
    }
  }, [userRole, userCabangNama, cabangList]);

  // Fetch data master (cabang, kelas, siswa, jenis biaya) SEKALI saja ketika
  // user sudah login. Dulu keempat query ini berada di dalam `Promise.all`
  // yang menunggu SEMUA selesai sehingga tabel baru tampil setelah semua data
  // (termasuk siswa yang paling banyak) selesai diunduh. Sekarang digabung
  // dalam satu `Promise.all` yang sama (tanpa ditangguhkan oleh data lain),
  // dan tagihan periode diambil paralel terpisah di bawah.
  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;

    const fetchData = async () => {
      setLoading(true);
      try {
        const [cabangSnap, kelasSnap, siswaSnap, jenisBiayaSnap] = await Promise.all([
          getDocs(query(collection(db, "cabang"), orderBy("nama", "asc"), limit(MASTER_MAX))),
          getDocs(query(collection(db, "kelas"), orderBy("namaKelas", "asc"), limit(MASTER_MAX))),
          getDocs(query(collection(db, "siswa"), where("status", "==", "Aktif"), orderBy("nama", "asc"), limit(MASTER_MAX))),
          getDocs(query(collection(db, "jenis_biaya"), orderBy("nama", "asc"), limit(MASTER_MAX))),
        ]);

        if (cancelled) return;
        const cabangData = cabangSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Cabang));
        const kelasData = kelasSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Kelas));
        const siswaData = siswaSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Siswa));
        const jenisBiayaData = jenisBiayaSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as JenisBiaya));

        setCabangList(cabangData);
        setKelasList(kelasData);
        setSiswaList(siswaData);
        setJenisBiayaList(jenisBiayaData);

      } catch (error) {
        console.error("Error fetching data: ", error);
        if (!cancelled) alert("Gagal memuat data. Silakan coba lagi.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchData();
    return () => { cancelled = true; };
  }, [currentUser]);

  // Data tagihan TEPAT untuk periode terpilih (bulan + tahun).
  // Query ini kecil karena difilter 2 field, dan tidak lagi memakai listener
  // realtime seluruh koleksi (yang dulu mengunduh sampai 500 dokumen tiap
  // halaman dibuka dan menjadi penyebab utama loading lama).
  useEffect(() => {
    if (!currentUser) return;

    let cancelled = false;
    const fetchTagihanPeriode = async () => {
      try {
        const snap = await getDocs(
          query(
            collection(db, "tagihan_siswa"),
            where("tahun", "==", filterTahun),
            where("bulan", "==", filterBulan),
            limit(MASTER_MAX)
          )
        );
        if (cancelled) return;
        setTagihanPeriodeList(snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Tagihan)));
      } catch (error) {
        console.error("Error fetching tagihan periode:", error);
        if (!cancelled) setTagihanPeriodeList([]);
      }
    };

    fetchTagihanPeriode();
    return () => { cancelled = true; };
  }, [currentUser, filterBulan, filterTahun]);

  // --- FILTERING LOGIC ---
  // Catatan: filter kelas TIDAK lagi di-reset otomatis saat filterCabang / data
  // master berubah. Dulu `setFilterKelas("")` dipanggil di sini, sehingga saat
  // halaman di-mount ulang (kembali dari detail tagihan siswa) filter kelas yang
  // sudah dipulihkan dari penyimpanan langsung terhapus. Reset sekarang hanya
  // dilakukan lewat handler onChange Filter Cabang (lihat JSX) dan saat filter
  // kelas tersimpan sudah tidak valid untuk cabang terpilih (di bawah).
  useEffect(() => {
    // Selama data master (`kelasList`/`cabangList`) belum selesai dimuat, jangan
    // menyimpulkan bahwa filter kelas tersimpan tidak valid -> biarkan dulu.
    if (kelasList.length === 0 || (filterCabang && cabangList.length === 0)) {
      return;
    }
    // Update kelas options when cabang filter changes
    if (filterCabang) {
      const selectedCabang = cabangList.find(c => c.id === filterCabang);
      const options = kelasList.filter(k => k.cabang === selectedCabang?.nama);
      setKelasOptions(options);
      // Pastikan filter kelas bukan milik cabang lain / sudah tidak ada.
      setFilterKelas(prev => (prev && !options.some(k => k.id === prev) ? "" : prev));
    } else {
      setKelasOptions(kelasList);
      setFilterKelas(prev => (prev && !kelasList.some(k => k.id === prev) ? "" : prev));
    }
  }, [filterCabang, cabangList, kelasList]);

  useEffect(() => {
    // Proses siswa untuk menambahkan status pembayaran (berdasarkan SEMUA tagihan periode + filter SPP)
    const siswaWithStatus: SiswaWithStatus[] = siswaList.map(siswa => {
      const hasUnpaidBill = (tagihanBySiswa[siswa.id] || []).some(
        tagihan => (tagihan.nominal || 0) - (tagihan.dibayar || 0) > 0
      );
      return {
        ...siswa,
        statusPembayaran: hasUnpaidBill ? 'Belum Lunas' : 'Lunas'
      };
    });


    // Filter berdasarkan cabang dan kelas
    let filtered = siswaWithStatus;

    if (filterCabang) {
      const selectedCabang = cabangList.find(c => c.id === filterCabang);
      if (selectedCabang) {
        filtered = filtered.filter(siswa => siswa.cabang === selectedCabang.nama);
      }
    }

    if (statusFilter === 'paid') {
      filtered = filtered.filter(siswa => siswa.statusPembayaran === 'Lunas');
    } else if (statusFilter === 'unpaid') {
      filtered = filtered.filter(siswa => siswa.statusPembayaran === 'Belum Lunas');
    }

    if (searchTerm.trim()) {
      const normalizedSearchTerm = searchTerm.trim().toLowerCase();
      filtered = filtered.filter(siswa =>
        siswa.nama.toLowerCase().includes(normalizedSearchTerm)
      );
    }

    if (filterKelas) {
      const selectedKelas = kelasList.find(k => k.id === filterKelas);
      if (selectedKelas) {
        filtered = filtered.filter(siswa => siswa.kelas === selectedKelas.namaKelas);
      }
    }

    setFilteredSiswaList(filtered);
  }, [filterCabang, filterKelas, tagihanBySiswa, searchTerm, statusFilter, siswaList, cabangList, kelasList]);

  // Reset ke halaman 1 saat filter berubah.
  // Data yang baru selesai dimuat (`siswaList`) TIDAK ikut mem-reset halaman,
  // karena saat kembali dari detail tagihan halaman tersimpan mungkin sudah
  // dipulihkan sebelum data siswa selesai diunduh. `tagihanBySiswa` juga tidak
  // di-reset karena pemuatan tagihan periode mengubahnya di latar belakang.
  const skipFilterPageResetRef = useRef(true);
  useEffect(() => {
    if (skipFilterPageResetRef.current) {
      skipFilterPageResetRef.current = false;
      return;
    }
    setCurrentPage(1);
  }, [filterCabang, filterKelas, filterTahun, filterBulan, searchTerm, statusFilter, hanyaSPP]);

  // Pagination Logic
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentItems = filteredSiswaList.slice(indexOfFirstItem, indexOfLastItem);
  const totalPages = Math.ceil(filteredSiswaList.length / itemsPerPage);

  const getPageNumbers = () => {
    const maxButtons = 5;
    if (totalPages <= maxButtons) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    if (currentPage <= 3) return [1, 2, 3, 4, 5];
    if (currentPage >= totalPages - 2) {
      return Array.from({ length: maxButtons }, (_, i) => totalPages - maxButtons + 1 + i);
    }
    return [currentPage - 2, currentPage - 1, currentPage, currentPage + 1, currentPage + 2];
  };

  // --- RENDER ---
  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-gray-800">Penagihan Biaya Sekolah</h1>
        <button
          onClick={() => setIsBulkModalOpen(true)}
          className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition"
        >
          <Plus className="w-4 h-4" /> Tambah Penagihan Massal
        </button>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 bg-white p-4 rounded-xl shadow-sm border border-gray-100">
        <div className="flex-1">
          <label className="block text-sm font-medium text-gray-700 mb-1">Filter Cabang</label>
          <select
            value={filterCabang}
            onChange={(e) => {
              setFilterCabang(e.target.value);
              // Ganti cabang secara manual -> kelas dari cabang lama tidak berlaku
              setFilterKelas("");
            }}
            disabled={userRole === "Kepala Sekolah"}
            className={`w-full max-w-xs border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-sm ${userRole === "Kepala Sekolah" ? "bg-gray-100 cursor-not-allowed" : ""}`}
          >
            {userRole !== "Kepala Sekolah" && <option value="">Semua Cabang</option>}
            {cabangList.map(c => <option key={c.id} value={c.id}>{c.nama}</option>)}
          </select>
        </div>
        <div className="flex-1">
          <label className="block text-sm font-medium text-gray-700 mb-1">Filter Kelas</label>
          <select
            value={filterKelas}
            onChange={(e) => setFilterKelas(e.target.value)}
            className="w-full max-w-xs border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-sm"
            disabled={!filterCabang && kelasOptions.length === kelasList.length}
          >
            <option value="">Semua Kelas</option>
            {kelasOptions.map(k => <option key={k.id} value={k.id}>{k.namaKelas}</option>)}
          </select>
        </div>
        <div className="flex-1">
          <label className="block text-sm font-medium text-gray-700 mb-1">Filter Tahun</label>
          <select value={filterTahun} onChange={(e) => setFilterTahun(e.target.value)} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-sm">
            {years.map(year => <option key={year} value={year}>{year}</option>)}
          </select>
        </div>
        <div className="flex-1">
          <label className="block text-sm font-medium text-gray-700 mb-1">Filter Bulan</label>
          <select value={filterBulan} onChange={(e) => setFilterBulan(e.target.value)} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-sm">
            {months.map(month => <option key={month} value={month}>{month}</option>)}
          </select>
        </div>
        <div className="flex-1">
          <label className="block text-sm font-medium text-gray-700 mb-1">Status Pembayaran</label>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | 'paid' | 'unpaid')} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-sm">
            <option value="all">Semua Status</option>
            <option value="paid">Lunas</option>
            <option value="unpaid">Belum Lunas</option>
          </select>
          <label htmlFor="hanya-spp" className="mt-2 inline-flex items-center gap-2 text-xs text-gray-700 cursor-pointer select-none">
            <input
              id="hanya-spp"
              type="checkbox"
              checked={hanyaSPP}
              onChange={(e) => setHanyaSPP(e.target.checked)}
              className="w-4 h-4 accent-[#581c87] cursor-pointer"
            />
            Hanya SPP
          </label>
        </div>
        <div className="flex-1 lg:col-span-2">
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="search-siswa" className="block text-sm font-medium text-gray-700">Cari Nama Siswa</label>
            {/* Ringkasan mengikuti filter aktif */}
            <div className="flex items-center gap-3 text-xs">
              <span className="text-gray-500">
                Siswa: <span className="font-bold text-[#581c87]">{ringkasan.jumlahSiswa}</span>
              </span>
              <span className="text-gray-500">
                Total Tagihan: <span className="font-bold text-green-700">{formatCurrency(ringkasan.totalNominal)}</span>
              </span>
              <span className="text-gray-500">
                Sisa: <span className="font-bold text-red-600">{formatCurrency(ringkasan.totalSisa)}</span>
              </span>
            </div>
          </div>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              id="search-siswa"
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Ketik nama siswa..."
              className="w-full border rounded-lg p-2 pl-9 focus:ring-2 focus:ring-[#581c87] outline-none text-sm"
            />
          </div>
        </div>
      </div>

      {/* Data Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4 w-16 text-center">No.</th>
                <th className="p-4">Nama Siswa</th>
                <th className="p-4">Cabang</th>
                <th className="p-4">Kelas</th>
                <th className="p-4">Status Pembayaran</th>
                <th className="p-4 w-48 text-center">Aksi</th>
                <th className="p-4 w-40">Terkirim</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan={7} className="p-8 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-[#581c87]" /></td></tr>
              ) : filteredSiswaList.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-gray-500">Tidak ada data siswa yang cocok.</td></tr>
              ) : (
                currentItems.map((siswa, i) => (
                  <tr key={siswa.id} className="hover:bg-gray-50">
                    <td className="p-4 text-center">{indexOfFirstItem + i + 1}</td>
                    <td className="p-4 font-medium text-gray-900">{siswa.nama}</td>
                    <td className="p-4">{siswa.cabang}</td>
                    <td className="p-4">{siswa.kelas}</td>
                    <td className="p-4">
                      <span className={`px-2 py-1 text-xs font-semibold rounded-full ${
                        siswa.statusPembayaran === 'Lunas'
                        ? 'bg-green-100 text-green-800'
                        : 'bg-yellow-100 text-yellow-800'
                      }`}>
                        {siswa.statusPembayaran}
                      </span>
                    </td>
                    <td className="p-4 flex justify-center gap-2">
                      <Link href={`/admin/biaya/penagihan/${siswa.id}`} onClick={persistFilterNow} className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg transition" title="Lihat Detail Tagihan">
                        <Eye className="w-4 h-4" />
                      </Link>
                      {siswa.statusPembayaran !== 'Lunas' && (
                        <button
                          onClick={() => handleKirimTagihan(siswa.id)}
                          disabled={sendingTagihanId !== null}
                          className="p-2 text-green-600 hover:bg-green-50 rounded-lg transition disabled:opacity-50 disabled:cursor-not-allowed"
                          title="Kirim Notifikasi Tagihan via WhatsApp"
                        >
                          {sendingTagihanId === getTagihanUtama(siswa.id)?.id
                            ? <Loader2 className="w-4 h-4 animate-spin" />
                            : <Send className="w-4 h-4" />}
                        </button>
                      )}
                    </td>
                    <td className="p-4">
                      {(() => {
                        const notif = getTagihanUtama(siswa.id)?.notifikasiTagihan;
                        const sentAt = toDate(notif?.sentAt as DateLike);
                        if (!sentAt) {
                          return <span className="text-xs text-gray-400">Belum dikirim</span>;
                        }
                        const statusColor = notif?.status === 'terkirim'
                          ? 'text-emerald-700'
                          : notif?.status === 'gagal'
                            ? 'text-red-600'
                            : 'text-yellow-700';
                        const statusLabel = notif?.status === 'terkirim'
                          ? 'Terkirim'
                          : notif?.status === 'gagal'
                            ? 'Gagal'
                            : 'Dilewati';
                        return (
                          <div className="text-xs leading-5" title={notif?.reason || undefined}>
                            <div className="text-gray-700 font-medium">{format(sentAt, 'dd MMM yyyy')}</div>
                            <div className="text-gray-500">{format(sentAt, 'HH:mm')} WIB</div>
                            <div className={`font-semibold ${statusColor}`}>{statusLabel}</div>
                          </div>
                        );
                      })()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {!loading && filteredSiswaList.length > 0 && (
        <div className="flex flex-col sm:flex-row justify-between items-center gap-3">
          <p className="text-sm text-gray-600">
            Menampilkan <span className="font-semibold">{indexOfFirstItem + 1}</span>–{" "}
            <span className="font-semibold">{Math.min(indexOfLastItem, filteredSiswaList.length)}</span> dari{" "}
            <span className="font-semibold">{filteredSiswaList.length}</span> siswa
          </p>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="px-3 py-1.5 text-sm rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Previous
            </button>
            {getPageNumbers().map((page) => (
              <button
                key={page}
                onClick={() => setCurrentPage(page)}
                className={`px-3 py-1.5 text-sm rounded-lg transition ${
                  currentPage === page
                    ? "bg-[#581c87] text-white font-medium"
                    : "border border-gray-300 text-gray-600 hover:bg-gray-50"
                }`}
              >
                {page}
              </button>
            ))}
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="px-3 py-1.5 text-sm rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {isBulkModalOpen && (
        <BulkTagihanModal
          cabangList={cabangList}
          kelasList={kelasList}
          jenisBiayaList={jenisBiayaList}
          siswaList={siswaList}
          onClose={() => setIsBulkModalOpen(false)}
          onSuccess={() => {
            setIsBulkModalOpen(false);
            // Optionally re-fetch data
          }}
        />
      )}
    </div>
  );
}

// --- BULK ADD MODAL COMPONENT ---
interface BulkModalProps {
  cabangList: Cabang[];
  kelasList: Kelas[];
  jenisBiayaList: JenisBiaya[];
  siswaList: Siswa[];
  onClose: () => void;
  onSuccess: () => void;
}

function BulkTagihanModal({ cabangList, kelasList, jenisBiayaList, siswaList, onClose, onSuccess }: BulkModalProps) {
  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(value);
  };
  const [formData, setFormData] = useState({
    cabangId: "",
    kelasId: "",
    jenisBiayaId: "",
    nominal: 0,
    bulan: months[new Date().getMonth()],
    tahun: currentYear.toString(),
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const filteredKelas = useMemo(() => {
    if (!formData.cabangId) return [];
    const selectedCabang = cabangList.find(c => c.id === formData.cabangId);
    return kelasList.filter(k => k.cabang === selectedCabang?.nama);
  }, [formData.cabangId, cabangList, kelasList]);

  const filteredJenisBiaya = useMemo(() => {
    if (!formData.cabangId || !formData.kelasId) return [];
    return jenisBiayaList.filter(jb => {
      if (jb.penerapan === 'semua') return true;
      if (jb.penerapan === 'cabang_tertentu' && jb.cabangIds?.includes(formData.cabangId)) return true;
      if (jb.penerapan === 'kelas_tertentu' && jb.kelasIds?.includes(formData.kelasId)) return true;
      return false;
    });
  }, [formData.cabangId, formData.kelasId, jenisBiayaList]);

  const selectedJenisBiayaDiskon = useMemo(() => {
    const selected = jenisBiayaList.find(jb => jb.id === formData.jenisBiayaId);
    return selected?.diskon || 0;
  }, [formData.jenisBiayaId, jenisBiayaList]);

  const handleJenisBiayaChange = (id: string) => {
    const selected = jenisBiayaList.find(jb => jb.id === id);
    // Terapkan diskon dari jenis biaya (jika ada) ke nominal tagihan
    setFormData(prev => ({
      ...prev,
      jenisBiayaId: id,
      nominal: selected ? hitungSetelahDiskon(selected.nominal, selected.diskon) : 0,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.cabangId || !formData.kelasId || !formData.jenisBiayaId) {
      alert("Harap lengkapi semua isian.");
      return;
    }
    setIsSubmitting(true);

    try {
      const selectedCabang = cabangList.find(c => c.id === formData.cabangId);
      const selectedKelas = kelasList.find(k => k.id === formData.kelasId);
      const selectedJenisBiaya = jenisBiayaList.find(jb => jb.id === formData.jenisBiayaId);

      if (!selectedCabang || !selectedKelas || !selectedJenisBiaya) {
        throw new Error("Data tidak valid.");
      }

      const targetSiswa = siswaList.filter(s => s.cabang === selectedCabang.nama && s.kelas === selectedKelas.namaKelas);

      if (targetSiswa.length === 0) {
        alert("Tidak ada siswa ditemukan di kelas ini.");
        setIsSubmitting(false);
        return;
      }

      const batch = writeBatch(db);
      targetSiswa.forEach(siswa => {
        const newTagihanRef = doc(collection(db, "tagihan_siswa"));
        batch.set(newTagihanRef, {
          siswaId: siswa.id,
          jenisBiayaId: selectedJenisBiaya.id,
          jenisBiaya: selectedJenisBiaya.nama,
          bulan: formData.bulan,
          tahun: formData.tahun,
          nominal: formData.nominal,
          status: 'Belum Lunas',
          dibayar: 0,
          createdAt: new Date(),
        });
      });

      await batch.commit();
      alert(`Tagihan massal berhasil ditambahkan untuk ${targetSiswa.length} siswa.`);
      onSuccess();
    } catch (error) {
      console.error("Error creating bulk bills:", error);
      alert("Gagal membuat tagihan massal.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg">
        <div className="p-4 border-b flex justify-between items-center bg-gray-50">
          <h3 className="font-bold text-gray-800">Tambah Penagihan Massal</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Pilih Cabang</label><select required value={formData.cabangId} onChange={e => setFormData(prev => ({ ...prev, cabangId: e.target.value, kelasId: "" }))} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none"><option value="">Pilih Cabang</option>{cabangList.map(c => <option key={c.id} value={c.id}>{c.nama}</option>)}</select></div>
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Pilih Kelas</label><select required value={formData.kelasId} onChange={e => setFormData(prev => ({ ...prev, kelasId: e.target.value }))} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" disabled={!formData.cabangId}><option value="">Pilih Kelas</option>{filteredKelas.map(k => <option key={k.id} value={k.id}>{k.namaKelas}</option>)}</select></div>
          </div>
          <div><label className="block text-sm font-medium text-gray-700 mb-1">Jenis Biaya</label><select required value={formData.jenisBiayaId} onChange={e => handleJenisBiayaChange(e.target.value)} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" disabled={!formData.kelasId}><option value="">Pilih Jenis Biaya</option>{filteredJenisBiaya.map(jb => <option key={jb.id} value={jb.id}>{jb.nama}{(jb.diskon || 0) > 0 ? ` (diskon ${jb.diskon}%)` : ''}</option>)}</select></div>
          {selectedJenisBiayaDiskon > 0 && (
            <div className="bg-orange-50 border border-orange-200 rounded-lg p-3 text-sm flex justify-between items-center">
              <span className="text-orange-800">Diskon diterapkan: <strong>{selectedJenisBiayaDiskon}%</strong></span>
              <span className="text-orange-900">Nilai setelah diskon: <strong>{formatCurrency(formData.nominal)}</strong></span>
            </div>
          )}
          <div><label className="block text-sm font-medium text-gray-700 mb-1">Nominal</label><input type="text" readOnly value={`Rp ${formData.nominal.toLocaleString('id-ID')}`} className="w-full border rounded-lg p-2 bg-gray-100" /></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Bulan</label><select required value={formData.bulan} onChange={e => setFormData(prev => ({ ...prev, bulan: e.target.value }))} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none">{months.map(m => <option key={m} value={m}>{m}</option>)}</select></div>
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Tahun</label><select required value={formData.tahun} onChange={e => setFormData(prev => ({ ...prev, tahun: e.target.value }))} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none">{years.map(y => <option key={y} value={y}>{y}</option>)}</select></div>
          </div>
          <div className="pt-4 flex justify-end gap-3">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-medium text-gray-700 rounded-lg hover:bg-gray-200">Batal</button>
            <button type="submit" disabled={isSubmitting} className="bg-[#581c87] text-white px-4 py-2 rounded-lg text-sm hover:bg-[#45156b] transition disabled:opacity-50 flex items-center gap-2">
              {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {isSubmitting ? 'Memproses...' : 'Tambahkan Tagihan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}