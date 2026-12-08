// src/core/reportTemplates.ts
// ===================================================
// Definisi template laporan HTML per-peran.
// Setiap role hanya bisa akses laporannya sendiri.
// Guru Pengampu / Admin / Super Admin bisa akses semua.
// TANPA NIS/NIP sesuai permintaan.
// ===================================================

export type ReportCategory =
  | 'KEPEMIMPINAN'
  | 'ADMINISTRASI'
  | 'KEUANGAN'
  | 'ARTISTIK'
  | 'DIVISI';

export interface ReportTemplate {
  id: string;
  code: string;              // = nama file HTML (tanpa .html) = data-key
  title: string;
  shortTitle: string;
  description: string;
  category: ReportCategory;
  allowedRoles: string[];
  icon: string;              // nama lucide icon
  color: string;             // kunci gradient
  documents: string[];       // daftar dokumen di dalam HTML
}

// ─────────────────────────────────────────────────────
// KONSTANTA PERAN
// ─────────────────────────────────────────────────────
export const TEACHER_ROLES = ['Guru Pengampu', 'Admin', 'Super Admin'];

export const ALL_DIVISION_ROLES = [
  'Anggota Perlengkapan',
  'Anggota Publikasi',
  'Anggota Tata Panggung',
  'Anggota Tata Rias',
  'Anggota Tata Busana',
  'Anggota Tata Musik',
];

