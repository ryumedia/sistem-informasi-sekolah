/**
 * Tipe data & helper bersama untuk fitur Survey.
 *
 * Struktur Firestore:
  survey/{surveyId}
    judul, deskripsi, status, tanggalMulai, tanggalSelesai,
    anonim, izinkanSembunyikanNama? (dipakai sebagai flag "anonim" = peserta boleh menyembunyikan nama)
    target: SurveyTarget
    bagian?: SurveyBagian[]   // daftar bagian/section (opsional, urut)
  survey/{surveyId}/pertanyaan/{pid}
    pertanyaan, urutan, tipeJawaban, bobot, pilihan[], bagianId?
  survey/{surveyId}/jawaban/{userId}
    userId, nama, role, cabang, kelas, anonim, submittedAt, updatedAt,
    skor, maxSkor, persentase, jawaban, skorBagian?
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
  /** ID bagian (SurveyBagian.id). Kosong = pertanyaan di luar bagian. */
  bagianId?: string;
}

/**
 * Bagian/section pada survey, mis. "KEPUASAN TERHADAP PROGRAM PENDIDIKAN".
 * Disimpan di dokumen survey (`survey.bagian`) — urutan mengikuti array.
 */
export interface SurveyBagian {
  /** ID unik dalam satu survey (mis. "b_...") */
  id: string;
  nama: string;
  deskripsi?: string;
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
  /** Daftar bagian/section survey (urut). Boleh kosong. */
  bagian?: SurveyBagian[];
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
  /** Skor per bagian, dihitung saat submit (kunci = SurveyBagian.id) */
  skorBagian?: Record<string, SkorBagian>;
}

export interface SkorBagian {
  skor: number;
  maxSkor: number;
  persentase: number;
  /** Jumlah pertanyaan berbobot (>0) pada bagian yang ikut dihitung */
  jumlahDihitung: number;
}

/**
 * Hitung skor (total + per bagian) dari jawaban.
 *
 * Aturan bobot:
 * - Hanya pertanyaan "Pilihan Ganda" yang dihitung.
 * - Bobot pertanyaan 0 = pertanyaan tanpa bobot (mis. Jenis Kelamin):
 *   tidak memengaruhi skor maupun maxSkor. (Jangan pakai `|| 1`!)
 * - "Jumlah dihitung" untuk bagian = pertanyaan pilihan ganda dengan bobot > 0
 *   yang punya minimal satu opsi bobot > 0.
 *
 * `bagianId` pertanyaan harus diisi (`undefined` = di luar bagian). Bila jawaban lama
 * sudah punya `skorBagian`, nilai itu yang dipakai untuk bagian yang sudah tidak ada.
 */
export function hitungSkorSurvey(
  jawabanMap: Record<string, string | number>,
  list: SurveyPertanyaan[],
  bagianList: SurveyBagian[] = []
): { skor: number; maxSkor: number; persentase: number; skorBagian: Record<string, SkorBagian> } {
  let skor = 0;
  let maxSkor = 0;
  const perBagian: Record<string, { skor: number; maxSkor: number; jumlahDihitung: number }> = {};
  for (const b of bagianList) perBagian[b.id] = { skor: 0, maxSkor: 0, jumlahDihitung: 0 };

  for (const p of list) {
    if (p.tipeJawaban !== "Pilihan Ganda" || !p.pilihan || p.pilihan.length === 0) continue;
    const bobotMentah = Number(p.bobot);
    const bobotPertanyaan = Number.isFinite(bobotMentah) ? bobotMentah : 1;
    const maxOpsi = Math.max(...p.pilihan.map((o) => Number(o.bobot) || 0));
    const nilaiMax = maxOpsi * bobotPertanyaan;
    const nilai = (() => {
      const idx = jawabanMap[p.id];
      if (typeof idx === "number" && p.pilihan![idx]) {
        return (Number(p.pilihan![idx].bobot) || 0) * bobotPertanyaan;
      }
      return 0;
    })();

    skor += nilai;
    maxSkor += nilaiMax;

    if (p.bagianId && perBagian[p.bagianId]) {
      perBagian[p.bagianId].skor += nilai;
      perBagian[p.bagianId].maxSkor += nilaiMax;
      if (nilaiMax > 0) perBagian[p.bagianId].jumlahDihitung += 1;
    }
  }

  const skorBagian: Record<string, SkorBagian> = {};
  for (const [id, v] of Object.entries(perBagian)) {
    skorBagian[id] = {
      skor: v.skor,
      maxSkor: v.maxSkor,
      persentase: v.maxSkor > 0 ? Math.round((v.skor / v.maxSkor) * 1000) / 10 : 0,
      jumlahDihitung: v.jumlahDihitung,
    };
  }

  return {
    skor,
    maxSkor,
    persentase: maxSkor > 0 ? Math.round((skor / maxSkor) * 1000) / 10 : 0,
    skorBagian,
  };
}

/** ID bagian "di luar bagian" (untuk pertanyaan lama / belum diberi bagian). */
export const BAGIAN_TANPA = "__TANPA_BAGIAN__";

/** Pilihan bagian untuk form. `null` = tanpa bagian. */
export interface GrupBagian {
  id: string | null;
  nama: string;
  pertanyaan: SurveyPertanyaan[];
}

/**
 * Kelompokkan pertanyaan menurut bagian (urutan: bagian sesuai array `bagianList`,
 * pertanyaan di dalamnya tetap sesuai urutan masukan; pertanyaan tanpa bagian diletakkan di akhir).
 */
export function kelompokkanPertanyaanPerBagian(
  pertanyaanList: SurveyPertanyaan[],
  bagianList: SurveyBagian[] = []
): GrupBagian[] {
  const map = new Map<string | null, SurveyPertanyaan[]>();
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