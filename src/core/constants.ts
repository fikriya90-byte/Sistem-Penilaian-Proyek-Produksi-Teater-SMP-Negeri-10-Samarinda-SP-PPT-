// src/core/constants.ts
import { AssessorCategory, DivisionType, ProductionStage, UserRole } from './types';

export const APP_CONFIG = {
  appName: 'SP-PPT',
  schoolName: 'SMP Negeri 10 Samarinda',
  tagline: 'Sistem Penilaian & Manajemen Proyek Produksi Teater Kelas IX',
  academicYear: '2025/2026',
};

// ─── TAHAPAN & BOBOT KOMPONEN (Sesuai Spesifikasi 3) ───
export const STAGES: { id: ProductionStage; name: string; defaultWeight: number; color: string }[] = [
  { id: 'PERSIAPAN', name: 'Tahap 1: Persiapan', defaultWeight: 15, color: 'border-amber-500 text-amber-600 bg-amber-50' },
  { id: 'PELAKSANAAN', name: 'Tahap 2: Pelaksanaan', defaultWeight: 20, color: 'border-blue-500 text-blue-600 bg-blue-50' },
  { id: 'PERTUNJUKAN', name: 'Tahap 3: Pertunjukan', defaultWeight: 30, color: 'border-purple-500 text-purple-600 bg-purple-50' },
  { id: 'PASCA', name: 'Tahap 4: Evaluasi', defaultWeight: 15, color: 'border-emerald-500 text-emerald-600 bg-emerald-50' },
];

export function normalizeUserRole(role: string | undefined | null): string {
  if (!role) return 'Pemeran';
  if (role === 'Guru Pembina') return 'Guru Pengampu';
  if (role === 'Pemain') return 'Pemeran';
  if (role === 'Koordinator Publikasi & Dokumentasi') return 'Koordinator Publikasi';
  if (role === 'Koordinator Tata Suara & Musik') return 'Koordinator Tata Musik';
  return role;
}

