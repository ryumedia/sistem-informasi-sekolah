"use client";

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Edit, Trash2, Plus, Printer } from 'lucide-react';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs, query, orderBy, doc, deleteDoc, where, getDoc, limit } from 'firebase/firestore';
import { DEFAULT_PAGE_SIZE } from '@/lib/firestoreQuery';
import { onAuthStateChanged } from 'firebase/auth';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

// Type Definitions (Expanded for full report data)
interface Laporan {
  id: string;
  informasiDasar: {
    semesterId: string;
    semester: string;
    bulan: string;
    cabangId: string;
    cabang: string;
    disusunOleh: string;
  };
  ringkasanEksekutif?: {
    capaianPembelajaran?: string;
    kinerjaSDM?: string;
    keuangan?: string;
    ppdb?: string;
    isuStrategis?: string;
  };
  capaianOKR?: {
    pembelajaran?: string;
    budayaKerja?: string;
    kebersihan?: string;
    operasional?: string;
    branding?: string;
  };
  capaianPPDB?: {
    [key: string]: {
      target?: string | number;
      capaian?: string | number;
    };
  };
  keuanganSingkat?: { pos?: string; pengajuan?: string; realisasi?: string; catatan?: string }[];
  jumlahSiswa?: { [key: string]: { jumlah?: number; keterangan?: string } };
  isuStrategis?: string;
  rekomendasiKegiatan?: string;
  rencanaAgenda?: { tema?: string; deskripsi?: string; detail?: { tanggal?: string; kegiatan?: string }[] };
  dokumentasi?: { url: string; description: string }[]; // Updated type
  createdAt?: Date;
}

