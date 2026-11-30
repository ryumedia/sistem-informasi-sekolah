# Catatan Teknis (Technical Debt)

Dokumen ini mencatat pekerjaan perbaikan yang **sengaja ditunda** agar tidak mengganggu
stabilitas aplikasi saat sedang dipakai. Kerjakan saat pemakaian sudah landai.

---

## 1. Lint: `src/app/admin/keuangan/pengajuan/page.tsx`

Status: **ditunda** (2026-11-19). Perilaku aplikasi sudah benar; ini murni kebersihan kode.

Hasil `npx eslint src/app/admin/keuangan/pengajuan/page.tsx`: **4 error, 3 warning**
(jumlah sama persis sebelum penambahan fitur tombol Tambah & filter Jenis Pengajuan).

### Error: `@typescript-eslint/no-explicit-any`
| Lokasi | Kode |
|---|---|
| `cabangList` | `useState<any[]>([])` |
| `nomenklaturList` | `useState<any[]>([])` |
| `currentUser` | `useState<any>(null)` |
| `let userDoc: any = null` | di dalam `onAuthStateChanged` |

Rencana perbaikan (tanpa mengubah logika bisnis):

```ts
interface UserData {
  id?: string;
  uid?: string;
  email?: string | null;
  nama?: string;
  role?: string;
  cabang?: string;
}
interface Cabang { id: string; nama: string }
interface Nomenklatur { id: string; nama: string }
```

- `currentUser` → `useState<UserData | null>(null)`
- `userDoc` → `QueryDocumentSnapshot<DocumentData>` (dari `firebase/firestore`)
- Di dalam callback, bentuk objek tetap sama (`id`, `uid`, `...docData`, `role`).

### Bug terselubung (perbaiki bersamaan)
`const userRoles = currentUser?.role || [];` — `role` adalah **string**, bukan array.
Saat ini `.includes(...)` tetap berjalan karena string juga punya method `includes`,
sehingga `"Kepala Sekolah".includes("Kepala Sekolah")` bernilai `true` **secara kebetulan**.
Ganti dengan:

```ts
const userRoles: string[] = currentUser?.role ? [currentUser.role] : [];
```

Terdapat di: `handleApprove`, `handleBulkApprove`, `handleDelete`, `openEditModal`.

### Warning
- `'XCircle' is defined but never used` → hapus dari import `lucide-react`.
- `'index' is defined but never used` → hapus parameter kedua di `currentItems.map((item, index) =>`.
- `React Hook useEffect has a missing dependency: 'fetchData'` → bungkus `fetchData`
  dengan `useCallback(..., [currentUser, startDate, endDate])`, lalu pakai di dependency
  `useEffect`.

### Catatan risiko data (bug laten, bukan lint)
`item.total` dipakai langsung (`.toLocaleString()` dan `sum + item.total`).
Data lama di Firestore yang `total`-nya string/kosong akan menghasilkan `Rp NaN`
atau konkatenasi string. Aman-nya:

```ts
const totalPengajuanTerpilih = filteredData
  .filter(item => selectedItems.includes(item.id))
  .reduce((sum, item) => sum + (Number(item.total) || 0), 0);
```

---

## 2. Lint global proyek

`npm run lint` saat ini: **341 error, 70 warning** di 86+ halaman.
Mayoritas `no-explicit-any` dan `react/no-unescaped-entities`.
Tidak ada rencana perbaikan massal — kerjakan per file saat file tersebut disentuh
untuk keperluan lain.

---

## 3. Kuota Firestore: query tanpa `limit` (dirapikan 2026-11-30)

Gejala yang pernah muncul di production: dashboard & halaman admin loading lama
lalu kosong, di console muncul `RPC 'Listen' ... 404`, lalu
`FirebaseError: [code=resource-exhausted]: Quota exceeded`.

Penyebab utamanya bukan jaringan, melainkan **jumlah document reads**:

