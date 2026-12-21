import React, { useState, useEffect, useMemo, type CSSProperties } from 'react';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs, documentId, doc, getDoc, orderBy } from 'firebase/firestore';

interface Siswa {
  id: string;
  nama: string;
  // Nama panggilan siswa (opsional). Dipakai untuk sapaan "Ananda" di Trilogi Mainriang.
  namaPanggilan?: string;
  kelas: string;
  nis: string;
  nisn: string;
  foto?: string;
  cabang?: string;
  // Jenjang usia siswa, bisa berupa ID dokumen kelompok_usia atau nama (mis. "4-5 Tahun")
  jenjangUsia?: string;
  kelompokUsiaId?: string;
  kelompokUsia?: string;
}

interface TemplateRaporProps {
  siswa: Siswa | null | undefined;
  catatanGuru: string;
  semesterId: string;
  /** Jika true, gambar tanda tangan guru ditampilkan di area TTD (jika tersedia). */
  tampilkanTandaTangan?: boolean;
}

interface Nilai {
    namaDomain: string;
    lingkup?: string;
    namaAspek: string;
    nilai: number;
}
interface NilaiIndikator {
    namaIndikator: string;
    namaSubIndikator: string;
    nilai: number;
}
interface NilaiTrilogi {
    namaTrilogi: string;
    namaSubTrilogi: string;
    nilai: number;
    subTrilogiId?: string;
    // Nama habit dari master sub_trilogi (mis. "Mengenal konsep Pengurangan Statis")
    habit?: string;
}
interface InfoTambahan {
  beratBadan: string;
  tinggiBadan: string;
  lingkarKepala: string;
  sakit: number;
  ijin: number;
  alpa: number;
}

/**
 * CATATAN PENTING SOAL RENDER PDF (html2canvas):
 * html2canvas TIDAK mendukung `vertical-align`. Ia menempatkan teks dari
 * `Range.getClientRects()` tiap text node. Kalau inline box teks lebih pendek dari
 * kotak blok-nya, teks menempel ke BAWAH kotak (baseline normal), sehingga terlihat
 * rata bawah saat kotak tinggi.
 *
 * Jangan pakai `height` yang lebih besar dari isi + `lineHeight` (itu memotong teks),
 * dan jangan pakai `lineHeight` besar berikut `overflow: hidden` (teks terpotong).
 * Cukup pakai `minHeight` kecil yang sama untuk SEMUA baris, sehingga setiap kotak
 * teks setinggi isinya dan baris satu kolom tetap sejajar dengan kolom sebelahnya.
 */
// Kotak tetap untuk area tanda tangan (px).
// Area tanda tangan sengaja dibiarkan KOSONG (tanpa gambar), tetapi kotak dengan
// ukuran tetap ini dipertahankan agar jarak/space tanda tangan tetap sama.
const TTD_BOX_WIDTH = 160;
const TTD_BOX_HEIGHT = 70;

// Cap/stempel (public/stamp.png) ditumpuk di atas TTD Kepala Sekolah,
// digeser ke kiri seperti stempel pada surat resmi.
const STAMP_SIZE = 90;
const STAMP_OFFSET_LEFT = 18;
const STAMP_SRC = "/stamp.png";

const CELL_MIN_HEIGHT = 24; // px — 1 baris 12px + sedikit ruang; tidak ada sisa ruang besar
// Untuk sel/element satu baris. Tanpa lineHeight dan tanpa overflow, jadi tidak memotong teks.
const cellBoxSingle: CSSProperties = { minHeight: CELL_MIN_HEIGHT };
const cellTextRight: CSSProperties = { ...cellBoxSingle, textAlign: 'right' };
// Sel multi-baris (Domain + Lingkup, Sub Indikator): rapatkan line-height agar tidak melar.
const cellBoxMulti: CSSProperties = { minHeight: CELL_MIN_HEIGHT, lineHeight: 1.35 };

