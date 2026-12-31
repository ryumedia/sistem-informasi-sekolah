/**
 * Penyimpan filter halaman Penagihan (cabang, kelas, tahun, bulan, status,
 * hanya SPP, kata kunci pencarian, dan halaman aktif) di sessionStorage
 * per pengguna.
 *
 * Tujuan: ketika admin membuka detail tagihan siswa lalu menekan
 * "Kembali ke Daftar Penagihan", filter dan halaman terakhir tidak hilang
 * sehingga tidak perlu memilih ulang cabang/kelas/mencari nama dari awal.
 *
 * Menggunakan sessionStorage (bukan localStorage) agar filter tidak "nyangkut"
 * saat sesi/tab ditutup, dan dipisah per email pengguna agar tidak tertukar
 * antar-akun yang bergantian login di browser yang sama.
 */

export interface PenagihanFilterState {
  filterTahun?: string;
  filterBulan?: string;
  searchTerm?: string;
  statusFilter?: 'all' | 'paid' | 'unpaid';
  filterCabang?: string;
  filterKelas?: string;
  hanyaSPP?: boolean;
  currentPage?: number;
}

const STORAGE_KEY = 'penagihan_filters_v1';

function storageKeyFor(email: string | null | undefined): string {
  return `${STORAGE_KEY}:${email || 'anonymous'}`;
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Baca filter tersimpan untuk pengguna ini; null bila tidak ada / rusak. */
export function readPenagihanFilter(email: string | null | undefined): PenagihanFilterState | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(storageKeyFor(email));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PenagihanFilterState;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Simpan filter terbaru pengguna. */
export function writePenagihanFilter(
  email: string | null | undefined,
  state: PenagihanFilterState
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(storageKeyFor(email), JSON.stringify(state));
  } catch {
    // sessionStorage penuh / diblokir: abaikan, hanya bantuan navigasi.
  }
}