// ─────────────────────────────────────────────────────
// DAFTAR TEMPLATE (13 item)
// ─────────────────────────────────────────────────────
export const REPORT_TEMPLATES: ReportTemplate[] = [
  // 1. PIMPINAN PRODUKSI
  {
    id: 'report-pimpinan-produksi',
    code: '01-pimpinan-produksi',
    title: 'Laporan Pimpinan Produksi',
    shortTitle: 'Pimprod',
    description:
      'Rancangan produksi, laporan peran Pimprod, laporan pasca produksi (FINAL), dan evaluasi pementasan (FINAL).',
    category: 'KEPEMIMPINAN',
    allowedRoles: ['Pimpinan Produksi', ...TEACHER_ROLES],
    icon: 'Crown',
    color: 'amber',
    documents: [
      'Rancangan Produksi',
      'Laporan Peran Pimpinan Produksi',
      'Laporan Pasca Produksi (FINAL)',
      'Laporan Evaluasi Pementasan (FINAL)',
    ],
  },

  // 2. SEKRETARIS
  {
    id: 'report-sekretaris',
    code: '02-sekretaris',
    title: 'Laporan Sekretaris',
    shortTitle: 'Sekretaris',
    description:
      'Laporan peran sekretaris, logbook latihan tiap sesi, dan laporan pasca produksi (FINAL).',
    category: 'ADMINISTRASI',
    allowedRoles: ['Sekretaris', ...TEACHER_ROLES],
    icon: 'FileText',
    color: 'blue',
    documents: [
      'Laporan Peran Sekretaris',
      'Logbook Latihan',
      'Laporan Pasca Produksi (FINAL)',
    ],
  },

  // 3. BENDAHARA
  {
    id: 'report-bendahara',
    code: '03-bendahara',
    title: 'Laporan Bendahara',
    shortTitle: 'Bendahara',
    description:
      'Laporan keuangan lengkap (sumber dana, rincian pemasukan & pengeluaran, ringkasan) dan laporan peran bendahara.',
    category: 'KEUANGAN',
    allowedRoles: ['Bendahara', ...TEACHER_ROLES],
    icon: 'Wallet',
    color: 'emerald',
    documents: ['Laporan Keuangan', 'Laporan Peran Bendahara'],
  },

  // 4. SUTRADARA
  {
    id: 'report-sutradara',
    code: '04-sutradara',
    title: 'Laporan Sutradara',
    shortTitle: 'Sutradara',
    description:
      'Rancangan produksi, konsep & interpretasi naskah, blocking, catatan arahan, dan evaluasi pementasan (FINAL).',
    category: 'ARTISTIK',
    allowedRoles: ['Sutradara', ...TEACHER_ROLES],
    icon: 'Sparkles',
    color: 'purple',
    documents: [
      'Rancangan Produksi',
      'Laporan Peran Sutradara',
      'Laporan Evaluasi Pementasan (FINAL)',
    ],
  },

  // 5. ASISTEN SUTRADARA
  {
    id: 'report-asisten-sutradara',
    code: '05-asisten-sutradara',
    title: 'Laporan Asisten Sutradara',
    shortTitle: 'Asisten Sutradara',
    description:
      'Laporan peran asisten sutradara, catatan blocking harian, prompt book & cue sheet, dan pasca produksi (FINAL).',
    category: 'ARTISTIK',
    allowedRoles: ['Asisten Sutradara', ...TEACHER_ROLES],
    icon: 'Film',
    color: 'pink',
    documents: [
      'Laporan Peran Asisten Sutradara',
      'Laporan Pasca Produksi (FINAL)',
    ],
  },

  // 6. PEMERAN
  {
    id: 'report-pemeran',
    code: '06-pemeran',
    title: 'Laporan Peran Pemeran',
    shortTitle: 'Pemeran',
    description:
      'Cara mendalami karakter, perkembangan latihan 3 tahap, kendala, dan refleksi pembelajaran.',
    category: 'ARTISTIK',
    allowedRoles: ['Pemeran', ...TEACHER_ROLES],
    icon: 'Star',
    color: 'rose',
    documents: ['Laporan Peran Pemeran'],
  },

  // 7. ANGGOTA DIVISI (SEMUA)
  {
    id: 'report-anggota-divisi',
    code: '07-anggota-divisi',
    title: 'Laporan Pribadi Anggota Divisi',
    shortTitle: 'Anggota Divisi',
    description:
      'Berlaku untuk semua anggota divisi (Perlengkapan, Publikasi, Panggung, Rias, Busana, Musik). Berisi kontribusi konkret, kendala, dan refleksi.',
    category: 'DIVISI',
    allowedRoles: [...ALL_DIVISION_ROLES, ...TEACHER_ROLES],
    icon: 'Users',
    color: 'teal',
    documents: ['Laporan Pribadi Anggota Divisi'],
  },

  // 8. KOORDINATOR PERLENGKAPAN
  {
    id: 'report-koordinator-perlengkapan',
    code: 'koordinator-perlengkapan',
    title: 'Laporan Koordinator Perlengkapan',
    shortTitle: 'Koor. Perlengkapan',
    description:
      'Daftar kebutuhan, peminjaman & pengembalian, kondisi perlengkapan, hasil akhir, dan evaluasi divisi.',
    category: 'DIVISI',
    allowedRoles: ['Koordinator Perlengkapan', ...TEACHER_ROLES],
    icon: 'Package',
    color: 'cyan',
    documents: ['Laporan Divisi Perlengkapan'],
  },

  // 9. KOORDINATOR PUBLIKASI & DOKUMENTASI
  {
    id: 'report-koordinator-publikasi',
    code: 'koordinator-publikasi-dokumentasi',
    title: 'Laporan Koordinator Publikasi & Dokumentasi',
    shortTitle: 'Koor. Publikasi',
    description:
      'Rencana & hasil poster, media sosial, jadwal foto/video, dan daftar berkas dokumentasi.',
    category: 'DIVISI',
    allowedRoles: ['Koordinator Publikasi', ...TEACHER_ROLES],
    icon: 'Camera',
    color: 'indigo',
    documents: ['Laporan Divisi Publikasi & Dokumentasi'],
  },

  // 10. KOORDINATOR TATA PANGGUNG
  {
    id: 'report-koordinator-panggung',
    code: 'koordinator-tata-panggung',
    title: 'Laporan Koordinator Tata Panggung',
    shortTitle: 'Koor. Panggung',
    description:
      'Desain panggung, tata letak, properti, kendala teknis pemasangan, dan evaluasi divisi.',
    category: 'DIVISI',
    allowedRoles: ['Koordinator Tata Panggung', ...TEACHER_ROLES],
    icon: 'Layers',
    color: 'purple',
    documents: ['Laporan Divisi Tata Panggung'],
  },

  // 11. KOORDINATOR TATA RIAS
  {
    id: 'report-koordinator-rias',
    code: 'koordinator-tata-rias',
    title: 'Laporan Koordinator Tata Rias',
    shortTitle: 'Koor. Rias',
    description:
      'Rancangan rias per karakter, bahan & alat yang digunakan, kesesuaian rias dengan tokoh.',
    category: 'DIVISI',
    allowedRoles: ['Koordinator Tata Rias', ...TEACHER_ROLES],
    icon: 'Palette',
    color: 'pink',
    documents: ['Laporan Divisi Tata Rias'],
  },

  // 12. KOORDINATOR TATA BUSANA
  {
    id: 'report-koordinator-busana',
    code: 'koordinator-tata-busana',
    title: 'Laporan Koordinator Tata Busana',
    shortTitle: 'Koor. Busana',
    description:
      'Rancangan kostum per karakter, bahan & sumber kostum, kesesuaian kostum dengan karakter.',
    category: 'DIVISI',
    allowedRoles: ['Koordinator Tata Busana', ...TEACHER_ROLES],
    icon: 'Scissors',
    color: 'indigo',
    documents: ['Laporan Divisi Tata Busana'],
  },

  // 13. KOORDINATOR TATA MUSIK
  {
    id: 'report-koordinator-musik',
    code: 'koordinator-tata-suara-musik',
    title: 'Laporan Koordinator Tata Suara & Musik',
    shortTitle: 'Koor. Musik',
    description:
      'Daftar lagu & efek suara, sumber bunyi, dan teknis pengisian suara saat pementasan.',
    category: 'DIVISI',
    allowedRoles: ['Koordinator Tata Musik', ...TEACHER_ROLES],
    icon: 'Music',
    color: 'cyan',
    documents: ['Laporan Divisi Tata Suara & Musik'],
  },
];

