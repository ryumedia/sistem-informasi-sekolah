"use client";

import { useState, useEffect } from "react";
import { db } from "@/lib/firebase";
import { collection, query, where, getDocs, Timestamp, orderBy, doc, getDoc, updateDoc, deleteField } from "firebase/firestore";
import { ArrowLeft, Calendar, Clock, MapPin, Map, CheckCircle, Camera, Users } from "lucide-react";
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { normalizeRole } from '@/lib/roles';

interface Acara {
  id: string;
  nama: string;
  tanggal: Timestamp;
  waktu: string;
  tempat: string;
  linkGMap?: string;
  jenis?: 'Umum' | 'Khusus';
  linkDokumentasi?: string;
}

interface AcaraUserData {
  id?: string;
  role?: string;
  cabang?: string;
}

interface Peserta {
  id: string;
  nama: string;
  kelas?: string;
  cabang?: string;
  role?: string;
  checkInTime?: Timestamp | null;
}

export default function AcaraView({ userData, onBack }: { userData: AcaraUserData | null, onBack: () => void }) {
  const [acaraList, setAcaraList] = useState<Acara[]>([]);
  const [loading, setLoading] = useState(true);
  const [attendedEvents, setAttendedEvents] = useState<Set<string>>(new Set());

  // Daftar peserta yang sedang dilihat (null = tampilkan daftar acara)
  const [pesertaAcara, setPesertaAcara] = useState<Acara | null>(null);
  const [pesertaList, setPesertaList] = useState<Peserta[]>([]);
  const [pesertaLoading, setPesertaLoading] = useState(false);
  const [filterKelas, setFilterKelas] = useState('');
  const [pesertaError, setPesertaError] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  // Tombol "Lihat Peserta" hanya untuk role selain Siswa
  const canViewPeserta = normalizeRole(userData?.role) !== 'Siswa';

  useEffect(() => {
    const fetchAcara = async () => {
      if (!userData?.cabang) {
        setLoading(false);
        return;
      }

      try {
        // 1. Ambil semua acara yang relevan, diurutkan dari terbaru
        const q = query(
          collection(db, "acara"), 
          where("cabang", "array-contains", userData.cabang),
          orderBy("tanggal", "desc")
        );

        const snap = await getDocs(q);
        let items = snap.docs.map(d => ({ id: d.id, ...d.data() } as Acara));

        // Filter acara 'Khusus' jika role adalah 'Siswa'
        if (userData?.role === 'Siswa') {
          items = items.filter(acara => acara.jenis !== 'Khusus');
        }

        setAcaraList(items);

        // 2. Cek status kehadiran untuk setiap acara secara paralel
        const userId = userData.id;
        if (items.length > 0 && userId) {
          const attendancePromises = items.map(acara => 
            getDoc(doc(db, 'acara', acara.id, 'peserta', userId))
          );
          
          const attendanceSnapshots = await Promise.all(attendancePromises);
          
          const attendedIds = new Set<string>();
          attendanceSnapshots.forEach((snap, index) => {
            // Dokumen peserta bisa ada tapi belum check-in (checkInTime null)
            if (snap.exists() && snap.data()?.checkInTime) {
              attendedIds.add(items[index].id);
            }
          });
          setAttendedEvents(attendedIds);
        }

      } catch (err) {
        console.error("Error fetching acara:", err);
        // Optionally show an error message to the user
      } finally {
        setLoading(false);
      }
    };
    fetchAcara();
  }, [userData]);

  const formatDate = (timestamp: Timestamp) => {
    if (!timestamp) return "-";
    return format(timestamp.toDate(), 'EEEE, d MMMM yyyy', { locale: id });
  };

  // === Daftar Peserta (dibuka di dalam view ini) ===
  const openPeserta = async (acara: Acara) => {
    setPesertaAcara(acara);
    setPesertaList([]);
    setFilterKelas('');
    setPesertaError('');
    setPesertaLoading(true);

    try {
      const snap = await getDocs(collection(db, 'acara', acara.id, 'peserta'));
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as Peserta))
        .sort((a, b) => (a.nama || '').localeCompare(b.nama || ''));
      setPesertaList(list);
    } catch (err) {
      console.error("Error fetching peserta:", err);
      setPesertaError('Gagal memuat daftar peserta.');
    } finally {
      setPesertaLoading(false);
    }
  };

  const closePeserta = () => {
    setPesertaAcara(null);
    setPesertaList([]);
    setFilterKelas('');
    setPesertaError('');
  };

  // Centang = isi checkInTime, hapus centang = kosongkan checkInTime
  const toggleCheckIn = async (peserta: Peserta, checked: boolean) => {
    if (!pesertaAcara || savingId) return;

    const pesertaRef = doc(db, 'acara', pesertaAcara.id, 'peserta', peserta.id);
    setSavingId(peserta.id);

    try {
      if (checked) {
        await updateDoc(pesertaRef, { checkInTime: Timestamp.now() });
        setPesertaList(prev => prev.map(p =>
          p.id === peserta.id ? { ...p, checkInTime: Timestamp.now() } : p
        ));
      } else {
        await updateDoc(pesertaRef, { checkInTime: deleteField() });
        setPesertaList(prev => prev.map(p =>
          p.id === peserta.id ? { ...p, checkInTime: null } : p
        ));
      }
    } catch (err) {
      console.error("Error updating check-in:", err);
      alert('Gagal memperbarui status check-in. ' + (err as Error).message);
    } finally {
      setSavingId(null);
    }
  };

  // Filter kelas diambil dari peserta yang punya kelas terisi (guru/caregiver biasanya '-')
  const kelasPesertaList = Array.from(
    new Set(
      pesertaList
        .map(p => (p.kelas || '').trim())
        .filter(kelas => kelas && kelas !== '-')
    )
  ).sort((a, b) => a.localeCompare(b));

  const namaList = filterKelas
    ? pesertaList.filter(p => (p.kelas || '').trim() === filterKelas)
    : pesertaList;

  if (pesertaAcara) {
    return (
      <div className="flex-1 bg-gray-50 min-h-screen flex flex-col">
        <header className="bg-white p-4 shadow-sm sticky top-0 z-10 flex items-center gap-3">
          <button onClick={closePeserta} className="p-2 hover:bg-gray-100 rounded-full">
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-gray-800 truncate">Daftar Peserta</h1>
            <p className="text-xs text-gray-500 truncate">{pesertaAcara.nama}</p>
          </div>
        </header>

        <div className="p-4 space-y-4">
          <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100">
            <label className="block text-xs font-medium text-gray-500 mb-2">Filter berdasarkan kelas</label>
            <select
              value={filterKelas}
              onChange={(e) => setFilterKelas(e.target.value)}
              className="w-full border border-gray-200 rounded-lg p-2 text-sm bg-white text-gray-900 outline-none focus:ring-2 focus:ring-[#581c87]"
            >
              <option value="">Semua Peserta</option>
              {kelasPesertaList.map(kelas => (
                <option key={kelas} value={kelas}>{kelas}</option>
              ))}
            </select>
            <p className="text-xs text-gray-500 mt-2">
              Menampilkan <span className="font-semibold text-gray-700">{namaList.length}</span> dari {pesertaList.length} peserta
            </p>
          </div>

          {pesertaLoading ? (
            <div className="text-center py-10 text-gray-500">Memuat peserta...</div>
          ) : pesertaError ? (
            <div className="text-center py-10 text-red-600 bg-white rounded-xl p-6">{pesertaError}</div>
          ) : namaList.length === 0 ? (
            <div className="text-center py-10 text-gray-500 bg-white rounded-xl p-6">
              {pesertaList.length > 0 ? 'Tidak ada peserta di kelas ini.' : 'Belum ada peserta pada acara ini.'}
            </div>
          ) : (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 divide-y divide-gray-100">
              {namaList.map((p, index) => {
                const isChecked = !!(p.checkInTime);
                return (
                  <label
                    key={p.id}
                    className={`flex items-center gap-3 p-3 cursor-pointer ${savingId === p.id ? 'opacity-60' : 'hover:bg-gray-50'}`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={savingId === p.id}
                      onChange={(e) => toggleCheckIn(p, e.target.checked)}
                      className="w-4 h-4 accent-[#581c87] cursor-pointer shrink-0"
                    />
                    <span className="w-6 text-center text-xs text-gray-400">{index + 1}</span>
                    <span className={`flex-1 font-medium text-sm ${isChecked ? 'text-green-700' : 'text-gray-800'}`}>{p.nama}</span>
                    {p.kelas && p.kelas !== '-' && (
                      <span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">{p.kelas}</span>
                    )}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 bg-gray-50 min-h-screen flex flex-col">
       <header className="bg-white p-4 shadow-sm sticky top-0 z-10 flex items-center gap-3">
          <button onClick={onBack} className="p-2 hover:bg-gray-100 rounded-full">
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <h1 className="text-lg font-bold text-gray-800">Acara Mainriang</h1>
       </header>

       <div className="p-4 space-y-4">
          {loading ? (
             <div className="text-center py-10 text-gray-500">Memuat acara...</div>
          ) : acaraList.length === 0 ? (
             <div className="text-center py-10 text-gray-500 bg-white rounded-xl p-6">Tidak ada acara Mainriang untuk cabang Anda.</div>
          ) : (
             <div className="space-y-3">
               {acaraList.map((item) => (
                 <div key={item.id} className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 relative">
                    <div className="flex justify-between items-start mb-2">
                      <h3 className="font-bold text-gray-800 pr-16">{item.nama}</h3>
                      {attendedEvents.has(item.id) && (
                        <div className="absolute top-4 right-4 flex items-center gap-1 bg-green-100 text-green-800 text-xs font-semibold px-2 py-1 rounded-full">
                          <CheckCircle className="w-3 h-3" />
                          Hadir
                        </div>
                      )}
                    </div>
                    <div className="space-y-2 text-sm text-gray-600">
                      <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-purple-500" />
                        <span>{formatDate(item.tanggal)}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Clock className="w-4 h-4 text-blue-500" />
                        <span>{item.waktu}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <MapPin className="w-4 h-4 text-orange-500" />
                        <span>{item.tempat}</span>
                      </div>
                    </div>
                    {(item.linkGMap || item.linkDokumentasi || canViewPeserta) && (
                      <div className="border-t mt-3 pt-3 flex flex-wrap items-center justify-end gap-2">
                        {canViewPeserta && (
                          <button onClick={() => openPeserta(item)} className="inline-flex items-center gap-2 bg-[#581c87] text-white px-3 py-1.5 rounded-lg hover:bg-[#45156b] transition text-xs font-medium">
                            <Users className="w-3 h-3" />
                            Lihat Peserta
                          </button>
                        )}
                        {item.linkDokumentasi && (
                          <a href={item.linkDokumentasi} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 bg-purple-600 text-white px-3 py-1.5 rounded-lg hover:bg-purple-700 transition text-xs font-medium">
                            <Camera className="w-3 h-3" />
                            Lihat Dokumentasi
                          </a>
                        )}
                        {item.linkGMap && (
                          <a href={item.linkGMap} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 bg-blue-600 text-white px-3 py-1.5 rounded-lg hover:bg-blue-700 transition text-xs font-medium">
                            <Map className="w-3 h-3" />
                            Lihat Peta
                          </a>
                        )}
                      </div>
                    )}
                 </div>
               ))}
             </div>
          )}
       </div>
    </div>
  );
}
