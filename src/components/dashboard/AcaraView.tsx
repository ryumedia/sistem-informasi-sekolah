"use client";

import { useState, useEffect, useRef } from "react";
import { db } from "@/lib/firebase";
import { collection, query, where, getDocs, Timestamp, orderBy, doc, getDoc, updateDoc, deleteField, serverTimestamp, setDoc } from "firebase/firestore";
import { ArrowLeft, Calendar, Clock, MapPin, Map, CheckCircle, Camera, Users, QrCode, X } from "lucide-react";
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { Scanner } from '@yudiel/react-qr-scanner';
import { normalizeRole } from '@/lib/roles';

// --- SOUND FEEDBACK (Web Audio API, tanpa file audio) ---
let audioCtx: AudioContext | null = null;

const getAudioContext = (): AudioContext | null => {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
};

// Panggil saat ada interaksi user (klik) agar browser mengizinkan audio
const unlockAudio = () => {
  getAudioContext();
};

const playTone = (ctx: AudioContext, freq: number, start: number, duration: number, type: OscillatorType, volume = 0.3) => {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(volume, ctx.currentTime + start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + start);
  osc.stop(ctx.currentTime + start + duration + 0.05);
};

/**
 * Memainkan suara feedback scan.
 * - success: "ting-tong" (dua nada naik)
 * - error: "tut-tut" (nada rendah dua kali)
 * Mengembalikan Promise yang selesai setelah suara selesai diputar,
 * supaya alert() tidak memotong suara.
 */
