/**
 * Tipe data & helper bersama untuk fitur Survey.
 *
 * Struktur Firestore:
 *   survey/{surveyId}
 *     judul, deskripsi, status, tanggalMulai, tanggalSelesai,
 *     anonim, izinkanSembunyikanNama? (dipakai sebagai flag "anonim" = peserta boleh menyembunyikan nama)
 *     target: SurveyTarget
 *   survey/{surveyId}/pertanyaan/{pid}
 *     pertanyaan, urutan, tipeJawaban, bobot, pilihan[]
 *   survey/{surveyId}/jawaban/{userId}
 *     userId, nama, role, cabang, kelas, anonim, submittedAt, updatedAt,
 *     skor, maxSkor, persentase, jawaban
 */

import { Timestamp } from "firebase/firestore";

// Nilai sentinel untuk pilihan "Semua ..." (sama seperti pola di fitur dokumen)
export const S_SEMUA_CABANG = "__SEMUA_CABANG__";
export const S_SEMUA_KELAS = "__SEMUA_KELAS__";
export const TANPA_KELAS = "__TANPA_KELAS__";

export type SurveyStatus = "draf" | "aktif" | "ditutup";
export type SurveyAudiens = "semua_user" | "role";
export type SurveyRole = "Kepala Sekolah" | "Guru" | "Siswa";

export interface SurveyPilihan {
  teks: string;
  bobot: number;
}

export interface SurveyPertanyaan {
  id: string;
  pertanyaan: string;
  urutan: number;
  tipeJawaban: "Jawaban Terbuka" | "Pilihan Ganda";
  /** Bobot/pengali pertanyaan (hanya bermakna untuk Pilihan Ganda) */
  bobot: number;
  /** Opsi pilihan ganda, masing-masing punya bobot */
  pilihan?: SurveyPilihan[];
}

export interface SurveyTarget {
  /** semua_user = semua yang login; role = berdasarkan role */
  audiens: SurveyAudiens;
  /** Hanya bila audiens=role. KS selalu berarti semua cabang. */
  role?: SurveyRole;
  /** Nama cabang, atau S_SEMUA_CABANG. Tidak berlaku untuk KS. Opsional. */
  cabang?: string;
  /** Nama kelas, TANPA_KELAS, atau S_SEMUA_KELAS. Hanya untuk Siswa. Opsional. */
  kelas?: string;
}

export interface Survey {
  id: string;
  judul: string;
  deskripsi?: string;
  status: SurveyStatus;
  tanggalMulai?: Timestamp | { toDate: () => Date } | Date | null;
  tanggalSelesai?: Timestamp | { toDate: () => Date } | Date | null;
  /** Bila true, peserta boleh memilih menyembunyikan nama pada hasil */
  anonim?: boolean;
  createdAt?: Timestamp | { toDate: () => Date } | Date | null;
  target: SurveyTarget;
}

