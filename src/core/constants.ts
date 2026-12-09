// src/core/constants.ts
import { AssessorCategory, DivisionType, ProductionStage, UserRole } from './types';

export const APP_CONFIG = {
  appName: 'SP-PPT',
  schoolName: 'SMP Negeri 10 Samarinda',
  tagline: 'Sistem Penilaian & Manajemen Proyek Produksi Teater Kelas IX',
  academicYear: '2025/2026',
  logoSchool: 'https://iili.io/nBiviCX.png',
  logoMapel: 'https://iili.io/nap50AB.png',
  bgMotif: 'https://iili.io/nJ1Rcj1.png',
};

export const TEACHER_INVITE_CODE = 'SPPPT-GURU-2025!';

export const COLOR_PALETTE = {
  primary: '#D4AF37',
  primaryDark: '#B8972E',
  secondary: '#2E5090',
  secondaryDark: '#1E3A6E',
  success: '#27AE60',
  warning: '#E67E22',
  danger: '#E74C3C',
  info: '#3498DB',
  neutral: '#95A5A6',
  dark: '#1A1A1A',
};

// ─── TAHAPAN & BOBOT (Sesuai Spesifikasi Poin 3) ───
export const STAGES: { id: ProductionStage; name: string; defaultWeight: number; color: string }[] = [
  { id: 'PERSIAPAN', name: 'Tahap 1: Persiapan', defaultWeight: 15, color: 'border-amber-500 text-amber-600 bg-amber-50' },
  { id: 'PELAKSANAAN', name: 'Tahap 2: Pelaksanaan', defaultWeight: 20, color: 'border-blue-500 text-blue-600 bg-blue-50' },
  { id: 'PERTUNJUKAN', name: 'Tahap 3: Pertunjukan', defaultWeight: 30, color: 'border-purple-500 text-purple-600 bg-purple-50' },
  { id: 'PASCA', name: 'Tahap 4: Evaluasi', defaultWeight: 15, color: 'border-emerald-500 text-emerald-600 bg-emerald-50' },
];

export const DIVISIONS: { id: DivisionType; color: string; badgeColor: string; description: string }[] = [
  { id: 'Pengurus Inti', color: '#D4AF37', badgeColor: 'bg-amber-100 text-amber-800 border-amber-300', description: 'Pimpinan Produksi, Sekretaris, Bendahara' },
  { id: 'Pemeran', color: '#E74C3C', badgeColor: 'bg-rose-100 text-rose-800 border-rose-300', description: 'Sutradara, Asisten Sutradara, dan Para Aktor/Aktris (Pemeran)' },
  { id: 'Perlengkapan', color: '#2E5090', badgeColor: 'bg-blue-100 text-blue-800 border-blue-300', description: 'Manajemen properti, set alat, dan inventaris' },
  { id: 'Publikasi & Dokumentasi', color: '#27AE60', badgeColor: 'bg-emerald-100 text-emerald-800 border-emerald-300', description: 'Poster, kalender konten, foto, video, BTS' },
  { id: 'Tata Panggung', color: '#8E44AD', badgeColor: 'bg-purple-100 text-purple-800 border-purple-300', description: 'Desain set panggung, tata cahaya, konstruksi, gladi kering' },
  { id: 'Tata Rias', color: '#E91E63', badgeColor: 'bg-pink-100 text-pink-800 border-pink-300', description: 'Face chart, rias karakter/fantasi, sterilisasi alat' },
  { id: 'Tata Busana', color: '#3F51B5', badgeColor: 'bg-indigo-100 text-indigo-800 border-indigo-300', description: 'Desain kostum, ukuran pemeran, fitting, quick change' },
  { id: 'Tata Musik & Suara', color: '#00BCD4', badgeColor: 'bg-cyan-100 text-cyan-800 border-cyan-300', description: 'Konsep musik, cue sheet audio, sound check' },
];

// ─── NORMALISASI ROLE ───
export function normalizeUserRole(role: string | undefined | null): UserRole {
  if (!role) return 'Pemeran';
  if (role === 'Guru Pembina') return 'Guru Pengampu';
  if (role === 'Pemain') return 'Pemeran';
  if (role === 'Koordinator Publikasi & Dokumentasi') return 'Koordinator Publikasi';
  if (role === 'Koordinator Tata Suara & Musik') return 'Koordinator Tata Musik';
  return role as UserRole;
}

