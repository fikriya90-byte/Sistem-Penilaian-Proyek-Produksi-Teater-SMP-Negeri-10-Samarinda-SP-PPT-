// src/components/modules/ReportTemplatesTab.tsx
import React, { useState, useMemo, useEffect } from 'react';
import {
  Crown, FileText, Wallet, Sparkles, Film,
  ExternalLink, Search, Info, Trash2, CheckCircle, Clock,
  ShieldAlert, BookOpen,
} from 'lucide-react';
import { useAuth } from '../../core/authContext';
import { useToast } from '../common/Toast';
import {
  REPORT_TEMPLATES, REPORT_CATEGORIES, REPORT_CATEGORY_COLORS,
  getReportTemplatesForRole, ReportTemplate,
} from '../../core/reportTemplates';

const ICONS: Record<string, any> = {
  Crown, FileText, Wallet, Sparkles, Film,
};

const GRADIENTS: Record<string, string> = {
  amber:   'from-amber-500 to-amber-700',
  blue:    'from-blue-500 to-blue-700',
  emerald: 'from-emerald-500 to-emerald-700',
  purple:  'from-purple-500 to-purple-700',
  pink:    'from-pink-500 to-pink-700',
};

// Cek apakah laporan sudah pernah diisi (localStorage HTML tool)
function hasContent(code: string): boolean {
  try {
    const raw = localStorage.getItem(`laporan-teater-${code}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Object.values(parsed).some((v: any) => {
      if (!v) return false;
      // strip HTML tags lalu trim
      const txt = String(v).replace(/<[^>]*>/g, '').trim();
      return txt.length > 0;
    });
  } catch {
    return false;
  }
}

// Cek timestamp kapan terakhir diubah
function lastEdited(code: string): string | null {
  try {
    const raw = localStorage.getItem(`laporan-teater-${code}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // HTML tools tidak menyimpan timestamp, jadi kita bisa cek panjang isi saja
    return Object.keys(parsed).length > 0 ? 'ada draf' : null;
  } catch {
    return null;
  }
}

export const ReportTemplatesTab: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  // rerender trigger setelah reset
  const [, setTick] = useState(0);

  const accessibleReports = useMemo(
    () => getReportTemplatesForRole(user?.role),
    [user?.role]
  );

  const filtered = useMemo(() => {
    return accessibleReports.filter(r => {
      if (filterCategory !== 'ALL' && r.category !== filterCategory) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          r.title.toLowerCase().includes(q) ||
          r.shortTitle.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [accessibleReports, filterCategory, searchQuery]);

  const handleOpenReport = (r: ReportTemplate) => {
    try {
      window.open(r.filePath, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast('Gagal membuka laporan.', 'error');
    }
  };

  const handleResetReport = (r: ReportTemplate) => {
    if (!confirm(
      `Reset semua isian laporan "${r.title}"?\n\nTindakan ini tidak bisa dibatalkan. Pastikan laporan sudah dicetak/diunduh PDF.`
    )) return;

    try {
      localStorage.removeItem(`laporan-teater-${r.code}`);
      showToast(`Laporan "${r.shortTitle}" berhasil direset.`, 'info');
      setTick(t => t + 1);
    } catch {
      showToast('Gagal mereset laporan.', 'error');
    }
  };

  if (!user) return null;

  if (accessibleReports.length === 0) {
    return (
      <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
        <ShieldAlert className="w-12 h-12 mx-auto text-slate-300 dark:text-slate-600 mb-3" />
        <h3 className="text-sm font-extrabold text-slate-700 dark:text-slate-200">
          Tidak Ada Laporan untuk Peran Anda
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Laporan peran hanya tersedia untuk Pimpinan Produksi, Sekretaris, Bendahara,
          Sutradara, dan Asisten Sutradara. Hubungi Guru Pengampu jika ini keliru.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Info banner */}
      <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 flex items-start gap-2">
        <Info className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
        <div className="text-[11px] text-indigo-900 dark:text-indigo-200 leading-relaxed">
          <p className="font-bold">Laporan Peran — alat isi & cetak PDF</p>
          <p className="mt-0.5">
            Setiap laporan adalah <strong>alat mandiri</strong> yang terbuka di tab baru.
            Isian tersimpan otomatis di browser ini. Setelah selesai, klik <strong>"Cetak / Simpan PDF"</strong> di toolbar atas,
            pilih <em>Save as PDF</em>, lalu unggah ke Google Drive folder{' '}
            <strong>{user?.role}</strong> dan bagikan link-nya ke Guru Pengampu.
          </p>
        </div>
      </div>

      {/* Filter bar */}
      <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
          <input
            type="text"
            placeholder="Cari laporan..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
          {REPORT_CATEGORIES.map((c) => {
            const isActive = filterCategory === c.id;
            const colorClass =
              c.id === 'ALL'
                ? isActive
                  ? 'bg-slate-900 dark:bg-slate-700 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                : isActive
                ? `${REPORT_CATEGORY_COLORS[c.id]} border`
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700';
            return (
              <button
                key={c.id}
                onClick={() => setFilterCategory(c.id)}
                className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition ${colorClass}`}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Grid kartu laporan */}
      {filtered.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
          <BookOpen className="w-12 h-12 mx-auto text-slate-300 dark:text-slate-600 mb-3" />
          <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
            Tidak ada laporan cocok dengan pencarian.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filtered.map((r) => {
            const Icon = ICONS[r.icon] || FileText;
            const gradient = GRADIENTS[r.color] || 'from-slate-500 to-slate-700';
            const filled = hasContent(r.code);
            const draftNote = lastEdited(r.code);

            return (
              <div
                key={r.id}
                className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm hover:shadow-md transition space-y-3"
              >
                <div className="flex items-start gap-3">
                  <span
                    className={`p-3 rounded-2xl bg-gradient-to-br ${gradient} text-white shadow-md shrink-0`}
                  >
                    <Icon className="w-6 h-6" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${REPORT_CATEGORY_COLORS[r.category]}`}
                      >
                        {r.category}
                      </span>
                      {filled && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-500/40 flex items-center gap-1">
                          <CheckCircle className="w-2.5 h-2.5" /> Sudah diisi
                        </span>
                      )}
                      {draftNote && !filled && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40 flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5" /> Draf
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

                <div className="pt-3 border-t border-slate-100 dark:border-slate-700">
                  <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1.5">
                    Dokumen di dalamnya:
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

                <div className="pt-3 border-t border-slate-100 dark:border-slate-700 flex items-center gap-2 flex-wrap">
                  <button
                    onClick={() => handleOpenReport(r)}
                    className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-600 hover:to-purple-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-md transition min-w-[140px]"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Buka & Isi Laporan
                  </button>
                  <button
                    onClick={() => handleResetReport(r)}
                    className="px-3 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 font-bold text-xs border border-rose-200 dark:border-rose-500/30 flex items-center gap-1.5"
                    title="Reset isian laporan"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <p className="text-[10px] text-slate-400 italic flex items-center gap-1 pt-1">
                  <Info className="w-2.5 h-2.5" />
                  Terbuka di tab baru • Auto-save lokal browser
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