| Lokasi | Sebelum |
|---|---|
| `admin/layout.tsx` | 2 x `onSnapshot` ke SELURUH koleksi `pengajuan`, berjalan di setiap halaman admin |
| `admin/page.tsx` | 4 `onSnapshot` + 2 listener bersarang untuk hitung statistik |
| `biaya/penerimaan` | `onSnapshot` seluruh `pembayaran`; tiap callback mengunduh ulang seluruh `siswa` + `tagihan_siswa` |
| `biaya/penagihan` | `onSnapshot` seluruh `tagihan_siswa` tanpa limit |
| puluhan halaman lain | `getDocs(collection(db, "..."))` tanpa `limit` |

Yang sudah dikerjakan:

- `src/lib/firestoreQuery.ts` — konstanta `DEFAULT_PAGE_SIZE` (500) dan
  `MASTER_MAX` (2000) untuk membatasi query.
- `src/lib/badgeCounts.ts` — badge sidebar tidak lagi query sendiri; halaman
  Pengajuan/Realisasi yang mengisi angkanya.
- Dashboard memakai `getCountFromServer` / `getAggregateFromServer` (ditagih
  ~1 read per query, bukan per dokumen).
- Halaman guru & siswa (yang dulu hanya membaca ≤ beberapa dokumen) tetap
  memakai `where(...)` sempit — tidak perlu limit.

### Kalau kuota tetap habis

1. Cek **Firebase Console → Billing/Usage**: kuota harian free tier (50.000
   document reads) di-reset setiap tengah malam waktu Pasifik (sekitar jam
   14.00–15.00 WIB). Selama kuota habis, error `resource-exhausted` akan terus
   muncul walaupun kodenya sudah dioptimasi.
2. Cek jendela waktu `onSnapshot` yang masih tersisa (pembayaran, tagihan,
   arus kas, overtime). Kalau perlu, ganti ke `getDocs` + tombol refresh untuk
   halaman yang tidak butuh realtime.
3. Pertimbangkan Blaze plan bila pemakaian sudah rutin melewati free tier.

### Belum dikerjakan (opsional, saat pemakaian landai)

- Filter tanggal di query `pembayaran`, `tagihan_siswa`, `nilai_*` (sekarang
  `limit` saja) agar jumlah dokumen per query lebih kecil lagi.
- Pindahkan agregasi dashboard/statistik ke API route (Admin SDK) dengan cache
  di Firestore, supaya halaman dibuka tanpa reads sama sekali.
- Samakan karakter akhir baris (CRLF/LF) di file admin yang menyisakan
  peringatan `LF will be replaced by CRLF` di Git.

---

## 4. Skema data: `tahap_perkembangan.keterangan` (2026-11-30)

Halaman `/admin/Akademik/perkembangan/[id]` sekarang menyimpan **keterangan
tambahan** untuk setiap deskripsi perkembangan:

```ts
tahap_perkembangan {
  kelompokUsiaId: string;
  lingkup: string;
  deskripsi: string;
  periode: string;
  keterangan: string[];   // <-- BARU, opsional, bisa lebih dari 1
  createdAt: Date;
}
```

- Keterangan **tidak** ditampilkan di tabel daftar, hanya di modal tambah/edit.
- Kotak yang dibiarkan kosong tidak disimpan (string kosong dibuang).
- Dokumen lama belum punya field ini; UI memperlakukannya sebagai array kosong,
  jadi **tidak perlu migrasi**.
- Halaman lain yang membaca koleksi ini halaman penilaian dan rapor hanya
  memakai `deskripsi`, sehingga aman.

Kalau nanti keterangan ingin dicetak di rapor, tinggal tampilkan
`item.keterangan.join("; ")` atau render sebagai daftar.

---

## Checklist saat bersih-bersih nanti

- [ ] `npx tsc --noEmit` lolos (exit 0)
- [ ] `npx eslint <file>` untuk file yang diubah → 0 error 0 warning
- [ ] Uji manual: login sebagai Guru, Kepala Sekolah, Direktur; buka
      `/admin/keuangan/pengajuan`, cek tambah/edit/approve/approve masal/hapus
- [ ] Commit terpisah dari perubahan fitur
