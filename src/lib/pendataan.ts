/**
 * Tipe data & helper bersama untuk fitur Pendataan.
 *
 * Mirip fitur Survey (survey/{id}) tetapi TANPA skor & bobot — hanya pertanyaan.
 * Tambahan:
 *  - Target bisa dipersempit ke beberapa orang saja (guru / siswa tertentu).
 *  - Bentuk jawaban: Jawaban Terbuka, Pilihan Ganda, Kota Centang (pilih >1 opsi).
 *
 * Struktur Firestore:
 *   pendataan/{pendataanId}
 *     judul, deskripsi, status, tanggalMulai, tanggalSelesai,
 *     anonim? (peserta boleh menyembunyikan nama), target: PendataanTarget,
 *     bagian?: PendataanBagian[]
 *   pendataan/{pendataanId}/pertanyaan/{pid}
 *     pertanyaan, urutan, tipeJawaban, pilihan[], bagianId?
 *   pendataan/{pendataanId}/jawaban/{userId}
 *     userId, nama, role, cabang, kelas, anonim, submittedAt, updatedAt, jawaban
 *
 * Nilai `jawaban` per pertanyaan:
 *  - Jawaban Terbuka  -> string
 *  - Pilihan Ganda    -> number (index opsi terpilih)
 *  - Kota Centang     -> number[] (array index opsi yang dipilih)
 */

import { Timestamp } from "firebase/firestore";

// Nilai sentinel untuk pilihan "Semua ..." (sama seperti pola di fitur survey)
export const S_SEMUA_CABANG = "__SEMUA_CABANG__";
export const S_SEMUA_KELAS = "__SEMUA_KELAS__";
export const TANPA_KELAS = "__TANPA_KELAS__";

export type PendataanStatus = "draf" | "aktif" | "ditutup";
export type PendataanAudiens = "semua_user" | "role";
export type PendataanRole = "Kepala Sekolah" | "Guru" | "Siswa";
export type PendataanTipeJawaban = "Jawaban Terbuka" | "Pilihan Ganda" | "Kota Centang";

/** Nilai jawaban untuk satu pertanyaan (lihat penjelasan di atas). */
export type PendataanJawabanNilai = string | number | number[];
export type PendataanJawabanMap = Record<string, PendataanJawabanNilai>;

export interface PendataanPilihan {
  teks: string;
}

export interface PendataanPertanyaan {
  id: string;
  pertanyaan: string;
  urutan: number;
  tipeJawaban: PendataanTipeJawaban;
  /** Opsi untuk Pilihan Ganda / Kota Centang */
  pilihan?: PendataanPilihan[];
  /** ID bagian (PendataanBagian.id). Kosong = pertanyaan di luar bagian. */
  bagianId?: string;
}

export interface PendataanBagian {
  /** ID unik dalam satu pendataan (mis. "b_...") */
  id: string;
  nama: string;
  deskripsi?: string;
}

/** Identitas orang tertentu yang menjadi target (guru / siswa). */
export interface PendataanOrang {
  /** ID dokumen user (guru/siswa/caregivers) */
  id: string;
  nama: string;
  role?: string;
  cabang?: string;
  kelas?: string;
  email?: string;
  /** Status user (untuk siswa: "Aktif"/lainnya) */
  status?: string;
}

export interface PendataanTarget {
  /** semua_user = semua yang login; role = berdasarkan role */
  audiens: PendataanAudiens;
  /** Hanya bila audiens=role. KS selalu berarti semua cabang. */
  role?: PendataanRole;
  /** Nama cabang, atau S_SEMUA_CABANG. Tidak berlaku untuk KS. Opsional. */
  cabang?: string;
  /** Nama kelas, TANPA_KELAS, atau S_SEMUA_KELAS. Hanya untuk Siswa. Opsional. */
  kelas?: string;
  /**
   * Hanya bila filter "beberapa orang" dipakai: daftar ID orang (guru/siswa) yang
   * dituju. Kosong / tidak ada = seluruh yang cocok dengan filter role-cabang-kelas.
   */
  orangIds?: string[];
  /** Jumlah orang pada target.orangIds (untuk label cepat tanpa membaca array). */
  jumlahOrang?: number;
}

export interface Pendataan {
  id: string;
  judul: string;
  deskripsi?: string;
  status: PendataanStatus;
  tanggalMulai?: Timestamp | { toDate: () => Date } | Date | null;
  tanggalSelesai?: Timestamp | { toDate: () => Date } | Date | null;
  /** Bila true, peserta boleh memilih menyembunyikan nama pada hasil (tidak dipakai pada pendataan: selalu tercatat) */
  anonim?: boolean;
  /** Daftar bagian/section survey (urut). Boleh kosong. */
  bagian?: PendataanBagian[];
  createdAt?: Timestamp | { toDate: () => Date } | Date | null;
  target: PendataanTarget;
}

