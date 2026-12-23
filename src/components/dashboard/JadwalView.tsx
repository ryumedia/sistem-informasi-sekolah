// d:\Private\Ryumedia\sistem-informasi-sekolah\src\components\dashboard\JadwalView.tsx
"use client";

import { useState, useEffect, useRef } from "react";
import { db } from "@/lib/firebase";
import { collection, query, getDocs, doc, getDoc, updateDoc, serverTimestamp, setDoc, Timestamp, limit } from "firebase/firestore";
import { ArrowLeft, Calendar, Clock, MapPin, CheckCircle, QrCode, X } from "lucide-react";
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

interface Jadwal {
  id: string;
  namaJadwal?: string;
  nama?: string;
  cabang?: string;
}

interface JadwalUserData {
  id?: string;
  role?: string;
  cabang?: string;
}

interface Peserta {
  id: string;
  nama?: string;
  role?: string;
  cabang?: string;
  kelas?: string;
  tanggalJadwal?: string;
  waktuMulai?: string;
  waktuSelesai?: string;
  checkInTime?: Timestamp | null;
}

export default function JadwalView({ userData, onBack }: { user?: unknown, userData: JadwalUserData | null, onBack: () => void }) {
  const [jadwalList, setJadwalList] = useState<Jadwal[]>([]);
  const [loading, setLoading] = useState(true);
  const [attendedEvents, setAttendedEvents] = useState<Set<string>>(new Set());
  // Data peserta milik user untuk masing-masing jadwal (tanggal & waktu jadwal)
  const [pesertaMap, setPesertaMap] = useState<Record<string, Peserta>>({});

  // Scanner QR presensi (jadwal yang sedang di-scan; null = scanner tertutup)
  const [scanningJadwal, setScanningJadwal] = useState<Jadwal | null>(null);
  const scanningRef = useRef(false);

  // Tombol "Scan" hanya untuk role selain Siswa
  const canScan = normalizeRole(userData?.role) !== 'Siswa';
  const isSiswa = normalizeRole(userData?.role) === 'Siswa';

  useEffect(() => {
    const fetchJadwal = async () => {
      const cabang = userData?.cabang;
      const userId = userData?.id;

      if (!cabang || !userId) {
        setLoading(false);
        return;
      }

      try {
        // 1. Ambil semua jadwal.
        // Catatan: dokumen jadwal yang dibuat dari halaman admin hanya menyimpan
        // `namaJadwal` & `createdAt` (tanpa field `cabang`), sehingga tidak bisa
        // difilter cabang di query. Penyaringan cabang dilakukan lewat data peserta
        // (field `cabang` disimpan di tiap dokumen peserta jadwal).
        const q = query(collection(db, "jadwal"), limit(500));
        const snap = await getDocs(q);
        const items = snap.docs.map(d => ({ id: d.id, ...d.data() } as Jadwal));

        if (items.length === 0) {
          setJadwalList([]);
          return;
        }

        // 2. Cek keanggotaan user sebagai peserta di setiap jadwal secara paralel
        const pesertaSnapshots = await Promise.all(
          items.map(jadwal => getDoc(doc(db, 'jadwal', jadwal.id, 'peserta', userId)))
        );

        const visible: Jadwal[] = [];
        const attendedIds = new Set<string>();
        const map: Record<string, Peserta> = {};

        pesertaSnapshots.forEach((pSnap, index) => {
          const jadwal = items[index];
          const data = pSnap.exists() ? ({ id: pSnap.id, ...pSnap.data() } as Peserta) : undefined;

          // Siswa hanya melihat jadwal tempat ia terdaftar sebagai peserta;
          // akun selain siswa melihat semua jadwal di cabangnya.
          // Cabang jadwal diambil dari data peserta (cabang peserta) atau field
          // `cabang` lama jika dokumen jadwal memang memilikinya.
          if (isSiswa) {
            if (data) {
              visible.push(jadwal);
              map[jadwal.id] = data;
              if (data.checkInTime) attendedIds.add(jadwal.id);
            }
          } else {
            const jadwalCabang = jadwal.cabang;
            const sesuaiCabang = jadwalCabang
              ? jadwalCabang === cabang
              : data
                ? data.cabang === cabang
                : true; // jadwal tanpa cabang & tanpa peserta user tetap ditampilkan ke non-siswa
            if (sesuaiCabang) {
              visible.push(jadwal);
              if (data) {
                map[jadwal.id] = data;
                if (data.checkInTime) attendedIds.add(jadwal.id);
              }
            }
          }
        });

        // Urutkan: tanggal jadwal terdekat/terbaru di atas
        visible.sort((a, b) => {
          const ta = map[a.id]?.tanggalJadwal || '';
          const tb = map[b.id]?.tanggalJadwal || '';
          return tb.localeCompare(ta);
        });

        setJadwalList(visible);
        setPesertaMap(map);
        setAttendedEvents(attendedIds);
      } catch (err) {
        console.error("Error fetching jadwal:", err);
      } finally {
        setLoading(false);
      }
    };
    fetchJadwal();
  }, [userData, isSiswa]);

  const getNamaJadwal = (item: Jadwal) => item.namaJadwal || item.nama || '-';

  const formatTanggalJadwal = (tanggal?: string) => {
    if (!tanggal) return '-';
    const [y, m, d] = tanggal.split('-').map(Number);
    if (!y || !m || !d) return tanggal;
    return format(new Date(y, m - 1, d), 'EEEE, d MMMM yyyy', { locale: id });
  };

  const formatWaktuJadwal = (p?: Peserta) => {
    if (!p) return '-';
    if (p.waktuMulai && p.waktuSelesai) return `${p.waktuMulai} - ${p.waktuSelesai}`;
    return p.waktuMulai || p.waktuSelesai || '-';
  };

  // === Scan QR Code (salinan perilaku Aksi Scan di halaman admin/informasi/jadwal) ===
  const handleOpenScanner = (jadwal: Jadwal) => {
    unlockAudio();
    scanningRef.current = false;
    setScanningJadwal(jadwal);
  };

  const handleCloseScanner = () => {
    scanningRef.current = false;
    setScanningJadwal(null);
  };

  const handleScanResult = async (decodedCodes: { rawValue?: string }[]) => {
    // Ambil hasil pertama dari array yang terdeteksi
    const firstResult = decodedCodes?.[0];
    if (!firstResult || !scanningJadwal || scanningRef.current) return;
    const userId = firstResult.rawValue;
    if (!userId) return;
    scanningRef.current = true; // cegah hasil scan diproses berulang kali
    const jadwal = scanningJadwal;
    console.log(`Scanned User ID: ${userId}`);
    handleCloseScanner(); // Langsung tutup scanner setelah dapat hasil

    try {
      // 1. Cek apakah user sudah terdaftar sebagai peserta di jadwal ini
      const pesertaRef = doc(db, 'jadwal', jadwal.id, 'peserta', userId);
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

  return (
    <div className="flex-1 bg-gray-50 min-h-screen flex flex-col">
       <header className="bg-white p-4 shadow-sm sticky top-0 z-10 flex items-center gap-3">
          <button onClick={onBack} className="p-2 hover:bg-gray-100 rounded-full">
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <h1 className="text-lg font-bold text-gray-800">Jadwal</h1>
       </header>

       <div className="p-4 space-y-4">
          {loading ? (
             <div className="text-center py-10 text-gray-500">Memuat jadwal...</div>
          ) : jadwalList.length === 0 ? (
             <div className="text-center py-10 text-gray-500 bg-white rounded-xl p-6">
               {isSiswa ? 'Anda belum terdaftar sebagai peserta jadwal.' : 'Tidak ada jadwal untuk cabang Anda.'}
             </div>
          ) : (
             <div className="space-y-3">
               {jadwalList.map((item) => {
                 const peserta = pesertaMap[item.id];
                 return (
                   <div key={item.id} className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 relative">
                     <div className="flex justify-between items-start mb-2">
                       <h3 className="font-bold text-gray-800 pr-16">{getNamaJadwal(item)}</h3>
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
                         <span>{formatTanggalJadwal(peserta?.tanggalJadwal)}</span>
                       </div>
                       <div className="flex items-center gap-2">
                         <Clock className="w-4 h-4 text-blue-500" />
                         <span>{formatWaktuJadwal(peserta)}</span>
                       </div>
                       <div className="flex items-center gap-2">
                         <MapPin className="w-4 h-4 text-orange-500" />
                         <span>{peserta?.cabang || item.cabang || '-'}</span>
                       </div>
                     </div>
                     {canScan && (
                       <div className="border-t mt-3 pt-3 flex flex-wrap items-center justify-end gap-2">
                         <button onClick={() => handleOpenScanner(item)} className="inline-flex items-center gap-2 bg-white text-[#581c87] border border-[#581c87] px-3 py-1.5 rounded-lg hover:bg-purple-50 transition text-xs font-medium" title="Scan QR Code">
                           <QrCode className="w-3 h-3" />
                           Scan
                         </button>
                       </div>
                     )}
                   </div>
                 );
               })}
             </div>
          )}
       </div>

       {scanningJadwal && (
         <ScannerModal
           jadwalNama={getNamaJadwal(scanningJadwal)}
           onClose={handleCloseScanner}
           onScan={handleScanResult}
         />
       )}
    </div>
  );
}

// --- SCANNER MODAL COMPONENT ---
interface ScannerModalProps {
  jadwalNama: string;
  onClose: () => void;
  onScan: (result: { rawValue?: string }[]) => void;
}

function ScannerModal({ jadwalNama, onClose, onScan }: ScannerModalProps) {
  return (
    <div className="fixed inset-0 bg-black/80 z-50 flex justify-center items-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col overflow-hidden">
        <div className="flex justify-between items-center p-5 border-b">
          <div>
            <h2 className="text-xl font-bold text-gray-800">Scan QR Presensi</h2>
            <p className="text-sm text-gray-500">Jadwal: {jadwalNama}</p>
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
