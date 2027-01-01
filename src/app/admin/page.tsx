"use client";

import { useState, useEffect, useRef, useMemo } from 'react';
import { useUser } from '@/contexts/UserContext'; // Import the hook
import { db } from '@/lib/firebase';
import {
  collection,
  query,
  where,
  orderBy,
  collectionGroup,
  getDocs,
  getCountFromServer,
  getAggregateFromServer,
  limit,
  average,
  Timestamp,
} from 'firebase/firestore';
import { Building, Users, UserSquare, Star, ArrowDown, ArrowUp, Scale, Loader2, PieChart, BarChart3, Wallet, Target, TrendingUp } from 'lucide-react';
import { isGuruRole } from '@/lib/roles';
import { MASTER_MAX } from '@/lib/firestoreQuery';

type TabName = 'umum' | 'keuangan' | 'kelas';

interface CabangItem {
  id: string;
  nama: string;
  [key: string]: unknown;
}

interface KelasStatItem {
  id: string;
  namaKelas: string;
  cabang: string;
  laki: number;
  perempuan: number;
  jumlah: number;
}

interface TargetKeuangan {
  id: string;
  cabang: string;
  tahun: string;
  targetCapaian: number;
  /** Persentase target surplus (0-100), mis. 20 berarti 20%. */
  targetSurplus: number;
}

