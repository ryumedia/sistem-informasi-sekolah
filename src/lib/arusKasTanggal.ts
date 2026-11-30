/**
 * Helper tanggal untuk koleksi `arus_kas`.
 *
 * Kenapa perlu: field `tanggal` di `arus_kas` pernah ditulis dengan tipe
 * berbeda-beda, dan Firestore mengurutkan per tipe:
 *
 * - halaman Arus Kas        : Timestamp (`Timestamp.fromDate(...)`)
 * - Laporan Penerimaan      : Timestamp (dari `pembayaran.tanggalBayar`)
 * - Laporan Realisasi       : STRING tanggal lokal ("2026-11-30")  <-- sumber masalah
 * - data lama               : "30/11/2026", "30-11-2026", "November 2026", dsb.
 *
 * Karena urutan tipe Firestore adalah null < boolean < number < Timestamp <
 * string < bytes, semua dokumen ber-tanggal string turun ke paling bawah saat
 * di-`orderBy("tanggal", "desc")`. Begitu query diberi `limit`, baris-baris
 * string (umumnya pemasukan dari Realisasi/Penerimaan lama) bisa terpotong
 * sehingga Total Pemasukan tampil 0.
 *
 * Perbaikan jangka panjang dilakukan di titik tulis: semua penulisan baru harus
 * memakai `toArusKasTimestamp()` di bawah. Dokumen lama tetap terbaca lewat
 * `parseTanggalArusKas()`.
 */

import { Timestamp } from "firebase/firestore";

const MONTH_INDEX = [
  "januari", "februari", "maret", "april", "mei", "juni",
  "juli", "agustus", "september", "oktober", "november", "desember",
];

/**
 * Normalisasi nilai `tanggal` dari Firestore menjadi `Date` waktu lokal.
 * Nilai yang tidak bisa dikenali menghasilkan `new Date(0)` (paling bawah saat sort).
 */
export function parseTanggalArusKas(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === "number") return new Date(value);
  if (value && typeof value === "object" && "seconds" in (value as object)) {
    return new Date(Number((value as { seconds: number }).seconds) * 1000);
  }

  if (typeof value === "string") {
    const raw = value.trim();

    // YYYY-MM-DD (opsional dengan jam): pakai angka apa adanya, jangan lewat UTC.
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (iso) {
      return new Date(
        Number(iso[1]),
        Number(iso[2]) - 1,
        Number(iso[3]),
        Number(iso[4] || 0),
        Number(iso[5] || 0),
        Number(iso[6] || 0)
      );
    }

    // DD/MM/YYYY atau DD-MM-YYYY
    const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (dmy) {
      return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    }

    // "November 2026" (nama bulan tanpa tanggal)
    const monthName = raw.match(/^([A-Za-z]+)\s+(\d{4})$/);
    if (monthName) {
      const idx = MONTH_INDEX.indexOf(monthName[1].toLowerCase());
      if (idx >= 0) return new Date(Number(monthName[2]), idx, 1);
    }

    const parsed = new Date(raw);
    return isNaN(parsed.getTime()) ? new Date(0) : parsed;
  }

  return new Date(0);
}

/**
 * Ubah nilai tanggal apa pun (Date / Timestamp / "YYYY-MM-DD" / "DD/MM/YYYY")
 * menjadi `Timestamp` yang selalu ditulis ke `arus_kas.tanggal`.
 * Mengembalikan `null` bila nilainya kosong / tidak dikenali.
 */
export function toArusKasTimestamp(value: unknown): Timestamp | null {
  if (value === null || value === undefined || value === "") return null;

  if (value instanceof Timestamp) return value;

  const date = parseTanggalArusKas(value);
  // parseTanggalArusKas mengembalikan epoch 0 untuk nilai tak dikenali;
  // epoch 0 sendiri bukan tanggal arus kas yang realistis.
  if (date.getTime() === 0 && value !== 0) return null;

  return Timestamp.fromDate(date);
}
