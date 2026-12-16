"use client";

import { useState, useEffect, useMemo } from 'react';
import { db } from '@/lib/firebase';
import {
  collection,
  collectionGroup,
  query,
  orderBy,
  getDocs,
  deleteDoc,
  doc,
  limit,
} from 'firebase/firestore';
import { Loader2, Eye, Trash2, Filter, Download, Search, X, ExternalLink } from 'lucide-react';
import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import { MASTER_MAX } from '@/lib/firestoreQuery';
import type { Agenda, PendaftarAgenda, StatusPendaftar } from '@/lib/agendaTypes';

const STATUS_OPTIONS: StatusPendaftar[] = ['Baru', 'Ditinjau', 'Diterima', 'Ditolak'];

/**
 * Rekap semua pendaftar lintas agenda (analog dengan /admin/rekrutmen/pelamar).
 * Data dibaca melalui collectionGroup `pendaftar` -> butuh index COLLECTION_GROUP
 * pada field agendaId (ASC) + tanggalDaftar (DESC) di firestore.indexes.json.
 */
export default function SemuaPendaftarAgendaPage() {
  const [pendaftarList, setPendaftarList] = useState<PendaftarAgenda[]>([]);
  const [agendaList, setAgendaList] = useState<Agenda[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingAgenda, setLoadingAgenda] = useState(true);

  const [filterAgenda, setFilterAgenda] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    const fetchPendaftar = async () => {
      setLoading(true);
      try {
        const q = query(
          collectionGroup(db, 'pendaftar'),
          orderBy('tanggalDaftar', 'desc'),
          limit(MASTER_MAX)
        );
        const snap = await getDocs(q);
        setPendaftarList(snap.docs.map(d => ({ id: d.id, ...d.data() } as PendaftarAgenda)));
      } catch (error) {
        console.error('Error fetching pendaftar: ', error);
        alert('Gagal memuat data pendaftar agenda.');
      } finally {
        setLoading(false);
      }
    };
    fetchPendaftar();
  }, []);

  useEffect(() => {
    const fetchAgenda = async () => {
      setLoadingAgenda(true);
      try {
        const q = query(collection(db, 'agenda'), orderBy('nama', 'asc'), limit(MASTER_MAX));
        const snap = await getDocs(q);
        setAgendaList(snap.docs.map(d => ({ id: d.id, ...d.data() } as Agenda)));
      } catch (error) {
        console.error('Error fetching agenda: ', error);
      } finally {
        setLoadingAgenda(false);
      }
    };
    fetchAgenda();
  }, []);

  const filtered = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase();
    return pendaftarList.filter(p =>
      (filterAgenda ? p.agendaId === filterAgenda : true) &&
      (filterStatus ? (p.status || 'Baru') === filterStatus : true) &&
      (keyword ? (p.nama || '').toLowerCase().includes(keyword) : true)
    );
  }, [pendaftarList, filterAgenda, filterStatus, searchTerm]);

  const handleDelete = async (pendaftar: PendaftarAgenda) => {
    if (!confirm(`Yakin ingin menghapus data pendaftar "${pendaftar.nama}"? Tindakan ini tidak dapat diurungkan.`)) return;
    try {
      await deleteDoc(doc(db, `agenda/${pendaftar.agendaId}/pendaftar`, pendaftar.id));
      setPendaftarList(prev => prev.filter(p => p.id !== pendaftar.id));
      alert('Data pendaftar berhasil dihapus.');
    } catch (error) {
      console.error('Error deleting pendaftar: ', error);
      alert('Gagal menghapus data pendaftar.');
    }
  };

  const handleExport = () => {
    if (filtered.length === 0) {
      alert('Tidak ada data untuk diekspor.');
      return;
    }
    const rows = filtered.map(p => ({
      'Nama Pendaftar': p.nama,
      'Agenda': p.agendaNama || '-',
      'Status': p.status || 'Baru',
      'Tanggal Daftar': p.tanggalDaftar ? format(p.tanggalDaftar.toDate(), 'dd/MM/yyyy HH:mm') : '-',
    }));
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Pendaftar Agenda');
    XLSX.writeFile(workbook, `Pendaftar_Agenda_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const getStatusBadgeColor = (status?: string) => {
    switch (status || 'Baru') {
      case 'Baru': return 'bg-blue-100 text-blue-800';
      case 'Ditinjau': return 'bg-yellow-100 text-yellow-800';
      case 'Diterima': return 'bg-green-100 text-green-800';
      case 'Ditolak': return 'bg-red-100 text-red-800';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Peserta Agenda</h1>
          <p className="text-sm text-gray-500">Semua orang yang mengisi formulir agenda publik.</p>
        </div>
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
          <Filter className="w-4 h-4 text-gray-500" />
          <select
            value={filterAgenda}
            onChange={(e) => setFilterAgenda(e.target.value)}
            className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900"
            disabled={loadingAgenda}
          >
            <option value="">Semua Agenda</option>
            {agendaList.map(a => <option key={a.id} value={a.id}>{a.nama}</option>)}
          </select>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900"
          >
            <option value="">Semua Status</option>
            {STATUS_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <button onClick={handleExport} className="bg-green-600 text-white px-3 py-2 rounded-lg flex items-center gap-2 hover:bg-green-700 transition text-sm">
            <Download className="w-4 h-4" />
            <span>Excel</span>
          </button>
        </div>
      </div>

      <div className="bg-purple-50 border border-purple-200 text-purple-800 rounded-lg p-3 text-sm">
        Menampilkan <span className="font-bold">{filtered.length}</span> dari total <span className="font-bold">{pendaftarList.length}</span> pendaftar.
        {(filterAgenda || filterStatus || searchTerm) && (
          <button onClick={() => { setFilterAgenda(''); setFilterStatus(''); setSearchTerm(''); }} className="ml-3 text-purple-600 hover:text-purple-800 font-medium">Reset Filter</button>
        )}
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4 w-16 text-center">No.</th>
                <th className="p-4">Nama Pendaftar</th>
                <th className="p-4">Agenda</th>
                <th className="p-4">Tanggal Daftar</th>
                <th className="p-4 text-center">Status</th>
                <th className="p-4 w-40 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan={6} className="p-8 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-[#581c87]" /></td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-gray-500">Tidak ada data pendaftar yang cocok.</td></tr>
              ) : (
                filtered.map((item, index) => (
                  <tr key={`${item.agendaId}-${item.id}`} className="hover:bg-gray-50">
                    <td className="p-4 text-center">{index + 1}</td>
                    <td className="p-4 font-medium text-gray-900">{item.nama}</td>
                    <td className="p-4">
                      <Link
                        href={`/admin/agenda/${item.agendaId}/pendaftar`}
                        className="text-[#581c87] hover:underline inline-flex items-center gap-1"
                        title="Lihat semua pendaftar agenda ini"
                      >
                        {item.agendaNama || '-'}
                      </Link>
                    </td>
                    <td className="p-4">
                      {item.tanggalDaftar ? format(item.tanggalDaftar.toDate(), 'd MMM yyyy, HH:mm', { locale: localeId }) : '-'}
                    </td>
                    <td className="p-4 text-center">
                      <span className={`px-2 py-1 text-xs font-medium rounded-full ${getStatusBadgeColor(item.status)}`}>{item.status || 'Baru'}</span>
                    </td>
                    <td className="p-4 flex justify-center items-center gap-1.5">
                      <Link
                        href={`/admin/agenda/${item.agendaId}/pendaftar/${item.id}`}
                        className="p-2 text-gray-600 hover:bg-gray-100 rounded-lg transition"
                        title="Lihat Detail"
                      >
                        <Eye className="w-4 h-4" />
                      </Link>
                      <Link
                        href={`/agenda/${item.agendaId}`}
                        target="_blank"
                        className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition"
                        title="Buka Formulir Publik"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </Link>
                      <button onClick={() => handleDelete(item)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition" title="Hapus">
                        <Trash2 className="w-4 h-4" />
                      </button>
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