const playScanSound = (kind: 'success' | 'error'): Promise<void> => {
  const ctx = getAudioContext();
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(kind === 'success' ? 150 : [100, 80, 100]);
  }
  if (!ctx) return Promise.resolve();

  let totalMs: number;
  if (kind === 'success') {
    playTone(ctx, 880, 0, 0.25, 'sine', 0.35);      // ting
    playTone(ctx, 1318.5, 0.18, 0.4, 'sine', 0.35); // tong
    totalMs = 600;
  } else {
    playTone(ctx, 220, 0, 0.18, 'square', 0.2);    // tut
    playTone(ctx, 220, 0.25, 0.25, 'square', 0.2); // tut
    totalMs = 550;
  }
  return new Promise(resolve => setTimeout(resolve, totalMs));
};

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

  // Scanner QR presensi (acara yang sedang di-scan; null = scanner tertutup)
  const [scanningAcara, setScanningAcara] = useState<Acara | null>(null);
  const scanningRef = useRef(false);

  // Tombol "Lihat Peserta" & "Scan QR" hanya untuk role selain Siswa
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

  // === Scan QR Code (salinan perilaku Aksi Scan di halaman admin/informasi/acara) ===
  const handleOpenScanner = (acara: Acara) => {
    unlockAudio();
    scanningRef.current = false;
    setScanningAcara(acara);
  };

  const handleCloseScanner = () => {
    scanningRef.current = false;
    setScanningAcara(null);
  };

  const handleScanResult = async (decodedCodes: { rawValue?: string }[]) => {
    // Ambil hasil pertama dari array yang terdeteksi
    const firstResult = decodedCodes?.[0];
    if (!firstResult || !scanningAcara || scanningRef.current) return;
    const userId = firstResult.rawValue;
    if (!userId) return;
    scanningRef.current = true; // cegah hasil scan diproses berulang kali
    const acara = scanningAcara;
    console.log(`Scanned User ID: ${userId}`);
    handleCloseScanner(); // Langsung tutup scanner setelah dapat hasil

    try {
      // 1. Cek apakah user sudah terdaftar sebagai peserta di acara ini
      const pesertaRef = doc(db, 'acara', acara.id, 'peserta', userId);
      const pesertaSnap = await getDoc(pesertaRef);

      if (pesertaSnap.exists()) {
        const existing = pesertaSnap.data();
        // Sudah terdaftar tapi belum check-in (checkInTime null) -> isi waktunya
        if (existing.checkInTime) {
          await playScanSound('error');
          alert(`Peserta sudah melakukan check-in sebelumnya pada pukul ${format(existing.checkInTime.toDate(), 'HH:mm:ss')}.`);
          return;
        }

        await updateDoc(pesertaRef, { checkInTime: serverTimestamp() });
        await playScanSound('success');
        alert(`Check-in berhasil!\n\nNama: ${existing.nama}\nRole: ${existing.role}\nCabang: ${existing.cabang || 'Tidak ada'}`);
        return;
      }

      // 2. Jika belum, cari data user di koleksi 'guru' atau 'siswa'
      let userDoc;
      const guruRef = doc(db, 'guru', userId);
      const siswaRef = doc(db, 'siswa', userId);

      const guruSnap = await getDoc(guruRef);
      if (guruSnap.exists()) {
        userDoc = guruSnap.data();
      } else {
        const siswaSnap = await getDoc(siswaRef);
        if (siswaSnap.exists()) {
          userDoc = siswaSnap.data();
        }
      }

      if (!userDoc) {
        throw new Error(`User dengan ID ${userId} tidak ditemukan.`);
      }

      // 3. Simpan data user sebagai peserta
      const dataPeserta = {
        nama: userDoc.nama,
        email: userDoc.email,
        role: userDoc.role,
        cabang: userDoc.cabang || 'Tidak ada',
        kelas: userDoc.kelas || '-',
        checkInTime: serverTimestamp(),
      };

      await setDoc(pesertaRef, dataPeserta);

      await playScanSound('success');
      alert(`Check-in berhasil!\n\nNama: ${userDoc.nama}\nRole: ${userDoc.role}\nCabang: ${userDoc.cabang || 'Tidak ada'}`);

    } catch (err) {
      console.error("Error processing scan:", err);
      await playScanSound('error');
      alert("Gagal melakukan check-in. " + (err as Error).message);
    }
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
                            Peserta
                          </button>
                        )}
                        {canViewPeserta && (
                          <button onClick={() => handleOpenScanner(item)} className="inline-flex items-center gap-2 bg-white text-[#581c87] border border-[#581c87] px-3 py-1.5 rounded-lg hover:bg-purple-50 transition text-xs font-medium" title="Scan QR Code">
                            <QrCode className="w-3 h-3" />
                            Scan QR
                          </button>
                        )}
                        {item.linkDokumentasi && (
                          <a href={item.linkDokumentasi} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 bg-purple-600 text-white px-3 py-1.5 rounded-lg hover:bg-purple-700 transition text-xs font-medium">
                            <Camera className="w-3 h-3" />
                            Dokumentasi
                          </a>
                        )}
                        {item.linkGMap && (
                          <a href={item.linkGMap} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 bg-blue-600 text-white px-3 py-1.5 rounded-lg hover:bg-blue-700 transition text-xs font-medium">
                            <Map className="w-3 h-3" />
                            Peta
                          </a>
                        )}
                      </div>
                    )}
                 </div>
               ))}
             </div>
          )}
       </div>

       {scanningAcara && (
         <ScannerModal
           acaraNama={scanningAcara.nama || ''}
           onClose={handleCloseScanner}
           onScan={handleScanResult}
         />
       )}
    </div>
  );
}

// --- SCANNER MODAL COMPONENT ---
interface ScannerModalProps {
  acaraNama: string;
  onClose: () => void;
  onScan: (result: { rawValue?: string }[]) => void;
}

function ScannerModal({ acaraNama, onClose, onScan }: ScannerModalProps) {
  return (
    <div className="fixed inset-0 bg-black/80 z-50 flex justify-center items-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col overflow-hidden">
        <div className="flex justify-between items-center p-5 border-b">
          <div>
            <h2 className="text-xl font-bold text-gray-800">Scan QR Presensi</h2>
            <p className="text-sm text-gray-500">Acara: {acaraNama}</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-gray-100">
            <X className="w-5 h-5 text-gray-600" />
          </button>
        </div>
        {/* Menggunakan div dengan aspect-ratio untuk stabilitas render kamera */}
        <div className="w-full bg-gray-900 aspect-square overflow-hidden relative">
          <Scanner
            onScan={onScan}
            sound={false}
            onError={(error: unknown) => console.log((error as Error)?.message)}
            constraints={{
              facingMode: 'environment'
            }}
            styles={{
              video: {
                objectFit: 'cover',
                width: '100%',
                height: '100%',
              },
            }} />
        </div>
        <p className="text-center text-sm text-gray-500 p-4 bg-gray-50">Arahkan kamera ke QR Code milik peserta.</p>
      </div>
    </div>
  );
}
