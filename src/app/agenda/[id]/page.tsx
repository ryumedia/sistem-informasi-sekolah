"use client";

import { useState, useEffect, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { db, storage } from "@/lib/firebase";
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import {
  collection,
  query,
  orderBy,
  getDocs,
  doc,
  getDoc,
  addDoc,
  Timestamp,
} from "firebase/firestore";
import { Loader2, ArrowLeft, Send, Paperclip, Calendar, MapPin } from 'lucide-react';
import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';

// --- INTERFACES ---
interface Agenda {
  id: string;
  nama: string;
  deskripsi?: string;
  coverUrl?: string;
  lokasi?: string;
  tanggalMulai: Timestamp;
  tanggalSelesai: Timestamp;
  status?: string;
}

interface Pertanyaan {
  id: string;
  pertanyaan: string;
  urutan: number;
  tipeJawaban: 'Jawaban Terbuka' | 'Pilihan Ganda' | 'Upload File';
  pilihan?: string[];
  wajib?: boolean;
}

export default function FormulirAgendaPublik() {
  const params = useParams();
  const router = useRouter();
  const agendaId = params.id as string;

  const [agenda, setAgenda] = useState<Agenda | null>(null);
  const [pertanyaanList, setPertanyaanList] = useState<Pertanyaan[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formAnswers, setFormAnswers] = useState<Record<string, string | File>>({});
  const [submitted, setSubmitted] = useState(false);
  const [notFound, setNotFound] = useState(false);

  // --- DATA FETCHING ---
  const fetchData = useCallback(async () => {
    if (!agendaId) return;
    setLoading(true);
    try {
      const agendaDoc = await getDoc(doc(db, "agenda", agendaId));
      if (!agendaDoc.exists()) {
        setNotFound(true);
        return;
      }
      const data = { id: agendaDoc.id, ...agendaDoc.data() } as Agenda;
      setAgenda(data);

      const q = query(collection(db, `agenda/${agendaId}/pertanyaan`), orderBy("urutan", "asc"));
      const snapshot = await getDocs(q);
      setPertanyaanList(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Pertanyaan)));
    } catch (error) {
      console.error("Error fetching data: ", error);
      alert("Gagal memuat data agenda.");
    } finally {
      setLoading(false);
    }
  }, [agendaId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleAnswerChange = (pertanyaanId: string, value: string | File | null) => {
    setFormAnswers(prev => {
      const next = { ...prev };
      if (value === null) {
        delete next[pertanyaanId];
      } else {
        next[pertanyaanId] = value;
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agenda) return;
    setIsSubmitting(true);

    try {
      const jawabanFinal: Record<string, string | undefined> = {};
      let namaPendaftar = "Pendaftar";

      for (const p of pertanyaanList) {
        const answer = formAnswers[p.id];
        if (p.tipeJawaban === 'Upload File' && answer instanceof File) {
          const storageRef = ref(storage, `agenda_jawaban/${agenda.id}/${Date.now()}_${answer.name}`);
          await uploadBytes(storageRef, answer);
          jawabanFinal[p.id] = await getDownloadURL(storageRef);
        } else if (typeof answer === 'string') {
          jawabanFinal[p.id] = answer;
        } else {
          jawabanFinal[p.id] = undefined;
        }

        // Ambil nama pendaftar dari pertanyaan yang mengandung kata "nama"
        if (p.pertanyaan.toLowerCase().includes('nama') && typeof answer === 'string' && answer.trim() !== '') {
          namaPendaftar = answer;
        }
      }

      await addDoc(collection(db, `agenda/${agenda.id}/pendaftar`), {
        agendaId: agenda.id,
        agendaNama: agenda.nama,
        nama: namaPendaftar,
        jawaban: jawabanFinal,
        status: "Baru",
        tanggalDaftar: Timestamp.now(),
      });

      setSubmitted(true);
    } catch (error) {
      console.error("Error submitting registration: ", error);
      alert("Terjadi kesalahan saat mengirim pendaftaran. Silakan coba lagi.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderPertanyaanInput = (p: Pertanyaan) => {
    const required = p.wajib !== false;
    switch (p.tipeJawaban) {
      case 'Jawaban Terbuka':
        return (
          <textarea
            rows={4}
            onChange={(e) => handleAnswerChange(p.id, e.target.value)}
            className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none"
            required={required}
          />
        );
      case 'Pilihan Ganda':
        return (
          <div className="space-y-2 mt-2">
            {p.pilihan?.map((opsi, i) => (
              <label key={i} className="flex items-center gap-3 p-2 rounded-lg hover:bg-gray-50 cursor-pointer">
                <input
                  type="radio"
                  name={p.id}
                  value={opsi}
                  onChange={(e) => handleAnswerChange(p.id, e.target.value)}
                  className="h-4 w-4 text-[#581c87] focus:ring-[#45156b]"
                  required={required}
                />
                <span className="text-sm text-gray-700">{opsi}</span>
              </label>
            ))}
          </div>
        );
      case 'Upload File': {
        const file = formAnswers[p.id] instanceof File ? (formAnswers[p.id] as File) : undefined;
        return (
          <div>
            <label className="w-full flex items-center px-4 py-2 bg-white text-blue-500 rounded-lg shadow-sm tracking-wide border border-blue-200 cursor-pointer hover:bg-blue-500 hover:text-white">
              <Paperclip className="w-5 h-5" />
              <span className="ml-2 text-sm leading-normal">{file ? file.name : 'Pilih sebuah file...'}</span>
              <input
                type="file"
                className="hidden"
                onChange={(e) => handleAnswerChange(p.id, e.target.files ? e.target.files[0] : null)}
                required={required}
              />
            </label>
            {file && (
              <p className="text-xs text-gray-500 mt-1">
                Tipe: {file.type}, Ukuran: {(file.size / 1024 / 1024).toFixed(2)} MB
              </p>
            )}
          </div>
        );
      }
      default:
        return null;
    }
  };

  // --- RENDER ---
  if (loading) {
    return (
      <main className="bg-gray-50 min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-[#581c87]" />
      </main>
    );
  }

  if (notFound || !agenda) {
    return (
      <main className="bg-gray-50 min-h-screen">
        <div className="container mx-auto px-4 py-20 text-center">
          <h1 className="text-2xl font-bold text-gray-800">Agenda tidak ditemukan</h1>
          <Link href="/agenda" className="mt-4 inline-block text-[#581c87] hover:underline">Kembali ke Daftar Agenda</Link>
        </div>
      </main>
    );
  }

  if (submitted) {
    return (
      <main className="bg-gray-50 min-h-screen">
        <div className="container mx-auto px-4 py-20 text-center">
          <div className="max-w-md mx-auto bg-white p-8 rounded-xl shadow-md border border-gray-100">
            <h1 className="text-2xl font-bold text-gray-800">Pendaftaran Berhasil!</h1>
            <p className="mt-2 text-gray-600">Terima kasih telah mendaftar agenda <span className="font-medium">{agenda.nama}</span>.</p>
            <div className="mt-6 flex justify-center gap-3">
              <Link href="/agenda" className="px-4 py-2 rounded-lg bg-[#581c87] text-white hover:bg-[#45156b] transition">Daftar Agenda Lain</Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const now = Date.now();
  const isOpen = !agenda.tanggalSelesai || agenda.tanggalSelesai.toMillis() >= now;
  const isActive = (agenda.status || 'Aktif') === 'Aktif';

  return (
    <main className="bg-gray-50 min-h-screen">
      <div className="container mx-auto px-4 py-12">
        <button onClick={() => router.push('/agenda')} className="flex items-center gap-2 text-sm text-gray-500 hover:text-[#581c87] mb-4 font-medium">
          <ArrowLeft className="w-4 h-4" />
          Kembali ke Daftar Agenda
        </button>

        <div className="text-center mb-8">
          {agenda.coverUrl && (
            <div className="relative max-w-2xl mx-auto h-56 rounded-xl overflow-hidden mb-6 bg-gray-100">
              <Image src={agenda.coverUrl} alt={agenda.nama} fill sizes="(max-width: 768px) 100vw, 768px" className="object-cover" />
            </div>
          )}
          <h1 className="text-3xl font-bold text-gray-800">Formulir Pendaftaran</h1>
          <p className="mt-1 text-lg text-gray-600">{agenda.nama}</p>
          {agenda.deskripsi && <p className="mt-2 text-sm text-gray-500 max-w-2xl mx-auto">{agenda.deskripsi}</p>}
          <div className="mt-3 flex flex-wrap justify-center gap-4 text-sm text-gray-500">
            {agenda.tanggalMulai && agenda.tanggalSelesai && (
              <span className="flex items-center gap-1.5">
                <Calendar className="w-4 h-4" />
                {format(agenda.tanggalMulai.toDate(), 'd MMMM yyyy', { locale: localeId })} - {format(agenda.tanggalSelesai.toDate(), 'd MMMM yyyy', { locale: localeId })}
              </span>
            )}
            {agenda.lokasi && (
              <span className="flex items-center gap-1.5">
                <MapPin className="w-4 h-4" />
                {agenda.lokasi}
              </span>
            )}
          </div>
        </div>

        {(!isActive || !isOpen) ? (
          <div className="max-w-3xl mx-auto bg-white p-8 rounded-xl shadow-md border border-gray-100 text-center">
            <p className="text-gray-600">Pendaftaran untuk agenda ini sudah ditutup.</p>
          </div>
        ) : pertanyaanList.length === 0 ? (
          <div className="max-w-3xl mx-auto bg-white p-8 rounded-xl shadow-md border border-gray-100 text-center">
            <p className="text-gray-600">Formulir pendaftaran belum tersedia untuk agenda ini.</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="max-w-3xl mx-auto bg-white p-8 rounded-xl shadow-md border border-gray-100 space-y-6">
            {pertanyaanList.map((p, index) => (
              <div key={p.id}>
                <label className="block text-sm font-semibold text-gray-800 mb-2">
                  {index + 1}. {p.pertanyaan}
                  {p.wajib === false && <span className="ml-1 text-xs font-normal text-gray-400">(opsional)</span>}
                </label>
                {renderPertanyaanInput(p)}
              </div>
            ))}
            <div className="pt-4 flex justify-end">
              <button type="submit" disabled={isSubmitting} className="bg-[#581c87] text-white px-6 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition disabled:opacity-50">
                {isSubmitting ? <><Loader2 className="w-4 h-4 animate-spin" /> Mengirim...</> : <><Send className="w-4 h-4" /> Kirim Pendaftaran</>}
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
