// src/app/admin/pengaturan/keuangan/page.tsx
"use client";

import { useState, useEffect, useMemo } from "react";
import { db } from "@/lib/firebase";
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  orderBy,
  limit,
} from "firebase/firestore";
import { Plus, X, Pencil, Trash2 } from "lucide-react";
import { MASTER_MAX } from "@/lib/firestoreQuery";
import {
  buildNamaNomenklatur,
  normalizeKode,
} from "@/lib/keuanganNomenklatur";

interface KodeKeuangan {
  id: string;
  kode: string;
  nama: string;
  urutan?: number;
}

interface GrupKeuangan {
  id: string;
  kode: string;
  nama: string;
  kodeInduk: string;
  urutan?: number;
}

interface Nomenklatur {
  id: string;
  nama: string;
  kategori: string;
  // Field baru (opsional untuk data lama yang belum punya struktur)
  kode?: string;
  grup?: string;
  kodeInduk?: string;
  nomorAkun?: string;
  namaItem?: string;
}

type TabKey = "nomenklatur" | "grup" | "kode";

const KATEGORI_LIST = ["Pemasukan", "Pengeluaran"];

export default function PengaturanKeuanganPage() {
  const [activeTab, setActiveTab] = useState<TabKey>("nomenklatur");

  const [kodeList, setKodeList] = useState<KodeKeuangan[]>([]);
  const [grupList, setGrupList] = useState<GrupKeuangan[]>([]);
  const [nomenList, setNomenList] = useState<Nomenklatur[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [nomenSnap, grupSnap, kodeSnap] = await Promise.all([
        getDocs(query(collection(db, "nomenklatur_keuangan"), orderBy("nama", "asc"), limit(MASTER_MAX))),
        getDocs(query(collection(db, "grup_keuangan"), orderBy("kodeInduk", "asc"), limit(MASTER_MAX))),
        getDocs(query(collection(db, "kode_keuangan"), orderBy("kode", "asc"), limit(MASTER_MAX))),
      ]);

      setNomenList(
        nomenSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Nomenklatur, "id">) }))
          .sort((a, b) => a.nama.localeCompare(b.nama))
      );

      setGrupList(
        grupSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<GrupKeuangan, "id">) }))
          .sort((a, b) =>
            `${a.kodeInduk}-${a.kode}`.localeCompare(`${b.kodeInduk}-${b.kode}`, undefined, { numeric: true })
          )
      );

      setKodeList(
        kodeSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<KodeKeuangan, "id">) }))
          .sort((a, b) => a.kode.localeCompare(b.kode))
      );
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  // === Modal state ===
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    kodeInduk: "",
    grup: "",
    nomorAkun: "",
    namaItem: "",
    kategori: "Pengeluaran",
  });

  const openTambah = () => {
    setEditId(null);
    setFormData({
      kodeInduk: kodeList[0]?.kode || "",
      grup: "",
      nomorAkun: "",
      namaItem: "",
      kategori: "Pengeluaran",
    });
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditId(null);
    setFormData({ kodeInduk: "", grup: "", nomorAkun: "", namaItem: "", kategori: "Pengeluaran" });
  };

  const previewNama = useMemo(() => {
    const { kodeInduk, grup, nomorAkun, namaItem } = formData;
    if (!kodeInduk || !grup || !nomorAkun || !namaItem) return "";
    return buildNamaNomenklatur(kodeInduk, grup, nomorAkun, namaItem);
  }, [formData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.kodeInduk || !formData.grup || !formData.nomorAkun || !formData.namaItem) {
      alert("Kode, Grup, Nomor Akun, dan Nama Item wajib diisi.");
      return;
    }

    const kode = normalizeKode(formData.kodeInduk);
    const grup = formData.grup.trim();
    const nomorAkun = formData.nomorAkun.trim();
    const namaItem = formData.namaItem.trim();
    const nama = buildNamaNomenklatur(kode, grup, nomorAkun, namaItem);

    // Cek duplikat nama lengkap
    const duplikat = nomenList.some(
      (n) => n.id !== editId && n.nama === nama
    );
    if (duplikat) {
      alert(`Nomenklatur "${nama}" sudah ada.`);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        nama,
        kategori: formData.kategori,
        kode,
        grup,
        kodeInduk: kode,
        nomorAkun,
        namaItem,
      };

      if (editId) {
        await updateDoc(doc(db, "nomenklatur_keuangan", editId), payload);
        alert("Data berhasil diperbarui!");
      } else {
        await addDoc(collection(db, "nomenklatur_keuangan"), {
          ...payload,
          createdAt: new Date(),
        });
        alert("Data berhasil ditambahkan!");
      }
      closeModal();
      fetchAll();
    } catch (error) {
      console.error("Error saving:", error);
      alert("Gagal menyimpan data.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleEdit = (item: Nomenklatur) => {
    setEditId(item.id);
    setFormData({
      kodeInduk: item.kode || item.kodeInduk || "",
      grup: item.grup || "",
      nomorAkun: item.nomorAkun || "",
      namaItem: item.namaItem || "",
      kategori: item.kategori || "Pengeluaran",
    });
    setIsModalOpen(true);
  };

  // === CRUD Grup ===
  const [isGrupModalOpen, setIsGrupModalOpen] = useState(false);
  const [editGrupId, setEditGrupId] = useState<string | null>(null);
  const [grupForm, setGrupForm] = useState({ kodeInduk: "", kode: "", nama: "" });

  const openTambahGrup = () => {
    setEditGrupId(null);
    setGrupForm({ kodeInduk: kodeList[0]?.kode || "", kode: "", nama: "" });
    setIsGrupModalOpen(true);
  };

  const closeGrupModal = () => {
    setIsGrupModalOpen(false);
    setEditGrupId(null);
    setGrupForm({ kodeInduk: "", kode: "", nama: "" });
  };

  const handleEditGrup = (g: GrupKeuangan) => {
    setEditGrupId(g.id);
    setGrupForm({ kodeInduk: g.kodeInduk || "", kode: g.kode, nama: g.nama });
    setIsGrupModalOpen(true);
  };

  const handleSubmitGrup = async (e: React.FormEvent) => {
    e.preventDefault();
    const kodeInduk = normalizeKode(grupForm.kodeInduk);
    const kode = grupForm.kode.trim();
    const nama = grupForm.nama.trim();
    if (!kodeInduk || !kode || !nama) {
      alert("Kode, Kode Grup, dan Nama Grup wajib diisi.");
      return;
    }

    // Kunci unik = kodeInduk + kode (O-4 dan C-4 boleh sama)
    const duplikat = grupList.some(
      (g) => g.id !== editGrupId && g.kodeInduk === kodeInduk && g.kode === kode
    );
    if (duplikat) {
      alert(`Grup ${kodeInduk}-${kode} sudah ada.`);
      return;
    }

    setSubmitting(true);
    try {
      if (editGrupId) {
        await updateDoc(doc(db, "grup_keuangan", editGrupId), { kodeInduk, kode, nama });
        alert("Grup berhasil diperbarui!");
      } else {
        await addDoc(collection(db, "grup_keuangan"), {
          kodeInduk,
          kode,
          nama,
          createdAt: new Date(),
        });
        alert("Grup berhasil ditambahkan!");
      }
      closeGrupModal();
      fetchAll();
    } catch (error) {
      console.error("Error saving grup:", error);
      alert("Gagal menyimpan grup.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteGrup = async (g: GrupKeuangan) => {
    // Tolak hapus jika masih dipakai nomenklatur
    const dipakai = nomenList.some(
      (n) => (n.kode || n.kodeInduk) === g.kodeInduk && n.grup === g.kode
    );
    if (dipakai) {
      alert("Grup tidak bisa dihapus karena masih dipakai oleh nomenklatur.");
      return;
    }
    if (!confirm(`Yakin ingin menghapus grup ${g.kodeInduk}-${g.kode} ${g.nama}?`)) return;
    try {
      await deleteDoc(doc(db, "grup_keuangan", g.id));
      fetchAll();
    } catch (error) {
      console.error("Error deleting grup:", error);
      alert("Gagal menghapus grup.");
    }
  };

  // === CRUD Kode ===
  const [isKodeModalOpen, setIsKodeModalOpen] = useState(false);
  const [editKodeId, setEditKodeId] = useState<string | null>(null);
  const [kodeForm, setKodeForm] = useState({ kode: "", nama: "" });

  const openTambahKode = () => {
    setEditKodeId(null);
    setKodeForm({ kode: "", nama: "" });
    setIsKodeModalOpen(true);
  };

  const closeKodeModal = () => {
    setIsKodeModalOpen(false);
    setEditKodeId(null);
    setKodeForm({ kode: "", nama: "" });
  };

  const handleEditKode = (k: KodeKeuangan) => {
    setEditKodeId(k.id);
    setKodeForm({ kode: k.kode, nama: k.nama });
    setIsKodeModalOpen(true);
  };

  const handleSubmitKode = async (e: React.FormEvent) => {
    e.preventDefault();
    const kode = normalizeKode(kodeForm.kode);
    const nama = kodeForm.nama.trim();
    if (!kode || !nama) {
      alert("Kode dan Nama wajib diisi.");
      return;
    }
    const duplikat = kodeList.some((k) => k.id !== editKodeId && k.kode === kode);
    if (duplikat) {
      alert(`Kode "${kode}" sudah ada.`);
      return;
    }
    setSubmitting(true);
    try {
      if (editKodeId) {
        await updateDoc(doc(db, "kode_keuangan", editKodeId), { kode, nama });
        alert("Kode berhasil diperbarui!");
      } else {
        await addDoc(collection(db, "kode_keuangan"), {
          kode,
          nama,
          createdAt: new Date(),
        });
        alert("Kode berhasil ditambahkan!");
      }
      closeKodeModal();
      fetchAll();
    } catch (error) {
      console.error("Error saving kode:", error);
      alert("Gagal menyimpan kode.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteKode = async (k: KodeKeuangan) => {
    const dipakaiGrup = grupList.some((g) => g.kodeInduk === k.kode);
    const dipakaiNomen = nomenList.some((n) => (n.kode || n.kodeInduk) === k.kode);
    if (dipakaiGrup || dipakaiNomen) {
      alert("Kode tidak bisa dihapus karena masih dipakai oleh grup / nomenklatur.");
      return;
    }
    if (!confirm(`Yakin ingin menghapus kode "${k.kode}" (${k.nama})?`)) return;
    try {
      await deleteDoc(doc(db, "kode_keuangan", k.id));
      fetchAll();
    } catch (error) {
      console.error("Error deleting kode:", error);
      alert("Gagal menghapus kode.");
    }
  };

  const handleDeleteNomen = async (item: Nomenklatur) => {
    if (!confirm(`Yakin ingin menghapus nomenklatur "${item.nama}"?`)) return;
    try {
      await deleteDoc(doc(db, "nomenklatur_keuangan", item.id));
      fetchAll();
    } catch (error) {
      console.error("Error deleting:", error);
      alert("Gagal menghapus data.");
    }
  };

  // Label grup untuk ditampilkan di tabel nomenklatur
  const grupMap = useMemo(() => {
    const map: Record<string, GrupKeuangan> = {};
    grupList.forEach((g) => {
      map[`${g.kodeInduk}|${g.kode}`] = g;
    });
    return map;
  }, [grupList]);

  // Grup yang tersedia untuk kode yang dipilih pada form nomenklatur
  const grupOptions = useMemo(() => {
    return grupList.filter((g) => g.kodeInduk === normalizeKode(formData.kodeInduk));
  }, [grupList, formData.kodeInduk]);

  // Daftar kode yang sudah dipakai (untuk pilihan kode pada form)
  const kodeOptions = useMemo(() => {
    const seen = new Map<string, string>();
    kodeList.forEach((k) => seen.set(k.kode, k.nama));
    // fallback: kode yang muncul di nomenklatur lama
    nomenList.forEach((n) => {
      const k = n.kode || n.kodeInduk;
      if (k && !seen.has(k)) seen.set(k, "");
    });
    return Array.from(seen.entries()).map(([kode, nama]) => ({ kode, nama }));
  }, [kodeList, nomenList]);

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-gray-800">Pengaturan Keuangan</h1>
        {activeTab === "nomenklatur" && (
          <button
            onClick={openTambah}
            className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition"
          >
            <Plus className="w-4 h-4" /> Tambah Nomenklatur
          </button>
        )}
        {activeTab === "grup" && (
          <button
            onClick={openTambahGrup}
            className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition"
          >
            <Plus className="w-4 h-4" /> Tambah Grup
          </button>
        )}
        {activeTab === "kode" && (
          <button
            onClick={openTambahKode}
            className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition"
          >
            <Plus className="w-4 h-4" /> Tambah Kode
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-gray-200">
        {([
          { key: "nomenklatur", label: "Nomenklatur" },
          { key: "grup", label: "Grup Keuangan" },
          { key: "kode", label: "Kode Keuangan" },
        ] as { key: TabKey; label: string }[]).map((t) => (
          <button
            key={t.key}
            onClick={() => setActiveTab(t.key)}
            className={`px-4 py-2 text-sm font-medium rounded-t-lg transition ${activeTab === t.key
                ? "bg-[#581c87] text-white"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
              }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* === TAB NOMENKLATUR === */}
      {activeTab === "nomenklatur" && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="p-4 border-b bg-gray-50">
            <h2 className="font-semibold text-gray-700">Daftar Nomenklatur Keuangan</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 min-w-[700px]">
              <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
                <tr>
                  <th className="p-4 w-16">No</th>
                  <th className="p-4">Nomenklatur</th>
                  <th className="p-4">Grup</th>
                  <th className="p-4">Kategori</th>
                  <th className="p-4 w-32">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr><td colSpan={5} className="p-8 text-center">Memuat data...</td></tr>
                ) : nomenList.length === 0 ? (
                  <tr><td colSpan={5} className="p-8 text-center">Belum ada data.</td></tr>
                ) : (
                  nomenList.map((item, index) => {
                    const kode = item.kode || item.kodeInduk || "";
                    const grup = item.grup || "";
                    const grupObj = grupMap[`${kode}|${grup}`];
                    return (
                      <tr key={item.id} className="hover:bg-gray-50">
                        <td className="p-4 text-center">{index + 1}</td>
                        <td className="p-4 font-medium text-gray-900">{item.nama}</td>
                        <td className="p-4 text-xs text-gray-500">
                          {grup ? (
                            <>
                              <div className="font-medium text-gray-700">{kode}-{grup}</div>
                              <div>{grupObj?.nama || "-"}</div>
                            </>
                          ) : (
                            "-"
                          )}
                        </td>
                        <td className="p-4">
                          <span className={`px-2 py-1 rounded-full text-xs font-medium ${item.kategori === "Pemasukan" ? "bg-green-100 text-green-700" : "bg-orange-100 text-orange-700"
                            }`}>
                            {item.kategori}
                          </span>
                        </td>
                        <td className="p-4 flex gap-2">
                          <button onClick={() => handleEdit(item)} className="p-2 text-[#581c87] hover:bg-[#581c87]/10 rounded-lg transition">
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button onClick={() => handleDeleteNomen(item)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition">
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
      )}

      {/* === TAB GRUP === */}
      {activeTab === "grup" && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="p-4 border-b bg-gray-50">
            <h2 className="font-semibold text-gray-700">Daftar Grup Keuangan</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 min-w-[500px]">
              <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
                <tr>
                  <th className="p-4 w-16">No</th>
                  <th className="p-4">Kode Grup</th>
                  <th className="p-4">Nama Grup</th>
                  <th className="p-4 w-32">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr><td colSpan={4} className="p-8 text-center">Memuat data...</td></tr>
                ) : grupList.length === 0 ? (
                  <tr><td colSpan={4} className="p-8 text-center">Belum ada data.</td></tr>
                ) : (
                  grupList.map((g, index) => (
                    <tr key={g.id} className="hover:bg-gray-50">
                      <td className="p-4 text-center">{index + 1}</td>
                      <td className="p-4 font-medium text-gray-900">{g.kodeInduk}-{g.kode}</td>
                      <td className="p-4">{g.nama}</td>
                      <td className="p-4 flex gap-2">
                        <button onClick={() => handleEditGrup(g)} className="p-2 text-[#581c87] hover:bg-[#581c87]/10 rounded-lg transition">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button onClick={() => handleDeleteGrup(g)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* === TAB KODE === */}
      {activeTab === "kode" && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="p-4 border-b bg-gray-50">
            <h2 className="font-semibold text-gray-700">Daftar Kode Keuangan</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 min-w-[400px]">
              <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
                <tr>
                  <th className="p-4 w-16">No</th>
                  <th className="p-4">Kode</th>
                  <th className="p-4">Nama</th>
                  <th className="p-4 w-32">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr><td colSpan={4} className="p-8 text-center">Memuat data...</td></tr>
                ) : kodeList.length === 0 ? (
                  <tr><td colSpan={4} className="p-8 text-center">Belum ada data.</td></tr>
                ) : (
                  kodeList.map((k, index) => (
                    <tr key={k.id} className="hover:bg-gray-50">
                      <td className="p-4 text-center">{index + 1}</td>
                      <td className="p-4 font-medium text-gray-900">{k.kode}</td>
                      <td className="p-4">{k.nama}</td>
                      <td className="p-4 flex gap-2">
                        <button onClick={() => handleEditKode(k)} className="p-2 text-[#581c87] hover:bg-[#581c87]/10 rounded-lg transition">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button onClick={() => handleDeleteKode(k)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* === MODAL NOMENKLATUR === */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">{editId ? "Edit Nomenklatur" : "Tambah Nomenklatur"}</h3>
              <button onClick={closeModal} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Kode</label>
                  <select
                    required
                    className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                    value={formData.kodeInduk}
                    onChange={(e) => setFormData({ ...formData, kodeInduk: e.target.value, grup: "" })}
                  >
                    <option value="">Pilih Kode</option>
                    {kodeOptions.map((k) => (
                      <option key={k.kode} value={k.kode}>
                        {k.kode}{k.nama ? ` - ${k.nama}` : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Grup</label>
                  <select
                    required
                    className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                    value={formData.grup}
                    onChange={(e) => setFormData({ ...formData, grup: e.target.value })}
                  >
                    <option value="">Pilih Grup</option>
                    {grupOptions.map((g) => (
                      <option key={g.id} value={g.kode}>
                        {g.kodeInduk}-{g.kode} {g.nama}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Nomor Akun</label>
                  <input
                    required
                    type="text"
                    className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                    placeholder="100"
                    value={formData.nomorAkun}
                    onChange={(e) => setFormData({ ...formData, nomorAkun: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Nama Item</label>
                  <input
                    required
                    type="text"
                    className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                    placeholder="Tagihan Listrik"
                    value={formData.namaItem}
                    onChange={(e) => setFormData({ ...formData, namaItem: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Kategori</label>
                <select
                  className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  value={formData.kategori}
                  onChange={(e) => setFormData({ ...formData, kategori: e.target.value })}
                >
                  {KATEGORI_LIST.map((kat) => (
                    <option key={kat} value={kat}>{kat}</option>
                  ))}
                </select>
              </div>
              <div className="bg-gray-50 border rounded-lg p-3 text-sm">
                <span className="text-gray-500">Nama lengkap: </span>
                <span className="font-semibold text-gray-900">{previewNama || "(isi semua kolom)"}</span>
              </div>
              <button disabled={submitting} type="submit" className="w-full bg-[#581c87] text-white py-2 rounded-lg hover:bg-[#45156b] transition font-medium mt-2">
                {submitting ? "Menyimpan..." : "Simpan Data"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* === MODAL GRUP === */}
      {isGrupModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">{editGrupId ? "Edit Grup" : "Tambah Grup"}</h3>
              <button onClick={closeGrupModal} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitGrup} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Kode Induk</label>
                <select
                  required
                  className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  value={grupForm.kodeInduk}
                  onChange={(e) => setGrupForm({ ...grupForm, kodeInduk: e.target.value })}
                >
                  <option value="">Pilih Kode Induk</option>
                  {kodeOptions.map((k) => (
                    <option key={k.kode} value={k.kode}>
                      {k.kode}{k.nama ? ` - ${k.nama}` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Kode Grup</label>
                <input
                  required
                  type="text"
                  className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  placeholder="4"
                  value={grupForm.kode}
                  onChange={(e) => setGrupForm({ ...grupForm, kode: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nama Grup</label>
                <input
                  required
                  type="text"
                  className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  placeholder="LANGGANAN DAYA, JASA & UTILITY"
                  value={grupForm.nama}
                  onChange={(e) => setGrupForm({ ...grupForm, nama: e.target.value })}
                />
              </div>
              <div className="bg-gray-50 border rounded-lg p-3 text-sm">
                <span className="text-gray-500">Kode grup lengkap: </span>
                <span className="font-semibold text-gray-900">
                  {normalizeKode(grupForm.kodeInduk) || "(kode)"}-{grupForm.kode || "(grup)"}
                </span>
              </div>
              <button disabled={submitting} type="submit" className="w-full bg-[#581c87] text-white py-2 rounded-lg hover:bg-[#45156b] transition font-medium mt-2">
                {submitting ? "Menyimpan..." : "Simpan Data"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* === MODAL KODE === */}
      {isKodeModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">{editKodeId ? "Edit Kode" : "Tambah Kode"}</h3>
              <button onClick={closeKodeModal} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitKode} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Kode</label>
                <input
                  required
                  type="text"
                  className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  placeholder="O"
                  value={kodeForm.kode}
                  onChange={(e) => setKodeForm({ ...kodeForm, kode: e.target.value })}
                />
                <p className="text-xs text-gray-500 mt-1">Gunakan huruf O untuk OPEX, bukan angka 0.</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nama</label>
                <input
                  required
                  type="text"
                  className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  placeholder="OPEX"
                  value={kodeForm.nama}
                  onChange={(e) => setKodeForm({ ...kodeForm, nama: e.target.value })}
                />
              </div>
              <button disabled={submitting} type="submit" className="w-full bg-[#581c87] text-white py-2 rounded-lg hover:bg-[#45156b] transition font-medium mt-2">
                {submitting ? "Menyimpan..." : "Simpan Data"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}