// ─── INDIKATOR PENILAIAN PER TAHAP (Sesuai Spesifikasi Poin 5) ───
export const INDICATORS: Record<string, Record<string, { id: string, text: string }[]>> = {
  PERSIAPAN: {
    'Pimpinan Produksi': [
      { id: 'p1', text: 'Rencana produksi tersusun jelas' },
      { id: 'p2', text: 'Tugas tiap divisi disertai tenggat' },
      { id: 'p3', text: 'Penanggung jawab tiap tugas ditetapkan' }
    ],
    'Sekretaris': [
      { id: 's1', text: 'Surat izin/pemberitahuan dan daftar hadir latihan disiapkan' },
      { id: 's2', text: 'Dokumen perencanaan diarsipkan rapi' },
      { id: 's3', text: 'Agenda rapat disusun sebelum rapat' }
    ],
    'Bendahara': [
      { id: 'b1', text: 'RAB disusun bersama pimpinan produksi' },
      { id: 'b2', text: 'Rencana iuran dan penarikan dana jelas' },
      { id: 'b3', text: 'Kebutuhan dana tiap divisi tercatat' }
    ],
    'Koordinator Publikasi': [
      { id: 'kp1', text: 'Rancangan poster, flyer, dan promosi dibuat' },
      { id: 'kp2', text: 'Rencana konten media sosial disusun' },
      { id: 'kp3', text: 'Materi sesuai identitas produksi' }
    ],
    'Koordinator Perlengkapan': [
      { id: 'kper1', text: 'Daftar kebutuhan perlengkapan dikumpulkan' },
      { id: 'kper2', text: 'Perlengkapan dikumpulkan/dibuat dan disiapkan sebelum tenggat' },
      { id: 'kper3', text: 'Daftar kebutuhan tiap divisi lengkap' }
    ],
    'Sutradara': [
      { id: 'su1', text: 'Konsep dan adaptasi naskah disusun' },
      { id: 'su2', text: 'Casting pemeran dilakukan dengan alasan jelas' },
      { id: 'su3', text: 'Jadwal latihan, blocking notes, dan cue list disiapkan' }
    ],
    'Asisten Sutradara': [
      { id: 'as1', text: 'Membantu menyiapkan naskah dan prompt book' },
      { id: 'as2', text: 'Daftar properti dan keperluan latihan disiapkan' },
      { id: 'as3', text: 'Membantu jadwal dan administrasi casting' }
    ],
    'Koordinator Tata Panggung': [
      { id: 'ktp1', text: 'Rancangan tata panggung dibuat bersama sutradara' },
      { id: 'ktp2', text: 'Bahan dan anggota divisi disiapkan' },
      { id: 'ktp3', text: 'Denah set disepakati' }
    ],
    'Koordinator Tata Busana': [
      { id: 'ktb1', text: 'Rancangan kostum dibuat bersama sutradara' },
      { id: 'ktb2', text: 'Ukuran dan bahan kostum disiapkan' },
      { id: 'ktb3', text: 'Kebutuhan kostum tiap pemeran direncanakan' }
    ],
    'Koordinator Tata Rias': [
      { id: 'ktr1', text: 'Rancangan rias karakter dibuat' },
      { id: 'ktr2', text: 'Bahan rias disiapkan' },
      { id: 'ktr3', text: 'Jadwal rias disusun' }
    ],
    'Koordinator Tata Musik': [
      { id: 'ktm1', text: 'Daftar musik dan efek suara disusun' },
      { id: 'ktm2', text: 'Audio disiapkan atau direkam' },
      { id: 'ktm3', text: 'Daftar cue suara disepakati' }
    ],
    'Pemeran': [
      { id: 'pm1', text: 'Naskah dibaca dan karakter dipahami' },
      { id: 'pm2', text: 'Kebutuhan pribadi (kostum, properti) disiapkan' },
      { id: 'pm3', text: 'Bertanya jika ada bagian yang belum jelas' }
    ],
    'Anggota Divisi': [
      { id: 'ad1', text: 'Tugas divisi dikerjakan sesuai pembagian' },
      { id: 'ad2', text: 'Aktif bertanya jika ada kendala' },
      { id: 'ad3', text: 'Memberi ide untuk divisinya' }
    ]
  },
  PELAKSANAAN: {
    'Pimpinan Produksi': [
      { id: 'p1', text: 'Mengecek tugas tiap divisi sesuai checklist' },
      { id: 'p2', text: 'Menyelesaikan konflik antar divisi secara adil' },
      { id: 'p3', text: 'Memantau anggaran bersama bendahara' }
    ],
    'Sekretaris': [
      { id: 's1', text: 'Notulen rapat dicatat tepat waktu' },
      { id: 's2', text: 'Informasi disebarkan ke anggota dengan cepat' },
      { id: 's3', text: 'Dokumen administrasi tertata rapi' }
    ],
    'Bendahara': [
      { id: 'b1', text: 'Pemasukan dan pengeluaran dicatat rutin' },
      { id: 'b2', text: 'Laporan keuangan disampaikan berkala' },
      { id: 'b3', text: 'Bukti transaksi disimpan lengkap' }
    ],
    'Koordinator Publikasi': [
      { id: 'kp1', text: 'Dokumentasi latihan dilakukan rutin' },
      { id: 'kp2', text: 'Bukti foto/video diunggah ke Drive' },
      { id: 'kp3', text: 'Konten publikasi sesuai rencana' }
    ],
    'Koordinator Perlengkapan': [
      { id: 'kper1', text: 'Perlengkapan latihan tersedia tepat waktu' },
      { id: 'kper2', text: 'Penggunaan dan penyimpanan inventaris alat tercatat' },
      { id: 'kper3', text: 'Kerusakan alat dilaporkan segera' }
    ],
    'Sutradara': [
      { id: 'su1', text: 'Memimpin latihan sesuai jadwal' },
      { id: 'su2', text: 'Mengarahkan blocking dan karakter dengan jelas' },
      { id: 'su3', text: 'Menjaga koordinasi dengan semua koordinator' }
    ],
    'Asisten Sutradara': [
      { id: 'as1', text: 'Mencatat kehadiran dan perkembangan latihan' },
      { id: 'as2', text: 'Membantu sutradara memandu latihan' },
      { id: 'as3', text: 'Menyampaikan informasi antar pemeran dan divisi' }
    ],
    'Koordinator Tata Panggung': [
      { id: 'ktp1', text: 'Set dibuat sesuai rancangan' },
      { id: 'ktp2', text: 'Keamanan set dicek saat latihan' },
      { id: 'ktp3', text: 'Anggota divisi mengerjakan tugas sesuai checklist' }
    ],
    'Koordinator Tata Busana': [
      { id: 'ktb1', text: 'Kostum disiapkan dan dirawat' },
      { id: 'ktb2', text: 'Setiap kostum dicatat saat dipakai' },
      { id: 'ktb3', text: 'Anggota divisi bekerja sesuai jadwal' }
    ],
    'Koordinator Tata Rias': [
      { id: 'ktr1', text: 'Peralatan rias siap dipakai' },
      { id: 'ktr2', text: 'Teknik rias dasar diajarkan ke anggota' },
      { id: 'ktr3', text: 'Jadwal rias berjalan sesuai rencana' }
    ],
    'Koordinator Tata Musik': [
      { id: 'ktm1', text: 'Peralatan suara dicek sebelum latihan' },
      { id: 'ktm2', text: 'Musik latihan disiapkan tepat waktu' },
      { id: 'ktm3', text: 'Masalah audio dilaporkan segera' }
    ],
    'Pemeran': [
      { id: 'pm1', text: 'Hadir dan berlatih sesuai jadwal' },
      { id: 'pm2', text: 'Menghafal dialog dan blocking' },
      { id: 'pm3', text: 'Menerima arahan dengan terbuka' }
    ],
    'Anggota Divisi': [
      { id: 'ad1', text: 'Menyelesaikan checklist harian' },
      { id: 'ad2', text: 'Mengunggah bukti progres' },
      { id: 'ad3', text: 'Hadir tepat waktu' }
    ]
  },
  PERTUNJUKAN: {
    'Pimpinan Produksi': [
      { id: 'p1', text: 'Mengoordinasikan tim sebelum pentas' },
      { id: 'p2', text: 'Mengambil keputusan cepat saat kendala' },
      { id: 'p3', text: 'Membuat tim tetap tenang saat pentas' }
    ],
    'Sekretaris': [
      { id: 's1', text: 'Menyiapkan daftar hadir tim produksi dan pemeran' },
      { id: 's2', text: 'Membantu administrasi acara' },
      { id: 's3', text: 'Menjadi penghubung informasi saat acara' }
    ],
    'Bendahara': [
      { id: 'b1', text: 'Mengelola dana tak terduga dengan tertib' },
      { id: 'b2', text: 'Memastikan pembayaran sesuai RAB' },
      { id: 'b3', text: 'Mencatat setiap pengeluaran saat acara' }
    ],
    'Koordinator Publikasi': [
      { id: 'kp1', text: 'Mengoordinasikan dokumentasi pentas' },
      { id: 'kp2', text: 'Mengelola publikasi saat acara' },
      { id: 'kp3', text: 'Hasil foto dan video tersedia tepat waktu' }
    ],
    'Koordinator Perlengkapan': [
      { id: 'kper1', text: 'Semua perlengkapan siap sebelum pentas' },
      { id: 'kper2', text: 'Menangani kerusakan alat dengan cepat' },
      { id: 'kper3', text: 'Mengatur pergantian perlengkapan selama acara' }
    ],
    'Sutradara': [
      { id: 'su1', text: 'Memimpin gladi bersih dengan terarah' },
      { id: 'su2', text: 'Mengambil keputusan artistik saat pentas' },
      { id: 'su3', text: 'Menangani kendala panggung dengan tenang' }
    ],
    'Asisten Sutradara': [
      { id: 'as1', text: 'Memegang cue list dengan tepat' },
      { id: 'as2', text: 'Mengoordinasikan pergantian adegan' },
      { id: 'as3', text: 'Mengingatkan pemeran saat diperlukan' }
    ],
    'Koordinator Tata Panggung': [
      { id: 'ktp1', text: 'Set terpasang dan terbongkar sesuai jadwal' },
      { id: 'ktp2', text: 'Pergantian set lancar' },
      { id: 'ktp3', text: 'Keamanan panggung terjaga' }
    ],
    'Koordinator Tata Busana': [
      { id: 'ktb1', text: 'Kostum rapi dan lengkap saat pentas' },
      { id: 'ktb2', text: 'Pergantian kostum teratur' },
      { id: 'ktb3', text: 'Kostum sesuai karakter' }
    ],
    'Koordinator Tata Rias': [
      { id: 'ktr1', text: 'Seluruh pemeran dirias tepat waktu' },
      { id: 'ktr2', text: 'Rias diperbaiki saat jeda' },
      { id: 'ktr3', text: 'Rias sesuai karakter' }
    ],
    'Koordinator Tata Musik': [
      { id: 'ktm1', text: 'Suara dan musik sesuai cue' },
      { id: 'ktm2', text: 'Gangguan audio ditangani cepat' },
      { id: 'ktm3', text: 'Suara jelas terdengar di seluruh ruang' }
    ],
    'Pemeran': [
      { id: 'pm1', text: 'Kerja sama di panggung' },
      { id: 'pm2', text: 'Fokus dan konsisten dalam peran' },
      { id: 'pm3', text: 'Saling mendukung saat ada kendala' }
    ],
    'Anggota Divisi': [
      { id: 'ad1', text: 'Menjalankan tugas divisi saat pentas' },
      { id: 'ad2', text: 'Bekerja sama dengan rekan divisi' },
      { id: 'ad3', text: 'Hadir dan siap sebelum pentas' }
    ]
  },
  PASCA: {
    'Pimpinan Produksi': [
      { id: 'p1', text: 'Memimpin rapat evaluasi produksi' },
      { id: 'p2', text: 'Menyusun laporan akhir produksi' },
      { id: 'p3', text: 'Mengakui kontribusi setiap divisi' }
    ],
    'Sekretaris': [
      { id: 's1', text: 'Notulen evaluasi tersusun' },
      { id: 's2', text: 'Arsip dokumen akhir produksi rapi' },
      { id: 's3', text: 'Laporan resmi selesai tepat waktu' }
    ],
    'Bendahara': [
      { id: 'b1', text: 'Laporan keuangan akhir lengkap dengan bukti' },
      { id: 'b2', text: 'Sisa dana dicocokkan dengan catatan' },
      { id: 'b3', text: 'Laporan dikumpulkan tepat waktu' }
    ],
    'Koordinator Publikasi': [
      { id: 'kp1', text: 'Dokumentasi akhir (video & laporan) selesai' },
      { id: 'kp2', text: 'Materi produksi diarsipkan' },
      { id: 'kp3', text: 'Ikut serta dalam evaluasi publikasi' }
    ],
    'Koordinator Perlengkapan': [
      { id: 'kper1', text: 'Kondisi perlengkapan dicatat pascapentas' },
      { id: 'kper2', text: 'Laporan inventaris disusun' },
      { id: 'kper3', text: 'Perlengkapan dikembalikan dan disimpan' }
    ],
    'Sutradara': [
      { id: 'su1', text: 'Capaian visi pementasan dinilai' },
      { id: 'su2', text: 'Catatan evaluasi karya disusun' },
      { id: 'su3', text: 'Umpan balik disampaikan adil ke tim' }
    ],
    'Asisten Sutradara': [
      { id: 'as1', text: 'Catatan latihan dan kendala dirangkum' },
      { id: 'as2', text: 'Membantu merapikan dokumentasi proses' },
      { id: 'as3', text: 'Ikut serta dalam evaluasi cue dan kelancaran' }
    ],
    'Koordinator Tata Panggung': [
      { id: 'ktp1', text: 'Hasil set dibandingkan dengan rancangan' },
      { id: 'ktp2', text: 'Kebutuhan perbaikan dicatat' },
      { id: 'ktp3', text: 'Set dibongkar dan disimpan dengan rapi' }
    ],
    'Koordinator Tata Busana': [
      { id: 'ktb1', text: 'Kostum dikembalikan dan dicatat' },
      { id: 'ktb2', text: 'Kondisi kostum dilaporkan' },
      { id: 'ktb3', text: 'Catatan perbaikan disusun' }
    ],
    'Koordinator Tata Rias': [
      { id: 'ktr1', text: 'Stok dan bahan yang habis dicatat' },
      { id: 'ktr2', text: 'Kesesuaian rias dengan karakter dinilai' },
      { id: 'ktr3', text: 'Catatan perbaikan disusun' }
    ],
    'Koordinator Tata Musik': [
      { id: 'ktm1', text: 'Kualitas audio dinilai' },
      { id: 'ktm2', text: 'File audio diarsipkan' },
      { id: 'ktm3', text: 'Catatan perbaikan disusun' }
    ],
    'Pemeran': [
      { id: 'pm1', text: 'Mengikuti evaluasi akhir' },
      { id: 'pm2', text: 'Memberi umpan balik ke sesama pemeran' },
      { id: 'pm3', text: 'Menyampaikan catatan perbaikan diri' }
    ],
    'Anggota Divisi': [
      { id: 'ad1', text: 'Mengikuti evaluasi akhir' },
      { id: 'ad2', text: 'Memberi umpan balik ke koordinator' },
      { id: 'ad3', text: 'Memberi umpan balik ke rekan satu divisi' }
    ]
  }
};

