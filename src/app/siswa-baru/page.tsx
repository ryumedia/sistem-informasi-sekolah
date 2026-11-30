"use client";

import { useState, useEffect } from 'react';
import { db, storage } from '@/lib/firebase';
import { collection, getDocs, addDoc, Timestamp, orderBy, query, limit } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { Loader2 } from 'lucide-react';
import Image from 'next/image';
import { MASTER_MAX } from '@/lib/firestoreQuery';

interface Option {
  id: string;
  nama: string;
}

interface InfoBiaya {
  nama: string;
  nominal: number;
  diskon?: number;
}

interface JenisBiayaDoc {
  id: string;
  nama?: string;
  penerapan?: string;
  cabangIds?: string[];
  nominal?: number;
  diskon?: number;
}

export default function PendaftaranSiswaBaruPage() {
  const [lokasiOptions, setLokasiOptions] = useState<Option[]>([]);
  const [programOptions, setProgramOptions] = useState<Option[]>([]);
  const [usiaOptions, setUsiaOptions] = useState<Option[]>([]);

  const [formData, setFormData] = useState({
    lokasi: '',
    program: '',
    namaAnak: '',
    namaPanggilan: '',
    jenisKelamin: '',
    kelompokUsia: '',
    agama: '',
    tempatLahir: '',
    tanggalLahir: '',
    namaAyah: '',
    namaIbu: '',
    anakKe: '',
    email: '',
    noWaAyah: '',
    noWaIbu: '',
    kebutuhanKhusus: 'Tidak',
    infoDari: '',
    infoLainnya: '',
  });

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [infoBiaya, setInfoBiaya] = useState<InfoBiaya[]>([]);
  const [loadingBiaya, setLoadingBiaya] = useState(false);
  const [buktiTransfer, setBuktiTransfer] = useState<File | null>(null);
  // Daftar kombinasi lokasi+program yang sudah penuh (dari koleksi program_full)
  const [programFullSet, setProgramFullSet] = useState<Set<string>>(new Set());

  // True jika kombinasi lokasi + program yang dipilih masuk daftar Program Full
  const isProgramFull = programFullSet.has(`${formData.lokasi}||${formData.program}`);

  const MAX_FILE_SIZE = 1 * 1024 * 1024; // 1 MB

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setBuktiTransfer(null);
      return;
    }
    const allowedTypes = ['image/jpeg', 'image/png', 'application/pdf'];
    if (!allowedTypes.includes(file.type)) {
      alert('Format file tidak didukung. Gunakan JPG, PNG, atau PDF.');
      e.target.value = '';
      setBuktiTransfer(null);
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      alert('Ukuran file maksimal 1 MB. Silakan pilih file yang lebih kecil.');
      e.target.value = '';
      setBuktiTransfer(null);
      return;
    }
    setBuktiTransfer(file);
  };

  useEffect(() => {
    const fetchOptions = async () => {
      try {
        const [lokasiSnap, programSnap, usiaSnap, programFullSnap] = await Promise.all([
          getDocs(query(collection(db, 'lokasi_pendaftaran'), orderBy('nama'), limit(MASTER_MAX))),
          getDocs(query(collection(db, 'program_pendaftaran'), orderBy('nama'), limit(MASTER_MAX))),
          getDocs(query(collection(db, 'kelompok_usia'), orderBy('usia'), limit(MASTER_MAX))),
          getDocs(query(collection(db, 'program_full'), limit(MASTER_MAX))),
        ]);

        setLokasiOptions(lokasiSnap.docs.map(doc => ({ id: doc.id, nama: doc.data().nama })));
        setProgramOptions(programSnap.docs.map(doc => ({ id: doc.id, nama: doc.data().nama })));
        setUsiaOptions(usiaSnap.docs.map(doc => ({ id: doc.id, nama: doc.data().usia })));

        // Kumpulkan kombinasi lokasi|program yang sudah penuh pendaftarnya
        const fullSet = new Set<string>();
        programFullSnap.docs.forEach(d => {
          const data = d.data() as { lokasi?: string; program?: string };
          if (data.lokasi && data.program) fullSet.add(`${data.lokasi}||${data.program}`);
        });
        setProgramFullSet(fullSet);

      } catch (error) {
        console.error("Error fetching options:", error);
        alert("Gagal memuat data pilihan. Silakan muat ulang halaman.");
      } finally {
        setLoading(false);
      }
    };
    fetchOptions();
  }, []);

  // Ambil info biaya (Pendaftaran & Assesment) sesuai lokasi yang dipilih
  useEffect(() => {
    if (!formData.lokasi) {
      setInfoBiaya([]);
      return;
    }
    const fetchBiaya = async () => {
      setLoadingBiaya(true);
      try {
        const [cabangSnap, jenisBiayaSnap] = await Promise.all([
          getDocs(query(collection(db, 'cabang'), limit(MASTER_MAX))),
          getDocs(query(collection(db, 'jenis_biaya'), limit(MASTER_MAX))),
        ]);

        // Cocokkan nama lokasi yang dipilih dengan nama cabang
        const cabangDipilih = cabangSnap.docs.find(d => (d.data() as { nama?: string }).nama === formData.lokasi);
        if (!cabangDipilih) {
          setInfoBiaya([]);
          return;
        }
        const cabangId = cabangDipilih.id;

        const daftarBiaya = jenisBiayaSnap.docs
          .map(d => ({ id: d.id, ...(d.data() as Omit<JenisBiayaDoc, 'id'>) }))
          .filter((jb: JenisBiayaDoc) => {
            const nama = (jb.nama || '').toLowerCase();
            const isTarget = nama.includes('pendaftaran') || nama.includes('assesmen');
            if (!isTarget) return false;
            if (jb.penerapan === 'semua') return true;
            if (jb.penerapan === 'cabang_tertentu') return jb.cabangIds?.includes(cabangId) || false;
            return false;
          })
          .map((jb: JenisBiayaDoc) => ({
            nama: jb.nama as string,
            nominal: jb.nominal as number,
            diskon: jb.diskon as number | undefined,
          }));

        setInfoBiaya(daftarBiaya);
      } catch (error) {
        console.error('Error fetching info biaya:', error);
      } finally {
        setLoadingBiaya(false);
      }
    };
    fetchBiaya();
  }, [formData.lokasi]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    // Field nomor WhatsApp hanya menerima angka (karakter lain otomatis dibuang)
    const sanitized = name === 'noWaAyah' || name === 'noWaIbu'
      ? value.replace(/\D/g, '')
      : value;
    setFormData(prev => ({ ...prev, [name]: sanitized }));
  };

  // Helper: jalankan operasi async dengan retry otomatis (untuk jaringan tidak stabil / server sesak)
  const withRetry = async <T,>(fn: () => Promise<T>, retries = 2, delayMs = 1500): Promise<T> => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastError = err;
        const code = (err as { code?: string }).code || '';
        const retryable = !code.includes('permission') && !code.includes('unauthorized') && !code.includes('denied');
        if (attempt < retries && retryable) {
          await new Promise(res => setTimeout(res, delayMs * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
    throw lastError;
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!confirm("Apakah Anda yakin data yang diisi sudah benar?")) return;

    setSubmitting(true);
    try {
      // Upload bukti transfer ke Firebase Storage (wajib)
      if (!buktiTransfer) {
        alert('Mohon upload Bukti Transfer Pendaftaran / DP terlebih dahulu.');
        setSubmitting(false);
        return;
      }
      const infoDetail = formData.infoDari === 'Lainnya' ? formData.infoLainnya : formData.infoDari;

      const safeName = buktiTransfer.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storageRef = ref(storage, `bukti_transfer/${Date.now()}_${safeName}`);
      await withRetry(() => uploadBytes(storageRef, buktiTransfer));
      const buktiTransferUrl = await withRetry(() => getDownloadURL(storageRef));

      const registrationRef = await withRetry(() => addDoc(collection(db, "siswa_baru_registrations"), {
        ...formData,
        anakKe: formData.anakKe ? parseInt(formData.anakKe) : 0,
        infoDari: infoDetail,
        buktiTransferUrl,
        // Pendaftar dengan kombinasi lokasi+program yang penuh ditandai sebagai Daftar Tunggu
        statusPendaftaran: isProgramFull ? 'Daftar Tunggu' : 'Baru',
        createdAt: Timestamp.now(),
      }));

      // Pengiriman WhatsApp dilakukan melalui server agar API key Starsender tetap rahasia.
      try {
        const notificationResponse = await fetch('/api/notifikasi/siswa-baru', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ registrationId: registrationRef.id }),
        });
        if (!notificationResponse.ok) {
          console.error('Notifikasi WhatsApp gagal:', await notificationResponse.text());
        }
      } catch (notificationError) {
        // Pendaftaran tetap berhasil meskipun layanan WhatsApp sedang bermasalah.
        console.error('Error mengirim notifikasi WhatsApp:', notificationError);
      }

      alert(isProgramFull
        ? "Pendaftaran berhasil dikirim! Ananda saat ini masuk dalam Daftar Tunggu Pendaftaran. Terima kasih telah mendaftar di Main Riang."
        : "Pendaftaran berhasil dikirim! Terima kasih telah mendaftar di Main Riang.");
      // Reset form
      setBuktiTransfer(null);
      const fileInput = document.getElementById('buktiTransfer') as HTMLInputElement | null;
      if (fileInput) fileInput.value = '';
      setFormData({
        lokasi: '',
        program: '',
        namaAnak: '',
        namaPanggilan: '',
        jenisKelamin: '',
        kelompokUsia: '',
        agama: '',
        tempatLahir: '',
        tanggalLahir: '',
        namaAyah: '',
        namaIbu: '',
        anakKe: '',
        email: '',
        noWaAyah: '',
        noWaIbu: '',
        kebutuhanKhusus: 'Tidak',
        infoDari: '',
        infoLainnya: '',
      });

    } catch (error) {
      console.error("Error submitting registration:", error);
      const code = (error as { code?: string }).code || '';
      let pesan = 'Terjadi kesalahan saat mengirim pendaftaran. Silakan coba lagi.';
      if (code.includes('unauthorized') || code.includes('permission')) {
        pesan = 'Upload ditolak server (permission). Kemungkinan nama/isi file tidak sesuai ketentuan. Coba gunakan file JPG/PNG/PDF.';
      } else if (code.includes('retry-limit') || code.includes('network')) {
        pesan = 'Koneksi internet tidak stabil saat mengunggah. Periksa koneksi lalu coba lagi.';
      } else if (code.includes('quota')) {
        pesan = 'Server sedang sibuk / kuota terlampaui. Coba beberapa saat lagi.';
      }
      alert(`${pesan}${code ? ` (Kode: ${code})` : ''}`);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="w-10 h-10 animate-spin text-[#581c87]" />
      </div>
    );
  }

  return (
    <div className="bg-gray-50 min-h-screen py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto">
        <div className="text-center">
            <Image
                src="/logo.png" // Pastikan path logo benar dan ada di folder /public
                alt="Logo Main Riang"
                width={150}
                height={150}
                className="mx-auto mb-4"
            />
            <h1 className="text-3xl font-bold text-gray-800 dark:text-gray-800">Formulir Pendaftaran Siswa Baru</h1>
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-600">Silakan isi data calon siswa dengan lengkap dan benar.</p>
        </div>

        <form onSubmit={handleSubmit} className="mt-8 bg-white p-8 rounded-2xl shadow-lg space-y-6">
          {/* Informasi Pembayaran */}
          <div className="bg-yellow-50 border border-yellow-300 rounded-xl p-4">
            <p className="text-sm text-gray-800">
              <span className="font-semibold">Penting:</span> Sebelum melanjutkan pendaftaran, mohon siapkan Bukti Transfer Pendaftaran / DP sebesar <span className="font-semibold">Rp 300.000</span> ke No. Rekening <span className="font-semibold">Bank Permata 4177384114 a.n Yayasan Teman Ilmu Indonesia</span>. Ukuran gambar tidak lebih dari 1 MB.
            </p>
          </div>

          {/* Pilihan Lokasi & Program */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label htmlFor="lokasi" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Pilih Lokasi</label>
              <select id="lokasi" name="lokasi" value={formData.lokasi} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm focus:ring-[#581c87] focus:border-[#581c87] text-gray-900 dark:text-gray-900">
                <option value="" disabled>-- Pilih Lokasi --</option>
                {lokasiOptions.map(opt => <option key={opt.id} value={opt.nama}>{opt.nama}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="program" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Pilih Program</label>
              <select id="program" name="program" value={formData.program} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm focus:ring-[#581c87] focus:border-[#581c87] text-gray-900 dark:text-gray-900">
                <option value="" disabled>-- Pilih Program --</option>
                {programOptions.map(opt => <option key={opt.id} value={opt.nama}>{opt.nama}</option>)}
              </select>
            </div>
          </div>

          {/* Peringatan Program Full: pendaftar tetap bisa lanjut, masuk daftar tunggu */}
          {isProgramFull && (
            <div className="bg-red-50 border border-red-300 rounded-xl p-4">
              <p className="text-sm text-red-800">
                <span className="font-semibold">Peringatan:</span> Kuota untuk Cabang dan Program ini sudah Full. Anak anda akan masuk dalam Daftar Tunggu Pendaftaran. Jika sampai Januari 2027 status Ananda masih dalam daftar tunggu, maka uang pendaftaran akan dikembalikan 100%.
              </p>
            </div>
          )}

          {/* Info Biaya Pendaftaran sesuai lokasi */}
          {/*formData.lokasi && (
            <div className="bg-purple-50 border border-purple-200 rounded-xl p-4">
              <h4 className="text-sm font-semibold text-[#581c87] mb-2">Informasi Biaya Pendaftaran di {formData.lokasi}</h4>
              {loadingBiaya ? (
                <div className="flex items-center gap-2 text-sm text-gray-500">
                  <Loader2 className="w-4 h-4 animate-spin" /> Memuat informasi biaya...
                </div>
              ) : infoBiaya.length === 0 ? (
                <p className="text-sm text-gray-500">Belum ada informasi biaya untuk lokasi ini.</p>
              ) : (
                <div className="space-y-1">
                  {infoBiaya.map(b => {
                    const setelahDiskon = b.diskon && b.diskon > 0
                      ? Math.round(b.nominal * (1 - b.diskon / 100))
                      : b.nominal;
                    const format = (v: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(v);
                    return (
                      <div key={b.nama} className="flex justify-between text-sm">
                        <span className="text-gray-700">{b.nama}</span>
                        <span className="font-semibold text-gray-800">
                          {b.diskon && b.diskon > 0 ? (
                            <>
                              <span className="line-through text-gray-400 mr-2">{format(b.nominal)}</span>
                              {format(setelahDiskon)}
                              <span className="ml-2 text-xs font-medium text-purple-700">(diskon {b.diskon}%)</span>
                            </>
                          ) : (
                            format(b.nominal)
                          )}
                        </span>
                      </div>
                    );
                  })}
                  <p className="text-xs text-gray-500 mt-2">Selain Biaya Pendaftaran atau DP, akan ditagihkan setelah data diverifikasi oleh pihak sekolah.</p>
                </div>
              )}
            </div>
          )*/}

          {/* Data Siswa */}
          <div className="space-y-4 pt-4 border-t">
            <h3 className="text-lg font-medium text-gray-900 dark:text-gray-900">Data Diri Siswa</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                    <label htmlFor="namaAnak" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Nama Lengkap Siswa</label>
                    <input type="text" name="namaAnak" id="namaAnak" value={formData.namaAnak} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                </div>
                <div>
                    <label htmlFor="namaPanggilan" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Nama Panggilan Siswa</label>
                    <input type="text" name="namaPanggilan" id="namaPanggilan" value={formData.namaPanggilan} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                </div>
                <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-700">Jenis Kelamin</label>
                    <div className="mt-2 flex gap-4">
                        <label className="inline-flex items-center text-gray-700 dark:text-gray-700"><input type="radio" name="jenisKelamin" value="Laki-laki" checked={formData.jenisKelamin === 'Laki-laki'} onChange={handleChange} required className="form-radio" /> <span className="ml-2">Laki-laki</span></label>
                        <label className="inline-flex items-center text-gray-700 dark:text-gray-700"><input type="radio" name="jenisKelamin" value="Perempuan" checked={formData.jenisKelamin === 'Perempuan'} onChange={handleChange} className="form-radio" /> <span className="ml-2">Perempuan</span></label>
                    </div>
                </div>
                <div>
                    <label htmlFor="kelompokUsia" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Jenjang Usia</label>
                    <select id="kelompokUsia" name="kelompokUsia" value={formData.kelompokUsia} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900">
                        <option value="" disabled>-- Pilih Jenjang Usia --</option>
                        {usiaOptions.map(opt => <option key={opt.id} value={opt.nama}>{opt.nama}</option>)}
                    </select>
                </div>
                <div>
                    <label htmlFor="agama" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Agama</label>
                    <input type="text" name="agama" id="agama" value={formData.agama} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                </div>
                <div>
                    <label htmlFor="anakKe" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Anak Ke-</label>
                    <input type="number" name="anakKe" id="anakKe" value={formData.anakKe} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                </div>
                <div>
                    <label htmlFor="tempatLahir" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Tempat Lahir</label>
                    <input type="text" name="tempatLahir" id="tempatLahir" value={formData.tempatLahir} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                </div>
                <div>
                    <label htmlFor="tanggalLahir" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Tanggal Lahir</label>
                    <input type="date" name="tanggalLahir" id="tanggalLahir" value={formData.tanggalLahir} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                </div>
            </div>
          </div>

          {/* Data Orang Tua */}
          <div className="space-y-4 pt-4 border-t">
            <h3 className="text-lg font-medium text-gray-900 dark:text-gray-900">Data Orang Tua / Wali</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                    <label htmlFor="namaAyah" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Nama Ayah</label>
                    <input type="text" name="namaAyah" id="namaAyah" value={formData.namaAyah} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                </div>
                <div>
                    <label htmlFor="namaIbu" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Nama Ibu</label>
                    <input type="text" name="namaIbu" id="namaIbu" value={formData.namaIbu} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                </div>
                <div>
                    <label htmlFor="email" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Email</label>
                    <input type="email" name="email" id="email" value={formData.email} onChange={handleChange} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-500">Bisa menggunakan email Ayah atau Ibu.</p>
                </div>
                <div></div>
                <div>
                    <label htmlFor="noWaAyah" className="block text-sm font-medium text-gray-700 dark:text-gray-700">No. WA Ayah</label>
                    <input type="tel" name="noWaAyah" id="noWaAyah" value={formData.noWaAyah} onChange={handleChange} inputMode="numeric" pattern="[0-9]*" maxLength={20} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-500">Jika tidak ada, isi dengan angka 0.</p>
                </div>
                <div>
                    <label htmlFor="noWaIbu" className="block text-sm font-medium text-gray-700 dark:text-gray-700">No. WA Ibu</label>
                    <input type="tel" name="noWaIbu" id="noWaIbu" value={formData.noWaIbu} onChange={handleChange} inputMode="numeric" pattern="[0-9]*" maxLength={20} required className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900" />
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-500">Jika tidak ada, isi dengan angka 0.</p>
                </div>
            </div>
          </div>

          {/* Informasi Tambahan */}
          <div className="space-y-4 pt-4 border-t">
            <h3 className="text-lg font-medium text-gray-900 dark:text-gray-900">Informasi Tambahan</h3>
            <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-700">Apakah siswa berkebutuhan khusus?</label>
                <div className="mt-2 flex gap-4">
                    <label className="inline-flex items-center text-gray-700 dark:text-gray-700"><input type="radio" name="kebutuhanKhusus" value="Ya" checked={formData.kebutuhanKhusus === 'Ya'} onChange={handleChange} className="form-radio" /> <span className="ml-2">Ya</span></label>
                    <label className="inline-flex items-center text-gray-700 dark:text-gray-700"><input type="radio" name="kebutuhanKhusus" value="Tidak" checked={formData.kebutuhanKhusus === 'Tidak'} onChange={handleChange} className="form-radio" /> <span className="ml-2">Tidak</span></label>
                </div>
            </div>
            <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-700">Mengetahui Info Main Riang dari?</label>
                <div className="mt-2 space-y-2 text-gray-700 dark:text-gray-700">
                    <label className="flex items-center"><input type="radio" name="infoDari" value="Re-Enrollment / Siswa Eksisting" checked={formData.infoDari === 'Re-Enrollment / Siswa Eksisting'} onChange={handleChange} className="form-radio" /> <span className="ml-2">Re-Enrollment / Siswa Eksisting</span></label>
                    <label className="flex items-center"><input type="radio" name="infoDari" value="Teman" checked={formData.infoDari === 'Teman'} onChange={handleChange} className="form-radio" /> <span className="ml-2">Teman</span></label>
                    <label className="flex items-center"><input type="radio" name="infoDari" value="Media Sosial" checked={formData.infoDari === 'Media Sosial'} onChange={handleChange} className="form-radio" /> <span className="ml-2">Media Sosial</span></label>
                    <label className="flex items-center"><input type="radio" name="infoDari" value="Spanduk" checked={formData.infoDari === 'Spanduk'} onChange={handleChange} className="form-radio" /> <span className="ml-2">Spanduk</span></label>
                    <label className="flex items-center"><input type="radio" name="infoDari" value="Lainnya" checked={formData.infoDari === 'Lainnya'} onChange={handleChange} className="form-radio" /> <span className="ml-2">Lainnya</span></label>
                    {formData.infoDari === 'Lainnya' && (
                        <input
                            type="text"
                            name="infoLainnya"
                            value={formData.infoLainnya}
                            onChange={handleChange}
                            placeholder="Sebutkan sumber lainnya"
                            className="mt-1 ml-6 block w-full max-w-xs p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900"
                        />
                    )}
                </div>
            </div>
          </div>

          {/* Upload Bukti Transfer */}
          <div className="space-y-4 pt-4 border-t">
            <h3 className="text-lg font-medium text-gray-900 dark:text-gray-900">Upload Bukti Transfer</h3>
            <div>
              <label htmlFor="buktiTransfer" className="block text-sm font-medium text-gray-700 dark:text-gray-700">Bukti Transfer <span className="text-red-600">*</span></label>
              <input
                type="file"
                id="buktiTransfer"
                name="buktiTransfer"
                accept="image/jpeg,image/png,.pdf"
                required
                onChange={handleFileChange}
                className="mt-1 block w-full p-2 border border-gray-300 rounded-md shadow-sm text-gray-900 dark:text-gray-900 file:mr-3 file:py-1 file:px-3 file:rounded-md file:border-0 file:bg-[#581c87] file:text-white file:cursor-pointer"
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-500">Format JPG, PNG, atau PDF, ukuran file maksimal 1 MB.</p>
              {buktiTransfer && (
                <p className="mt-2 text-xs text-green-700">File terpilih: {buktiTransfer.name} ({(buktiTransfer.size / 1024).toFixed(0)} KB)</p>
              )}
            </div>
          </div>

          {/* Tombol Kirim */}
          <div className="pt-6 border-t">
            <button 
              type="submit" 
              disabled={submitting}
              className="w-full flex justify-center py-3 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-[#581c87] hover:bg-[#45156b] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#581c87] disabled:bg-gray-400 disabled:cursor-not-allowed"
            >
              {submitting ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Kirim Pendaftaran'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}