// ─────────────────────────────────────────────────────
// KATEGORI & WARNA
// ─────────────────────────────────────────────────────
export const REPORT_CATEGORIES = [
  { id: 'ALL', label: 'Semua' },
  { id: 'KEPEMIMPINAN', label: 'Kepemimpinan' },
  { id: 'ADMINISTRASI', label: 'Administrasi' },
  { id: 'KEUANGAN', label: 'Keuangan' },
  { id: 'ARTISTIK', label: 'Artistik' },
  { id: 'DIVISI', label: 'Divisi' },
] as const;

export const REPORT_CATEGORY_COLORS: Record<ReportCategory, string> = {
  KEPEMIMPINAN: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40',
  ADMINISTRASI: 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/40',
  KEUANGAN:     'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40',
  ARTISTIK:     'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-500/20 dark:text-purple-300 dark:border-purple-500/40',
  DIVISI:       'bg-cyan-100 text-cyan-800 border-cyan-300 dark:bg-cyan-500/20 dark:text-cyan-300 dark:border-cyan-500/40',
};

export const REPORT_GRADIENTS: Record<string, string> = {
  amber:   'from-amber-500 to-amber-700',
  blue:    'from-blue-500 to-blue-700',
  emerald: 'from-emerald-500 to-emerald-700',
  purple:  'from-purple-500 to-purple-700',
  pink:    'from-pink-500 to-pink-700',
  rose:    'from-rose-500 to-rose-700',
  teal:    'from-teal-500 to-teal-700',
  cyan:    'from-cyan-500 to-cyan-700',
  indigo:  'from-indigo-500 to-indigo-700',
};

// ─────────────────────────────────────────────────────
// UTIL
// ─────────────────────────────────────────────────────
export const REPORT_STORAGE_PREFIX = 'laporan-teater-';

export function getReportStorageKey(code: string): string {
  return `${REPORT_STORAGE_PREFIX}${code}`;
}

export function buildReportUrl(code: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const withSlash = base.endsWith('/') ? base : `${base}/`;
  return `${withSlash}reports/${code}.html`;
}

export function getReportTemplatesForRole(
  role: string | null | undefined
): ReportTemplate[] {
  if (!role) return [];
  if (TEACHER_ROLES.includes(role)) return REPORT_TEMPLATES;
  return REPORT_TEMPLATES.filter((t) => t.allowedRoles.includes(role));
}

export function canAccessReport(
  report: ReportTemplate,
  role: string | null | undefined
): boolean {
  if (!role) return false;
  if (TEACHER_ROLES.includes(role)) return true;
  return report.allowedRoles.includes(role);
}

export function getReportByCode(code: string): ReportTemplate | undefined {
  return REPORT_TEMPLATES.find((t) => t.code === code);
}
