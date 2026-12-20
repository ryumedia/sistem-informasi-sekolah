"use client";
import { useState, useRef, useEffect, useMemo } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs, query, orderBy, where } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { Printer, Loader2 } from 'lucide-react';
import TemplateRapor from '@/components/TemplateRapor';
import { isGuruRole } from '@/lib/roles';

interface Html2PdfOptions {
  margin?: any;
  filename?: string;
  image?: {
    type?: 'jpeg' | 'png' | 'webp';
    quality?: number;
  };
  html2canvas?: {
    scale?: number;
    useCORS?: boolean;
    scrollY?: number;
    [key: string]: any;
  };
  jsPDF?: {
    unit?: string;
    format?: string;
    orientation?: string;
    [key: string]: any;
  };
  pagebreak?: {
    mode?: string | string[];
    before?: string | string[];
    after?: string | string[];
    avoid?: string | string[];
  };
  [key: string]: any;
}


// Penanda pindah halaman di dalam TemplateRapor.
// Elemen ".rapor-page-break" adalah pengisi; tingginya dihitung oleh
// fillPageBreakHeights() supaya bagian setelahnya mulai tepat di halaman baru.
const PAGEBREAK_CLASS = 'rapor-page-break';

// Layout cetak (mm). Margin html2pdf dipakai agar setiap halaman punya ruang
// atas/bawah; margin bawah 20mm memberi ruang untuk footer yang digambar jsPDF
// di y = 290mm, sehingga isi halaman tidak menabrak footer.
const PRINT_MARGIN: [number, number, number, number] = [15, 15, 20, 15]; // top, left, bottom, right
const PAGE_W_MM = 210;
const PAGE_H_MM = 297;
const CONTENT_W_MM = PAGE_W_MM - PRINT_MARGIN[1] - PRINT_MARGIN[3]; // 180mm
const CONTENT_H_MM = PAGE_H_MM - PRINT_MARGIN[0] - PRINT_MARGIN[2]; // 262mm

/**
 * Siapkan tampilan rapor agar pas dengan area konten html2pdf (180mm):
 * lebar 180mm, tanpa padding/min-height layar. Dikembalikan setelah cetak.
 * Tanpa ini, rapor 210mm lebih lebar dari container html2pdf (180mm) sehingga
 * sisi kanan tabel terpotong.
 *
 * Selain itu, blok terakhir (TTD) diberi padding bawah saat cetak: tanpa ini
 * blok TTD menempel ke tepi bawah kanvas html2canvas sehingga bagian bawah
 * huruf terakhir (mis. nama Kepala Sekolah) terpotong. Padding diberikan pada
 * BLOK TTD (bukan pada .rapor-print-view) agar ikut dihitung preventBlockSplits:
 * blok pindah utuh bila tidak cukup, bukan meluber ke halaman baru.
 */
const preparePrintLayout = (root: HTMLElement): (() => void) => {
  const rapor = root.querySelector<HTMLElement>('.rapor-print-view');
  if (!rapor) return () => {};
  const prev = {
    width: rapor.style.width,
    padding: rapor.style.padding,
    minHeight: rapor.style.minHeight,
    margin: rapor.style.margin,
    boxShadow: rapor.style.boxShadow,
  };
  rapor.style.width = `${CONTENT_W_MM}mm`;
  rapor.style.padding = '0';
  rapor.style.minHeight = '0';
  rapor.style.margin = '0';
  rapor.style.boxShadow = 'none';

  // Padding bawah pada blok terakhir (TTD) supaya nama paling bawah tidak
  // terpotong di tepi kanvas html2canvas. Diberikan pada BLOK TTD; tetapi
  // jika sisa ruang halaman di bawah blok terlalu sempit (< 4mm), blok TTD
  // dipindah utuh ke halaman baru oleh preventBlockSplits (yang melihat
  // padding ini) sehingga tetap ada ruang untuk padding.
  const lastBlock = rapor.lastElementChild as HTMLElement | null;
  const prevLastPad = lastBlock ? lastBlock.style.paddingBottom : '';
  if (lastBlock && !lastBlock.classList.contains(PAGEBREAK_CLASS)) {
    lastBlock.style.paddingBottom = '4mm';
  }
  return () => {
    rapor.style.width = prev.width;
    rapor.style.padding = prev.padding;
    rapor.style.minHeight = prev.minHeight;
    rapor.style.margin = prev.margin;
    rapor.style.boxShadow = prev.boxShadow;
    if (lastBlock) lastBlock.style.paddingBottom = prevLastPad;
  };
};

