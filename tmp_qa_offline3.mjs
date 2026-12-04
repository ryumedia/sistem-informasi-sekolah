// Pemeriksaan sementara: memisahkan "Firestore tidak terjangkau" dari
// "index orderBy(createdAt) tidak ada" (keduanya berakhir di catch yang sama).
export default async function run(page, ui) {
  // Nyalakan log debug Firestore SEBELUM halaman memuat modulnya.
  await page.addInitScript(() => { try { localStorage.setItem('firestore_debug', '1'); } catch { } });

  const logs = [];
  page.on('console', m => logs.push(`${m.type()}: ${m.text()}`.slice(0, 500)));
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));

  await page.route('**firestore.googleapis.com/**', route => route.abort());
  await page.goto('http://localhost:3000/admin/pendaftaran/siswa-baru', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForTimeout(12000);

  const state = await page.evaluate(() => ({
    offline: document.body.innerText.includes('Koneksi ke server terputus'),
    spinner: !!document.querySelector('tbody .animate-spin'),
    emptyText: document.body.innerText.includes('Belum ada pendaftar'),
    total: document.body.innerText.match(/Total Pendaftar ditemukan:\s*(\d+)/)?.[1] ?? null,
  }));

  return { state, logs };
}
