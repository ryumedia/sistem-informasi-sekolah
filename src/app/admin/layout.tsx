"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import Image from "next/image";
import { auth, db } from "@/lib/firebase";
import { UserProvider } from "@/contexts/UserContext";
import { onAuthStateChanged } from "firebase/auth";
import { collection, query, where, getDocs } from "firebase/firestore";
import { ChevronDown, ChevronRight, ArrowLeft, Menu, X, Loader2 } from "lucide-react";
import { normalizeRole } from "@/lib/roles";
import { readBadgeCounts, subscribeBadgeCounts } from "@/lib/badgeCounts";

// "Asisten Guru" memiliki akses yang sama dengan "Guru" di Panel Admin
const hasRoleAccess = (allowedRoles: string[] | undefined, role: string) =>
  !role ? true : !!allowedRoles && allowedRoles.includes(normalizeRole(role));

interface AdminUserData {
  id?: string;
  nama?: string;
  email?: string;
  role?: string;
  cabang?: string;
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [userData, setUserData] = useState<AdminUserData | null>(null);
  const [expandedMenu, setExpandedMenu] = useState<string | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [pengajuanCount, setPengajuanCount] = useState(0);
  const [isAuthDataLoaded, setIsAuthDataLoaded] = useState(false); // New state
  const [realisasiCount, setRealisasiCount] = useState(0);