export default function AdminDashboard() {
  const { userData, isAuthDataLoaded } = useUser();
  const { role: userRole, cabang: userCabang } = userData || {};
  console.log("[AdminDashboard] Rendered with context:", { userRole, userCabang, isAuthDataLoaded });
  const [cabangList, setCabangList] = useState<CabangItem[]>([]);
  const [selectedCabang, setSelectedCabang] = useState<string>("");
  const [kelasStatsList, setKelasStatsList] = useState<KelasStatItem[]>([]);

  const [activeTab, setActiveTab] = useState<TabName>('umum');
  const [loadingTab, setLoadingTab] = useState(false);

  const [stats, setStats] = useState({
    kelas: 0,
    siswa: 0,
    guru: 0,
    performance: 0,
  });

  const [keuangan, setKeuangan] = useState({
    pemasukan: 0,
    pengeluaran: 0,
    saldo: 0,
  });

  // Filter tahun untuk rekap keuangan (default: tahun ini)
  const currentYear = new Date().getFullYear();
  const tahunFilterOptions = [currentYear - 1, currentYear, currentYear + 1];
  const [tahunKeuangan, setTahunKeuangan] = useState<string>(currentYear.toString());

  // Target keuangan (dari halaman Pengaturan Keuangan -> tab Target Keuangan)
  const [targetKeuanganList, setTargetKeuanganList] = useState<TargetKeuangan[]>([]);

  // Ref untuk update incremental (tiap query mengisi field-nya sendiri saja)
  const statsRef = useRef({ kelas: 0, siswa: 0, guru: 0, performance: 0 });

  // Fetch Cabang List for Filter
  // Dulu memakai onSnapshot -> koleksi dibaca ulang setiap ada perubahan dan di
  // setiap kunjungan halaman. Cukup getDocs sekali + cache HTTP.
  useEffect(() => {
    let cancelled = false;
    const fetchCabang = async () => {
      try {
        const snap = await getDocs(
          query(collection(db, "cabang"), orderBy("nama", "asc"), limit(MASTER_MAX))
        );
        if (cancelled) return;
        setCabangList(snap.docs.map(doc => {
          const data = doc.data();
          return {
            id: doc.id,
            nama: (data.nama as string) || "",
            ...data
          };
        }));
      } catch (err) {
        console.error("Error fetching cabang list:", err);
      }
    };
    fetchCabang();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (userRole === "Kepala Sekolah" && userCabang) {
      setSelectedCabang(userCabang || ""); // Memastikan selectedCabang selalu berupa string
    }
  }, [userRole, userCabang]);

  // Fetch data when activeTab or selectedCabang changes
  useEffect(() => {
    if (!isAuthDataLoaded || (userRole && (isGuruRole(userRole) || ["Caregiver"].includes(userRole)))) {
      return;
    }

    const getBaseQuery = (col: string) => selectedCabang ? query(collection(db, col), where("cabang", "==", selectedCabang)) : collection(db, col);

    // Hitung dokumen pakai agregasi `count` di server: 1 query = ~1 dokumen yang
    // ditagih, bukan sebanyak isi koleksi seperti `onSnapshot`/`getDocs`.
    const fetchGeneralStats = async () => {
      const getBaseCountQuery = (col: string, extra: ReturnType<typeof where>[] = []) =>
        query(collection(db, col), ...(selectedCabang ? [where("cabang", "==", selectedCabang)] : []), ...extra);

      const countDocs = (col: string, extra: ReturnType<typeof where>[] = []) =>
        getCountFromServer(getBaseCountQuery(col, extra))
          .then(agg => agg.data().count)
          .catch(e => { console.error(`Gagal menghitung ${col}:`, e); return 0; });

      const [kelas, siswa, guru] = await Promise.all([
        countDocs("kelas"),
        countDocs("siswa", [where("status", "==", "Aktif")]),
        countDocs("guru"),
      ]);
      statsRef.current = { ...statsRef.current, kelas, siswa, guru };
      setStats({ ...statsRef.current });

      const pQuery = selectedCabang
        ? query(collectionGroup(db, 'kpi_guru'), where('cabang', '==', selectedCabang))
        : collectionGroup(db, 'kpi_guru');

      return getAggregateFromServer(pQuery, { avg: average('persentase') })
        .then(agg => {
          statsRef.current.performance = parseFloat((agg.data().avg || 0).toFixed(2));
          setStats({ ...statsRef.current });
        })
        .catch(e => console.warn("KPI aggregation skipped or failed:", e));
    };

    const fetchKeuanganStats = async () => {
      try {
        // Rentang tahun terpilih: [1 Jan 00:00, 1 Jan tahun berikutnya 00:00)
        const tahun = parseInt(tahunKeuangan, 10) || new Date().getFullYear();
        const startOfYear = Timestamp.fromDate(new Date(tahun, 0, 1, 0, 0, 0, 0));
        const startOfNextYear = Timestamp.fromDate(new Date(tahun + 1, 0, 1, 0, 0, 0, 0));

        // Composite index yang TERSEDIA di project untuk arus_kas hanya
        // `cabang ASC + tanggal DESC`, `jenis ASC + nominal ASC`, dan `tanggal DESC`.
        // Query dengan urutan `tanggal ASC` (rentang >= / <) atau kombinasi
        // `jenis + tanggal` akan ditolak Firestore (failed-precondition) — dan
        // error yang di-catch membuat total tampil 0, padahal datanya ada.
        //
        // Solusi: pakai urutan DESC yang index-nya sudah ada, lalu pisahkan jenis
        // & jumlahkan di sisi klien.
        //
        // PENTING batas bawah harus INKLUSIF (`>=`, bukan `>`). Data pembayaran
        // dari Laporan Penerimaan disimpan dengan tanggal pembayaran yang
        // di-normalisasi ke 00:00 WIB = 17:00 UTC hari sebelumnya (Timestamp dari
        // input tanggal). Dengan `>`, seluruh transaksi pada 1 Jan 00:00 WIB
        // terlewat (mis. 9 dari 12 dokumen tahun 2027) sehingga total tidak sama
        // dengan halaman Arus Kas yang memfilter inklusif.
        const snap = await getDocs(
          query(
            collection(db, "arus_kas"),
            ...(selectedCabang ? [where("cabang", "==", selectedCabang)] : []),
            where("tanggal", "<", startOfNextYear),
            where("tanggal", ">=", startOfYear),
            orderBy("tanggal", "desc"),
            limit(MASTER_MAX)
          )
        );

        let pemasukan = 0;
        let pengeluaran = 0;
        snap.docs.forEach((d) => {
          const data = d.data() as { jenis?: string; nominal?: number };
          const nominal = Number(data.nominal) || 0;
          if (data.jenis === "Masuk") pemasukan += nominal;
          else if (data.jenis === "Keluar") pengeluaran += nominal;
        });

        setKeuangan({ pemasukan, pengeluaran, saldo: pemasukan - pengeluaran });
      } catch (err) {
        console.error("Error fetching keuangan stats:", err);
      }
    };

    const fetchKelasStats = async () => {
      const [kelasSnap, siswaSnap] = await Promise.all([
        getDocs(getBaseQuery("kelas")),
        getDocs(query(getBaseQuery("siswa"), where("status", "==", "Aktif"))),
      ]);

      const classes = kelasSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as { id: string; namaKelas?: string; cabang?: string }));

      const genderCounts: Record<string, { laki: number; perempuan: number }> = {};
      siswaSnap.docs.forEach(sdoc => {
        const data = sdoc.data() as { cabang?: string; kelas?: string; jenisKelamin?: string };
        const key = `${data.cabang || ''}_${data.kelas || ''}`;
        if (!genderCounts[key]) genderCounts[key] = { laki: 0, perempuan: 0 };
        if (data.jenisKelamin === 'Laki-laki') genderCounts[key].laki += 1;
        else if (data.jenisKelamin === 'Perempuan') genderCounts[key].perempuan += 1;
      });

      const processedKelasStats: KelasStatItem[] = classes.map((cls) => {
        const key = `${cls.cabang || ''}_${cls.namaKelas || ''}`;
        const counts = genderCounts[key] || { laki: 0, perempuan: 0 };
        return {
          id: cls.id,
          namaKelas: cls.namaKelas || '',
          cabang: cls.cabang || '',
          laki: counts.laki,
          perempuan: counts.perempuan,
          jumlah: counts.laki + counts.perempuan
        };
      });

      processedKelasStats.sort((a, b) => {
        if (a.cabang !== b.cabang) return a.cabang.localeCompare(b.cabang);
        return a.namaKelas.localeCompare(b.namaKelas);
      });

      setKelasStatsList(processedKelasStats);
    };

    // Data dimuat sekali per tab/filter, bukan listener realtime.
    // Penting: `loadingTab` baru dimatikan setelah data benar-benar selesai
    // dimuat, supaya tabel tidak sempat menampilkan "Tidak ada data" palsu.
    setLoadingTab(true);
    const run = async () => {
      try {
        if (activeTab === 'umum') await fetchGeneralStats();
        else if (activeTab === 'kelas') await fetchKelasStats();
        else if (activeTab === 'keuangan') await fetchKeuanganStats();
      } catch (error) {
        console.error(`Error fetching data for tab ${activeTab}:`, error);
      } finally {
        setLoadingTab(false);
      }
    };
    run();
  }, [activeTab, selectedCabang, isAuthDataLoaded, userRole, tahunKeuangan]);

  // Ambil target keuangan (sekali per sesi/kunjungan, datanya kecil)
  useEffect(() => {
    if (!isAuthDataLoaded) return;
    let cancelled = false;
    const fetchTarget = async () => {
      try {
        const snap = await getDocs(
          query(collection(db, "target_keuangan"), limit(MASTER_MAX))
        );
        if (cancelled) return;
        setTargetKeuanganList(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TargetKeuangan, "id">) }))
        );
      } catch (err) {
        console.error("Error fetching target keuangan:", err);
      }
    };
    fetchTarget();
    return () => { cancelled = true; };
  }, [isAuthDataLoaded]);

  // Target untuk cabang + tahun yang sedang difilter:
  // - cabang dipilih -> target cabang tsb
  // - semua cabang -> total target seluruh cabang
  const targetAktif = useMemo(() => {
    const tersaring = targetKeuanganList.filter((t) => {
      const cocokTahun = String(t.tahun) === String(tahunKeuangan);
      const cocokCabang = selectedCabang ? t.cabang === selectedCabang : true;
      return cocokTahun && cocokCabang;
    });
    const capaian = tersaring.reduce((sum, t) => sum + (Number(t.targetCapaian) || 0), 0);
    const surplusNominal = tersaring.reduce(
      (sum, t) =>
        sum +
        Math.round(((Number(t.targetCapaian) || 0) * (Number(t.targetSurplus) || 0)) / 100),
      0
    );
    return { jumlah: tersaring.length, capaian, surplusNominal };
  }, [targetKeuanganList, selectedCabang, tahunKeuangan]);

  // Persentase pemasukan terhadap target capaian (0% bila target belum ada/0).
  const persenPemasukanDariTarget = useMemo(() => {
    if (!targetAktif.capaian) return 0;
    return (keuangan.pemasukan / targetAktif.capaian) * 100;
  }, [keuangan.pemasukan, targetAktif.capaian]);

  // Persentase saldo akhir terhadap total pemasukan (0% bila pemasukan 0).
  const persenSaldoDariPemasukan = useMemo(() => {
    if (!keuangan.pemasukan) return 0;
    return (keuangan.saldo / keuangan.pemasukan) * 100;
  }, [keuangan.saldo, keuangan.pemasukan]);

  const kelasTotals = useMemo(() => {
    return kelasStatsList.reduce(
      (acc, item) => ({
        laki: acc.laki + item.laki,
        perempuan: acc.perempuan + item.perempuan,
        jumlah: acc.jumlah + item.jumlah,
      }),
      { laki: 0, perempuan: 0, jumlah: 0 }
    );
  }, [kelasStatsList]);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(value);
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-gray-800">Dashboard</h1>
        <div>
          <label className="text-xs font-medium text-gray-500 mr-2">Filter Cabang:</label>
          <select
            value={selectedCabang}
            onChange={(e) => setSelectedCabang(e.target.value)}
            disabled={userRole === "Kepala Sekolah"}
            className={`border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] ${userRole === "Kepala Sekolah" ? "bg-gray-100 cursor-not-allowed" : ""}`}
          >
            {userRole !== "Kepala Sekolah" && !isGuruRole(userRole) && <option value="">Semua Cabang</option>}
            {cabangList.map(c => <option key={c.id} value={c.nama}>{c.nama}</option>)}
          </select>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="border-b border-gray-200">
        <nav className="-mb-px flex space-x-6" aria-label="Tabs">
          <TabButton icon={<PieChart />} label="Ringkasan Umum" isActive={activeTab === 'umum'} onClick={() => setActiveTab('umum')} />
          <TabButton icon={<Wallet />} label="Keuangan" isActive={activeTab === 'keuangan'} onClick={() => setActiveTab('keuangan')} />
          <TabButton icon={<BarChart3 />} label="Siswa per Kelas" isActive={activeTab === 'kelas'} onClick={() => setActiveTab('kelas')} />
        </nav>
      </div>

      {loadingTab ? (
        <div className="w-full text-center py-10">
          <Loader2 className="w-8 h-8 animate-spin text-[#581c87] mx-auto" />
          <p className="text-sm text-gray-500 mt-2">Memuat data...</p>
        </div>
      ) : (
        <div className="animate-fadeIn">
          {activeTab === 'umum' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              <StatCard icon={<Building />} title="Jumlah Kelas" value={stats.kelas} color="blue" />
              <StatCard icon={<Users />} title="Jumlah Siswa" value={stats.siswa} color="green" />
              <StatCard icon={<UserSquare />} title="Jumlah Guru" value={stats.guru} color="orange" />
              <StatCard icon={<Star />} title="Nilai Performance" value={stats.performance} color="purple" suffix="%" />
            </div>
          )}

          {activeTab === 'keuangan' && (
            <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-4">
                <h2 className="text-lg font-bold text-gray-800">Rekap Keuangan {selectedCabang && `(${selectedCabang})`}</h2>
                <div>
                  <label htmlFor="tahun-keuangan" className="text-xs font-medium text-gray-500 mr-2">Filter Tahun:</label>
                  <select
                    id="tahun-keuangan"
                    value={tahunKeuangan}
                    onChange={(e) => setTahunKeuangan(e.target.value)}
                    className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87]"
                  >
                    {tahunFilterOptions.map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-center">
                <KeuanganCard
                  icon={<ArrowDown />}
                  title="Total Pemasukan"
                  value={formatCurrency(keuangan.pemasukan)}
                  color="text-green-600"
                  bgColor="bg-green-50"
                  subtitle={`${persenPemasukanDariTarget.toFixed(1)}% dari target capaian`}
                />
                <KeuanganCard icon={<ArrowUp />} title="Total Pengeluaran" value={formatCurrency(keuangan.pengeluaran)} color="text-red-600" bgColor="bg-red-50" />
                <KeuanganCard
                  icon={<Scale />}
                  title="Saldo Akhir"
                  value={formatCurrency(keuangan.saldo)}
                  color="text-blue-600"
                  bgColor="bg-blue-50"
                  subtitle={`${persenSaldoDariPemasukan.toFixed(1)}% dari total pemasukan`}
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-center mt-4">
                <KeuanganCard
                  icon={<Target />}
                  title={`Target Capaian ${tahunKeuangan}`}
                  value={formatCurrency(targetAktif.capaian)}
                  color="text-purple-600"
                  bgColor="bg-purple-50"
                  subtitle={targetAktif.jumlah > 0 ? `${targetAktif.jumlah} data target` : "Belum ada target"}
                />
                <KeuanganCard
                  icon={<TrendingUp />}
                  title={`Target Surplus ${tahunKeuangan}`}
                  value={formatCurrency(targetAktif.surplusNominal)}
                  color="text-amber-600"
                  bgColor="bg-amber-50"
                  subtitle={targetAktif.capaian > 0 ? `${Math.round((targetAktif.surplusNominal / targetAktif.capaian) * 100)}% dari target capaian` : "Belum ada target"}
                />
              </div>
            </div>
          )}

          {activeTab === 'kelas' && (
            <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
              <h2 className="text-lg font-bold text-gray-800 mb-4">Data Siswa per Kelas</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left text-gray-600">
                  <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
                    <tr>
                      <th className="p-3 w-12 text-center">No</th>
                      <th className="p-3">Nama Kelas</th>
                      <th className="p-3">Cabang</th>
                      <th className="p-3 text-center">Laki-laki</th>
                      <th className="p-3 text-center">Perempuan</th>
                      <th className="p-3 text-center">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {kelasStatsList.length === 0 ? (
                      <tr><td colSpan={6} className="p-4 text-center text-gray-500">Tidak ada data kelas.</td></tr>
                    ) : (
                      kelasStatsList.map((item, idx) => (
                        <tr key={item.id} className="hover:bg-gray-50">
                          <td className="p-3 text-center">{idx + 1}</td>
                          <td className="p-3 font-medium text-gray-900">{item.namaKelas}</td>
                          <td className="p-3">{item.cabang}</td>
                          <td className="p-3 text-center">{item.laki}</td>
                          <td className="p-3 text-center">{item.perempuan}</td>
                          <td className="p-3 text-center font-bold">{item.jumlah}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {kelasStatsList.length > 0 && (
                    <tfoot className="bg-gray-50 font-bold text-gray-900 border-t-2 border-gray-200">
                      <tr>
                        <td className="p-3" colSpan={3}>Total</td>
                        <td className="p-3 text-center">{kelasTotals.laki}</td>
                        <td className="p-3 text-center">{kelasTotals.perempuan}</td>
                        <td className="p-3 text-center">{kelasTotals.jumlah}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const StatCard = ({ icon, title, value, color, suffix }: { icon: React.ReactNode, title: string, value: number, color: string, suffix?: string }) => {
  const colors: Record<string, string> = {
    blue: 'bg-blue-100 text-blue-600',
    green: 'bg-green-100 text-green-600',
    orange: 'bg-orange-100 text-orange-600',
    purple: 'bg-purple-100 text-purple-600',
  };
  return (
    <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 flex items-center gap-5">
      <div className={`p-3 rounded-full ${colors[color] || 'bg-gray-100 text-gray-600'}`}>
        {icon}
      </div>
      <div>
        <p className="text-sm text-gray-500">{title}</p>
        <p className="text-2xl font-bold text-gray-800">{value}{suffix}</p>
      </div>
    </div>
  );
};

const KeuanganCard = ({ icon, title, value, color, bgColor, subtitle }: { icon: React.ReactNode, title: string, value: string, color: string, bgColor: string, subtitle?: string }) => (
  <div className={`p-4 rounded-lg ${bgColor}`}>
    <div className={`w-10 h-10 mx-auto rounded-full flex items-center justify-center mb-2 ${color} bg-white`}>
      {icon}
    </div>
    <p className="text-xs text-gray-500">{title}</p>
    <p className={`text-lg font-bold ${color}`}>{value}</p>
    {subtitle && <p className="text-xs text-gray-500 mt-1">{subtitle}</p>}
  </div>
);

const TabButton = ({ icon, label, isActive, onClick }: { icon: React.ReactNode, label: string, isActive: boolean, onClick: () => void }) => (
  <button
    onClick={onClick}
    className={`flex items-center gap-2 whitespace-nowrap py-3 px-1 border-b-2 font-medium text-sm transition-colors duration-200 ease-in-out
      ${isActive
        ? 'border-purple-600 text-purple-600'
        : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
      }`}
  >
    {icon} {label}
  </button>
);