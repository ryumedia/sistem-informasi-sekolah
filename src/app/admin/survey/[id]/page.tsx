"use client";

import { useState, useEffect, useCallback, useMemo, Fragment } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { db } from "@/lib/firebase";
import {
  collection,
  query,
  orderBy,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDoc,
  limit,
} from "firebase/firestore";
import { useUser } from "@/contexts/UserContext";
import {
  isSurveyAdmin,
  getTargetLabel,
  getSurveyStatusLabel,
  getStatusBadgeClass,
  SurveyPertanyaan,
  SurveyPilihan,
  SurveyBagian,
  kelompokkanPertanyaanPerBagian,
} from "@/lib/survey";
import { ArrowLeft, Plus, Pencil, Trash2, X, Loader2, BarChart3, Copy, Layers } from "lucide-react";

interface SurveyDetail {
  id: string;
  judul: string;
  deskripsi?: string;
  status?: string;
  target?: import("@/lib/survey").SurveyTarget;
  bagian?: SurveyBagian[];
}

interface FormPilihan {
  teks: string;
  bobot: string; // simpan sebagai string untuk input
}

interface FormState {
  pertanyaan: string;
  urutan: number;
  tipeJawaban: "Jawaban Terbuka" | "Pilihan Ganda";
  bobot: string;
  pilihan: FormPilihan[];
  bagianId: string; // "" = tanpa bagian
}

const initialForm: FormState = {
  pertanyaan: "",
  urutan: 1,
  tipeJawaban: "Jawaban Terbuka",
  bobot: "1",
  pilihan: [{ teks: "", bobot: "1" }],
  bagianId: "",
};

