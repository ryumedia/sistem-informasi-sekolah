"use client";

import { useState, useEffect } from "react";
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  orderBy,
  where,
  Timestamp,
  limit,
} from "firebase/firestore";
import { MASTER_MAX } from '@/lib/firestoreQuery';
import { db } from "@/lib/firebase";
import {
  Plus,
  Pencil,
  Trash2,
  X,
  Loader2,
  FileText,
  Printer,
  Sparkles,
  CheckSquare,
  Square,
  RefreshCw,
  Save,
  Eye,
  Code,
  Filter,
} from "lucide-react";

// --- Interfaces ---

interface RPPH {
  id: string;
  tanggal: string;
  tema: string;
  subTema: string;
  materi: string;
  deskripsi: string;
  jenjangKelas: string;
  kelompokUsia: string;
  periodeId?: string;
  tahapPerkembangan: string[]; // Array of IDs or Strings
  indikator: string[];
  trilogi: string[];
  intiAwal?: string;  // Isian mandiri guru (opsional)
  intiUtama?: string; // Isian mandiri guru (opsional)
  alatBahan?: string; // Isian mandiri guru (opsional)
  content: string; // Hasil generate AI
  createdAt: any;
}

interface DataMaster {
  id: string;
  [key: string]: any;
}

export default function RPPHPage() {
  // --- State Data Utama ---
  const [rpphList, setRpphList] = useState<RPPH[]>([]);
  const [loading, setLoading] = useState(true);

  // --- State Data Master (untuk Dropdown) ---
  const [jenjangList, setJenjangList] = useState<DataMaster[]>([]);
  const [usiaList, setUsiaList] = useState<DataMaster[]>([]);
  const [tahapList, setTahapList] = useState<DataMaster[]>([]); // Filtered by Usia
  const [indikatorList, setIndikatorList] = useState<DataMaster[]>([]);
  const [trilogiList, setTrilogiList] = useState<DataMaster[]>([]);
  const [periodeList, setPeriodeList] = useState<DataMaster[]>([]);

  // --- Filter State ---
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 5 }, (_, i) => (currentYear - i).toString());
  const monthNames = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];

  const [filterTahun, setFilterTahun] = useState<string>(currentYear.toString());
  const [filterBulan, setFilterBulan] = useState<string>("");
  const [filterJenjang, setFilterJenjang] = useState<string>("");
  const [filterUsia, setFilterUsia] = useState<string>("");

  // --- State Modal & Form ---
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [generatedContent, setGeneratedContent] = useState("");
  const [activeTab, setActiveTab] = useState<'preview' | 'html'>('preview');

  const initialFormState = {
    tanggal: new Date().toISOString().split("T")[0],
    tema: "",
    subTema: "",
    materi: "",
    deskripsi: "",
    jenjangKelas: "",
    kelompokUsiaId: "", // ID untuk filter
    kelompokUsia: "", // Nama untuk display
    periodeId: "",
    tahapPerkembangan: [] as string[],
    indikator: [] as string[],
    trilogi: [] as string[],
    intiAwal: "",
    intiUtama: "",
    alatBahan: "",
  };

  const [formData, setFormData] = useState(initialFormState);

  const periodeMap = new Map(periodeList.map(p => [p.id, p.namaPeriode]));
  // --- Fetch Data ---

  const fetchRPPH = async () => {
    setLoading(true);
    try {
      const q = query(collection(db, "rpph"), orderBy("createdAt", "desc"));
      const snapshot = await getDocs(q);
      const data = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })) as RPPH[];
      setRpphList(data);
    } catch (error) {
      console.error("Error fetching RPPH:", error);
    } finally {
      setLoading(false);
    }
  };

  const fetchDataMaster = async () => {
    try {
      // Jenjang Kelas
      const jenjangSnap = await getDocs(query(collection(db, "jenjang_kelas"), orderBy("nama", "asc")));
      setJenjangList(jenjangSnap.docs.map((d) => ({ id: d.id, ...d.data() })));

      // Kelompok Usia
      const usiaSnap = await getDocs(query(collection(db, "kelompok_usia"), orderBy("usia", "asc")));
      setUsiaList(usiaSnap.docs.map((d) => ({ id: d.id, ...d.data() })));

      // Periode (Semester)
      const periodeSnap = await getDocs(query(collection(db, "kpi_periode"), orderBy("namaPeriode", "asc")));
      setPeriodeList(periodeSnap.docs.map((d) => ({ id: d.id, ...d.data() })));

      // --- Fetch Indikator dengan Jenjang (Corrected Logic) ---
      // 1. Ambil semua Indikator Group untuk mendapatkan mapping jenjang
      const groupSnap = await getDocs(query(collection(db, "indikator_groups"), limit(MASTER_MAX)));
      const groupJenjangMap = new Map(groupSnap.docs.map(doc => [doc.id, doc.data().jenjang]));

      // 2. Ambil semua Sub Indikator
      const subIndikatorSnap = await getDocs(query(collection(db, "sub_indikators"), limit(MASTER_MAX)));

      // 3. Gabungkan data: tambahkan properti 'jenjang' ke setiap sub-indikator
      const indikatorData = subIndikatorSnap.docs.map((d) => {
        const subIndikator = { id: d.id, ...d.data() } as DataMaster;
        subIndikator.jenjang = groupJenjangMap.get(subIndikator.groupId) || "N/A"; // Ambil jenjang dari map
        return subIndikator;
      });

      // Sort natural (numeric: true) agar 1.1, 1.2, ... 1.10, 2.1 urut benar
      indikatorData.sort((a, b) =>
        (a.kode || "").localeCompare(b.kode || "", undefined, { numeric: true })
      );
      setIndikatorList(indikatorData);

      // Trilogi (Sub)
      const trilogiSnap = await getDocs(query(collection(db, "sub_trilogi"), limit(MASTER_MAX)));
      const trilogiData = trilogiSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DataMaster));
      trilogiData.sort((a, b) =>
        (a.habit || "").localeCompare(b.habit || "", undefined, { numeric: true })
      );
      setTrilogiList(trilogiData);

      // Tahap Perkembangan (ambil semua, filter di client)
      const tahapSnap = await getDocs(query(collection(db, "tahap_perkembangan"), orderBy("lingkup", "asc")));
      setTahapList(tahapSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
    } catch (error) {
      console.error("Error fetching master data:", error);
    }
  };

  // Fetch Tahap Perkembangan saat Usia dipilih
  useEffect(() => {
    fetchRPPH();
    fetchDataMaster();
  }, []);

  // --- Handlers ---

  const handleMultiSelect = (field: "tahapPerkembangan" | "indikator" | "trilogi", value: string) => {
    setFormData((prev) => {
      const current = prev[field];
      if (current.includes(value)) {
        return { ...prev, [field]: current.filter((item) => item !== value) };
      } else {
        return { ...prev, [field]: [...current, value] };
      }
    });
  };

  // --- FUNGSI GENERATOR AI (MOCK) ---
  // Fungsi ini dirancang untuk meniru AI yang lebih cerdas.
  // Di masa depan, Anda bisa mengganti isi fungsi ini dengan panggilan API ke Gemini/OpenAI.
  const generateRPPHContent = (data: typeof formData) => {
    // --- Logika Dinamis Berdasarkan Input ---
    const isTK = data.jenjangKelas.includes("TK");
    const alokasiWaktu = isTK ? "180 Menit (3 Jam)" : "90 Menit (1,5 Jam)";

    // --- Simulasi AI untuk Konten Dinamis ---
    const generateAlatBahan = () => {
      const commonItems = ["Buku cerita sesuai tema", "Spidol papan tulis", "Musik instrumental"];
      if (data.subTema.toLowerCase().includes("hewan")) return [...commonItems, "Gambar/miniatur hewan", "Balok kayu", "Kertas origami untuk melipat bentuk hewan"].join(", ");
      if (data.subTema.toLowerCase().includes("tanaman")) return [...commonItems, "Daun kering", "Biji-bijian", "Kertas gambar", "Lem dan gunting", "Tanaman asli dalam pot kecil"].join(", ");
      if (data.subTema.toLowerCase().includes("langit")) return [...commonItems, "Kapas sebagai awan", "Kertas warna biru dan hitam", "Lem", "Gunting", "Gambar planet dan bintang"].join(", ");
      return [...commonItems, `Alat peraga terkait ${data.subTema}`, "Krayon", "Kertas HVS", "Balok"].join(", ");
    };

    const generateKegiatan = (tahap: string) => {
      const tema = data.tema.toLowerCase();
      const subTema = data.subTema.toLowerCase();
      switch(tahap) {
        case "pembukaan": return `• Penyambutan anak dengan senyum dan sapaan hangat.\n• Freeplay: Anak memilih mainan yang sudah disiapkan sesuai minat.\n• Circle Time: Berdoa, salam, absensi, diskusi tentang cuaca dan hari, lalu perkenalan dengan tema '${data.tema}'.`;
        case "rutinitas_islami": return isTK ? `• Sholat Dhuha berjamaah.\n• Menghafal surat pendek atau doa harian yang relevan dengan ${tema}.\n• Kisah singkat Nabi atau Sahabat.` : "";
        case "inti_awal": return `• Guru membacakan buku cerita yang berkaitan dengan ${subTema}.\n• Sesi tanya jawab untuk memancing rasa ingin tahu anak tentang ${data.materi}.`;
        case "inti_utama": return `• Kegiatan sentra seni: Anak membuat karya kreatif tentang ${subTema} (misal: kolase, melukis, membentuk plastisin).\n• Kegiatan sentra balok: Anak membangun bentuk yang berhubungan dengan ${tema}.\n• Guru melakukan observasi dan memberikan scaffolding sesuai kebutuhan anak.`;
        case "istirahat": return `• Cuci tangan sebelum dan sesudah makan.\n• Doa bersama sebelum makan.\n• Snack time: Anak menikmati bekal dengan tenang.\n• Freeplay di dalam atau luar ruangan (tergantung cuaca).`;
        case "penutup": return `• Recalling: Mengingat kembali kegiatan yang sudah dilakukan hari ini.\n• Refleksi: Menanyakan perasaan dan bagian favorit anak dari kegiatan hari ini.\n• Menyanyikan lagu perpisahan dan doa penutup.\n• Pesan untuk kegiatan esok hari.`;
        default: return "";
      }
    };

    const generateGoldenRule = () => {
      if (isTK) return `Saat transisi dari Sholat Dhuha ke kegiatan inti, berikan instruksi yang jelas dan bertahap (misal: "Lipat mukena, simpan di loker, lalu kita duduk di karpet merah"). Hal ini melatih kemandirian dan keteraturan (order) yang menjadi inti dari metode Montessori.`;
      return `Fokus pada proses, bukan hasil. Berikan pujian atas usaha anak ("Wah, kamu sabar sekali menempel daunnya!") daripada hanya memuji hasilnya ("Gambarmu bagus"). Ini membangun growth mindset pada anak.`;
    };

    const kegiatanPembukaan = generateKegiatan("pembukaan");
    const kegiatanRutinitas = generateKegiatan("rutinitas_islami");
    // Gunakan isian mandiri guru jika tersedia, jika tidak pakai template AI
    const kegiatanIntiAwal = data.intiAwal?.trim()
      ? data.intiAwal.trim()
      : generateKegiatan("inti_awal");
    const kegiatanIntiUtama = data.intiUtama?.trim()
      ? data.intiUtama.trim()
      : generateKegiatan("inti_utama");
    // Gunakan isian mandiri guru jika tersedia, jika tidak pakai template AI
    const alatBahanFinal = data.alatBahan?.trim()
      ? data.alatBahan.trim().split("\n").map(s => s.trim()).filter(Boolean).join(", ")
      : generateAlatBahan();
    const kegiatanIstirahat = generateKegiatan("istirahat");
    const kegiatanPenutup = generateKegiatan("penutup");

    return `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
        <div style="text-align: center; margin-bottom: 25px;">
          <h2 style="margin: 0; text-transform: uppercase; font-size: 1.2em;">Rencana Pelaksanaan Pembelajaran Harian (RPPH)</h2>
          <h3 style="margin: 0; text-transform: uppercase; font-size: 1.1em; color: #555;">Main Riang Islamic Preschool</h3>
        </div>

        <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 14px;">
          <tbody style="vertical-align: top;">
            <tr><td style="width: 150px; font-weight: bold;">Kelompok Usia</td><td>: ${data.kelompokUsia}</td></tr>
            <tr><td style="font-weight: bold;">Jenjang Kelas</td><td>: ${data.jenjangKelas}</td></tr>
            <tr><td style="font-weight: bold;">Alokasi Waktu</td><td>: ${alokasiWaktu}</td></tr>
            <tr><td style="font-weight: bold;">Tema / Subtema</td><td>: ${data.tema} / ${data.subTema}</td></tr>
            <tr><td style="font-weight: bold;">Materi Hari Ini</td><td>: ${data.materi}</td></tr>
          </tbody>
        </table>

        <h3 style="border-bottom: 1px solid #ccc; padding-bottom: 5px; margin-top: 25px;">A. Ringkasan Kegiatan</h3>
        <p style="text-align: justify; font-size: 14px;">${data.deskripsi}</p>

        <h3 style="border-bottom: 1px solid #ccc; padding-bottom: 5px; margin-top: 25px;">B. Target & Indikator Keberhasilan</h3>
        <div style="padding-left: 15px;">
          <h4 style="margin-bottom: 5px; color: #444;">Tahap Perkembangan (STPPA):</h4>
          <ul style="margin-top: 0; padding-left: 20px;">${data.tahapPerkembangan.map(i => `<li>${i}</li>`).join("") || "<li>-</li>"}</ul>
          <h4 style="margin-bottom: 5px; color: #444;">Indikator Pembelajaran:</h4>
          <ul style="margin-top: 0; padding-left: 20px;">${data.indikator.map(i => `<li>${i}</li>`).join("") || "<li>-</li>"}</ul>
          <h4 style="margin-bottom: 5px; color: #444;">Trilogi Main Riang:</h4>
          <ul style="margin-top: 0; padding-left: 20px;">${data.trilogi.map(i => `<li>${i}</li>`).join("") || "<li>-</li>"}</ul>
        </div>

        <h3 style="border-bottom: 1px solid #ccc; padding-bottom: 5px; margin-top: 25px;">C. Alat dan Bahan (Preparation List)</h3>
        <p>${alatBahanFinal}</p>

        <h3 style="border-bottom: 1px solid #ccc; padding-bottom: 5px; margin-top: 25px;">D. Struktur & Langkah Kegiatan (${alokasiWaktu})</h3>
        <div style="padding-left: 15px;">
          <h4 style="margin-bottom: 5px; color: #444;">Pembukaan: Kedatangan, Freeplay & Circle Time</h4>
          <div style="white-space: pre-line; margin-bottom: 15px; padding-left: 20px;">${kegiatanPembukaan}</div>

          ${isTK ? `
          <h4 style="margin-bottom: 5px; color: #444;">Rutinitas Islami:</h4>
          <div style="white-space: pre-line; margin-bottom: 15px; padding-left: 20px;">${kegiatanRutinitas}</div>
          ` : ''}

          <h4 style="margin-bottom: 5px; color: #444;">Inti Awal:</h4>
          <div style="white-space: pre-line; margin-bottom: 15px; padding-left: 20px;">${kegiatanIntiAwal}</div>

          <h4 style="margin-bottom: 5px; color: #444;">Inti Utama:</h4>
          <div style="white-space: pre-line; margin-bottom: 15px; padding-left: 20px;">${kegiatanIntiUtama}</div>

          <h4 style="margin-bottom: 5px; color: #444;">Istirahat & Snack Time:</h4>
          <div style="white-space: pre-line; margin-bottom: 15px; padding-left: 20px;">${kegiatanIstirahat}</div>

          <h4 style="margin-bottom: 5px; color: #444;">Penutup:</h4>
          <div style="white-space: pre-line; margin-bottom: 15px; padding-left: 20px;">${kegiatanPenutup}</div>
        </div>

        <h3 style="border-bottom: 1px solid #ccc; padding-bottom: 5px; margin-top: 25px;">E. Golden Rule Guru</h3>
        <p style="font-style: italic;">${generateGoldenRule()}</p>

        <div style="margin-top: 50px; display: flex; justify-content: space-between; page-break-inside: avoid;">
          <div style="text-align: center; width: 40%;">
            <p>Mengetahui,<br/>Kepala Sekolah</p>
            <br/><br/><br/><br/>
            <p style="border-bottom: 1px solid #999; padding-bottom: 2px;">( ........................... )</p>
          </div>
          <div style="text-align: center; width: 40%;">
            <p>Guru Kelas</p>
            <br/><br/><br/><br/>
            <p style="border-bottom: 1px solid #999; padding-bottom: 2px;">( ........................... )</p>
          </div>
        </div>
      </div>
    `;
  };

  const handleGenerate = async () => {
    setIsGenerating(true);
    // Simulasi delay AI
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const content = generateRPPHContent(formData);
    setGeneratedContent(content);
    setActiveTab("preview");
    setIsGenerating(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!generatedContent) {
      alert("Silakan klik tombol 'Generate AI' terlebih dahulu untuk membuat konten RPPH.");
      return;
    }

    setIsGenerating(true);

    try {
      // Kita simpan generatedContent yang mungkin sudah diedit oleh guru di textarea
      // generatedContent diambil dari state

      const payload: any = {
        ...formData,
        content: generatedContent, // Simpan konten final (hasil edit guru)
        updatedAt: Timestamp.now(),
      };

      if (!editingId) {
        payload.createdAt = Timestamp.now();
      }

      if (editingId) {
        await updateDoc(doc(db, "rpph", editingId), payload);
        alert("RPPH berhasil diperbarui!");
      } else {
        await addDoc(collection(db, "rpph"), payload);
        alert("RPPH berhasil dibuat!");
      }

      setIsModalOpen(false);
      setFormData(initialFormState);
      setEditingId(null);
      setGeneratedContent("");
      fetchRPPH();
    } catch (error) {
      console.error("Error saving RPPH:", error);
      alert("Gagal menyimpan RPPH.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Hapus dokumen RPPH ini?")) return;
    try {
      await deleteDoc(doc(db, "rpph", id));
      fetchRPPH();
    } catch (error) {
      console.error("Error deleting:", error);
    }
  };

  const handleEdit = (item: RPPH) => {
    const selectedUsia = usiaList.find(u => u.usia === item.kelompokUsia);
    setEditingId(item.id);
    setFormData({
      tanggal: item.tanggal,
      tema: item.tema,
      subTema: item.subTema,
      materi: item.materi,
      deskripsi: item.deskripsi,
      jenjangKelas: item.jenjangKelas,
      kelompokUsia: item.kelompokUsia,
      kelompokUsiaId: selectedUsia ? selectedUsia.id : "",
      periodeId: item.periodeId || "",
      tahapPerkembangan: item.tahapPerkembangan,
      indikator: item.indikator,
      trilogi: item.trilogi,
      intiAwal: item.intiAwal || "",
      intiUtama: item.intiUtama || "",
      alatBahan: item.alatBahan || "",
    });
    setGeneratedContent(item.content); // Load konten yang sudah ada untuk diedit
    setActiveTab("preview");
    setIsModalOpen(true);
  };

  const handlePrint = (content: string) => {
    const printWindow = window.open("", "_blank");
    if (printWindow) {
      printWindow.document.write(`
        <html>
          <head>
            <title>Cetak RPPH</title>
            <style>
              body { padding: 20px; font-family: sans-serif; }
              @media print {
                @page { margin: 2cm; }
              }
            </style>
          </head>
          <body>
            ${content}
            <script>
              window.onload = function() { window.print(); }
            </script>
          </body>
        </html>
      `);
      printWindow.document.close();
    }
  };

  // --- Filter Logic ---
  const filteredRPPH = rpphList.filter((item) => {
    const date = new Date(item.tanggal);
    const year = date.getFullYear().toString();
    const month = monthNames[date.getMonth()];

    const matchTahun = filterTahun ? year === filterTahun : true;
    const matchBulan = filterBulan ? month === filterBulan : true;
    const matchJenjang = filterJenjang ? item.jenjangKelas === filterJenjang : true;
    const matchUsia = filterUsia ? item.kelompokUsia === filterUsia : true;

    return matchTahun && matchBulan && matchJenjang && matchUsia;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-gray-800">Generator RPPH (AI)</h1>
        <button
          onClick={() => {
            setEditingId(null);
            setFormData(initialFormState);
            setGeneratedContent("");
            setActiveTab("preview");
            setIsModalOpen(true);
          }}
          className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition shadow-lg shadow-purple-200"
        >
          <Sparkles className="w-4 h-4" /> Buat RPPH Baru
        </button>
      </div>

      {/* Filter Section */}
      <div className="flex flex-wrap gap-4 bg-white p-4 rounded-xl shadow-sm border border-gray-100 items-center">
        <div className="flex items-center gap-2 text-gray-600">
          <Filter className="w-4 h-4" />
          <span className="text-sm font-medium">Filter:</span>
        </div>

        <select
          className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87]"
          value={filterTahun}
          onChange={(e) => setFilterTahun(e.target.value)}
        >
          <option value="">Semua Tahun</option>
          {years.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>

        <select
          className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87]"
          value={filterBulan}
          onChange={(e) => setFilterBulan(e.target.value)}
        >
          <option value="">Semua Bulan</option>
          {monthNames.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>

        <select
          className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87]"
          value={filterJenjang}
          onChange={(e) => setFilterJenjang(e.target.value)}
        >
          <option value="">Semua Jenjang</option>
          {jenjangList.map((j) => (
            <option key={j.id} value={j.nama}>{j.nama}</option>
          ))}
        </select>

        <select
          className="border rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#581c87]"
          value={filterUsia}
          onChange={(e) => setFilterUsia(e.target.value)}
        >
          <option value="">Semua Usia</option>
          {usiaList.map((u) => (
            <option key={u.id} value={u.usia}>{u.usia}</option>
          ))}
        </select>
      </div>

      {/* Table List */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
              <tr>
                <th className="p-4 w-12">No</th>
                <th className="p-4">Tanggal</th>
                <th className="p-4">Tema / Sub Tema</th>
                <th className="p-4">Jenjang Kelas</th>
                <th className="p-4">Semester</th>
                <th className="p-4">Kelompok Usia</th>
                <th className="p-4 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center">
                    <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#581c87]" />
                  </td>
                </tr>
              ) : rpphList.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-gray-500">
                    Belum ada dokumen RPPH. Klik "Buat RPPH Baru" untuk memulai.
                  </td>
                </tr>
              ) : filteredRPPH.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-gray-500">
                    Tidak ada data yang sesuai filter.
                  </td>
                </tr>
              ) : (
                filteredRPPH.map((item, index) => (
                  <tr key={item.id} className="hover:bg-gray-50">
                    <td className="p-4 text-center">{index + 1}</td>
                    <td className="p-4">{item.tanggal}</td>
                    <td className="p-4">
                      <div className="font-medium text-gray-900">{item.tema}</div>
                      <div className="text-xs text-gray-500">{item.subTema}</div>
                    </td>
                    <td className="p-4">{item.jenjangKelas}</td>
                    <td className="p-4">{periodeList.find(p => p.id === item.periodeId)?.namaPeriode || '-'}</td>
                    <td className="p-4">{item.kelompokUsia}</td>
                    <td className="p-4 flex justify-center gap-2">
                      <button
                        onClick={() => handlePrint(item.content)}
                        className="p-2 text-green-600 hover:bg-green-50 rounded-lg transition"
                        title="Download PDF / Print"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleEdit(item)}
                        className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition"
                        title="Edit Data"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(item.id)}
                        className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition"
                        title="Hapus"
                      >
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

      {/* Modal Form */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl my-8 flex flex-col max-h-[90vh]">
            <div className="p-4 border-b flex justify-between items-center bg-gray-50 sticky top-0 z-10 rounded-t-xl">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                {editingId ? <Pencil className="w-4 h-4" /> : <Sparkles className="w-4 h-4 text-[#581c87]" />}
                {editingId ? "Edit Data RPPH" : "Generator RPPH AI"}
              </h3>
              <button onClick={() => setIsModalOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-6 overflow-y-auto">
              {/* Baris 1 */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Tanggal Kegiatan</label>
                  <input
                    required
                    type="date"
                    className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none"
                    value={formData.tanggal}
                    onChange={(e) => setFormData({ ...formData, tanggal: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Jenjang Kelas</label>
                  <select
                    required
                    className="w-full border rounded-lg p-2 text-sm bg-white focus:ring-2 focus:ring-[#581c87] outline-none"
                    value={formData.jenjangKelas}
                    onChange={(e) => setFormData({ ...formData, jenjangKelas: e.target.value })}
                  >
                    <option value="">Pilih Jenjang</option>
                    {jenjangList.map((j) => (
                      <option key={j.id} value={j.nama}>{j.nama}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Kelompok Usia</label>
                  <select
                    required
                    className="w-full border rounded-lg p-2 text-sm bg-white focus:ring-2 focus:ring-[#581c87] outline-none"
                    value={formData.kelompokUsiaId}
                    onChange={(e) => {
                      const selected = usiaList.find((u) => u.id === e.target.value);
                      setFormData({
                        ...formData,
                        kelompokUsiaId: e.target.value,
                        kelompokUsia: selected?.usia || "",
                        tahapPerkembangan: [], // Reset tahap perkembangan jika usia berubah
                      });
                    }}
                  >
                    <option value="">Pilih Usia</option>
                    {usiaList.map((u) => (
                      <option key={u.id} value={u.id}>{u.usia}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Semester</label>
                  <select
                    required
                    className="w-full border rounded-lg p-2 text-sm bg-white focus:ring-2 focus:ring-[#581c87] outline-none"
                    value={formData.periodeId}
                    onChange={(e) => setFormData({ ...formData, periodeId: e.target.value, tahapPerkembangan: [] })}
                  >
                    <option value="">Pilih Semester</option>
                    {periodeList.map((p) => <option key={p.id} value={p.id}>{p.namaPeriode}</option>)}
                  </select>
                </div>
              </div>

              {/* Baris 2 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Tema</label>
                  <input
                    required
                    type="text"
                    className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none"
                    placeholder="Contoh: Alam Semesta"
                    value={formData.tema}
                    onChange={(e) => setFormData({ ...formData, tema: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Sub Tema</label>
                  <input
                    required
                    type="text"
                    className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none"
                    placeholder="Contoh: Benda Langit"
                    value={formData.subTema}
                    onChange={(e) => setFormData({ ...formData, subTema: e.target.value })}
                  />
                </div>
              </div>

              {/* Materi & Deskripsi */}
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Materi Pembelajaran</label>
                <input
                  required
                  type="text"
                  className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none"
                  placeholder="Contoh: Mengenal matahari, bulan, dan bintang"
                  value={formData.materi}
                  onChange={(e) => setFormData({ ...formData, materi: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Deskripsi Singkat Kegiatan</label>
                <textarea
                  required
                  rows={3}
                  className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none"
                  placeholder="Jelaskan secara singkat alur kegiatan..."
                  value={formData.deskripsi}
                  onChange={(e) => setFormData({ ...formData, deskripsi: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Alat dan Bahan (opsional)</label>
                <textarea
                  rows={3}
                  className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none"
                  placeholder="Contoh:\n• Buku cerita sesuai tema\n• Kertas origami\n• Lem dan gunting"
                  value={formData.alatBahan}
                  onChange={(e) => setFormData({ ...formData, alatBahan: e.target.value })}
                />
                <p className="text-xs text-gray-500 mt-1">Jika dibiarkan kosong, daftar alat & bahan dibuat otomatis oleh AI. (Satu baris = satu item)</p>
              </div>

              {/* Multi Select Sections */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 border-t pt-4">
                {/* Tahap Perkembangan */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-gray-800">Tahap Perkembangan (STPPA)</label>
                  <div className="h-40 overflow-y-auto border rounded-lg p-2 bg-gray-50 text-sm">
                    {!formData.kelompokUsiaId || !formData.periodeId ? (
                      <p className="text-xs text-gray-400 italic p-2">Pilih Kelompok Usia & Semester.</p>
                    ) : ( tahapList
                        .filter(item => item.kelompokUsiaId === formData.kelompokUsiaId && item.periode === formData.periodeId)
                        .map((item) => (
                          <div key={item.id} className="flex items-start gap-2 mb-2 cursor-pointer" onClick={() => handleMultiSelect("tahapPerkembangan", item.deskripsi)}>
                            {formData.tahapPerkembangan.includes(item.deskripsi) ? (
                              <CheckSquare className="w-4 h-4 text-[#581c87] mt-0.5 shrink-0" />
                            ) : (
                              <Square className="w-4 h-4 text-gray-300 mt-0.5 shrink-0" />
                            )}
                            <span className="text-xs text-gray-700">{item.lingkup} - {item.deskripsi}</span>
                          </div>
                        ))
                    )}
                  </div>
                </div>

                {/* Indikator */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-gray-800">Indikator Pembelajaran</label>
                  <div className="h-40 overflow-y-auto border rounded-lg p-2 bg-gray-50 text-sm">
                    {!formData.jenjangKelas || !formData.periodeId ? (
                      <p className="text-xs text-gray-400 italic p-2">Pilih Jenjang & Semester.</p>
                    ) : (
                      indikatorList
                        .filter((item) => item.jenjang === formData.jenjangKelas)
                        .filter((item) => item.periode === formData.periodeId)
                        .map((item) => (
                          <div key={item.id} className="flex items-start gap-2 mb-2 cursor-pointer" onClick={() => handleMultiSelect("indikator", item.deskripsi)}>
                            {formData.indikator.includes(item.deskripsi) ? (
                              <CheckSquare className="w-4 h-4 text-[#581c87] mt-0.5 shrink-0" />
                            ) : (
                              <Square className="w-4 h-4 text-gray-300 mt-0.5 shrink-0" />
                            )}
                            <span className="text-xs text-gray-700">{item.kode} - {item.deskripsi}</span>
                          </div>
                        )
                      )
                    )}
                  </div>
                </div>

                {/* Trilogi */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-gray-800">Trilogi Mainriang</label>
                  <div className="h-40 overflow-y-auto border rounded-lg p-2 bg-gray-50 text-sm">
                    {!formData.kelompokUsia || !formData.periodeId ? (
                      <p className="text-xs text-gray-400 italic p-2">Pilih Kelompok Usia & Semester.</p>
                    ) : (
                      trilogiList
                        .filter((item) => item.kelompokUsia === formData.kelompokUsia)
                        .filter((item) => item.periode === formData.periodeId)
                        .map((item) => {
                          const valueToStore = `${item.habit} - ${item.deskripsi}`;
                          return (
                            <div key={item.id} className="flex items-start gap-2 mb-2 cursor-pointer" onClick={() => handleMultiSelect("trilogi", valueToStore)}>
                              {formData.trilogi.includes(valueToStore) ? (
                                <CheckSquare className="w-4 h-4 text-[#581c87] mt-0.5 shrink-0" />
                              ) : (
                                <Square className="w-4 h-4 text-gray-300 mt-0.5 shrink-0" />
                              )}
                              <span className="text-xs text-gray-700">{valueToStore}</span>
                            </div>
                          );
                        })
                    )}
                  </div>
                </div>
              </div>

              {/* Isian Mandiri Kegiatan Inti */}
              <div className="border-t pt-4 space-y-4">
                <p className="text-xs text-gray-500">
                  Isi kolom di bawah untuk menentukan sendiri kegiatan inti. Jika dibiarkan kosong, isi kegiatan dibuat otomatis oleh AI. (Satu baris = satu poin kegiatan)
                </p>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Kegiatan Inti Awal (opsional)</label>
                  <textarea
                    rows={3}
                    className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none"
                    placeholder="Contoh:\n• Membaca buku cerita tentang matahari\n• Tanya jawab tentang cahaya siang dan malam"
                    value={formData.intiAwal}
                    onChange={(e) => setFormData({ ...formData, intiAwal: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Kegiatan Inti Utama (opsional)</label>
                  <textarea
                    rows={3}
                    className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-[#581c87] outline-none"
                    placeholder="Contoh:\n• Sentra seni: membuat kolase bentuk bintang\n• Sentra balok: membangun menara masjid"
                    value={formData.intiUtama}
                    onChange={(e) => setFormData({ ...formData, intiUtama: e.target.value })}
                  />
                </div>
              </div>

              {/* Section Editor Hasil AI */}
              {generatedContent && (
                <div className="border-t pt-4 space-y-2">
                  <div className="flex justify-between items-center mb-2">
                    <div className="flex gap-2 bg-gray-100 p-1 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setActiveTab("preview")}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition flex items-center gap-1 ${
                          activeTab === "preview"
                            ? "bg-white text-[#581c87] shadow-sm"
                            : "text-gray-500 hover:text-gray-700"
                        }`}
                      >
                        <Eye className="w-3 h-3" /> Tampilan Visual
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("html")}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition flex items-center gap-1 ${
                          activeTab === "html"
                            ? "bg-white text-[#581c87] shadow-sm"
                            : "text-gray-500 hover:text-gray-700"
                        }`}
                      >
                        <Code className="w-3 h-3" /> Kode HTML
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleGenerate}
                      className="text-xs flex items-center gap-1 text-[#581c87] hover:underline"
                    >
                      <RefreshCw className="w-3 h-3" /> Buat Ulang (Regenerate)
                    </button>
                  </div>

                  {activeTab === "preview" ? (
                    <div className="space-y-2">
                      <p className="text-xs text-blue-600 flex items-center gap-1 bg-blue-50 p-2 rounded border border-blue-100">
                        <Sparkles className="w-3 h-3" />
                        <strong>Tips:</strong> Anda bisa langsung mengklik dan mengetik pada tampilan di bawah ini untuk mengedit isinya.
                      </p>
                      <div
                        className="w-full border rounded-lg p-8 text-sm bg-white min-h-[400px] focus:ring-2 focus:ring-[#581c87] outline-none shadow-inner overflow-y-auto max-h-[500px]"
                        contentEditable
                        suppressContentEditableWarning
                        dangerouslySetInnerHTML={{ __html: generatedContent }}
                        onBlur={(e) => setGeneratedContent(e.currentTarget.innerHTML)}
                        style={{ fontFamily: "Arial, sans-serif", lineHeight: "1.6" }}
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-gray-500">
                        Mode edit kode HTML untuk penyesuaian struktur tingkat lanjut.
                      </p>
                      <textarea
                        rows={15}
                        className="w-full border rounded-lg p-4 text-sm font-mono bg-gray-50 focus:ring-2 focus:ring-[#581c87] outline-none"
                        value={generatedContent}
                        onChange={(e) => setGeneratedContent(e.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Footer Actions */}
              <div className="pt-4 border-t flex justify-end gap-3 sticky bottom-0 bg-white pb-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg text-sm font-medium"
                >
                  Batal
                </button>
                
                {!generatedContent ? (
                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={isGenerating}
                    className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 transition text-sm font-medium flex items-center gap-2 disabled:opacity-70"
                  >
                    {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                    Generate AI
                  </button>
                ) : (
                <button
                  type="submit"
                  disabled={isGenerating}
                  className="bg-[#581c87] text-white px-6 py-2 rounded-lg hover:bg-[#45156b] transition text-sm font-medium flex items-center gap-2 disabled:opacity-70"
                >
                  {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  Simpan RPPH
                </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}