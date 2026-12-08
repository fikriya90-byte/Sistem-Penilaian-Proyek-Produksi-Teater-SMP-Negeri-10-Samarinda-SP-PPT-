// src/components/modules/ReportTemplatesTab.tsx
// ===================================================
// Tab "Laporan Peran" — UI utama untuk mengakses
// 13 template laporan HTML per-peran.
// Setiap role hanya melihat laporannya sendiri;
// guru/admin/super-admin melihat semuanya.
// ===================================================
import React, { useEffect, useMemo, useState } from 'react';
import {
  Crown, FileText, Wallet, Sparkles, Film, Star, Users,
  Package, Camera, Layers, Palette, Scissors, Music,
  ExternalLink, Search, Trash2, CheckCircle, Clock,
  Info, ShieldAlert, BookOpen, GraduationCap, FileCheck, X,
} from 'lucide-react';
import { useAuth } from '../../core/authContext';
import { useToast } from '../common/Toast';
import {
  REPORT_TEMPLATES,
  REPORT_CATEGORIES,
  REPORT_CATEGORY_COLORS,
  REPORT_GRADIENTS,
  ReportTemplate,
  ReportCategory,
  TEACHER_ROLES,
  getReportTemplatesForRole,
  getReportStorageKey,
  buildReportUrl,
} from '../../core/reportTemplates';

// ─────────────────────────────────────────────────────
// ICON MAP
// ─────────────────────────────────────────────────────
const ICONS: Record<string, any> = {
  Crown, FileText, Wallet, Sparkles, Film, Star, Users,
  Package, Camera, Layers, Palette, Scissors, Music,
};

// ─────────────────────────────────────────────────────
// DETEKSI ISI LAPORAN DI LOCALSTORAGE
// ─────────────────────────────────────────────────────
interface ReportStatus {
  filled: boolean;
  filledCount: number;
  totalCount: number;
}

function getReportStatus(code: string): ReportStatus {
  try {
    const raw = localStorage.getItem(getReportStorageKey(code));
    if (!raw) return { filled: false, filledCount: 0, totalCount: 0 };
    const parsed = JSON.parse(raw) as Record<string, string>;
    const values = Object.values(parsed);
    const filledCount = values.filter((v) => {
      if (!v) return false;
      const txt = String(v).replace(/<[^>]*>/g, '').trim();
      return txt.length > 0;
    }).length;
    return {
      filled: filledCount > 0,
      filledCount,
      totalCount: values.length,
    };
  } catch {
    return { filled: false, filledCount: 0, totalCount: 0 };
  }
}