// ─── MATRIKS PENILAIAN 360° (Sesuai Spesifikasi Poin 4) ───
export interface AssessorRelationship {
  category: AssessorCategory;
  roles: string[];
}

export const ASSESSMENT_MATRIX: Record<string, AssessorRelationship[]> = {
  'Pimpinan Produksi': [
    { category: 'GURU', roles: ['Guru Pengampu'] },
    { category: 'TIM PRODUKSI', roles: ['Sekretaris', 'Bendahara', 'Koordinator Publikasi', 'Koordinator Perlengkapan'] },
    { category: 'SUTRADARA', roles: ['Sutradara'] },
    { category: 'ASISTEN', roles: ['Asisten Sutradara'] }
  ],
  'Sekretaris': [
    { category: 'PIMPROD', roles: ['Pimpinan Produksi'] }
  ],
  'Bendahara': [
    { category: 'PIMPROD', roles: ['Pimpinan Produksi'] }
  ],
  'Koordinator Publikasi': [
    { category: 'PIMPROD', roles: ['Pimpinan Produksi'] },
    { category: 'ANGGOTA', roles: ['Anggota Publikasi'] }
  ],
  'Koordinator Perlengkapan': [
    { category: 'PIMPROD', roles: ['Pimpinan Produksi'] },
    { category: 'ANGGOTA', roles: ['Anggota Perlengkapan'] }
  ],
  'Sutradara': [
    { category: 'GURU', roles: ['Guru Pengampu'] },
    { category: 'KOORDINATOR', roles: ['Koordinator Tata Panggung', 'Koordinator Tata Busana', 'Koordinator Tata Rias', 'Koordinator Tata Musik'] },
    { category: 'PEMERAN', roles: ['Pemeran'] }
  ],
  'Asisten Sutradara': [
    { category: 'SUTRADARA', roles: ['Sutradara'] },
    { category: 'PEMERAN', roles: ['Pemeran'] }
  ],
  'Koordinator Tata Panggung': [
    { category: 'SUTRADARA', roles: ['Sutradara'] },
    { category: 'ANGGOTA', roles: ['Anggota Tata Panggung'] }
  ],
  'Koordinator Tata Busana': [
    { category: 'SUTRADARA', roles: ['Sutradara'] },
    { category: 'ANGGOTA', roles: ['Anggota Tata Busana'] }
  ],
  'Koordinator Tata Rias': [
    { category: 'SUTRADARA', roles: ['Sutradara'] },
    { category: 'ANGGOTA', roles: ['Anggota Tata Rias'] }
  ],
  'Koordinator Tata Musik': [
    { category: 'SUTRADARA', roles: ['Sutradara'] },
    { category: 'ANGGOTA', roles: ['Anggota Tata Musik'] }
  ],
  'Pemeran': [
    { category: 'SUTRADARA', roles: ['Sutradara'] },
    { category: 'ASISTEN', roles: ['Asisten Sutradara'] },
    { category: 'SESAMA_PEMERAN', roles: ['Pemeran'] }
  ],
  'Anggota Publikasi': [
    { category: 'KOORDINATOR', roles: ['Koordinator Publikasi'] },
    { category: 'REKAN', roles: ['Anggota Publikasi'] }
  ],
  'Anggota Perlengkapan': [
    { category: 'KOORDINATOR', roles: ['Koordinator Perlengkapan'] },
    { category: 'REKAN', roles: ['Anggota Perlengkapan'] }
  ],
  'Anggota Tata Panggung': [
    { category: 'KOORDINATOR', roles: ['Koordinator Tata Panggung'] },
    { category: 'REKAN', roles: ['Anggota Tata Panggung'] }
  ],
  'Anggota Tata Busana': [
    { category: 'KOORDINATOR', roles: ['Koordinator Tata Busana'] },
    { category: 'REKAN', roles: ['Anggota Tata Busana'] }
  ],
  'Anggota Tata Rias': [
    { category: 'KOORDINATOR', roles: ['Koordinator Tata Rias'] },
    { category: 'REKAN', roles: ['Anggota Tata Rias'] }
  ],
  'Anggota Tata Musik': [
    { category: 'KOORDINATOR', roles: ['Koordinator Tata Musik'] },
    { category: 'REKAN', roles: ['Anggota Tata Musik'] }
  ],
};

