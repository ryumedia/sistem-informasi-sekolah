import { readFileSync, existsSync } from "node:fs";

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return false;
  const content = readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
  return true;
}
loadEnvFile(".env.local");

const adminMod = await import("firebase-admin");
const admin = adminMod.default ?? adminMod;
const { getApps, initializeApp, cert } = await import("firebase-admin/app");

const encoded = process.env.FIREBASE_PRIVATE_KEY_BASE64?.trim();
const privateKey = encoded
  ? Buffer.from(encoded, "base64").toString("utf8").trim()
  : (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
let projectId = process.env.FIREBASE_PROJECT_ID;
if (!projectId && clientEmail) projectId = clientEmail.match(/@(.+?)\.iam\.gserviceaccount\.com/)?.[1];
if (!getApps().length) initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
const db = admin.firestore();

// RAW value & tipe untuk dokumen ± 1 Jan 2027 (WIB = UTC+7)
// startOfYear WIB 2027-01-01 00:00 -> UTC 2026-12-31T17:00:00Z
const snap = await db.collection("arus_kas")
  .where("tanggal", ">=", admin.firestore.Timestamp.fromDate(new Date(2026, 11, 31, 12, 0)))
  .where("tanggal", "<=", admin.firestore.Timestamp.fromDate(new Date(2027, 0, 2, 0, 0)))
  .get();

console.log("docs sekitar 1 Jan 2027:", snap.size);
snap.docs.forEach(d => {
  const data = d.data();
  const t = data.tanggal;
  console.log(
    d.id,
    "| raw:", t && t.toDate ? t.toDate().toISOString() : JSON.stringify(t),
    "| nominal:", data.nominal,
    "| jenis:", data.jenis,
    "| cabang:", data.cabang,
    "| ket:", data.keterangan
  );
});

// Bandingkan: how many docs are >= startWIB (2026-12-31T17:00Z) and < endWIB (2027-12-31T17:00Z)
const startWIB = admin.firestore.Timestamp.fromDate(new Date(2026, 11, 31, 17, 0, 0));
const endWIB = admin.firestore.Timestamp.fromDate(new Date(2027, 11, 31, 17, 0, 0));
const s2 = await db.collection("arus_kas").where("tanggal", ">=", startWIB).where("tanggal", "<", endWIB).get();
let masuk = 0, keluar = 0;
s2.docs.forEach(d => { const n = Number(d.data().nominal) || 0; if (d.data().jenis === "Masuk") masuk += n; else if (d.data().jenis === "Keluar") keluar += n; });
console.log("\nRentang WIB-2027 (31 Des 2026 17:00Z .. 31 Des 2027 17:00Z):", s2.size, "docs | masuk:", masuk, "| keluar:", keluar);