/**
 * Atur tinggi tiap penanda pindah halaman agar bagian setelahnya SELALU mulai
 * tepat di awal halaman baru, walaupun bagian sebelumnya belum penuh.
 *
 * Cara hitung:
 * - Saat cetak, rapor selebar area konten (180mm). html2pdf memotong kanvas
 *   per halaman dengan pxPageHeight = floor(canvasWidth * inner.ratio), dengan
 *   inner.ratio = tinggi area konten / lebar area konten = 262/180.
 * - Tiap penanda diukur SETELAH penanda sebelumnya diperbesar (di clone tersembunyi
 *   yang sama), lalu diisi sampai bagian berikutnya jatuh tepat di awal halaman
 *   berikutnya (k x pageH). Margin atas halaman sudah ditangani margin html2pdf.
 * - Tinggi penanda dikembalikan setelah PDF selesai dibuat (preview tetap normal).
 */
const fillPageBreakHeights = (root: HTMLElement, canvasScale = 1): (() => void) => {
  const rapor = root.querySelector<HTMLElement>('.rapor-print-view');
  if (!rapor) return () => {};
  const markers = Array.from(root.querySelectorAll<HTMLElement>(`.${PAGEBREAK_CLASS}`));
  if (markers.length === 0) return () => {};
  const previous = markers.map((m) => m.style.height);

  // Clone tersembunyi dengan ukuran sama seperti rapor saat dicetak (180mm,
  // tanpa padding).
  const host = document.createElement('div');
  host.style.cssText =
    'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;' +
    `width:${CONTENT_W_MM}mm;margin:0;padding:0;box-sizing:border-box;`;
  const clone = rapor.cloneNode(true) as HTMLElement;
  clone.style.width = `${CONTENT_W_MM}mm`;
  clone.style.padding = '0';
  clone.style.margin = '0';
  clone.style.minHeight = '0';
  host.appendChild(clone);
  document.body.appendChild(host);

  try {
    const cloneMarkers = Array.from(clone.querySelectorAll<HTMLElement>(`.${PAGEBREAK_CLASS}`));
    const cloneRect = clone.getBoundingClientRect();
    // Samakan persis dengan html2pdf/html2canvas:
    // - html2canvas: options.width = Math.ceil(lebar elemen), canvas.width = floor(width x scale)
    // - html2pdf  : pxPageHeight = floor(canvas.width x inner.ratio),
    //               inner.ratio = 262/180 (tinggi/lebar area konten)
    // - dalam CSS px: pageH = pxPageHeight / scale
    const canvasW = Math.floor(Math.ceil(cloneRect.width) * canvasScale);
    const pageH = Math.floor(canvasW * (CONTENT_H_MM / CONTENT_W_MM)) / canvasScale;
    const hostTop = cloneRect.top;

    for (let i = 0; i < cloneMarkers.length; i++) {
      const cm = cloneMarkers[i];
      const markerTop = cm.getBoundingClientRect().top - hostTop;
      // PENTING: toleransi ±2px di sekitar batas halaman. Jika bagian sebelumnya
      // berakhir tepat di batas halaman (mis. markerTop = pageH + 0.3), rumus
      // Math.ceil(markerTop / pageH) akan menghasilkan k = 2 -> pengisi ~1 halaman
      // penuh -> muncul HALAMAN KOSONG di antaranya. Dengan toleransi ini,
      // posisi yang sudah di (atau sangat dekat dengan) awal halaman tidak diisi.
      const EPS = 2;
      const mod = markerTop % pageH;
      // - mod <= EPS  : sudah di awal halaman -> tidak perlu pengisi.
      // - mod > EPS   : isi sisa halaman agar bagian berikutnya mulai di awal
      //                 halaman baru.
      const height = mod <= EPS ? 0 : Math.ceil(pageH - mod);
      cm.style.height = `${height}px`;
      if (markers[i]) markers[i].style.height = `${height}px`;
    }
  } finally {
    document.body.removeChild(host);
  }

  return () => {
    markers.forEach((m, i) => { m.style.height = previous[i]; });
  };
};

/**
 * Pecah bagian yang lebih tinggi dari 1 halaman menjadi beberapa "chunk" di
 * DOM cetak, supaya tiap chunk muat di area konten (262mm). Tanpa ini, html2pdf
 * memotong kanvas 277mm dari tepi atas margin — halaman lanjutan mulai di y=0
 * dan isi bagian bawahnya jatuh ke zona footer.
 *
 * Setiap chunk = <div class="rapor-page-break"> + salinan wadah bagian yang berisi
 * judul asli + tabel dengan header + sebagian baris. Chunk terakhir tetap memakai
 * elemen asli. Semua perubahan dikembalikan setelah cetak.
 */