// ─── BOBOT KELOMPOK PENILAI PER PERAN (Sesuai Spesifikasi Poin 6.1) ───
// Format: REGULAR = Tahap Persiapan, Pelaksanaan, Evaluasi
//         PERTUNJUKAN = Khusus Tahap Pertunjukan (menggunakan Penampilan Guru)
export const ASSESSOR_WEIGHTS: Record<string, { REGULAR: Record<string, number>, PERTUNJUKAN: Record<string, number> }> = {
  'Pimpinan Produksi': {
    REGULAR: { GURU: 40, TIM PRODUKSI: 30, SUTRADARA: 15, ASISTEN: 15 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, TIM PRODUKSI: 30, SUTRADARA: 15, ASISTEN: 15 }
  },
  'Sekretaris': {
    REGULAR: { PIMPROD: 100 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, PIMPROD: 60 }
  },
  'Bendahara': {
    REGULAR: { PIMPROD: 100 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, PIMPROD: 60 }
  },
  'Koordinator Publikasi': {
    REGULAR: { PIMPROD: 50, ANGGOTA: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, PIMPROD: 20, ANGGOTA: 20, PEMERAN: 20 }
  },
  'Koordinator Perlengkapan': {
    REGULAR: { PIMPROD: 50, ANGGOTA: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, PIMPROD: 20, ANGGOTA: 20, PEMERAN: 20 }
  },
  'Sutradara': {
    REGULAR: { GURU: 40, KOORDINATOR: 30, PEMERAN: 30 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 20, PEMERAN: 20, ASISTEN: 20 }
  },
  'Asisten Sutradara': {
    REGULAR: { SUTRADARA: 50, PEMERAN: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, SUTRADARA: 30, PEMERAN: 30 }
  },
  'Koordinator Tata Panggung': {
    REGULAR: { SUTRADARA: 50, ANGGOTA: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, SUTRADARA: 20, ANGGOTA: 20, PEMERAN: 20 }
  },
  'Koordinator Tata Busana': {
    REGULAR: { SUTRADARA: 50, ANGGOTA: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, SUTRADARA: 20, ANGGOTA: 20, PEMERAN: 20 }
  },
  'Koordinator Tata Rias': {
    REGULAR: { SUTRADARA: 50, ANGGOTA: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, SUTRADARA: 20, ANGGOTA: 20, PEMERAN: 20 }
  },
  'Koordinator Tata Musik': {
    REGULAR: { SUTRADARA: 50, ANGGOTA: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, SUTRADARA: 20, ANGGOTA: 20, PEMERAN: 20 }
  },
  'Pemeran': {
    REGULAR: { SESAMA_PEMERAN: 50, SUTRADARA: 25, ASISTEN: 25 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, SESAMA_PEMERAN: 30, SUTRADARA: 15, ASISTEN: 15 }
  },
  'Anggota Publikasi': {
    REGULAR: { KOORDINATOR: 50, REKAN: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 }
  },
  'Anggota Perlengkapan': {
    REGULAR: { KOORDINATOR: 50, REKAN: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 }
  },
  'Anggota Tata Panggung': {
    REGULAR: { KOORDINATOR: 50, REKAN: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 }
  },
  'Anggota Tata Busana': {
    REGULAR: { KOORDINATOR: 50, REKAN: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 }
  },
  'Anggota Tata Rias': {
    REGULAR: { KOORDINATOR: 50, REKAN: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 }
  },
  'Anggota Tata Musik': {
    REGULAR: { KOORDINATOR: 50, REKAN: 50 },
    PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 }
  },
};

