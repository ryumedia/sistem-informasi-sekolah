"use client";

import { useState, useEffect, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { db } from '@/lib/firebase';
import { doc, getDoc, updateDoc, collection, query, orderBy, getDocs, Timestamp } from 'firebase/firestore';
import { Loader2, ArrowLeft, FileText, Download } from 'lucide-react';
import Link from 'next/link';
import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';

// --- INTERFACES ---
interface Pendaftar {
  id: string;
  nama: string;
  agendaId: string;
  agendaNama: string;
  status: 'Baru' | 'Ditinjau' | 'Diterima' | 'Ditolak';
  tanggalDaftar: Timestamp;
  jawaban: Record<string, unknown>;
}

interface Pertanyaan {
  id: string;
  pertanyaan: string;
  urutan: number;
}

export default function DetailPendaftarPage() {
  const params = useParams();
  const router = useRouter();
  const agendaId = params.id as string;
  const pendaftarId = params.pendaftarId as string;

  const [pendaftar, setPendaftar] = useState<Pendaftar | null>(null);
  const [pertanyaanList, setPertanyaanList] = useState<Pertanyaan[]>([]);
  const [loading, setLoading] = useState(true);
  const [isUpdating, setIsUpdating] = useState(false);

  const fetchData = useCallback(async () => {
    if (!agendaId || !pendaftarId) return;
    setLoading(true);
    try {
      const pendaftarDoc = await getDoc(doc(db, `agenda/${agendaId}/pendaftar`, pendaftarId));
      if (!pendaftarDoc.exists()) {
        alert("Data pendaftar tidak ditemukan.");
        router.push(`/admin/agenda/${agendaId}/pendaftar`);
        return;
      }
      setPendaftar({ id: pendaftarDoc.id, ...pendaftarDoc.data() } as Pendaftar);

      const q = query(collection(db, `agenda/${agendaId}/pertanyaan`), orderBy("urutan", "asc"));
      const snapshot = await getDocs(q);
      setPertanyaanList(snapshot.docs.map(p => ({ id: p.id, ...p.data() } as Pertanyaan)));
    } catch (error) {
      console.error("Error fetching data: ", error);
      alert("Gagal memuat detail pendaftar.");
    } finally {
      setLoading(false);
    }
  }, [agendaId, pendaftarId, router]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleStatusChange = async (newStatus: Pendaftar['status']) => {
    if (!pendaftar) return;
    setIsUpdating(true);
    try {
      await updateDoc(doc(db, `agenda/${agendaId}/pendaftar`, pendaftar.id), { status: newStatus });
      setPendaftar(prev => prev ? { ...prev, status: newStatus } : null);
      alert(`Status pendaftar berhasil diubah menjadi "${newStatus}"`);
    } catch (error) {
      console.error("Error updating status: ", error);
      alert("Gagal mengubah status.");
    } finally {
      setIsUpdating(false);
    }
  };

  const renderJawaban = (pertanyaanId: string) => {
    const jawaban = pendaftar?.jawaban?.[pertanyaanId];
    if (jawaban === undefined || jawaban === null || jawaban === '') {
      return <p className="text-gray-500 italic">Tidak dijawab</p>;
    }
    if (typeof jawaban === 'string' && (jawaban.startsWith('http://') || jawaban.startsWith('https://'))) {
      return (
        <a href={jawaban} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-blue-600 hover:underline">
          <Download className="w-4 h-4" />
          Lihat/Unduh File
        </a>
      );
    }
    return <p className="text-gray-800 whitespace-pre-wrap">{String(jawaban)}</p>;
  };

  if (loading) {
    return <div className="text-center py-20"><Loader2 className="w-8 h-8 animate-spin mx-auto text-[#581c87]" /></div>;
  }

  if (!pendaftar) {
    return <p className="text-center py-20 text-gray-500">Data pendaftar tidak dapat ditemukan.</p>;
  }

  return (
    <div className="space-y-6">
      <Link href={`/admin/agenda/${agendaId}/pendaftar`} className="flex items-center gap-2 text-sm text-gray-500 hover:text-gray-800 mb-2">
        <ArrowLeft className="w-4 h-4" />
        Kembali ke Daftar Pendaftar
      </Link>

      {/* Header */}
      <div className="p-6 bg-white rounded-xl shadow-sm border border-gray-100">
        <div className="flex flex-col md:flex-row justify-between items-start gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-800">{pendaftar.nama}</h1>
            <p className="text-gray-600">Mendaftar agenda: <span className="font-medium">{pendaftar.agendaNama}</span></p>
            <p className="text-sm text-gray-500 mt-1">
              Tanggal Daftar: {pendaftar.tanggalDaftar ? format(pendaftar.tanggalDaftar.toDate(), 'd MMMM yyyy, HH:mm', { locale: localeId }) : '-'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={pendaftar.status}
              onChange={(e) => handleStatusChange(e.target.value as Pendaftar['status'])}
              disabled={isUpdating}
              className="border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none bg-white disabled:opacity-70"
            >
              <option value="Baru">Baru</option>
              <option value="Ditinjau">Ditinjau</option>
              <option value="Diterima">Diterima</option>
              <option value="Ditolak">Ditolak</option>
            </select>
            {isUpdating && <Loader2 className="w-4 h-4 animate-spin" />}
          </div>
        </div>
      </div>

      {/* Detail Jawaban */}
      <div className="p-6 bg-white rounded-xl shadow-sm border border-gray-100">
        <h2 className="text-xl font-bold text-gray-800 mb-4 border-b pb-3 flex items-center gap-2"><FileText className="w-5 h-5" /> Detail Jawaban Formulir</h2>
        <div className="space-y-6 mt-4">
          {pertanyaanList.map((p, index) => (
            <div key={p.id}>
              <p className="text-sm font-semibold text-gray-600 mb-1">{index + 1}. {p.pertanyaan}</p>
              <div className="pl-4 border-l-2 border-gray-200">
                {renderJawaban(p.id)}
              </div>
            </div>
          ))}
          {pertanyaanList.length === 0 && (
            <p className="text-gray-500">Tidak ada pertanyaan yang ditemukan untuk agenda ini.</p>
          )}
        </div>
      </div>
    </div>
  );
}