// ─── INDIKATOR PENILAIAN PER TAHAP (Sesuai Spesifikasi Poin 5) ───
export const INDICATORS: Record<string, Record<string, { id: string, text: string }[]>> = {
  PERSIAPAN: {
    'Pimpinan Produksi': [ { id: 'p1', text: 'Rencana produksi tersusun jelas' }, { id: 'p2', text: 'Tugas tiap divisi disertai tenggat' }, { id: 'p3', text: 'Penanggung jawab tiap tugas ditetapkan' } ],
    'Sekretaris': [ { id: 's1', text: 'Surat izin/pemberitahuan dan daftar hadir latihan disiapkan' }, { id: 's2', text: 'Dokumen perencanaan diarsipkan rapi' }, { id: 's3', text: 'Agenda rapat disusun sebelum rapat' } ],
    'Bendahara': [ { id: 'b1', text: 'RAB disusun bersama pimpinan produksi' }, { id: 'b2', text: 'Rencana iuran dan penarikan dana jelas' }, { id: 'b3', text: 'Kebutuhan dana tiap divisi tercatat' } ],
    'Koordinator Publikasi': [ { id: 'kp1', text: 'Rancangan poster, flyer, dan promosi dibuat' }, { id: 'kp2', text: 'Rencana konten media sosial disusun' }, { id: 'kp3', text: 'Materi sesuai identitas produksi' } ],
    'Koordinator Perlengkapan': [ { id: 'kper1', text: 'Daftar kebutuhan perlengkapan dikumpulkan' }, { id: 'kper2', text: 'Perlengkapan dikumpulkan/dibuat dan disiapkan sebelum tenggat' }, { id: 'kper3', text: 'Daftar kebutuhan tiap divisi lengkap' } ],
    'Sutradara': [ { id: 'su1', text: 'Konsep dan adaptasi naskah disusun' }, { id: 'su2', text: 'Casting pemeran dilakukan dengan alasan jelas' }, { id: 'su3', text: 'Jadwal latihan, blocking notes, dan cue list disiapkan' } ],
    'Asisten Sutradara': [ { id: 'as1', text: 'Membantu menyiapkan naskah dan prompt book' }, { id: 'as2', text: 'Daftar properti dan keperluan latihan disiapkan' }, { id: 'as3', text: 'Membantu jadwal dan administrasi casting' } ],
    'Koordinator Tata Panggung': [ { id: 'ktp1', text: 'Rancangan tata panggung dibuat bersama sutradara' }, { id: 'ktp2', text: 'Bahan dan anggota divisi disiapkan' }, { id: 'ktp3', text: 'Denah set disepakati' } ],
    'Koordinator Tata Busana': [ { id: 'ktb1', text: 'Rancangan kostum dibuat bersama sutradara' }, { id: 'ktb2', text: 'Ukuran dan bahan kostum disiapkan' }, { id: 'ktb3', text: 'Kebutuhan kostum tiap pemeran direncanakan' } ],
    'Koordinator Tata Rias': [ { id: 'ktr1', text: 'Rancangan rias karakter dibuat' }, { id: 'ktr2', text: 'Bahan rias disiapkan' }, { id: 'ktr3', text: 'Jadwal rias disusun' } ],
    'Koordinator Tata Musik': [ { id: 'ktm1', text: 'Daftar musik dan efek suara disusun' }, { id: 'ktm2', text: 'Audio disiapkan atau direkam' }, { id: 'ktm3', text: 'Daftar cue suara disepakati' } ],
    'Pemeran': [ { id: 'pm1', text: 'Naskah dibaca dan karakter dipahami' }, { id: 'pm2', text: 'Kebutuhan pribadi (kostum, properti) disiapkan' }, { id: 'pm3', text: 'Bertanya jika ada bagian yang belum jelas' } ],
    'Anggota Divisi': [ { id: 'ad1', text: 'Tugas divisi dikerjakan sesuai pembagian' }, { id: 'ad2', text: 'Aktif bertanya jika ada kendala' }, { id: 'ad3', text: 'Memberi ide untuk divisinya' } ]
  },
  PELAKSANAAN: {
    'Pimpinan Produksi': [ { id: 'p1', text: 'Mengecek tugas tiap divisi sesuai checklist' }, { id: 'p2', text: 'Menyelesaikan konflik antar divisi secara adil' }, { id: 'p3', text: 'Memantau anggaran bersama bendahara' } ],
    'Sekretaris': [ { id: 's1', text: 'Notulen rapat dicatat tepat waktu' }, { id: 's2', text: 'Informasi disebarkan ke anggota dengan cepat' }, { id: 's3', text: 'Dokumen administrasi tertata rapi' } ],
    'Bendahara': [ { id: 'b1', text: 'Pemasukan dan pengeluaran dicatat rutin' }, { id: 'b2', text: 'Laporan keuangan disampaikan berkala' }, { id: 'b3', text: 'Bukti transaksi disimpan lengkap' } ],
    'Koordinator Publikasi': [ { id: 'kp1', text: 'Dokumentasi latihan dilakukan rutin' }, { id: 'kp2', text: 'Bukti foto/video diunggah ke Drive' }, { id: 'kp3', text: 'Konten publikasi sesuai rencana' } ],
    'Koordinator Perlengkapan': [ { id: 'kper1', text: 'Perlengkapan latihan tersedia tepat waktu' }, { id: 'kper2', text: 'Penggunaan dan penyimpanan inventaris alat tercatat' }, { id: 'kper3', text: 'Kerusakan alat dilaporkan segera' } ],
    'Sutradara': [ { id: 'su1', text: 'Memimpin latihan sesuai jadwal' }, { id: 'su2', text: 'Mengarahkan blocking dan karakter dengan jelas' }, { id: 'su3', text: 'Menjaga koordinasi dengan semua koordinator' } ],
    'Asisten Sutradara': [ { id: 'as1', text: 'Mencatat kehadiran dan perkembangan latihan' }, { id: 'as2', text: 'Membantu sutradara memandu latihan' }, { id: 'as3', text: 'Menyampaikan informasi antar pemeran dan divisi' } ],
    'Koordinator Tata Panggung': [ { id: 'ktp1', text: 'Set dibuat sesuai rancangan' }, { id: 'ktp2', text: 'Keamanan set dicek saat latihan' }, { id: 'ktp3', text: 'Anggota divisi mengerjakan tugas sesuai checklist' } ],
    'Koordinator Tata Busana': [ { id: 'ktb1', text: 'Kostum disiapkan dan dirawat' }, { id: 'ktb2', text: 'Setiap kostum dicatat saat dipakai' }, { id: 'ktb3', text: 'Anggota divisi bekerja sesuai jadwal' } ],
    'Koordinator Tata Rias': [ { id: 'ktr1', text: 'Peralatan rias siap dipakai' }, { id: 'ktr2', text: 'Teknik rias dasar diajarkan ke anggota' }, { id: 'ktr3', text: 'Jadwal rias berjalan sesuai rencana' } ],
    'Koordinator Tata Musik': [ { id: 'ktm1', text: 'Peralatan suara dicek sebelum latihan' }, { id: 'ktm2', text: 'Musik latihan disiapkan tepat waktu' }, { id: 'ktm3', text: 'Masalah audio dilaporkan segera' } ],
    'Pemeran': [ { id: 'pm1', text: 'Hadir dan berlatih sesuai jadwal' }, { id: 'pm2', text: 'Menghafal dialog dan blocking' }, { id: 'pm3', text: 'Menerima arahan dengan terbuka' } ],
    'Anggota Divisi': [ { id: 'ad1', text: 'Menyelesaikan checklist harian' }, { id: 'ad2', text: 'Mengunggah bukti progres' }, { id: 'ad3', text: 'Hadir tepat waktu' } ]
  },
  PERTUNJUKAN: {
    'Pimpinan Produksi': [ { id: 'p1', text: 'Mengoordinasikan tim sebelum pentas' }, { id: 'p2', text: 'Mengambil keputusan cepat saat kendala' }, { id: 'p3', text: 'Membuat tim tetap tenang saat pentas' } ],
    'Sekretaris': [ { id: 's1', text: 'Menyiapkan daftar hadir tim produksi dan pemeran' }, { id: 's2', text: 'Membantu administrasi acara' }, { id: 's3', text: 'Menjadi penghubung informasi saat acara' } ],
    'Bendahara': [ { id: 'b1', text: 'Mengelola dana tak terduga dengan tertib' }, { id: 'b2', text: 'Memastikan pembayaran sesuai RAB' }, { id: 'b3', text: 'Mencatat setiap pengeluaran saat acara' } ],
    'Koordinator Publikasi': [ { id: 'kp1', text: 'Mengoordinasikan dokumentasi pentas' }, { id: 'kp2', text: 'Mengelola publikasi saat acara' }, { id: 'kp3', text: 'Hasil foto dan video tersedia tepat waktu' } ],
    'Koordinator Perlengkapan': [ { id: 'kper1', text: 'Semua perlengkapan siap sebelum pentas' }, { id: 'kper2', text: 'Menangani kerusakan alat dengan cepat' }, { id: 'kper3', text: 'Mengatur pergantian perlengkapan selama acara' } ],
    'Sutradara': [ { id: 'su1', text: 'Memimpin gladi bersih dengan terarah' }, { id: 'su2', text: 'Mengambil keputusan artistik saat pentas' }, { id: 'su3', text: 'Menangani kendala panggung dengan tenang' } ],
    'Asisten Sutradara': [ { id: 'as1', text: 'Memegang cue list dengan tepat' }, { id: 'as2', text: 'Mengoordinasikan pergantian adegan' }, { id: 'as3', text: 'Mengingatkan pemeran saat diperlukan' } ],
    'Koordinator Tata Panggung': [ { id: 'ktp1', text: 'Set terpasang dan terbongkar sesuai jadwal' }, { id: 'ktp2', text: 'Pergantian set lancar' }, { id: 'ktp3', text: 'Keamanan panggung terjaga' } ],
    'Koordinator Tata Busana': [ { id: 'ktb1', text: 'Kostum rapi dan lengkap saat pentas' }, { id: 'ktb2', text: 'Pergantian kostum teratur' }, { id: 'ktb3', text: 'Kostum sesuai karakter' } ],
    'Koordinator Tata Rias': [ { id: 'ktr1', text: 'Seluruh pemeran dirias tepat waktu' }, { id: 'ktr2', text: 'Rias diperbaiki saat jeda' }, { id: 'ktr3', text: 'Rias sesuai karakter' } ],
    'Koordinator Tata Musik': [ { id: 'ktm1', text: 'Suara dan musik sesuai cue' }, { id: 'ktm2', text: 'Gangguan audio ditangani cepat' }, { id: 'ktm3', text: 'Suara jelas terdengar di seluruh ruang' } ],
    'Pemeran': [ { id: 'pm1', text: 'Kerja sama di panggung' }, { id: 'pm2', text: 'Fokus dan konsisten dalam peran' }, { id: 'pm3', text: 'Saling mendukung saat ada kendala' } ],
    'Anggota Divisi': [ { id: 'ad1', text: 'Menjalankan tugas divisi saat pentas' }, { id: 'ad2', text: 'Bekerja sama dengan rekan divisi' }, { id: 'ad3', text: 'Hadir dan siap sebelum pentas' } ],
    // Indikator Khusus 5.3c (Pemeran menilai Produksi)
    'PRODUKSI_BY_PEMERAN': [ 
      { id: 'pr1', text: 'Set/Kostum/Rias/Audio aman dan mendukung suasana adegan' }, 
      { id: 'pr2', text: 'Perpindahan/Perubahan cepat dan rapi' }, 
      { id: 'pr3', text: 'Kualitas visual/audio tampak rapi di panggung' } 
    ]
  },
  PASCA: {
    'Pimpinan Produksi': [ { id: 'p1', text: 'Memimpin rapat evaluasi produksi' }, { id: 'p2', text: 'Menyusun laporan akhir produksi' }, { id: 'p3', text: 'Mengakui kontribusi setiap divisi' } ],
    'Sekretaris': [ { id: 's1', text: 'Notulen evaluasi tersusun' }, { id: 's2', text: 'Arsip dokumen akhir produksi rapi' }, { id: 's3', text: 'Laporan resmi selesai tepat waktu' } ],
    'Bendahara': [ { id: 'b1', text: 'Laporan keuangan akhir lengkap dengan bukti' }, { id: 'b2', text: 'Sisa dana dicocokkan dengan catatan' }, { id: 'b3', text: 'Laporan dikumpulkan tepat waktu' } ],
    'Koordinator Publikasi': [ { id: 'kp1', text: 'Dokumentasi akhir (video & laporan) selesai' }, { id: 'kp2', text: 'Materi produksi diarsipkan' }, { id: 'kp3', text: 'Ikut serta dalam evaluasi publikasi' } ],
    'Koordinator Perlengkapan': [ { id: 'kper1', text: 'Kondisi perlengkapan dicatat pascapentas' }, { id: 'kper2', text: 'Laporan inventaris disusun' }, { id: 'kper3', text: 'Perlengkapan dikembalikan dan disimpan' } ],
    'Sutradara': [ { id: 'su1', text: 'Capaian visi pementasan dinilai' }, { id: 'su2', text: 'Catatan evaluasi karya disusun' }, { id: 'su3', text: 'Umpan balik disampaikan adil ke tim' } ],
    'Asisten Sutradara': [ { id: 'as1', text: 'Catatan latihan dan kendala dirangkum' }, { id: 'as2', text: 'Membantu merapikan dokumentasi proses' }, { id: 'as3', text: 'Ikut serta dalam evaluasi cue dan kelancaran' } ],
    'Koordinator Tata Panggung': [ { id: 'ktp1', text: 'Hasil set dibandingkan dengan rancangan' }, { id: 'ktp2', text: 'Kebutuhan perbaikan dicatat' }, { id: 'ktp3', text: 'Set dibongkar dan disimpan dengan rapi' } ],
    'Koordinator Tata Busana': [ { id: 'ktb1', text: 'Kostum dikembalikan dan dicatat' }, { id: 'ktb2', text: 'Kondisi kostum dilaporkan' }, { id: 'ktb3', text: 'Catatan perbaikan disusun' } ],
    'Koordinator Tata Rias': [ { id: 'ktr1', text: 'Stok dan bahan yang habis dicatat' }, { id: 'ktr2', text: 'Kesesuaian rias dengan karakter dinilai' }, { id: 'ktr3', text: 'Catatan perbaikan disusun' } ],
    'Koordinator Tata Musik': [ { id: 'ktm1', text: 'Kualitas audio dinilai' }, { id: 'ktm2', text: 'File audio diarsipkan' }, { id: 'ktm3', text: 'Catatan perbaikan disusun' } ],
    'Pemeran': [ { id: 'pm1', text: 'Mengikuti evaluasi akhir' }, { id: 'pm2', text: 'Memberi umpan balik ke sesama pemeran' }, { id: 'pm3', text: 'Menyampaikan catatan perbaikan diri' } ],
    'Anggota Divisi': [ { id: 'ad1', text: 'Mengikuti evaluasi akhir' }, { id: 'ad2', text: 'Memberi umpan balik ke koordinator' }, { id: 'ad3', text: 'Memberi umpan balik ke rekan satu divisi' } ]
  }
};