// ─── GETTER FUNGSI BOBOT (Diperbarui untuk mendukung Tahapan) ───
export function getAssessorWeights(targetRole: string, stage?: ProductionStage): Record<string, number> {
  const normalized = normalizeUserRole(targetRole);
  const config = ASSESSOR_WEIGHTS[normalized] || ASSESSOR_WEIGHTS['Anggota Publikasi'];
  if (stage === 'PERTUNJUKAN') {
    return config.PERTUNJUKAN;
  }
  return config.REGULAR;
}

export function getAssessmentMatrix(targetRole: string): AssessorRelationship[] {
  const normalized = normalizeUserRole(targetRole);
  return ASSESSMENT_MATRIX[normalized] || [];
}

export function getAssessorCategoryFor(
  targetRole: string,
  assessorRole: string
): AssessorCategory | null {
  const matrix = getAssessmentMatrix(targetRole);
  for (const rel of matrix) {
    if (rel.roles.includes(assessorRole)) return rel.category;
  }
  return null;
}

export function canRoleAssessTarget(targetRole: string, assessorRole: string): boolean {
  return getAssessorCategoryFor(targetRole, assessorRole) !== null;
}

export function isPemeranRole(role: string | undefined | null): boolean {
  const normalized = normalizeUserRole(role);
  return normalized === 'Pemeran';
}