export default function AdminSurveyPertanyaanPage() {
  const params = useParams();
  const router = useRouter();
  const surveyId = params.id as string;
  const { userData } = useUser();
  const canManage = isSurveyAdmin({ role: userData?.role });

  const [survey, setSurvey] = useState<SurveyDetail | null>(null);
  const [pertanyaanList, setPertanyaanList] = useState<SurveyPertanyaan[]>([]);
  const [loading, setLoading] = useState(true);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<FormState>(initialForm);

  const fetchData = useCallback(async () => {
    if (!surveyId) return;
    setLoading(true);
    try {
      const surveyDoc = await getDoc(doc(db, "survey", surveyId));
      if (!surveyDoc.exists()) {
        alert("Survey tidak ditemukan.");
        router.push("/admin/survey");
        return;
      }
      setSurvey({ id: surveyDoc.id, ...surveyDoc.data() } as SurveyDetail);

      const q = query(
        collection(db, `survey/${surveyId}/pertanyaan`),
        orderBy("urutan", "asc"),
        limit(500)
      );
      const snap = await getDocs(q);
      setPertanyaanList(snap.docs.map((d) => ({ id: d.id, ...d.data() } as SurveyPertanyaan)));
    } catch (error) {
      console.error("Error fetching data:", error);
      alert("Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  }, [surveyId, router]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const openModal = (item: SurveyPertanyaan | null = null, modeCopy = false) => {
    if (item) {
      // modeCopy: duplikasi isi pertanyaan (tipe, bobot, pilihan) = form baru,
      // tapi pertanyaan & urutannya sengaja dikosongkan / dibuat urutan berikutnya
      setEditingId(modeCopy ? null : item.id);
      setFormData({
        pertanyaan: modeCopy ? "" : item.pertanyaan,
        urutan: modeCopy
          ? (pertanyaanList.length > 0
              ? Math.max(...pertanyaanList.map((p) => p.urutan)) + 1
              : 1)
          : item.urutan,
        tipeJawaban: item.tipeJawaban,
        bobot: String(item.bobot ?? 1),
        pilihan:
          item.pilihan && item.pilihan.length > 0
            ? item.pilihan.map((p) => ({ teks: p.teks, bobot: String(p.bobot ?? 1) }))
            : [{ teks: "", bobot: "1" }],
        bagianId: item.bagianId || "",
      });
    } else {
      setEditingId(null);
      const nextUrutan =
        pertanyaanList.length > 0
          ? Math.max(...pertanyaanList.map((p) => p.urutan)) + 1
          : 1;
      setFormData({ ...initialForm, urutan: nextUrutan, bagianId: "" });
    }
    setIsModalOpen(true);
  };

  const closeModal = () => setIsModalOpen(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return alert("Hanya Admin yang dapat mengubah pertanyaan.");
    if (!formData.pertanyaan.trim()) return alert("Pertanyaan wajib diisi.");

    // PENTING: jangan pakai `|| 1` di sini — bobot 0 adalah nilai sah (pertanyaan tanpa bobot),
    // `0 || 1` akan mengubahnya menjadi 1. Hanya fallback bila nilai kosong/NaN.
    const bobotMentah = Number(formData.bobot);
    const bobot = Number.isFinite(bobotMentah) ? Math.max(0, bobotMentah) : 1;
    const dataToSave: Record<string, unknown> = {
      pertanyaan: formData.pertanyaan.trim(),
      urutan: Number(formData.urutan) || 1,
      tipeJawaban: formData.tipeJawaban,
      bobot,
      bagianId: formData.bagianId || "",
    };

    if (formData.tipeJawaban === "Pilihan Ganda") {
      const pilihan: SurveyPilihan[] = formData.pilihan
        .filter((p) => p.teks.trim() !== "")
        .map((p) => ({ teks: p.teks.trim(), bobot: Number(p.bobot) || 0 }));
      if (pilihan.length < 2) return alert("Pilihan ganda minimal 2 opsi.");
      dataToSave.pilihan = pilihan;
    } else {
      dataToSave.pilihan = [];
    }

    setIsSubmitting(true);
    try {
      const colRef = collection(db, `survey/${surveyId}/pertanyaan`);
      if (editingId) {
        await updateDoc(doc(colRef, editingId), dataToSave);
        alert("Pertanyaan berhasil diperbarui.");
      } else {
        await addDoc(colRef, dataToSave);
        alert("Pertanyaan berhasil ditambahkan.");
      }
      fetchData();
      closeModal();
    } catch (error) {
      console.error("Error saving pertanyaan:", error);
      alert("Gagal menyimpan pertanyaan.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canManage) return alert("Hanya Admin yang dapat menghapus pertanyaan.");
    if (!confirm("Yakin ingin menghapus pertanyaan ini?")) return;
    try {
      await deleteDoc(doc(db, `survey/${surveyId}/pertanyaan`, id));
      setPertanyaanList((prev) => prev.filter((p) => p.id !== id));
      alert("Pertanyaan berhasil dihapus.");
    } catch (error) {
      console.error("Error deleting pertanyaan:", error);
      alert("Gagal menghapus pertanyaan.");
    }
  };

  // ===== Bagian / Section =====
  const bagianList = useMemo<SurveyBagian[]>(() => survey?.bagian || [], [survey]);

  const [isBagianModalOpen, setIsBagianModalOpen] = useState(false);
  const [editingBagianId, setEditingBagianId] = useState<string | null>(null);
  const [bagianForm, setBagianForm] = useState({ nama: "", deskripsi: "" });

  const openBagianModal = (b?: SurveyBagian) => {
    if (!canManage) return alert("Hanya Admin yang dapat mengubah bagian.");
    setEditingBagianId(b ? b.id : null);
    setBagianForm({ nama: b?.nama || "", deskripsi: b?.deskripsi || "" });
    setIsBagianModalOpen(true);
  };
  const closeBagianModal = () => {
    setIsBagianModalOpen(false);
    setEditingBagianId(null);
    setBagianForm({ nama: "", deskripsi: "" });
  };

  const simpanBagianList = async (next: SurveyBagian[]) => {
    await updateDoc(doc(db, "survey", surveyId), { bagian: next });
    setSurvey((prev) => (prev ? { ...prev, bagian: next } : prev));
  };

  const handleSubmitBagian = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return alert("Hanya Admin yang dapat mengubah bagian.");
    const nama = bagianForm.nama.trim();
    if (!nama) return alert("Nama bagian wajib diisi.");

    setIsSubmitting(true);
    try {
      if (editingBagianId) {
        const next = bagianList.map((b) =>
          b.id === editingBagianId ? { ...b, nama, deskripsi: bagianForm.deskripsi.trim() } : b
        );
        await simpanBagianList(next);
        alert("Bagian berhasil diperbarui.");
      } else {
        const baru: SurveyBagian = {
          id: `b_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          nama,
          deskripsi: bagianForm.deskripsi.trim(),
        };
        await simpanBagianList([...bagianList, baru]);
        alert("Bagian berhasil ditambahkan.");
      }
      closeBagianModal();
    } catch (error) {
      console.error("Error saving bagian:", error);
      alert("Gagal menyimpan bagian.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteBagian = async (b: SurveyBagian) => {
    if (!canManage) return alert("Hanya Admin yang dapat mengubah bagian.");
    const jumlah = pertanyaanList.filter((p) => p.bagianId === b.id).length;
    const pesan = jumlah > 0
      ? `Bagian "${b.nama}" berisi ${jumlah} pertanyaan. Pertanyaan tersebut akan menjadi "Tanpa Bagian". Lanjutkan hapus?`
      : `Yakin ingin menghapus bagian "${b.nama}"?`;
    if (!confirm(pesan)) return;
    try {
      await simpanBagianList(bagianList.filter((x) => x.id !== b.id));
      // Lepaskan pertanyaan dari bagian yang dihapus
      const terkait = pertanyaanList.filter((p) => p.bagianId === b.id);
      if (terkait.length > 0) {
        await Promise.all(
          terkait.map((p) => updateDoc(doc(db, `survey/${surveyId}/pertanyaan`, p.id), { bagianId: "" }))
        );
        setPertanyaanList((prev) => prev.map((p) => (p.bagianId === b.id ? { ...p, bagianId: "" } : p)));
      }
      alert("Bagian berhasil dihapus.");
    } catch (error) {
      console.error("Error deleting bagian:", error);
      alert("Gagal menghapus bagian.");
    }
  };

  // Kelompokkan pertanyaan per bagian untuk tampilan tabel
  const grupBagian = useMemo(
    () => kelompokkanPertanyaanPerBagian(pertanyaanList, bagianList),
    [pertanyaanList, bagianList]
  );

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
          <h1 className="text-2xl font-bold text-gray-800">Pertanyaan Survey</h1>
          {survey && (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-600">
              <span className="font-medium text-gray-800">{survey.judul}</span>
              {survey.status && (
                <span
                  className={`px-2 py-0.5 text-xs font-medium rounded-full ${getStatusBadgeClass(
                    getSurveyStatusLabel({ id: survey.id, judul: survey.judul, status: survey.status as import("@/lib/survey").SurveyStatus, target: survey.target || { audiens: "semua_user" } })
                  )}`}
                >
                  {getSurveyStatusLabel({ id: survey.id, judul: survey.judul, status: survey.status as import("@/lib/survey").SurveyStatus, target: survey.target || { audiens: "semua_user" } })}
                </span>
              )}
              <span className="text-xs text-gray-500">Target: {getTargetLabel(survey.target)}</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/admin/survey/${surveyId}/hasil`}
            className="border border-gray-200 px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-gray-50 transition text-sm"
          >
            <BarChart3 className="w-4 h-4" /> Lihat Hasil
          </Link>
          {canManage && (
            <>
              <button
                onClick={() => openBagianModal()}
                className="border border-[#581c87] text-[#581c87] px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-purple-50 transition text-sm"
              >
                <Layers className="w-4 h-4" /> Kelola Bagian
              </button>
              <button
                onClick={() => openModal()}
                className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition"
              >
                <Plus className="w-4 h-4" /> Tambah Pertanyaan
              </button>
            </>
          )}
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4">Pertanyaan</th>
                <th className="p-4 w-24 text-center">Urutan</th>
                <th className="p-4 w-40">Tipe Jawaban</th>
                <th className="p-4 w-24 text-center">Bobot</th>
                <th className="p-4 w-32 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center">
                    <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#581c87]" />
                  </td>
                </tr>
              ) : pertanyaanList.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-gray-500 italic">
                    Belum ada pertanyaan untuk survey ini.
                  </td>
                </tr>
              ) : (
                grupBagian.map((grup) => (
                  <Fragment key={grup.id ?? "__tanpa__"}>
                    <tr className="bg-purple-50/60">
                      <td colSpan={5} className="p-3">
                        <div className="flex items-center gap-2 font-bold text-[#581c87] uppercase text-xs tracking-wide">
                          <Layers className="w-4 h-4" />
                          {grup.id !== null ? grup.nama : "Tanpa Bagian"}
                          <span className="font-normal normal-case text-gray-500">
                            ({grup.pertanyaan.length} pertanyaan)
                          </span>
                        </div>
                      </td>
                    </tr>
                    {grup.pertanyaan.map((item) => (
                      <tr key={item.id} className="hover:bg-gray-50">
                        <td className="p-4 align-top">
                          <div className="font-medium text-gray-900">{item.pertanyaan}</div>
                          {item.tipeJawaban === "Pilihan Ganda" && item.pilihan && (
                            <div className="mt-1 text-xs text-gray-500 space-y-0.5">
                              {item.pilihan.map((p, i) => (
                                <div key={i}>
                                  • {p.teks} <span className="text-gray-400">(bobot {p.bobot})</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="p-4 text-center align-top">{item.urutan}</td>
                        <td className="p-4 align-top">{item.tipeJawaban}</td>
                        <td className="p-4 text-center align-top">{item.bobot}</td>
                        <td className="p-4 align-top">
                          <div className="flex justify-center items-center gap-2">
                            {canManage && (
                              <>
                                <button
                                  onClick={() => openModal(item)}
                                  className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition"
                                  title="Edit"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => openModal(item, true)}
                                  className="p-2 text-emerald-600 hover:bg-emerald-50 rounded-lg transition"
                                  title="Copy pertanyaan (duplikat pilihan & bobot)"
                                >
                                  <Copy className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => handleDelete(item.id)}
                                  className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition"
                                  title="Hapus"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Tambah/Edit Pertanyaan */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">
                {editingId ? "Edit" : "Tambah"} Pertanyaan
              </h3>
              <button onClick={closeModal} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Bagian</label>
                <select
                  value={formData.bagianId}
                  onChange={(e) => setFormData({ ...formData, bagianId: e.target.value })}
                  className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none bg-white"
                >
                  <option value="">— Tanpa Bagian —</option>
                  {bagianList.map((b) => (
                    <option key={b.id} value={b.id}>{b.nama}</option>
                  ))}
                </select>
                {bagianList.length === 0 && (
                  <p className="text-xs text-gray-500 mt-1">
                    Belum ada bagian. Klik &quot;Kelola Bagian&quot; untuk membuat bagian baru.
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Pertanyaan</label>
                <textarea
                  value={formData.pertanyaan}
                  onChange={(e) => setFormData({ ...formData, pertanyaan: e.target.value })}
                  className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none"
                  rows={3}
                  required
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Urutan</label>
                  <input
                    type="number"
                    value={formData.urutan}
                    onChange={(e) => setFormData({ ...formData, urutan: Number(e.target.value) || 1 })}
                    className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Tipe Jawaban</label>
                  <select
                    value={formData.tipeJawaban}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        tipeJawaban: e.target.value as FormState["tipeJawaban"],
                      })
                    }
                    className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none bg-white"
                    required
                  >
                    <option value="Jawaban Terbuka">Jawaban Terbuka</option>
                    <option value="Pilihan Ganda">Pilihan Ganda</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Bobot Pertanyaan
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={formData.bobot}
                    onChange={(e) => setFormData({ ...formData, bobot: e.target.value })}
                    className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none"
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Isi 0 bila pertanyaan tidak memiliki bobot (mis. Jenis Kelamin).
                  </p>
                </div>
              </div>
              <p className="text-xs text-gray-500 -mt-2">
                Bobot pertanyaan & bobot opsi hanya dihitung untuk Pilihan Ganda. Jawaban terbuka hanya ditampilkan sebagai catatan.
                Pertanyaan dengan bobot 0 tetap wajib dijawab, tapi tidak memengaruhi skor.
              </p>

              {formData.tipeJawaban === "Pilihan Ganda" && (
                <div className="p-4 border border-dashed rounded-lg space-y-3">
                  <label className="block text-sm font-medium text-gray-700">
                    Opsi Pilihan Ganda & Bobot
                  </label>
                  {formData.pilihan.map((p, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder={`Opsi ${index + 1}`}
                        value={p.teks}
                        onChange={(e) => {
                          const arr = [...formData.pilihan];
                          arr[index] = { ...arr[index], teks: e.target.value };
                          setFormData({ ...formData, pilihan: arr });
                        }}
                        className="flex-1 border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none"
                      />
                      <input
                        type="number"
                        min={0}
                        placeholder="Bobot"
                        value={p.bobot}
                        onChange={(e) => {
                          const arr = [...formData.pilihan];
                          arr[index] = { ...arr[index], bobot: e.target.value };
                          setFormData({ ...formData, pilihan: arr });
                        }}
                        className="w-24 border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (formData.pilihan.length <= 1) return;
                          setFormData({
                            ...formData,
                            pilihan: formData.pilihan.filter((_, i) => i !== index),
                          });
                        }}
                        className="p-2 text-red-500 hover:bg-red-50 rounded-lg"
                        disabled={formData.pilihan.length <= 1}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setFormData({
                        ...formData,
                        pilihan: [...formData.pilihan, { teks: "", bobot: "1" }],
                      })
                    }
                    className="text-sm text-[#581c87] font-medium flex items-center gap-1 hover:underline"
                  >
                    <Plus className="w-4 h-4" /> Tambah Opsi
                  </button>
                </div>
              )}

              <div className="pt-4 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-sm font-medium text-gray-700 rounded-lg hover:bg-gray-200"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="bg-[#581c87] text-white px-4 py-2 rounded-lg text-sm hover:bg-[#45156b] transition disabled:opacity-50"
                >
                  {isSubmitting ? "Menyimpan..." : "Simpan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Kelola Bagian */}
      {isBagianModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-xl overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <Layers className="w-5 h-5 text-[#581c87]" /> Kelola Bagian Survey
              </h3>
              <button onClick={closeBagianModal} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              {/* Daftar bagian */}
              {bagianList.length === 0 ? (
                <p className="text-sm text-gray-500 italic">Belum ada bagian.</p>
              ) : (
                <div className="space-y-2">
                  {bagianList.map((b, i) => {
                    const jumlah = pertanyaanList.filter((p) => p.bagianId === b.id).length;
                    return (
                      <div key={b.id} className="flex items-center gap-3 border rounded-lg p-3">
                        <span className="w-6 h-6 rounded-full bg-purple-100 text-[#581c87] text-xs font-bold flex items-center justify-center shrink-0">
                          {i + 1}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-gray-900 truncate">{b.nama}</p>
                          {b.deskripsi && (
                            <p className="text-xs text-gray-500 truncate">{b.deskripsi}</p>
                          )}
                          <p className="text-xs text-gray-400">{jumlah} pertanyaan</p>
                        </div>
                        <button
                          onClick={() => openBagianModal(b)}
                          className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg"
                          title="Edit bagian"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDeleteBagian(b)}
                          className="p-2 text-red-600 hover:bg-red-50 rounded-lg"
                          title="Hapus bagian"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Form tambah/edit bagian */}
              <form onSubmit={handleSubmitBagian} className="border-t pt-4 space-y-3">
                <p className="text-sm font-semibold text-gray-700">
                  {editingBagianId ? "Edit Bagian" : "Tambah Bagian Baru"}
                </p>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Nama Bagian</label>
                  <input
                    required
                    type="text"
                    value={bagianForm.nama}
                    onChange={(e) => setBagianForm({ ...bagianForm, nama: e.target.value })}
                    className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-sm"
                    placeholder="Contoh: KEPUASAN TERHADAP PROGRAM PENDIDIKAN"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Deskripsi <span className="text-gray-400 font-normal">(opsional)</span>
                  </label>
                  <textarea
                    rows={2}
                    value={bagianForm.deskripsi}
                    onChange={(e) => setBagianForm({ ...bagianForm, deskripsi: e.target.value })}
                    className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  {editingBagianId && (
                    <button
                      type="button"
                      onClick={closeBagianModal}
                      className="px-4 py-2 text-sm font-medium text-gray-700 rounded-lg hover:bg-gray-200"
                    >
                      Batal Edit
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="bg-[#581c87] text-white px-4 py-2 rounded-lg text-sm hover:bg-[#45156b] transition disabled:opacity-50 flex items-center gap-1"
                  >
                    <Plus className="w-4 h-4" /> {editingBagianId ? "Simpan Perubahan" : "Tambah Bagian"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}