const chunkLongSections = (root: HTMLElement, canvasScale = 1): (() => void) => {
  const rapor = root.querySelector<HTMLElement>('.rapor-print-view');
  if (!rapor) return () => {};
  const width = rapor.getBoundingClientRect().width || 1;
  const canvasW = Math.floor(Math.ceil(width) * canvasScale);
  // Kurangi sedikit (1mm) agar pembulatan piksel tidak membuat chunk meluber.
  const maxH = (Math.floor(canvasW * (CONTENT_H_MM / CONTENT_W_MM)) / canvasScale) - (96 / 25.4);

  // Hanya wadah bagian langsung dari rapor yang punya tabel (div bagian: h3 + table).
  const sections = Array.from(rapor.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains(PAGEBREAK_CLASS) && el.querySelector('table') !== null
  );

  const undo: (() => void)[] = [];
  sections.forEach((section) => {
    // Bagian yang tinggi menyatu dengan elemen berikutnya
    const table = section.querySelector('table') as HTMLTableElement | null;
    const tbody = table?.querySelector('tbody');
    if (!table || !tbody) return;
    const rows = Array.from(tbody.rows);
    if (rows.length === 0) return;
    const sectionH = section.getBoundingClientRect().height;
    // Margin bawah bagian ikut memakan ruang halaman! Tanpa memperhitungkan ini,
    // bagian yang tingginya 982px + margin 24px = 1006px dianggap muat (maxH 987)
    // sehingga tidak dipecah — penandanya lalu jatuh 15px di halaman berikutnya
    // dan diisi hampir 1 halaman penuh → HALAMAN KOSONG.
    const sectionMb = parseFloat(getComputedStyle(section).marginBottom) || 0;
    if (sectionH + sectionMb <= maxH) return;

    const heading = Array.from(section.children).find(
      (c): c is HTMLElement => c instanceof HTMLElement && /^H[1-6]$/.test(c.tagName)
    );
    const headingH = heading ? heading.getBoundingClientRect().height + (parseFloat(getComputedStyle(heading).marginBottom) || 0) : 0;
    const thead = table.tHead;
    const theadH = thead ? thead.getBoundingClientRect().height : 0;

    // Ukur tinggi kumulatif baris untuk menentukan batas chunk (dalam CSS px).
    // Sertakan sectionMb supaya chunk terakhir + margin tetap di dalam 1 halaman.
    const rowHs = rows.map((r) => r.getBoundingClientRect().height);
    const chunks: number[][] = [];
    let cur: number[] = [];
    let curH = 0;
    rows.forEach((_, i) => {
      const rh = rowHs[i];
      if (cur.length > 0 && curH + headingH + theadH + rh + sectionMb > maxH) {
        chunks.push(cur);
        cur = [];
        curH = 0;
      }
      cur.push(i);
      curH += rh;
    });
    if (cur.length > 0) chunks.push(cur);
    if (chunks.length <= 1) return;

    const parent = section.parentNode;
    if (!parent) return;

    // Pindahkan semua baris ke array agar mudah dibagi.
    const rowEls = rows;
    tbody.innerHTML = '';
    chunks[0].forEach((i) => tbody.appendChild(rowEls[i]));

    const clones: HTMLElement[] = [];
    const markers: HTMLElement[] = [];
    const anchor = section.nextSibling;
    for (let ci = 1; ci < chunks.length; ci++) {
      const clone = section.cloneNode(false) as HTMLElement;
      clone.className = section.className;
      clone.removeAttribute('data-section');
      // Judul kloning: tambahkan "(lanjutan) " pada heading.
      if (heading) {
        const nh = heading.cloneNode(true) as HTMLElement;
        nh.insertBefore(document.createTextNode('(lanjutan) '), nh.firstChild);
        clone.appendChild(nh);
      }
      const nt = table.cloneNode(false) as HTMLTableElement;
      nt.className = table.className;
      nt.removeAttribute('style');
      // Salin struktur tabel non-baris (colgroup, thead) agar lebar kolom &
      // header chunk lanjutan sama dengan tabel aslinya (penting untuk tabel
      // Trilogi yang memakai colgroup).
      Array.from(table.children).forEach((child) => {
        if (child.tagName === 'TBODY') return;
        nt.appendChild(child.cloneNode(true));
      });
      const nbody = document.createElement('tbody');
      chunks[ci].forEach((i) => nbody.appendChild(rowEls[i]));
      nt.appendChild(nbody);
      clone.appendChild(nt);
      const marker = document.createElement('div');
      marker.className = PAGEBREAK_CLASS;
      marker.setAttribute('aria-hidden', 'true');
      parent.insertBefore(marker, anchor);
      parent.insertBefore(clone, anchor);
      markers.push(marker);
      clones.push(clone);
    }
    undo.push(() => {
      // Kembalikan semua baris ke tbody asli dan hapus clone + penanda.
      chunks.forEach((c) => c.forEach((i) => tbody.appendChild(rowEls[i])));
      clones.forEach((c) => c.remove());
      markers.forEach((m) => m.remove());
    });
  });

  return () => {
    undo.reverse().forEach((fn) => fn());
  };
};

