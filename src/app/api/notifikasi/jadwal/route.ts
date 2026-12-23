import { NextResponse } from "next/server";
import { db } from "@/lib/firebase-admin";

const normalizePhoneNumber = (value: unknown) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits || /^0+$/.test(digits)) return "";
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("62")) return digits;
  return `62${digits}`;
};

// Tanggal jadwal disimpan sebagai string 'yyyy-MM-dd'
const formatTanggalJadwal = (tanggal: unknown) => {
  const raw = String(tanggal ?? "").trim();
  if (!raw) return "";
  const parts = raw.split("-").map(Number);
  if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    return date.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
  }
  return raw;
};

const renderTemplate = (template: string, data: Record<string, unknown>) =>
  template
    .replaceAll("{nama}", String(data.nama ?? ""))
    .replaceAll("{namaJadwal}", String(data.namaJadwal ?? ""))
    .replaceAll("{cabang}", String(data.cabang ?? ""))
    .replaceAll("{tanggalJadwal}", String(data.tanggalJadwal ?? ""))
    .replaceAll("{waktuMulai}", String(data.waktuMulai ?? ""))
    .replaceAll("{waktuSelesai}", String(data.waktuSelesai ?? ""));

export async function POST(request: Request) {
  try {
    const { jadwalId, pesertaId } = await request.json();
    if (!jadwalId || typeof jadwalId !== "string" || !pesertaId || typeof pesertaId !== "string") {
      return NextResponse.json({ error: "jadwalId dan pesertaId wajib diisi." }, { status: 400 });
    }

    const pesertaRef = db.collection("jadwal").doc(jadwalId).collection("peserta").doc(pesertaId);
    const pesertaSnap = await pesertaRef.get();
    if (!pesertaSnap.exists) {
      return NextResponse.json({ error: "Data peserta jadwal tidak ditemukan." }, { status: 404 });
    }

    const peserta = pesertaSnap.data() || {};

    // Data jadwal (nama) untuk variabel {namaJadwal}
    const jadwalSnap = await db.collection("jadwal").doc(jadwalId).get();
    const jadwal = jadwalSnap.exists ? (jadwalSnap.data() || {}) : {};
    const namaJadwal = String(jadwal.namaJadwal || jadwal.nama || "-");

    // 1. Ambil data siswa untuk nomor WA
    let siswaSnap = null;
    if (pesertaId) {
      siswaSnap = await db.collection("siswa").doc(pesertaId).get();
    }
    const siswa = siswaSnap?.exists ? siswaSnap?.data() : null;
    const noWA = normalizePhoneNumber(siswa?.noWA);

    // 2. Jika nomor WA tidak ada, lewati pengiriman tetapi tetap sukses
    if (!noWA) {
      await pesertaRef.update({
        notifikasiJadwal: {
          status: "dilewati",
          reason: "Nomor WhatsApp siswa tidak tersedia.",
          sentAt: new Date(),
        },
      });
      return NextResponse.json({ success: true, skipped: true, reason: "Nomor WhatsApp tidak tersedia." });
    }

    // 3. Temukan cabang untuk menggunakan API Starsender cabang (cabang siswa, fallback ke cabang peserta)
    const namaCabang = String(peserta.cabang || siswa?.cabang || "");
    let cabangSnap = null;
    if (namaCabang) {
      cabangSnap = await db.collection("cabang").where("nama", "==", namaCabang).limit(1).get();
    }

    const cabang = cabangSnap && !cabangSnap.empty ? cabangSnap.docs[0].data() : null;
    const apiKey = cabang?.apiStarsender;

    if (typeof apiKey !== "string" || !apiKey.trim()) {
      await pesertaRef.update({
        notifikasiJadwal: {
          status: "gagal",
          reason: "API Starsender cabang tidak ditemukan.",
          sentAt: new Date(),
        },
      });
      return NextResponse.json({ success: true, skipped: true, reason: "API Starsender cabang tidak ditemukan." });
    }

    // 4. Ambil template pesan
    const templateSnap = await db.collection("template_notifikasi").doc("jadwal").get();
    const template = templateSnap.data()?.templatePesan;

    if (typeof template !== "string" || !template.trim()) {
      await pesertaRef.update({
        notifikasiJadwal: {
          status: "gagal",
          reason: "Template notifikasi jadwal belum tersedia.",
          sentAt: new Date(),
        },
      });
      return NextResponse.json({ success: true, skipped: true, reason: "Template notifikasi jadwal belum tersedia." });
    }

    // 5. Siapkan dan kirim pesan
    const message = renderTemplate(template, {
      nama: peserta.nama ?? siswa?.nama ?? "",
      namaJadwal,
      cabang: namaCabang,
      tanggalJadwal: formatTanggalJadwal(peserta.tanggalJadwal),
      waktuMulai: peserta.waktuMulai ?? "",
      waktuSelesai: peserta.waktuSelesai ?? "",
    });
    const endpoint = process.env.STARSENDER_API_URL || "https://api.starsender.online/api/send";

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: apiKey.trim(),
      },
      body: JSON.stringify({
        messageType: "text",
        to: noWA,
        body: message,
      }),
    });

    const responseBody = await response.text();
    let parsedBody: { success?: boolean; message?: string } | null = null;
    try {
      parsedBody = JSON.parse(responseBody) as { success?: boolean; message?: string };
    } catch {
      // Respons non-JSON tetap ditangani berdasarkan status HTTP.
    }

    const isSent = response.ok && parsedBody?.success !== false;

    await pesertaRef.update({
      notifikasiJadwal: {
        status: isSent ? "terkirim" : "gagal",
        recipient: noWA,
        sentAt: new Date(),
        error: isSent ? null : `Starsender HTTP ${response.status}: ${responseBody.slice(0, 500)}`,
      },
    });

    if (!isSent) {
      return NextResponse.json({ success: true, skipped: true, reason: `Gagal mengirim pesan WhatsApp: HTTP ${response.status}` });
    }

    return NextResponse.json({ success: true, sent: true });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Kesalahan tidak diketahui";
    console.error("Gagal mengirim notifikasi jadwal:", errorMessage);
    return NextResponse.json({ error: "Gagal mengirim notifikasi jadwal.", details: errorMessage }, { status: 500 });
  }
}
