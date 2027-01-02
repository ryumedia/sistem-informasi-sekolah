"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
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
  serverTimestamp,
  Timestamp,
  limit,
} from "firebase/firestore";
import { useUser } from "@/contexts/UserContext";
import { normalizeRole } from "@/lib/roles";
import { DEFAULT_PAGE_SIZE, MASTER_MAX } from "@/lib/firestoreQuery";
import {
  Pendataan,
  PendataanTarget,
  PendataanStatus,
  PendataanRole,
  PendataanOrang,
  S_SEMUA_CABANG,
  S_SEMUA_KELAS,
  TANPA_KELAS,
  getPendataanStatusLabel,
  getStatusBadgeClass,
  getTargetLabel,
  isPendataanAdmin,
  bolehLihatHasilPendataan,
  normalizePendataanRole,
} from "@/lib/pendataan";
import {
  Plus,
  Pencil,
  Trash2,
  X,
  Loader2,
  ClipboardList,
  BarChart3,
  Settings2,
  Search,
  Users,
  Check,
} from "lucide-react";
import { format } from "date-fns";
import { id as localeId } from "date-fns/locale";

interface CabangOption {
  id: string;
  nama: string;
}

interface KelasOption {
  id: string;
  namaKelas: string;
  cabang: string;
}

interface FormState {
  judul: string;
  deskripsi: string;
  status: PendataanStatus;
  tanggalMulai: string; // yyyy-MM-dd
  tanggalSelesai: string;
  audiens: "semua_user" | "role";
  role: PendataanRole;
  cabang: string; // nama cabang atau S_SEMUA_CABANG
  kelas: string; // nama kelas, TANPA_KELAS, atau S_SEMUA_KELAS
  /** Hanya beberapa orang pilihan (guru/siswa tertentu) */
  pilihOrang: boolean;
  orangIds: string[];
}

function toDateInput(v: unknown): string {
  if (!v) return "";
  const d =
    typeof v === "object" && v !== null && "toDate" in v
      ? (v as { toDate: () => Date }).toDate()
      : new Date(v as string | number | Date);
  if (!d || isNaN(d.getTime())) return "";
  return format(d, "yyyy-MM-dd");
}

