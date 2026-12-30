"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { db } from "@/lib/firebase";
import {
  collection,
  query,
  orderBy,
  getDocs,
  doc,
  getDoc,
  deleteDoc,
  limit,
} from "firebase/firestore";
import { useUser } from "@/contexts/UserContext";
import * as XLSX from "xlsx";
import {
  Survey,
  SurveyPertanyaan,
  SurveyJawaban,
  UserSurveyInfo,
  bolehLihatHasilSurvey,
  getTargetLabel,
  getSurveyStatusLabel,
  getStatusBadgeClass,
  tsToDate,
  SurveyBagian,
  kelompokkanPertanyaanPerBagian,
  hitungSkorSurvey,
} from "@/lib/survey";
import { DEFAULT_PAGE_SIZE } from "@/lib/firestoreQuery";
import {
  ArrowLeft,
  BarChart3,
  Download,
  Loader2,
  Users,
  Filter,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { format } from "date-fns";
import { id as localeId } from "date-fns/locale";

export default function AdminSurveyHasilPage() {
  const params = useParams();
  const router = useRouter();
  const surveyId = params.id as string;
  const { userData } = useUser();

  const [survey, setSurvey] = useState<Survey | null>(null);
  const [pertanyaanList, setPertanyaanList] = useState<SurveyPertanyaan[]>([]);
  const [jawabanList, setJawabanList] = useState<SurveyJawaban[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);

  // Filter breakdown
  const [filterCabang, setFilterCabang] = useState("");
  const [filterRole, setFilterRole] = useState("");
  const [filterKelas, setFilterKelas] = useState("");

  const viewer = useMemo<UserSurveyInfo>(
    () => ({
      id: userData?.id as string | undefined,
      nama: userData?.nama as string | undefined,
      role: userData?.role as string | undefined,
      cabang: userData?.cabang as string | undefined,
      email: userData?.email as string | undefined,
    }),
    [userData]
  );

  const fetchData = useCallback(async () => {
    if (!surveyId) return;
    setLoading(true);
    try {
      const sDoc = await getDoc(doc(db, "survey", surveyId));
      if (!sDoc.exists()) {
        alert("Survey tidak ditemukan.");
        router.push("/admin/survey");
        return;
      }
      const s = { id: sDoc.id, ...sDoc.data() } as Survey;

      // Cek hak lihat hasil
      if (!bolehLihatHasilSurvey(s, viewer)) {
        setForbidden(true);
        setLoading(false);
        return;
      }
      setSurvey(s);

      const pq = query(
        collection(db, `survey/${surveyId}/pertanyaan`),
        orderBy("urutan", "asc"),
        limit(500)
      );
      const pSnap = await getDocs(pq);
      setPertanyaanList(pSnap.docs.map((d) => ({ id: d.id, ...d.data() } as SurveyPertanyaan)));

      const jq = query(
        collection(db, `survey/${surveyId}/jawaban`),
        orderBy("submittedAt", "desc"),
        limit(DEFAULT_PAGE_SIZE)
      );
      const jSnap = await getDocs(jq);
      setJawabanList(jSnap.docs.map((d) => ({ id: d.id, ...d.data() } as SurveyJawaban)));
    } catch (error) {
      console.error("Error fetching survey results:", error);
      alert("Gagal memuat hasil survey.");
    } finally {
      setLoading(false);
    }
  }, [surveyId, viewer, router]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Opsi filter yang tersedia dari data jawaban
  const cabangOptions = useMemo(
    () => [...new Set(jawabanList.map((j) => j.cabang).filter(Boolean))].sort() as string[],
    [jawabanList]
  );
  const roleOptions = useMemo(
    () => [...new Set(jawabanList.map((j) => j.role).filter(Boolean))].sort() as string[],
    [jawabanList]
  );
  const kelasOptions = useMemo(
    () => [...new Set(jawabanList.map((j) => j.kelas).filter(Boolean))].sort() as string[],
    [jawabanList]
  );

  const filtered = useMemo(
    () =>
      jawabanList.filter(
        (j) =>
          (!filterCabang || j.cabang === filterCabang) &&
          (!filterRole || j.role === filterRole) &&
          (!filterKelas || j.kelas === filterKelas)
      ),
    [jawabanList, filterCabang, filterRole, filterKelas]
  );

  // Kalkulasi resume
  const resume = useMemo(() => {
    const rataSkor = filtered.length > 0 ? filtered.reduce((a, j) => a + (j.skor || 0), 0) / filtered.length : 0;
    const rataPersen =
      filtered.length > 0 ? filtered.reduce((a, j) => a + (j.persentase || 0), 0) / filtered.length : 0;
    const nilaiMax = filtered.length > 0 ? Math.max(...filtered.map((j) => j.maxSkor || 0)) : 0;

    const perPertanyaan = pertanyaanList.map((p) => {
      if (p.tipeJawaban === "Pilihan Ganda" && p.pilihan) {
        const counts = p.pilihan.map(() => 0);
        filtered.forEach((j) => {
          const idx = j.jawaban?.[p.id];
          if (typeof idx === "number" && idx >= 0 && idx < counts.length) counts[idx] += 1;
        });
        const total = counts.reduce((a, b) => a + b, 0);
        return {
          p,
          counts,
          total,
          terbuka: [] as string[],
        };
      }
      const terbuka = filtered
        .map((j) => j.jawaban?.[p.id])
        .filter((v) => typeof v === "string" && v.trim() !== "") as string[];
      return { p, counts: [] as number[], total: 0, terbuka };
    });

    return { rataSkor, rataPersen, nilaiMax, perPertanyaan };
  }, [filtered, pertanyaanList]);

  // === Skor per bagian ===
  // Sumber utama: `skorBagian` yang tersimpan di dokumen jawaban (dihitung saat submit).
  // Bila jawaban lama belum punya `skorBagian`, hitung ulang dari `jawaban` memakai aturan yang sama.
  const bagianList: SurveyBagian[] = useMemo(() => survey?.bagian || [], [survey]);

  const resumeBagian = useMemo(() => {
    const grup = kelompokkanPertanyaanPerBagian(pertanyaanList, bagianList);
    return grup.map((g) => {
      let totalSkor = 0;
      let totalMax = 0;
      let jumlahRespondenTerhitung = 0;
      filtered.forEach((j) => {
        // Bila ada skorBagian tersimpan (dan bagian masih ada), pakai itu
        const sbTersimpan = g.id ? j.skorBagian?.[g.id] : undefined;
        if (sbTersimpan) {
          totalSkor += sbTersimpan.skor;
          totalMax += sbTersimpan.maxSkor;
          if (sbTersimpan.maxSkor > 0) jumlahRespondenTerhitung += 1;
        } else {
          // fallback: hitung dari jawaban (aturan sama dengan saat submit)
          const local = hitungSkorSurvey(
            j.jawaban || {},
            g.pertanyaan,
            g.id ? [{ id: g.id, nama: g.nama }] : []
          );
          // Untuk bagian ber-id, ambil hasil bagian itu. Untuk grup "Tanpa Bagian" (id null),
          // ambil skor total dari pertanyaan grup itu saja.
          const sb = g.id
            ? local.skorBagian[g.id]
            : { skor: local.skor, maxSkor: local.maxSkor };
          if (sb && sb.maxSkor > 0) {
            totalSkor += sb.skor;
            totalMax += sb.maxSkor;
            jumlahRespondenTerhitung += 1;
          }
        }
      });
      const rataPersen =
        jumlahRespondenTerhitung > 0 ? Math.round((totalSkor / totalMax) * 1000) / 10 : 0;
      return {
        id: g.id,
        nama: g.nama,
        pertanyaan: g.pertanyaan,
        totalSkor,
        totalMax,
        jumlahResponden: jumlahRespondenTerhitung,
        rataPersen,
      };
    });
  }, [filtered, pertanyaanList, bagianList]);

  // Hapus jawaban responden beserta dokumennya
  const handleDeleteJawaban = async (j: SurveyJawaban) => {
    const label = j.anonim ? "responden anonim" : j.nama || j.id;
    if (
      !confirm(
        `Yakin ingin menghapus jawaban ${label}? Semua jawaban responden ini akan dihapus permanen dan tidak dapat dikembalikan.`
      )
    )
      return;
    try {
      await deleteDoc(doc(db, `survey/${surveyId}/jawaban`, j.id));
      setJawabanList((prev) => prev.filter((x) => x.id !== j.id));
      alert("Jawaban responden berhasil dihapus.");
    } catch (error) {
      console.error("Error deleting jawaban:", error);
      alert("Gagal menghapus jawaban responden.");
    }
  };

  const handleExport = () => {
    if (filtered.length === 0) return alert("Tidak ada data untuk diekspor.");

    // Sheet 1: Resume per pertanyaan
    const resumeRows: Record<string, string | number>[] = [];
    resume.perPertanyaan.forEach((item, qi) => {
      const p = item.p;
      if (p.tipeJawaban === "Pilihan Ganda") {
        (p.pilihan || []).forEach((opsi, oi) => {
          resumeRows.push({
            No: qi + 1,
            Pertanyaan: p.pertanyaan,
            Opsi: opsi.teks,
            "Bobot Opsi": opsi.bobot,
            Jumlah: item.counts[oi] || 0,
            Persen: item.total > 0 ? `${(((item.counts[oi] || 0) / item.total) * 100).toFixed(1)}%` : "0%",
          });
        });
      } else {
        resumeRows.push({
          No: qi + 1,
          Pertanyaan: p.pertanyaan,
          Opsi: "(Jawaban Terbuka)",
          "Bobot Opsi": "-",
          Jumlah: item.terbuka.length,
          Persen: "-",
        });
      }
    });

    // Sheet 1b: Skor per bagian
    const bagianRows = resumeBagian.map((b, i) => ({
      No: b.id !== null ? i + 1 : "-",
      Bagian: b.nama,
      "Jumlah Pertanyaan": b.pertanyaan.length,
      "Jumlah Responden": b.jumlahResponden,
      "Total Skor": b.totalSkor,
      "Max Skor": b.totalMax,
      "Rata Persentase (%)": b.rataPersen,
    }));

    // Sheet 2: Jawaban per responden
    const detailRows = filtered.map((j, i) => {
      const row: Record<string, string | number> = {
        No: i + 1,
        Nama: j.anonim ? "Anonim" : j.nama || "-",
        Role: j.role || "-",
        Cabang: j.cabang || "-",
        Kelas: j.kelas || "-",
        Skor: j.skor,
        "Max Skor": j.maxSkor,
        "Persentase (%)": j.persentase,
      };
      pertanyaanList.forEach((p, qi) => {
        const v = j.jawaban?.[p.id];
        let text = "-";
        if (p.tipeJawaban === "Pilihan Ganda" && typeof v === "number") {
          text = p.pilihan?.[v]?.teks ?? "-";
        } else if (typeof v === "string") {
          text = v;
        }
        row[`Q${qi + 1}. ${p.pertanyaan}`] = text;
      });
      return row;
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bagianRows), "Per Bagian");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumeRows), "Resume");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), "Jawaban");
    XLSX.writeFile(
      wb,
      `Hasil_Survey_${(survey?.judul || "Survey").replace(/[^\w\s-]/g, "").replace(/\s+/g, "_")}_${new Date()
        .toISOString()
        .split("T")[0]}.xlsx`
    );
  };

  if (loading) {
    return (
      <div className="text-center py-20">
        <Loader2 className="w-8 h-8 animate-spin mx-auto text-[#581c87]" />
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="text-center py-20">
        <ShieldAlert className="w-12 h-12 text-amber-500 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-gray-800">Akses Ditolak</h2>
        <p className="text-gray-500 text-sm mb-4">Anda tidak memiliki hak untuk melihat hasil survey ini.</p>
        <Link href="/admin/survey" className="text-[#581c87] hover:underline text-sm">
          Kembali ke Daftar Survey
        </Link>
      </div>
    );
  }

  if (!survey) return null;

  const status = getSurveyStatusLabel(survey);
  const mulai = tsToDate(survey.tanggalMulai);
  const selesai = tsToDate(survey.tanggalSelesai);
  const adaFilter = filterCabang || filterRole || filterKelas;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <Link
            href="/admin/survey"
            className="flex items-center gap-2 text-sm text-gray-500 hover:text-gray-800 mb-2"
          >
            <ArrowLeft className="w-4 h-4" /> Kembali ke Daftar Survey
          </Link>
          <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            <BarChart3 className="w-6 h-6" /> Hasil Survey
          </h1>
          <p className="text-gray-600 font-medium mt-1">{survey.judul}</p>
          <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-gray-500">
            <span className={`px-2 py-0.5 font-medium rounded-full ${getStatusBadgeClass(status)}`}>{status}</span>
            <span>Target: {getTargetLabel(survey.target)}</span>
            <span>
              Periode: {mulai ? format(mulai, "d MMM yyyy", { locale: localeId }) : "-"} s/d{" "}
              {selesai ? format(selesai, "d MMM yyyy", { locale: localeId }) : "-"}
            </span>
          </div>
        </div>
        <button
          onClick={handleExport}
          className="bg-green-600 text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-green-700 transition text-sm"
        >
          <Download className="w-4 h-4" /> Export Excel
        </button>
      </div>

      {/* Ringkasan angka */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 flex items-center gap-3">
          <div className="bg-purple-100 p-2.5 rounded-lg text-[#581c87]">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs text-gray-500">Jumlah Responden</p>
            <p className="text-xl font-bold text-gray-800">{filtered.length}</p>
          </div>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
          <p className="text-xs text-gray-500">Rata-rata Skor</p>
          <p className="text-xl font-bold text-gray-800">
            {resume.rataSkor.toFixed(1)} <span className="text-sm font-normal text-gray-400">/ {resume.nilaiMax || "-"}</span>
          </p>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
          <p className="text-xs text-gray-500">Rata-rata Persentase</p>
          <p className="text-xl font-bold text-[#581c87]">{resume.rataPersen.toFixed(1)}%</p>
        </div>
      </div>

      {/* Filter breakdown */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 flex flex-wrap items-center gap-3">
        <Filter className="w-4 h-4 text-gray-500" />
        <select
          value={filterCabang}
          onChange={(e) => setFilterCabang(e.target.value)}
          className="border rounded-lg p-2 text-sm bg-white text-gray-900 outline-none focus:ring-2 focus:ring-[#581c87]"
        >
          <option value="">Semua Cabang</option>
          {cabangOptions.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          value={filterRole}
          onChange={(e) => setFilterRole(e.target.value)}
          className="border rounded-lg p-2 text-sm bg-white text-gray-900 outline-none focus:ring-2 focus:ring-[#581c87]"
        >
          <option value="">Semua Role</option>
          {roleOptions.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
        <select
          value={filterKelas}
          onChange={(e) => setFilterKelas(e.target.value)}
          className="border rounded-lg p-2 text-sm bg-white text-gray-900 outline-none focus:ring-2 focus:ring-[#581c87]"
        >
          <option value="">Semua Kelas</option>
          {kelasOptions.map((k) => (
            <option key={k} value={k}>{k}</option>
          ))}
        </select>
        {adaFilter && (
          <button
            onClick={() => { setFilterCabang(""); setFilterRole(""); setFilterKelas(""); }}
            className="text-xs text-purple-700 hover:underline"
          >
            Reset Filter
          </button>
        )}
      </div>

      {/* Skor per bagian */}
      {resumeBagian.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="p-4 border-b bg-gray-50">
            <h2 className="font-bold text-gray-800">Skor Per Bagian</h2>
          </div>
          <div className="divide-y divide-gray-100">
            {resumeBagian.map((b, i) => (
              <div key={b.id ?? "__tanpa__"} className="p-4">
                <div className="flex items-start justify-between gap-4 mb-2">
                  <div>
                    <p className="font-semibold text-gray-800">
                      {b.id !== null ? `${i + 1}. ${b.nama}` : b.nama}
                    </p>
                    <p className="text-xs text-gray-500">
                      {b.pertanyaan.length} pertanyaan • {b.jumlahResponden} responden terhitung
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xl font-bold text-[#581c87]">{b.rataPersen.toFixed(1)}%</p>
                    <p className="text-xs text-gray-500">
                      {b.totalSkor} / {b.totalMax}
                    </p>
                  </div>
                </div>
                <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-[#581c87] h-2 rounded-full transition-all"
                    style={{ width: `${Math.min(100, b.rataPersen)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Resume per pertanyaan */}
      <div className="space-y-4">
        {resume.perPertanyaan.map((item, qi) => {
          const p = item.p;
          return (
            <div key={p.id} className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
              <p className="font-semibold text-gray-800">
                {qi + 1}. {p.pertanyaan}
              </p>
              <p className="text-xs text-gray-500 mb-3">
                Tipe: {p.tipeJawaban} • Bobot pertanyaan: {p.bobot}
              </p>

              {p.tipeJawaban === "Pilihan Ganda" ? (
                <div className="space-y-2">
                  {(p.pilihan || []).map((opsi, oi) => {
                    const count = item.counts[oi] || 0;
                    const persen = item.total > 0 ? (count / item.total) * 100 : 0;
                    return (
                      <div key={oi}>
                        <div className="flex justify-between text-sm text-gray-700 mb-1">
                          <span>
                            {opsi.teks}{" "}
                            <span className="text-xs text-gray-400">(bobot {opsi.bobot})</span>
                          </span>
                          <span className="font-medium">
                            {count} ({persen.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-[#581c87] h-2 rounded-full transition-all"
                            style={{ width: `${persen}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                  <p className="text-xs text-gray-500 pt-1">Total menjawab: {item.total}</p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {item.terbuka.length === 0 ? (
                    <p className="text-sm text-gray-400 italic">Belum ada jawaban terbuka.</p>
                  ) : (
                    item.terbuka.map((t, ti) => (
                      <p key={ti} className="text-sm text-gray-700 bg-gray-50 rounded-lg px-3 py-2">
                        “{t}”
                      </p>
                    ))
                  )}
                </div>
              )}
            </div>
          );
        })}
        {resume.perPertanyaan.length === 0 && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-8 text-center text-gray-500 italic">
            Belum ada pertanyaan pada survey ini.
          </div>
        )}
      </div>

      {/* Daftar responden */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="p-4 border-b">
          <h2 className="font-bold text-gray-800">Daftar Responden ({filtered.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-3 w-12 text-center">No</th>
                <th className="p-3">Nama</th>
                <th className="p-3">Role</th>
                <th className="p-3">Cabang</th>
                <th className="p-3">Kelas</th>
                <th className="p-3 text-center">Skor</th>
                <th className="p-3 text-center">Persentase</th>
                <th className="p-3">Waktu Isi</th>
                <th className="p-3 w-16 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-gray-500 italic">
                    Belum ada responden.
                  </td>
                </tr>
              ) : (
                filtered.map((j, i) => {
                  const waktu = tsToDate(j.submittedAt);
                  return (
                    <tr key={j.id} className="hover:bg-gray-50">
                      <td className="p-3 text-center">{i + 1}</td>
                      <td className="p-3 font-medium text-gray-800">
                        {j.anonim ? <span className="italic text-gray-500">Anonim</span> : j.nama || "-"}
                      </td>
                      <td className="p-3">{j.role || "-"}</td>
                      <td className="p-3">{j.cabang || "-"}</td>
                      <td className="p-3">{j.kelas || "-"}</td>
                      <td className="p-3 text-center">
                        {j.skor} / {j.maxSkor}
                      </td>
                      <td className="p-3 text-center font-medium text-[#581c87]">{j.persentase}%</td>
                      <td className="p-3 text-xs">
                        {waktu ? format(waktu, "d MMM yyyy HH:mm", { locale: localeId }) : "-"}
                      </td>
                      <td className="p-3 text-center">
                        <button
                          onClick={() => handleDeleteJawaban(j)}
                          className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition"
                          title="Hapus jawaban responden"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}