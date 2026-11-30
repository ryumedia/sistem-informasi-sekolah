/**
 * Store kecil untuk jumlah badge sidebar admin.
 *
 * Kenapa ada: dulu `layout.tsx` memasang `onSnapshot` ke SELURUH koleksi
 * `pengajuan` dua kali. Setiap perubahan dokumen (termasuk saat halaman lain
 * menulis) memicu pembacaan ulang seluruh koleksi -> boros kuota dan lambat.
 *
 * Sekarang:
 * - Halaman Sumber (Pengajuan & Realisasi) yang tahu angkanya memanggil
 *   `setBadgeCounts()` setelah data dimuat / berubah.
 * - Layout admin hanya membaca nilai terakhir (localStorage + subscriber),
 *   tanpa query Firestore sendiri.
 */

export const BADGE_STORAGE_KEY = "admin_badge_counts";

export interface BadgeCounts {
  pengajuan: number;
  realisasi: number;
}

export const EMPTY_BADGE_COUNTS: BadgeCounts = { pengajuan: 0, realisasi: 0 };

const listeners = new Set<(counts: BadgeCounts) => void>();
let current: BadgeCounts | null = null;

export function readBadgeCounts(): BadgeCounts {
  if (current) return current;
  if (typeof window === "undefined") return EMPTY_BADGE_COUNTS;
  try {
    const raw = window.localStorage.getItem(BADGE_STORAGE_KEY);
    if (!raw) return EMPTY_BADGE_COUNTS;
    const parsed = JSON.parse(raw) as Partial<BadgeCounts>;
    current = {
      pengajuan: Number(parsed.pengajuan) || 0,
      realisasi: Number(parsed.realisasi) || 0,
    };
  } catch {
    current = EMPTY_BADGE_COUNTS;
  }
  return current;
}

export function setBadgeCounts(patch: Partial<BadgeCounts>): void {
  const next: BadgeCounts = { ...readBadgeCounts(), ...patch };
  current = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(BADGE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // localStorage penuh / diblokir: badge tetap jalan dari memori.
    }
  }
  listeners.forEach((fn) => fn(next));
}

export function subscribeBadgeCounts(fn: (counts: BadgeCounts) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