export interface SurveyJawaban {
  id: string;
  userId: string;
  nama: string;
  role: string;
  cabang?: string;
  kelas?: string;
  anonim: boolean;
  submittedAt?: Timestamp | { toDate: () => Date } | Date | null;
  updatedAt?: Timestamp | { toDate: () => Date } | Date | null;
  skor: number;
  maxSkor: number;
  persentase: number;
  /** Jawaban: pilihan ganda = index opsi (number), terbuka = string */
  jawaban: Record<string, string | number>;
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
 * Survey dianggap "aktif" bila statusnya aktif ATAU (tanpa status) berada dalam periode.
 * Dianggap "bisa diisi" bila status aktif DAN sekarang dalam periode inklusif.
 */
export function isSurveyDalamPeriode(survey: Survey, now: Date = new Date()): boolean {
  const mulai = tsToDate(survey.tanggalMulai);
  const selesai = tsToDate(survey.tanggalSelesai);
  if (mulai && now < mulai) return false;
  if (selesai) {
    // Selesai sampai akhir hari tanggal selesai
    const endOfDay = new Date(selesai.getFullYear(), selesai.getMonth(), selesai.getDate(), 23, 59, 59, 999);
    if (now > endOfDay) return false;
  }
  return true;
}

/** Bisa diisi bila status "aktif" dan dalam periode. */
export function isSurveyBisaDiisi(survey: Survey, now: Date = new Date()): boolean {
  return survey.status === "aktif" && isSurveyDalamPeriode(survey, now);
}

/** Tampilan status yang lebih ramah terhadap periode/status. */
export function getSurveyStatusLabel(survey: Survey, now: Date = new Date()): "draf" | "aktif" | "selesai" {
  if (survey.status === "draf") return "draf";
  if (survey.status === "ditutup") return "selesai";
  if (!isSurveyDalamPeriode(survey, now)) {
    const mulai = tsToDate(survey.tanggalMulai);
    if (mulai && now < mulai) return "draf";
    return "selesai";
  }
  return "aktif";
}

export interface UserSurveyInfo {
  id?: string;
  nama?: string;
  role?: string;
  cabang?: string;
  kelas?: string;
  email?: string;
}

/** Normalisasi role untuk pengecekan keanggotaan audiens (Asisten Guru = Guru). */
export function normalizeSurveyRole(role?: string | null): string {
  return role === "Asisten Guru" ? "Guru" : role || "";
}

/**
 * Cek apakah user cocok dengan target survey (boleh MENGISI).
 *
 * Aturan:
 * - audiens "semua_user" -> semua user login boleh.
 * - audiens "role":
 *     * Kepala Sekolah -> semua KS (semua cabang, tanpa filter cabang/kelas).
 *     * Guru -> semua Guru/Asisten Guru; bila target.cabang diset (bukan semua) harus cocok cabang.
 *     * Siswa -> semua Siswa; bila cabang diset harus cocok cabang;
 *               bila kelas diset harus cocok kelas (TANPA_KELAS menuntut kelas kosong/"-")
 *               atau S_SEMUA_KELAS berarti semua kelas.
 */
export function cocokTargetSurvey(survey: Survey, user: UserSurveyInfo | null): boolean {
  if (!user) return false;
  const target = survey.target;
  if (!target) return true;

  if (target.audiens === "semua_user") return true;

  const role = normalizeSurveyRole(user.role);
  if (target.role === "Kepala Sekolah") {
    return role === "Kepala Sekolah";
  }

  if (target.role === "Guru") {
    if (role !== "Guru") return false;
    if (target.cabang && target.cabang !== S_SEMUA_CABANG && user.cabang) {
      return user.cabang === target.cabang;
    }
    if (target.cabang && target.cabang !== S_SEMUA_CABANG && !user.cabang) return false;
    return true;
  }

  if (target.role === "Siswa") {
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
    return true;
  }

  return false;
}

/**
 * Cek apakah user boleh MELIHAT HASIL survey (di panel admin).
 *
 * - Admin & Direktur -> semua survey.
 * - Kepala Sekolah -> hanya survey yang target-nya:
 *     (a) semua_user (semua)
 *     (b) role Guru/Siswa dengan cabang = S_SEMUA_CABANG (global)
 *     (c) role ber-cabang = cabang KS itu sendiri
 *   KS selalu boleh melihat seluruh hasil survey tersebut.
 * - Role lain -> false.
 */
export function bolehLihatHasilSurvey(survey: Survey, user: UserSurveyInfo | null): boolean {
  const role = normalizeSurveyRole(user?.role);
  if (role === "Admin" || role === "Direktur") return true;
  if (role !== "Kepala Sekolah") return false;

  const t = survey.target;
  if (!t) return false;
  if (t.audiens === "semua_user") return true;
  // Target KS -> semua KS melihat hasilnya
  if (t.role === "Kepala Sekolah") return true;
  // Global (semua cabang)
  if (t.cabang === S_SEMUA_CABANG || !t.cabang) return true;
  // Per cabang -> cocokkan dengan cabang KS
  return !!user?.cabang && t.cabang === user.cabang;
}

/** Apakah user adalah Admin (satu-satunya pembuat/editor survey). */
export function isSurveyAdmin(user: UserSurveyInfo | null): boolean {
  return normalizeSurveyRole(user?.role) === "Admin";
}

/** Label target untuk tampilan. */
export function getTargetLabel(t: SurveyTarget | undefined): string {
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