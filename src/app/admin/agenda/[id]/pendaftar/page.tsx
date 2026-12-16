"use client";

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { db } from "@/lib/firebase";
import {
  collection,
  query,
  orderBy,
  getDocs,
  deleteDoc,
  doc,
  getDoc,
  Timestamp,
} from "firebase/firestore";
import { Loader2, Eye, Trash2, Search, X, ArrowLeft, Download } from 'lucide-react';
import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import Link from 'next/link';
import * as XLSX from 'xlsx';

// --- INTERFACES ---
interface Agenda {
  id: string;
  nama: string;
}

interface Pertanyaan {
  id: string;
  pertanyaan: string;
  urutan: number;
}

interface Pendaftar {
  id: string;
  nama: string;
  agendaId: string;
  agendaNama: string;
  status: 'Baru' | 'Ditinjau' | 'Diterima' | 'Ditolak';
  tanggalDaftar: Timestamp;
  jawaban?: Record<string, unknown>;
}

export default function PendaftarAgendaPage() {
  const params = useParams();
  const router = useRouter();
  const agendaId = params.id as string;

  const [agenda, setAgenda] = useState<Agenda | null>(null);
  const [pendaftarList, setPendaftarList] = useState<Pendaftar[]>([]);
  const [pertanyaanList, setPertanyaanList] = useState<Pertanyaan[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  // --- DATA FETCHING ---
  const fetchData = useCallback(async () => {
    if (!agendaId) return;
    setLoading(true);
    try {
      const agendaDoc = await getDoc(doc(db, "agenda", agendaId));
      if (!agendaDoc.exists()) {
        alert("Agenda tidak ditemukan.");
        router.push("/admin/agenda");
        return;
      }
      setAgenda({ id: agendaDoc.id, ...agendaDoc.data() } as Agenda);

      const pQuery = query(collection(db, `agenda/${agendaId}/pertanyaan`), orderBy("urutan", "asc"));
      const pSnap = await getDocs(pQuery);
      setPertanyaanList(pSnap.docs.map(d => ({ id: d.id, ...d.data() } as Pertanyaan)));

      const dQuery = query(collection(db, `agenda/${agendaId}/pendaftar`), orderBy("tanggalDaftar", "desc"));
      const dSnap = await getDocs(dQuery);
      setPendaftarList(dSnap.docs.map(d => ({ id: d.id, ...d.data() } as Pendaftar)));
    } catch (error) {
      console.error("Error fetching data: ", error);
      alert("Gagal memuat data pendaftar.");
    } finally {
      setLoading(false);
    }
  }, [agendaId, router]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const filteredPendaftar = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase();
    return pendaftarList.filter(p =>
      (filterStatus ? p.status === filterStatus : true) &&
      (keyword ? (p.nama || '').toLowerCase().includes(keyword) : true)
    );
  }, [pendaftarList, filterStatus, searchTerm]);

  const handleDelete = async (pendaftar: Pendaftar) => {
    if (!confirm(`Yakin ingin menghapus data pendaftar "${pendaftar.nama}"? Tindakan ini tidak dapat diurungkan.`)) return;
    try {
      await deleteDoc(doc(db, `agenda/${agendaId}/pendaftar`, pendaftar.id));
      setPendaftarList(prev => prev.filter(p => p.id !== pendaftar.id));
      alert("Data pendaftar berhasil dihapus.");
    } catch (error) {
      console.error("Error deleting pendaftar: ", error);
      alert("Gagal menghapus data pendaftar.");
    }
  };

  const handleExport = () => {
    if (filteredPendaftar.length === 0) {
      alert("Tidak ada data untuk diekspor.");
      return;
    }
    const dataToExport = filteredPendaftar.map(p => {
      const row: Record<string, string> = {
        "Nama": p.nama,
        "Status": p.status,
        "Tanggal Daftar": p.tanggalDaftar ? format(p.tanggalDaftar.toDate(), 'dd/MM/yyyy HH:mm') : '-',
      };
      pertanyaanList.forEach((q, idx) => {
        const val = p.jawaban?.[q.id];
        row[`${idx + 1}. ${q.pertanyaan}`] = val !== undefined && val !== null ? String(val) : '-';
      });
      return row;
    });
    const worksheet = XLSX.utils.json_to_sheet(dataToExport);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Pendaftar");
    XLSX.writeFile(workbook, `Pendaftar_${(agenda?.nama || 'Agenda').replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const getStatusBadgeColor = (status: Pendaftar['status']) => {
    switch (status) {
      case 'Baru': return 'bg-blue-100 text-blue-800';
      case 'Ditinjau': return 'bg-yellow-100 text-yellow-800';
      case 'Diterima': return 'bg-green-100 text-green-800';
      case 'Ditolak': return 'bg-red-100 text-red-800';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  // --- RENDER ---
  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/agenda" className="flex items-center gap-2 text-sm text-gray-500 hover:text-gray-800 mb-2">
          <ArrowLeft className="w-4 h-4" />
          Kembali ke Daftar Agenda
        </Link>
        <h1 className="text-2xl font-bold text-gray-800">Pendaftar Agenda</h1>
        <p className="text-gray-600">Agenda: {agenda?.nama || "Memuat..."}</p>
      </div>

      {/* Filter Area */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Cari nama pendaftar..."
            className="border rounded-lg py-2 pl-9 pr-8 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900 w-56"
          />
          {searchTerm && (
            <button onClick={() => setSearchTerm('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600" title="Hapus pencarian">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900"
        >
          <option value="">Semua Status</option>
          <option value="Baru">Baru</option>
          <option value="Ditinjau">Ditinjau</option>
          <option value="Diterima">Diterima</option>
          <option value="Ditolak">Ditolak</option>
        </select>
        <button onClick={handleExport} className="bg-green-600 text-white px-3 py-2 rounded-lg flex items-center gap-2 hover:bg-green-700 transition text-sm">
          <Download className="w-4 h-4" />
          <span>Excel</span>
        </button>
      </div>

      <div className="bg-purple-50 border border-purple-200 text-purple-800 rounded-lg p-3 text-sm">
        Menampilkan <span className="font-bold">{filteredPendaftar.length}</span> dari total <span className="font-bold">{pendaftarList.length}</span> pendaftar.
        {(filterStatus || searchTerm) && (
          <button onClick={() => { setFilterStatus(''); setSearchTerm(''); }} className="ml-3 text-purple-600 hover:text-purple-800 font-medium">Reset Filter</button>
        )}
      </div>

      {/* Data Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4 w-16 text-center">No.</th>
                <th className="p-4">Nama</th>
                <th className="p-4">Tanggal Daftar</th>
                <th className="p-4 text-center">Status</th>
                <th className="p-4 w-32 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan={5} className="p-8 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-[#581c87]" /></td></tr>
              ) : filteredPendaftar.length === 0 ? (
                <tr><td colSpan={5} className="p-8 text-center text-gray-500">Belum ada pendaftar yang cocok.</td></tr>
              ) : (
                filteredPendaftar.map((item, index) => (
                  <tr key={item.id} className="hover:bg-gray-50">
                    <td className="p-4 text-center">{index + 1}</td>
                    <td className="p-4 font-medium text-gray-900">{item.nama}</td>
                    <td className="p-4">
                      {item.tanggalDaftar ? format(item.tanggalDaftar.toDate(), 'd MMM yyyy, HH:mm', { locale: localeId }) : '-'}
                    </td>
                    <td className="p-4 text-center">
                      <span className={`px-2 py-1 text-xs font-medium rounded-full ${getStatusBadgeColor(item.status)}`}>{item.status}</span>
                    </td>
                    <td className="p-4 flex justify-center items-center gap-1.5">
                      <Link href={`/admin/agenda/${agendaId}/pendaftar/${item.id}`} className="p-2 text-gray-600 hover:bg-gray-100 rounded-lg transition" title="Lihat Detail"><Eye className="w-4 h-4" /></Link>
                      <button onClick={() => handleDelete(item)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition" title="Hapus"><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
