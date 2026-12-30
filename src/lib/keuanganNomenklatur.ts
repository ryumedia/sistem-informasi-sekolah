/**
 * Helper penamaan nomenklatur keuangan.
 *
 * Struktur kode:
 *   - kode       = level jenis/top, mis. "O" (OPEX), "C", "R"
 *   - grup       = kode grup (angka), mis. "4" — unik per (kodeInduk + grup),
 *                  jadi "O-4" dan "C-4" boleh ada bersamaan
 *   - nomorAkun  = nomor akun di dalam grup, mis. "100"
 *   - namaItem   = nama singkat item, mis. "Tagihan Listrik"
 *
 * Nama tampil yang disimpan di `nomenklatur_keuangan.nama` (dipakai dropdown,
 * filter, dan transaksi pengajuan / arus kas):
 *   `${kode}-${grup}${nomorAkun} ${namaItem}`  →  "O-4100 Tagihan Listrik"
 */

export const formatKodeNomenklatur = (
  kode: string,
  grup: string,
  nomorAkun: string
): string => `${kode}-${grup}${nomorAkun}`;

export const buildNamaNomenklatur = (
  kode: string,
  grup: string,
  nomorAkun: string,
  namaItem: string
): string => `${formatKodeNomenklatur(kode, grup, nomorAkun)} ${namaItem.trim()}`.trim();

/** Label grup lengkap, mis. "O-4 LANGGANAN DAYA, JASA & UTILITY". */
export const buildLabelGrup = (
  kodeInduk: string,
  kode: string,
  nama: string
): string => `${kodeInduk}-${kode} ${nama}`.trim();

/**
 * Normalisasi kode: trim + uppercase.
 * Kode OPEX pakai huruf O (bukan angka 0), jadi input kecil seperti "o"
 * diseragamkan menjadi "O".
 */
export const normalizeKode = (value: string): string => value.trim().toUpperCase();