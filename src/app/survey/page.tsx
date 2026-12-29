"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { auth, db } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  query,
  orderBy,
  getDocs,
  doc,
  getDoc,
  where,
  limit,
} from "firebase/firestore";
import { DEFAULT_PAGE_SIZE } from "@/lib/firestoreQuery";
import {
  Survey,
  UserSurveyInfo,
  cocokTargetSurvey,
  isSurveyBisaDiisi,
  getSurveyStatusLabel,
  getStatusBadgeClass,
  getTargetLabel,
  tsToDate,
} from "@/lib/survey";
import { ArrowLeft, ClipboardCheck, Loader2, CheckCircle2, Clock } from "lucide-react";
import { format } from "date-fns";
import { id as localeId } from "date-fns/locale";

export default function SurveyListPage() {
  const router = useRouter();
  const [userData, setUserData] = useState<UserSurveyInfo | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [surveyList, setSurveyList] = useState<Survey[]>([]);
  const [answeredIds, setAnsweredIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);

  // 1. Ambil identitas user login (dari koleksi guru/siswa/caregivers)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (!u) {
        router.push("/login");
        return;
      }
      try {
        let found: UserSurveyInfo | null = null;
        for (const col of ["guru", "siswa", "caregivers"]) {
          const q = query(collection(db, col), where("email", "==", u.email));
          const snap = await getDocs(q);
          if (!snap.empty) {
            const d = snap.docs[0];
            found = { ...(d.data() as UserSurveyInfo), id: d.id };
            break;
          }
        }
        if (found && !found.role && found.role !== "") {
          // role sudah ada; jika kosong biarkan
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

  // 2. Fetch survey yang relevan (target cocok) + status sudah diisi
  const fetchSurveys = useCallback(async () => {
    if (!authResolved) return;
    if (!userData) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const q = query(
        collection(db, "survey"),
        orderBy("createdAt", "desc"),
        limit(DEFAULT_PAGE_SIZE)
      );
      const snap = await getDocs(q);
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Survey));
      // Hanya survey yang target cocok untuk user & bukan draf
      const relevant = all.filter(
        (s) => getSurveyStatusLabel(s) !== "draf" && cocokTargetSurvey(s, userData)
      );
      setSurveyList(relevant);

      // Cek jawaban per survey (1 dokumen saja per survey, id=userId)
      const answered = new Set<string>();
      await Promise.all(
        relevant.map(async (s) => {
          if (!userData.id) return;
          try {
            const jDoc = await getDoc(doc(db, `survey/${s.id}/jawaban`, userData.id));
            if (jDoc.exists()) answered.add(s.id);
          } catch {
            // abaikan
          }
        })
      );
      setAnsweredIds(answered);
    } catch (error) {
      console.error("Error fetching surveys:", error);
    } finally {
      setLoading(false);
    }
  }, [authResolved, userData]);

  useEffect(() => {
    fetchSurveys();
  }, [fetchSurveys]);

  if (!authResolved || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="w-8 h-8 animate-spin text-[#581c87]" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex justify-center">
      <div className="w-full max-w-lg bg-white min-h-screen shadow-xl flex flex-col">
        <header className="bg-white p-4 shadow-sm sticky top-0 z-10 flex items-center gap-3">
          <button
            onClick={() => router.push("/?tab=akun")}
            className="p-2 hover:bg-gray-100 rounded-full transition"
          >
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <div>
            <h1 className="text-lg font-bold text-gray-800">Survey</h1>
            <p className="text-xs text-gray-500">Daftar survey yang dapat Anda isi</p>
          </div>
        </header>

        <div className="p-4 space-y-3 flex-1 overflow-y-auto">
          {surveyList.length === 0 ? (
            <div className="text-center py-10 text-gray-500 italic">
              Belum ada survey yang tersedia untuk Anda.
            </div>
          ) : (
            surveyList.map((s) => {
              const status = getSurveyStatusLabel(s);
              const bisaDiisi = isSurveyBisaDiisi(s);
              const sudah = answeredIds.has(s.id);
              const mulai = tsToDate(s.tanggalMulai);
              const selesai = tsToDate(s.tanggalSelesai);
              return (
                <div
                  key={s.id}
                  className="bg-white border border-gray-100 rounded-xl p-4 shadow-sm hover:shadow-md transition"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-semibold text-gray-800">{s.judul}</h3>
                      {s.deskripsi && (
                        <p className="text-xs text-gray-500 mt-1 line-clamp-2">{s.deskripsi}</p>
                      )}
                      <p className="text-xs text-gray-400 mt-1">
                        {mulai ? format(mulai, "d MMM yyyy", { locale: localeId }) : "-"} s/d{" "}
                        {selesai ? format(selesai, "d MMM yyyy", { locale: localeId }) : "-"}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-1 text-xs font-medium rounded-full shrink-0 ${getStatusBadgeClass(status)}`}
                    >
                      {status}
                    </span>
                  </div>

                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-xs text-gray-500">
                      {sudah ? (
                        <span className="inline-flex items-center gap-1 text-green-700">
                          <CheckCircle2 className="w-3 h-3" /> Sudah diisi
                        </span>
                      ) : bisaDiisi ? (
                        <span className="inline-flex items-center gap-1 text-amber-700">
                          <Clock className="w-3 h-3" /> Belum diisi
                        </span>
                      ) : (
                        <span className="text-gray-400">Tidak dapat diisi</span>
                      )}
                    </span>
                    <Link
                      href={`/survey/${s.id}`}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition ${bisaDiisi
                          ? "bg-[#581c87] text-white hover:bg-[#45156b]"
                          : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                        }`}
                    >
                      <ClipboardCheck className="w-4 h-4" />
                      {sudah ? (bisaDiisi ? "Lihat / Edit Jawaban" : "Lihat Jawaban") : bisaDiisi ? "Isi Survey" : "Lihat"}
                    </Link>
                  </div>
                  <div className="mt-2 text-[11px] text-gray-400">Target: {getTargetLabel(s.target)}</div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}