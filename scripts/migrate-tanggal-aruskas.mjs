// scripts/migrate-tanggal-aruskas.mjs
// =============================================================
// MIGRASI: samakan tipe field `tanggal` di koleksi `arus_kas`
// menjadi Firestore Timestamp.
// -------------------------------------------------------------
// Kenapa: `arus_kas.tanggal` pernah ditulis dengan tipe berbeda:
//   - Timestamp  (halaman Arus Kas, Laporan Penerimaan)
//   - STRING     (Laporan Realisasi lama: "2026-11-30", dsb.)
// Firestore mengurutkan nilai antar-tipe secara lenient: string tanggal
// diarsipkan tepat SETELAH Timestamp untuk detik yang sama. Akibatnya data
// lama bertipe string campur aduk dengan data Timestamp, tidak bisa diandalkan
// untuk sort maupun filter periode.
//
// Skrip ini mengubah SETIAP dokumen arus_kas yang `tanggal`-nya bukan
// Timestamp menjadi Timestamp. Dokumen tanpa tanggal akan dilaporkan,
// tidak diubah.
//
// CARA JALANKAN (dari root project):
//   1) DRY RUN (tidak menulis apa pun, hanya menghitung):
//        node scripts/migrate-tanggal-aruskas.mjs
//   2) EKSEKUSI (menulis, minta konfirmasi "y" di terminal):
//        node scripts/migrate-tanggal-aruskas.mjs --apply
//
// Kredensial (pilih salah satu):
//   A. FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY_BASE64 (atau
//      FIREBASE_PRIVATE_KEY) di .env.local  -> pakai Admin SDK.
//   B. Tidak ada kredensial admin -> skrip minta login akun yang punya
//      hak tulis ke arus_kas (lihat firestore.rules), via REST API.
//      Bisa juga otomatis lewat: AUTH_EMAIL / AUTH_PASSWORD di .env.local
// =============================================================

import { readFileSync, existsSync } from "node:fs";

const APPLY = process.argv.includes("--apply");

// ---------- 1. Muat .env.local (tanpa dotenv) ----------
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
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
  console.log(`✅ Env dimuat dari: ${filePath}`);
  return true;
}

loadEnvFile(".env.local");
loadEnvFile(".env");

// Urutan tipe yang dipakai Firestore saat mengurutkan field campuran.
const TYPE_NAME = {
  undefined: "TIDAK ADA",
  null: "null",
  boolean: "boolean",
  number: "number",
  string: "STRING (belum dimigrasi)",
  timestamp: "Timestamp ✅",
  object: "object/lainnya",
};

// ---------- 2. Parse tanggal (sama dengan src/lib/arusKasTanggal.ts) ----------
const MONTH_INDEX = [
  "januari", "februari", "maret", "april", "mei", "juni",
  "juli", "agustus", "september", "oktober", "november", "desember",
];

/** @returns {Date|null} null = tidak dikenali / kosong */
function parseTanggal(value) {
  if (value === null || value === undefined || value === "") return null;

  // Firestore Timestamp (Admin SDK: toDate; object: {_seconds} / {seconds})
  if (typeof value.toDate === "function") return value.toDate();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number") {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "object") {
    const seconds = value.seconds ?? value._seconds;
    if (typeof seconds === "number") return new Date(seconds * 1000);
    return null;
  }

  if (typeof value === "string") {
    const raw = value.trim();
    if (!raw) return null;

    // YYYY-MM-DD (opsional dengan jam) -> waktu lokal, jangan lewat UTC.
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (iso) {
      return new Date(
        Number(iso[1]),
        Number(iso[2]) - 1,
        Number(iso[3]),
        Number(iso[4] || 0),
        Number(iso[5] || 0),
        Number(iso[6] || 0)
      );
    }

    // DD/MM/YYYY atau DD-MM-YYYY
    const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));

    // "November 2026"
    const monthName = raw.match(/^([A-Za-z]+)\s+(\d{4})$/);
    if (monthName) {
      const idx = MONTH_INDEX.indexOf(monthName[1].toLowerCase());
      if (idx >= 0) return new Date(Number(monthName[2]), idx, 1);
    }

    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  return null;
}

