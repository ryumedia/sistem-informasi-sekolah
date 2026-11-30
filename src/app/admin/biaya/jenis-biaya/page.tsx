"use client";

import { useState, useEffect } from 'react';
import { db, auth } from "@/lib/firebase";
import {
  collection,
  query,
  orderBy,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  where,
  limit,
} from "firebase/firestore";
import { MASTER_MAX } from '@/lib/firestoreQuery';
import { onAuthStateChanged } from 'firebase/auth';
import { Plus, Pencil, Trash2, X, Loader2 } from 'lucide-react';

// --- INTERFACES ---
interface JenisBiaya {
  id: string;
  nama: string;
  nominal: number;
  diskon?: number; // Persentase diskon (0-100)
  // Struktur baru untuk penerapan
  penerapan: 'semua' | 'cabang_tertentu' | 'kelas_tertentu';
  cabangIds?: string[];
  kelasIds?: string[];
  // For display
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

const initialFormData = {
  nama: "",
  nominal: 0,
  diskon: 0,
  penerapan: 'semua' as 'semua' | 'cabang_tertentu' | 'kelas_tertentu',
  cabangIds: [] as string[],
  kelasIds: [] as string[],
};

// Hitung nominal setelah diskon
const hitungSetelahDiskon = (nominal: number, diskon?: number) => {
  const nilaiDiskon = Math.min(Math.max(diskon || 0, 0), 100);
  return Math.round(nominal * (1 - nilaiDiskon / 100));
};

export default function JenisBiayaPage() {
  // --- STATE MANAGEMENT ---
  const [jenisBiayaList, setJenisBiayaList] = useState<JenisBiaya[]>([]);
  const [cabangList, setCabangList] = useState<Cabang[]>([]);
  const [kelasList, setKelasList] = useState<Kelas[]>([]);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState(initialFormData);

  // Filter State
  const [filterCabang, setFilterCabang] = useState<string>("");
  const [userRole, setUserRole] = useState<string>("");
  const [filteredJenisBiayaList, setFilteredJenisBiayaList] = useState<JenisBiaya[]>([]);
  const [filteredKelasList, setFilteredKelasList] = useState<Kelas[]>([]);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 15;

  // --- DATA FETCHING & AUTH ---
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user && user.email) {
        const qGuru = query(collection(db, "guru"), where("email", "==", user.email));
        const snapGuru = await getDocs(qGuru);
        if (!snapGuru.empty) {
          const userData = snapGuru.docs[0].data();
          setCurrentUser({ id: snapGuru.docs[0].id, ...userData });
          setUserRole(userData.role || "");
        } else {
          setCurrentUser(null); // Or handle other roles if necessary
        }
      } else {
        setCurrentUser(null);
      }
    });
    return () => unsubscribe();
  }, []);

  // Kunci filter cabang sesuai cabang Kepala Sekolah (butuh cabangList untuk resolve ID)
  useEffect(() => {
    if (userRole === "Kepala Sekolah" && currentUser?.cabang && cabangList.length > 0) {
      const cabangKS = cabangList.find(c => c.nama === currentUser.cabang);
      if (cabangKS) setFilterCabang(cabangKS.id);
    }
  }, [userRole, currentUser, cabangList]);

  useEffect(() => {
    if (!currentUser) return;

    const fetchData = async () => {
      setLoading(true);
      try {
        const [cabangSnap, kelasSnap, jenisBiayaSnap] = await Promise.all([
          getDocs(query(collection(db, "cabang"), orderBy("nama", "asc"), limit(MASTER_MAX))),
          getDocs(query(collection(db, "kelas"), orderBy("namaKelas", "asc"), limit(MASTER_MAX))),
          getDocs(query(collection(db, "jenis_biaya"), orderBy("nama", "asc"), limit(MASTER_MAX)))
        ]);

        const cabangData = cabangSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Cabang));
        const kelasData = kelasSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Kelas));

        setCabangList(cabangData);
        setKelasList(kelasData);

        const jenisBiayaData = jenisBiayaSnap.docs.map(doc => {
          const data = doc.data() as JenisBiaya;
          return {
            ...data,
            id: doc.id,
          };
        });

        setJenisBiayaList(jenisBiayaData);

      } catch (error) {
        console.error("Error fetching data: ", error);
        alert("Gagal memuat data. Silakan coba lagi.");
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [currentUser]);

  // --- FILTERING LOGIC ---
  useEffect(() => {
    let filtered = jenisBiayaList;
    if (filterCabang) {
      // Filter jika item berlaku untuk 'semua' atau jika ID cabang ada di dalam array cabangIds
      filtered = filtered.filter(item => item.penerapan === 'semua' || (item.cabangIds && item.cabangIds.includes(filterCabang)));
    }
    setFilteredJenisBiayaList(filtered);
  }, [filterCabang, jenisBiayaList]);

  // Reset ke halaman 1 saat filter/data berubah
  useEffect(() => {
    setCurrentPage(1);
  }, [filterCabang, jenisBiayaList]);

  // Pagination Logic
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentItems = filteredJenisBiayaList.slice(indexOfFirstItem, indexOfLastItem);
  const totalPages = Math.ceil(filteredJenisBiayaList.length / itemsPerPage);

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

  useEffect(() => {
    // Jika penerapan adalah 'kelas_tertentu' dan ada cabang yang dipilih, filter kelasnya
    if (formData.penerapan === 'kelas_tertentu' && formData.cabangIds && formData.cabangIds.length > 0) {
      const selectedCabangNames = cabangList
        .filter(c => formData.cabangIds.includes(c.id))
        .map(c => c.nama);
      setFilteredKelasList(kelasList.filter(k => selectedCabangNames.includes(k.cabang)));
    } else {
      setFilteredKelasList([]);
    }
  }, [formData.penerapan, formData.cabangIds, kelasList, cabangList]);

  // --- HANDLER FUNCTIONS ---
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    if (name === 'penerapan') {
      // Reset pilihan saat mode penerapan diubah
      setFormData(prev => ({
        ...prev,
        penerapan: value as any,
        cabangIds: [],
        kelasIds: [],
      }));
      return;
    }
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleNominalChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawValue = e.target.value.replace(/[^0-9]/g, '');
    const numericValue = rawValue ? parseInt(rawValue, 10) : 0;
    setFormData(prev => ({ ...prev, nominal: numericValue }));
  };

  const handleDiskonChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawValue = e.target.value.replace(/[^0-9]/g, '');
    let numericValue = rawValue ? parseInt(rawValue, 10) : 0;
    // Batasi diskon maksimal 100%
    if (numericValue > 100) numericValue = 100;
    setFormData(prev => ({ ...prev, diskon: numericValue }));
  };

  const handleMultiSelectChange = (e: React.ChangeEvent<HTMLSelectElement>, field: 'cabangIds' | 'kelasIds') => {
    const options = Array.from(e.target.selectedOptions, option => option.value);
    setFormData(prev => ({ ...prev, [field]: options }));
  };

  const openModal = (item: JenisBiaya | null = null) => {
    if (item) {
      setEditingId(item.id);
      setFormData({
        nama: item.nama,
        nominal: item.nominal,
        diskon: item.diskon || 0,
        penerapan: item.penerapan,
        cabangIds: item.cabangIds || [],
        kelasIds: item.kelasIds || [],
      });
    } else {
      setEditingId(null);
      setFormData(initialFormData);
    }
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingId(null);
    setFormData(initialFormData);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    // Siapkan data untuk disimpan, hapus field yang tidak perlu sesuai mode penerapan
    const dataToSave: any = {
      nama: formData.nama,
      nominal: formData.nominal,
      diskon: formData.diskon || 0,
      penerapan: formData.penerapan,
    };
    if (formData.penerapan === 'cabang_tertentu') {
      dataToSave.cabangIds = formData.cabangIds;
    } else if (formData.penerapan === 'kelas_tertentu') {
      dataToSave.cabangIds = formData.cabangIds; // Simpan juga info cabangnya
      dataToSave.kelasIds = formData.kelasIds;
    }

    try {
      if (editingId) {
        await updateDoc(doc(db, "jenis_biaya", editingId), dataToSave);
        alert("Jenis biaya berhasil diperbarui.");
      } else {
        await addDoc(collection(db, "jenis_biaya"), dataToSave);
        alert("Jenis biaya berhasil ditambahkan.");
      }
      // Re-fetch data to show changes
      if (currentUser) {
        setCurrentUser((prev: any) => ({ ...prev }));
      }
      closeModal();
    } catch (error) {
      console.error("Error saving data:", error);
      alert("Gagal menyimpan data.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Yakin ingin menghapus jenis biaya ini?")) return;
    try {
      await deleteDoc(doc(db, "jenis_biaya", id));
      alert("Data berhasil dihapus.");
      setJenisBiayaList(prev => prev.filter(item => item.id !== id));
    } catch (error) {
      console.error("Error deleting data:", error);
      alert("Gagal menghapus data.");
    }
  };

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(value);
  };

  // --- RENDER ---
  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-gray-800">Jenis Biaya Sekolah</h1>
        <button
          onClick={() => openModal()}
          className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition"
        >
          <Plus className="w-4 h-4" /> Tambah Jenis
        </button>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-4 bg-white p-4 rounded-xl shadow-sm border border-gray-100">
        <div className="flex-1">
          <label className="block text-sm font-medium text-gray-700 mb-1">Filter Cabang</label>
          <select
            value={filterCabang}
            onChange={(e) => setFilterCabang(e.target.value)}
            disabled={userRole === "Kepala Sekolah"}
            className={`w-full max-w-xs border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-sm ${userRole === "Kepala Sekolah" ? "bg-gray-100 cursor-not-allowed" : ""}`}
          >
            {userRole !== "Kepala Sekolah" && <option value="">Semua Cabang</option>}
            {cabangList.map(c => <option key={c.id} value={c.id}>{c.nama}</option>)}
          </select>
        </div>
      </div>

      {/* Data Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4 w-16 text-center">No.</th>
                <th className="p-4">Jenis Biaya</th>
                <th className="p-4">Berlaku Untuk</th>
                <th className="p-4">Nominal</th>
                <th className="p-4">Diskon</th>
                <th className="p-4">Nilai Setelah Diskon</th>
                <th className="p-4 w-32 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan={6} className="p-8 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-[#581c87]" /></td></tr>
              ) : filteredJenisBiayaList.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-gray-500">Belum ada data.</td></tr>
              ) : (
                currentItems.map((item, i) => (
                  <tr key={item.id} className="hover:bg-gray-50">
                    <td className="p-4 text-center">{indexOfFirstItem + i + 1}</td>
                    <td className="p-4 font-medium text-gray-900">{item.nama}</td>
                    <td className="p-4">
                      {item.penerapan === 'semua' && <span className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded-full">Semua Cabang & Kelas</span>}
                      {item.penerapan === 'cabang_tertentu' && (
                        <div className="flex flex-wrap gap-1">
                          {item.cabangIds?.map(id => <span key={id} className="text-xs bg-blue-100 text-blue-800 px-2 py-1 rounded-md">{cabangList.find(c=>c.id===id)?.nama}</span>)}
                        </div>
                      )}
                      {item.penerapan === 'kelas_tertentu' && (
                        <div className="flex flex-wrap gap-1">
                          {item.kelasIds?.map(id => <span key={id} className="text-xs bg-purple-100 text-purple-800 px-2 py-1 rounded-md">{kelasList.find(k=>k.id===id)?.namaKelas}</span>)}
                        </div>
                      )}
                    </td>
                    <td className="p-4">
                      {formatCurrency(item.nominal)}
                      {(item.diskon || 0) > 0 && (
                        <span className="block text-xs text-gray-400 line-through">{formatCurrency(item.nominal)}</span>
                      )}
                    </td>
                    <td className="p-4">
                      {(item.diskon || 0) > 0 ? (
                        <span className="text-xs bg-orange-100 text-orange-800 px-2 py-1 rounded-full font-medium">-{item.diskon}%</span>
                      ) : (
                        <span className="text-xs text-gray-400">-</span>
                      )}
                    </td>
                    <td className="p-4 font-semibold text-gray-900">
                      {formatCurrency(hitungSetelahDiskon(item.nominal, item.diskon))}
                      {(item.diskon || 0) > 0 && (
                        <span className="block text-xs text-green-600">Hemat {formatCurrency(item.nominal - hitungSetelahDiskon(item.nominal, item.diskon))}</span>
                      )}
                    </td>
                    <td className="p-4 flex justify-center gap-2">
                      <button onClick={() => openModal(item)} className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition" title="Edit"><Pencil className="w-4 h-4" /></button>
                      <button onClick={() => handleDelete(item.id)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition" title="Hapus"><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {!loading && filteredJenisBiayaList.length > 0 && (
        <div className="flex flex-col sm:flex-row justify-between items-center gap-3">
          <p className="text-sm text-gray-600">
            Menampilkan <span className="font-semibold">{indexOfFirstItem + 1}</span>–{" "}
            <span className="font-semibold">{Math.min(indexOfLastItem, filteredJenisBiayaList.length)}</span> dari{" "}
            <span className="font-semibold">{filteredJenisBiayaList.length}</span> jenis biaya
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

      {/* Add/Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">{editingId ? 'Edit' : 'Tambah'} Jenis Biaya</h3>
              <button onClick={closeModal} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Jenis Biaya</label>
                <input type="text" name="nama" value={formData.nama} onChange={handleInputChange} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" required />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Berlaku Untuk</label>
                <select name="penerapan" value={formData.penerapan} onChange={handleInputChange} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" required>
                  <option value="semua">Semua Cabang & Kelas</option>
                  <option value="cabang_tertentu">Cabang Tertentu</option>
                  <option value="kelas_tertentu">Kelas Tertentu</option>
                </select>
              </div>

              {/* Conditional Inputs */}
              {formData.penerapan === 'cabang_tertentu' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Cabang (bisa lebih dari satu)</label>
                  <select name="cabangIds" value={formData.cabangIds} onChange={(e) => handleMultiSelectChange(e, 'cabangIds')} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" multiple required>
                    {cabangList.map(c => <option key={c.id} value={c.id}>{c.nama}</option>)}
                  </select>
                  <p className="text-xs text-gray-500 mt-1">Tahan Ctrl (atau Cmd di Mac) untuk memilih beberapa.</p>
                </div>
              )}

              {formData.penerapan === 'kelas_tertentu' && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Cabang (hanya satu)</label>
                    <select name="cabangIds" value={formData.cabangIds[0] || ''} onChange={(e) => setFormData(prev => ({ ...prev, cabangIds: [e.target.value], kelasIds: [] }))} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" required>
                      <option value="">Pilih Cabang Dulu</option>
                      {cabangList.map(c => <option key={c.id} value={c.id}>{c.nama}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Kelas (bisa lebih dari satu)</label>
                    <select name="kelasIds" value={formData.kelasIds} onChange={(e) => handleMultiSelectChange(e, 'kelasIds')} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" multiple required disabled={formData.cabangIds.length === 0}>
                      {filteredKelasList.map(k => <option key={k.id} value={k.id}>{k.namaKelas}</option>)}
                    </select>
                  </div>
                </>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nominal</label>
                <input type="text" name="nominal" value={new Intl.NumberFormat('id-ID').format(formData.nominal)} onChange={handleNominalChange} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" required />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Diskon (%)</label>
                <input
                  type="text"
                  name="diskon"
                  value={formData.diskon > 0 ? formData.diskon : ''}
                  onChange={handleDiskonChange}
                  placeholder="0"
                  className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none"
                />
                <p className="text-xs text-gray-500 mt-1">Kosongkan atau isi 0 jika tidak ada diskon. Maksimal 100%.</p>
              </div>
              {formData.diskon > 0 && (
                <div className="bg-orange-50 border border-orange-200 rounded-lg p-3 text-sm flex justify-between items-center">
                  <span className="text-orange-800">Nilai setelah diskon ({formData.diskon}%):</span>
                  <span className="font-bold text-orange-900">{formatCurrency(hitungSetelahDiskon(formData.nominal, formData.diskon))}</span>
                </div>
              )}
              <div className="pt-4 flex justify-end gap-3">
                <button type="button" onClick={closeModal} className="px-4 py-2 text-sm font-medium text-gray-700 rounded-lg hover:bg-gray-200">Batal</button>
                <button type="submit" disabled={isSubmitting} className="bg-[#581c87] text-white px-4 py-2 rounded-lg text-sm hover:bg-[#45156b] transition disabled:opacity-50">
                  {isSubmitting ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}