// Helper untuk memuat gambar dari URL agar bisa masuk ke PDF
const loadImage = async (url: string): Promise<string> => {
  try {
    const response = await fetch(url, { mode: 'cors' });
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch (error) {
    throw error;
  }
};

export default function LaporanBulananPage() {
  const [laporan, setLaporan] = useState<Laporan[]>([]);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [selectedLaporan, setSelectedLaporan] = useState<Laporan | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloadStatus, setDownloadStatus] = useState<Record<string, 'idle' | 'downloading' | 'finished'>>({});

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        setLoading(true);
        try {
          // 1. Cek Role & Cabang User
          const qGuru = query(collection(db, "guru"), where("email", "==", user.email));
          const guruSnap = await getDocs(qGuru);
          
          let role = "User";
          let userCabang = "";

          if (!guruSnap.empty) {
            const data = guruSnap.docs[0].data();
            role = data.role;
            // Handle cabang array/string
            if (Array.isArray(data.cabang)) {
                userCabang = data.cabang[0] || "";
            } else {
                userCabang = data.cabang || "";
            }
          }

          // 2. Query Laporan
          let q;
          if (["Admin", "Direktur", "Yayasan"].includes(role)) {
             q = query(collection(db, "laporan_bulanan"), orderBy("createdAt", "desc"), limit(DEFAULT_PAGE_SIZE));
          } else {
             // Filter by cabang
             q = query(
                collection(db, "laporan_bulanan"), 
                where("informasiDasar.cabang", "==", userCabang),
                orderBy("createdAt", "desc"),
                limit(DEFAULT_PAGE_SIZE)
             );
          }

          const querySnapshot = await getDocs(q);
          const laporanData = querySnapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
          } as Laporan));
          setLaporan(laporanData);
        } catch (error) {
          console.error("Error fetching laporan: ", error);
        } finally {
          setLoading(false);
        }
      }
    });
    return () => unsubscribe();
  }, []);

  const handleDeleteClick = (laporan: Laporan) => {
    setSelectedLaporan(laporan);
    setShowDeleteModal(true);
  };

  const confirmDelete = async () => {
    if (selectedLaporan) {
      try {
        await deleteDoc(doc(db, "laporan_bulanan", selectedLaporan.id));
        setLaporan(laporan.filter(item => item.id !== selectedLaporan.id));
        alert("Laporan berhasil dihapus.");
      } catch (error) {
        console.error("Error deleting document: ", error);
        alert("Gagal menghapus laporan.");
      } finally {
        setShowDeleteModal(false);
        setSelectedLaporan(null);
      }
    }
  };

  const handleDownloadPDF = async (laporan: Laporan) => {
    if (downloadStatus[laporan.id] === 'downloading') return;

    try {
      setDownloadStatus(prev => ({ ...prev, [laporan.id]: 'downloading' }));
      const docRef = doc(db, "laporan_bulanan", laporan.id);
      const docSnap = await getDoc(docRef);
      
      if (docSnap.exists()) {
        const data = docSnap.data() as Laporan; // Cast to Laporan interface
        const doc = new jsPDF();
        
        // Header with Logo
        const logoUrl = '/logo.png'; // Path from public folder
        const logoData = await loadImage(logoUrl);
        doc.addImage(logoData, 'PNG', 14, 15, 25, 25);

        doc.setFontSize(22);
        doc.setFont("helvetica", "bold");
        doc.text("LAPORAN BULANAN", 45, 26);
        
        doc.setFontSize(18);
        doc.setFont("helvetica", "normal");
        doc.text("Main Riang Islamic Preschool", 45, 34);

        doc.setFontSize(10);
        doc.text(`Cabang: ${data.informasiDasar.cabang}`, 14, 47);
        doc.text(`Periode: ${data.informasiDasar.bulan} - ${data.informasiDasar.semester}`, 14, 54);
        doc.text(`Disusun Oleh: ${data.informasiDasar.disusunOleh}`, 14, 61);

        let finalY = 72;

        // A. Ringkasan Eksekutif
        doc.setFont("helvetica", "bold");
        doc.setFontSize(14);
        doc.text("A. Ringkasan Eksekutif", 14, finalY);
        finalY += 5;
        
        const ringkasanData = [
            ["Capaian Pembelajaran", data.ringkasanEksekutif?.capaianPembelajaran || "-"],
            ["Kinerja SDM", data.ringkasanEksekutif?.kinerjaSDM || "-"],
            ["Keuangan", data.ringkasanEksekutif?.keuangan || "-"],
            ["PPDB", data.ringkasanEksekutif?.ppdb || "-"],
            ["Isu Strategis", data.ringkasanEksekutif?.isuStrategis || "-"]
        ];

        autoTable(doc, {
            startY: finalY,
            head: [['Aspek', 'Uraian']],
            body: ringkasanData,
            theme: 'grid',
            didParseCell: (data) => { if (data.section === 'head') doc.setFont("helvetica", "bold"); },
            headStyles: { fillColor: [88, 28, 135] },
            columnStyles: { 0: { cellWidth: 50 } }
        });
        finalY = (doc as any).lastAutoTable.finalY + 15;

        // B. Capaian OKR
        if (finalY > 250) { doc.addPage(); finalY = 20; }
        doc.setFont("helvetica", "bold");
        doc.text("B. Capaian OKR", 14, finalY);
        finalY += 5;

        const okrData = [
            ["Pembelajaran", data.capaianOKR?.pembelajaran || "-"],
            ["Budaya Kerja", data.capaianOKR?.budayaKerja || "-"],
            ["Kebersihan", data.capaianOKR?.kebersihan || "-"],
            ["Operasional", data.capaianOKR?.operasional || "-"],
            ["Branding", data.capaianOKR?.branding || "-"]
        ];

        autoTable(doc, {
            startY: finalY,
            head: [['Aspek', 'Uraian']],
            body: okrData,
            theme: 'grid',
            headStyles: { fillColor: [88, 28, 135] },
            columnStyles: { 0: { cellWidth: 50 } }
        });
        finalY = (doc as any).lastAutoTable.finalY + 15;

        // C. Capaian PPDB
        if (finalY > 250) { doc.addPage(); finalY = 20; }
        doc.setFont("helvetica", "bold");
        doc.text("C. Capaian PPDB", 14, finalY);
        finalY += 5;

        const capaianPPDB = data.capaianPPDB || {};
        const totalTarget = Object.values(capaianPPDB).reduce((sum: number, val: any) => sum + Number(val.target || 0), 0);
        const totalCapaian = Object.values(capaianPPDB).reduce((sum: number, val: any) => sum + Number(val.capaian || 0), 0);
        const totalSisa = totalTarget - totalCapaian;
        const totalProsentase = totalTarget > 0 ? ((totalCapaian / totalTarget) * 100).toFixed(1) : '0.0';

        const ppdbBody = Object.entries(capaianPPDB)
            .sort(([a], [b]) => a.localeCompare(b)) // Urutkan alfabetis berdasarkan nama kelas
            .map(([kelas, val]: any) => {
                const target = Number(val.target || 0);
                const capaian = Number(val.capaian || 0);
                const sisa = target - capaian;
                const prosentase = target > 0 ? ((capaian / target) * 100).toFixed(1) : '0.0';
                return [kelas, target, capaian, sisa, `${prosentase}%`];
            });
        
        autoTable(doc, {
            startY: finalY,
            head: [['Kelas', 'Target', 'Capaian', 'Sisa', '%']],
            body: ppdbBody,
            foot: [['Total', totalTarget, totalCapaian, totalSisa, `${totalProsentase}%`]],
            theme: 'striped',
            headStyles: { fillColor: [88, 28, 135] },
            footStyles: { fillColor: [241, 245, 249], textColor: 20, fontStyle: 'bold' }
        });
        finalY = (doc as any).lastAutoTable.finalY + 15;

        // D. Keuangan Singkat
        if (finalY > 250) { doc.addPage(); finalY = 20; }
        doc.setFont("helvetica", "bold");
        doc.text("D. Keuangan Singkat", 14, finalY);
        finalY += 5;

        const keuanganBody = (data.keuanganSingkat || []).map((item: any) => [
            item.pos, item.pengajuan, item.realisasi, item.catatan
        ]);

        autoTable(doc, {
            startY: finalY,
            head: [['Pos', 'Pengajuan', 'Realisasi', 'Catatan']],
            body: keuanganBody,
            theme: 'striped',
            headStyles: { fillColor: [88, 28, 135] }
        });
        finalY = (doc as any).lastAutoTable.finalY + 15;

        // E. Jumlah Siswa
        if (finalY > 250) { doc.addPage(); finalY = 20; }
        doc.setFont("helvetica", "bold");
        doc.text("E. Jumlah Siswa", 14, finalY);
        finalY += 5;

        const siswaBody = Object.entries(data.jumlahSiswa || {})
            .sort(([a], [b]) => a.localeCompare(b)) // Urutkan alfabetis berdasarkan nama kelas
            .map(([kelas, val]: any) => [
                kelas, val.jumlah, val.keterangan
            ]);

        autoTable(doc, {
            startY: finalY,
            head: [['Kelas', 'Jumlah', 'Keterangan']],
            body: siswaBody,
            theme: 'striped',
            headStyles: { fillColor: [88, 28, 135] }
        });
        finalY = (doc as any).lastAutoTable.finalY + 15;

        // F. Isu Strategis
        if (finalY > 230) { doc.addPage(); finalY = 20; }
        doc.setLineHeightFactor(1.5);
        doc.setFont("helvetica", "bold");
        doc.text("F. Isu Strategis", 14, finalY);
        finalY += 2;
        
        autoTable(doc, {
            startY: finalY,
            body: [[data.isuStrategis || "-"]],
            theme: 'plain',
            styles: { fontSize: 10, cellPadding: { top: 2, right: 0, bottom: 2, left: 0 } },
            columnStyles: { 0: { cellWidth: 180 } }
        });
        finalY = (doc as any).lastAutoTable.finalY + 15;

        // G. Rekomendasi Kegiatan
        if (finalY > 230) { doc.addPage(); finalY = 20; }
        doc.setLineHeightFactor(1.5);
        doc.setFont("helvetica", "bold");
        doc.text("G. Rekomendasi Kegiatan", 14, finalY);
        finalY += 2;

        autoTable(doc, {
            startY: finalY,
            body: [[data.rekomendasiKegiatan || "-"]],
            theme: 'plain',
            styles: { fontSize: 10, cellPadding: { top: 2, right: 0, bottom: 2, left: 0 } },
            columnStyles: { 0: { cellWidth: 180 } }
        });
        finalY = (doc as any).lastAutoTable.finalY + 15;

        // H. Rencana Agenda
        if (finalY > 230) { doc.addPage(); finalY = 20; }
        doc.setLineHeightFactor(1.5);
        doc.setFont("helvetica", "bold");
        doc.text("H. Rencana Agenda", 14, finalY);
        finalY += 7;
        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        doc.text(`Tema: ${data.rencanaAgenda?.tema || "-"}`, 14, finalY);
        finalY += 6; // Beri jarak yang cukup sebelum memulai blok deskripsi

        // Gunakan autoTable untuk Deskripsi agar dinamis mengikuti panjang teks dan handle page break otomatis
        autoTable(doc, {
            startY: finalY,
            body: [[`Deskripsi: ${data.rencanaAgenda?.deskripsi || "-"}`]],
            theme: 'plain',
            styles: { fontSize: 10, cellPadding: { top: 0, right: 0, bottom: 2, left: 0 }, overflow: 'linebreak' },
            columnStyles: { 0: { cellWidth: 180 } }
        });
        finalY = (doc as any).lastAutoTable.finalY + 5;

        const agendaBody = (data.rencanaAgenda?.detail || []).map((item: any) => [
            item.tanggal, item.kegiatan
        ]);

        autoTable(doc, {
            startY: finalY,
            head: [['Tanggal', 'Kegiatan']],
            body: agendaBody,
            theme: 'striped',
            headStyles: { fillColor: [88, 28, 135] }
        });
        finalY = (doc as any).lastAutoTable.finalY + 15;

        // I. Dokumentasi
        if (data.dokumentasi && data.dokumentasi.length > 0) {
            doc.addPage();
            finalY = 20;
            doc.setFontSize(14);
            doc.setFont("helvetica", "bold");
            doc.text("I. Dokumentasi Kegiatan", 14, finalY);
            finalY += 10;

            let xPos = 14;
            let yPos = finalY; // Adjusted for portrait
            const imgWidth = 60; // Adjusted for portrait
            const imgHeight = (16 / 9) * imgWidth; // Calculate height for 9:16 ratio

            for (let i = 0; i < data.dokumentasi.length; i++) {
                const item = data.dokumentasi[i]; // Now an object {url: string, description: string}
                const url = item.url;
                if (url) {
                    try {
                        const imgData = await loadImage(url);
                        
                        if (xPos + imgWidth > 200) {
                            xPos = 14;
                            yPos += imgHeight + 10;
                        }
                        if (yPos + imgHeight > 280) {
                            doc.addPage();
                            yPos = 20;
                            xPos = 14;
                        }

                        doc.addImage(imgData, 'JPEG', xPos, yPos, imgWidth, imgHeight);
                        // Add description below image
                        doc.setFontSize(8); // Smaller font for description
                        doc.setFont("helvetica", "normal");
                        doc.text(item.description, xPos + (imgWidth / 2), yPos + imgHeight + 7, { maxWidth: imgWidth, align: 'center' });
                        xPos += imgWidth + 10;
                    } catch (e) {
                        console.error("Failed to load image for PDF", e);
                    }
                }
            }
        }

        doc.save(`Laporan_${data.informasiDasar.cabang}_${data.informasiDasar.bulan}.pdf`);
        setDownloadStatus(prev => ({ ...prev, [laporan.id]: 'finished' }));

        // Kembalikan ke ikon semula setelah 3 detik
        setTimeout(() => {
          setDownloadStatus(prev => ({ ...prev, [laporan.id]: 'idle' }));
        }, 3000);
      }
    } catch (error) {
      console.error("Error generating PDF:", error);
      alert("Gagal mendownload PDF. Pastikan library jspdf terinstall.");
      setDownloadStatus(prev => ({ ...prev, [laporan.id]: 'idle' }));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-gray-800">Laporan Bulanan</h1>
        <div className="flex gap-2">
            <Link
              href="/admin/laporan/bulanan/buat"
              className="bg-[#581c87] text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-[#45156b] transition"
            >
              <Plus className="w-4 h-4" /> Buat Laporan
            </Link>
        </div>
      </div>

      {/* Tabel Data */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600 min-w-[600px]">
          <thead className="bg-gray-50 text-gray-900 font-semibold border-b">
            <tr>
              <th className="p-4 w-16">No</th>
              <th className="p-4">Semester</th>
              <th className="p-4">Bulan</th>
              <th className="p-4">Cabang</th>
              <th className="p-4">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {loading ? (
              <tr><td colSpan={5} className="p-8 text-center">Memuat data...</td></tr>
            ) : laporan.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center">Data tidak ditemukan.</td></tr>
            ) : (
              laporan.map((item, index) => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="p-4 text-center">{index + 1}</td>
                  <td className="p-4 font-medium text-gray-900">{item.informasiDasar.semester}</td>
                  <td className="p-4">{item.informasiDasar.bulan}</td>
                  <td className="p-4">{item.informasiDasar.cabang}</td>
                  <td className="p-4 flex gap-2">
                    <button 
                      onClick={() => handleDownloadPDF(item)} 
                      disabled={downloadStatus[item.id] === 'downloading'}
                      className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition disabled:opacity-50 min-w-[40px] flex items-center justify-center" 
                      title="Download PDF"
                    >
                      {downloadStatus[item.id] === 'downloading' ? (
                        <span className="text-[10px] font-bold animate-pulse">PROSES...</span>
                      ) : downloadStatus[item.id] === 'finished' ? (
                        <span className="text-[10px] font-bold text-green-600">SELESAI</span>
                      ) : (
                        <Printer className="w-4 h-4" />
                      )}
                    </button>
                    <Link href={`/admin/laporan/bulanan/buat?id=${item.id}`} className="p-2 text-[#581c87] hover:bg-[#581c87]/10 rounded-lg transition" title="Edit">
                      <Edit className="w-4 h-4" />
                    </Link>
                    <button 
                      onClick={() => handleDeleteClick(item)}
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

       {/* Modal Konfirmasi Hapus */}
       {showDeleteModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white p-6 rounded-lg shadow-xl w-full max-w-md">
            <h2 className="text-xl font-bold mb-4">Konfirmasi Hapus</h2>
            <p>Apakah Anda yakin ingin menghapus laporan untuk bulan <span className="font-semibold">{selectedLaporan?.informasiDasar.bulan}</span> semester <span className="font-semibold">{selectedLaporan?.informasiDasar.semester}</span>?</p>
            <div className="mt-6 flex justify-end space-x-3">
              <button
                onClick={() => setShowDeleteModal(false)}
                className="bg-gray-200 text-gray-800 px-4 py-2 rounded-lg hover:bg-gray-300 transition"
              >
                Batal
              </button>
              <button
                onClick={confirmDelete}
                className="bg-red-600 text-white px-4 py-2 rounded-lg hover:bg-red-700 transition"
              >
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
