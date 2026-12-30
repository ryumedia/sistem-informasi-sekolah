"use client";

import { useState } from "react";
import { X, Download, Loader2 } from "lucide-react";
import { toPng } from "html-to-image";
import IdCard, { IdCardData } from "@/components/IdCard";

export default function IdCardModal({ data, onClose }: { data: IdCardData; onClose: () => void }) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");

  const handleDownload = async () => {
    setError("");
    setDownloading(true);
    try {
      // Elemen kartu diberi id agar bisa dirender oleh html-to-image
      const node = document.getElementById("id-card-render");
      if (!node) throw new Error("Kartu tidak ditemukan.");

      // html-to-image butuh gambar & font sudah dimuat
      const dataUrl = await toPng(node, {
        pixelRatio: 3, // ± 972×1542 px → setara ~300dpi untuk ukuran 54×85,6 mm
        cacheBust: true,
        backgroundColor: "#ffffff",
      });

      const namaFile = `ID-Card_${data.nama || "user"}_${data.jenis}`
        .replace(/[^\w\-]+/g, "_")
        .replace(/_+/g, "_")
        .replace(/_$/, "");
      const link = document.createElement("a");
      link.download = `${namaFile}.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      console.error("Gagal membuat PNG ID Card:", err);
      setError("Gagal membuat gambar. Coba lagi.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/70 z-50 flex justify-center items-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-xs p-5 relative text-center">
        <button
          onClick={onClose}
          className="absolute top-3 right-3 p-2 rounded-full hover:bg-gray-100"
        >
          <X className="w-5 h-5 text-gray-500" />
        </button>

        <h3 className="text-lg font-bold text-gray-800 mb-4">ID Card Anda</h3>

        <div className="flex justify-center">
          <div id="id-card-render" className="rounded-2xl overflow-hidden">
            <IdCard data={data} />
          </div>
        </div>

        {error && <p className="text-xs text-red-600 mt-3">{error}</p>}

        <button
          onClick={handleDownload}
          disabled={downloading}
          className="mt-4 w-full bg-[#581c87] text-white py-2 rounded-lg text-sm font-medium hover:bg-[#45156b] transition flex items-center justify-center gap-2 disabled:opacity-60"
        >
          {downloading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Membuat gambar...
            </>
          ) : (
            <>
              <Download className="w-4 h-4" /> Download PNG
            </>
          )}
        </button>
      </div>
    </div>
  );
}