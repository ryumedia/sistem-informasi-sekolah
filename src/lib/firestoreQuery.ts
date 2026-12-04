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

import type {
  DocumentData,
  Query,
  QueryDocumentSnapshot,
  QuerySnapshot,
} from "firebase/firestore";
import { getDocsFromServer } from "firebase/firestore";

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

/** Status error Firestore (mis. "offline", "unavailable", "failed-precondition"). */
const errorCode = (error: unknown): string => {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" ? code : "";
};

/**
 * Batas waktu untuk memastikan server benar-benar tidak terjangkau.
 *
 * `getDocs()` bisa menggantung tanpa batas saat koneksi terputus tanpa respons
 * (mis. Wi-Fi tersambung tapi tanpa internet): SDK terus mencoba ulang di
 * background, sehingga halaman berputar di "Memuat data..." selamanya.
 */
export const SERVER_TIMEOUT_MS = 12000;

/**
 * Cek hasil `getDocsFromCache()`: apakah cache lokal sudah memuat **seluruh**
 * dokumen terbaru dari server.
 *
 * Hanya dalam kondisi ini aman melewati permintaan ke server. Kalau cache
 * kurang lengkap (atau kosong), pengguna akan melihat data lama/terpotong
 * (mis. Total Pemasukan tampil 0) karena semua filter dan total dihitung dari
 * dokumen yang berhasil di-cache saja.
 */
export function isCacheComplete(snapshot: {
  docs: QueryDocumentSnapshot<DocumentData>[];
  metadata?: { fromCache: boolean };
}): boolean {
  return snapshot.docs.every((docSnap) => docSnap.metadata.fromCache === false);
}

/**
 * Ambil data langsung dari server dengan batas waktu.
 *
 * `getDocs()` dapat memakai cache ketika offline (dan menggantung saat jaringan
 * mati tanpa respons), sehingga hasilnya memakai `getDocsFromServer()` — error
 * dilempar seketika bila server tidak terjangkau — ditambah `timeoutMs` agar
 * kegagalan selalu sampai ke pemanggil.
 */
export async function getDocsFromServerOrTimeout(
  q: Query<DocumentData>,
  timeoutMs = SERVER_TIMEOUT_MS
): Promise<QuerySnapshot<DocumentData>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error("timeout-server");
      (err as Error & { code?: string }).code = "timeout-server";
      reject(err);
    }, timeoutMs);
  });

  try {
    return await Promise.race([getDocsFromServer(q), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** True bila error berarti server tidak terjangkau / lambat (bukan index atau izin). */
export const isUnreachableError = (error: unknown): boolean => {
  const code = errorCode(error);
  return (
    code === "timeout-server" ||
    code === "unavailable" ||
    code === "offline" ||
    code === "deadline-exceeded" ||
    code === "resource-exhausted"
  );
};
