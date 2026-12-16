"use client";

import { useState, useEffect } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { db } from "@/lib/firebase";
import { collection, query, where, orderBy, getDocs, Timestamp } from "firebase/firestore";
import { Loader2, MapPin, Calendar } from 'lucide-react';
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
  status: string;
}

export default function HalamanAgendaPublik() {
  const [agendaList, setAgendaList] = useState<Agenda[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchAgenda = async () => {
      setLoading(true);
      try {
        const q = query(
          collection(db, "agenda"),
          where("status", "==", "Aktif"),
          orderBy("tanggalSelesai", "desc")
        );
        const snapshot = await getDocs(q);
        const now = Timestamp.now().toMillis();
        const list = snapshot.docs
          .map(doc => ({ id: doc.id, ...doc.data() } as Agenda))
          // Hanya tampilkan agenda yang masa pendaftarannya belum berakhir
          .filter(a => a.tanggalSelesai && a.tanggalSelesai.toMillis() >= now);
        setAgendaList(list);
      } catch (error) {
        console.error("Error fetching agenda: ", error);
        alert("Gagal memuat daftar agenda.");
      } finally {
        setLoading(false);
      }
    };
    fetchAgenda();
  }, []);

  return (
    <main className="bg-gray-50 min-h-screen">
      <div className="container mx-auto px-4 py-12">
        <div className="text-center">
          <Image src="/logo.png" alt="Logo Main Riang" width={80} height={80} className="mx-auto mb-4" />
          <h1 className="text-4xl font-bold text-gray-800">Agenda Main Riang</h1>
          <p className="mt-2 text-lg text-gray-600">Daftar agenda yang dibuka untuk pendaftaran umum.</p>
        </div>

        {loading ? (
          <div className="text-center py-16"><Loader2 className="w-8 h-8 animate-spin mx-auto text-[#581c87]" /></div>
        ) : agendaList.length === 0 ? (
          <p className="text-center py-16 text-gray-500">Saat ini belum ada agenda yang dibuka untuk pendaftaran.</p>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8 mt-12">
            {agendaList.map((agenda) => (
              <Link
                key={agenda.id}
                href={`/agenda/${agenda.id}`}
                className="bg-white rounded-xl shadow-lg overflow-hidden border border-gray-100 transform hover:-translate-y-1 transition-transform duration-300 block"
              >
                <div className="relative h-48 w-full bg-gray-100">
                  {agenda.coverUrl ? (
                    <Image src={agenda.coverUrl} alt={agenda.nama} fill sizes="(max-width: 768px) 100vw, 33vw" className="object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-gray-400 text-sm">Tanpa Cover</div>
                  )}
                </div>
                <div className="p-4 space-y-2">
                  <h2 className="text-lg font-bold text-gray-900">{agenda.nama}</h2>
                  {agenda.deskripsi && (
                    <p className="text-sm text-gray-500 line-clamp-2">{agenda.deskripsi}</p>
                  )}
                  <div className="text-sm text-gray-500 space-y-1 pt-1">
                    <p className="flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-gray-400" />
                      {agenda.tanggalMulai && agenda.tanggalSelesai
                        ? `${format(agenda.tanggalMulai.toDate(), 'd MMM yyyy', { locale: localeId })} - ${format(agenda.tanggalSelesai.toDate(), 'd MMM yyyy', { locale: localeId })}`
                        : '-'}
                    </p>
                    {agenda.lokasi && (
                      <p className="flex items-center gap-1.5">
                        <MapPin className="w-4 h-4 text-gray-400" />
                        {agenda.lokasi}
                      </p>
                    )}
                  </div>
                  <div className="pt-2">
                    <span className="text-sm font-semibold text-[#581c87]">Daftar Sekarang &rarr;</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
