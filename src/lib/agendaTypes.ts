import type { Timestamp } from "firebase/firestore";

/** Dokumen agenda/{id} — agenda publik yang bisa didaftari umum. */
export interface Agenda {
  id: string;
  nama: string;
  deskripsi?: string;
  coverUrl?: string;
  lokasi?: string;
  tanggalMulai?: Timestamp;
  tanggalSelesai?: Timestamp;
  tanggalPelaksanaan?: Timestamp;
  status?: string;
  createdAt?: Timestamp;
}

export type TipeJawaban = "Jawaban Terbuka" | "Pilihan Ganda" | "Upload File";

/** Dokumen agenda/{agendaId}/pertanyaan/{pertanyaanId}. */
export interface PertanyaanAgenda {
  id: string;
  pertanyaan: string;
  urutan: number;
  tipeJawaban: TipeJawaban;
  pilihan?: string[];
  wajib?: boolean;
}

export type StatusPendaftar = "Baru" | "Ditinjau" | "Diterima" | "Ditolak";

/** Dokumen agenda/{agendaId}/pendaftar/{pendaftarId}. */
export interface PendaftarAgenda {
  id: string;
  agendaId: string;
  agendaNama: string;
  nama: string;
  jawaban: Record<string, unknown>;
  status: StatusPendaftar;
  tanggalDaftar?: Timestamp;
}

/** True bila jawaban berupa URL file hasil upload (string http/https). */
export const isFileUrl = (jawaban: unknown): jawaban is string =>
  typeof jawaban === "string" && /^https?:\/\//.test(jawaban);
