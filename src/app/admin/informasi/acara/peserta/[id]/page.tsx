"use client";

import { useState, useEffect, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { db } from '@/lib/firebase';
import { doc, getDoc, collection, query, orderBy, getDocs, Timestamp, deleteDoc, setDoc, updateDoc, serverTimestamp, limit, where } from 'firebase/firestore';
import { Loader2, ArrowLeft, Filter, Trash2, Plus, X, Save, Clock } from 'lucide-react';
import { format } from 'date-fns';
import { useUser } from '@/contexts/UserContext';
import { normalizeRole } from '@/lib/roles';
import { MASTER_MAX } from '@/lib/firestoreQuery';

interface Acara {
  nama: string;
  tanggal: Timestamp;
  tempat: string;
}

interface Peserta {
  id: string;
  nama: string;
  email: string;
  role: string;
  kelas: string;
  cabang: string;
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

export default function PesertaAcaraPage() {
  const params = useParams();
  const router = useRouter();
  const acaraId = params.id as string;
  const { userData } = useUser();

  const [acara, setAcara] = useState<Acara | null>(null);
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

  const canAddPeserta = ['Admin', 'Kepala Sekolah', 'Guru'].includes(
    normalizeRole(userData?.role)
  );

  // Halaman daftar peserta hanya untuk role selain Siswa
  const isSiswa = normalizeRole(userData?.role) === 'Siswa';

  useEffect(() => {
    if (isSiswa) {
      router.replace('/admin/performance');
    }
  }, [isSiswa, router]);

  const loadPeserta = async () => {
    const pesertaQuery = query(collection(db, 'acara', acaraId, 'peserta'), orderBy('checkInTime', 'desc'));
    const pesertaSnap = await getDocs(pesertaQuery);
    const list = pesertaSnap.docs.map(d => ({ id: d.id, ...d.data() } as Peserta));
    setPesertaList(list);
    const cabangs = [...new Set(list.map(p => p.cabang).filter(Boolean))];
    setUniqueCabangList(cabangs.sort());
  };

  useEffect(() => {
    if (!acaraId) return;

    const fetchData = async () => {
      try {
        // 1. Fetch Detail Acara
        const acaraRef = doc(db, 'acara', acaraId);
        const acaraSnap = await getDoc(acaraRef);
        if (acaraSnap.exists()) {
          setAcara(acaraSnap.data() as Acara);
        } else {
          throw new Error("Acara tidak ditemukan");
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
  }, [acaraId]);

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

  const handleCheckIn = async (peserta: Peserta) => {
    if (!confirm(`Check-in "${peserta.nama}" sekarang?`)) return;

    try {
      await updateDoc(doc(db, 'acara', acaraId, 'peserta', peserta.id), {
        checkInTime: serverTimestamp(),
      });
      await loadPeserta();
      alert(`Check-in "${peserta.nama}" berhasil.`);
    } catch (error) {
      console.error("Error checking in participant:", error);
      alert("Gagal melakukan check-in. " + (error as Error).message);
    }
  };

  const handleDelete = async (peserta: Peserta) => {
    if (!confirm(`Yakin ingin menghapus peserta "${peserta.nama}" dari acara ini?`)) return;

    try {
      const pesertaRef = doc(db, 'acara', acaraId, 'peserta', peserta.id);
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
    setFormCabang('');
    setFormTipe('');
    setFormKelas('');
    setFormGuruId('');
    setFormSiswaId('');
    setSiswaList([]);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    resetForm();
  };

  const openModal = async () => {
    setIsModalOpen(true);
    resetForm();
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
      const q = query(
        collection(db, 'siswa'),
        where('cabang', '==', formCabang),
        where('kelas', '==', namaKelas),
        limit(MASTER_MAX)
      );
      const snap = await getDocs(q);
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
        .filter((s) => !!s.nama)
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
      kelas = siswa.kelas || formKelas;
    }

    if (pesertaList.some(p => p.id === target!.id)) {
      alert(`"${target.nama}" sudah terdaftar sebagai peserta acara ini.`);
      return;
    }

    setSubmitting(true);
    try {
      await setDoc(doc(db, 'acara', acaraId, 'peserta', target.id), {
        nama: target.nama,
        email: target.email || '',
        role,
        cabang: formCabang,
        kelas,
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
            <h1 className="text-2xl font-bold text-gray-800">Daftar Peserta: {acara?.nama}</h1>
            <p className="text-sm text-gray-500">
              {acara?.tanggal ? formatDate(acara.tanggal, 'd MMMM yyyy') : ''} di {acara?.tempat}
            </p>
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
            className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900"
          >
            <option value="">Semua Cabang</option>
            {uniqueCabangList.map(cabang => (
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
                <th className="p-4">Role</th>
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
                    <td className="p-4 font-medium text-gray-900">{p.nama}</td>
                    <td className="p-4">{p.cabang || '-'}</td>
                    <td className="p-4">{p.kelas || '-'}</td>
                    <td className="p-4">{p.role}</td>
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
                      className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                      value={formCabang}
                      onChange={(e) => handlePilihCabang(e.target.value)}
                    >
                      <option value="">Pilih Cabang</option>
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
                            <p className="text-xs text-gray-500 mt-1">Tidak ada siswa pada kelas ini.</p>
                          )}
                        </div>
                      )}
                    </>
                  )}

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