// ─── MATRIKS PENILAIAN 360° (Sesuai Spesifikasi 4.2) ───
export const ASSESSMENT_MATRIX: Record<string, { category: string, roles: string[] }[]> = {
  'Pimpinan Produksi': [
    { category: 'GURU', roles: ['Guru Pengampu'] },
    { category: 'BAWAHAN', roles: ['Sekretaris', 'Bendahara', 'Koordinator Publikasi', 'Koordinator Perlengkapan'] },
    { category: 'SUTRADARA', roles: ['Sutradara'] },
    { category: 'ASISTEN', roles: ['Asisten Sutradara'] }
  ],
  'Sekretaris': [ { category: 'PIMPROD', roles: ['Pimpinan Produksi'] } ],
  'Bendahara': [ { category: 'PIMPROD', roles: ['Pimpinan Produksi'] } ],
  'Koordinator Publikasi': [ { category: 'PIMPROD', roles: ['Pimpinan Produksi'] }, { category: 'ANGGOTA', roles: ['Anggota Publikasi'] } ],
  'Koordinator Perlengkapan': [ { category: 'PIMPROD', roles: ['Pimpinan Produksi'] }, { category: 'ANGGOTA', roles: ['Anggota Perlengkapan'] } ],
  'Sutradara': [
    { category: 'GURU', roles: ['Guru Pengampu'] },
    { category: 'KOORDINATOR', roles: ['Koordinator Tata Panggung', 'Koordinator Tata Busana', 'Koordinator Tata Rias', 'Koordinator Tata Musik'] },
    { category: 'PEMERAN', roles: ['Pemeran'] },
    { category: 'ASISTEN', roles: ['Asisten Sutradara'] }
  ],
  'Asisten Sutradara': [ { category: 'SUTRADARA', roles: ['Sutradara'] }, { category: 'PEMERAN', roles: ['Pemeran'] } ],
  'Koordinator Tata Panggung': [ { category: 'SUTRADARA', roles: ['Sutradara'] }, { category: 'ANGGOTA', roles: ['Anggota Tata Panggung'] } ],
  'Koordinator Tata Busana': [ { category: 'SUTRADARA', roles: ['Sutradara'] }, { category: 'ANGGOTA', roles: ['Anggota Tata Busana'] } ],
  'Koordinator Tata Rias': [ { category: 'SUTRADARA', roles: ['Sutradara'] }, { category: 'ANGGOTA', roles: ['Anggota Tata Rias'] } ],
  'Koordinator Tata Musik': [ { category: 'SUTRADARA', roles: ['Sutradara'] }, { category: 'ANGGOTA', roles: ['Anggota Tata Musik'] } ],
  'Pemeran': [ { category: 'SUTRADARA', roles: ['Sutradara'] }, { category: 'ASISTEN', roles: ['Asisten Sutradara'] }, { category: 'SESAMA_PEMERAN', roles: ['Pemeran'] } ],
  'Anggota Publikasi': [ { category: 'KOORDINATOR', roles: ['Koordinator Publikasi'] }, { category: 'REKAN', roles: ['Anggota Publikasi'] } ],
  'Anggota Perlengkapan': [ { category: 'KOORDINATOR', roles: ['Koordinator Perlengkapan'] }, { category: 'REKAN', roles: ['Anggota Perlengkapan'] } ],
  'Anggota Tata Panggung': [ { category: 'KOORDINATOR', roles: ['Koordinator Tata Panggung'] }, { category: 'REKAN', roles: ['Anggota Tata Panggung'] } ],
  'Anggota Tata Busana': [ { category: 'KOORDINATOR', roles: ['Koordinator Tata Busana'] }, { category: 'REKAN', roles: ['Anggota Tata Busana'] } ],
  'Anggota Tata Rias': [ { category: 'KOORDINATOR', roles: ['Koordinator Tata Rias'] }, { category: 'REKAN', roles: ['Anggota Tata Rias'] } ],
  'Anggota Tata Musik': [ { category: 'KOORDINATOR', roles: ['Koordinator Tata Musik'] }, { category: 'REKAN', roles: ['Anggota Tata Musik'] } ],
};

