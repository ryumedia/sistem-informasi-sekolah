"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useParams, useRouter } from "next/navigation";
import { auth, db } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  query,
  orderBy,
  getDocs,
  doc,
  getDoc,
  setDoc,
  where,
  serverTimestamp,
  limit,
} from "firebase/firestore";
import {
  Pendataan,
  PendataanPertanyaan,
  PendataanJawaban,
  PendataanJawabanMap,
  UserPendataanInfo,
  cocokTargetPendataan,
  isPendataanBisaDiisi,
  getPendataanStatusLabel,
  getStatusBadgeClass,
  tsToDate,
  kelompokkanPertanyaanPerBagian,
  isJawabanTerisi,
  normalisasiTipeJawaban,
} from "@/lib/pendataan";
import { ArrowLeft, Loader2, Send, Save, ShieldAlert, Check } from "lucide-react";
import { format } from "date-fns";
import { id as localeId } from "date-fns/locale";

export default function PendataanIsiPage() {
  const params = useParams();
  const router = useRouter();
  const pendataanId = params.id as string;

  const [authResolved, setAuthResolved] = useState(false);
  const [userData, setUserData] = useState<UserPendataanInfo | null>(null);
  const [pendataan, setPendataan] = useState<Pendataan | null>(null);
  const [pertanyaanList, setPertanyaanList] = useState<PendataanPertanyaan[]>([]);
  const [jawaban, setJawaban] = useState<PendataanJawabanMap>({});
  const [existingAnswer, setExistingAnswer] = useState<PendataanJawaban | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  // 1. Identitas user
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (!u) {
        router.push("/login");
        return;
      }
      try {
        let found: UserPendataanInfo | null = null;
        for (const col of ["guru", "siswa", "caregivers"]) {
          const q = query(collection(db, col), where("email", "==", u.email));
          const snap = await getDocs(q);
          if (!snap.empty) {
            const d = snap.docs[0];
            found = { ...(d.data() as UserPendataanInfo), id: d.id };
            break;
          }
        }
        setUserData(found);
      } catch (e) {
        console.error("Gagal membaca data user:", e);
      } finally {
        setAuthResolved(true);
      }
    });
    return () => unsub();
  }, [router]);

  // 2. Muat pendataan + pertanyaan + jawaban sendiri
  const fetchData = useCallback(async () => {
    if (!authResolved) return;
    if (!userData) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg("");
    try {
      const sDoc = await getDoc(doc(db, "pendataan", pendataanId));
      if (!sDoc.exists()) {
        setErrorMsg("Pendataan tidak ditemukan.");
        setLoading(false);
        return;
      }
      const s = { id: sDoc.id, ...sDoc.data() } as Pendataan;
      setPendataan(s);

      if (!cocokTargetPendataan(s, userData)) {
        setErrorMsg("Anda tidak termasuk target responden pendataan ini.");
        setLoading(false);
        return;
      }

      const pq = query(
        collection(db, `pendataan/${pendataanId}/pertanyaan`),
        orderBy("urutan", "asc"),
        limit(500)
      );
      const pSnap = await getDocs(pq);
      setPertanyaanList(
        pSnap.docs.map((d) => {
          const data = d.data() as PendataanPertanyaan;
          return { ...data, id: d.id, tipeJawaban: normalisasiTipeJawaban(data.tipeJawaban) };
        })
      );

      // Jawaban sendiri (id = userId)
      if (userData.id) {
        const jDoc = await getDoc(doc(db, `pendataan/${pendataanId}/jawaban`, userData.id));
        if (jDoc.exists()) {
          const j = { id: jDoc.id, ...jDoc.data() } as PendataanJawaban;
          setExistingAnswer(j);
          setJawaban(j.jawaban || {});
        }
      }
    } catch (error) {
      console.error("Error fetching pendataan:", error);
      setErrorMsg("Gagal memuat pendataan.");
    } finally {
      setLoading(false);
    }
  }, [authResolved, userData, pendataanId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const bisaDiisi = pendataan ? isPendataanBisaDiisi(pendataan) : false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendataan || !userData?.id) return;
    if (!bisaDiisi) return alert("Pendataan sudah tidak dalam periode aktif.");

    // Validasi semua pertanyaan terjawab
    for (const p of pertanyaanList) {
      if (!isJawabanTerisi(p, jawaban[p.id])) {
        return alert(`Pertanyaan "${p.pertanyaan}" belum dijawab.`);
      }
    }

    setIsSubmitting(true);
    try {
      await setDoc(doc(db, `pendataan/${pendataanId}/jawaban`, userData.id), {
        userId: userData.id,
        nama: userData.nama || "",
        role: userData.role || "",
        cabang: userData.cabang || "",
        kelas: userData.kelas || "",
        // Pendataan selalu mencatat nama responden
        anonim: false,
        jawaban,
        submittedAt: existingAnswer ? existingAnswer.submittedAt || serverTimestamp() : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      alert("Jawaban pendataan berhasil disimpan.");
      router.push("/pendataan");
    } catch (error) {
      console.error("Error submitting pendataan:", error);
      alert("Gagal menyimpan jawaban pendataan.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const jawabanCount = useMemo(
    () => pertanyaanList.filter((p) => isJawabanTerisi(p, jawaban[p.id])).length,
    [pertanyaanList, jawaban]
  );

  // Pertanyaan dikelompokkan per bagian
  const grupBagian = useMemo(
    () => kelompokkanPertanyaanPerBagian(pertanyaanList, pendataan?.bagian || []),
    [pertanyaanList, pendataan?.bagian]
  );

  if (!authResolved || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="w-8 h-8 animate-spin text-[#581c87]" />
      </div>
    );
  }

  if (errorMsg || !pendataan) {
    return (
      <div className="min-h-screen bg-gray-50 flex justify-center items-center p-4">
        <div className="bg-white p-8 rounded-xl shadow-lg text-center max-w-sm">
          <ShieldAlert className="w-14 h-14 text-amber-500 mx-auto mb-3" />
          <h2 className="text-lg font-bold text-gray-800 mb-2">Tidak Dapat Mengakses</h2>
          <p className="text-gray-600 mb-6 text-sm">{errorMsg || "Pendataan tidak ditemukan."}</p>
          <button
            onClick={() => router.push("/pendataan")}
            className="bg-[#581c87] text-white px-6 py-2 rounded-lg hover:bg-[#45156b] transition"
          >
            Kembali ke Daftar Pendataan
          </button>
        </div>
      </div>
    );
  }

  const status = getPendataanStatusLabel(pendataan);
  const mulai = tsToDate(pendataan.tanggalMulai);
  const selesai = tsToDate(pendataan.tanggalSelesai);
  const readOnly = !bisaDiisi;
  const sudahDijawab = !!existingAnswer;

  return (
    <div className="min-h-screen bg-gray-50 flex justify-center">
      <div className="w-full max-w-2xl bg-white min-h-screen shadow-xl flex flex-col">
        <header className="bg-white p-4 shadow-sm sticky top-0 z-10 flex items-center gap-3">
          <button
            onClick={() => router.push("/pendataan")}
            className="p-2 hover:bg-gray-100 rounded-full transition"
          >
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-gray-800 truncate">{pendataan.judul}</h1>
            <p className="text-xs text-gray-500">
              {mulai ? format(mulai, "d MMM yyyy", { locale: localeId }) : "-"} s/d{" "}
              {selesai ? format(selesai, "d MMM yyyy", { locale: localeId }) : "-"}
            </p>
          </div>
          <span
            className={`ml-auto px-2 py-1 text-xs font-medium rounded-full shrink-0 ${getStatusBadgeClass(status)}`}
          >
            {status}
          </span>
        </header>

        <form onSubmit={handleSubmit} className="p-4 space-y-5 flex-1 overflow-y-auto">
          {pendataan.deskripsi && (
            <p className="text-sm text-gray-600 bg-gray-50 rounded-lg p-3">{pendataan.deskripsi}</p>
          )}

          {readOnly && (
            <div className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Pendataan ini sudah tidak dalam periode aktif. Anda hanya dapat melihat jawaban Anda.
            </div>
          )}

          {sudahDijawab && bisaDiisi && (
            <div className="text-sm text-blue-800 bg-blue-50 border border-blue-200 rounded-lg p-3">
              Anda sudah mengisi pendataan ini. Anda masih dapat mengubah jawaban selama periode aktif.
            </div>
          )}

          {pertanyaanList.length === 0 ? (
            <p className="text-gray-500 italic text-center py-8">
              Belum ada pertanyaan pada pendataan ini.
            </p>
          ) : (
            <>
              {!readOnly && (
                <div className="text-xs text-gray-500">
                  Progres: {jawabanCount} dari {pertanyaanList.length} pertanyaan terjawab
                </div>
              )}

              {grupBagian.map((grup, gi) => (
                <div key={grup.id ?? "__tanpa__"} className="space-y-4">
                  <div className="border-l-4 border-[#581c87] pl-3">
                    <h2 className="text-sm font-bold text-gray-800 uppercase tracking-wide">
                      {grup.id !== null ? `${gi + 1}. ${grup.nama}` : "Tanpa Bagian"}
                    </h2>
                    {grup.id !== null && (pendataan.bagian || []).find((b) => b.id === grup.id)?.deskripsi && (
                      <p className="text-xs text-gray-500 mt-0.5">
                        {(pendataan.bagian || []).find((b) => b.id === grup.id)?.deskripsi}
                      </p>
                    )}
                  </div>
                  {grup.pertanyaan.map((p) => {
                    const val = jawaban[p.id];
                    const nomor = pertanyaanList.findIndex((q) => q.id === p.id) + 1;
                    return (
                      <div key={p.id} className="space-y-2">
                        <label className="block text-sm font-semibold text-gray-800">
                          {nomor}. {p.pertanyaan}
                        </label>
                        {p.tipeJawaban === "Jawaban Terbuka" ? (
                          <textarea
                            rows={3}
                            disabled={readOnly}
                            value={typeof val === "string" ? val : ""}
                            onChange={(e) => setJawaban({ ...jawaban, [p.id]: e.target.value })}
                            className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none disabled:bg-gray-100 text-sm"
                            required={!readOnly}
                          />
                        ) : p.tipeJawaban === "Kota Centang" ? (
                          <div className="space-y-1.5">
                            <p className="text-xs text-gray-500">Pilih satu atau lebih jawaban.</p>
                            {(p.pilihan || []).map((opsi, i) => {
                              const arr = Array.isArray(val) ? val : [];
                              const checked = arr.includes(i);
                              return (
                                <label
                                  key={i}
                                  className="flex items-center gap-3 p-2 rounded-lg hover:bg-gray-50 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={readOnly}
                                    onChange={() => {
                                      const next = checked ? arr.filter((x) => x !== i) : [...arr, i].sort((a, b) => a - b);
                                      setJawaban({ ...jawaban, [p.id]: next });
                                    }}
                                    className="h-4 w-4 accent-[#581c87] rounded"
                                  />
                                  <span className="text-sm text-gray-700 flex-1">{opsi.teks}</span>
                                  {checked && <Check className="w-4 h-4 text-[#581c87]" />}
                                </label>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {(p.pilihan || []).map((opsi, i) => (
                              <label
                                key={i}
                                className="flex items-center gap-3 p-2 rounded-lg hover:bg-gray-50 cursor-pointer"
                              >
                                <input
                                  type="radio"
                                  name={p.id}
                                  checked={val === i}
                                  disabled={readOnly}
                                  onChange={() => setJawaban({ ...jawaban, [p.id]: i })}
                                  className="h-4 w-4 accent-[#581c87]"
                                  required={!readOnly}
                                />
                                <span className="text-sm text-gray-700">{opsi.teks}</span>
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}

              {!readOnly && (
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full bg-[#581c87] text-white py-2.5 rounded-lg hover:bg-[#45156b] transition font-medium flex justify-center items-center gap-2 disabled:opacity-60"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" /> Menyimpan...
                      </>
                    ) : sudahDijawab ? (
                      <>
                        <Save className="w-4 h-4" /> Simpan Perubahan
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" /> Kirim Jawaban
                      </>
                    )}
                  </button>
                </div>
              )}
            </>
          )}
        </form>
      </div>
    </div>
  );
}
