// src/app/guru/indikator/[siswaId]/page.tsx

"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { auth, db } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  query,
  where,
  getDocs,
  orderBy,
  addDoc,
  updateDoc,
  doc,
  getDoc,
  serverTimestamp,
  limit,
} from "firebase/firestore";
import { ArrowLeft, Loader2, Pencil, X, Info, MessageSquarePlus } from "lucide-react";
import { MASTER_MAX } from "@/lib/firestoreQuery";

interface SubIndikator {
  id: string;
  deskripsi: string;
  /** Kode sub indikator (field `kode` di koleksi sub_indikators). Sub indikator
   *  dengan kode sama ditampilkan dalam satu kelompok. */
  kode: string;
  groupName: string;
  groupId: string; // ID indikator_groups (untuk filter jenjang)
  periode?: string; // Semester tempat sub indikator berlaku
  /** Keterangan tambahan (array) dari halaman Admin > Indikator. */
  keterangan?: string[];
}

/** Entri nilai per sub indikator untuk semester terpilih. */
interface NilaiEntry {
  nilai: number;
  docId: string;
  /** Catatan guru untuk nilai ini (field `catatan` di koleksi nilai_indikator). */
  catatan?: string;
}

export default function DetailIndikatorSiswaPage() {
  const params = useParams();
  const router = useRouter();
  const siswaId = params.siswaId as string;

  const [loading, setLoading] = useState(true);
  const [guruData, setGuruData] = useState<any>(null);
  const [siswa, setSiswa] = useState<any>(null);
  const [semesterList, setSemesterList] = useState<any[]>([]);
  const [selectedSemester, setSelectedSemester] = useState<string>("");
  const [indikatorList, setIndikatorList] = useState<SubIndikator[]>([]);
  // Semua sub indikator (sebelum difilter jenjang + semester)
  const [allSubIndikators, setAllSubIndikators] = useState<SubIndikator[]>([]);
  // IDs indikator_groups yang cocok dengan jenjang kelas siswa
  const [matchedGroupIds, setMatchedGroupIds] = useState<string[]>([]);
  // Semua indikator_groups (dipakai untuk filter berdasarkan grup indikator)
  const [groupList, setGroupList] = useState<{ id: string; nama: string }[]>([]);
  // Filter indikator group ("" = semua grup)
  const [selectedGroupId, setSelectedGroupId] = useState<string>("");
  // Jenjang kelas siswa (nama) — dipakai untuk memastikan sub indikator hanya muncul jika jenjangnya cocok
  const [jenjangSiswa, setJenjangSiswa] = useState<string>("");
  // true setelah proses pencocokan jenjang selesai (agar tidak menampilkan semua sub indikator sementara)
  const [jenjangResolved, setJenjangResolved] = useState(false);
  // indikatorId -> { nilai, docId, catatan }
  const [nilaiMap, setNilaiMap] = useState<Record<string, NilaiEntry>>({});
  const [kriteriaMap, setKriteriaMap] = useState<Record<number, string>>({});
  // Referensi untuk melengkapi data yang dikirim ke firestore
  const [kelasRef, setKelasRef] = useState<{ id: string; namaKelas: string } | null>(null);
  const [cabangRef, setCabangRef] = useState<{ id: string; nama: string } | null>(null);
  // Nama semester default (untuk pencocokan toleran field periode sub indikator)
  const [defaultSemesterNama, setDefaultSemesterNama] = useState<string>("");
  const [loadingNilai, setLoadingNilai] = useState(false);
  const [editingIndikatorId, setEditingIndikatorId] = useState<string | null>(null);
  const [savingIndikatorId, setSavingIndikatorId] = useState<string | null>(null);
  // Indikator yang keterangannya sedang ditampilkan di pop-up
  const [keteranganIndikator, setKeteranganIndikator] = useState<SubIndikator | null>(null);
  // Sub indikator yang catatannya sedang diisi/diedit di pop-up
  const [catatanItem, setCatatanItem] = useState<SubIndikator | null>(null);
  const [catatanDraft, setCatatanDraft] = useState<string>("");
  const [savingCatatan, setSavingCatatan] = useState(false);

  // 1. Auth & Guru Data
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        router.push("/login");
        return;
      }
      try {
        const qGuru = query(collection(db, "guru"), where("email", "==", currentUser.email));
        const snapshotGuru = await getDocs(qGuru);
        if (!snapshotGuru.empty) {
          setGuruData({ id: snapshotGuru.docs[0].id, ...snapshotGuru.docs[0].data() });
        } else {
          router.push("/");
        }
      } catch (error) {
        console.error("Error fetching guru:", error);
        router.push("/");
      }
    });
    return () => unsubscribe();
  }, [router]);

  // 2. Fetch Siswa + Master Data
  useEffect(() => {
    if (!guruData) return;
    const fetchData = async () => {
      try {
        // Data siswa
        const siswaSnap = await getDoc(doc(db, "siswa", siswaId));
        if (!siswaSnap.exists()) {
          alert("Data siswa tidak ditemukan.");
          router.push("/guru/indikator");
          return;
        }
        const siswaData: any = { id: siswaSnap.id, ...(siswaSnap.data() as Record<string, any>) };
        setSiswa(siswaData);

        // Cari dokumen kelas siswa (untuk kelasId & namaKelas)
        const qKelas = query(
          collection(db, "kelas"),
          where("cabang", "==", siswaData.cabang || ""),
          where("namaKelas", "==", siswaData.kelas || "")
        );
        const snapKelas = await getDocs(qKelas);
        let kelasInfo: { id: string; namaKelas: string } | null = null;
        let jenjangKelas: string = "";
        let cabangInfo: { id: string; nama: string } | null = null;
        if (!snapKelas.empty) {
          const kelasDoc = snapKelas.docs[0];
          kelasInfo = { id: kelasDoc.id, namaKelas: kelasDoc.data().namaKelas || siswaData.kelas || "" };
          jenjangKelas = kelasDoc.data().jenjangKelas || "";
        }
        setKelasRef(kelasInfo);
        setJenjangSiswa(jenjangKelas);

        // Cari ID jenjang kelas di koleksi 'jenjang_kelas' berdasarkan nama (atau ID sebagai fallback)
        let matchedJenjangId: string = "";
        let matchedJenjangNama: string = "";
        if (jenjangKelas) {
          const qJenjang = query(collection(db, "jenjang_kelas"), where("nama", "==", jenjangKelas));
          const snapJenjang = await getDocs(qJenjang);
          if (!snapJenjang.empty) {
            matchedJenjangId = snapJenjang.docs[0].id;
            matchedJenjangNama = snapJenjang.docs[0].data().nama || "";
          } else {
            // Mungkin jenjangKelas sudah berupa ID dokumen
            const jenjangDoc = await getDoc(doc(db, "jenjang_kelas", jenjangKelas));
            if (jenjangDoc.exists()) {
              matchedJenjangId = jenjangDoc.id;
              matchedJenjangNama = jenjangDoc.data().nama || "";
            }
          }
        }
        if (!matchedJenjangId && !matchedJenjangNama) {
          console.warn("[Indikator] jenjangKelas tidak ditemukan di koleksi jenjang_kelas:", jenjangKelas);
        }

        // Cari dokumen cabang siswa (untuk cabangId & namaCabang)
        if (siswaData.cabang) {
          const qCabang = query(collection(db, "cabang"), where("nama", "==", siswaData.cabang));
          const snapCabang = await getDocs(qCabang);
          if (!snapCabang.empty) {
            cabangInfo = { id: snapCabang.docs[0].id, nama: snapCabang.docs[0].data().nama || siswaData.cabang };
          }
        }
        setCabangRef(cabangInfo);

        // Semester (simpan juga nama untuk pencocokan toleran)
        const snapSem = await getDocs(query(collection(db, "kpi_periode"), orderBy("createdAt", "desc"), limit(MASTER_MAX)));
        const sems = snapSem.docs.map(d => ({ id: d.id, ...(d.data() as Record<string, any>) }));
        setSemesterList(sems);
        const defSem = sems.find((s: any) => s.isDefault);
        if (defSem) setSelectedSemester(defSem.id);
        else if (sems.length > 0) setSelectedSemester(sems[0].id);
        const defaultSemNama = ((defSem || sems[0]) as any)?.namaPeriode || "";
        setDefaultSemesterNama(defaultSemNama);

        // Indikator Groups untuk mapping nama grup
        const snapGroups = await getDocs(query(collection(db, "indikator_groups"), limit(MASTER_MAX)));
        const groupMap = new Map<string, string>();
        const groupIdsForJenjang: string[] = [];
        const groupsForFilter: { id: string; nama: string }[] = [];
        snapGroups.forEach(d => {
          const data = d.data();
          groupMap.set(d.id, data.nama);
          groupsForFilter.push({ id: d.id, nama: data.nama || "Tanpa Nama" });
          // Pencocokan toleran: field jenjang di indikator_groups bisa berupa ID
          // dokumen jenjang_kelas ATAU namanya langsung.
          const jenjangRefs = [matchedJenjangId, matchedJenjangNama, jenjangKelas].filter(Boolean);
          if (jenjangRefs.includes(data.jenjang) || jenjangRefs.includes(data.jenjangId)) {
            groupIdsForJenjang.push(d.id);
          }
        });
        setMatchedGroupIds(groupIdsForJenjang);
        // Daftar grup untuk dropdown filter (hanya grup yang sesuai jenjang siswa)
        setGroupList(
          groupIdsForJenjang
            .map(id => groupsForFilter.find(g => g.id === id))
            .filter((g): g is { id: string; nama: string } => Boolean(g))
            .sort((a, b) => a.nama.localeCompare(b.nama))
        );
        setJenjangResolved(true);
        console.log("[Indikator] jenjangKelas:", jenjangKelas, "| matchedJenjangId:", matchedJenjangId, "| groups cocok:", groupIdsForJenjang.length, "dari", snapGroups.size);

        // Sub Indikators (semua diambil, difilter jenjang + semester di useEffect terpisah)
        const snapSubIndikator = await getDocs(query(collection(db, "sub_indikators"), limit(MASTER_MAX)));
        const subIndikators = snapSubIndikator.docs.map(d => {
          const data = d.data();
          // Fallback berbagai kemungkinan nama field ID group
          const groupId = data.grupId || data.groupID || data.groupId || data.indikatorGroupId;
          return {
            id: d.id,
            deskripsi: data.deskripsi || "",
            kode: data.kode || "",
            groupName: groupMap.get(groupId) || "Lainnya",
            groupId: groupId || "",
            periode: data.periode || "",
            // Keterangan tambahan dari Admin > Indikator (array string).
            // Tanpa baris ini, `keterangan` selalu undefined sehingga card
            // tidak bisa diklik dan pop-up tidak pernah terbuka.
            keterangan: Array.isArray(data.keterangan) ? data.keterangan : [],
          } as SubIndikator;
        });

        subIndikators.sort((a, b) => {
          if (a.groupName < b.groupName) return -1;
          if (a.groupName > b.groupName) return 1;
          // Urutkan per kode (numeric agar "2" tetap setelah "1")
          const kodeCompare = (a.kode || "").localeCompare(b.kode || "", undefined, { numeric: true });
          if (kodeCompare !== 0) return kodeCompare;
          return (a.deskripsi || "").localeCompare(b.deskripsi || "");
        });
        setAllSubIndikators(subIndikators);
        // Jangan tampilkan semua sub indikator dulu; tunggu filter jenjang + semester (useEffect 2b)
        setIndikatorList([]);

        // Kriteria Nilai
        const qKat = query(collection(db, "kategori_penilaian"), where("nama", "==", "Nilai Indikator"));
        const snapKat = await getDocs(qKat);
        if (!snapKat.empty) {
          const qKrit = query(collection(db, "kriteria_nilai"), where("kategoriId", "==", snapKat.docs[0].id));
          const snapKrit = await getDocs(qKrit);
          const map: Record<number, string> = {};
          snapKrit.forEach(d => {
            const data = d.data();
            map[data.nilai] = data.nama;
          });
          setKriteriaMap(map);
        }
      } catch (error) {
        console.error("Error fetching data:", error);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [guruData, siswaId, router]);

  // 2b. Filter sub indikator sesuai jenjang kelas siswa + semester terpilih
  useEffect(() => {
    // Tunggu sampai data jenjang kelas siswa selesai dicocokkan
    if (!jenjangResolved) return;
    if (!selectedSemester || allSubIndikators.length === 0) {
      setIndikatorList([]);
      return;
    }
    // Cari nama semester terpilih untuk pencocokan toleran
    const semObj = semesterList.find(s => s.id === selectedSemester);
    const semNama = semObj?.namaPeriode || defaultSemesterNama;

    // Wajib cocok jenjang: jika jenjang kelas siswa tidak diketahui atau tidak ada
    // grup indikator yang jenjangnya sama, jangan tampilkan sub indikator apa pun.
    if (!jenjangSiswa || matchedGroupIds.length === 0) {
      console.warn("[Indikator] Jenjang kelas siswa tidak cocok dengan jenjang indikator mana pun. jenjangSiswa:", jenjangSiswa);
      setIndikatorList([]);
      return;
    }

    // Filter berdasarkan grup indikator yang sesuai jenjang kelas siswa
    let filtered = allSubIndikators.filter(s => matchedGroupIds.includes(s.groupId));
    const sebelumSemester = filtered.length;
    // Filter berdasarkan periode (semester) — toleran terhadap ID atau nama periode
    filtered = filtered.filter(s => s.periode === selectedSemester || (semNama && s.periode === semNama));
    if (filtered.length === 0 && sebelumSemester > 0) {
      console.warn("[Indikator] Semua sub indikator terbuang saat filter periode. Contoh periode di data:",
        allSubIndikators.slice(0, 5).map(s => s.periode),
        "| selectedSemester:", selectedSemester, "| semNama:", semNama);
    }
    // Filter berdasarkan indikator group yang dipilih (opsional)
    if (selectedGroupId) {
      filtered = filtered.filter(s => s.groupId === selectedGroupId);
    }
    setIndikatorList(filtered);
  }, [allSubIndikators, matchedGroupIds, jenjangSiswa, jenjangResolved, selectedSemester, semesterList, defaultSemesterNama, selectedGroupId]);

  // 3. Fetch Nilai saat semester berubah
  useEffect(() => {
    if (!selectedSemester || !siswaId) return;

    const fetchNilai = async () => {
      setLoadingNilai(true);
      try {
        const snapNilai = await getDocs(query(
          collection(db, "nilai_indikator"),
          where("siswaId", "==", siswaId),
          where("semesterId", "==", selectedSemester)
        ));

        const map: Record<string, NilaiEntry> = {};
        snapNilai.forEach(docN => {
          const d = docN.data();
          // Fallback berbagai kemungkinan nama field (konsisten dengan halaman daftar)
          const idRef = d.subIndikatorId || d.indikatorId || d.sub_indikator_id;
          if (idRef) {
            // Simpan nilai terbesar per indikator (konsisten dengan logic sebelumnya)
            if (!map[idRef] || d.nilai > map[idRef].nilai) {
              map[idRef] = {
                nilai: d.nilai,
                docId: docN.id,
                catatan: typeof d.catatan === "string" ? d.catatan : "",
              };
            }
          }
        });
        setNilaiMap(map);
      } catch (e) {
        console.error("Error fetching nilai:", e);
      } finally {
        setLoadingNilai(false);
      }
    };
    fetchNilai();
  }, [selectedSemester, siswaId]);

  const handleSaveNilai = async (indikatorId: string, nilai: number) => {
    if (!guruData) return;
    setSavingIndikatorId(indikatorId);
    try {
      const existing = nilaiMap[indikatorId];
      const subIndikator = indikatorList.find(i => i.id === indikatorId);
      const semester = semesterList.find(s => s.id === selectedSemester);
      if (existing && existing.docId !== "new") {
        // Update dokumen yang sudah ada.
        // `catatan` sengaja TIDAK ditulis di sini agar catatan yang sudah
        // diisi guru tidak terhapus saat nilai diubah.
        await updateDoc(doc(db, "nilai_indikator", existing.docId), {
          nilai,
          updatedAt: serverTimestamp(),
        });
      } else {
        const newRef = await addDoc(collection(db, "nilai_indikator"), {
          cabangId: cabangRef?.id || "",
          namaCabang: siswa?.cabang || cabangRef?.nama || "",
          kelasId: kelasRef?.id || "",
          namaKelas: siswa?.kelas || kelasRef?.namaKelas || "",
          siswaId,
          namaSiswa: siswa?.nama || "",
          semesterId: selectedSemester,
          namaSemester: semester?.namaPeriode || "",
          indikatorId,
          namaIndikator: subIndikator?.groupName || "",
          subIndikatorId: indikatorId,
          namaSubIndikator: subIndikator?.deskripsi || "",
          nilai,
          guruId: guruData.id,
          guruNama: guruData.nama,
          tanggal: new Date().toISOString().split("T")[0],
          createdAt: serverTimestamp(),
        });

        // PENTING: simpan docId asli hasil addDoc (bukan "new") agar perubahan
        // nilai berikutnya tidak membuat dokumen duplikat dan catatan tidak
        // tersimpan ke dokumen yang salah.
        setNilaiMap(prev => ({
          ...prev,
          [indikatorId]: { nilai, docId: newRef.id, catatan: existing?.catatan || "" },
        }));
        setEditingIndikatorId(null);
        return;
      }
      setNilaiMap(prev => ({
        ...prev,
        [indikatorId]: { nilai, docId: existing?.docId || "new", catatan: existing?.catatan || "" },
      }));
      setEditingIndikatorId(null);
    } catch (e) {
      console.error("Error saving nilai:", e);
      alert("Gagal menyimpan nilai.");
    } finally {
      setSavingIndikatorId(null);
    }
  };

  // Tutup pop-up keterangan dengan tombol Esc
  useEffect(() => {
    if (!keteranganIndikator) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setKeteranganIndikator(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keteranganIndikator]);

  // --- Catatan per nilai ---
  /** Tombol "+ Catatan" hanya muncul bila guru sudah memberi nilai di semester ini. */
  const openCatatanModal = (item: SubIndikator) => {
    setCatatanItem(item);
    setCatatanDraft(nilaiMap[item.id]?.catatan || "");
  };

  /**
   * Simpan catatan dengan cara MENGUBAH dokumen nilai yang sudah ada
   * (bukan membuat dokumen baru). Catatan boleh dikosongkan lalu disimpan.
   */
  const handleSaveCatatan = async () => {
    if (!catatanItem) return;
    const entry = nilaiMap[catatanItem.id];
    if (!entry || !entry.docId || entry.docId === "new") {
      alert("Simpan nilai terlebih dahulu sebelum menambahkan catatan.");
      return;
    }
    setSavingCatatan(true);
    try {
      const catatan = catatanDraft.trim();
      // String kosong disimpan sebagai "" agar catatan bisa dikosongkan.
      await updateDoc(doc(db, "nilai_indikator", entry.docId), {
        catatan,
        updatedAt: serverTimestamp(),
      });
      setNilaiMap(prev => ({
        ...prev,
        [catatanItem.id]: { ...prev[catatanItem.id], catatan },
      }));
      setCatatanItem(null);
      setCatatanDraft("");
    } catch (e) {
      console.error("Error saving catatan:", e);
      alert("Gagal menyimpan catatan.");
    } finally {
      setSavingCatatan(false);
    }
  };

  // Tutup pop-up catatan dengan tombol Esc
  useEffect(() => {
    if (!catatanItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCatatanItem(null);
        setCatatanDraft("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [catatanItem]);

  // Susun indikatorList menjadi: Indikator Group -> Kode -> daftar sub indikator.
  // Sub indikator dengan kode yang sama dikelompokkan di bawah satu judul kode.
  const groupedIndikators: {
    groupId: string;
    groupName: string;
    kodes: { kode: string; items: SubIndikator[] }[];
  }[] = [];
  indikatorList.forEach(item => {
    let group = groupedIndikators.find(g => g.groupId === item.groupId);
    if (!group) {
      group = { groupId: item.groupId, groupName: item.groupName, kodes: [] };
      groupedIndikators.push(group);
    }
    const kode = (item.kode || "").trim();
    let kodeGroup = group.kodes.find(k => k.kode === kode);
    if (!kodeGroup) {
      kodeGroup = { kode, items: [] };
      group.kodes.push(kodeGroup);
    }
    kodeGroup.items.push(item);
  });
  groupedIndikators.forEach(g => {
    g.kodes.sort((a, b) => (a.kode || "").localeCompare(b.kode || "", undefined, { numeric: true }));
  });

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <Loader2 className="w-8 h-8 animate-spin text-[#581c87]" />
    </div>
  );

  return (
    <div className="min-h-screen bg-gray-50 flex justify-center">
      <div className="w-full max-w-lg bg-white min-h-screen shadow-xl flex flex-col">
        {/* Header */}
        <header className="bg-white p-4 shadow-sm sticky top-0 z-10 flex items-center gap-3">
          <button onClick={() => router.push("/guru/indikator")} className="p-2 hover:bg-gray-100 rounded-full transition">
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <div>
            <h1 className="text-lg font-bold text-gray-800">{siswa?.nama}</h1>
            <p className="text-xs text-gray-500">Nilai Indikator</p>
          </div>
        </header>

        <div className="p-4">
          {/* Pilih Semester */}
          <div className="mb-4 bg-purple-50 p-3 rounded-lg border border-purple-100">
            <label className="block text-xs font-medium text-purple-800 mb-1">Pilih Semester</label>
            <select
              value={selectedSemester}
              onChange={(e) => setSelectedSemester(e.target.value)}
              className="w-full border border-purple-200 rounded-lg p-2 text-sm bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-700"
            >
              {semesterList.map(s => (
                <option key={s.id} value={s.id}>
                  {s.namaPeriode} {s.isDefault ? "(Default)" : ""}
                </option>
              ))}
            </select>
          </div>

          {/* Pilih Indikator Group */}
          <div className="mb-4 bg-purple-50 p-3 rounded-lg border border-purple-100">
            <label className="block text-xs font-medium text-purple-800 mb-1">Pilih Indikator</label>
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              className="w-full border border-purple-200 rounded-lg p-2 text-sm bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-700"
            >
              <option value="">Semua Indikator</option>
              {groupList.map(g => (
                <option key={g.id} value={g.id}>
                  {g.nama}
                </option>
              ))}
            </select>
          </div>

          {loadingNilai ? (
            <div className="flex flex-col items-center justify-center py-10 text-gray-400">
              <Loader2 className="w-8 h-8 animate-spin mb-2" />
              <p className="text-xs">Memuat nilai...</p>
            </div>
          ) : (
            <div className="space-y-1 pb-20">
              {groupedIndikators.map(group => (
                <div key={group.groupId || group.groupName}>
                  {/* Judul Indikator Group */}
                  <h4 className="font-bold text-[#581c87] text-xs uppercase tracking-wide mt-5 mb-2 border-b border-gray-100 pb-1">
                    {group.groupName}
                  </h4>
                  {group.kodes.map(kodeGroup => (
                    <div key={`${group.groupId}-${kodeGroup.kode}`}>
                      {/* Judul Kode (hanya jika kode terisi) */}
                      {kodeGroup.kode && (
                        <p className="text-xs font-semibold text-gray-700 mt-3 mb-1">
                          {kodeGroup.kode}
                        </p>
                      )}
                      {kodeGroup.items.map((indikator) => {
                        const entry = nilaiMap[indikator.id];
                        const nilai = entry?.nilai;
                        const isEditing = editingIndikatorId === indikator.id;
                        const isSaving = savingIndikatorId === indikator.id;

                        return (
                          <div key={indikator.id} className={kodeGroup.kode ? "pl-4" : undefined}>
                            <div className="flex justify-between items-start gap-4 py-2 border-b border-gray-50 hover:bg-gray-50 transition px-1 rounded">
                      {/* Klik kartu deskripsi -> pop-up keterangan (bila ada) */}
                      <button
                        type="button"
                        onClick={() => {
                          const daftar = Array.isArray(indikator.keterangan)
                            ? indikator.keterangan.filter(k => (k || "").trim().length > 0)
                            : [];
                          if (daftar.length === 0) return; // tanpa keterangan: tetap seperti biasa
                          setKeteranganIndikator(indikator);
                        }}
                        disabled={!Array.isArray(indikator.keterangan) || indikator.keterangan.every(k => (k || "").trim().length === 0)}
                        title={
                          Array.isArray(indikator.keterangan) && indikator.keterangan.some(k => (k || "").trim().length > 0)
                            ? "Klik untuk melihat keterangan"
                            : undefined
                        }
                        className="flex-1 text-left disabled:cursor-default"
                      >
                        {/* Ikon Info dibuat inline di dalam teks agar menempel tepat
                            setelah kata terakhir, bukan terdorong ke ujung baris. */}
                        <span className="text-sm text-gray-700 leading-snug">
                          {indikator.deskripsi}
                          {Array.isArray(indikator.keterangan) && indikator.keterangan.some(k => (k || "").trim().length > 0) && (
                            <Info
                              aria-label="Ada keterangan"
                              className="inline-block w-3.5 h-3.5 text-[#581c87] align-[-2px] ml-2"
                            />
                          )}
                        </span>
                      </button>
                      <div className="shrink-0">
                        {isEditing ? (
                          /* Mode Edit: pilihan nilai inline */
                          <div className="flex items-center gap-1">
                            {[3, 2, 1].map(opt => (
                              <button
                                key={opt}
                                disabled={isSaving}
                                onClick={() => handleSaveNilai(indikator.id, opt)}
                                title={kriteriaMap[opt] || String(opt)}
                                className={`w-7 h-7 rounded-full text-[10px] font-bold transition ${
                                  opt === 3 ? 'bg-blue-100 text-blue-700 hover:bg-blue-200' :
                                  opt === 2 ? 'bg-yellow-100 text-yellow-700 hover:bg-yellow-200' :
                                  'bg-red-100 text-red-700 hover:bg-red-200'
                                } disabled:opacity-50`}
                              >
                                {kriteriaMap[opt] || opt}
                              </button>
                            ))}
                            <button
                              onClick={() => setEditingIndikatorId(null)}
                              className="p-1 text-gray-400 hover:text-gray-600"
                              title="Batal"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setEditingIndikatorId(indikator.id)}
                            className="group flex items-center gap-1"
                            title="Klik untuk menambah / mengubah nilai"
                          >
                            {nilai ? (
                              <>
                                <span className={`
                                  inline-flex items-center justify-center w-8 h-8 rounded-full text-xs font-bold shadow-sm
                                  ${nilai === 3 ? 'bg-blue-100 text-blue-700' :
                                    nilai === 2 ? 'bg-yellow-100 text-yellow-700' :
                                    'bg-red-100 text-red-700'}
                                `}>
                                  {kriteriaMap[nilai] || nilai}
                                </span>
                                <Pencil className="w-3 h-3 text-gray-300 group-hover:text-[#581c87] transition" />
                              </>
                            ) : (
                              <span className="inline-flex items-center justify-center w-8 h-8 rounded-full text-xs text-gray-400 bg-gray-100 border border-dashed border-gray-300 group-hover:border-[#581c87] group-hover:text-[#581c87] transition">
                                +
                              </span>
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Catatan di bawah card: tombol + redaksi catatan */}
                    {nilai ? (
                      <div className="pb-2 pt-0.5 px-1">
                        <button
                          type="button"
                          onClick={() => openCatatanModal(indikator)}
                          title={entry?.catatan ? "Edit catatan" : "Tambah catatan"}
                          // ===== UKURAN TOMBOL CATATAN (ubah di sini) =====
                          className={`inline-flex items-center gap-0.5 text-xs leading-none font-medium px-1 py-0.5 rounded border transition ${
                            entry?.catatan
                              ? 'text-[#581c87] border-[#581c87]/40 bg-[#581c87]/5 hover:bg-[#581c87]/10'
                              : 'text-gray-500 border-gray-200 hover:text-[#581c87] hover:border-[#581c87]/40'
                          }`}
                        >
                          <MessageSquarePlus className="w-2.5 h-2.5" />
                          {entry?.catatan ? "Edit Catatan" : "+ Catatan"}
                        </button>
                        {entry?.catatan ? (
                          <p className="mt-1 text-xs italic text-blue-800 leading-snug break-words">
                            {entry.catatan}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ))}
              {indikatorList.length === 0 && (
                <p className="text-center text-gray-500 text-sm py-4">
                  {!jenjangSiswa
                    ? "Jenjang kelas siswa belum diketahui, sehingga indikator tidak dapat ditampilkan."
                    : matchedGroupIds.length === 0
                      ? `Belum ada indikator untuk jenjang ${jenjangSiswa}.`
                      : "Belum ada data indikator belajar."}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Pop-up Keterangan Deskripsi Indikator */}
      {keteranganIndikator && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setKeteranganIndikator(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b bg-gray-50">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#581c87]">
                {keteranganIndikator.groupName}
              </p>
              <h3 className="text-sm font-semibold text-gray-800 mt-0.5 leading-snug">
                {keteranganIndikator.deskripsi}
              </h3>
            </div>
            <div className="p-4 max-h-[60vh] overflow-y-auto">
              <p className="text-xs font-medium text-gray-500 mb-2">Keterangan</p>
              <ul className="space-y-2">
                {(keteranganIndikator.keterangan || [])
                  .filter((k) => (k || "").trim().length > 0)
                  .map((k, i) => (
                    <li key={i} className="flex gap-2 text-sm text-gray-700 leading-snug">
                      <span className="shrink-0 w-4 text-right text-gray-400 text-xs mt-0.5">{i + 1}.</span>
                      <span>{k}</span>
                    </li>
                  ))}
              </ul>
            </div>
            <div className="p-3 border-t bg-gray-50 flex justify-end">
              <button
                onClick={() => setKeteranganIndikator(null)}
                className="bg-[#581c87] text-white px-4 py-1.5 rounded-lg text-sm hover:bg-[#45156b] transition"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Catatan Nilai */}
      {catatanItem && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => { setCatatanItem(null); setCatatanDraft(""); }}
        >
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b bg-gray-50">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#581c87]">
                {catatanItem.groupName}
              </p>
              <h3 className="text-sm font-semibold text-gray-800 mt-0.5 leading-snug">
                {catatanItem.deskripsi}
              </h3>
            </div>
            <div className="p-4">
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Catatan untuk nilai ini (opsional)
              </label>
              <textarea
                rows={4}
                autoFocus
                className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900 resize-y min-h-[100px]"
                placeholder="Tulis catatan perkembangan anak..."
                value={catatanDraft}
                onChange={(e) => setCatatanDraft(e.target.value)}
              />
              <p className="text-xs text-gray-400 mt-1">
                Kosongkan kotak lalu simpan untuk menghapus catatan.
              </p>
            </div>
            <div className="p-3 border-t bg-gray-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setCatatanItem(null); setCatatanDraft(""); }}
                className="text-sm text-gray-500 hover:text-gray-700 px-3 py-2"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveCatatan}
                disabled={savingCatatan}
                className="bg-[#581c87] text-white px-4 py-1.5 rounded-lg text-sm hover:bg-[#45156b] transition disabled:opacity-50"
              >
                {savingCatatan ? "Menyimpan..." : "Simpan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
