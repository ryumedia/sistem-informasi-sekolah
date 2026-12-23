"use client";

import { useState, useEffect, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { db } from '@/lib/firebase';
import { doc, getDoc, collection, query, orderBy, getDocs, Timestamp, deleteDoc, setDoc, updateDoc, serverTimestamp, limit, where } from 'firebase/firestore';
import { Loader2, ArrowLeft, Filter, Trash2, Plus, X, Save, Clock, Send, Edit } from 'lucide-react';
import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import { useUser } from '@/contexts/UserContext';
import { normalizeRole } from '@/lib/roles';
import { MASTER_MAX } from '@/lib/firestoreQuery';

interface Jadwal {
  namaJadwal?: string;
  nama?: string;
  cabang?: string;
  kelas?: string;
}

interface Peserta {
  id: string;
  nama: string;
  email: string;
  role: string;
  kelas: string;
  cabang: string;
  tanggalJadwal?: string;
  waktuMulai?: string;
  waktuSelesai?: string;
  checkInTime: Timestamp | null;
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
  email?: string;
  role?: string;
  cabang?: string;
}

interface SiswaOption {
  id: string;
  nama: string;
  email?: string;
  role?: string;
  cabang?: string;
  kelas?: string;
  status?: string;
}

type TipePeserta = 'guru' | 'siswa' | '';

const GURU_ROLE_OPTIONS = ['Guru', 'Asisten Guru', 'Caregiver'];

// Nilai special untuk opsi "Tanpa Kelas" pada pilih kelas
const TANPA_KELAS = '__TANPA_KELAS__';

export default function PesertaJadwalPage() {
  const params = useParams();
  const router = useRouter();
  const jadwalId = params.id as string;
  const { userData } = useUser();

  const [jadwal, setJadwal] = useState<Jadwal | null>(null);
  const [pesertaList, setPesertaList] = useState<Peserta[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterCabang, setFilterCabang] = useState('');
  const [uniqueCabangList, setUniqueCabangList] = useState<string[]>([]);

  // Modal tambah peserta
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [masterLoading, setMasterLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [cabangList, setCabangList] = useState<CabangOption[]>([]);
  const [kelasList, setKelasList] = useState<KelasOption[]>([]);
  const [guruList, setGuruList] = useState<GuruOption[]>([]);
  const [siswaList, setSiswaList] = useState<SiswaOption[]>([]);
  const [siswaLoading, setSiswaLoading] = useState(false);

  const [formCabang, setFormCabang] = useState('');
  const [formTipe, setFormTipe] = useState<TipePeserta>('');
  const [formKelas, setFormKelas] = useState('');
  const [formGuruId, setFormGuruId] = useState('');
  const [formSiswaId, setFormSiswaId] = useState('');
  const [formTanggal, setFormTanggal] = useState('');
  const [formWaktuMulai, setFormWaktuMulai] = useState('');
  const [formWaktuSelesai, setFormWaktuSelesai] = useState('');
  const [sendingId, setSendingId] = useState<string | null>(null);

  // Modal edit jadwal peserta (tanggal & waktu)
  const [editingPeserta, setEditingPeserta] = useState<Peserta | null>(null);
  const [editTanggal, setEditTanggal] = useState('');
  const [editWaktuMulai, setEditWaktuMulai] = useState('');
  const [editWaktuSelesai, setEditWaktuSelesai] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const canAddPeserta = ['Admin', 'Kepala Sekolah', 'Guru'].includes(
    normalizeRole(userData?.role)
  );

  // Halaman daftar peserta hanya untuk role selain Siswa
  const isSiswa = normalizeRole(userData?.role) === 'Siswa';

  // Cabang dikunci sesuai cabang user untuk semua role selain Admin
  const isAdmin = normalizeRole(userData?.role) === 'Admin';
  const lockedCabang = !isAdmin && userData?.cabang ? String(userData.cabang) : '';
  const isCabangLocked = !isAdmin;

  // Filter cabang tabel: untuk non-Admin langsung terkunci ke cabang user
  useEffect(() => {
    if (isCabangLocked) {
      setFilterCabang(lockedCabang);
    }
  }, [isCabangLocked, lockedCabang]);

  useEffect(() => {
    if (isSiswa) {
      router.replace('/admin/performance');
    }
  }, [isSiswa, router]);

  const loadPeserta = async () => {
    const pesertaQuery = query(collection(db, 'jadwal', jadwalId, 'peserta'), orderBy('checkInTime', 'desc'));
    const pesertaSnap = await getDocs(pesertaQuery);
    const list = pesertaSnap.docs.map(d => ({ id: d.id, ...d.data() } as Peserta));
    setPesertaList(list);
    const cabangs = [...new Set(list.map(p => p.cabang).filter(Boolean))];
    setUniqueCabangList(cabangs.sort());
  };

  useEffect(() => {
    if (!jadwalId) return;

    const fetchData = async () => {
      try {
        // 1. Fetch Detail Jadwal
        const jadwalRef = doc(db, 'jadwal', jadwalId);
        const jadwalSnap = await getDoc(jadwalRef);
        if (jadwalSnap.exists()) {
          setJadwal(jadwalSnap.data() as Jadwal);
        } else {
          throw new Error("Jadwal tidak ditemukan");
        }

        // 2. Fetch Daftar Peserta (dari sub-collection) + daftar cabang unik
        await loadPeserta();
      } catch (error) {
        console.error("Error fetching data:", error);
        alert("Gagal memuat data. " + (error as Error).message);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jadwalId]);

  // Gunakan useMemo untuk memfilter data tanpa re-render yang tidak perlu
  const filteredPeserta = useMemo(() => {
    if (!filterCabang) {
      return pesertaList;
    }
    return pesertaList.filter(p => p.cabang === filterCabang);
  }, [pesertaList, filterCabang]);

  const formatDate = (timestamp: Timestamp | null, formatStr: string) => {
    if (!timestamp) return "-";
    return format(timestamp.toDate(), formatStr);
  };

  const getNamaJadwal = (j: Jadwal | null) => j?.namaJadwal || j?.nama || '-';

  // Tanggal jadwal peserta: disimpan sebagai string 'yyyy-MM-dd' saat tambah peserta
  const formatTanggalJadwal = (tanggal?: string): string => {
    if (!tanggal) return '-';
    const [y, m, d] = tanggal.split('-').map(Number);
    if (!y || !m || !d) return tanggal;
    return format(new Date(y, m - 1, d), 'd MMM yyyy', { locale: localeId });
  };

  // Rentang waktu jadwal peserta, mis. "07:00 - 09:00"
  const formatWaktuJadwal = (p: Peserta): string => {
    if (!p.waktuMulai && !p.waktuSelesai) return '-';
    if (p.waktuMulai && p.waktuSelesai) return `${p.waktuMulai} - ${p.waktuSelesai}`;
    return p.waktuMulai || p.waktuSelesai || '-';
  };

  const handleCheckIn = async (peserta: Peserta) => {
    if (!confirm(`Check-in "${peserta.nama}" sekarang?`)) return;

    try {
      await updateDoc(doc(db, 'jadwal', jadwalId, 'peserta', peserta.id), {
        checkInTime: serverTimestamp(),
      });
      await loadPeserta();
      alert(`Check-in "${peserta.nama}" berhasil.`);
    } catch (error) {
      console.error("Error checking in participant:", error);
      alert("Gagal melakukan check-in. " + (error as Error).message);
    }
  };

  const handleKirimWA = async (peserta: Peserta) => {
    setSendingId(peserta.id);
    try {
      const response = await fetch('/api/notifikasi/jadwal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jadwalId, pesertaId: peserta.id }),
      });
      const data = await response.json();
      if (data.error || data.skipped) {
        alert(`Gagal mengirim notifikasi:\n${data.error || data.reason || 'dilewati'}`);
      } else {
        alert(`Notifikasi jadwal berhasil dikirim ke WhatsApp ${peserta.nama}.`);
      }
    } catch (error) {
      console.error('Error mengirim notifikasi jadwal:', error);
      alert('Terjadi kesalahan saat mengirim notifikasi.');
    } finally {
      setSendingId(null);
    }
  };

  const openEditModal = (peserta: Peserta) => {
    setEditingPeserta(peserta);
    setEditTanggal(peserta.tanggalJadwal || '');
    setEditWaktuMulai(peserta.waktuMulai || '');
    setEditWaktuSelesai(peserta.waktuSelesai || '');
  };

  const closeEditModal = () => {
    setEditingPeserta(null);
    setEditTanggal('');
    setEditWaktuMulai('');
    setEditWaktuSelesai('');
  };

  const handleSimpanEditJadwal = async () => {
    if (!editingPeserta) return;
    if (!editTanggal) return alert('Pilih tanggal jadwal terlebih dahulu.');
    if (!editWaktuMulai) return alert('Isi waktu mulai terlebih dahulu.');
    if (!editWaktuSelesai) return alert('Isi waktu selesai terlebih dahulu.');
    if (editWaktuSelesai <= editWaktuMulai) return alert('Waktu selesai harus lebih besar dari waktu mulai.');

    setEditSaving(true);
    try {
      await updateDoc(doc(db, 'jadwal', jadwalId, 'peserta', editingPeserta.id), {
        tanggalJadwal: editTanggal,
        waktuMulai: editWaktuMulai,
        waktuSelesai: editWaktuSelesai,
      });
      setPesertaList(prev => prev.map(p =>
        p.id === editingPeserta.id
          ? { ...p, tanggalJadwal: editTanggal, waktuMulai: editWaktuMulai, waktuSelesai: editWaktuSelesai }
          : p
      ));
      alert(`Jadwal peserta "${editingPeserta.nama}" berhasil diperbarui.`);
      closeEditModal();
    } catch (error) {
      console.error("Error updating peserta jadwal:", error);
      alert("Gagal memperbarui jadwal peserta. " + (error as Error).message);
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async (peserta: Peserta) => {
    if (!confirm(`Yakin ingin menghapus peserta "${peserta.nama}" dari jadwal ini?`)) return;

    try {
      const pesertaRef = doc(db, 'jadwal', jadwalId, 'peserta', peserta.id);
      await deleteDoc(pesertaRef);
      setPesertaList(prev => prev.filter(p => p.id !== peserta.id));
      alert("Peserta berhasil dihapus.");
    } catch (error) {
      console.error("Error deleting participant:", error);
      alert("Gagal menghapus peserta.");
    }
  };

  // === Modal Tambah Peserta ===
  const resetForm = () => {
    setFormCabang(lockedCabang);
    setFormTipe('');
    setFormKelas('');
    setFormGuruId('');
    setFormSiswaId('');
    setFormTanggal('');
    setFormWaktuMulai('');
    setFormWaktuSelesai('');
    setSiswaList([]);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    resetForm();
  };

  const openModal = async () => {
    setIsModalOpen(true);
    resetForm();
    setFormCabang(lockedCabang);
    setMasterLoading(true);
    try {
      const [cabangSnap, kelasSnap, guruSnap] = await Promise.all([
        getDocs(query(collection(db, 'cabang'), orderBy('nama', 'asc'), limit(MASTER_MAX))),
        getDocs(query(collection(db, 'kelas'), orderBy('namaKelas', 'asc'), limit(MASTER_MAX))),
        getDocs(query(collection(db, 'guru'), orderBy('nama', 'asc'), limit(MASTER_MAX))),
      ]);

      setCabangList(
        cabangSnap.docs.map(d => ({ id: d.id, nama: d.data().nama }))
          .filter((c): c is CabangOption => !!c.nama)
      );
      setKelasList(
        kelasSnap.docs.map(d => ({ id: d.id, namaKelas: d.data().namaKelas, cabang: d.data().cabang }))
      );
      setGuruList(
        guruSnap.docs.map(d => ({
          id: d.id,
          nama: d.data().nama,
          email: d.data().email,
          role: d.data().role,
          cabang: d.data().cabang,
        })).filter(g => g.nama && (!g.role || GURU_ROLE_OPTIONS.includes(g.role)))
      );
    } catch (error) {
      console.error("Error fetching master data:", error);
      alert("Gagal memuat data cabang/kelas/guru.");
    } finally {
      setMasterLoading(false);
    }
  };

  const handlePilihTipe = (tipe: 'guru' | 'siswa') => {
    // Ceklis hanya boleh satu: memilih salah satu otomatis melepas yang lain
    if (formTipe === tipe) {
      setFormTipe('');
    } else {
      setFormTipe(tipe);
    }
    setFormKelas('');
    setFormGuruId('');
    setFormSiswaId('');
    setSiswaList([]);
  };

  const handlePilihCabang = (cabang: string) => {
    setFormCabang(cabang);
    setFormKelas('');
    setFormGuruId('');
    setFormSiswaId('');
    setSiswaList([]);
  };

  const handlePilihKelas = async (namaKelas: string) => {
    setFormKelas(namaKelas);
    setFormSiswaId('');
    setSiswaList([]);
    if (!namaKelas || !formCabang) return;

    setSiswaLoading(true);
    try {
      // "Tanpa Kelas": siswa aktif di cabang ini yang belum punya kelas
      const tanpaKelas = namaKelas === TANPA_KELAS;
      const q = tanpaKelas
        ? query(
            collection(db, 'siswa'),
            where('cabang', '==', formCabang),
            where('status', '==', 'Aktif'),
            limit(MASTER_MAX)
          )
        : query(
            collection(db, 'siswa'),
            where('cabang', '==', formCabang),
            where('kelas', '==', namaKelas),
            limit(MASTER_MAX)
          );
      const snap = await getDocs(q);
      const kosong = (v?: string) => !v || !v.trim() || v.trim() === '-';
      const data = snap.docs
        .map(d => ({
          id: d.id,
          nama: d.data().nama,
          email: d.data().email,
          role: d.data().role,
          cabang: d.data().cabang,
          kelas: d.data().kelas,
          status: d.data().status,
        } as SiswaOption))
        .filter((s) => !!s.nama && (!tanpaKelas || kosong(s.kelas)))
        .sort((a, b) => a.nama.localeCompare(b.nama));
      setSiswaList(data);
    } catch (error) {
      console.error("Error fetching siswa:", error);
      alert("Gagal memuat data siswa.");
    } finally {
      setSiswaLoading(false);
    }
  };

  const handleSimpanPeserta = async () => {
    if (!formCabang) return alert('Pilih cabang terlebih dahulu.');
    if (!formTipe) return alert('Ceklis Guru atau Siswa terlebih dahulu.');

    let target: { id: string; nama: string; email?: string; role?: string } | null = null;
    let role = '';
    let kelas = '-';

    if (formTipe === 'guru') {
      if (!formGuruId) return alert('Pilih guru terlebih dahulu.');
      const guru = guruList.find(g => g.id === formGuruId);
      if (!guru) return alert('Data guru tidak ditemukan.');
      target = guru;
      role = guru.role || 'Guru';
    } else {
      if (!formKelas) return alert('Pilih kelas terlebih dahulu.');
      if (!formSiswaId) return alert('Pilih siswa terlebih dahulu.');
      const siswa = siswaList.find(s => s.id === formSiswaId);
      if (!siswa) return alert('Data siswa tidak ditemukan.');
      target = siswa;
      role = siswa.role || 'Siswa';
      kelas = formKelas === TANPA_KELAS ? '-' : (siswa.kelas || formKelas);
    }

    // Validasi jadwal
    if (!formTanggal) return alert('Pilih tanggal jadwal terlebih dahulu.');
    if (!formWaktuMulai) return alert('Isi waktu mulai terlebih dahulu.');
    if (!formWaktuSelesai) return alert('Isi waktu selesai terlebih dahulu.');
    if (formWaktuSelesai <= formWaktuMulai) return alert('Waktu selesai harus lebih besar dari waktu mulai.');

    if (pesertaList.some(p => p.id === target!.id)) {
      alert(`"${target.nama}" sudah terdaftar sebagai peserta jadwal ini.`);
      return;
    }

    setSubmitting(true);
    try {
      await setDoc(doc(db, 'jadwal', jadwalId, 'peserta', target.id), {
        nama: target.nama,
        email: target.email || '',
        role,
        cabang: formCabang,
        kelas,
        tanggalJadwal: formTanggal,
        waktuMulai: formWaktuMulai,
        waktuSelesai: formWaktuSelesai,
        // Peserta yang ditambahkan manual belum check-in
        checkInTime: null,
      });

      await loadPeserta();
      alert(`Peserta "${target.nama}" berhasil ditambahkan.`);
      closeModal();
    } catch (error) {
      console.error("Error adding participant:", error);
      alert("Gagal menambahkan peserta. " + (error as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const kelasOptions = useMemo(
    () => kelasList.filter(k => !formCabang || k.cabang === formCabang),
    [kelasList, formCabang]
  );

  const guruOptions = useMemo(
    () => guruList.filter(g => !formCabang || g.cabang === formCabang),
    [guruList, formCabang]
  );

  if (loading || isSiswa) {
    return <div className="flex justify-center items-center h-64"><Loader2 className="w-8 h-8 animate-spin text-[#581c87]" /></div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-4">
          <button onClick={() => router.back()} className="p-2 hover:bg-gray-100 rounded-full">
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-800">Daftar Peserta: {getNamaJadwal(jadwal)}</h1>
            <p className="text-sm text-gray-500">Kelola peserta dan presensi jadwal ini.</p>
          </div>
        </div>
        {canAddPeserta && (
          <button
            onClick={openModal}
            className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition"
          >
            <Plus className="w-4 h-4" /> Tambah Peserta
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-gray-50 p-4 rounded-xl border">
        <p className="text-sm text-gray-700">
          Menampilkan <span className="font-bold">{filteredPeserta.length}</span> dari total <span className="font-bold">{pesertaList.length}</span> peserta.
        </p>
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-gray-500" />
          <select
            value={filterCabang}
            onChange={(e) => setFilterCabang(e.target.value)}
            disabled={isCabangLocked}
            className={`border rounded-lg p-2 text-sm outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900 ${isCabangLocked ? 'bg-gray-100 cursor-not-allowed' : 'bg-white'}`}
          >
            {!isCabangLocked && <option value="">Semua Cabang</option>}
            {(isCabangLocked ? [lockedCabang] : uniqueCabangList).filter(Boolean).map(cabang => (
              <option key={cabang} value={cabang}>{cabang}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4 w-12 text-center">No.</th>
                <th className="p-4">Nama Peserta</th>
                <th className="p-4">Cabang</th>
                <th className="p-4">Kelas</th>
                <th className="p-4">Tanggal Jadwal</th>
                <th className="p-4">Waktu Check-in</th>
                <th className="p-4 w-28 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredPeserta.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-gray-500">{pesertaList.length > 0 ? 'Tidak ada peserta yang cocok dengan filter.' : 'Belum ada peserta yang melakukan check-in.'}</td></tr>
              ) : (
                filteredPeserta.map((p, index) => (
                  <tr key={p.id} className="hover:bg-gray-50">
                    <td className="p-4 text-center">{index + 1}</td>
                    <td className="p-4">
                      <div className="font-medium text-gray-900">{p.nama}</div>
                      {p.role && <div className="text-xs text-gray-500 mt-0.5">{p.role.toLowerCase()}</div>}
                    </td>
                    <td className="p-4">{p.cabang || '-'}</td>
                    <td className="p-4">{p.kelas || '-'}</td>
                    <td className="p-4">
                      <div className="text-gray-900">{formatTanggalJadwal(p.tanggalJadwal)}</div>
                      <div className="text-xs text-gray-500 mt-0.5">{formatWaktuJadwal(p)}</div>
                    </td>
                    <td className="p-4">
                      {p.checkInTime ? (
                        formatDate(p.checkInTime, 'HH:mm:ss')
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700">
                          Belum check-in
                        </span>
                      )}
                    </td>
                    <td className="p-4 text-center">
                      <div className="flex items-center justify-center gap-1">
                        {!p.checkInTime && (
                          <button onClick={() => handleCheckIn(p)} className="p-2 text-green-600 hover:bg-green-50 rounded-lg transition" title="Check-in Peserta">
                            <Clock className="w-4 h-4" />
                          </button>
                        )}
                        <button onClick={() => openEditModal(p)} className="p-2 text-yellow-600 hover:bg-yellow-50 rounded-lg transition" title="Edit Tanggal & Waktu Jadwal">
                          <Edit className="w-4 h-4" />
                        </button>
                        <button onClick={() => handleKirimWA(p)} disabled={sendingId !== null} className="p-2 text-emerald-600 hover:bg-emerald-50 rounded-lg transition disabled:opacity-50 disabled:cursor-not-allowed" title="Kirim Notifikasi Jadwal via WhatsApp">
                          {sendingId === p.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                        </button>
                        <button onClick={() => handleDelete(p)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition" title="Hapus Peserta">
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

      {/* Modal Edit Jadwal Peserta */}
      {editingPeserta && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <div>
                <h3 className="font-bold text-gray-800">Edit Jadwal Peserta</h3>
                <p className="text-xs text-gray-500">{editingPeserta.nama}</p>
              </div>
              <button onClick={closeEditModal} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Tanggal Jadwal</label>
                <input
                  type="date"
                  className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  value={editTanggal}
                  onChange={(e) => setEditTanggal(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Waktu Mulai</label>
                  <input
                    type="time"
                    className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                    value={editWaktuMulai}
                    onChange={(e) => setEditWaktuMulai(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Waktu Selesai</label>
                  <input
                    type="time"
                    className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                    value={editWaktuSelesai}
                    onChange={(e) => setEditWaktuSelesai(e.target.value)}
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-3">
                <button type="button" onClick={closeEditModal} className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition">
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSimpanEditJadwal}
                  disabled={editSaving}
                  className="px-4 py-2 bg-[#581c87] text-white rounded-lg hover:bg-[#45156b] transition flex items-center gap-2 disabled:opacity-60"
                >
                  {editSaving ? (
                    <><Loader2 className="w-4 h-4 animate-spin" /> Menyimpan...</>
                  ) : (
                    <><Save className="w-4 h-4" /> Simpan</>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Tambah Peserta */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">Tambah Peserta</h3>
              <button onClick={closeModal} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              {masterLoading ? (
                <div className="flex justify-center items-center py-8 gap-2 text-gray-500">
                  <Loader2 className="w-5 h-5 animate-spin text-[#581c87]" />
                  <span>Memuat data...</span>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Cabang</label>
                    <select
                      className={`w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900 ${isCabangLocked ? 'bg-gray-100 cursor-not-allowed' : 'bg-white'}`}
                      value={formCabang}
                      onChange={(e) => handlePilihCabang(e.target.value)}
                      disabled={isCabangLocked}
                    >
                      {!isCabangLocked && <option value="">Pilih Cabang</option>}
                      {cabangList.map((c) => (
                        <option key={c.id} value={c.nama}>{c.nama}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Tipe Peserta</label>
                    <div className="flex items-center gap-6">
                      <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={formTipe === 'guru'}
                          onChange={() => handlePilihTipe('guru')}
                          className="w-4 h-4 accent-[#581c87]"
                        />
                        Guru
                      </label>
                      <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={formTipe === 'siswa'}
                          onChange={() => handlePilihTipe('siswa')}
                          className="w-4 h-4 accent-[#581c87]"
                        />
                        Siswa
                      </label>
                    </div>
                  </div>

                  {formTipe === 'guru' && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Guru</label>
                      <select
                        className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                        value={formGuruId}
                        onChange={(e) => setFormGuruId(e.target.value)}
                      >
                        <option value="">Pilih Guru</option>
                        {guruOptions.map((g) => (
                          <option key={g.id} value={g.id}>{g.nama}</option>
                        ))}
                      </select>
                      {formCabang && guruOptions.length === 0 && (
                        <p className="text-xs text-gray-500 mt-1">Tidak ada guru pada cabang ini.</p>
                      )}
                    </div>
                  )}

                  {formTipe === 'siswa' && (
                    <>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Kelas</label>
                        <select
                          className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                          value={formKelas}
                          onChange={(e) => handlePilihKelas(e.target.value)}
                        >
                          <option value="">Pilih Kelas</option>
                          <option value={TANPA_KELAS}>Tanpa Kelas</option>
                          {kelasOptions.map((k) => (
                            <option key={k.id} value={k.namaKelas}>{k.namaKelas}</option>
                          ))}
                        </select>
                      </div>

                      {formKelas && (
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Siswa</label>
                          <select
                            className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                            value={formSiswaId}
                            onChange={(e) => setFormSiswaId(e.target.value)}
                            disabled={siswaLoading}
                          >
                            <option value="">{siswaLoading ? 'Memuat siswa...' : 'Pilih Siswa'}</option>
                            {siswaList.map((s) => (
                              <option key={s.id} value={s.id}>{s.nama}</option>
                            ))}
                          </select>
                          {!siswaLoading && siswaList.length === 0 && (
                            <p className="text-xs text-gray-500 mt-1">
                              {formKelas === TANPA_KELAS ? 'Tidak ada siswa aktif tanpa kelas di cabang ini.' : 'Tidak ada siswa pada kelas ini.'}
                            </p>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  {/* Jadwal: tanggal & rentang waktu */}
                  <div className="pt-2 border-t border-gray-100">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Jadwal</p>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Tanggal Jadwal</label>
                      <input
                        type="date"
                        className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                        value={formTanggal}
                        onChange={(e) => setFormTanggal(e.target.value)}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3 mt-3">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Waktu Mulai</label>
                        <input
                          type="time"
                          className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                          value={formWaktuMulai}
                          onChange={(e) => setFormWaktuMulai(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Waktu Selesai</label>
                        <input
                          type="time"
                          className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                          value={formWaktuSelesai}
                          onChange={(e) => setFormWaktuSelesai(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 flex justify-end gap-3">
                    <button type="button" onClick={closeModal} className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition">
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={handleSimpanPeserta}
                      disabled={submitting}
                      className="px-4 py-2 bg-[#581c87] text-white rounded-lg hover:bg-[#45156b] transition flex items-center gap-2 disabled:opacity-60"
                    >
                      {submitting ? (
                        <><Loader2 className="w-4 h-4 animate-spin" /> Menyimpan...</>
                      ) : (
                        <><Save className="w-4 h-4" /> Simpan</>
                      )}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