// ─── BOBOT KELOMPOK PENILAI (Sesuai Spesifikasi 6.1) ───
export const ASSESSOR_WEIGHTS: Record<string, { REGULAR: Record<string, number>, PERTUNJUKAN: Record<string, number> }> = {
  'Pimpinan Produksi': { REGULAR: { GURU: 40, BAWAHAN: 30, SUTRADARA: 15, ASISTEN: 15 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, BAWAHAN: 30, SUTRADARA: 15, ASISTEN: 15 } },
  'Sekretaris': { REGULAR: { PIMPROD: 100 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, PIMPROD: 60 } },
  'Bendahara': { REGULAR: { PIMPROD: 100 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, PIMPROD: 60 } },
  'Koordinator Publikasi': { REGULAR: { PIMPROD: 50, ANGGOTA: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, PIMPROD: 30, ANGGOTA: 30 } },
  'Koordinator Perlengkapan': { REGULAR: { PIMPROD: 50, ANGGOTA: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, PIMPROD: 30, ANGGOTA: 30 } },
  'Sutradara': { REGULAR: { GURU: 40, KOORDINATOR: 25, PEMERAN: 20, ASISTEN: 15 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 20, PEMERAN: 20, ASISTEN: 20 } },
  'Asisten Sutradara': { REGULAR: { SUTRADARA: 50, PEMERAN: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, SUTRADARA: 30, PEMERAN: 30 } },
  'Koordinator Tata Panggung': { REGULAR: { SUTRADARA: 50, ANGGOTA: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, SUTRADARA: 20, ANGGOTA: 20, PEMERAN: 20 } },
  'Koordinator Tata Busana': { REGULAR: { SUTRADARA: 50, ANGGOTA: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, SUTRADARA: 20, ANGGOTA: 20, PEMERAN: 20 } },
  'Koordinator Tata Rias': { REGULAR: { SUTRADARA: 50, ANGGOTA: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, SUTRADARA: 20, ANGGOTA: 20, PEMERAN: 20 } },
  'Koordinator Tata Musik': { REGULAR: { SUTRADARA: 50, ANGGOTA: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, SUTRADARA: 20, ANGGOTA: 20, PEMERAN: 20 } },
  'Pemeran': { REGULAR: { SESAMA_PEMERAN: 50, SUTRADARA: 25, ASISTEN: 25 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, SESAMA_PEMERAN: 30, SUTRADARA: 15, ASISTEN: 15 } },
  'Anggota Publikasi': { REGULAR: { KOORDINATOR: 50, REKAN: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 } },
  'Anggota Perlengkapan': { REGULAR: { KOORDINATOR: 50, REKAN: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 } },
  'Anggota Tata Panggung': { REGULAR: { KOORDINATOR: 50, REKAN: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 } },
  'Anggota Tata Busana': { REGULAR: { KOORDINATOR: 50, REKAN: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 } },
  'Anggota Tata Rias': { REGULAR: { KOORDINATOR: 50, REKAN: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 } },
  'Anggota Tata Musik': { REGULAR: { KOORDINATOR: 50, REKAN: 50 }, PERTUNJUKAN: { PENAMPILAN_GURU: 40, KOORDINATOR: 30, REKAN: 30 } },
};

export const SCORE_SCALE: Record<number, { label: string; score100: number; badgeColor: string }> = {
  1: { label: 'Perlu Bimbingan', score100: 25, badgeColor: 'bg-red-100 text-red-700 border-red-300' },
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
  return ROLE_TO_DIVISION[normalizeUserRole(role)] || { id: '', name: 'Pemeran' };
}