/**
 * Cegah blok terpotong di batas halaman (mis. tabel Tanda Tangan di bagian
 * terakhir: Antropometri + Kehadiran + Catatan Guru + TTD). Bagian terakhir
 * sengaja tidak diberi penanda antar bloknya, tetapi jika salah satu blok
 * jatuh melintasi batas halaman, blok itu akan terpotong — nama Kepala
 * Sekolah yang ada di baris paling bawah tabel TTD ikut terpotong.
 *
 * Fungsi ini menyisipkan penanda pindah halaman SEBELUM blok yang akan
 * melintasi batas, lalu langsung mengisi tinggi penanda = sisa halaman,
 * sehingga seluruh blok mulai utuh di halaman baru.
 *
 * Dipanggil SETELAH fillPageBreakHeights (penanda yang ada sudah berukuran),
 * dan bekerja di DOM asli (posisi diukur ulang tiap iterasi).
 */
const preventBlockSplits = (root: HTMLElement, canvasScale = 1): (() => void) => {
  const rapor = root.querySelector<HTMLElement>('.rapor-print-view');
  if (!rapor) return () => {};
  const raporRect = rapor.getBoundingClientRect();
  const canvasW = Math.floor(Math.ceil(raporRect.width) * canvasScale);
  const pageH = Math.floor(canvasW * (CONTENT_H_MM / CONTENT_W_MM)) / canvasScale;
  const raporTop = raporRect.top;
  const EPS = 2;
  const inserted: HTMLElement[] = [];

  const children = Array.from(rapor.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains(PAGEBREAK_CLASS)
  );
  for (const child of children) {
    const r = child.getBoundingClientRect();
    const h = r.height;
    // Blok yang lebih tinggi dari 1 halaman tidak mungkin muat utuh — biarkan.
    if (h > pageH) continue;
    const top = r.top - raporTop;
    const bottom = r.bottom - raporTop;
    const mod = top % pageH;
    // Sudah di awal halaman (atau sangat dekat) -> tidak terpotong.
    if (mod <= EPS) continue;
    const boundary = (Math.floor(top / pageH) + 1) * pageH;
    // Blok melintasi batas halaman -> pindahkan utuh ke halaman berikutnya.
    // (Padding bawah 4mm pada blok TTD sudah termasuk dalam tinggi blok, jadi
    // kondisi ini juga menangkap blok yang teks terakhirnya terlalu dekat tepi.)
    if (bottom > boundary + EPS) {
      const marker = document.createElement('div');
      marker.className = PAGEBREAK_CLASS;
      marker.setAttribute('aria-hidden', 'true');
      marker.style.height = `${Math.ceil(pageH - mod)}px`;
      rapor.insertBefore(marker, child);
      inserted.push(marker);
    }
  }

  return () => {
    inserted.forEach((m) => m.remove());
  };
};

interface Siswa {
  id: string;
  nama: string;
  namaPanggilan?: string;
  kelas: string;
  nis: string;
  nisn: string;
  foto?: string; // Sesuaikan dengan field di database
  cabang?: string;
}

interface Cabang {
  id: string;
  nama: string;
}

interface Semester {
  id: string;
  namaPeriode: string;
  isDefault?: boolean;
}

interface Kelas {
  id: string;
  namaKelas: string;
  cabang: string;
  guruKelas?: string[];
  asistenGuru?: string[];
  guruKelasIds?: string[];
  asistenGuruIds?: string[];
}

// Kelas dianggap milik guru jika ia terdaftar sebagai guru kelas ATAU asisten guru.
// Diutamakan ID guru; nama dipakai sebagai fallback untuk kelas data lama.
const isKelasMilikGuru = (k: Kelas, nama?: string, guruId?: string) => {
  if (guruId && (k.guruKelasIds?.includes(guruId) || k.asistenGuruIds?.includes(guruId))) return true;
  return !!nama && (!!k.guruKelas?.includes(nama) || !!k.asistenGuru?.includes(nama));
};