// ─────────────────────────────────────────────────────
// KOMPONEN UTAMA
// ─────────────────────────────────────────────────────
export const ReportTemplatesTab: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [filterCategory, setFilterCategory] = useState<'ALL' | ReportCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [resetTarget, setResetTarget] = useState<ReportTemplate | null>(null);

  const isTeacher = !!user && TEACHER_ROLES.includes(user.role);

  const accessibleReports = useMemo(
    () => getReportTemplatesForRole(user?.role),
    [user?.role]
  );

  // Refilter data saat refresh tick berubah (setelah reset)
  const reportsWithStatus = useMemo(
    () => accessibleReports.map((r) => ({ report: r, status: getReportStatus(r.code) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accessibleReports, refreshTick]
  );

  const filtered = useMemo(() => {
    return reportsWithStatus.filter(({ report }) => {
      if (filterCategory !== 'ALL' && report.category !== filterCategory) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          report.title.toLowerCase().includes(q) ||
          report.shortTitle.toLowerCase().includes(q) ||
          report.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [reportsWithStatus, filterCategory, searchQuery]);

  // Stats
  const stats = useMemo(() => {
    const total = accessibleReports.length;
    const filled = reportsWithStatus.filter((r) => r.status.filled).length;
    const categories = new Set(accessibleReports.map((r) => r.category)).size;
    return { total, filled, categories };
  }, [accessibleReports, reportsWithStatus]);

  // Handle open report
  const handleOpen = (report: ReportTemplate) => {
    try {
      const url = buildReportUrl(report.code);
      window.open(url, '_blank', 'noopener,noreferrer');
      showToast(`Membuka "${report.shortTitle}" di tab baru...`, 'info');
    } catch (err) {
      showToast('Gagal membuka laporan.', 'error');
    }
  };

  // Handle reset
  const handleConfirmReset = () => {
    if (!resetTarget) return;
    try {
      localStorage.removeItem(getReportStorageKey(resetTarget.code));
      showToast(`Laporan "${resetTarget.shortTitle}" berhasil direset.`, 'info');
      setRefreshTick((t) => t + 1);
    } catch {
      showToast('Gagal mereset laporan.', 'error');
    } finally {
      setResetTarget(null);
    }
  };

  // ─────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────
  if (!user) {
    return (
      <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
        <ShieldAlert className="w-12 h-12 mx-auto text-slate-300 mb-3" />
        <p className="text-sm font-bold text-slate-500">Harap login terlebih dahulu.</p>
      </div>
    );
  }

  if (accessibleReports.length === 0) {
    return (
      <div className="p-8 sm:p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
        <ShieldAlert className="w-14 h-14 mx-auto text-slate-300 dark:text-slate-600 mb-3" />
        <h3 className="text-base font-extrabold text-slate-700 dark:text-slate-200">
          Belum Ada Laporan untuk Peran Anda
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto leading-relaxed">
          Laporan peran tersedia untuk Pimpinan Produksi, Sekretaris, Bendahara, Sutradara,
          Asisten Sutradara, Pemeran, dan semua Koordinator/ Anggota Divisi.
          <br />
          Hubungi <strong>Guru Pengampu</strong> jika peran Anda seharusnya punya laporan.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* ═══════════════════════════════════════════════ */}
      {/* HEADER: STATS */}
      {/* ═══════════════════════════════════════════════ */}
      <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-indigo-900 via-purple-900 to-slate-900 text-white shadow-xl border border-indigo-500/30">
        <div className="flex items-start gap-3 mb-4">
          <span className="p-2.5 rounded-2xl bg-white/10 border border-white/20 shrink-0">
            <FileCheck className="w-6 h-6 text-emerald-300" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-black leading-tight">
              {isTeacher ? 'Semua Laporan Peran' : 'Laporan Peran Anda'}
            </h2>
            <p className="text-[11px] sm:text-xs text-indigo-200/90 mt-0.5 leading-relaxed">
              {isTeacher
                ? 'Sebagai guru/admin, Anda dapat membuka semua template untuk dipelajari atau diuji-isi.'
                : 'Isi laporan Anda di browser ini, cetak PDF, lalu unggah ke Google Drive.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <div className="p-2.5 sm:p-3 rounded-xl bg-white/10 border border-white/15">
            <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-indigo-200">
              Tersedia
            </p>
            <p className="text-xl sm:text-2xl font-black text-white mt-0.5">{stats.total}</p>
            <p className="text-[9px] sm:text-[10px] text-indigo-200/80">template</p>
          </div>
          <div className="p-2.5 sm:p-3 rounded-xl bg-white/10 border border-white/15">
            <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-emerald-200">
              Sudah Diisi
            </p>
            <p className="text-xl sm:text-2xl font-black text-emerald-300 mt-0.5">
              {stats.filled}
            </p>
            <p className="text-[9px] sm:text-[10px] text-indigo-200/80">laporan</p>
          </div>
          <div className="p-2.5 sm:p-3 rounded-xl bg-white/10 border border-white/15">
            <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-amber-200">
              Kategori
            </p>
            <p className="text-xl sm:text-2xl font-black text-amber-300 mt-0.5">
              {stats.categories}
            </p>
            <p className="text-[9px] sm:text-[10px] text-indigo-200/80">jenis</p>
          </div>
        </div>

        {isTeacher && (
          <div className="mt-3 p-2.5 rounded-xl bg-white/10 border border-white/20 flex items-start gap-2">
            <GraduationCap className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-300" />
            <p className="text-[10px] sm:text-[11px] text-indigo-100 leading-relaxed">
              <strong>Mode Guru:</strong> Laporan siswa tersimpan di perangkat masing-masing.
              Untuk melihat hasil siswa, minta mereka mengunggah <strong>PDF ke folder Drive kelas</strong>.
            </p>
          </div>
        )}
      </div>

      {/* ═══════════════════════════════════════════════ */}
      {/* INFO BANNER: CARA PAKAI */}
      {/* ═══════════════════════════════════════════════ */}
      <div className="p-3 sm:p-4 rounded-2xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 flex items-start gap-2.5">
        <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
        <div className="text-[11px] sm:text-xs text-blue-900 dark:text-blue-200 leading-relaxed">
          <p className="font-bold mb-1">Cara Menggunakan Laporan</p>
          <ol className="list-decimal pl-4 space-y-0.5">
            <li>Klik <strong>"Buka &amp; Isi"</strong> — laporan terbuka di tab baru.</li>
            <li>Isi kolom abu-abu, tersimpan <strong>otomatis</strong> di browser Anda.</li>
            <li>Klik <strong>"Cetak / Simpan PDF"</strong> di toolbar laporan → pilih <em>Save as PDF</em>, ukuran A4.</li>
            <li>Unggah PDF ke Google Drive, lalu kirim link ke Guru Pengampu.</li>
          </ol>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════ */}
      {/* FILTER BAR */}
      {/* ═══════════════════════════════════════════════ */}
      <div className="p-3 sm:p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col md:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-slate-400" />
          <input
            type="text"
            placeholder="Cari laporan..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {REPORT_CATEGORIES.map((c) => {
            const isActive = filterCategory === c.id;
            const catColor =
              c.id !== 'ALL'
                ? REPORT_CATEGORY_COLORS[c.id as ReportCategory]
                : '';
            return (
              <button
                key={c.id}
                onClick={() => setFilterCategory(c.id as 'ALL' | ReportCategory)}
                className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition border ${
                  isActive
                    ? c.id === 'ALL'
                      ? 'bg-slate-900 dark:bg-slate-700 text-white border-slate-900 dark:border-slate-700'
                      : `${catColor} shadow-sm`
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ═══════════════════════════════════════════════ */}
      {/* GRID LAPORAN */}
      {/* ═══════════════════════════════════════════════ */}
      {filtered.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
          <BookOpen className="w-12 h-12 mx-auto text-slate-300 dark:text-slate-600 mb-3" />
          <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
            Tidak ada laporan cocok dengan pencarian.
          </p>
          <button
            onClick={() => {
              setSearchQuery('');
              setFilterCategory('ALL');
            }}
            className="mt-3 px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 text-white text-xs font-bold"
          >
            Reset Filter
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
          {filtered.map(({ report: r, status }) => {
            const Icon = ICONS[r.icon] || FileText;
            const gradient = REPORT_GRADIENTS[r.color] || 'from-slate-500 to-slate-700';
            const catColor = REPORT_CATEGORY_COLORS[r.category];

            return (
              <div
                key={r.id}
                className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm hover:shadow-md transition space-y-3 flex flex-col"
              >
                {/* HEADER CARD */}
                <div className="flex items-start gap-3">
                  <span
                    className={`p-2.5 sm:p-3 rounded-2xl bg-gradient-to-br ${gradient} text-white shadow-md shrink-0`}
                  >
                    <Icon className="w-5 h-5 sm:w-6 sm:h-6" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap mb-1">
                      <span
                        className={`text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-md border ${catColor}`}
                      >
                        {r.category}
                      </span>
                      {status.filled && (
                        <span className="text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-500/40 flex items-center gap-1">
                          <CheckCircle className="w-2.5 h-2.5" />
                          Sudah diisi ({status.filledCount})
                        </span>
                      )}
                      {!status.filled && status.totalCount > 0 && (
                        <span className="text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40 flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5" />
                          Draf
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-snug">
                      {r.title}
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      {r.description}
                    </p>
                  </div>
                </div>

                {/* DOKUMEN LIST */}
                <div className="pt-2 border-t border-slate-100 dark:border-slate-700">
                  <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1.5">
                    Dokumen di dalamnya ({r.documents.length})
                  </p>
                  <ul className="space-y-0.5">
                    {r.documents.map((d, i) => (
                      <li
                        key={i}
                        className="text-[11px] text-slate-700 dark:text-slate-300 flex items-start gap-1.5"
                      >
                        <FileText className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                        <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* ACTIONS */}
                <div className="pt-2 mt-auto border-t border-slate-100 dark:border-slate-700 flex items-center gap-2">
                  <button
                    onClick={() => handleOpen(r)}
                    className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-600 hover:to-purple-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-md transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Buka &amp; Isi
                  </button>
                  {status.filled && (
                    <button
                      onClick={() => setResetTarget(r)}
                      className="px-3 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 font-bold text-xs border border-rose-200 dark:border-rose-500/30 flex items-center gap-1.5"
                      title="Reset isian laporan"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ═══════════════════════════════════════════════ */}
      {/* MODAL KONFIRMASI RESET */}
      {/* ═══════════════════════════════════════════════ */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/70 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              <span className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-300 shrink-0">
                <Trash2 className="w-5 h-5" />
              </span>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Reset Isian Laporan?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Semua isian pada laporan <strong>"{resetTarget.title}"</strong> akan
                  dihapus dari browser ini. Tindakan ini <strong>tidak bisa dibatalkan</strong>.
                </p>
              </div>
              <button
                onClick={() => setResetTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex items-start gap-2">
              <Info className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[10px] text-amber-900 dark:text-amber-200 leading-relaxed">
                Pastikan Anda sudah <strong>mencetak / menyimpan PDF</strong> laporan sebelum reset.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-700">
              <button
                onClick={() => setResetTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Batal
              </button>
              <button
                onClick={handleConfirmReset}
                className="px-5 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 text-white font-bold text-xs shadow-sm flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Ya, Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
