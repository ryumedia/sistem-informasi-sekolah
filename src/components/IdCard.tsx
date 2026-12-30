"use client";

import { QRCodeSVG } from "qrcode.react";
import { User } from "lucide-react";

export interface IdCardData {
  /** "Guru" (termasuk staf) atau "Siswa" */
  jenis: "Guru" | "Siswa";
  nama: string;
  /** foto base64 / URL */
  foto?: string;
  /** Jabatan (guru/staf) — mis. role/jabatan */
  jabatan?: string;
  /** NIY (guru/staf) */
  niy?: string;
  /** NISN (siswa) */
  nisn?: string;
  /** Kelas (siswa) */
  kelas?: string;
  /** Cabang/lokasi sekolah */
  cabang?: string;
  /** ID untuk QR code (docId / uid) */
  qrValue: string;
}

/**
 * Kartu identitas ukuran KTP **potret** (54 × 85,6 mm).
 *
 * Dimensi render: 319 × 506 px pada 96dpi (skala 6: 54mm ≈ 319px × 96/25.4 …).
 * Untuk PNG, html-to-image akan merender pada pixelRatio 3 → ± 957 × 1518 px
 * (setara 300dpi untuk 54×85,6 mm → 957×1518 px).
 */
export const ID_CARD_W = 300;
export const ID_CARD_H = 400;

export default function IdCard({ data }: { data: IdCardData }) {
  const isGuru = data.jenis === "Guru";
  return (
    <div
      style={{ width: ID_CARD_W, height: ID_CARD_H }}
      className="relative overflow-hidden rounded-2xl bg-white shadow-lg border border-gray-200 flex flex-col"
    >
      {/* Header ungu */}
      <div className="bg-[#581c87] text-white px-3 py-2 flex items-center gap-2 shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="Logo Sekolah" className="w-7 h-7 object-contain shrink-0" />
        {/* Dua baris teks: rata kiri + sejajar vertikal dengan logo.
            items-start + text-left memastikan huruf awal kedua baris rata kiri. */}
        <div className="flex flex-col items-start justify-center min-w-0 text-left">
          <p className="w-full text-[10px] font-bold leading-none text-left truncate">SEKOLAH MAIN RIANG</p>
          <p className="w-full text-[8px] text-purple-200 leading-none mt-1 text-left truncate">
            Kartu Identitas {isGuru ? "Guru & Staf" : "Siswa"}
          </p>
        </div>
      </div>

      {/* Foto: digeser ke kiri via pr-* (menambah ruang kanan) agar terasa pas di tengah.
          Nota: kalau masih kurang ke kiri, naikkan angka pr-* (pr-3 → pr-6 → pr-9). */}
      <div className="flex justify-center pt-4 pl-3 pr-6 shrink-0">
        <div className="w-[124px] h-[156px] rounded-xl overflow-hidden bg-purple-50 border-2 border-[#581c87]/20 flex items-center justify-center">
          {data.foto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.foto} alt={data.nama} className="w-full h-full object-cover" />
          ) : (
            <User className="w-14 h-14 text-[#581c87]/40" />
          )}
        </div>
      </div>

      {/* Identitas: Nama + NIY/NISN (nomor saja, tanpa label) + baris Kelas (siswa) / Jabatan (guru).
          Semua terpusat (text-center) di ruang konten agar selaras dengan blok foto. */}
      <div className="pl-3 pr-6 pt-3 text-center shrink-0">
        <p className="text-[15px] font-bold text-gray-900 leading-tight break-words">
          {data.nama || "-"}
        </p>
        {/* NIY (guru) / NISN (siswa) — nomor saja tanpa tulisan label */}
        <p className="text-[11px] font-semibold text-gray-700 mt-0.5">
          {isGuru ? data.niy || "" : data.nisn || ""}
        </p>
        {/* Kelas (siswa) / Jabatan (guru), dan Cabang — tanpa label */}
        <p className="text-[11px] font-medium text-[#581c87] mt-0.5">
          {isGuru
            ? data.jabatan || "Guru"
            : data.kelas || "-"}
        </p>
        {data.cabang && (
          <p className="text-[10px] text-gray-600 mt-0.5">{data.cabang}</p>
        )}
      </div>

      {/* QR di bawah: ukuran diperkecil (64) & digeser ke kiri dengan `pr-*` agar center dengan foto */}
      <div className="flex-1 flex items-end justify-center pt-2 pb-3 pl-3 pr-6">
        <div className="p-1 bg-white border border-gray-200 rounded-lg">
          <QRCodeSVG value={data.qrValue || "no-id"} size={64} level="M" />
        </div>
      </div>

      {/* Pita bawah: ikut memanfaatkan padding kartu, tidak lagi keluar kotak */}
      <div className="mx-2 mb-2 h-2 rounded-full bg-[#581c87] shrink-0" />
    </div>
  );
}