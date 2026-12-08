// src/core/reportTemplates.ts
// ===================================================
// Definisi 5 template laporan HTML per-peran.
// Setiap role hanya bisa akses laporannya sendiri.
// Guru Pengampu / Admin / Super Admin bisa akses semua.
// ===================================================

export interface ReportTemplate {
  id: string;
  code: string;              // = nama file HTML (tanpa .html)
  title: string;
  shortTitle: string;
  description: string;
  category: 'KEPEMIMPINAN' | 'ADMINISTRASI' | 'KEUANGAN' | 'ARTISTIK';
  filePath: string;          // relatif ke index.html
  allowedRoles: string[];
  icon: string;              // nama lucide icon
  color: string;             // untuk gradient
  documents: string[];       // daftar dokumen di dalam HTML
}

export const REPORT_TEMPLATES: ReportTemplate[] = [
  {
    id: 'report-pimpinan-produksi',
    code: '01-pimpinan-produksi',
    title: 'Laporan Pimpinan Produksi',
    shortTitle: 'Pimprod',
    description:
      'Rancangan produksi, laporan peran Pimprod, laporan pasca produksi, dan evaluasi pementasan.',
    category: 'KEPEMIMPINAN',
    filePath: './reports/01-pimpinan-produksi.html',
    allowedRoles: ['Pimpinan Produksi', 'Guru Pengampu', 'Admin', 'Super Admin'],
    icon: 'Crown',
    color: 'amber',
    documents: [
      'Rancangan Produksi',
      'Laporan Peran Pimpinan Produksi',
      'Laporan Pasca Produksi (FINAL)',
      'Laporan Evaluasi Pementasan (FINAL)',
    ],
  },
  {
    id: 'report-sekretaris',
    code: '02-sekretaris',
    title: 'Laporan Sekretaris',
    shortTitle: 'Sekretaris',
    description:
      'Laporan peran sekretaris, logbook latihan tiap sesi, dan pasca produksi.',
    category: 'ADMINISTRASI',
    filePath: './reports/02-sekretaris.html',
    allowedRoles: ['Sekretaris', 'Guru Pengampu', 'Admin', 'Super Admin'],
    icon: 'FileText',
    color: 'blue',
    documents: [
      'Laporan Peran Sekretaris',
      'Logbook Latihan',
      'Laporan Pasca Produksi (FINAL)',
    ],
  },
  {
    id: 'report-bendahara',
    code: '03-bendahara',
    title: 'Laporan Bendahara',
    shortTitle: 'Bendahara',
    description:
      'Laporan keuangan lengkap (sumber dana, rincian pemasukan/pengeluaran, ringkasan) dan laporan peran bendahara.',
    category: 'KEUANGAN',
    filePath: './reports/03-bendahara.html',
    allowedRoles: ['Bendahara', 'Guru Pengampu', 'Admin', 'Super Admin'],
    icon: 'Wallet',
    color: 'emerald',
    documents: ['Laporan Keuangan', 'Laporan Peran Bendahara'],
  },
  {
    id: 'report-sutradara',
    code: '04-sutradara',
    title: 'Laporan Sutradara',
    shortTitle: 'Sutradara',
    description:
      'Rancangan produksi, konsep & interpretasi naskah, blocking, dan evaluasi pementasan.',
    category: 'ARTISTIK',
    filePath: './reports/04-sutradara.html',
    allowedRoles: ['Sutradara', 'Guru Pengampu', 'Admin', 'Super Admin'],
    icon: 'Sparkles',
    color: 'purple',
    documents: [
      'Rancangan Produksi',
      'Laporan Peran Sutradara',
      'Laporan Evaluasi Pementasan (FINAL)',
    ],
  },
  {
    id: 'report-asisten-sutradara',
    code: '05-asisten-sutradara',
    title: 'Laporan Asisten Sutradara',
    shortTitle: 'Asisten Sutradara',
    description:
      'Laporan peran asisten sutradara dan catatan blocking / logbook harian.',
    category: 'ARTISTIK',
    filePath: './reports/05-asisten-sutradara.html',
    allowedRoles: ['Asisten Sutradara', 'Guru Pengampu', 'Admin', 'Super Admin'],
    icon: 'Film',
    color: 'pink',
    documents: ['Laporan Peran Asisten Sutradara'],
  },
];

export const REPORT_CATEGORIES = [
  { id: 'ALL', label: 'Semua' },
  { id: 'KEPEMIMPINAN', label: 'Kepemimpinan' },
  { id: 'ADMINISTRASI', label: 'Administrasi' },
  { id: 'KEUANGAN', label: 'Keuangan' },
  { id: 'ARTISTIK', label: 'Artistik' },
] as const;

export const REPORT_CATEGORY_COLORS: Record<string, string> = {
  KEPEMIMPINAN: 'bg-amber-100 text-amber-800 border-amber-300',
  ADMINISTRASI: 'bg-blue-100 text-blue-800 border-blue-300',
  KEUANGAN:     'bg-emerald-100 text-emerald-800 border-emerald-300',
  ARTISTIK:     'bg-purple-100 text-purple-800 border-purple-300',
};

export function getReportTemplatesForRole(
  role: string | null | undefined
): ReportTemplate[] {
  if (!role) return [];
  if (['Guru Pengampu', 'Admin', 'Super Admin'].includes(role)) {
    return REPORT_TEMPLATES;
  }
  return REPORT_TEMPLATES.filter(t => t.allowedRoles.includes(role));
}

export function canAccessReport(
  report: ReportTemplate,
  role: string | null | undefined
): boolean {
  if (!role) return false;
  if (['Guru Pengampu', 'Admin', 'Super Admin'].includes(role)) return true;
  return report.allowedRoles.includes(role);
}
