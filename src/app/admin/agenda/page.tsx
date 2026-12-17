"use client";

import { useState, useEffect } from 'react';
import { db, storage } from "@/lib/firebase";
import {
  collection,
  query,
  orderBy,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  Timestamp,
  limit,
} from "firebase/firestore";
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { Plus, Pencil, Trash2, X, Loader2, ClipboardList, Image as ImageIcon, Calendar, MapPin } from 'lucide-react';
import { format } from 'date-fns';
import Link from 'next/link';
import { DEFAULT_PAGE_SIZE } from '@/lib/firestoreQuery';
import Image from 'next/image';
import type { Agenda } from '@/lib/agendaTypes';

const initialFormData = {
  nama: "",
  deskripsi: "",
  coverUrl: "",
  lokasi: "",
  tanggalMulai: "",
  tanggalSelesai: "",
  tanggalPelaksanaan: "",
  status: 'Aktif',
};

export default function AgendaPage() {
  const [agendaList, setAgendaList] = useState<Agenda[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState(initialFormData);
  const [coverFile, setCoverFile] = useState<File | null>(null);

  const fetchData = async () => {
    setLoading(true);
    try {
      const q = query(collection(db, "agenda"), orderBy("tanggalMulai", "desc"), limit(DEFAULT_PAGE_SIZE));
      const snapshot = await getDocs(q);
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Agenda));
      setAgendaList(list);
    } catch (error) {
      console.error("Error fetching agenda: ", error);
      alert("Gagal memuat data agenda.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setCoverFile(e.target.files[0]);
    }
  };

  const openModal = (agenda: Agenda | null = null) => {
    if (agenda) {
      setEditingId(agenda.id);
      setFormData({
        nama: agenda.nama,
        deskripsi: agenda.deskripsi || '',
        coverUrl: agenda.coverUrl || '',
        lokasi: agenda.lokasi || '',
        tanggalMulai: agenda.tanggalMulai ? format(agenda.tanggalMulai.toDate(), 'yyyy-MM-dd') : '',
        tanggalSelesai: agenda.tanggalSelesai ? format(agenda.tanggalSelesai.toDate(), 'yyyy-MM-dd') : '',
        tanggalPelaksanaan: agenda.tanggalPelaksanaan ? format(agenda.tanggalPelaksanaan.toDate(), 'yyyy-MM-dd') : '',
        status: agenda.status || 'Aktif',
      });
    } else {
      setEditingId(null);
      setFormData(initialFormData);
    }
    setCoverFile(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.tanggalMulai || !formData.tanggalSelesai) {
      alert("Tanggal mulai dan tanggal selesai wajib diisi.");
      return;
    }
    setIsSubmitting(true);

    let coverUrl = formData.coverUrl;

    try {
      if (coverFile) {
        const storageRef = ref(storage, `agenda_covers/${Date.now()}_${coverFile.name}`);
        await uploadBytes(storageRef, coverFile);
        coverUrl = await getDownloadURL(storageRef);
      }

      const dataToSave = {
        nama: formData.nama,
        deskripsi: formData.deskripsi,
        coverUrl: coverUrl,
        lokasi: formData.lokasi,
        tanggalMulai: Timestamp.fromDate(new Date(`${formData.tanggalMulai}T00:00:00`)),
        tanggalSelesai: Timestamp.fromDate(new Date(`${formData.tanggalSelesai}T23:59:59`)),
        tanggalPelaksanaan: formData.tanggalPelaksanaan
          ? Timestamp.fromDate(new Date(`${formData.tanggalPelaksanaan}T00:00:00`))
          : null,
        status: formData.status,
      };

      if (editingId) {
        await updateDoc(doc(db, "agenda", editingId), dataToSave);
        alert("Agenda berhasil diperbarui.");
      } else {
        await addDoc(collection(db, "agenda"), { ...dataToSave, createdAt: Timestamp.now() });
        alert("Agenda berhasil ditambahkan.");
      }

      await fetchData();
      closeModal();
    } catch (error) {
      console.error("Error saving agenda:", error);
      alert("Gagal menyimpan agenda.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (agenda: Agenda) => {
    if (!confirm(`Yakin ingin menghapus agenda "${agenda.nama}"?`)) return;
    try {
      await deleteDoc(doc(db, "agenda", agenda.id));
      setAgendaList(prev => prev.filter(a => a.id !== agenda.id));
      alert("Agenda berhasil dihapus.");
    } catch (error) {
      console.error("Error deleting agenda:", error);
      alert("Gagal menghapus agenda.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Agenda</h1>
          <p className="text-sm text-gray-500">Kelola agenda publik beserta pertanyaan pendaftaran custom.</p>
        </div>
        <button
          onClick={() => openModal()}
          className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition"
        >
          <Plus className="w-4 h-4" /> Tambah Agenda
        </button>
      </div>

      {/* Data Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4 w-16 text-center">No.</th>
                <th className="p-4">Nama Agenda</th>
                <th className="p-4 text-center">Cover</th>
                <th className="p-4">Lokasi</th>
                <th className="p-4">Masa Pendaftaran</th>
                <th className="p-4 text-center">Status</th>
                <th className="p-4 w-48 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan={7} className="p-8 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-[#581c87]" /></td></tr>
              ) : agendaList.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-gray-500">Belum ada agenda.</td></tr>
              ) : (
                agendaList.map((agenda, i) => {
                  const isOpen = agenda.tanggalSelesai ? agenda.tanggalSelesai.toMillis() >= Date.now() : true;
                  const isActive = (agenda.status || 'Aktif') === 'Aktif';
                  return (
                    <tr key={agenda.id} className="hover:bg-gray-50">
                      <td className="p-4 text-center">{i + 1}</td>
                      <td className="p-4 font-medium text-gray-900">
                        <div>{agenda.nama}</div>
                        {agenda.deskripsi && (
                          <div className="text-xs font-normal text-gray-500 mt-0.5 line-clamp-2">{agenda.deskripsi}</div>
                        )}
                      </td>
                      <td className="p-4 flex justify-center">
                        {agenda.coverUrl ? (
                          <Image src={agenda.coverUrl} alt={agenda.nama} width={100} height={60} className="object-cover rounded-md bg-gray-100" />
                        ) : (
                          <div className="w-[100px] h-[60px] bg-gray-100 flex items-center justify-center rounded-md">
                            <ImageIcon className="w-6 h-6 text-gray-400" />
                          </div>
                        )}
                      </td>
                      <td className="p-4">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-gray-400" />
                          {agenda.lokasi || '-'}
                        </span>
                      </td>
                      <td className="p-4">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-gray-400" />
                          {agenda.tanggalMulai && agenda.tanggalSelesai
                            ? `${format(agenda.tanggalMulai.toDate(), 'dd MMM yyyy')} - ${format(agenda.tanggalSelesai.toDate(), 'dd MMM yyyy')}`
                            : '-'}
                        </span>
                      </td>
                      <td className="p-4 text-center">
                        <span className={`px-2 py-1 text-xs font-medium rounded-full ${isActive && isOpen ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
                          {isActive ? (isOpen ? 'Dibuka' : 'Ditutup') : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="p-4 flex justify-center items-center gap-2 h-[76px]">
                        <Link href={`/admin/agenda/${agenda.id}/pertanyaan`} className="p-2 text-gray-600 hover:bg-gray-100 rounded-lg transition" title="Daftar Pertanyaan">
                          <ClipboardList className="w-4 h-4" />
                        </Link>
                        <Link href={`/admin/agenda/${agenda.id}/pendaftar`} className="bg-[#581c87] text-white text-xs font-medium px-3 py-1.5 rounded-lg hover:bg-[#45156b] transition inline-flex items-center gap-1">
                          Lihat Pendaftar
                        </Link>
                        <button onClick={() => openModal(agenda)} className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition" title="Edit">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button onClick={() => handleDelete(agenda)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition" title="Hapus">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">{editingId ? 'Edit' : 'Tambah'} Agenda</h3>
              <button onClick={closeModal} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nama Agenda</label>
                <input type="text" value={formData.nama} onChange={e => setFormData({...formData, nama: e.target.value})} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" required />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Deskripsi (Opsional)</label>
                <textarea rows={3} value={formData.deskripsi} onChange={e => setFormData({...formData, deskripsi: e.target.value})} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Lokasi</label>
                <input type="text" placeholder="cth: Aula Sekolah" value={formData.lokasi} onChange={e => setFormData({...formData, lokasi: e.target.value})} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Cover Gambar</label>
                <input type="file" accept="image/*" onChange={handleFileChange} className="w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-[#581c87]/10 file:text-[#581c87] hover:file:bg-[#581c87]/20" />
                {(formData.coverUrl || coverFile) && (
                  <div className="mt-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={coverFile ? URL.createObjectURL(coverFile) : formData.coverUrl}
                      alt="Preview"
                      className="h-[90px] w-[150px] object-cover rounded-md bg-gray-100"
                    />
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Tanggal Mulai</label>
                  <input type="date" value={formData.tanggalMulai} onChange={e => setFormData({...formData, tanggalMulai: e.target.value})} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" required />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Tanggal Selesai</label>
                  <input type="date" value={formData.tanggalSelesai} onChange={e => setFormData({...formData, tanggalSelesai: e.target.value})} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" required />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Tanggal Pelaksanaan</label>
                <input type="date" value={formData.tanggalPelaksanaan} onChange={e => setFormData({...formData, tanggalPelaksanaan: e.target.value})} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                <select value={formData.status} onChange={e => setFormData({...formData, status: e.target.value})} className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none bg-white">
                  <option value="Aktif">Aktif (terbuka untuk pendaftaran)</option>
                  <option value="Nonaktif">Nonaktif (tidak tampil di publik)</option>
                </select>
              </div>
              <div className="pt-4 flex justify-end gap-3">
                <button type="button" onClick={closeModal} className="px-4 py-2 text-sm font-medium text-gray-700 rounded-lg hover:bg-gray-200">Batal</button>
                <button type="submit" disabled={isSubmitting} className="bg-[#581c87] text-white px-4 py-2 rounded-lg text-sm hover:bg-[#45156b] transition disabled:opacity-50">
                  {isSubmitting ? 'Menyimpan...' : 'Simpan Agenda'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
