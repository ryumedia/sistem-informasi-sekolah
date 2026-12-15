import { NextResponse } from "next/server";
import { db } from "@/lib/firebase-admin";

const normalizePhoneNumber = (value: unknown) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits || /^0+$/.test(digits)) return "";
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("62")) return digits;
  return `62${digits}`;
};

// Field tanggal di Firestore berformat "YYYY-MM-DD", waktu berformat "HH:mm".
// Tanggal diformat ke bahasa Indonesia: Senin, 17 November 2026
const formatTanggalTrial = (value: unknown) => {
  if (value && typeof value === "object") {
    const obj = value as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof obj.toDate === "function") {
      const date = obj.toDate();
      return isNaN(date.getTime())
        ? ""
        : date.toLocaleDateString("id-ID", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    }
    if (typeof obj.seconds === "number") {
      return formatTanggalTrial(new Date(obj.seconds * 1000));
    }
    if (typeof obj._seconds === "number") {
      return formatTanggalTrial(new Date(obj._seconds * 1000));
    }
  }
  if (value instanceof Date) {
    return isNaN(value.getTime())
      ? ""
      : value.toLocaleDateString("id-ID", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  }

  const raw = String(value ?? "").trim();
  if (!raw) return "";

  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return isNaN(date.getTime())
      ? raw
      : date.toLocaleDateString("id-ID", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  }

  const parsed = new Date(raw);
  return isNaN(parsed.getTime())
    ? raw
    : parsed.toLocaleDateString("id-ID", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
};

const renderTemplate = (template: string, data: Record<string, unknown>) =>
  template
    .replaceAll("{namaAnak}", String(data.namaAnak ?? ""))
    .replaceAll("{lokasi}", String(data.lokasi ?? ""))
    .replaceAll("{tanggal}", formatTanggalTrial(data.tanggal))
    .replaceAll("{waktu}", String(data.waktu ?? ""))
    .replaceAll("{status}", String(data.status ?? "Baru"));

export async function POST(request: Request) {
  try {
    const { pendaftaranId } = await request.json();
    if (!pendaftaranId || typeof pendaftaranId !== "string") {
      return NextResponse.json({ error: "pendaftaranId wajib diisi." }, { status: 400 });
    }

    const pendaftaranRef = db.collection("pendaftaran_trial").doc(pendaftaranId);
    const pendaftaranSnap = await pendaftaranRef.get();
    if (!pendaftaranSnap.exists) {
      return NextResponse.json({ error: "Data pendaftaran trial class tidak ditemukan." }, { status: 404 });
    }

    const pendaftaran = pendaftaranSnap.data() || {};
    const [templateSnap, cabangSnap] = await Promise.all([
      db.collection("template_notifikasi").doc("trial_class").get(),
      db.collection("cabang").where("nama", "==", pendaftaran.lokasi).limit(1).get(),
    ]);

    const template = templateSnap.data()?.templatePesan;
    const cabang = cabangSnap.empty ? undefined : cabangSnap.docs[0].data();
    const apiKey = cabang?.apiStarsender;
    const recipients = [normalizePhoneNumber(pendaftaran.nomorWa)]
      .filter((number, index, numbers) => number && numbers.indexOf(number) === index);

    if (typeof template !== "string" || !template.trim()) {
      return NextResponse.json({ error: "Template notifikasi trial class belum tersedia." }, { status: 422 });
    }
    if (!cabang) {
      return NextResponse.json({ error: "Cabang sesuai lokasi pendaftaran tidak ditemukan." }, { status: 422 });
    }
    if (typeof apiKey !== "string" || !apiKey.trim()) {
      return NextResponse.json({ error: "API Starsender untuk cabang tersebut belum diatur." }, { status: 422 });
    }
    if (recipients.length === 0) {
      return NextResponse.json({ error: "Nomor WhatsApp orang tua tidak tersedia." }, { status: 422 });
    }

    const message = renderTemplate(template, pendaftaran);
    const endpoint = process.env.STARSENDER_API_URL || "https://api.starsender.online/api/send";
    const results = await Promise.allSettled(recipients.map(async (number) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: apiKey.trim(),
        },
        body: JSON.stringify({
          messageType: "text",
          to: number,
          body: message,
        }),
      });
      const responseBody = await response.text();
      let parsedBody: { success?: boolean; message?: string } | null = null;
      try {
        parsedBody = JSON.parse(responseBody) as { success?: boolean; message?: string };
      } catch {
        // Respons non-JSON tetap dicatat sebagai error di bawah jika HTTP gagal.
      }
      if (!response.ok || parsedBody?.success === false) {
        throw new Error(`Starsender HTTP ${response.status}: ${responseBody.slice(0, 500)}`);
      }
      return responseBody;
    }));

    const failed = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    const failureDetails = failed.map((result) => result.reason instanceof Error ? result.reason.message : String(result.reason));
    await pendaftaranRef.update({
      notifikasiTrialClass: {
        status: failed.length === results.length ? "gagal" : "terkirim",
        recipients,
        sentAt: new Date(),
        error: failureDetails.length ? failureDetails.join(" | ").slice(0, 1000) : null,
      },
    });

    if (failed.length === results.length) {
      return NextResponse.json({ error: "Pesan WhatsApp gagal dikirim.", details: failureDetails }, { status: 502 });
    }
    return NextResponse.json({ success: true, sent: results.length - failed.length, failed: failed.length });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Kesalahan tidak diketahui";
    console.error("Gagal mengirim notifikasi trial class:", errorMessage);
    return NextResponse.json({ error: "Gagal mengirim notifikasi WhatsApp.", details: errorMessage }, { status: 500 });
  }
}
