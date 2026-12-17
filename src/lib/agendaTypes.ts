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

const KATA_KUNCI_WA = /whats\s*app|\bwa\b|no\.?\s*(hp|telp|telepon|wa|whatsapp)|nomor\s*(hp|telp|telepon|wa|whatsapp|handphone)|handphone|\bhp\b|telepon|telp|kontak|phone|mobile/i;

/**
 * Cari nomor WhatsApp pendaftar dari jawaban formulir.
 * Diprioritaskan dari pertanyaan yang labelnya menyebut WA/HP/telepon/kontak,
 * lalu fallback ke jawaban mana pun yang berbentuk nomor telepon valid.
 * Mengembalikan string digit (format 08xx / 628xx) atau null bila tidak ada.
 */
export function cariNomorWhatsApp(
  jawaban: Record<string, unknown> | undefined,
  pertanyaanList: { id: string; pertanyaan: string }[]
): string | null {
  if (!jawaban) return null;
  const isiPerPertanyaan = pertanyaanList
    .map(q => ({ pertanyaan: q.pertanyaan || "", nilai: jawaban[q.id] }))
    .filter(x => typeof x.nilai === "string" && (x.nilai as string).trim() !== "");

  const cocok = (nilai: string) => {
    const digit = nilai.replace(/\D/g, "");
    return digit.length >= 9 && digit.length <= 15 ? digit : null;
  };

  for (const { pertanyaan, nilai } of isiPerPertanyaan) {
    if (KATA_KUNCI_WA.test(pertanyaan)) {
      const nomor = cocok(nilai as string);
      if (nomor) return nomor;
    }
  }
  for (const { nilai } of isiPerPertanyaan) {
    const nomor = cocok(nilai as string);
    if (nomor) return nomor;
  }
  // Field opsional langsung di dokumen pendaftar (bila ada)
  const langsung = (jawaban as { nomorWa?: unknown }).nomorWa;
  if (typeof langsung === "string") {
    const nomor = cocok(langsung);
    if (nomor) return nomor;
  }
  return null;
}

/** Bangun URL wa.me dari nomor Indonesia (08xx / +628xx / 628xx). */
export function buatUrlWhatsApp(nomor: string, pesan?: string): string {
  let clean = nomor.replace(/\D/g, "");
  if (clean.startsWith("0")) clean = "62" + clean.slice(1);
  else if (!clean.startsWith("62")) clean = "62" + clean;
  return `https://wa.me/${clean}${pesan ? `?text=${encodeURIComponent(pesan)}` : ""}`;
}