// ─── LEGACY CRITERIA (Dipertahankan jika ada komponen yang memanggilnya) ───
export const PEMERAN_CRITERIA = [
  { key: 'hafalan', label: 'Hafalan Dialog', weight: 20, source: 'MANUAL' as const, desc: 'Hafal dialog pada/sebelum tenggat tanpa dibisiki' },
  { key: 'penjiwaan', label: 'Penjiwaan Karakter', weight: 25, source: 'MANUAL' as const, desc: 'Analisis karakter tepat waktu + perasaan tokoh konsisten' },
  { key: 'suara', label: 'Proyeksi Suara & Intonasi', weight: 15, source: 'MANUAL' as const, desc: 'Terdengar sampai baris belakang, nada bervariasi' },
  { key: 'blocking', label: 'Blocking & Movement', weight: 15, source: 'MANUAL' as const, desc: 'Ingat semua blocking tanpa diingatkan' },
  { key: 'interaksi', label: 'Interaksi Panggung', weight: 15, source: 'MANUAL' as const, desc: 'Responsif, cue tepat, bisa selamatkan adegan' },
  { key: 'kedisiplinan', label: 'Kedisiplinan', weight: 10, source: 'AUTO_DISCIPLINE' as const, desc: 'Otomatis: rata-rata kehadiran & ketepatan tugas' },
];