  useEffect(() => {
    // 1. Ambil data user dari cache lokal (localStorage) segera untuk instant loading
    const cachedUser = localStorage.getItem('user_data');
    if (cachedUser) {
      try {
        const parsed = JSON.parse(cachedUser);
        setUserData(parsed);
        setIsAuthDataLoaded(true); // Langsung tandai auth data siap jika cache ada!
      } catch (e) {
        console.error("Error parsing cached user_data:", e);
      }
    }

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        // Set data minimal dari Auth object secara INSTAN jika belum ada userData
        setUserData((prev: AdminUserData | null) => {
          if (prev) return prev;
          return {
            nama: currentUser.displayName || currentUser.email?.split('@')[0] || "User",
            email: currentUser.email || "",
            role: ""
          };
        });
        setIsAuthDataLoaded(true); // Buka layar langsung tanpa menunggu query Firestore

        // Ambil data detail user dari Firestore di background
        try {
          const q = query(collection(db, "guru"), where("email", "==", currentUser.email));
          const querySnapshot = await getDocs(q);

          if (!querySnapshot.empty) {
            const data = querySnapshot.docs[0].data();
            setUserData(data);
            localStorage.setItem('user_data', JSON.stringify(data));
          }
        } catch (error) {
          console.error("Error fetching user data from Firestore:", error);
        } finally {
          setIsAuthDataLoaded(true);
        }
      } else {
        setUserData(null);
        localStorage.removeItem('user_data');
        setIsAuthDataLoaded(true);
      }
    });
    return () => unsubscribe();
  }, []);

  // Redirect dari /admin ke /admin/performance untuk role yang tidak berhak
  useEffect(() => {
    if (!isAuthDataLoaded) return;

    const dashboardRoles = ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"];
    if (pathname === '/admin') {
      const role = normalizeRole(userData?.role);
      if (role && !dashboardRoles.includes(role)) {
        router.replace('/admin/performance');
      }
    }
  }, [pathname, router, userData, isAuthDataLoaded]);

  // Badge notifikasi sidebar.
  // Catatan: dulu di sini ada 2 `onSnapshot` ke SELURUH koleksi `pengajuan`.
  // Listener itu membaca ulang semua dokumen setiap ada perubahan dan berjalan
  // di setiap halaman admin -> sangat boros kuota (penyebab "Quota exceeded").
  // Sekarang angka badge hanya dibaca dari store lokal yang diisi halaman
  // Pengajuan/Realisasi setelah datanya sendiri dimuat.
  useEffect(() => {
    const apply = (counts: { pengajuan: number; realisasi: number }) => {
      setPengajuanCount(counts.pengajuan);
      setRealisasiCount(counts.realisasi);
    };
    apply(readBadgeCounts());
    return subscribeBadgeCounts(apply);
  }, []);

  const toggleMenu = (name: string) => {
    setExpandedMenu(expandedMenu === name ? null : name);
  };

  const allMenuItems = [
    { name: "Dashboard", href: "/admin", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"] },
    { name: "Data Siswa", href: "/admin/siswa", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan", "Guru", "Caregiver"] },
    { name: "Data Guru", href: "/admin/guru", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"] },
    { name: "Performance", href: "/admin/performance", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan", "Guru", "Caregiver"] },
    {
      name: "Akademik",
      href: "#",
      roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"],
      submenu: [
        { name: "Tahap Perkembangan", href: "/admin/Akademik/perkembangan", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
        { name: "Indikator", href: "/admin/Akademik/indikator", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
        { name: "Area", href: "/admin/Akademik/7habits", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
        { name: "Trilogi Mainriang", href: "/admin/Akademik/trilogi", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
        { name: "RPPH", href: "/admin/Akademik/rpph", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
      ]
    },
    {
      name: "Penilaian",
      href: "#",
      roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"],
      submenu: [
        { name: "Kategori Penilaian", href: "/admin/penilaian/kategori-penilaian", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
        { name: "Kriteria Nilai", href: "/admin/penilaian/kriteria-nilai", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
        { name: "Nilai Perkembangan", href: "/admin/penilaian/nilai-perkembangan", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
        { name: "Nilai Indikator", href: "/admin/penilaian/nilai-indikator", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
        { name: "Nilai Trilogi", href: "/admin/penilaian/nilai-trilogi", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
        { name: "Info Tambahan", href: "/admin/penilaian/info-tambahan", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
        { name: "Rapor", href: "/admin/penilaian/rapor", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan"] },
      ]
    },
    {
      name: "Daycare",
      href: "#",
      roles: ["Admin", "Kepala Sekolah", "Caregiver", "Direktur", "Yayasan"],
      submenu: [
        { name: "Data Aktivitas", href: "/admin/daycare/data-aktivitas", roles: ["Admin", "Kepala Sekolah", "Caregiver", "Direktur", "Yayasan"] },
        { name: "Aktivitas Harian", href: "/admin/daycare/aktivitas-harian", roles: ["Admin", "Kepala Sekolah", "Caregiver", "Direktur", "Yayasan"] },
        { name: "Pertumbuhan Anak", href: "/admin/daycare/pertumbuhan-anak", roles: ["Admin", "Kepala Sekolah", "Caregiver", "Direktur", "Yayasan"] },
      ]
    },
    {
      name: "Informasi",
      href: "#",
      roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan", "Caregiver"],
      submenu: [
        { name: "Jadwal", href: "/admin/informasi/jadwal", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan", "Caregiver"] },
        { name: "Kegiatan", href: "/admin/informasi/kegiatan", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan", "Caregiver"] },
        { name: "Acara", href: "/admin/informasi/acara", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan", "Caregiver"] },
        { name: "Pengumuman", href: "/admin/informasi/pengumuman", roles: ["Admin", "Kepala Sekolah", "Guru", "Direktur", "Yayasan", "Caregiver"] },
        { name: "Dokumen", href: "/admin/informasi/dokumen", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"] },
      ]
    },
    {
      name: "Laporan",
      href: "#",
      roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"],
      submenu: [
        { name: "Laporan Bulanan", href: "/admin/laporan/bulanan", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"] },
      ]
    },
    {
      name: "Keuangan",
      href: "#",
      roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan", "Guru", "Caregiver"],
      submenu: [
        { name: "Pengajuan", href: "/admin/keuangan/pengajuan", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan", "Guru", "Caregiver"] },
        { name: "Anggaran", href: "/admin/keuangan/anggaran", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"] },
        { name: "Realisasi", href: "/admin/keuangan/realisasi", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan", "Guru", "Caregiver"] },
        { name: "Arus Kas", href: "/admin/keuangan/aruskas", roles: ["Admin", "Direktur", "Yayasan", "Kepala Sekolah"] },
      ]
    },
    {
      name: "Biaya Sekolah",
      href: "#",
      roles: ["Admin", "Direktur", "Yayasan", "Kepala Sekolah"], // Sesuaikan dengan role yang berhak mengakses
      submenu: [
        { name: "Jenis Biaya", href: "/admin/biaya/jenis-biaya", roles: ["Admin", "Direktur", "Yayasan", "Kepala Sekolah"] },
        { name: "Overtime", href: "/admin/biaya/overtime", roles: ["Admin", "Direktur", "Yayasan", "Kepala Sekolah"] },
        { name: "Penagihan", href: "/admin/biaya/penagihan", roles: ["Admin", "Direktur", "Yayasan", "Kepala Sekolah"] },
        { name: "Penerimaan", href: "/admin/biaya/penerimaan", roles: ["Admin", "Direktur", "Yayasan", "Kepala Sekolah"] },
      ]
    },
    {
      name: "Pengaturan",
      href: "#",
      roles: ["Admin", "Yayasan"],
      submenu: [
        { name: "Pengaturan Keuangan", href: "/admin/pengaturan/keuangan", roles: ["Admin", "Yayasan"] },
        { name: "Pengaturan Cabang", href: "/admin/pengaturan/cabang", roles: ["Admin", "Yayasan"] },
        { name: "Pengaturan Jenjang", href: "/admin/pengaturan/jenjang-kelas", roles: ["Admin", "Yayasan"] },
        { name: "Pengaturan Kelas", href: "/admin/pengaturan/kelas", roles: ["Admin", "Yayasan"] },
        { name: "Pengaturan Semester", href: "/admin/pengaturan/performance", roles: ["Admin", "Yayasan"] },
        { name: "Transportasi", href: "/admin/pengaturan/transportasi", roles: ["Admin", "Yayasan"] },
        { name: "Pendidikan", href: "/admin/pengaturan/pendidikan", roles: ["Admin", "Yayasan"] },
        { name: "Pekerjaan", href: "/admin/pengaturan/pekerjaan", roles: ["Admin", "Yayasan"] },
        { name: "Penghasilan", href: "/admin/pengaturan/penghasilan", roles: ["Admin", "Yayasan"] }
      ]
    },
    {
      name: "Rekrutmen",
      href: "#",
      roles: ["Admin", "Direktur", "Yayasan", "Kepala Sekolah"],
      submenu: [
        { name: "Program", href: "/admin/rekrutmen/program", roles: ["Admin", "Direktur", "Yayasan"] },
        { name: "Pelamar", href: "/admin/rekrutmen/pelamar", roles: ["Admin", "Direktur", "Yayasan", "Kepala Sekolah"] },
      ]
    },
    {
      name: "Agenda", href: "/admin/agenda", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"] },
    { name: "Survey", href: "/admin/survey", roles: ["Admin", "Kepala Sekolah", "Direktur"] },
    { name: "Pendataan", href: "/admin/pendataan", roles: ["Admin", "Kepala Sekolah", "Direktur"] },
    {
      name: "Pendaftaran",
      href: "#",
      roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"],
      submenu: [
        { name: "Trial Class", href: "/admin/pendaftaran/trial-class", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"] },
        { name: "Siswa Baru", href: "/admin/pendaftaran/siswa-baru", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"] },
        { name: "Kelas Tematik", href: "/admin/pendaftaran/tematik", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"] },
        { name: "Lokasi Program", href: "/admin/pendaftaran/lokasi-program", roles: ["Admin", "Kepala Sekolah", "Direktur", "Yayasan"] },
      ]
    },
    {
      name: "Notifikasi",
      href: "#",
      roles: ["Admin", "Yayasan"],
      submenu: [
        { name: "Siswa Baru", href: "/admin/notifikasi/siswa-baru", roles: ["Admin", "Yayasan"] },
        { name: "Akun Baru", href: "/admin/notifikasi/akun-baru", roles: ["Admin", "Yayasan"] },
        { name: "Pembayaran", href: "/admin/notifikasi/pembayaran", roles: ["Admin", "Yayasan"] },
        { name: "Tagihan", href: "/admin/notifikasi/tagihan", roles: ["Admin", "Yayasan"] },
        { name: "Trial Class", href: "/admin/notifikasi/trial-class", roles: ["Admin", "Yayasan"] },
        { name: "Jadwal", href: "/admin/notifikasi/jadwal", roles: ["Admin", "Yayasan"] },
      ]
    },
  ];

  // Filter menu items based on user's role
  const currentRole = normalizeRole(userData?.role);
  const menuItems = allMenuItems
    .filter(item => hasRoleAccess(item.roles, currentRole))
    .map(item => {
      if (item.submenu) {
        return {
          ...item,
          submenu: item.submenu.filter(subItem => hasRoleAccess(subItem.roles, currentRole))
        };
      }
      return item;
    });

  return (
    <div className="flex h-screen bg-gray-100 font-sans">
      {/* Mobile Overlay (Background Gelap saat menu terbuka) */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 md:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar (Responsive: Slide-in di Mobile, Tetap di Desktop) */}
      <aside className={`
        fixed inset-y-0 left-0 z-50 w-64 bg-[#581c87] text-white flex flex-col transition-transform duration-300 ease-in-out
        md:relative md:translate-x-0
        ${isMobileMenuOpen ? "translate-x-0" : "-translate-x-full"}
      `}>
        <div className="p-6 border-b border-[#45156b] flex flex-col items-center text-center relative">
          {/* Tombol Close di Mobile */}
          <button onClick={() => setIsMobileMenuOpen(false)} className="absolute top-4 right-4 md:hidden text-purple-200 hover:text-white">
            <X className="w-5 h-5" />
          </button>

          <div className="mb-3 bg-white p-2 rounded-full">
            <Image src="/logo.png" alt="Logo" width={40} height={40} className="object-contain" />
          </div>
          <h2 className="text-xl font-bold tracking-tight">{userData?.role || "SIS Admin"}</h2>
          <p className="text-xs text-purple-200 mt-1">{userData?.cabang || "Sistem Informasi Sekolah"}</p>
        </div>

        <nav className="flex-1 p-4 space-y-2 overflow-y-auto">
          {menuItems.map((item) => {
            // Logika untuk Menu dengan Submenu
            if (item.submenu) {
              const isExpanded = expandedMenu === item.name;
              const isActiveParent = item.submenu.some(sub => pathname === sub.href);

              // Hitung Badge Parent (Khusus Keuangan)
              let parentBadge = 0;
              if (item.name === "Keuangan") {
                parentBadge = pengajuanCount + realisasiCount;
              }

              return (
                <div key={item.name}>
                  <button
                    onClick={() => toggleMenu(item.name)}
                    className={`w-full flex items-center justify-between px-4 py-3 rounded-lg text-sm font-medium transition ${isActiveParent || isExpanded ? "text-white" : "text-purple-100 hover:bg-[#45156b]"
                      }`}
                  >
                    <span>{item.name}</span>
                    <div className="flex items-center gap-2">
                      {parentBadge > 0 && (
                        <span className="bg-red-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                          {parentBadge}
                        </span>
                      )}
                      {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="ml-4 mt-1 space-y-1 border-l border-[#45156b] pl-2">
                      {item.submenu.map((subItem) => {
                        const isSubActive = pathname === subItem.href;

                        // Logic Badge
                        let badge = 0;
                        if (subItem.name === "Pengajuan") badge = pengajuanCount;
                        if (subItem.name === "Realisasi") badge = realisasiCount;

                        return (
                          <Link
                            key={subItem.name}
                            href={subItem.href}
                            onClick={() => setIsMobileMenuOpen(false)} // Tutup menu saat link diklik
                            className={`flex items-center justify-between px-4 py-2 rounded-lg text-sm transition ${isSubActive ? "bg-[#ff984e] text-white shadow-sm" : "text-purple-200 hover:text-white hover:bg-[#45156b]"
                              }`}
                          >
                            <span>{subItem.name}</span>
                            {badge > 0 && (
                              <span className="bg-red-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full ml-2" title={`${badge} Item Perlu Tindakan`}>
                                {badge}
                              </span>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }

            // Logika untuk Menu Biasa
            const isActive = item.href === "/admin"
              ? pathname === "/admin"
              : item.href !== "#" && pathname.startsWith(item.href);

            return (
              <Link
                key={item.name}
                href={item.href}
                onClick={() => setIsMobileMenuOpen(false)} // Tutup menu saat link diklik
                className={`block px-4 py-3 rounded-lg text-sm font-medium transition ${isActive
                    ? "bg-[#ff984e] text-white shadow-sm"
                    : "hover:bg-[#45156b] text-purple-100"
                  }`}
              >
                {item.name}
              </Link>
            );
          })}
        </nav>

      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Top Header Admin */}
        <header className="h-16 bg-white shadow-sm flex items-center justify-between px-4 md:px-8">
          <div className="flex items-center gap-3">
            {/* Tombol Hamburger (Hanya muncul di Mobile) */}
            <button
              onClick={() => setIsMobileMenuOpen(true)}
              className="md:hidden p-1 text-gray-600 hover:bg-gray-100 rounded-lg"
            >
              <Menu className="w-6 h-6" />
            </button>
            <h3 className="text-gray-700 font-semibold">Dashboard Overview</h3>
          </div>

          <div className="flex items-center gap-4">
            <Link href="/" className="flex items-center gap-2 text-sm text-gray-500 hover:text-[#581c87] transition">
              <ArrowLeft className="w-4 h-4" />
              <span>Kembali ke Web</span>
            </Link>
            <div className="w-px h-6 bg-gray-200"></div>
            <div className="w-8 h-8 bg-[#581c87]/10 rounded-full flex items-center justify-center text-[#581c87] font-bold">
              {userData?.nama ? userData.nama.charAt(0).toUpperCase() : "A"}
            </div>
            <div className="flex flex-col text-right">
              <span className="text-sm font-medium text-gray-800">{userData?.nama || "Memuat..."}</span>
              <span className="text-xs text-gray-500">{userData?.email || ""}</span>
            </div>
          </div>
        </header>

        {/* Page Content wrapped with UserProvider */}
        <UserProvider value={{ userData, isAuthDataLoaded }}>
          <main className="flex-1 overflow-y-auto p-8">
            {isAuthDataLoaded ? (
              children
            ) : (
              <div className="w-full text-center py-20"><Loader2 className="w-8 h-8 animate-spin text-[#581c87] mx-auto" /><p className="text-sm text-gray-500 mt-2">Memuat data pengguna...</p></div>
            )}
          </main>
        </UserProvider>
      </div>
    </div>
  );
}
