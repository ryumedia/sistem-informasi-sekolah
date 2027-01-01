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
const Timestamp = admin.firestore.Timestamp;

const start = Timestamp.fromDate(new Date(2027, 0, 1, 0, 0, 0, 0));
const end = Timestamp.fromDate(new Date(2028, 0, 1, 0, 0));

const q = db.collection("arus_kas")
  .where("tanggal", "<", end)
  .where("tanggal", ">=", start)
  .orderBy("tanggal", "desc")
  .limit(2000);

try {
  const snap = await q.get();
  let masuk = 0, keluar = 0;
  snap.docs.forEach(d => { const n = Number(d.data().nominal) || 0; if (d.data().jenis === "Masuk") masuk += n; else if (d.data().jenis === "Keluar") keluar += n; });
  console.log(`>= AND < + orderBy desc: ${snap.size} docs | pemasukan=${masuk} | pengeluaran=${keluar}`);
} catch (e) {
  console.log("GAGAL:", e.message);
}

// per cabang
const qc = db.collection("arus_kas")
  .where("cabang", "==", "Main Riang Arcamanik")
  .where("tanggal", "<", end)
  .where("tanggal", ">=", start)
  .orderBy("tanggal", "desc")
  .limit(2000);
try {
  const s = await qc.get();
  let m = 0; s.docs.forEach(d => { if (d.data().jenis === "Masuk") m += Number(d.data().nominal) || 0; });
  console.log(`cabang Arcamanik: ${s.size} docs | pemasukan=${m}`);
} catch (e) {
  console.log("GAGAL cabang:", e.message);
}