const RaporPage = () => {
  const [siswaList, setSiswaList] = useState<Siswa[]>([]);
  const [selectedSiswaId, setSelectedSiswaId] = useState<string | null>(null);
  const [selectedKelas, setSelectedKelas] = useState<string>('');
  const [catatanGuru, setCatatanGuru] = useState<string>('');
  // Pilihan guru: tampilkan gambar tanda tangan di rapor atau tidak
  const [tampilkanTandaTangan, setTampilkanTandaTangan] = useState<boolean>(true);
  const [showPreview, setShowPreview] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [fetchingSiswa, setFetchingSiswa] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<string>("");
  // Nama guru yang sedang login (untuk membatasi kelas yang boleh dipilih)
  const [guruNama, setGuruNama] = useState<string>("");
  // ID dokumen guru (untuk mencocokkan penugasan kelas lewat guruKelasIds/asistenGuruIds)
  const [guruId, setGuruId] = useState<string>("");
  // Penanda agar fetch master data hanya berjalan sekali (StrictMode dev menjalankan effect 2x)
  const hasFetchedRef = useRef(false);

  // Master Data State
  const [cabangList, setCabangList] = useState<Cabang[]>([]);
  const [semesterList, setSemesterList] = useState<Semester[]>([]);
  const [kelasListData, setKelasListData] = useState<Kelas[]>([]);
  const [selectedCabangId, setSelectedCabangId] = useState<string>('');
  const [selectedSemesterId, setSelectedSemesterId] = useState<string>('');

  const componentRef = useRef<HTMLDivElement>(null);

  // Catatan: JANGAN memanggil enableNetwork(db) di sini.
  // Dengan persistentMultipleTabManager, memanggil enableNetwork() saat Firestore
  // sudah online membuat SDK mendaftarkan ulang target query yang sama sehingga
  // muncul error: [code=already-exists] Target ID already exists: <n>.
  // Error itu membuat listener/getDocs gagal dan data siswa tidak termuat.
  // Koneksi Firestore sudah otomatis aktif saat aplikasi diinisialisasi.

  useEffect(() => {
    if (hasFetchedRef.current) return;
    hasFetchedRef.current = true;
    const fetchSiswa = async () => {
      setFetchingSiswa(true);
      setFetchError(null);
      try {
        // 1. Fetch Cabang
        const snapCabang = await getDocs(query(collection(db, "cabang"), orderBy("nama", "asc")));
        setCabangList(snapCabang.docs.map(d => ({ id: d.id, ...d.data() } as Cabang)));

        // 2. Fetch Semester
        const snapSemester = await getDocs(query(collection(db, "kpi_periode"), orderBy("namaPeriode", "asc")));
        const semesters = snapSemester.docs.map(d => ({ id: d.id, ...d.data() } as Semester));
        setSemesterList(semesters);
        
        // Set Default Semester
        const defaultSem = semesters.find(s => s.isDefault);
        if (defaultSem) setSelectedSemesterId(defaultSem.id);

        // 3. Fetch Kelas
        const snapKelas = await getDocs(query(collection(db, "kelas"), orderBy("namaKelas", "asc")));
        setKelasListData(snapKelas.docs.map(d => ({ id: d.id, ...d.data() } as Kelas)));

        // 4. Fetch Siswa
        const snapSiswa = await getDocs(query(collection(db, "siswa"), orderBy("nama", "asc")));
        setSiswaList(snapSiswa.docs.map(doc => ({ id: doc.id, ...doc.data() })) as Siswa[]);
      } catch (error) {
        console.error("Error fetching siswa: ", error);
        setFetchError("Gagal memuat data siswa. Silakan coba lagi nanti.");
      } finally {
        setFetchingSiswa(false);
      }
    };
    fetchSiswa();
  }, []);

  // Auth & Role Logic
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser && cabangList.length > 0 && kelasListData.length > 0) {
        try {
          const q = query(collection(db, "guru"), where("email", "==", currentUser.email));
          const querySnapshot = await getDocs(q);
          if (!querySnapshot.empty) {
            const userData = querySnapshot.docs[0].data();
            setUserRole(userData.role);
            setGuruNama(userData.nama || "");
            setGuruId(querySnapshot.docs[0].id);

            if (userData.role === "Kepala Sekolah" || isGuruRole(userData.role)) {
              const userCabangName = userData.cabang;
              const foundCabang = cabangList.find(c => c.nama === userCabangName);
              
              if (foundCabang) {
                setSelectedCabangId(foundCabang.id);
                
                if (isGuruRole(userData.role)) {
                   const guruName = userData.nama;
                   const guruIdLogin = querySnapshot.docs[0].id;
                   // Ambil SEMUA kelas yang diampu guru ini di cabangnya (sebagai guru kelas / asisten guru)
                   const guruKelasList = kelasListData.filter(k => isKelasMilikGuru(k, guruName, guruIdLogin) && k.cabang === userCabangName);
                   // Jika hanya 1 kelas, langsung pilih kelas tersebut.
                   // Jika lebih dari 1, biarkan kosong agar guru memilih sendiri.
                   if (guruKelasList.length === 1) {
                     setSelectedKelas(guruKelasList[0].namaKelas);
                   }
                }
              }
            }
          }
        } catch (error) {
          console.error("Error fetching user data:", error);
        }
      }
    });
    return () => unsubscribe();
  }, [cabangList, kelasListData]);

  // Daftar kelas yang diampu guru yang sedang login (kosong jika bukan Guru)
  const guruKelasOptions = useMemo(() => {
    if (!isGuruRole(userRole) || !guruNama) return [];
    return kelasListData.filter(k => isKelasMilikGuru(k, guruNama, guruId));
  }, [userRole, guruNama, guruId, kelasListData]);

  // Guru hanya boleh memilih kelasnya sendiri; jika hanya punya 1 kelas, dropdown dikunci
  const isKelasLocked = isGuruRole(userRole) && guruKelasOptions.length <= 1;

  // Filter Kelas based on Selected Cabang (dan dibatasi ke kelas milik guru)
  const filteredKelasOptions = useMemo(() => {
    if (!selectedCabangId) return [];
    const selectedCabang = cabangList.find(c => c.id === selectedCabangId);
    if (!selectedCabang) return [];
    const kelasCabang = kelasListData.filter(k => k.cabang === selectedCabang.nama);
    if (isGuruRole(userRole)) {
      return kelasCabang.filter(k => isKelasMilikGuru(k, guruNama, guruId));
    }
    return kelasCabang;
  }, [selectedCabangId, cabangList, kelasListData, userRole, guruNama, guruId]);

  const filteredSiswa = useMemo(() => {
    let students = siswaList;

    // Filter by Cabang
    if (selectedCabangId) {
      const selectedCabang = cabangList.find(c => c.id === selectedCabangId);
      if (selectedCabang) {
        students = students.filter(s => s.cabang === selectedCabang.nama);
      }
    }

    // Filter by Selected Kelas
    if (selectedKelas) {
      students = students.filter(s => s.kelas === selectedKelas);
    } else if (isGuruRole(userRole)) {
      // Guru tanpa kelas terpilih: batasi ke siswa di kelas yang diampu saja
      const kelasGuru = guruKelasOptions.map(k => k.namaKelas);
      students = students.filter(s => kelasGuru.includes(s.kelas));
    }
    
    return students;
  }, [siswaList, selectedCabangId, cabangList, selectedKelas, userRole, guruKelasOptions]);

  const selectedSiswa = useMemo(() => {
    if (!selectedSiswaId) return null;
    return siswaList.find(s => s.id === selectedSiswaId) || null;
  }, [selectedSiswaId, siswaList]);

  const handleSiswaChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setSelectedSiswaId(e.target.value);
    setShowPreview(false); 
  };

  // Catatan guru dikosongkan setiap kali siswa berganti agar tidak terbawa ke siswa lain
  useEffect(() => {
    setCatatanGuru('');
  }, [selectedSiswaId]);

  const handleCabangChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setSelectedCabangId(e.target.value);
    setSelectedKelas(''); // Reset kelas
    setSelectedSiswaId(null);
    setShowPreview(false);
  };

  const handleKelasChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setSelectedKelas(e.target.value);
    setSelectedSiswaId(null); // Reset pilihan siswa saat kelas diganti
    setShowPreview(false);
    setCatatanGuru('');
  };

  const handlePreview = () => {
    if (!selectedSiswaId) {
      alert("Pilih siswa terlebih dahulu.");
      return;
    }
    if (!catatanGuru.trim()) {
      alert("Catatan guru tidak boleh kosong.");
      return;
    }
    setShowPreview(true);
  };

  const handlePrint = async () => {
    if (typeof window !== "undefined" && componentRef.current) {
      setIsPrinting(true);
      let restorePageBreaks: () => void = () => {};
      let restorePrintLayout: () => void = () => {};
      let restoreChunks: () => void = () => {};
      let restoreSplits: () => void = () => {};
      // Give UI a moment to update
      await new Promise(resolve => setTimeout(resolve, 100));
      try {
      // Dynamic import html2pdf agar tidak error di server side
        const module = await import("html2pdf.js");
        const html2pdf = module.default || module;
        const element = componentRef.current;
        
        // Sesuaikan rapor dengan area konten cetak (180mm), pecah bagian yang
        // lebih dari 1 halaman, lalu hitung tinggi penanda pindah halaman
        // setelah layout cetak aktif. Terakhir, cegah blok (mis. TTD) terpotong
        // di batas halaman.
        try {
          restorePrintLayout = preparePrintLayout(element);
          restoreChunks = chunkLongSections(element, 2);
          restorePageBreaks = fillPageBreakHeights(element, 2);
          restoreSplits = preventBlockSplits(element, 2);
        } catch (e) {
          console.error("Gagal mengatur pindah halaman:", e);
        }

        const opt: any = {
          // Margin cetak: atas 15mm, kiri/kanan 15mm, bawah 20mm (ruang footer).
          // Tiap halaman punya ruang kembali setelah dipotong html2pdf, sehingga
          // isi halaman lanjutan tidak menabrak footer di y = 290mm.
          margin: PRINT_MARGIN,
          filename: `Rapor_${selectedSiswa?.nama || 'Siswa'}_${new Date().getTime()}.pdf`,
          image: { type: 'jpeg', quality: 0.98 },
          html2canvas: { 
            scale: 2, 
            useCORS: true, 
            scrollY: 0,
            backgroundColor: '#ffffff' // Memaksa background putih hex
          },
          jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
          // Pindah halaman sudah diatur lewat tinggi penanda (.rapor-page-break).
          // Jangan pakai mode 'avoid-all' lagi: itu menandai SEMUA elemen sebagai
          // "jangan dipotong" sehingga bagian yang tidak cukup muat di halaman
          // justru digeser / menghasilkan halaman kosong.
          pagebreak: { mode: ['css', 'legacy'] }
        };

        // Pisahkan worker agar bisa memanggil .save() setelah manipulasi selesai
        const worker = html2pdf().from(element).set(opt).toPdf();

        await worker.get('pdf').then((pdf: any) => {
          const totalPages = pdf.internal.getNumberOfPages();
          const siswaName = selectedSiswa?.nama || "";
          const namaKelas = selectedSiswa?.kelas || "-";
          const namaSemester =
            semesterList.find(s => s.id === selectedSemesterId)?.namaPeriode || "-";
          // Footer: "<halaman> - Nama | Kelas | Semester"
          const footerText = `${siswaName} | ${namaKelas} | ${namaSemester}`;

          for (let i = 1; i <= totalPages; i++) {
            pdf.setPage(i);
            pdf.setFontSize(9);
            pdf.setTextColor(150);
            pdf.text(`${i} - ${footerText}`, 15, 290);
          }
        });

        await worker.save();
      } catch (err) {
        console.error("Print error:", err);
        alert("Gagal mencetak PDF.");
      } finally {
        try { restoreSplits(); } catch { /* abaikan */ }
        try { restorePageBreaks(); } catch { /* abaikan */ }
        try { restoreChunks(); } catch { /* abaikan */ }
        try { restorePrintLayout(); } catch { /* abaikan */ }
        setIsPrinting(false);
      }
    }
  };


  return (
    <div className="container mx-auto p-6 bg-gray-50 min-h-screen">
      <h1 className="text-4xl font-bold mb-8 text-gray-800">Cetak Rapor Siswa</h1>

      {/* Panel Kontrol */}
      {fetchingSiswa ? (
        <p className="text-center text-gray-500">Memuat data siswa...</p>
      ) : fetchError ? (
        <p className="text-center text-red-500">{fetchError}</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8 p-6 bg-white rounded-xl shadow-md">
          {/* Pilih Cabang */}
          <div>
            <label htmlFor="cabang-select" className="block text-lg font-medium text-gray-700 mb-2">
              Pilih Cabang
            </label>
            <select
              id="cabang-select"
              value={selectedCabangId}
              onChange={handleCabangChange}
              className={`w-full p-3 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-indigo-500 transition ${userRole === "Kepala Sekolah" || isGuruRole(userRole) ? "bg-gray-100 cursor-not-allowed" : ""}`}
              disabled={userRole === "Kepala Sekolah" || isGuruRole(userRole)}
            >
              <option value="">-- Pilih Cabang --</option>
              {cabangList.map(c => (
                <option key={c.id} value={c.id}>{c.nama}</option>
              ))}
            </select>
          </div>

          {/* Pilih Semester */}
          <div>
            <label htmlFor="semester-select" className="block text-lg font-medium text-gray-700 mb-2">
              Pilih Semester
            </label>
            <select
              id="semester-select"
              value={selectedSemesterId}
              onChange={(e) => setSelectedSemesterId(e.target.value)}
              className="w-full p-3 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-indigo-500 transition"
            >
              <option value="">-- Pilih Semester --</option>
              {semesterList.map(s => (
                <option key={s.id} value={s.id}>{s.namaPeriode} {s.isDefault ? "(Default)" : ""}</option>
              ))}
            </select>
          </div>

          {/* Filter Kelas */}
          <div>
            <label htmlFor="kelas-select" className="block text-lg font-medium text-gray-700 mb-2">
              Pilih Kelas
            </label>
            <select
              id="kelas-select"
              value={selectedKelas}
              onChange={handleKelasChange}
              disabled={!selectedCabangId || isKelasLocked}
              className={`w-full p-3 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-indigo-500 transition ${!selectedCabangId || isKelasLocked ? "bg-gray-100 cursor-not-allowed" : ""}`}
            >
              <option value="">{isGuruRole(userRole) ? "-- Pilih Kelas --" : "-- Semua Kelas --"}</option>
              {filteredKelasOptions.map(k => (
                <option key={k.id} value={k.namaKelas}>{k.namaKelas}</option>
              ))}
            </select>
          </div>

          {/* Pilih Siswa */}
          <div>
            <label htmlFor="siswa-select" className="block text-lg font-medium text-gray-700 mb-2">
              Pilih Siswa
            </label>
            <select
              id="siswa-select"
              value={selectedSiswaId || ''}
              onChange={handleSiswaChange}
              disabled={!filteredSiswa.length}
              className="w-full p-3 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-indigo-500 transition disabled:bg-gray-100"
            >
              <option value="" disabled>-- Pilih Siswa --</option>
              {filteredSiswa.map(siswa => (
                <option key={siswa.id} value={siswa.id}>{siswa.nama}</option>
              ))}
            </select>
          </div>
        </div>
      )}
      
      {/* Editor Catatan Guru */}
      {selectedSiswaId && (
        <div className="mb-8 p-6 bg-white rounded-xl shadow-md">
           <h2 className="text-2xl font-semibold mb-4 text-gray-700">Catatan Guru</h2>
           <textarea
             value={catatanGuru}
             onChange={(e) => setCatatanGuru(e.target.value)}
             rows={6}
             className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 transition"
             placeholder="Tuliskan catatan guru mengenai perkembangan siswa di sini..."
           />
           {/* Toggle tanda tangan */}
           <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-3">
             <span className="text-sm font-medium text-gray-700">Munculkan Tanda Tangan?</span>
             <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden w-fit">
               <button
                 type="button"
                 onClick={() => setTampilkanTandaTangan(true)}
                 className={`px-4 py-1.5 text-sm font-medium transition ${tampilkanTandaTangan ? 'bg-[#581c87] text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
               >
                 Ya
               </button>
               <button
                 type="button"
                 onClick={() => setTampilkanTandaTangan(false)}
                 className={`px-4 py-1.5 text-sm font-medium transition border-l border-gray-300 ${!tampilkanTandaTangan ? 'bg-[#581c87] text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
               >
                 Tidak
               </button>
             </div>
           </div>
        </div>
      )}

      {/* Tombol Aksi */}
      <div className="flex gap-4 mb-8">
        <button 
          onClick={handlePreview}
          disabled={!selectedSiswaId || !catatanGuru.trim()}
          className="flex-1 bg-indigo-600 text-white px-4 py-3 rounded-lg hover:bg-indigo-700 transition font-bold disabled:opacity-50"
        >
          Tampilkan Preview Rapor
        </button>
        <button 
          onClick={handlePrint}
          disabled={!showPreview || isPrinting}
          className="flex-1 bg-[#581c87] text-white px-4 py-3 rounded-lg hover:bg-[#45156b] transition flex items-center justify-center gap-2 font-bold disabled:opacity-50"
        >
          {isPrinting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Printer className="w-5 h-5" />}
          {isPrinting ? "Memproses PDF..." : "Cetak PDF"}
        </button>
      </div>

      {/* Preview Rapor */}
      {showPreview && selectedSiswa && (
        <div className="p-6 bg-white rounded-xl shadow-lg">
          <h2 className="text-3xl font-bold mb-6 text-center text-gray-800">Preview Rapor</h2>
          <div ref={componentRef} className="flex justify-center">
            <TemplateRapor 
              siswa={selectedSiswa} 
              catatanGuru={catatanGuru} 
              semesterId={selectedSemesterId}
              tampilkanTandaTangan={tampilkanTandaTangan}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default RaporPage;