const TemplateRapor: React.FC<TemplateRaporProps> = ({ siswa, catatanGuru, semesterId, tampilkanTandaTangan = true }) => {
  const [nilaiPerkembangan, setNilaiPerkembangan] = useState<Nilai[]>([]);
  const [nilaiIndikator, setNilaiIndikator] = useState<NilaiIndikator[]>([]);
  const [nilaiTrilogi, setNilaiTrilogi] = useState<NilaiTrilogi[]>([]);
  const [kriteriaPerkembangan, setKriteriaPerkembangan] = useState<Record<number, string>>({});
  const [kriteriaIndikator, setKriteriaIndikator] = useState<Record<number, string>>({});
  const [kriteriaTrilogi, setKriteriaTrilogi] = useState<Record<number, string>>({});
  const [namaKepalaSekolah, setNamaKepalaSekolah] = useState<string>("-");
  const [ttdKepalaSekolah, setTtdKepalaSekolah] = useState<string>("");
  const [ttdWaliKelas, setTtdWaliKelas] = useState<string>("");
  const [ttdGuruPendamping, setTtdGuruPendamping] = useState<string>("");
  const [namaWaliKelas, setNamaWaliKelas] = useState<string>("-");
  // Guru Pendamping = Asisten Guru pada data kelas siswa
  const [namaGuruPendamping, setNamaGuruPendamping] = useState<string>("-");
  const [kota, setKota] = useState<string>("-");
  // Nama panggilan siswa untuk sapaan Trilogi Mainriang.
  // Diambil dari prop siswa, tapi juga dicari di koleksi "siswa" berdasarkan ID
  // agar tetap terpakai walaupun data siswa dari halaman pemanggil belum memuat field ini.
  const [namaPanggilanSiswa, setNamaPanggilanSiswa] = useState<string>("");
  const [titimangsa, setTitimangsa] = useState<string>("-");
  const [infoTambahan, setInfoTambahan] = useState<InfoTambahan | null>(null);
  const [jenjangUsia, setJenjangUsia] = useState<string>("");
  // Jenjang kelas siswa (mis. "Playgroup", "TK A") diambil dari master koleksi "kelas"
  const [jenjangKelas, setJenjangKelas] = useState<string>("");
  const [loading, setLoading] = useState(true);

  // Dependency effect memakai id siswa (bukan objek siswa) agar tidak fetch ulang
  // setiap parent re-render dan tidak ada setState setelah komponen unmount.
  const siswaId = siswa?.id;

  useEffect(() => {
    let cancelled = false;
    const fetchNilai = async () => {
      if (!siswa) return;
      setLoading(true);
      setInfoTambahan(null);
      setJenjangUsia("");
      setJenjangKelas("");
      setKota("-");
      setTitimangsa("-");
      setTtdKepalaSekolah("");
      setTtdWaliKelas("");
      setTtdGuruPendamping("");
      setNamaPanggilanSiswa("");
      try {
        // Nama panggilan siswa (untuk sapaan Trilogi). Jika prop siswa dari halaman
        // pemanggil belum memuat field ini, ambil langsung dari dokumen koleksi "siswa".
        if (!siswa.namaPanggilan) {
          const siswaSnap = await getDoc(doc(db, "siswa", siswa.id));
          const panggilan = siswaSnap.exists() ? siswaSnap.data().namaPanggilan : "";
          if (!cancelled && typeof panggilan === "string") {
            setNamaPanggilanSiswa(panggilan.trim());
          }
        }
        // 0. Fetch Kriteria Nilai untuk "Nilai Perkembangan"
        const katQuery = query(collection(db, "kategori_penilaian"), where("nama", "==", "Nilai Perkembangan"));
        const katSnap = await getDocs(katQuery);
        if (!katSnap.empty) {
          const katId = katSnap.docs[0].id;
          const kriteriaQuery = query(collection(db, "kriteria_nilai"), where("kategoriId", "==", katId));
          const kriteriaSnap = await getDocs(kriteriaQuery);
          const map: Record<number, string> = {};
          kriteriaSnap.forEach(doc => {
            const d = doc.data();
            map[d.nilai] = d.nama;
          });
          setKriteriaPerkembangan(map);
        }

        // Fetch Kriteria Nilai untuk "Nilai Indikator"
        const katIndikatorQuery = query(collection(db, "kategori_penilaian"), where("nama", "==", "Nilai Indikator"));
        const katIndikatorSnap = await getDocs(katIndikatorQuery);
        if (!katIndikatorSnap.empty) {
          const katId = katIndikatorSnap.docs[0].id;
          const kriteriaQuery = query(collection(db, "kriteria_nilai"), where("kategoriId", "==", katId));
          const kriteriaSnap = await getDocs(kriteriaQuery);
          const map: Record<number, string> = {};
          kriteriaSnap.forEach(doc => {
            const d = doc.data();
            map[d.nilai] = d.nama;
          });
          setKriteriaIndikator(map);
        }

        // Fetch Kriteria Nilai untuk "Nilai Trilogi"
        const katTrilogiQuery = query(collection(db, "kategori_penilaian"), where("nama", "==", "Nilai Trilogi"));
        const katTrilogiSnap = await getDocs(katTrilogiQuery);
        if (!katTrilogiSnap.empty) {
          const katId = katTrilogiSnap.docs[0].id;
          const kriteriaQuery = query(collection(db, "kriteria_nilai"), where("kategoriId", "==", katId));
          const kriteriaSnap = await getDocs(kriteriaQuery);
          const map: Record<number, string> = {};
          kriteriaSnap.forEach(doc => {
            const d = doc.data();
            map[d.nilai] = d.nama;
          });
          setKriteriaTrilogi(map);
        }

        // Fetch Nilai Perkembangan
        const perkembanganQuery = query(collection(db, "nilai_perkembangan"), where("siswaId", "==", siswa.id), where("semesterId", "==", semesterId));
        const perkembanganSnap = await getDocs(perkembanganQuery);
        
        // --- Fetch Lingkup from tahap_perkembangan ---
        const tahapIds = new Set<string>();
        perkembanganSnap.docs.forEach(doc => {
            const d = doc.data();
            if (d.tahapId) tahapIds.add(d.tahapId);
        });

        const tahapMap = new Map<string, any>();
        if (tahapIds.size > 0) {
            const ids = Array.from(tahapIds);
            // Chunking for 'in' query (max 10)
            for (let i = 0; i < ids.length; i += 10) {
                const chunk = ids.slice(i, i + 10);
                const q = query(collection(db, "tahap_perkembangan"), where(documentId(), "in", chunk));
                const snap = await getDocs(q);
                snap.forEach(doc => {
                    tahapMap.set(doc.id, doc.data());
                });
            }
        }

        // --- Jenjang usia siswa (dari master kelompok_usia) ---
        // Field jenjangUsia di data siswa bisa berisi ID dokumen atau nama (mis. "4-5 Tahun").
        // Jika tidak ada, ambil dari kelompokUsiaId milik tahap perkembangan yang dinilai.
        const usiaRef = siswa.jenjangUsia || siswa.kelompokUsiaId || siswa.kelompokUsia || "";
        const usiaIdDariTahap = Array.from(tahapMap.values())
            .map(t => t?.kelompokUsiaId)
            .find((id): id is string => typeof id === "string" && id !== "");
        const usiaKey = usiaRef || usiaIdDariTahap || "";
        if (usiaKey) {
            const usiaSnap = await getDocs(query(collection(db, "kelompok_usia"), orderBy("usia", "asc")));
            const usiaList = usiaSnap.docs.map(d => ({ id: d.id, usia: (d.data().usia as string) || "" }));
            const match = usiaList.find(u => u.id === usiaKey || u.usia === usiaKey);
            setJenjangUsia(match ? match.usia : usiaKey);
        }

        const rawPerkembangan = perkembanganSnap.docs.map(doc => {
            const data = doc.data();
            const tahap = tahapMap.get(data.tahapId);
            return { 
                namaDomain: data.namaTahap, 
                lingkup: tahap ? tahap.lingkup : "",
                namaAspek: "", 
                nilai: data.nilai 
            } as Nilai;
        });

        const uniquePerkembangan = new Map<string, Nilai>();
        rawPerkembangan.forEach(item => {
            const key = `${item.namaDomain}|${item.namaAspek}`;
            if (!uniquePerkembangan.has(key) || item.nilai > uniquePerkembangan.get(key)!.nilai) {
                uniquePerkembangan.set(key, item);
            }
        });
        
        // Sort by Lingkup then namaDomain
        const sortedPerkembangan = Array.from(uniquePerkembangan.values()).sort((a, b) => {
            if ((a.lingkup || "") < (b.lingkup || "")) return -1;
            if ((a.lingkup || "") > (b.lingkup || "")) return 1;
            return 0;
        });

        setNilaiPerkembangan(sortedPerkembangan);

        // Fetch Nilai Indikator
        const indikatorQuery = query(collection(db, "nilai_indikator"), where("siswaId", "==", siswa.id), where("semesterId", "==", semesterId));
        const indikatorSnap = await getDocs(indikatorQuery);
        const rawIndikator = indikatorSnap.docs.map(doc => doc.data() as NilaiIndikator);
        const uniqueIndikator = new Map<string, NilaiIndikator>();
        rawIndikator.forEach(item => {
            const key = `${item.namaIndikator}|${item.namaSubIndikator}`;
            if (!uniqueIndikator.has(key) || item.nilai > uniqueIndikator.get(key)!.nilai) {
                uniqueIndikator.set(key, item);
            }
        });
        setNilaiIndikator(Array.from(uniqueIndikator.values()));
        
        // Fetch Nilai Trilogi
        const trilogiQuery = query(collection(db, "nilai_trilogi"), where("siswaId", "==", siswa.id), where("semesterId", "==", semesterId));
        const trilogiSnap = await getDocs(trilogiQuery);
        const rawTrilogi = trilogiSnap.docs.map(doc => doc.data() as NilaiTrilogi);
        const uniqueTrilogi = new Map<string, NilaiTrilogi>();
        rawTrilogi.forEach(item => {
            const key = `${item.namaTrilogi}|${item.namaSubTrilogi}`;
            if (!uniqueTrilogi.has(key) || item.nilai > uniqueTrilogi.get(key)!.nilai) {
                uniqueTrilogi.set(key, item);
            }
        });

        // --- Ambil nama Habit dari master sub_trilogi ---
        // namaSubTrilogi di nilai_trilogi berisi deskripsi, sedangkan habit disimpan terpisah.
        const subTrilogiIds = new Set<string>();
        uniqueTrilogi.forEach(item => {
            if (item.subTrilogiId) subTrilogiIds.add(item.subTrilogiId);
        });
        const habitMap = new Map<string, string>();
        if (subTrilogiIds.size > 0) {
            const ids = Array.from(subTrilogiIds);
            for (let i = 0; i < ids.length; i += 10) {
                const chunk = ids.slice(i, i + 10);
                const q = query(collection(db, "sub_trilogi"), where(documentId(), "in", chunk));
                const snap = await getDocs(q);
                snap.forEach(d => {
                    habitMap.set(d.id, (d.data().habit as string) || "");
                });
            }
        }

        setNilaiTrilogi(Array.from(uniqueTrilogi.values()).map(item => ({
            ...item,
            habit: item.subTrilogiId ? habitMap.get(item.subTrilogiId) || "" : "",
        })));

        // Fetch Kepala Sekolah & Wali Kelas
        if (siswa.cabang) {
            // 1. Kepala Sekolah (Guru role 'Kepala Sekolah' di Cabang Siswa)
            const ksQuery = query(collection(db, "guru"), where("role", "==", "Kepala Sekolah"), where("cabang", "==", siswa.cabang));
            const ksSnap = await getDocs(ksQuery);
            if (!ksSnap.empty) {
                // Pilih KS yang memiliki tandaTangan bila ada beberapa dokumen.
                const ksDoc = ksSnap.docs.find((d) => !!d.data().tandaTangan) || ksSnap.docs[0];
                const ksData = ksDoc.data();
                setNamaKepalaSekolah(ksData.nama || "-");
                setTtdKepalaSekolah(typeof ksData.tandaTangan === "string" ? ksData.tandaTangan : "");
            } else {
                setNamaKepalaSekolah("-");
                setTtdKepalaSekolah("");
            }

            // Fetch Kota dari Cabang
            const cabangQuery = query(collection(db, "cabang"), where("nama", "==", siswa.cabang));
            const cabangSnap = await getDocs(cabangQuery);
            if (!cabangSnap.empty) {
                setKota(cabangSnap.docs[0].data().kota || "-");
            }

            // 2. Wali Kelas (Dari data Kelas)
            const kelasQuery = query(collection(db, "kelas"), where("namaKelas", "==", siswa.kelas), where("cabang", "==", siswa.cabang));
            const kelasSnap = await getDocs(kelasQuery);
            // Bila ada lebih dari satu dokumen kelas dengan nama+cabang sama (data duplikat),
            // pilih dokumen yang punya penugasan guru agar nama & tanda tangan tidak kosong.
            const kelasDoc = kelasSnap.docs.find((d) => {
                const k = d.data();
                return (Array.isArray(k.guruKelasIds) && k.guruKelasIds.length > 0) ||
                    (Array.isArray(k.asistenGuruIds) && k.asistenGuruIds.length > 0) ||
                    (Array.isArray(k.guruKelas) && k.guruKelas.length > 0);
            }) || kelasSnap.docs[0];
            if (kelasDoc) {
                const kelasData = kelasDoc.data();
                setJenjangKelas((kelasData.jenjangKelas as string) || "");
                const dataWali = kelasData.guruKelas || kelasData.waliKelas;
                // Handle jika waliKelas berupa array (banyak guru) atau string tunggal
                if (Array.isArray(dataWali)) {
                    const names = dataWali.map((w: any) => typeof w === 'string' ? w : w.nama || "").join(', ');
                    setNamaWaliKelas(names || "-");
                } else if (typeof dataWali === 'string') {
                    setNamaWaliKelas(dataWali);
                } else if (typeof dataWali === 'object' && dataWali !== null) {
                    setNamaWaliKelas(dataWali.nama || "-");
                } else {
                    setNamaWaliKelas("-");
                }

                // Guru Pendamping (Asisten Guru) dari data kelas yang sama
                const dataAsisten = kelasData.asistenGuru;
                if (Array.isArray(dataAsisten)) {
                    const namaAsisten = (dataAsisten as (string | { nama?: string } | null)[])
                        .map((a) => (typeof a === 'string' ? a : a?.nama || ""))
                        .filter(Boolean)
                        .join(', ');
                    setNamaGuruPendamping(namaAsisten || "-");
                } else if (typeof dataAsisten === 'string' && dataAsisten.trim() !== "") {
                    setNamaGuruPendamping(dataAsisten);
                } else {
                    setNamaGuruPendamping("-");
                }
            } else {
                setNamaWaliKelas("-");
                setNamaGuruPendamping("-");
            }

            // Nama & tanda tangan penanda tangan.
            // Sumber utama: ID dokumen guru pada data kelas (guruKelasIds / asistenGuruIds).
            // Fallback (kelas data lama yang belum punya field ID): cari dokumen guru
            // berdasarkan nama yang tersimpan di guruKelas / waliKelas / asistenGuru.
            const kelasAkhir = (kelasDoc?.data() || {}) as Record<string, unknown>;
            const asIdArray = (v: unknown): string[] => {
                if (Array.isArray(v)) {
                    return v
                        .map((x) => (typeof x === "string" ? x : (x as { id?: string } | null)?.id || ""))
                        .filter(Boolean);
                }
                return typeof v === "string" && v.trim() ? [v.trim()] : [];
            };
            const asNamaArray = (v: unknown): string[] => {
                if (Array.isArray(v)) {
                    return v
                        .map((x) => (typeof x === "string" ? x : (x as { nama?: string } | null)?.nama || ""))
                        .map((s) => s.trim())
                        .filter(Boolean);
                }
                if (typeof v === "string") return v.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
                if (v && typeof v === "object") {
                    const n = (v as { nama?: string }).nama;
                    return typeof n === "string" && n.trim() ? [n.trim()] : [];
                }
                return [];
            };
            const waliIds = asIdArray(kelasAkhir["guruKelasIds"]);
            const asistenIds = asIdArray(kelasAkhir["asistenGuruIds"]);
            const waliNames = asNamaArray(kelasAkhir["guruKelas"]).length > 0
                ? asNamaArray(kelasAkhir["guruKelas"])
                : asNamaArray(kelasAkhir["waliKelas"]);
            const asistenNames = asNamaArray(kelasAkhir["asistenGuru"]);

            const guruById = new Map<string, { nama: string; tandaTangan: string }>();
            const cariGuruById = async (ids: string[]) => {
                for (let i = 0; i < ids.length; i += 10) {
                    const chunk = ids.slice(i, i + 10);
                    const snap = await getDocs(query(collection(db, "guru"), where(documentId(), "in", chunk)));
                    snap.forEach(d => {
                        const g = d.data();
                        const nama = typeof g.nama === "string" ? g.nama.trim() : "";
                        const ttd = typeof g.tandaTangan === "string" ? g.tandaTangan.trim() : "";
                        guruById.set(d.id, { nama, tandaTangan: ttd });
                    });
                }
            };
            await cariGuruById(waliIds);
            await cariGuruById(asistenIds);

            // Ambil tandaTangan dari daftar nama (fallback untuk kelas tanpa field ID).
            const ttdDariNama = async (names: string[], skipIfHasId = false): Promise<{ nama: string; ttd: string }> => {
                for (const nama of names) {
                    if (!nama) continue;
                    const snap = await getDocs(query(collection(db, "guru"), where("nama", "==", nama)));
                    const docs = skipIfHasId
                        ? snap.docs.filter(d => !guruById.has(d.id))
                        : snap.docs;
                    const docTtd = docs.find(d => {
                        const t = d.data().tandaTangan;
                        return typeof t === "string" && t.trim() !== "";
                    });
                    if (docTtd) return { nama, ttd: (docTtd.data().tandaTangan as string).trim() };
                }
                return { nama: "", ttd: "" };
            };

            // Wali Kelas: ID utama -> fallback nama. Nama dari ID diutamakan.
            const waliDariId = waliIds.map((id) => guruById.get(id)).find((g) => g && (g.nama || g.tandaTangan));
            if (waliDariId?.nama) setNamaWaliKelas(waliDariId.nama);
            let ttdWali = waliDariId?.tandaTangan || "";
            if (!ttdWali) {
                const fallback = await ttdDariNama(waliNames, false);
                ttdWali = fallback.ttd;
            }
            setTtdWaliKelas(ttdWali);

            // Guru Pendamping (Asisten Guru): ID utama -> fallback nama.
            const asistenDariId = asistenIds.map((id) => guruById.get(id)).find((g) => g && (g.nama || g.tandaTangan));
            if (asistenDariId?.nama) setNamaGuruPendamping(asistenDariId.nama);
            if (asistenIds.length > 0) {
                // ID ada tapi dokumen guru tidak ditemukan -> tetap "-" (perilaku lama)
                if (!asistenDariId) setNamaGuruPendamping("-");
                setTtdGuruPendamping(asistenDariId?.tandaTangan || "");
            } else {
                const fallback = await ttdDariNama(asistenNames, false);
                setTtdGuruPendamping(fallback.ttd);
                if (fallback.nama) setNamaGuruPendamping(fallback.nama);
            }
        }

        // Fetch Info Tambahan
        if (semesterId) {
            const semRef = doc(db, "kpi_periode", semesterId);
            const semSnap = await getDoc(semRef);
            if (semSnap.exists()) {
                const semName = semSnap.data().namaPeriode;
                
                
                const infoQuery = query(
                    collection(db, "info_tambahan_rapor"),
                    where("cabang", "==", siswa.cabang),
                    where("kelas", "==", siswa.kelas),
                    where("semester", "==", semName)
                );
                const infoSnap = await getDocs(infoQuery);
                
                if (!infoSnap.empty) {
                    const infoDoc = infoSnap.docs[0];
                    setTitimangsa(infoDoc.data().titimangsa || "-");
                    const infoId = infoDoc.id;
                    const siswaInfoQuery = query(
                        collection(db, "info_tambahan_siswa"),
                        where("infoTambahanId", "==", infoId),
                        where("siswaId", "==", siswa.id)
                    );
                    const siswaInfoSnap = await getDocs(siswaInfoQuery);
                    if (!siswaInfoSnap.empty) {
                        setInfoTambahan(siswaInfoSnap.docs[0].data() as InfoTambahan);
                    }
                }
            }
        }

      } catch (error) {
        console.error("Error fetching nilai:", error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchNilai();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siswaId, semesterId]);

  const groupedIndikator = useMemo(() => {
    const groups = new Map<string, NilaiIndikator[]>();
    nilaiIndikator.forEach((item) => {
      if (!groups.has(item.namaIndikator)) {
        groups.set(item.namaIndikator, []);
      }
      groups.get(item.namaIndikator)!.push(item);
    });
    return groups;
  }, [nilaiIndikator]);

  // Nama panggilan untuk sapaan "Ananda". Jika belum ada nama panggilan,
  // gunakan nama depan siswa (perilaku sebelumnya).
  const namaSapaan = useMemo(() => {
    const panggilan = (namaPanggilanSiswa || (siswa?.namaPanggilan || "")).trim();
    if (panggilan) return panggilan;
    const namaDepan = (siswa?.nama || "").trim().split(" ")[0] || "Ananda";
    return namaDepan;
  }, [namaPanggilanSiswa, siswa?.namaPanggilan, siswa?.nama]);

  // Trilogi dikelompokkan per nama Trilogi (mis. "5 Basic Area"),
  // tiap sub trilogi ditampilkan sebagai kalimat: "<Nama panggilan> <Nilai> dalam <Sub Trilogi>."
  const groupedTrilogi = useMemo(() => {
    const groups = new Map<string, { habit: string; sentence: string }[]>();
    nilaiTrilogi.forEach((item) => {
      const groupName = item.namaTrilogi || "Lainnya";
      if (!groups.has(groupName)) {
        groups.set(groupName, []);
      }
      const nilaiText = kriteriaTrilogi[item.nilai] || String(item.nilai);
      const subTrilogi = (item.namaSubTrilogi || "").trim().replace(/[.;]+$/, "");
      groups.get(groupName)!.push({
        habit: (item.habit || "").trim(),
        sentence: `${namaSapaan} ${nilaiText} dalam ${subTrilogi}.`,
      });
    });
    // Urutkan sub trilogi di tiap grup secara alfabetis berdasarkan Habit
    // (mis. "Bahasa" di atas "5 Basic Area", "Dimensi 1" di atas "Gembira Beraksi").
    // localeCompare dengan numeric:true membuat "Dimensi 2" tetap sebelum "Dimensi 10".
    groups.forEach((items) => {
      items.sort((a, b) => a.habit.localeCompare(b.habit, "id", { numeric: true, sensitivity: "base" }));
    });
    return groups;
  }, [nilaiTrilogi, kriteriaTrilogi, namaSapaan]);

  // Rapor Playgroup tidak menampilkan Indikator Belajar & Kehadiran.
  // Pencocokan dibuat longgar (huruf kecil, tanpa spasi) agar "Play Group" / "PLAYGROUP" tetap terdeteksi.
  const isPlaygroup = useMemo(() => {
    const normalize = (value: string) => value.toLowerCase().replace(/[^a-z]/g, "");
    const jenjang = normalize(jenjangKelas);
    if (jenjang) return jenjang.includes("playgroup");
    // Fallback: jika data kelas tidak punya jenjangKelas, cek nama kelasnya
    return normalize(siswa?.kelas || "").includes("playgroup");
  }, [jenjangKelas, siswa?.kelas]);

  const formatTitimangsa = (dateStr: string) => {
    if (!dateStr || dateStr === "-") return "-";
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return dateStr;
    return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric" }).format(date);
  };

  // Jika kelas tidak punya Asisten Guru, kolom kanan TTD diisi Kepala Sekolah
  // (sejajar dengan Wali Kelas) dan baris "Kepala Sekolah" di bawah tidak ditampilkan.
  const adaGuruPendamping = !!namaGuruPendamping && namaGuruPendamping.trim() !== "" && namaGuruPendamping.trim() !== "-";
  const namaKolomKanan = adaGuruPendamping ? namaGuruPendamping : namaKepalaSekolah;
  const labelKolomKanan = adaGuruPendamping ? "Guru Pendamping," : "Kepala Sekolah,";

  // Gambar tanda tangan hanya ditampilkan bila guru memilih "Ya" lewat prop
  // tampilkanTandaTangan dan koleksi guru punya field tandaTangan (base64/URL).
  const ttdWaliTampil = tampilkanTandaTangan ? ttdWaliKelas : "";
  const ttdKananTampil = tampilkanTandaTangan
    ? (adaGuruPendamping ? ttdGuruPendamping : ttdKepalaSekolah)
    : "";
  const ttdKepsekTampil = tampilkanTandaTangan ? ttdKepalaSekolah : "";
  // Stempel hanya muncul bersamaan dengan pilihan "Munculkan Tanda Tangan = Ya".
  const stampKepsekTampil = tampilkanTandaTangan ? STAMP_SRC : "";

  // Kotak area TTD: berisi gambar tanda tangan (object-contain) bila ada,
  // atau dibiarkan kosong dengan ukuran tetap agar jarak tidak berubah.
  // `stamp` (opsional): gambar cap/stempel yang ditumpuk di atas TTD, digeser ke kiri.
  const renderAreaTtd = (ttd: string, stamp?: string) => (
    <div
      className="mx-auto flex items-center justify-center"
      style={{ width: TTD_BOX_WIDTH, height: TTD_BOX_HEIGHT, position: "relative" }}
    >
      {ttd && (
        // <img> sengaja dipakai (bukan next/image) agar dapat dirender html2canvas.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={ttd}
          alt="Tanda tangan"
          crossOrigin={/^https?:\/\//i.test(ttd) ? "anonymous" : undefined}
          style={{ maxWidth: TTD_BOX_WIDTH, maxHeight: TTD_BOX_HEIGHT, width: "auto", height: "auto", objectFit: "contain" }}
        />
      )}
      {stamp && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={stamp}
          alt="Stempel"
          style={{
            position: "absolute",
            left: -STAMP_OFFSET_LEFT,
            top: "50%",
            transform: "translateY(-50%)",
            width: STAMP_SIZE,
            height: STAMP_SIZE,
            objectFit: "contain",
            pointerEvents: "none",
          }}
        />
      )}
    </div>
  );

  if (!siswa) {
    return <div className="text-center p-10">Silakan pilih siswa untuk melihat rapor.</div>;
  }
  
  if (loading) {
      return <div className="text-center p-10">Memuat data nilai...</div>;
  }

  return (
    <>
    <style>{`
      /* Paksa rata tengah secara vertikal untuk semua sel tabel.
         Ditaruh juga di dalam @media print karena html2canvas (yang dipakai html2pdf)
         merender lewat media "print" — tanpa ini, aturan Tailwind .align-middle
         kalah/tidak terbaca dan sel jatuh ke default browser (baseline/bottom),
         sehingga di PDF teks terlihat menempel ke garis bawah sel. */
      .rapor-print-view td, .rapor-print-view th {
        vertical-align: middle !important;
      }
      .rapor-print-view tr, .rapor-print-view tbody, .rapor-print-view thead {
        vertical-align: middle !important;
      }

      /* Warna sekunder #ff9402 dengan opacity rendah untuk baris tabel */
      .rapor-print-view .row-accent {
        background-color: rgba(255, 148, 2, 0.12) !important;
      }
      .rapor-print-view .row-accent-strong {
        background-color: rgba(255, 148, 2, 0.22) !important;
      }
      /* ===== Trilogi Mainriang =====
         JANGAN memakai elemen block (div/h4/ul/li) untuk judul grup dan habit.
         html2canvas selalu menempelkan teks ke dasar kotak block dan tidak mendukung
         vertical-align, sehingga judul/habit tampak "tenggelam".
         Solusinya: rendam semuanya dalam <table> (satu sel per baris). Di dalam sel tabel,
         posisi baris teks dihitung per baris, jadi padding atas/bawah benar-benar diterapkan
         dan teks otomatis berada di tengah — ini pola yang sudah terbukti benar di section
         Tahap Perkembangan, Antropometri, dan Kehadiran. */
      .rapor-print-view .trilogi-table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
      }
      .rapor-print-view .trilogi-table col.trilogi-col-mark {
        width: 18px;
      }
      .rapor-print-view .trilogi-table td {
        padding: 0 !important;
        border: none !important;
        vertical-align: middle !important;
      }
      /* Judul grup Trilogi.
         html2canvas menempelkan teks ke dasar kotak dan mengabaikan vertical-align,
         jadi cat warna tidak boleh satu lapisan dengan teksnya.

         Struktur TERBUKTI di rapor ini (permintaan sebelumnya):
         "Berat Badan" di dalam <td> dengan padding + div minHeight ⇒ rata tengah.
         "Nilai" (teks tabel) juga rata tengah.

         Maka judul grup dibuat sebagai SEL TABEL dengan padding atas-bawah yang sama
         seperti sel lain, tinggi TIDAK dikunci (tanpa height/line-height/overflow),
         dan cat oranye dipasang sebagai border-left tebal + background sel.
         Tidak ada lapisan yang ditumpuk, tidak ada overflow yang memotong teks. */
      .rapor-print-view .trilogi-table td.trilogi-group-cell {
        padding: 0px 10px 15px 15px !important;
        background-color: #ff9402 !important;
        color: #ffffff !important;
        font-weight: 700 !important;
        font-size: 14px !important;
        line-height: 1.35 !important;
        border-left: 4px solid #7a4600 !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      /* Baris habit + kalimat */
      .rapor-print-view .trilogi-table td.trilogi-item-cell {
        padding: 2px 0 !important;
        font-size: 12px !important;
        line-height: 1.45 !important;
      }
      .rapor-print-view .trilogi-table td.trilogi-mark-cell {
        padding: 2px 0 !important;
        text-align: center;
        font-size: 12px !important;
        line-height: 1.45 !important;
        vertical-align: top !important;
      }
      .rapor-print-view .trilogi-habit-text {
        color: #581c87;
        font-weight: 600;
        font-size: 11px !important;
        line-height: 1.35 !important;
        margin-bottom: 1px;
      }
      .rapor-print-view .trilogi-group-spacer td {
        height: 8px;
        padding: 0 !important;
      }

      /* Penanda pindah halaman antar bagian. Di layar tinggi 0 (tidak terlihat);
         saat Cetak PDF tingginya diisi 1 halaman penuh oleh fillPageBreakHeights
         di rapor/page.tsx, sehingga bagian berikutnya mulai di halaman baru. */
      .rapor-print-view .rapor-page-break {
        height: 0;
        overflow: hidden;
        margin: 0;
        padding: 0;
        border: none;
      }

      @media print {
        @page {
          size: A4;
          margin: 0;
        }
        html, body {
          background: white !important;
        }
        body {
          visibility: hidden;
        }
        .rapor-print-view {
          visibility: visible;
          position: absolute;
          left: 0 !important;
          top: 0 !important;
          width: 210mm !important;
          height: auto !important;
          min-height: auto !important;
          margin: 0 !important;
          padding: 10mm !important;
          background-color: white !important;
          box-sizing: border-box;
          border: none !important;
          box-shadow: none !important;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
          z-index: 9999;
        }
        .rapor-print-view * {
          visibility: visible;
        }
        /* Ulangi aturan vertical-align di media print agar ikut terbaca kanvas/generator PDF */
        .rapor-print-view td, .rapor-print-view th {
          vertical-align: middle !important;
        }
      }
    `}</style>
    <div className="rapor-print-view bg-white font-sans text-[#111827] mx-auto shadow-lg" style={{ width: '210mm', minHeight: '297mm', padding: '15mm', boxSizing: 'border-box', borderSpacing: 0 }}>
      {/* Tahap Perkembangan */}
      <div className="mb-6">
        <h3 className="text-lg font-bold text-[#581c87] mb-2 border-b-2 border-[#f3f4f6] pb-1">
          Tahap Perkembangan {siswa.nama}
          {jenjangUsia && (
            <span className="block text-sm font-semibold text-[#4b5563] mt-0.5">{jenjangUsia}</span>
          )}
        </h3>
        <table className="w-full text-xs border-collapse border border-[#d1d5db] rounded-lg overflow-hidden">
          <thead className="bg-[#581c87] text-[#ffffff]">
            <tr>
              <th className="p-2 text-left align-middle"><div style={cellBoxSingle}>Domain / Aspek Perkembangan</div></th>
              <th className="p-2 w-24 text-center align-middle"><div style={cellBoxSingle}>Nilai</div></th>
            </tr>
          </thead>
          <tbody>
            {nilaiPerkembangan.length === 0 ? (
              <tr><td colSpan={2} className="p-3 text-center italic text-[#6b7280] border border-[#d1d5db]"><div style={cellBoxSingle}>Tidak ada data penilaian.</div></td></tr>
            ) : (
                nilaiPerkembangan.map((item, idx) => (
                <tr key={idx} className={idx % 2 === 0 ? "bg-[#ffffff]" : "row-accent"}>
                  <td className="border border-[#d1d5db] px-3 pb-3 align-middle">
                    <div style={cellBoxMulti}>
                      {item.lingkup && (
                          <div className="text-[#581c87] text-[10px] mt-0.5 font-medium leading-tight">Lingkup: {item.lingkup}</div>
                      )}
                      {item.namaAspek && <div className="text-[#4b5563] pl-3 mt-0.5 text-[10px] leading-tight">• {item.namaAspek}</div>}
                      <div className="font-semibold text-[#1f2937] leading-tight">{item.namaDomain}</div>
                    </div>
                  </td>
                  <td className="border border-[#d1d5db] px-3 pb-3 text-center font-bold align-middle text-xs">
                    <div style={cellBoxSingle}>{kriteriaPerkembangan[item.nilai] || item.nilai}</div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Indikator Belajar (tidak ditampilkan untuk Playgroup)
           Penanda pindah halaman ikut di dalam kondisi ini agar untuk Playgroup
           tidak ada dua penanda berurutan (yang bisa menimbulkan halaman kosong). */}
      {!isPlaygroup && (
        <>
          <div className="rapor-page-break" aria-hidden="true" />
          <div className="mb-6">
          <h3 className="text-lg font-bold text-[#581c87] mb-2 border-b-2 border-[#f3f4f6] pb-1">Indikator Belajar</h3>
          <table className="w-full text-xs border-collapse border border-[#d1d5db] rounded-lg overflow-hidden">
            <thead className="bg-[#581c87] text-[#ffffff]">
              <tr>
                <th className="p-2 text-left align-middle"><div style={cellBoxSingle}>Indikator / Sub Indikator</div></th>
                <th className="p-2 w-24 text-center align-middle"><div style={cellBoxSingle}>Nilai</div></th>
              </tr>
            </thead>
            <tbody>
              {nilaiIndikator.length === 0 ? (
                <tr><td colSpan={2} className="p-3 text-center italic text-[#6b7280] border border-[#d1d5db]"><div style={cellBoxSingle}>Tidak ada data penilaian.</div></td></tr>
              ) : (
                Array.from(groupedIndikator.entries()).map(([indikator, items], groupIdx) => (
                  <React.Fragment key={groupIdx}>
                    <tr className="row-accent-strong">
                      <td colSpan={2} className="border border-[#d1d5db] p-2 font-bold text-[#1f2937] align-middle"><div style={cellBoxSingle}>{indikator}</div></td>
                    </tr>
                    {items.map((item, idx) => (
                      <tr key={`${groupIdx}-${idx}`} className="bg-[#ffffff]">
                        <td className="border border-[#d1d5db] p-2 pl-6 align-middle">
                          <div style={cellBoxMulti}><span className="text-[#4b5563] text-[10px]">• {item.namaSubIndikator}</span></div>
                        </td>
                        <td className="border border-[#d1d5db] p-2 text-center font-bold align-middle text-xs">
                          <div style={cellBoxSingle}>{kriteriaIndikator[item.nilai] || item.nilai}</div>
                        </td>
                      </tr>
                    ))}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
          </div>
        </>
      )}

      {/* Pindah halaman sebelum Trilogi Mainriang */}
      <div className="rapor-page-break" aria-hidden="true" />

      {/* Trilogi Mainriang */}
      <div className="mb-6">
        <h3 className="text-lg font-bold text-[#581c87] mb-2 border-b-2 border-[#f3f4f6] pb-1">Trilogi Mainriang</h3>
        {groupedTrilogi.size === 0 ? (
          <p className="text-xs italic text-[#6b7280]">Tidak ada data penilaian.</p>
        ) : (
          <table className="trilogi-table">
            <colgroup>
              <col className="trilogi-col-mark" />
              <col />
            </colgroup>
            <tbody>
              {Array.from(groupedTrilogi.entries()).map(([trilogi, items], groupIdx) => (
                <React.Fragment key={groupIdx}>
                  {/* Judul grup = satu <td> biasa dengan padding (pola yang sudah terbukti
                      rata tengah di rapor). Cat oranye dari background sel, bukan lapisan
                      yang ditumpuk. */}
                  <tr>
                    <td colSpan={2} className="trilogi-group-cell">{trilogi}</td>
                  </tr>
                  {items.map((item, idx) => (
                    <tr key={idx}>
                      <td className="trilogi-mark-cell">•</td>
                      <td className="trilogi-item-cell">
                        {item.habit && (
                          <div className="trilogi-habit-text">{item.habit}</div>
                        )}
                        <div>{item.sentence}</div>
                      </td>
                    </tr>
                  ))}
                  {groupIdx < groupedTrilogi.size - 1 && (
                    <tr className="trilogi-group-spacer"><td colSpan={2} /></tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pindah halaman sebelum Antropometri
           Antropometri + Kehadiran + Catatan Guru + Tanda Tangan = SATU bagian */}
      <div className="rapor-page-break" aria-hidden="true" />

      {/* Antropometri (kiri) & Kehadiran (kanan) dalam SATU baris.
           Memakai tabel pembungkus (bukan flex) agar stabil di html2canvas, sama
           seperti TTD. Kehadiran tidak ditampilkan untuk Playgroup; pada kasus itu
           kolom kanan dibiarkan kosong sehingga Antropometri tetap di kiri. */}
      <div className="mb-6">
        <table className="w-full border-collapse" style={{ tableLayout: 'fixed' }}>
          <tbody>
            <tr>
              <td className="align-top" style={{ width: '50%', paddingRight: '12px', verticalAlign: 'top' }}>
                <h3 className="text-lg font-bold text-[#581c87] mb-2 border-b-2 border-[#f3f4f6] pb-1">Antropometri</h3>
                <table className="w-full text-xs border-collapse border border-[#d1d5db] rounded-lg overflow-hidden">
                  <tbody>
                    <tr className="bg-[#ffffff]">
                      <td className="border border-[#d1d5db] p-2 align-middle"><div style={cellBoxSingle}>Berat Badan</div></td>
                      <td className="border border-[#d1d5db] p-2 text-center font-bold align-middle"><div style={cellTextRight}>{infoTambahan?.beratBadan || "-"} kg</div></td>
                    </tr>
                    <tr className="row-accent">
                      <td className="border border-[#d1d5db] p-2 align-middle"><div style={cellBoxSingle}>Tinggi Badan</div></td>
                      <td className="border border-[#d1d5db] p-2 text-center font-bold align-middle"><div style={cellTextRight}>{infoTambahan?.tinggiBadan || "-"} cm</div></td>
                    </tr>
                    <tr className="bg-[#ffffff]">
                      <td className="border border-[#d1d5db] p-2 align-middle"><div style={cellBoxSingle}>Lingkar Kepala</div></td>
                      <td className="border border-[#d1d5db] p-2 text-center font-bold align-middle"><div style={cellTextRight}>{infoTambahan?.lingkarKepala || "-"} cm</div></td>
                    </tr>
                  </tbody>
                </table>
              </td>
              <td className="align-top" style={{ width: '50%', paddingLeft: '12px', verticalAlign: 'top' }}>
                {!isPlaygroup && (
                  <>
                    <h3 className="text-lg font-bold text-[#581c87] mb-2 border-b-2 border-[#f3f4f6] pb-1">Kehadiran</h3>
                    <table className="w-full text-xs border-collapse border border-[#d1d5db] rounded-lg overflow-hidden">
                      <tbody>
                        <tr className="bg-[#ffffff]">
                          <td className="border border-[#d1d5db] p-2 align-middle"><div style={cellBoxSingle}>Sakit</div></td>
                          <td className="border border-[#d1d5db] p-2 text-center font-bold align-middle"><div style={cellTextRight}>{infoTambahan?.sakit || 0} hari</div></td>
                        </tr>
                        <tr className="row-accent">
                          <td className="border border-[#d1d5db] p-2 align-middle"><div style={cellBoxSingle}>Ijin</div></td>
                          <td className="border border-[#d1d5db] p-2 text-center font-bold align-middle"><div style={cellTextRight}>{infoTambahan?.ijin || 0} hari</div></td>
                        </tr>
                        <tr className="bg-[#ffffff]">
                          <td className="border border-[#d1d5db] p-2 align-middle"><div style={cellBoxSingle}>Tanpa Keterangan</div></td>
                          <td className="border border-[#d1d5db] p-2 text-center font-bold align-middle"><div style={cellTextRight}>{infoTambahan?.alpa || 0} hari</div></td>
                        </tr>
                      </tbody>
                    </table>
                  </>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Catatan Guru */}
      <div className="mb-6">
        <h3 className="text-lg font-bold text-[#581c87] mb-2 border-b-2 border-[#f3f4f6] pb-1">Catatan Guru</h3>
        <p className="text-justify indent-6 text-sm whitespace-pre-line">
          {catatanGuru}
        </p>
      </div>

       {/* TTD
           Memakai tabel (bukan flex/div) karena html2canvas yang dipakai
           html2pdf lebih stabil menghitung posisi sel tabel saat render PDF. */}
       <div className="pt-8 text-sm">
            <table className="w-full border-collapse text-center" style={{ tableLayout: 'fixed' }}>
                <tbody>
                    {/* Baris 0: Kota & Titimangsa (tengah, di atas kedua kolom) */}
                    <tr>
                        <td colSpan={2} className="pb-6">
                            <p className="mb-1">{kota}, {formatTitimangsa(titimangsa)}</p>
                        </td>
                    </tr>
                    {/* Baris 1: Wali Kelas (kiri) & kolom kanan.
                        Kolom kanan = Guru Pendamping (Asisten Guru) jika ada;
                        jika tidak ada, diisi Kepala Sekolah agar sejajar dengan Wali Kelas. */}
                    <tr>
                        <td className="align-top w-1/2">
                            <p className="mb-1">Wali Kelas,</p>
                            {renderAreaTtd(ttdWaliTampil)}
                            <p className="font-bold">{namaWaliKelas}</p>
                        </td>
                        <td className="align-top w-1/2">
                            <p className="mb-1">{labelKolomKanan}</p>
                            {renderAreaTtd(ttdKananTampil, !adaGuruPendamping ? stampKepsekTampil : undefined)}
                            <p className="font-bold">{namaKolomKanan}</p>
                        </td>
                    </tr>
                    {/* Baris 2: Kepala Sekolah (tengah) — hanya jika ada Guru Pendamping */}
                    {adaGuruPendamping && (
                        <tr>
                            <td colSpan={2} className="pt-12">
                                <p className="mb-1">Kepala Sekolah</p>
                                {renderAreaTtd(ttdKepsekTampil, stampKepsekTampil)}
                                <p className="font-bold">{namaKepalaSekolah}</p>
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>

    </div>
    </>
  );
};

export default TemplateRapor;
