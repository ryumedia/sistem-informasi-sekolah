"use client";

import { useState, useEffect, useRef, FormEvent } from 'react';
import Link from 'next/link';
import { db } from "@/lib/firebase";
import { collection, query, orderBy, getDocs, deleteDoc, doc, Timestamp, addDoc, updateDoc, serverTimestamp, getDoc, setDoc, limit } from "firebase/firestore";
import { Loader2, PlusCircle, Users, QrCode, Edit, Trash2, X, Save } from 'lucide-react';
import { format } from 'date-fns';
import { Scanner } from '@yudiel/react-qr-scanner';
import { DEFAULT_PAGE_SIZE } from "@/lib/firestoreQuery";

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
  // Field lama (sebelum struktur disederhanakan): dipakai sebagai fallback nama
  nama?: string;
  cabang?: string;
  kelas?: string;
  createdAt?: Timestamp;
}

export default function JadwalPage() {
  const [jadwalList, setJadwalList] = useState<Jadwal[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedJadwal, setSelectedJadwal] = useState<Jadwal | null>(null);
  const [formNama, setFormNama] = useState('');
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [scanningJadwal, setScanningJadwal] = useState<Jadwal | null>(null);
  const scanningRef = useRef(false);

  const getNamaJadwal = (item: Jadwal) => item.namaJadwal || item.nama || '-';

  useEffect(() => {
    const fetchJadwal = async () => {
      try {
        const q = query(collection(db, "jadwal"), orderBy("createdAt", "desc"), limit(DEFAULT_PAGE_SIZE));
        const snapshot = await getDocs(q);
        const list = snapshot.docs.map(d => ({
          id: d.id,
          ...d.data()
        } as Jadwal));
        setJadwalList(list);
      } catch (error) {
        console.error("Error fetching jadwal: ", error);
        alert("Gagal memuat data jadwal.");
      } finally {
        setLoading(false);
      }
    };
    fetchJadwal();
  }, []);

  const handleOpenModal = (jadwal: Jadwal | null = null) => {
    setSelectedJadwal(jadwal);
    setFormNama(jadwal ? getNamaJadwal(jadwal) : '');
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setSelectedJadwal(null);
    setFormNama('');
  };

  const handleOpenScanner = (jadwal: Jadwal) => {
    unlockAudio();
    scanningRef.current = false;
    setScanningJadwal(jadwal);
    setIsScannerOpen(true);
  };

  const handleCloseScanner = () => {
    scanningRef.current = false;
    setIsScannerOpen(false);
    setScanningJadwal(null);
  };

  const handleDelete = async (jadwal: Jadwal) => {
    if (!confirm(`Yakin ingin menghapus jadwal "${getNamaJadwal(jadwal)}"?`)) return;

    try {
      await deleteDoc(doc(db, "jadwal", jadwal.id));
      setJadwalList(prev => prev.filter(j => j.id !== jadwal.id));
      alert("Jadwal berhasil dihapus.");
    } catch (error) {
      console.error("Error deleting jadwal: ", error);
      alert("Gagal menghapus jadwal.");
    }
  };

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const namaJadwal = formNama.trim();
    if (!namaJadwal) return;

    setIsSaving(true);
    try {
      if (selectedJadwal) {
        await updateDoc(doc(db, "jadwal", selectedJadwal.id), { namaJadwal });
        setJadwalList(prev => prev.map(j => j.id === selectedJadwal.id ? { ...j, namaJadwal } : j));
        alert("Jadwal berhasil diperbarui.");
      } else {
        const docRef = await addDoc(collection(db, "jadwal"), {
          namaJadwal,
          createdAt: serverTimestamp(),
        });
        setJadwalList(prev => [{ id: docRef.id, namaJadwal, createdAt: Timestamp.now() }, ...prev]);
        alert("Jadwal berhasil ditambahkan.");
      }
      handleCloseModal();
    } catch (error) {
      console.error("Error saving jadwal: ", error);
      alert("Gagal menyimpan jadwal. " + (error as Error).message);
    } finally {
      setIsSaving(false);
    }
  };

  // Disesuaikan dengan library baru
  const handleScanResult = async (decodedCodes: { rawValue?: string }[]) => {
    // Ambil hasil pertama dari array yang terdeteksi
    const firstResult = decodedCodes?.[0];
    const userId = firstResult?.rawValue;
    if (!userId || !scanningJadwal || scanningRef.current) return;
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

    } catch (error) {
      console.error("Error processing scan:", error);
      await playScanSound('error');
      alert("Gagal melakukan check-in. " + (error as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Daftar Jadwal</h1>
          <p className="text-sm text-gray-500">Kelola semua jadwal kegiatan sekolah.</p>
        </div>
        <button
          onClick={() => handleOpenModal()}
          className="inline-flex items-center gap-2 bg-[#581c87] text-white px-4 py-2 rounded-lg hover:bg-[#4a166f] transition"
        >
          <PlusCircle className="w-4 h-4" />
          <span>Tambah Jadwal</span>
        </button>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4 w-12 text-center">No.</th>
                <th className="p-4">Nama Jadwal</th>
                <th className="p-4 w-48 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={3} className="p-8 text-center">
                    <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#581c87]" />
                  </td>
                </tr>
              ) : jadwalList.length === 0 ? (
                <tr>
                  <td colSpan={3} className="p-8 text-center text-gray-500">
                    Belum ada jadwal yang ditambahkan.
                  </td>
                </tr>
              ) : (
                jadwalList.map((item, index) => (
                  <tr key={item.id} className="hover:bg-gray-50">
                    <td className="p-4 text-center align-top">{index + 1}</td>
                    <td className="p-4 align-top">
                      <div className="font-medium text-gray-900">{getNamaJadwal(item)}</div>
                    </td>
                    <td className="p-4">
                      <div className="flex justify-center items-center gap-1">
                        <Link
                          href={`/admin/informasi/jadwal/peserta/${item.id}`}
                          className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition"
                          title="Lihat Peserta">
                          <Users className="w-4 h-4" />
                        </Link>
                        <button
                          onClick={() => handleOpenScanner(item)}
                          className="p-2 text-green-600 hover:bg-green-50 rounded-lg transition"
                          title="Scan QR Code">
                          <QrCode className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleOpenModal(item)}
                          className="p-2 text-yellow-600 hover:bg-yellow-50 rounded-lg transition"
                          title="Edit">
                          <Edit className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDelete(item)}
                          className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition"
                          title="Hapus">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {isModalOpen && (
        <JadwalModal
          jadwal={selectedJadwal}
          nama={formNama}
          setNama={setFormNama}
          saving={isSaving}
          onClose={handleCloseModal}
          onSubmit={handleFormSubmit}
        />
      )}

      {isScannerOpen && (
        <ScannerModal
          jadwalNama={scanningJadwal ? getNamaJadwal(scanningJadwal) : ''}
          onClose={handleCloseScanner}
          onScan={handleScanResult}
        />
      )}
    </div>
  );
}

// --- MODAL COMPONENT ---
interface JadwalModalProps {
  jadwal: Jadwal | null;
  nama: string;
  setNama: (value: string) => void;
  saving: boolean;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

function JadwalModal({ jadwal, nama, setNama, saving, onClose, onSubmit }: JadwalModalProps) {
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
        <div className="p-4 border-b flex justify-between items-center bg-gray-50 rounded-t-xl">
          <h3 className="font-bold text-gray-800">{jadwal ? 'Edit Jadwal' : 'Tambah Jadwal'}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Nama Jadwal</label>
            <input
              required
              type="text"
              placeholder="Contoh: Jadwal Kelas 1A"
              value={nama}
              onChange={(e) => setNama(e.target.value)}
              className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg text-sm font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="bg-[#581c87] text-white px-4 py-2 rounded-lg hover:bg-[#45156b] transition text-sm font-medium flex items-center gap-2 disabled:opacity-70"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Simpan
            </button>
          </div>
        </form>
      </div>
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