export default function AdminPendataanPage() {
  const { userData } = useUser();
  const [pendataanList, setPendataanList] = useState<Pendataan[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<FormState>({
    judul: "",
    deskripsi: "",
    status: "draf",
    tanggalMulai: "",
    tanggalSelesai: "",
    audiens: "semua_user",
    role: "Guru",
    cabang: S_SEMUA_CABANG,
    kelas: S_SEMUA_KELAS,
    pilihOrang: false,
    orangIds: [],
  });

  const [masterLoading, setMasterLoading] = useState(false);
  const [cabangList, setCabangList] = useState<CabangOption[]>([]);
  const [kelasList, setKelasList] = useState<KelasOption[]>([]);
  // Daftar calon orang (dimuat saat "beberapa orang" dipilih)
  const [orangList, setOrangList] = useState<PendataanOrang[]>([]);
  const [orangLoading, setOrangLoading] = useState(false);
  const [orangSearch, setOrangSearch] = useState("");

  const role = normalizeRole(userData?.role);
  const canManage = isPendataanAdmin({ role });
  const viewer = useMemo(
    () => ({
      id: userData?.id as string | undefined,
      nama: userData?.nama as string | undefined,
      role: userData?.role as string | undefined,
      cabang: userData?.cabang as string | undefined,
      email: userData?.email as string | undefined,
    }),
    [userData]
  );

  const fetchPendataan = useCallback(async () => {
    setLoading(true);
    try {
      const q = query(
        collection(db, "pendataan"),
        orderBy("createdAt", "desc"),
        limit(DEFAULT_PAGE_SIZE)
      );
      const snap = await getDocs(q);
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Pendataan));
      // Filter berdasarkan hak lihat: Admin/Direktur semua; KS sesuai aturan
      const visible = all.filter((s) => bolehLihatHasilPendataan(s, viewer));
      setPendataanList(visible);
    } catch (error) {
      console.error("Error fetching pendataan:", error);
      alert("Gagal memuat data pendataan.");
    } finally {
      setLoading(false);
    }
  }, [viewer]);

  useEffect(() => {
    fetchPendataan();
  }, [fetchPendataan]);

  const fetchMaster = async () => {
    setMasterLoading(true);
    try {
      const [cabangSnap, kelasSnap] = await Promise.all([
        getDocs(query(collection(db, "cabang"), orderBy("nama", "asc"), limit(MASTER_MAX))),
        getDocs(query(collection(db, "kelas"), orderBy("namaKelas", "asc"), limit(MASTER_MAX))),
      ]);
      setCabangList(
        cabangSnap.docs
          .map((d) => ({ id: d.id, nama: d.data().nama }))
          .filter((c): c is CabangOption => !!c.nama)
      );
      setKelasList(
        kelasSnap.docs.map((d) => ({
          id: d.id,
          namaKelas: d.data().namaKelas,
          cabang: d.data().cabang,
        }))
      );
    } catch (error) {
      console.error("Error fetching master:", error);
    } finally {
      setMasterLoading(false);
    }
  };

  // Muat daftar guru / siswa untuk pilihan "beberapa orang"
  const fetchOrang = useCallback(async (roleTarget: PendataanRole) => {
    if (roleTarget === "Kepala Sekolah") {
      setOrangList([]);
      return;
    }
    setOrangLoading(true);
    try {
      const col = roleTarget === "Siswa" ? "siswa" : "guru";
      const snap = await getDocs(
        query(collection(db, col), orderBy("nama", "asc"), limit(MASTER_MAX))
      );
      const list: PendataanOrang[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            nama: (data.nama as string) || "(Tanpa Nama)",
            role: (data.role as string) || roleTarget,
            cabang: (data.cabang as string) || "",
            kelas: (data.kelas as string) || "",
            email: (data.email as string) || "",
            status: (data.status as string) || "",
          };
        })
        .filter((o) => {
          if (roleTarget === "Guru") return normalizePendataanRole(o.role) === "Guru";
          // Siswa: hanya yang statusnya "Aktif" yang ditampilkan
          return normalizePendataanRole(o.role) === "Siswa" && o.status === "Aktif";
        });
      setOrangList(list);
    } catch (error) {
      console.error("Error fetching orang:", error);
      alert("Gagal memuat daftar guru/siswa.");
    } finally {
      setOrangLoading(false);
    }
  }, []);

  const openModal = (item: Pendataan | null = null) => {
    if (item) {
      setEditingId(item.id);
      const t = item.target || { audiens: "semua_user" as const };
      setFormData({
        judul: item.judul || "",
        deskripsi: item.deskripsi || "",
        status: item.status || "draf",
        tanggalMulai: toDateInput(item.tanggalMulai),
        tanggalSelesai: toDateInput(item.tanggalSelesai),
        audiens: t.audiens === "role" ? "role" : "semua_user",
        role: t.role || "Guru",
        cabang: t.cabang || S_SEMUA_CABANG,
        kelas: t.kelas || S_SEMUA_KELAS,
        pilihOrang: !!(t.orangIds && t.orangIds.length > 0),
        orangIds: t.orangIds || [],
      });
    } else {
      setEditingId(null);
      setFormData({
        judul: "",
        deskripsi: "",
        status: "draf",
        tanggalMulai: format(new Date(), "yyyy-MM-dd"),
        tanggalSelesai: "",
        audiens: "semua_user",
        role: "Guru",
        cabang: S_SEMUA_CABANG,
        kelas: S_SEMUA_KELAS,
        pilihOrang: false,
        orangIds: [],
      });
    }
    setOrangSearch("");
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingId(null);
  };

  const handleOpenAdd = () => {
    openModal(null);
    fetchMaster();
  };

  const handleOpenEdit = (item: Pendataan) => {
    openModal(item);
    fetchMaster();
    if (item.target?.audiens === "role" && item.target.orangIds?.length) {
      fetchOrang(item.target.role || "Guru");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return alert("Hanya Admin yang dapat mengubah pendataan.");
    if (!formData.judul.trim()) return alert("Judul pendataan wajib diisi.");
    if (formData.status === "aktif") {
      if (!formData.tanggalMulai) return alert("Tanggal mulai wajib diisi untuk pendataan aktif.");
      if (!formData.tanggalSelesai) return alert("Tanggal selesai wajib diisi untuk pendataan aktif.");
    }
    if (formData.tanggalMulai && formData.tanggalSelesai && formData.tanggalSelesai < formData.tanggalMulai) {
      return alert("Tanggal selesai harus setelah tanggal mulai.");
    }
    if (formData.audiens === "role" && formData.pilihOrang && formData.orangIds.length === 0) {
      return alert("Pilih minimal satu orang yang menjadi target pendataan.");
    }

    // Susun target
    const orangIds = formData.pilihOrang ? formData.orangIds : [];
    let target: PendataanTarget;
    if (formData.audiens === "semua_user") {
      target = { audiens: "semua_user" };
    } else if (formData.role === "Kepala Sekolah") {
      // KS selalu semua cabang
      target = { audiens: "role", role: "Kepala Sekolah" };
    } else if (formData.role === "Siswa") {
      target = {
        audiens: "role",
        role: "Siswa",
        cabang: formData.cabang || S_SEMUA_CABANG,
        kelas: formData.kelas || S_SEMUA_KELAS,
      };
    } else {
      target = {
        audiens: "role",
        role: "Guru",
        cabang: formData.cabang || S_SEMUA_CABANG,
      };
    }
    if (orangIds.length > 0) {
      target.orangIds = orangIds;
      target.jumlahOrang = orangIds.length;
    }

    const payload = {
      judul: formData.judul.trim(),
      deskripsi: formData.deskripsi.trim(),
      status: formData.status,
      tanggalMulai: formData.tanggalMulai ? Timestamp.fromDate(new Date(formData.tanggalMulai)) : null,
      tanggalSelesai: formData.tanggalSelesai ? Timestamp.fromDate(new Date(formData.tanggalSelesai)) : null,
      // anonim tidak dipakai pada pendataan: admin/peserta selalu tercatat namanya
      anonim: false,
      target,
    };

    setIsSaving(true);
    try {
      if (editingId) {
        await updateDoc(doc(db, "pendataan", editingId), { ...payload, updatedAt: serverTimestamp() });
        alert("Pendataan berhasil diperbarui.");
      } else {
        await addDoc(collection(db, "pendataan"), {
          ...payload,
          createdAt: serverTimestamp(),
          createdBy: userData?.nama || userData?.email || "",
        });
        alert("Pendataan berhasil ditambahkan.");
      }
      closeModal();
      fetchPendataan();
    } catch (error) {
      console.error("Error saving pendataan:", error);
      alert("Gagal menyimpan pendataan.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (item: Pendataan) => {
    if (!canManage) return alert("Hanya Admin yang dapat menghapus pendataan.");
    if (
      !confirm(
        `Yakin ingin menghapus pendataan "${item.judul}"?\nPertanyaan & jawaban terkait juga perlu dihapus manual bila ada.`
      )
    )
      return;
    try {
      await deleteDoc(doc(db, "pendataan", item.id));
      setPendataanList((prev) => prev.filter((s) => s.id !== item.id));
      alert("Pendataan berhasil dihapus.");
    } catch (error) {
      console.error("Error deleting pendataan:", error);
      alert("Gagal menghapus pendataan.");
    }
  };

  const filtered = pendataanList.filter((s) =>
    (s.judul || "").toLowerCase().includes(searchTerm.toLowerCase())
  );

  // Filter kelas berdasarkan cabang yang dipilih (bila siswa)
  const kelasOptions = useMemo(() => {
    if (!formData.cabang || formData.cabang === S_SEMUA_CABANG) {
      const seen = new Set<string>();
      return kelasList.filter((k) => {
        if (seen.has(k.namaKelas)) return false;
        seen.add(k.namaKelas);
        return true;
      });
    }
    return kelasList.filter((k) => k.cabang === formData.cabang);
  }, [kelasList, formData.cabang]);

  // Calon orang yang relevan dengan filter cabang & kelas
  const orangTersaring = useMemo(() => {
    const kw = orangSearch.trim().toLowerCase();
    return orangList.filter((o) => {
      if (formData.cabang && formData.cabang !== S_SEMUA_CABANG && o.cabang !== formData.cabang) {
        return false;
      }
      if (formData.role === "Siswa" && formData.kelas) {
        const kosong = (v?: string) => !v || !v.trim() || v.trim() === "-";
        if (formData.kelas === TANPA_KELAS) {
          if (!kosong(o.kelas)) return false;
        } else if (formData.kelas !== S_SEMUA_KELAS && o.kelas !== formData.kelas) {
          return false;
        }
      }
      if (kw) {
        const hay = `${o.nama} ${o.email || ""} ${o.cabang || ""} ${o.kelas || ""}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [orangList, orangSearch, formData.cabang, formData.kelas, formData.role]);

  const toggleOrang = (id: string) => {
    setFormData((prev) => ({
      ...prev,
      orangIds: prev.orangIds.includes(id)
        ? prev.orangIds.filter((x) => x !== id)
        : [...prev.orangIds, id],
    }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Pendataan</h1>
          <p className="text-gray-500 text-sm">
            Kelola pendataan data (tanpa skor & bobot) dan lihat hasil rekap.
          </p>
        </div>
        {canManage && (
          <button
            onClick={handleOpenAdd}
            className="bg-[#581c87] text-white px-4 py-2 rounded-lg hover:bg-[#45156b] transition flex items-center gap-2 shadow-lg shadow-purple-200"
          >
            <Plus className="w-4 h-4" /> Tambah Pendataan
          </button>
        )}
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <input
          type="text"
          placeholder="Cari judul pendataan..."
          className="w-full pl-10 pr-4 py-2 border rounded-lg focus:ring-2 focus:ring-[#581c87] outline-none text-sm"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4 w-12 text-center">No</th>
                <th className="p-4">Judul Pendataan</th>
                <th className="p-4">Target</th>
                <th className="p-4">Periode</th>
                <th className="p-4 text-center">Status</th>
                <th className="p-4 w-40 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center">
                    <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#581c87]" />
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-gray-500 italic">
                    {searchTerm ? "Tidak ada pendataan yang cocok." : "Belum ada pendataan."}
                  </td>
                </tr>
              ) : (
                filtered.map((s, i) => {
                  const st = getPendataanStatusLabel(s);
                  const mulai = s.tanggalMulai && "toDate" in (s.tanggalMulai as object) ? (s.tanggalMulai as Timestamp).toDate() : null;
                  const selesai = s.tanggalSelesai && "toDate" in (s.tanggalSelesai as object) ? (s.tanggalSelesai as Timestamp).toDate() : null;
                  return (
                    <tr key={s.id} className="hover:bg-gray-50">
                      <td className="p-4 text-center align-top">{i + 1}</td>
                      <td className="p-4 align-top">
                        <div className="font-medium text-gray-900">{s.judul}</div>
                        {s.deskripsi && (
                          <div className="text-xs text-gray-500 mt-0.5 line-clamp-2">{s.deskripsi}</div>
                        )}
                      </td>
                      <td className="p-4 align-top text-xs text-gray-600">{getTargetLabel(s.target)}</td>
                      <td className="p-4 align-top text-xs text-gray-600">
                        {mulai ? format(mulai, "d MMM yyyy", { locale: localeId }) : "-"} s/d{" "}
                        {selesai ? format(selesai, "d MMM yyyy", { locale: localeId }) : "-"}
                      </td>
                      <td className="p-4 text-center align-top">
                        <span className={`px-2 py-1 text-xs font-medium rounded-full ${getStatusBadgeClass(st)}`}>
                          {st}
                        </span>
                      </td>
                      <td className="p-4 align-top">
                        <div className="flex justify-center items-center gap-1">
                          <Link
                            href={`/admin/pendataan/${s.id}/hasil`}
                            className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition"
                            title="Lihat Hasil"
                          >
                            <BarChart3 className="w-4 h-4" />
                          </Link>
                          {canManage && (
                            <>
                              <Link
                                href={`/admin/pendataan/${s.id}`}
                                className="p-2 text-purple-600 hover:bg-purple-50 rounded-lg transition"
                                title="Kelola Pertanyaan"
                              >
                                <ClipboardList className="w-4 h-4" />
                              </Link>
                              <button
                                onClick={() => handleOpenEdit(s)}
                                className="p-2 text-orange-600 hover:bg-orange-50 rounded-lg transition"
                                title="Edit Pendataan"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleDelete(s)}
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
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Tambah/Edit */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50 rounded-t-xl">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <Settings2 className="w-4 h-4" /> {editingId ? "Edit Pendataan" : "Tambah Pendataan"}
              </h3>
              <button onClick={closeModal} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Judul Pendataan</label>
                <input
                  type="text"
                  required
                  className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  placeholder="Contoh: Pendataan Data Siswa"
                  value={formData.judul}
                  onChange={(e) => setFormData({ ...formData, judul: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Deskripsi</label>
                <textarea
                  rows={2}
                  className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  placeholder="Deskripsi singkat pendataan (opsional)"
                  value={formData.deskripsi}
                  onChange={(e) => setFormData({ ...formData, deskripsi: e.target.value })}
                />
              </div>

              {/* Periode */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Tanggal Mulai</label>
                  <input
                    type="date"
                    className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900 bg-white"
                    value={formData.tanggalMulai}
                    onChange={(e) => setFormData({ ...formData, tanggalMulai: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Tanggal Selesai</label>
                  <input
                    type="date"
                    className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900 bg-white"
                    value={formData.tanggalSelesai}
                    onChange={(e) => setFormData({ ...formData, tanggalSelesai: e.target.value })}
                  />
                </div>
              </div>

              {/* Status */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                <select
                  className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value as PendataanStatus })}
                >
                  <option value="draf">Draf (belum dibuka)</option>
                  <option value="aktif">Aktif (bisa diisi sesuai periode)</option>
                  <option value="ditutup">Ditutup</option>
                </select>
              </div>

              {/* Target */}
              <div className="border-t border-gray-100 pt-4 space-y-4">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Target Responden</p>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Ditujukan Untuk</label>
                  <div className="flex items-center gap-5">
                    <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                      <input
                        type="radio"
                        name="audiens"
                        checked={formData.audiens === "semua_user"}
                        onChange={() => setFormData({ ...formData, audiens: "semua_user", pilihOrang: false, orangIds: [] })}
                        className="w-4 h-4 accent-[#581c87]"
                      />
                      Semua User
                    </label>
                    <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                      <input
                        type="radio"
                        name="audiens"
                        checked={formData.audiens === "role"}
                        onChange={() => setFormData({ ...formData, audiens: "role" })}
                        className="w-4 h-4 accent-[#581c87]"
                      />
                      Role Tertentu
                    </label>
                  </div>
                </div>

                {formData.audiens === "role" && (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Role</label>
                      <select
                        className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                        value={formData.role}
                        onChange={(e) => {
                          const newRole = e.target.value as PendataanRole;
                          setFormData({
                            ...formData,
                            role: newRole,
                            cabang: S_SEMUA_CABANG,
                            kelas: S_SEMUA_KELAS,
                            pilihOrang: newRole === "Kepala Sekolah" ? false : formData.pilihOrang,
                            orangIds: [],
                          });
                          setOrangList([]);
                          setOrangSearch("");
                          if (newRole !== "Kepala Sekolah" && formData.pilihOrang) {
                            fetchOrang(newRole);
                          }
                        }}
                      >
                        <option value="Kepala Sekolah">Kepala Sekolah (semua cabang)</option>
                        <option value="Guru">Guru</option>
                        <option value="Siswa">Siswa</option>
                      </select>
                      {formData.role === "Kepala Sekolah" && (
                        <p className="text-xs text-gray-500 mt-1">
                          Target Kepala Sekolah selalu mencakup semua cabang.
                        </p>
                      )}
                    </div>

                    {/* Cabang — untuk Guru/Siswa */}
                    {formData.role !== "Kepala Sekolah" && (
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Cabang</label>
                        {masterLoading ? (
                          <div className="text-xs text-gray-500">Memuat cabang...</div>
                        ) : (
                          <select
                            className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                            value={formData.cabang}
                            onChange={(e) =>
                              setFormData({ ...formData, cabang: e.target.value, kelas: S_SEMUA_KELAS })
                            }
                          >
                            <option value={S_SEMUA_CABANG}>Semua Cabang</option>
                            {cabangList.map((c) => (
                              <option key={c.id} value={c.nama}>
                                {c.nama}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}

                    {/* Kelas — hanya untuk Siswa */}
                    {formData.role === "Siswa" && (
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Pilih Kelas</label>
                        {masterLoading ? (
                          <div className="text-xs text-gray-500">Memuat kelas...</div>
                        ) : (
                          <select
                            className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                            value={formData.kelas}
                            onChange={(e) => setFormData({ ...formData, kelas: e.target.value })}
                          >
                            <option value={S_SEMUA_KELAS}>Semua Kelas</option>
                            <option value={TANPA_KELAS}>Tanpa Kelas</option>
                            {kelasOptions.map((k) => (
                              <option key={k.id} value={k.namaKelas}>
                                {k.namaKelas}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}

                    {/* Pilih beberapa orang tertentu */}
                    {formData.role !== "Kepala Sekolah" && (
                      <div className="border border-dashed border-purple-200 rounded-lg p-3 space-y-2">
                        <div className="flex items-start gap-2">
                          <input
                            id="pilihOrang"
                            type="checkbox"
                            checked={formData.pilihOrang}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setFormData({ ...formData, pilihOrang: checked, orangIds: [] });
                              if (checked) {
                                fetchOrang(formData.role);
                              }
                            }}
                            className="mt-0.5 w-4 h-4 accent-[#581c87]"
                          />
                          <label htmlFor="pilihOrang" className="text-sm text-gray-700 cursor-pointer">
                            Hanya untuk beberapa {formData.role === "Siswa" ? "siswa" : "guru"} tertentu
                            <span className="block text-xs text-gray-500">
                              Bila tidak dicentang, semua {formData.role === "Siswa" ? "siswa" : "guru"} sesuai filter
                              cabang/kelas di atas yang dituju.
                            </span>
                          </label>
                        </div>

                        {formData.pilihOrang && (
                          <div className="space-y-2">
                            <div className="relative">
                              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                              <input
                                type="text"
                                placeholder={`Cari nama ${formData.role === "Siswa" ? "siswa" : "guru"}...`}
                                value={orangSearch}
                                onChange={(e) => setOrangSearch(e.target.value)}
                                className="w-full pl-10 pr-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                              />
                            </div>
                            <div className="flex items-center justify-between text-xs text-gray-500">
                              <span>
                                Terpilih: <span className="font-semibold text-[#581c87]">{formData.orangIds.length}</span>{" "}
                                orang
                              </span>
                              {formData.orangIds.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setFormData({ ...formData, orangIds: [] })}
                                  className="text-xs text-purple-700 hover:underline"
                                >
                                  Kosongkan pilihan
                                </button>
                              )}
                            </div>
                            <div className="max-h-56 overflow-y-auto border rounded-lg divide-y divide-gray-100">
                              {orangLoading ? (
                                <div className="p-4 text-center text-xs text-gray-500">
                                  <Loader2 className="w-4 h-4 animate-spin mx-auto text-[#581c87]" />
                                </div>
                              ) : orangTersaring.length === 0 ? (
                                <div className="p-4 text-center text-xs text-gray-500 italic">
                                  Tidak ada data yang cocok dengan filter.
                                </div>
                              ) : (
                                orangTersaring.map((o) => {
                                  const checked = formData.orangIds.includes(o.id);
                                  return (
                                    <label
                                      key={o.id}
                                      className={`flex items-center gap-3 p-2.5 cursor-pointer hover:bg-gray-50 ${checked ? "bg-purple-50" : ""
                                        }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggleOrang(o.id)}
                                        className="w-4 h-4 accent-[#581c87]"
                                      />
                                      <div className="min-w-0 flex-1">
                                        <p className="text-sm text-gray-900 truncate">{o.nama}</p>
                                        <p className="text-[11px] text-gray-500 truncate">
                                          {[o.cabang, o.kelas].filter(Boolean).join(" • ") || o.email || "-"}
                                        </p>
                                      </div>
                                      {checked && <Check className="w-4 h-4 text-[#581c87] shrink-0" />}
                                    </label>
                                  );
                                })
                              )}
                            </div>
                            {formData.orangIds.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {formData.orangIds.map((id) => {
                                  const o = orangList.find((x) => x.id === id);
                                  return (
                                    <span
                                      key={id}
                                      className="inline-flex items-center gap-1 bg-purple-100 text-[#581c87] text-xs px-2 py-0.5 rounded-full"
                                    >
                                      <Users className="w-3 h-3" />
                                      {o?.nama || id}
                                      <button
                                        type="button"
                                        onClick={() => toggleOrang(id)}
                                        className="hover:text-red-600"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

              </div>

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
                  disabled={isSaving}
                  className="bg-[#581c87] text-white px-4 py-2 rounded-lg text-sm hover:bg-[#45156b] transition disabled:opacity-50"
                >
                  {isSaving ? "Menyimpan..." : "Simpan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
