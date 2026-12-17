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
import { cariNomorWhatsApp, buatUrlWhatsApp } from '@/lib/agendaTypes';

function WhatsAppIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} fill="currentColor" viewBox="0 0 24 24">
      <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z" />
    </svg>
  );
}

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

  const getWhatsAppUrl = (p: Pendaftar) => {
    const nomor = cariNomorWhatsApp(p.jawaban, pertanyaanList);
    if (!nomor) return "";
    return buatUrlWhatsApp(
      nomor,
      `Halo ${p.nama}, kami dari panitia agenda ${agenda?.nama || p.agendaNama} ingin menyampaikan informasi terkait pendaftaran Anda.`
    );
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
                <th className="p-4 w-40 text-center">Aksi</th>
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
                      {(() => {
                        const waUrl = getWhatsAppUrl(item);
                        return waUrl ? (
                          <a href={waUrl} target="_blank" rel="noopener noreferrer" className="p-2 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg transition" title={`Hubungi via WhatsApp (${cariNomorWhatsApp(item.jawaban, pertanyaanList)})`}>
                            <WhatsAppIcon className="w-4 h-4 fill-current" />
                          </a>
                        ) : (
                          <span className="p-2 text-gray-300 cursor-not-allowed" title="Nomor WA pendaftar tidak tersedia">
                            <WhatsAppIcon className="w-4 h-4 fill-current" />
                          </span>
                        );
                      })()}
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