export const GENERAL_CRITERIA = [
  { key: 'kerja_sama', label: 'Kerja Sama Tim', weight: 25, source: 'MANUAL' as const, desc: 'Hasil & informasi sampai tepat tenggat, mau menerima arahan' },
  { key: 'tanggung_jawab', label: 'Tanggung Jawab', weight: 25, source: 'AUTO_TASK' as const, desc: 'Otomatis dari ketepatan tugas (Awal/Tepat/Telat)' },
  { key: 'kehadiran', label: 'Kehadiran & Disiplin', weight: 20, source: 'AUTO_ATTENDANCE' as const, desc: 'Otomatis dari presensi per tahap' },
  { key: 'kreativitas', label: 'Kreativitas', weight: 15, source: 'MANUAL' as const, desc: 'Punya ide yang membuat hasil lebih baik / kerja lebih cepat' },
  { key: 'teknis', label: 'Keahlian Teknis', weight: 15, source: 'MANUAL' as const, desc: 'Hasil rapi, benar, sesuai permintaan' },
];

export function getCriteriaForRole(role: string | undefined | null) {
  return isPemeranRole(role) ? PEMERAN_CRITERIA : GENERAL_CRITERIA;
}

export const ACTOR_CRITERIA = PEMERAN_CRITERIA;

// ─── AMBANG SKOR & PREDIKAT ───
export const AUTO_SCORE_THRESHOLDS = {
  task: { excellent: 90, good: 75, fair: 50 },
  attendance: { excellent: 95, good: 85, fair: 70 },
};

export const SCORE_SCALE: Record<number, { label: string; score100: number; badgeColor: string }> = {
  1: { label: 'Kurang', score100: 25, badgeColor: 'bg-red-100 text-red-700 border-red-300' },
  2: { label: 'Cukup', score100: 50, badgeColor: 'bg-orange-100 text-orange-700 border-orange-300' },
  3: { label: 'Baik', score100: 75, badgeColor: 'bg-blue-100 text-blue-700 border-blue-300' },
  4: { label: 'Sangat Baik', score100: 100, badgeColor: 'bg-emerald-100 text-emerald-700 border-emerald-300' },
};

