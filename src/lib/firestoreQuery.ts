/**
 * Helper query Firestore yang "hemat kuota baca".
 *
 * Masalah awal: hampir semua halaman admin memakai `getDocs(collection(db, "..."))`
 * tanpa `limit()`. Setiap query seperti itu mengunduh SELURUH dokumen koleksi
 * (mis. `pembayaran`, `tagihan_siswa`, `daycare_laporan_harian`) setiap kali
 * halaman dibuka / listener dijalankan ulang -> loading lama, boros kuota
 * (free tier 50.000 document reads/hari -> "Quota exceeded"), dan sering
 * berakhir dengan data kosong / diam-diam gagal.
 *
 * Aturan pemakaian:
 * - Daftar yang tampil ke user dan punya pencarian/pagination → batasi pakai
 *   `HTTP_CACHE_MAX_AGE` / `DAYS_CACHE`, lalu filter/pagination di sisi klien.
 * - Data master (cabang, kelas, jenis biaya, dsb.) → kecil, boleh tanpa limit,
 *   tapi cache HTTP tetap diperpanjang agar hemat kuota.
 * - Data master pada list yang panjang (siswa, guru) → pakai `MASTER_MAX`.
 */

// Batas jumlah dokumen default untuk koleksi transaksional (pembayaran, tagihan,
// nilai, laporan harian). Cukup untuk layar admin + filter rentang tanggal.
export const DEFAULT_PAGE_SIZE = 500;

// Batas untuk daftar master yang memang panjang (siswa, guru).
export const MASTER_MAX = 2000;

// Cache HTTP Firestore: tanpa ini setiap buka halaman menagih billing lagi
// walau dokumen tidak berubah (kecuali listener realtime).
export const HTTP_CACHE_MAX_AGE = 10 * 60 * 1000; // 10 menit

// Cache HTTP untuk koleksi transaksional (10 menit).
export const DAYS_CACHE = HTTP_CACHE_MAX_AGE;