export interface PendataanJawaban {
  id: string;
  userId: string;
  nama: string;
  role: string;
  cabang?: string;
  kelas?: string;
  anonim: boolean;
  submittedAt?: Timestamp | { toDate: () => Date } | Date | null;
  updatedAt?: Timestamp | { toDate: () => Date } | Date | null;
  /** Jawaban per pertanyaan (lihat PendataanJawabanNilai) */
  jawaban: PendataanJawabanMap;
}

/** ID bagian "di luar bagian" (untuk pertanyaan yang belum diberi bagian). */
export const BAGIAN_TANPA = "__TANPA_BAGIAN__";

/** Pilihan bagian untuk form. `null` = tanpa bagian. */
export interface GrupBagian {
  id: string | null;
  nama: string;
  pertanyaan: PendataanPertanyaan[];
}

/**
 * Kelompokkan pertanyaan menurut bagian (urutan: bagian sesuai array `bagianList`,
 * pertanyaan di dalamnya tetap sesuai urutan masukan; pertanyaan tanpa bagian diletakkan di akhir).
 */
export function kelompokkanPertanyaanPerBagian(
  pertanyaanList: PendataanPertanyaan[],
  bagianList: PendataanBagian[] = []
): GrupBagian[] {
  const map = new Map<string | null, PendataanPertanyaan[]>();
  for (const b of bagianList) map.set(b.id, []);
  map.set(null, []);

  for (const p of pertanyaanList) {
    const key = p.bagianId && map.has(p.bagianId) ? p.bagianId : null;
    map.get(key)!.push(p);
  }

  const hasil: GrupBagian[] = [];
  for (const b of bagianList) {
    const qs = map.get(b.id) || [];
    if (qs.length > 0) hasil.push({ id: b.id, nama: b.nama, pertanyaan: qs });
  }
  const tanpa = map.get(null) || [];
  if (tanpa.length > 0) hasil.push({ id: null, nama: "Tanpa Bagian", pertanyaan: tanpa });
  return hasil;
}