function describeType(value) {
  if (value === undefined) return TYPE_NAME.undefined;
  if (value === null) return TYPE_NAME.null;
  if (value instanceof Date) return "Date";
  if (typeof value.toDate === "function") return TYPE_NAME.timestamp;
  if (typeof value === "string") return TYPE_NAME.string;
  return TYPE_NAME[typeof value] || typeof value;
}

const fmt = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ---------- 3. Konfirmasi ----------
async function confirm(question) {
  const readline = await import("node:readline/promises");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return answer.trim().toLowerCase() === "y";
}

// ---------- 4. Backend A: Firebase Admin SDK ----------
async function runWithAdminSdk() {
  const { default: admin } = await import("firebase-admin");
  const { getApps, initializeApp, cert } = await import("firebase-admin/app");

  const encoded = process.env.FIREBASE_PRIVATE_KEY_BASE64?.trim();
  const privateKey = encoded
    ? Buffer.from(encoded, "base64").toString("utf8").trim()
    : (process.env.FIREBASE_PRIVATE_KEY || "")
      .replace(/^['"]|['"]$/g, "")
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "")
      .replace(/\r/g, "")
      .trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;

  let projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId && clientEmail) {
    projectId = clientEmail.match(/@(.+?)\.iam\.gserviceaccount\.com/)?.[1];
  }

  if (!getApps().length) {
    initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
  }
  const db = admin.firestore();

  console.log(`🔑 Mode: Firebase Admin SDK (project: ${projectId})`);
  const snap = await db.collection("arus_kas").get();
  // `snap` adalah QuerySnapshot (punya .docs / .forEach), BUKAN array.
  // Seragamkan dengan backend REST: kirim array dokumen ber-API `.data()`.
  const docs = snap.docs.map((d) => ({
    id: d.id,
    data: () => d.data(),
  }));
  return { mode: "admin", docs, db };
}

// ---------- 5. Backend B: REST API + login akun ----------
const PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const API_KEY = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;

async function restLogin() {
  let email = process.env.AUTH_EMAIL;
  let password = process.env.AUTH_PASSWORD;

  if (!email || !password) {
    const readline = await import("node:readline/promises");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    email = (await rl.question("Email akun admin: ")).trim();
    password = await rl.question("Password: ");
    rl.close();
  }

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    }
  );
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`Login gagal: ${json?.error?.message || res.status}`);
  }
  console.log(`🔑 Mode: REST API (login sebagai ${json.email})`);
  return json.idToken;
}

function fromFirestoreValue(v) {
  if (!v || typeof v !== "object") return undefined;
  if ("timestampValue" in v) {
    const iso = String(v.timestampValue).replace(/(\.\d{3})\d*Z$/, "$1Z");
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? v.timestampValue : d;
  }
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("mapValue" in v) return v.mapValue;
  if ("arrayValue" in v) return v.arrayValue;
  return undefined;
}