export function getPredikat(score: number): { predikat: 'A' | 'B' | 'C' | 'D' | 'E'; label: string; color: string } {
  if (score >= 90) return { predikat: 'A', label: 'Mahir (Sangat Memuaskan)', color: 'text-amber-500 bg-amber-50 border-amber-300' };
  if (score >= 80) return { predikat: 'B', label: 'Kompeten (Baik)', color: 'text-blue-500 bg-blue-50 border-blue-300' };
  if (score >= 70) return { predikat: 'C', label: 'Memenuhi Standar (Cukup)', color: 'text-emerald-500 bg-emerald-50 border-emerald-300' };
  if (score >= 60) return { predikat: 'D', label: 'Perlu Perbaikan (Kurang)', color: 'text-orange-500 bg-orange-50 border-orange-300' };
  return { predikat: 'E', label: 'Tidak Memenuhi Standar', color: 'text-rose-500 bg-rose-50 border-rose-300' };
}

export const DIALOG_PRACTICE_STEPS = [
  { step: 1, title: 'Pemahaman Karakter', tip: 'Analisis latar belakang, motivasi, konflik batin, dan relasi tokoh Anda.' },
  { step: 2, title: 'Memahami Naskah', tip: 'Pahami keseluruhan alur cerita, tema sentral, dan pesan utama naskah drama.' },
  { step: 3, title: 'Penekanan Kata & Frase', tip: 'Tentukan kata kunci penting yang harus mendapat aksentuasi dalam setiap kalimat dialog.' },
  { step: 4, title: 'Intonasi Suara & Emosi', tip: 'Eksplorasi tinggi rendah nada, tempo cepat-lambat, dan warna suara sesuai gejolak emosi.' },
  { step: 5, title: 'Membaca Bersama Lawan Main', tip: 'Berlatihlah membaca berdampingan untuk menyelaraskan ritme dan saling melempar reaksi.' },
  { step: 6, title: 'Gerakan Tubuh & Ekspresi Wajah', tip: 'Sinkronkan kalimat dialog dengan kontak mata, gestur tangan, dan postur tubuh yang luwes.' },
  { step: 7, title: 'Latihan Berdialog Tanpa Naskah', tip: 'Uji hafalan naskah Anda sembari tetap mempertahankan kewajaran berbicara alami.' },
  { step: 8, title: 'Memahami Tujuan Karakter Tiap Adegan', tip: 'Selalu ingat apa yang diinginkan karakter Anda dari lawan bicaranya pada adegan ini.' },
  { step: 9, title: 'Latihan Imajinasi Sensoris', tip: 'Bayangkan suasana ruang, aroma, suhu, dan tekanan situasi dramatis di sekeliling panggung.' },
  { step: 10, title: 'Pementasan Ulang Lengkap', tip: 'Lakukan run-through utuh adegan dengan kostum, properti, dan blocking panggung teruji.' },
];

// ─── MAPPING ROLE KE DIVISI ───
export const ROLE_TO_DIVISION: Record<string, { id: string; name: DivisionType }> = {
  'Pimpinan Produksi': { id: 'div-inti', name: 'Pengurus Inti' },
  'Sekretaris': { id: 'div-inti', name: 'Pengurus Inti' },
  'Bendahara': { id: 'div-inti', name: 'Pengurus Inti' },
  'Sutradara': { id: 'div-pemeran', name: 'Pemeran' },
  'Asisten Sutradara': { id: 'div-pemeran', name: 'Pemeran' },
  'Pemeran': { id: 'div-pemeran', name: 'Pemeran' },
  'Koordinator Perlengkapan': { id: 'div-perlengkapan', name: 'Perlengkapan' },
  'Anggota Perlengkapan': { id: 'div-perlengkapan', name: 'Perlengkapan' },
  'Koordinator Publikasi': { id: 'div-pubdok', name: 'Publikasi & Dokumentasi' },
  'Anggota Publikasi': { id: 'div-pubdok', name: 'Publikasi & Dokumentasi' },
  'Koordinator Tata Panggung': { id: 'div-panggung', name: 'Tata Panggung' },
  'Anggota Tata Panggung': { id: 'div-panggung', name: 'Tata Panggung' },
  'Koordinator Tata Rias': { id: 'div-rias', name: 'Tata Rias' },
  'Anggota Tata Rias': { id: 'div-rias', name: 'Tata Rias' },
  'Koordinator Tata Busana': { id: 'div-busana', name: 'Tata Busana' },
  'Anggota Tata Busana': { id: 'div-busana', name: 'Tata Busana' },
  'Koordinator Tata Musik': { id: 'div-musik', name: 'Tata Musik & Suara' },
  'Anggota Tata Musik': { id: 'div-musik', name: 'Tata Musik & Suara' },
};

export function getDivisionFromRole(role: string): { id: string; name: DivisionType } {
  const normalized = normalizeUserRole(role);
  return ROLE_TO_DIVISION[normalized] || { id: '', name: 'Pemeran' };
  }
