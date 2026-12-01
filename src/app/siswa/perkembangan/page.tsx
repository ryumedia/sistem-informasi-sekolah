"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { auth, db } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { collection, query, where, getDocs, orderBy, documentId, limit } from "firebase/firestore";
import { MASTER_MAX } from "@/lib/firestoreQuery";
import { ArrowLeft, Loader2, BarChart, Info } from "lucide-react";

export default function SiswaPerkembanganPage() {
  const router = useRouter();

  /** Satu baris nilai perkembangan yang sudah digabung dengan data tahap. */
  interface BarisNilai {
    id: string;
    tahapId?: string;
    nilai: number;
    lingkup: string;
    deskripsi: string;
    keterangan: string[];
    /** Catatan guru dari field `catatan` di koleksi nilai_perkembangan (opsional). */
    catatan?: string;
    [key: string]: unknown;
  }

  const [userData, setUserData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  
  const [semesterList, setSemesterList] = useState<any[]>([]);
  const [selectedSemester, setSelectedSemester] = useState("");
  
  const [nilaiList, setNilaiList] = useState<BarisNilai[]>([]);
  const [kriteriaMap, setKriteriaMap] = useState<Record<number, string>>({});
  // Item yang keterangannya sedang ditampilkan di pop-up
  const [keteranganItem, setKeteranganItem] = useState<BarisNilai | null>(null);
  const [loadingData, setLoadingData] = useState(false);

  // 1. Auth & User Data
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        router.push("/login");
        return;
      }

      try {
        // Cek data siswa berdasarkan email login
        const qSiswa = query(collection(db, "siswa"), where("email", "==", currentUser.email));
        const snapshotSiswa = await getDocs(qSiswa);

        if (!snapshotSiswa.empty) {
          setUserData({ id: snapshotSiswa.docs[0].id, ...snapshotSiswa.docs[0].data() });
        } else {
          // Jika user login tapi bukan siswa (misal guru iseng buka link ini), kembalikan ke home
          router.push("/"); 
        }
      } catch (error) {
        console.error("Error fetching user:", error);
      } finally {
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, [router]);

  // 2. Fetch Master Data (Semester & Kriteria Nilai)
  useEffect(() => {
    const fetchMaster = async () => {
      try {
        // Fetch Semester
        const qSem = query(collection(db, "kpi_periode"), orderBy("createdAt", "desc"), limit(MASTER_MAX));
        const snapSem = await getDocs(qSem);
        const sems = snapSem.docs.map(d => ({ id: d.id, ...d.data() }));
        setSemesterList(sems);
        
        // Set Default Semester
        const defaultSem = sems.find((s: any) => s.isDefault);
        if (defaultSem) setSelectedSemester(defaultSem.id);
        else if (sems.length > 0) setSelectedSemester(sems[0].id);

        // Fetch Kriteria Nilai (Khusus kategori "Nilai Perkembangan")
        const qKat = query(collection(db, "kategori_penilaian"), where("nama", "==", "Nilai Perkembangan"));
        const snapKat = await getDocs(qKat);
        if (!snapKat.empty) {
          const katId = snapKat.docs[0].id;
          const qKrit = query(collection(db, "kriteria_nilai"), where("kategoriId", "==", katId));
          const snapKrit = await getDocs(qKrit);
          const map: Record<number, string> = {};
          snapKrit.forEach(d => {
            const data = d.data();
            map[data.nilai] = data.nama; // Contoh: 4 -> "BSB"
          });
          setKriteriaMap(map);
        }
      } catch (e) {
        console.error("Error fetching master data:", e);
      }
    };
    fetchMaster();
  }, []);

  // 3. Fetch Nilai Perkembangan Siswa
  useEffect(() => {
    if (!userData || !selectedSemester) return;

    const fetchNilai = async () => {
      setLoadingData(true);
      try {
        // Ambil nilai_perkembangan berdasarkan siswa dan semester
        const qNilai = query(
          collection(db, "nilai_perkembangan"), 
          where("siswaId", "==", userData.id),
          where("semesterId", "==", selectedSemester)
        );
        const snapNilai = await getDocs(qNilai);
        
        if (snapNilai.empty) {
          setNilaiList([]);
          setLoadingData(false);
          return;
        }

        // Kumpulkan tahapId untuk mengambil data Lingkup
        const tahapIds = new Set<string>();
        const rawNilai: any[] = [];
        
        snapNilai.forEach(doc => {
          const d = doc.data();
          if (d.tahapId) tahapIds.add(d.tahapId);
          rawNilai.push({ id: doc.id, ...d });
        });

        // Fetch Tahap Perkembangan (untuk mendapatkan nama Lingkup)
        const tahapMap = new Map<string, any>();
        if (tahapIds.size > 0) {
            const ids = Array.from(tahapIds);
            // Chunking jika ID lebih dari 10 (batasan query 'in' Firestore)
            for (let i = 0; i < ids.length; i += 10) {
                const chunk = ids.slice(i, i + 10);
                const qTahap = query(collection(db, "tahap_perkembangan"), where(documentId(), "in", chunk));
                const snapTahap = await getDocs(qTahap);
                snapTahap.forEach(doc => {
                    tahapMap.set(doc.id, doc.data());
                });
            }
        }

        // Gabungkan Data Nilai dengan Lingkup
        const merged: BarisNilai[] = rawNilai.map((item) => {
            const tahap = tahapMap.get(item.tahapId);
            return {
                ...item,
                lingkup: tahap ? tahap.lingkup : "Lainnya",
                deskripsi: item.namaTahap || tahap?.nama || "-",
                // Keterangan tambahan dari tahap_perkembangan (bisa kosong pada data lama)
                keterangan: Array.isArray(tahap?.keterangan) ? tahap.keterangan : [],
                // Catatan yang diisi guru di halaman guru/perkembangan/[siswaId]
                catatan: typeof item.catatan === "string" ? item.catatan : "",
            };
        });

        // Urutkan berdasarkan Lingkup, lalu Deskripsi
        merged.sort((a, b) => {
            if (a.lingkup < b.lingkup) return -1;
            if (a.lingkup > b.lingkup) return 1;
            return a.deskripsi.localeCompare(b.deskripsi);
        });

        setNilaiList(merged);
      } catch (e) {
        console.error("Error fetching nilai:", e);
      } finally {
        setLoadingData(false);
      }
    };

    fetchNilai();
  }, [userData, selectedSemester]);

  // Tutup pop-up keterangan dengan tombol Esc (pengganti ikon X)
  useEffect(() => {
    if (!keteranganItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setKeteranganItem(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keteranganItem]);

  if (loading) return <div className="min-h-screen flex items-center justify-center bg-gray-50"><Loader2 className="w-8 h-8 animate-spin text-[#581c87]" /></div>;

  return (
    <div className="min-h-screen bg-gray-50 flex justify-center">
      <div className="w-full max-w-lg bg-white min-h-screen shadow-xl flex flex-col">
        {/* Header */}
        <header className="bg-white p-4 shadow-sm sticky top-0 z-10 flex items-center gap-3">
          <button onClick={() => router.push("/?tab=akademik")} className="p-2 hover:bg-gray-100 rounded-full transition">
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <h1 className="text-lg font-bold text-gray-800">Nilai Perkembangan</h1>
        </header>

        <div className="p-4 space-y-4">
            {/* Semester Selector */}
            <div className="bg-purple-50 p-3 rounded-xl border border-purple-100">
                <label className="text-xs font-medium text-purple-800 mb-1 block">Pilih Semester</label>
                <select 
                    value={selectedSemester} 
                    onChange={(e) => setSelectedSemester(e.target.value)}
                    className="w-full bg-white border border-purple-200 text-gray-700 text-sm rounded-lg focus:ring-purple-500 focus:border-purple-500 block p-2.5 outline-none"
                >
                    {semesterList.map(s => (
                        <option key={s.id} value={s.id}>{s.namaPeriode}</option>
                    ))}
                </select>
            </div>

            {/* Content List */}
            {loadingData ? (
                <div className="flex flex-col items-center justify-center py-10 text-gray-400">
                    <Loader2 className="w-8 h-8 animate-spin mb-2" />
                    <p className="text-sm">Memuat data nilai...</p>
                </div>
            ) : nilaiList.length === 0 ? (
                <div className="text-center py-10 bg-gray-50 rounded-xl border border-dashed border-gray-200">
                    <BarChart className="w-10 h-10 text-gray-300 mx-auto mb-2" />
                    <p className="text-gray-500 text-sm">Belum ada data nilai untuk semester ini.</p>
                </div>
            ) : (
                <div className="space-y-4 pb-8">
                    {nilaiList.map((item, index) => {
                        // Tampilkan Header Lingkup jika berbeda dengan item sebelumnya
                        const showHeader = index === 0 || nilaiList[index - 1].lingkup !== item.lingkup;
                        const daftarKeterangan: string[] = Array.isArray(item.keterangan)
                            ? item.keterangan.filter((k: string) => (k || "").trim().length > 0)
                            : [];
                        const adaKeterangan = daftarKeterangan.length > 0;
                        return (
                            <div key={item.id}>
                                {showHeader && (
                                    <h3 className="font-bold text-[#581c87] text-sm uppercase tracking-wide mb-2 mt-5 px-1 border-b border-gray-100 pb-1">
                                        {item.lingkup}
                                    </h3>
                                )}
                                <div className="bg-white border border-gray-100 rounded-xl p-4 shadow-sm flex justify-between items-center gap-4 hover:shadow-md transition">
                                    {/* Klik deskripsi -> pop-up keterangan (bila ada) */}
                                    <button
                                        type="button"
                                        onClick={() => { if (adaKeterangan) setKeteranganItem(item); }}
                                        disabled={!adaKeterangan}
                                        title={adaKeterangan ? "Klik untuk melihat keterangan" : undefined}
                                        className="flex-1 text-left disabled:cursor-default"
                                    >
                                        {/* Ikon Info inline: menempel setelah kata terakhir deskripsi */}
                                        <span className="text-sm text-gray-700 font-medium leading-snug">
                                            {item.deskripsi}
                                            {adaKeterangan && (
                                                <Info
                                                    aria-label="Ada keterangan"
                                                    className="inline-block w-3.5 h-3.5 text-[#581c87] align-[-2px] ml-2"
                                                />
                                            )}
                                        </span>
                                    </button>
                                    <div className={`
                                        flex items-center justify-center w-10 h-10 rounded-full font-bold text-xs shrink-0 shadow-sm
                                        ${item.nilai >= 4 ? 'bg-green-100 text-green-700' : 
                                          item.nilai === 3 ? 'bg-blue-100 text-blue-700' : 
                                          item.nilai === 2 ? 'bg-yellow-100 text-yellow-700' : 
                                          'bg-red-100 text-red-700'}
                                    `}>
                                        {kriteriaMap[item.nilai] || item.nilai}
                                    </div>
                                </div>

                                {/* Catatan dari guru (field `catatan` di nilai_perkembangan) */}
                                {item.catatan && item.catatan.trim().length > 0 ? (
                                    <p className="mt-2 px-4 text-xs italic text-gray-400 leading-snug break-words">
                                        {item.catatan}
                                    </p>
                                ) : null}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
      </div>

      {/* Pop-up Keterangan Deskripsi */}
      {keteranganItem && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setKeteranganItem(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b bg-gray-50">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#581c87]">
                {keteranganItem.lingkup}
              </p>
              <h3 className="text-sm font-semibold text-gray-800 mt-0.5 leading-snug">
                {keteranganItem.deskripsi}
              </h3>
            </div>
            <div className="p-4 max-h-[60vh] overflow-y-auto">
              <p className="text-xs font-medium text-gray-500 mb-2">Keterangan</p>
              <ul className="space-y-2">
                {(keteranganItem.keterangan || [])
                  .filter((k: string) => (k || "").trim().length > 0)
                  .map((k: string, i: number) => (
                    <li key={i} className="flex gap-2 text-sm text-gray-700 leading-snug">
                      <span className="shrink-0 w-4 text-right text-gray-400 text-xs mt-0.5">{i + 1}.</span>
                      <span>{k}</span>
                    </li>
                  ))}
              </ul>
            </div>
            <div className="p-3 border-t bg-gray-50 flex justify-end">
              <button
                onClick={() => setKeteranganItem(null)}
                className="bg-[#581c87] text-white px-4 py-1.5 rounded-lg text-sm hover:bg-[#45156b] transition"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}