async function runWithRest(idToken) {
  const base = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/arus_kas`;
  const docs = [];
  let pageToken;

  do {
    const url = new URL(base);
    url.searchParams.set("pageSize", "300");
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const res = await fetch(url, { headers: { Authorization: `Bearer ${idToken}` } });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(`Gagal membaca arus_kas: ${json?.error?.message || res.status}`);
    }
    for (const doc of json.documents || []) {
      docs.push({
        id: doc.name.split("/").pop(),
        data: doc.fields || {},
      });
    }
    pageToken = json.nextPageToken;
  } while (pageToken);

  return {
    mode: "rest",
    docs: docs.map((d) => ({ id: d.id, data: () => d.data })),
    idToken,
  };
}

// ---------- 6. Fungsi utama ----------
async function main() {
  const hasAdminCreds =
    Boolean(process.env.FIREBASE_CLIENT_EMAIL) &&
    Boolean(process.env.FIREBASE_PRIVATE_KEY_BASE64 || process.env.FIREBASE_PRIVATE_KEY);

  if (!PROJECT_ID && !hasAdminCreds) {
    console.error("❌ NEXT_PUBLIC_FIREBASE_PROJECT_ID tidak ditemukan di .env.local");
    process.exit(1);
  }

  const ctx = hasAdminCreds
    ? await runWithAdminSdk()
    : await runWithRest(await restLogin());

  const toFix = [];
  const missing = [];
  const alreadyOk = [];

  for (const d of ctx.docs) {
    const data = d.data();
    const raw = data.tanggal;
    const label = describeType(raw);

    if (label === TYPE_NAME.timestamp) {
      alreadyOk.push(d.id);
      continue;
    }

    const parsed = parseTanggal(raw);
    if (!parsed) {
      missing.push({ id: d.id, value: raw === undefined ? "(tidak ada)" : JSON.stringify(raw) });
      continue;
    }

    toFix.push({
      id: d.id,
      jenis: data.jenis || "-",
      keterangan: data.keterangan || "-",
      dari: label,
      nilaiAsli: typeof raw === "string" ? raw : JSON.stringify(raw),
      toDate: parsed,
    });
  }

  console.log("");
  console.log(`📥 Total dokumen arus_kas : ${ctx.docs.length}`);
  console.log(`✅ Sudah Timestamp        : ${alreadyOk.length}`);
  console.log(`🔧 Perlu dimigrasi       : ${toFix.length}`);
  console.log(`⚠️  Tidak bisa dibaca     : ${missing.length}`);

  if (toFix.length > 0) {
    console.log("\nRincian yang akan diubah:");
    for (const item of toFix.slice(0, 50)) {
      console.log(
        `   - ${item.id} [${item.jenis}] "${item.keterangan}" : ${item.nilaiAsli} (${item.dari}) → ${fmt(item.toDate)} (Timestamp)`
      );
    }
    if (toFix.length > 50) console.log(`   ... dan ${toFix.length - 50} dokumen lainnya.`);
  }

  if (missing.length > 0) {
    console.log("\n⚠️  Dokumen berikut TIDAK diubah (tanggal kosong/tidak dikenali). Perbaiki manual bila perlu:");
    for (const m of missing.slice(0, 30)) {
      console.log(`   - ${m.id} : ${m.value}`);
    }
    if (missing.length > 30) console.log(`   ... dan ${missing.length - 30} dokumen lainnya.`);
  }

  if (toFix.length === 0) {
    console.log("\n✅ Tidak ada yang perlu dimigrasi.");
    return;
  }

  if (!APPLY) {
    console.log("\nℹ️  Ini DRY RUN — tidak ada data yang ditulis.");
    console.log("   Untuk menulis perubahan, jalankan:");
    console.log("   node scripts/migrate-tanggal-aruskas.mjs --apply");
    return;
  }

  if (!(await confirm(`\nTulis perubahan ke ${toFix.length} dokumen? (y/n): `))) {
    console.log("❌ Dibatalkan. Tidak ada perubahan yang ditulis.");
    return;
  }

  let written = 0;

  if (ctx.mode === "admin") {
    const { default: admin } = await import("firebase-admin");
    let batch = ctx.db.batch();
    let ops = 0;
    for (const item of toFix) {
      batch.update(ctx.db.collection("arus_kas").doc(item.id), {
        tanggal: admin.firestore.Timestamp.fromDate(item.toDate),
      });
      ops++;
      written++;
      if (ops === 500) {
        await batch.commit();
        console.log(`   ✅ ${written} dokumen ter-update...`);
        batch = ctx.db.batch();
        ops = 0;
      }
    }
    if (ops > 0) await batch.commit();
  } else {
    // REST: patch satu per satu (aman, tidak butuh commit bulk)
    for (const item of toFix) {
      const iso = item.toDate.toISOString();
      const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/arus_kas/${item.id}?updateMask.fieldPaths=tanggal`;
      const res = await fetch(url, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${ctx.idToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ fields: { tanggal: { timestampValue: iso } } }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        console.error(`   ❌ Gagal update ${item.id}: ${err?.error?.message || res.status}`);
        continue;
      }
      written++;
      if (written % 50 === 0) console.log(`   ✅ ${written} dokumen ter-update...`);
    }
  }

  console.log(`\n🎉 Selesai! ${written} dari ${toFix.length} dokumen berhasil dimigrasi.`);
  console.log("   Buka ulang halaman Arus Kas (Ctrl+F5) untuk melihat hasilnya.");
}

main().catch((err) => {
  console.error("\n❌ Migrasi gagal:", err?.message || err);
  process.exit(1);
});