/** Konversi timestamp-like (Timestamp/Date/object) ke Date, atau null. */
export function tsToDate(v: unknown): Date | null {
  if (!v) return null;
  if (v instanceof Date) return v;
  if (typeof v === "object" && v !== null && "toDate" in v && typeof (v as { toDate: unknown }).toDate === "function") {
    return (v as { toDate: () => Date }).toDate();
  }
  if (typeof v === "number" || typeof v === "string") {
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/**
 * Pendataan dianggap "bisa diisi" bila status "aktif" DAN sekarang dalam periode inklusif.
 */
export function isPendataanDalamPeriode(pendataan: Pendataan, now: Date = new Date()): boolean {
  const mulai = tsToDate(pendataan.tanggalMulai);
  const selesai = tsToDate(pendataan.tanggalSelesai);
  if (mulai && now < mulai) return false;
  if (selesai) {
    // Selesai sampai akhir hari tanggal selesai
    const endOfDay = new Date(selesai.getFullYear(), selesai.getMonth(), selesai.getDate(), 23, 59, 59, 999);
    if (now > endOfDay) return false;
  }
  return true;
}

/** Bisa diisi bila status "aktif" dan dalam periode. */
export function isPendataanBisaDiisi(pendataan: Pendataan, now: Date = new Date()): boolean {
  return pendataan.status === "aktif" && isPendataanDalamPeriode(pendataan, now);
}

/** Tampilan status yang lebih ramah terhadap periode/status. */
export function getPendataanStatusLabel(
  pendataan: Pendataan,
  now: Date = new Date()
): "draf" | "aktif" | "selesai" {
  if (pendataan.status === "draf") return "draf";
  if (pendataan.status === "ditutup") return "selesai";
  if (!isPendataanDalamPeriode(pendataan, now)) {
    const mulai = tsToDate(pendataan.tanggalMulai);
    if (mulai && now < mulai) return "draf";
    return "selesai";
  }
  return "aktif";
}

export interface UserPendataanInfo {
  id?: string;
  nama?: string;
  role?: string;
  cabang?: string;
  kelas?: string;
  email?: string;
}

/** Normalisasi role untuk pengecekan keanggotaan audiens (Asisten Guru = Guru). */
export function normalizePendataanRole(role?: string | null): string {
  return role === "Asisten Guru" ? "Guru" : role || "";
}

/**
 * Cek apakah user cocok dengan target pendataan (boleh MENGISI).
 *
 * Aturan sama dengan survey, ditambah:
 * - Bila `target.orangIds` terisi (beberapa orang pilihan), user harus ada di
 *   daftar tersebut (dicocokkan dengan ID dokumen user, atau email bila ID tidak
 *   tersedia). Pengecekan role/cabang/kelas tetap berlaku.
 */
export function cocokTargetPendataan(pendataan: Pendataan, user: UserPendataanInfo | null): boolean {
  if (!user) return false;
  const target = pendataan.target;
  if (!target) return true;

  if (target.audiens === "semua_user") return true;

  const role = normalizePendataanRole(user.role);
  if (target.role === "Kepala Sekolah") {
    if (role !== "Kepala Sekolah") return false;
  } else if (target.role === "Guru") {
    if (role !== "Guru") return false;
    if (target.cabang && target.cabang !== S_SEMUA_CABANG) {
      if (!user.cabang || user.cabang !== target.cabang) return false;
    }
  } else if (target.role === "Siswa") {
    if (role !== "Siswa") return false;
    if (target.cabang && target.cabang !== S_SEMUA_CABANG) {
      if (!user.cabang || user.cabang !== target.cabang) return false;
    }
    if (target.kelas && target.kelas !== S_SEMUA_KELAS) {
      const kosong = (v?: string) => !v || !v.trim() || v.trim() === "-";
      if (target.kelas === TANPA_KELAS) {
        if (!kosong(user.kelas)) return false;
      } else if ((user.kelas || "") !== target.kelas) {
        return false;
      }
    }
  } else {
    return false;
  }

  // Target beberapa orang tertentu
  if (target.orangIds && target.orangIds.length > 0) {
    const matchId = !!user.id && target.orangIds.includes(user.id);
    return matchId;
  }

  return true;
}

/**
 * Cek apakah user boleh MELIHAT HASIL pendataan (di panel admin).
 *
 * - Admin & Direktur -> semua pendataan.
 * - Kepala Sekolah -> semua_user, target KS, atau target cabang global / cabangnya sendiri.
 * - Role lain -> false.
 */
export function bolehLihatHasilPendataan(pendataan: Pendataan, user: UserPendataanInfo | null): boolean {
  const role = normalizePendataanRole(user?.role);
  if (role === "Admin" || role === "Direktur") return true;
  if (role !== "Kepala Sekolah") return false;

  const t = pendataan.target;
  if (!t) return false;
  if (t.audiens === "semua_user") return true;
  if (t.role === "Kepala Sekolah") return true;
  if (t.cabang === S_SEMUA_CABANG || !t.cabang) return true;
  return !!user?.cabang && t.cabang === user.cabang;
}

/** Apakah user adalah Admin (satu-satunya pembuat/editor pendataan). */
export function isPendataanAdmin(user: UserPendataanInfo | null): boolean {
  return normalizePendataanRole(user?.role) === "Admin";
}

/** Label target untuk tampilan. */
export function getTargetLabel(t: PendataanTarget | undefined): string {
  if (!t) return "-";
  if (t.audiens === "semua_user") return "Semua User";
  const role = t.role || "-";
  if (role === "Kepala Sekolah") return "Kepala Sekolah (Semua Cabang)";
  const cabangLabel = !t.cabang || t.cabang === S_SEMUA_CABANG ? "Semua Cabang" : t.cabang;
  let label = `${role} • ${cabangLabel}`;
  if (role === "Siswa") {
    const kelasLabel =
      !t.kelas || t.kelas === S_SEMUA_KELAS
        ? "Semua Kelas"
        : t.kelas === TANPA_KELAS
          ? "Tanpa Kelas"
          : t.kelas;
    label += ` • ${kelasLabel}`;
  }
  const jumlahOrang = t.orangIds?.length || t.jumlahOrang || 0;
  if (jumlahOrang > 0) label += ` • ${jumlahOrang} orang terpilih`;
  return label;
}

/** Label status untuk badge. */
export function getStatusBadgeClass(status: "draf" | "aktif" | "selesai"): string {
  switch (status) {
    case "aktif":
      return "bg-green-100 text-green-800";
    case "selesai":
      return "bg-gray-100 text-gray-700";
    default:
      return "bg-yellow-100 text-yellow-800";
  }
}

/** Apakah jawaban untuk satu pertanyaan sudah terisi (dipakai validasi & progres). */
export function isJawabanTerisi(p: PendataanPertanyaan, v: PendataanJawabanNilai | undefined): boolean {
  if (v === undefined || v === null) return false;
  if (p.tipeJawaban === "Kota Centang") {
    return Array.isArray(v) && v.length > 0;
  }
  if (p.tipeJawaban === "Pilihan Ganda") {
    return typeof v === "number" && v >= 0;
  }
  return typeof v === "string" && v.trim() !== "";
}

/** Teks jawaban (untuk tampilan/ekspor) dari satu nilai jawaban. */
export function formatJawabanTeks(p: PendataanPertanyaan, v: PendataanJawabanNilai | undefined): string {
  if (v === undefined || v === null || v === "") return "-";
  if (p.tipeJawaban === "Kota Centang") {
    if (!Array.isArray(v) || v.length === 0) return "-";
    return v
      .map((i) => p.pilihan?.[i]?.teks ?? "")
      .filter(Boolean)
      .join(", ") || "-";
  }
  if (p.tipeJawaban === "Pilihan Ganda") {
    if (typeof v !== "number") return "-";
    return p.pilihan?.[v]?.teks ?? "-";
  }
  return typeof v === "string" ? v : "-";
}

/**
 * Tipe jawaban lama/tidak dikenal dinormalisasi agar halaman aman menampilkannya.
 */
export function normalisasiTipeJawaban(t?: string | null): PendataanTipeJawaban {
  if (t === "Pilihan Ganda" || t === "Kota Centang") return t;
  return "Jawaban Terbuka";
}
