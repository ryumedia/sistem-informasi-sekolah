// src/app/admin/keuangan/pengajuan/page.tsx
"use client";

import { useState, useEffect, useMemo } from "react";
import { db, auth } from "@/lib/firebase";
import { collection, getDocs, query, orderBy, doc, updateDoc, where, deleteDoc, addDoc, limit } from "firebase/firestore";
import { DEFAULT_PAGE_SIZE, MASTER_MAX } from "@/lib/firestoreQuery";
import { setBadgeCounts } from "@/lib/badgeCounts";
import { onAuthStateChanged } from "firebase/auth";
import { Eye, CheckCircle, XCircle, Filter, X, Pencil, Trash2, Save, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { isGuruRole, isRoleIn } from "@/lib/roles";

interface Pengajuan {
  id: string;
  tanggal: string;
  pengaju: string;
  cabang: string;
  nomenklatur: string;
  barang: string;
  hargaSatuan: number;
  qty: number;
  total: number;
  status: string;
  jenisPengajuan?: string;
}

export default function PengajuanPage() {
  const now = new Date();
  const formatDate = (d: Date) => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const [startDate, setStartDate] = useState(formatDate(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [endDate, setEndDate] = useState(formatDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
  const [filterCabang, setFilterCabang] = useState("");
  const [filterNama, setFilterNama] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterNomenklatur, setFilterNomenklatur] = useState("");
  const [filterJenis, setFilterJenis] = useState("");
  const [cabangList, setCabangList] = useState<any[]>([]);
  const [nomenklaturList, setNomenklaturList] = useState<any[]>([]);
  
  const [dataList, setDataList] = useState<Pengajuan[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<any>(null);
  
  // State Modal
  const [detailItem, setDetailItem] = useState<Pengajuan | null>(null);
  const [editItem, setEditItem] = useState<Pengajuan | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [editFormData, setEditFormData] = useState({
    tanggal: "",
    cabang: "",
    nomenklatur: "",
    barang: "",
    hargaSatuan: 0,
    qty: 0,
    jenisPengajuan: "Baru",
  });

  // State Modal Tambah
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [addFormData, setAddFormData] = useState({
    tanggal: formatDate(now),
    cabang: "",
    pengaju: "",
    nomenklatur: "",
    barang: "",
    hargaSatuan: 0,
    qty: 1,
    jenisPengajuan: "Baru",
  });

  const [currentPage, setCurrentPage] = useState(1);
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [bulkApproving, setBulkApproving] = useState(false);
  const itemsPerPage = 10;

  // 1. Cek Role User yang Login
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        try {
          let userDoc: any = null;
          let defaultRole = "User";

          // Percepat pengecekan role dengan menjalankan query secara paralel (Concurrent)
          const [guruSnap, caregiverSnap] = await Promise.all([
            getDocs(query(collection(db, "guru"), where("email", "==", user.email))),
            getDocs(query(collection(db, "caregivers"), where("email", "==", user.email)))
          ]);

          if (!guruSnap.empty) {
            userDoc = guruSnap.docs[0];
            defaultRole = 'Guru';
          } else if (!caregiverSnap.empty) {
            userDoc = caregiverSnap.docs[0];
            defaultRole = 'Caregiver';
          }

          if (userDoc) {
            const docData = userDoc.data();
            const role = docData.role || defaultRole;
            setCurrentUser({
              id: userDoc.id,
              uid: user.uid,
              ...docData,
              role: role,
            });
            if (isRoleIn(role, ["Kepala Sekolah", "Guru", "Caregiver"]) && docData.cabang) {
              setFilterCabang(docData.cabang);
            }
          } else {
             // Fallback for admin or other roles not in guru/caregivers
             setCurrentUser({ id: user.uid, uid: user.uid, email: user.email, role: "Admin" });
          }
        } catch (error) {
          console.error("Error fetching user data:", error);
          setCurrentUser({ id: user.uid, email: user.email, role: "Admin" });
        }
      } else {
        setCurrentUser(null);
      }
    });
    return () => unsubscribe();
  }, []);

  // 2. Ambil Data Cabang untuk Filter
  useEffect(() => {
    const fetchCabang = async () => {
      try {
        const q = query(collection(db, "cabang"), orderBy("nama", "asc"), limit(MASTER_MAX));
        const querySnapshot = await getDocs(q);
        const data = querySnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        setCabangList(data);
      } catch (error) {
        console.error("Error fetching cabang:", error);
      }
    };
    fetchCabang();
  }, []);

  // Fetch Nomenklatur untuk Edit Modal
  useEffect(() => {
    const fetchNomenklatur = async () => {
      try {
        const q = query(collection(db, "nomenklatur_keuangan"), orderBy("nama", "asc"), limit(MASTER_MAX));
        const querySnapshot = await getDocs(q);
        const data = querySnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        setNomenklaturList(data);
      } catch (error) {
        console.error("Error fetching nomenklatur:", error);
      }
    };
    fetchNomenklatur();
  }, []);

  // 3. Ambil Data Pengajuan dari Firestore
  const fetchData = async () => {
    if (!currentUser) return;
    setLoading(true);
    try {
      let q;
      const pengajuanCollection = collection(db, "pengajuan");
      const role = currentUser.role || "";

      // Optimasi Server-Side Filtering: Filter tanggal langsung di Query Firestore.
      // Tanpa ini, sistem akan mengunduh SELURUH data historis yang membuat loading lambat.
      const constraints = [
        where("tanggal", ">=", startDate),
        where("tanggal", "<=", endDate),
        orderBy("tanggal", "desc"),
        limit(DEFAULT_PAGE_SIZE)
      ];

      if (isGuruRole(role) || role === 'Caregiver') {
        q = query(pengajuanCollection, where("userId", "==", currentUser.uid || currentUser.id), ...constraints);
      } else if (role === 'Kepala Sekolah' && currentUser.cabang) {
        q = query(pengajuanCollection, where("cabang", "==", currentUser.cabang), ...constraints);
      } else {
        q = query(pengajuanCollection, ...constraints);
      }

      const querySnapshot = await getDocs(q);
      const data = querySnapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })) as Pengajuan[];

      setDataList(data);
      // Perbarui badge sidebar dari data yang sudah dimuat (tanpa query tambahan
      // di layout admin yang dulu membaca ulang seluruh koleksi pengajuan).
      // Catatan: hanya akurat untuk rentang tanggal yang sedang dibuka.
      setBadgeCounts({
        pengajuan: data.filter(item => item.status === "Menunggu KS" || item.status === "Menunggu Direktur").length,
      });
    } catch (error) {
      console.error("Error fetching pengajuan:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (currentUser) {
      fetchData();
    }
  }, [currentUser, startDate, endDate]);

  // 4. Logic Filter Client-Side
  const filteredData = dataList.filter((item) => {
    const matchCabang = filterCabang ? item.cabang === filterCabang : true;
    const matchNama = filterNama ? (item.pengaju || "").toLowerCase().includes(filterNama.toLowerCase()) : true;
    const matchStatus = filterStatus ? item.status === filterStatus : true;
    const matchNomenklatur = filterNomenklatur ? item.nomenklatur === filterNomenklatur : true;
    const matchJenis = filterJenis
      ? filterJenis === "Baru"
        ? !item.jenisPengajuan || item.jenisPengajuan === "Baru"
        : item.jenisPengajuan === filterJenis
      : true;

    return matchCabang && matchStatus && matchNama && matchNomenklatur && matchJenis;
  });

  // Pagination Logic
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentItems = filteredData.slice(indexOfFirstItem, indexOfLastItem);
  const totalPages = Math.ceil(filteredData.length / itemsPerPage);

  useEffect(() => {
    setCurrentPage(1);
  }, [startDate, endDate, filterCabang, filterStatus, filterNama, filterNomenklatur, filterJenis]);

  // 5. Logic Approval Berjenjang
  const handleApprove = async (item: Pengajuan) => {
    let newStatus = "";
    const userRoles = currentUser?.role || [];

    if (item.status === "Menunggu KS") {
      if (!userRoles.includes("Kepala Sekolah")) return alert("Hanya Kepala Sekolah yang dapat menyetujui tahap ini.");
      newStatus = "Menunggu Direktur";
    } else if (item.status === "Menunggu Direktur") {
      if (!userRoles.includes("Direktur")) return alert("Hanya Direktur yang dapat menyetujui tahap ini.");
      // Cek jenis pengajuan saat approval Direktur (sama seperti handleBulkApprove)
      newStatus = item.jenisPengajuan === 'Realokasi' ? "Disetujui (Realokasi)" : "Disetujui";
    } else {
      return;
    }

    if (confirm(`Setujui pengajuan ini? Status akan berubah menjadi '${newStatus}'.`)) {
      await updateDoc(doc(db, "pengajuan", item.id), { status: newStatus });
      alert("Status berhasil diperbarui!");
      fetchData();
    }
  };

  // 5b. Logic Approve Masal
  const handleBulkApprove = async () => {
    const userRoles = currentUser?.role || [];
    const selectedData = filteredData.filter((item) => selectedItems.includes(item.id));

    const approvable = selectedData.filter((item) => {
      if (item.status === "Menunggu KS") return userRoles.includes("Kepala Sekolah");
      if (item.status === "Menunggu Direktur") return userRoles.includes("Direktur");
      return false;
    });

    if (approvable.length === 0) {
      alert("Tidak ada pengajuan terpilih yang bisa Anda approve dengan role saat ini.\n- Kepala Sekolah: hanya item berstatus 'Menunggu KS'.\n- Direktur: hanya item berstatus 'Menunggu Direktur'.");
      return;
    }

    const skipped = selectedData.length - approvable.length;
    const nextStatuses = approvable.map((item) =>
      item.jenisPengajuan === 'Realokasi' && item.status === 'Menunggu Direktur'
        ? "Disetujui (Realokasi)"
        : item.status === "Menunggu KS"
        ? "Menunggu Direktur"
        : "Disetujui"
    );

    if (!confirm(`Setujui ${approvable.length} pengajuan terpilih secara bersamaan?${skipped > 0 ? `\n(${skipped} item lain akan dilewati karena status/role tidak sesuai)` : ""}`)) {
      return;
    }

    setBulkApproving(true);
    try {
      // Proses paralel semua update
      await Promise.all(
        approvable.map((item, i) =>
          updateDoc(doc(db, "pengajuan", item.id), { status: nextStatuses[i] })
        )
      );
      alert(`${approvable.length} pengajuan berhasil disetujui!`);
      setSelectedItems([]);
      fetchData();
    } catch (error) {
      console.error("Error bulk approving:", error);
      alert("Sebagian atau seluruh pengajuan gagal di-approve. Coba lagi.");
      fetchData();
    } finally {
      setBulkApproving(false);
    }
  };

  // 6. Logic Delete
  const handleDelete = async (item: Pengajuan) => {
    const userRoles = currentUser?.role || [];

    if (item.status === "Menunggu Direktur") {
      if (!userRoles.includes("Kepala Sekolah") && !userRoles.includes("Direktur")) {
        alert("Pengajuan yang sudah disetujui Kepala Sekolah hanya bisa dihapus oleh Kepala Sekolah atau Direktur.");
        return;
      }
    } else if (item.status === "Disetujui" || item.status === "Disetujui (Realokasi)") {
      if (!userRoles.includes("Direktur")) {
        alert("Pengajuan yang sudah disetujui Direktur hanya bisa dihapus oleh Direktur.");
        return;
      }
    }

    if (confirm("Yakin ingin menghapus pengajuan ini? Tindakan ini tidak dapat dibatalkan.")) {
      try {
        await deleteDoc(doc(db, "pengajuan", item.id));
        alert("Data berhasil dihapus.");
        fetchData();
      } catch (error) {
        console.error("Error deleting:", error);
        alert("Gagal menghapus data.");
      }
    }
  };

  // 7. Logic Edit
  const openEditModal = (item: Pengajuan) => {
    const userRoles = currentUser?.role || [];
    if ((item.status === 'Disetujui' || item.status === 'Disetujui (Realokasi)') && !userRoles.includes('Direktur')) {
      alert("Hanya Direktur yang dapat mengubah pengajuan yang sudah disetujui.");
      return;
    }

    setEditItem(item);
    setEditFormData({
      tanggal: item.tanggal,
      cabang: item.cabang,
      nomenklatur: item.nomenklatur,
      barang: item.barang,
      hargaSatuan: item.hargaSatuan,
      qty: item.qty,
      jenisPengajuan: item.jenisPengajuan || "Baru",
    });
  };

  // Tentukan status approval yang sesuai dengan jenis pengajuan:
  // - Disetujui <-> Disetujui (Realokasi) selalu diselaraskan dengan jenisPengajuan
  // - Tahap menunggu (Menunggu KS / Menunggu Direktur) dibiarkan apa adanya
  // - Ditolak dibiarkan apa adanya
  const getSyncedStatus = (currentStatus: string, jenis: string): string => {
    if (currentStatus === 'Ditolak') return currentStatus;
    if (currentStatus === 'Menunggu KS' || currentStatus === 'Menunggu Direktur') return currentStatus;
    if (currentStatus === 'Disetujui' || currentStatus === 'Disetujui (Realokasi)') {
      return jenis === 'Realokasi' ? 'Disetujui (Realokasi)' : 'Disetujui';
    }
    return currentStatus;
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItem) return;
    setSubmitting(true);
    try {
      const syncedStatus = getSyncedStatus(editItem.status, editFormData.jenisPengajuan);
      await updateDoc(doc(db, "pengajuan", editItem.id), {
        ...editFormData,
        total: Number(editFormData.hargaSatuan) * Number(editFormData.qty),
        status: syncedStatus,
      });
      alert("Data berhasil diperbarui!");
      setEditItem(null);
      fetchData();
    } catch (error) {
      console.error("Error updating:", error);
      alert("Gagal memperbarui data.");
    } finally {
      setSubmitting(false);
    }
  };

  // 8. Logic Tambah Pengajuan
  const openAddModal = () => {
    setAddFormData({
      tanggal: formatDate(new Date()),
      cabang: isRoleIn(currentUser?.role, ["Kepala Sekolah", "Guru", "Caregiver"])
        ? (currentUser?.cabang || "")
        : "",
      pengaju: currentUser?.nama || currentUser?.email || "",
      nomenklatur: "",
      barang: "",
      hargaSatuan: 0,
      qty: 1,
      jenisPengajuan: "Baru",
    });
    setAddModalOpen(true);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addFormData.pengaju.trim()) return alert("Nama pengaju wajib diisi.");

    setAddSubmitting(true);
    try {
      const initialStatus = addFormData.cabang === 'Main Riang Pusat' ? 'Menunggu Direktur' : 'Menunggu KS';

      await addDoc(collection(db, "pengajuan"), {
        tanggal: addFormData.tanggal,
        pengaju: addFormData.pengaju,
        cabang: addFormData.cabang,
        jenisPengajuan: addFormData.jenisPengajuan,
        nomenklatur: addFormData.nomenklatur,
        barang: addFormData.barang,
        hargaSatuan: Number(addFormData.hargaSatuan),
        qty: Number(addFormData.qty),
        total: Number(addFormData.hargaSatuan) * Number(addFormData.qty),
        status: initialStatus,
        userId: currentUser?.uid || currentUser?.id || "",
        createdAt: new Date(),
      });

      alert("Pengajuan berhasil ditambahkan!");
      setAddModalOpen(false);
      fetchData();
    } catch (error) {
      console.error("Error adding pengajuan:", error);
      alert("Gagal menambahkan pengajuan.");
    } finally {
      setAddSubmitting(false);
    }
  };

  // 9. Logic Checkbox
  const handleSelectItem = (id: string) => {
    setSelectedItems(prev =>
      prev.includes(id) ? prev.filter(itemId => itemId !== id) : [...prev, id]
    );
  };

  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      const allItemIdsOnPage = currentItems.map(item => item.id);
      // Add only items from the current page that are not already selected
      setSelectedItems(prev => [...new Set([...prev, ...allItemIdsOnPage])]);
    } else {
      // Deselect all items on the current page
      const allItemIdsOnPage = currentItems.map(item => item.id);
      setSelectedItems(prev => prev.filter(id => !allItemIdsOnPage.includes(id)));
    }
  };

  const totalPengajuanTerpilih = useMemo(() => {
    return filteredData
      .filter(item => selectedItems.includes(item.id))
      .reduce((sum, item) => sum + item.total, 0);
  }, [selectedItems, filteredData]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
        <div className="flex items-center justify-between gap-4 w-full xl:w-auto">
          <h1 className="text-2xl font-bold text-gray-800">Daftar Pengajuan Anggaran</h1>
          <button onClick={openAddModal} className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition">
            <Plus className="w-4 h-4" /> Tambah Pengajuan
          </button>
        </div>

        {/* Filter Area */}
        <div className="flex flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">Dari:</span>
            <input
              type="date"
              className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
            <span className="text-sm text-gray-600">Sampai:</span>
            <input
              type="date"
              className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
          <select
            className={`border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900 ${["Kepala Sekolah", "Guru", "Caregiver"].includes(currentUser?.role) ? "bg-gray-100 cursor-not-allowed" : ""}`}
            value={filterCabang}
            onChange={(e) => setFilterCabang(e.target.value)}
            disabled={isRoleIn(currentUser?.role, ["Kepala Sekolah", "Guru", "Caregiver"])}
          >
            {!isRoleIn(currentUser?.role, ["Kepala Sekolah", "Guru", "Caregiver"]) && <option value="">Semua Cabang</option>}
            {cabangList.map((c) => <option key={c.id} value={c.nama}>{c.nama}</option>)}
          </select>
          <select className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900" value={filterJenis} onChange={(e) => setFilterJenis(e.target.value)}>
            <option value="">Semua Jenis</option>
            <option value="Baru">Baru</option>
            <option value="Realokasi">Realokasi</option>
          </select>
          <select className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900" value={filterNomenklatur} onChange={(e) => setFilterNomenklatur(e.target.value)}>
            <option value="">Semua Nomenklatur</option>
            {nomenklaturList.map((n) => (
              <option key={n.id} value={n.nama}>{n.nama}</option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Cari Nama Pengaju"
            className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900"
            value={filterNama}
            onChange={(e) => setFilterNama(e.target.value)}
          />
          <select className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87] text-gray-900" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
            <option value="">Semua Status</option>
            <option value="Menunggu KS">Menunggu KS</option>
            <option value="Menunggu Direktur">Menunggu Direktur</option>
            <option value="Disetujui">Disetujui</option>
            <option value="Ditolak">Ditolak</option>
          </select>
          <button className="bg-gray-100 p-2 rounded-lg text-gray-600 hover:bg-gray-200">
            <Filter className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Info Total Terpilih */}
      {selectedItems.length > 0 && (
        <div className="bg-purple-50 border border-purple-200 text-purple-800 rounded-lg p-4 flex justify-between items-center">
          <div>
            <p className="font-medium text-sm">{selectedItems.length} item terpilih</p>
            <p className="text-2xl font-bold">Rp {totalPengajuanTerpilih.toLocaleString("id-ID")}</p>
          </div>
          <button onClick={() => setSelectedItems([])} className="text-sm font-medium text-purple-600 hover:text-purple-800">Bersihkan Pilihan</button>
          <button
            onClick={handleBulkApprove}
            disabled={bulkApproving}
            className="flex items-center gap-2 bg-green-600 text-white px-4 py-2 rounded-lg font-medium text-sm hover:bg-green-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
            title="Approve semua pengajuan terpilih sesuai tahapan role Anda"
          >
            <CheckCircle className="w-4 h-4" />
            {bulkApproving ? "Memproses..." : "Approve Masal"}
          </button>
        </div>
      )}

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600 min-w-[900px]">
          <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
            <tr>
              <th className="p-4 w-12 text-center">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-gray-300 text-[#581c87] focus:ring-[#581c87]"
                  onChange={handleSelectAll}
                  checked={currentItems.length > 0 && currentItems.every(item => selectedItems.includes(item.id))}
                  title="Pilih semua di halaman ini"
                />
              </th>
              <th className="p-4">Tanggal</th>
              <th className="p-4">Nama Pengaju</th>
              <th className="p-4">Cabang</th>
              <th className="p-4">Total Pengajuan</th>
              <th className="p-4">Status Approval</th>
              <th className="p-4">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {loading ? (
              <tr><td colSpan={7} className="p-8 text-center">Memuat data...</td></tr>
            ) : filteredData.length === 0 ? (
              <tr><td colSpan={7} className="p-8 text-center">Tidak ada data pengajuan pada periode ini.</td></tr>
            ) : (
              currentItems.map((item, index) => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="p-4 text-center">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-gray-300 text-[#581c87] focus:ring-[#581c87]"
                      checked={selectedItems.includes(item.id)}
                      onChange={() => handleSelectItem(item.id)}
                    />
                  </td>
                  <td className="p-4">{item.tanggal}</td>
                  <td className="p-4">
                    <div className="font-medium text-gray-900">{item.pengaju}</div>
                    <div className="text-xs text-gray-500">{item.barang}</div>
                  </td>
                  <td className="p-4">{item.cabang}</td>
                  <td className="p-4">
                    <div className="font-bold text-[#581c87]">Rp {item.total.toLocaleString("id-ID")}</div>
                    {item.jenisPengajuan && (
                      <div className={`text-xs font-medium mt-1 ${item.jenisPengajuan === 'Realokasi' ? 'text-blue-600' : 'text-gray-500'}`}>{item.jenisPengajuan}</div>
                    )}
                  </td>
                  <td className="p-4">
                    <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                      item.status === 'Disetujui' ? 'bg-green-100 text-green-700' : 
                      item.status === 'Disetujui (Realokasi)' ? 'bg-sky-100 text-sky-700' :
                      item.status === 'Menunggu Direktur' ? 'bg-blue-100 text-blue-700' : 'bg-orange-100 text-orange-700'
                    }`}>
                      {item.status}
                    </span>
                  </td>
                  <td className="p-4 flex gap-2">
                    <button onClick={() => setDetailItem(item)} className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg" title="Lihat Detail">
                      <Eye className="w-4 h-4" />
                    </button>
                    {item.status !== 'Disetujui' && item.status !== 'Disetujui (Realokasi)' && (
                      <button onClick={() => handleApprove(item)} className="p-2 text-green-600 hover:bg-green-50 rounded-lg" title="Approve">
                        <CheckCircle className="w-4 h-4" />
                      </button>
                    )}
                    <button onClick={() => openEditModal(item)} className="p-2 text-[#581c87] hover:bg-[#581c87]/10 rounded-lg" title="Edit">
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button onClick={() => handleDelete(item)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg" title="Hapus">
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

      {/* Pagination */}
      {!loading && filteredData.length > 0 && (
        <div className="flex flex-col md:flex-row justify-between items-center gap-4">
          <p className="text-sm text-gray-600">
            Menampilkan {indexOfFirstItem + 1} hingga {Math.min(indexOfLastItem, filteredData.length)} dari {filteredData.length} data
          </p>
          
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
              disabled={currentPage === 1}
              className="p-2 border rounded-lg hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1">
              {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
                let pageNum;
                if (totalPages <= 5) {
                  pageNum = i + 1;
                } else if (currentPage <= 3) {
                  pageNum = i + 1;
                } else if (currentPage >= totalPages - 2) {
                  pageNum = totalPages - 4 + i;
                } else {
                  pageNum = currentPage - 2 + i;
                }

                return (
                  <button
                    key={pageNum}
                    onClick={() => setCurrentPage(pageNum)}
                    className={`w-8 h-8 flex items-center justify-center rounded-lg text-sm font-medium transition ${
                      currentPage === pageNum
                        ? "bg-[#581c87] text-white"
                        : "text-gray-600 hover:bg-gray-100"
                    }`}
                  >
                    {pageNum}
                  </button>
                );
              })}
            </div>

            <button
              onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
              disabled={currentPage === totalPages}
              className="p-2 border rounded-lg hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Modal Detail Pengajuan */}
      {detailItem && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">Detail Pengajuan</h3>
              <button onClick={() => setDetailItem(null)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-gray-500 text-xs">Tanggal</p>
                  <p className="font-medium">{detailItem.tanggal}</p>
                </div>
                <div>
                  <p className="text-gray-500 text-xs">Status</p>
                  <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                    detailItem.status === 'Disetujui' ? 'bg-green-100 text-green-700' : 
                    detailItem.status === 'Disetujui (Realokasi)' ? 'bg-sky-100 text-sky-700' :
                    detailItem.status === 'Menunggu Direktur' ? 'bg-blue-100 text-blue-700' : 'bg-orange-100 text-orange-700'
                  }`}>
                    {detailItem.status}
                  </span>
                </div>
              </div>
              <div>
                <p className="text-gray-500 text-xs">Pengaju</p>
                <p className="font-medium">{detailItem.pengaju}</p>
                <p className="text-xs text-gray-400">{detailItem.cabang}</p>
              </div>
              <div>
                <p className="text-gray-500 text-xs">Jenis Pengajuan</p>
                <p className="font-medium">{detailItem.jenisPengajuan || 'Baru'}</p>
              </div>
              <div className="border-t pt-3 mt-2">
                <p className="text-gray-500 text-xs mb-1">Rincian Barang/Jasa</p>
                <p className="font-bold text-gray-800">{detailItem.barang}</p>
                <p className="text-xs text-gray-500">{detailItem.nomenklatur}</p>
              </div>
              <div className="grid grid-cols-3 gap-2 bg-gray-50 p-3 rounded-lg">
                <div>
                  <p className="text-gray-500 text-xs">Harga</p>
                  <p className="font-medium">Rp {detailItem.hargaSatuan?.toLocaleString("id-ID")}</p>
                </div>
                <div>
                  <p className="text-gray-500 text-xs">Qty</p>
                  <p className="font-medium">{detailItem.qty}</p>
                </div>
                <div>
                  <p className="text-gray-500 text-xs">Total</p>
                  <p className="font-bold text-[#581c87]">Rp {detailItem.total?.toLocaleString("id-ID")}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Edit Pengajuan */}
      {editItem && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">Edit Pengajuan</h3>
              <button onClick={() => setEditItem(null)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleUpdate} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Tanggal</label>
                <input required type="date" className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  value={editFormData.tanggal} onChange={(e) => setEditFormData({...editFormData, tanggal: e.target.value})} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Cabang</label>
                <select className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  value={editFormData.cabang} onChange={(e) => setEditFormData({...editFormData, cabang: e.target.value})}>
                  <option value="">Pilih Cabang</option>
                  {cabangList.map((c) => (
                    <option key={c.id} value={c.nama}>{c.nama}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Jenis Pengajuan</label>
                <select required className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  value={editFormData.jenisPengajuan} onChange={(e) => setEditFormData({...editFormData, jenisPengajuan: e.target.value})}>
                  <option value="Baru">Baru</option>
                  <option value="Realokasi">Realokasi</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nomenklatur</label>
                <select className="w-full border rounded-lg p-2 bg-white focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  value={editFormData.nomenklatur} onChange={(e) => setEditFormData({...editFormData, nomenklatur: e.target.value})}>
                  <option value="">Pilih Nomenklatur</option>
                  {nomenklaturList.map((n) => (
                    <option key={n.id} value={n.nama}>{n.nama}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Barang / Jasa</label>
                <input required type="text" className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                  value={editFormData.barang} onChange={(e) => setEditFormData({...editFormData, barang: e.target.value})} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Harga Satuan</label>
                  <input required type="number" min="0" className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                    value={editFormData.hargaSatuan} onChange={(e) => setEditFormData({...editFormData, hargaSatuan: Number(e.target.value)})} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Qty</label>
                  <input required type="number" min="1" className="w-full border rounded-lg p-2 focus:ring-2 focus:ring-[#581c87] outline-none text-gray-900"
                    value={editFormData.qty} onChange={(e) => setEditFormData({...editFormData, qty: Number(e.target.value)})} />
                </div>
              </div>
              <button disabled={submitting} type="submit" className="w-full bg-[#581c87] text-white py-2 rounded-lg hover:bg-[#45156b] transition font-medium mt-2 flex justify-center items-center gap-2">
                <Save className="w-4 h-4" /> {submitting ? "Menyimpan..." : "Simpan Perubahan"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Tambah Pengajuan */}
      {addModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50 sticky top-0">
              <h3 className="font-bold text-gray-800">Form Pengajuan Anggaran</h3>
              <button onClick={() => setAddModalOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddSubmit} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Tanggal</label>
                  <input required type="date" className="w-full border rounded-lg p-2 text-sm text-gray-900"
                    value={addFormData.tanggal} onChange={(e) => setAddFormData({...addFormData, tanggal: e.target.value})} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Cabang</label>
                  {isRoleIn(currentUser?.role, ["Kepala Sekolah", "Guru", "Caregiver"]) ? (
                    <input readOnly type="text" className="w-full border rounded-lg p-2 text-sm bg-gray-100 text-gray-600"
                      value={addFormData.cabang} />
                  ) : (
                    <select className="w-full border rounded-lg p-2 text-sm bg-white text-gray-900"
                      value={addFormData.cabang} onChange={(e) => setAddFormData({...addFormData, cabang: e.target.value})}>
                      <option value="">Pilih Cabang</option>
                      {cabangList.map((c) => (
                        <option key={c.id} value={c.nama}>{c.nama}</option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Nama Pengaju</label>
                <input required type="text" className="w-full border rounded-lg p-2 text-sm text-gray-900" placeholder="Nama pengaju"
                  value={addFormData.pengaju} onChange={(e) => setAddFormData({...addFormData, pengaju: e.target.value})} />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Jenis Pengajuan</label>
                <select required className="w-full border rounded-lg p-2 text-sm bg-white text-gray-900"
                  value={addFormData.jenisPengajuan} onChange={(e) => setAddFormData({...addFormData, jenisPengajuan: e.target.value})}>
                  <option value="Baru">Baru</option>
                  <option value="Realokasi">Realokasi</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Nomenklatur (Pos Anggaran)</label>
                <select required className="w-full border rounded-lg p-2 text-sm bg-white text-gray-900"
                  value={addFormData.nomenklatur} onChange={(e) => setAddFormData({...addFormData, nomenklatur: e.target.value})}>
                  <option value="">Pilih Nomenklatur</option>
                  {nomenklaturList.map((item) => (
                    <option key={item.id} value={item.nama}>{item.nama}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Nama Barang / Jasa</label>
                <input required type="text" className="w-full border rounded-lg p-2 text-sm text-gray-900" placeholder="Contoh: Kertas HVS A4"
                  value={addFormData.barang} onChange={(e) => setAddFormData({...addFormData, barang: e.target.value})} />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-gray-500 mb-1">Harga Satuan (Rp)</label>
                  <input required type="text" className="w-full border rounded-lg p-2 text-sm text-gray-900"
                    value={addFormData.hargaSatuan === 0 ? "" : addFormData.hargaSatuan.toLocaleString("id-ID")}
                    onChange={(e) => {
                      const rawValue = e.target.value.replace(/\./g, "");
                      if (!isNaN(Number(rawValue))) {
                        setAddFormData({...addFormData, hargaSatuan: Number(rawValue)});
                      }
                    }}
                    placeholder="0" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Qty</label>
                  <input required type="number" min="1" className="w-full border rounded-lg p-2 text-sm text-gray-900"
                    value={addFormData.qty} onChange={(e) => setAddFormData({...addFormData, qty: Number(e.target.value)})} />
                </div>
              </div>
              <div className="bg-gray-50 p-3 rounded-lg border border-gray-200">
                <label className="block text-xs font-medium text-gray-500 mb-1">Total Harga</label>
                <div className="text-lg font-bold text-[#581c87]">
                  Rp {(addFormData.hargaSatuan * addFormData.qty).toLocaleString("id-ID")}
                </div>
              </div>
              <button disabled={addSubmitting} type="submit" className="w-full bg-[#581c87] text-white py-3 rounded-lg hover:bg-[#45156b] transition font-medium mt-2 flex justify-center items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed">
                <Save className="w-4 h-4" /> {addSubmitting ? "Mengirim..." : "Kirim Pengajuan"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
