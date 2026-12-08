import React, { useState, useEffect, useMemo } from 'react';
import {
  X, Save, FileDown, RefreshCw, AlertTriangle, CheckCircle,
  Info, RotateCcw, Sparkles, FileText, Eye
} from 'lucide-react';
import { useToast } from '../common/Toast';
import { ReportTemplate, getReportStorageKey } from '../../core/reportTemplates';
import { getReportForm, FormSection, FormField } from '../../core/reportForms';

interface Props {
  template: ReportTemplate;
  onClose: () => void;
}

export const ReportFillModal: React.FC<Props> = ({ template, onClose }) => {
  const { showToast } = useToast();

  const sections: FormSection[] = useMemo(() => getReportForm(template.code), [template.code]);
  const allFields: FormField[] = useMemo(() => sections.flatMap(s => s.fields), [sections]);

  const [data, setData] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const storageKey = getReportStorageKey(template.code);

  // 1. Load Data dari LocalStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        setData(JSON.parse(saved));
        setLastSaved(new Date().toLocaleTimeString('id-ID'));
      }
    } catch (e) {
      console.warn('Gagal load draft', e);
    } finally {
      setLoading(false);
    }
  }, [storageKey]);

  // 2. Auto-save (Debounce 1 detik setiap kali ngetik)
  useEffect(() => {
    if (loading) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(data));
        setLastSaved(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
      } catch (e) {
        console.warn('Gagal auto-save', e);
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [data, loading, storageKey]);

  const update = (key: string, value: string) => {
    setData(prev => ({ ...prev, [key]: value }));
  };

  const handleReset = () => {
    if (!confirm('Reset semua isian? Data yang tersimpan di browser akan dihapus.')) return;
    setData({});
    localStorage.removeItem(storageKey);
    showToast('Isian berhasil direset.', 'info');
  };

  // Hitung Progress
  const filledCount = allFields.filter(f => {
    const val = data[f.key];
    return val !== undefined && val !== null && String(val).trim() !== '';
  }).length;
  const progressPct = allFields.length > 0 ? Math.round((filledCount / allFields.length) * 100) : 0;
  const missingRequired = allFields.filter(f => f.required && (!data[f.key] || !String(data[f.key]).trim()));

  const handleGenerate = () => {
    if (missingRequired.length > 0) {
      showToast(`Masih ada ${missingRequired.length} field wajib yang belum diisi.`, 'warning');
      return;
    }

    // Di sini Anda bisa menambahkan fungsi untuk mengekspor ke PDF/DOCX
    // atau menyimpannya ke Firestore jika dibutuhkan.
    showToast('Laporan siap disimpan/dicetak! (Simulasi Generate)', 'success');
    
    // Simulasi unduh file teks (bisa diganti ke PDF/DOCX di masa depan)
    const content = `LAPORAN: ${template.title}\n\n` + 
      sections.map(sec => `### ${sec.title}\n` + sec.fields.map(f => `${f.label}: ${data[f.key] || '-'}`).join('\n')).join('\n\n');
    
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Laporan_${template.shortTitle}_${new Date().getTime()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-2 sm:p-4 bg-slate-950/85 backdrop-blur-sm overflow-y-auto">
      <div className="w-full max-w-3xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-100 dark:border-slate-700 my-auto max-h-[97vh] flex flex-col overflow-hidden">
        
        {/* HEADER (Gradient Ungu seperti screenshot) */}
        <div className="p-5 bg-gradient-to-r from-indigo-700 via-purple-700 to-pink-700 text-white shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <span className="p-2.5 rounded-2xl bg-white/20 backdrop-blur-sm shrink-0">
                <FileText className="w-6 h-6" />
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider opacity-90">
                  Isi Detail, Generate Laporan
                </p>
                <h3 className="text-base font-black mt-0.5 truncate">{template.title}</h3>
                <p className="text-[11px] opacity-90 mt-0.5">
                  Isi bagian di bawah. Data tersimpan otomatis di perangkat Anda.
                </p>
              </div>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/20 transition shrink-0">
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="mt-4">
            <div className="flex items-center justify-between text-[10px] font-bold mb-1.5">
              <span>Progress pengisian</span>
              <span>{filledCount}/{allFields.length} - {progressPct}%</span>
            </div>
            <div className="w-full h-2 bg-white/20 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  progressPct === 100 ? 'bg-emerald-400' : progressPct >= 60 ? 'bg-amber-300' : 'bg-white/80'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* BODY (Form Fields) */}
        <div className="p-5 overflow-y-auto flex-1 space-y-6">
          <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 flex items-start gap-2">
            <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div className="text-[11px] text-blue-900 dark:text-blue-200 leading-relaxed">
              <p className="font-bold mb-1">Tips pengisian:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                <li>Draft otomatis tersimpan tiap 1 detik. Bisa ditinggal dan dilanjutkan kapan saja.</li>
                <li>Field wajib (bertanda bintang merah) harus diisi sebelum generate.</li>
              </ul>
            </div>
          </div>

          {loading ? (
            <div className="py-12 text-center">
              <RefreshCw className="w-8 h-8 mx-auto mb-3 animate-spin text-indigo-500" />
              <p className="text-xs text-slate-500">Memuat draft...</p>
            </div>
          ) : (
            sections.map((sec, si) => (
              <div key={si} className="space-y-3">
                {sec.title && (
                  <div className="flex items-center gap-2 pb-1 border-b border-slate-200 dark:border-slate-700">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                    <h4 className="text-xs font-black text-slate-800 dark:text-white uppercase tracking-wider">
                      {sec.title}
                    </h4>
                  </div>
                )}
                {sec.fields.map(field => (
                  <div key={field.key}>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      {field.label} {field.required && <span className="text-rose-500 ml-1">*</span>}
                    </label>
                    {field.type === 'textarea' ? (
                      <textarea
                        rows={field.rows || 3}
                        value={data[field.key] || ''}
                        onChange={(e) => update(field.key, e.target.value)}
                        placeholder={field.placeholder}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                      />
                    ) : (
                      <input
                        type={field.type}
                        value={data[field.key] || ''}
                        onChange={(e) => update(field.key, e.target.value)}
                        placeholder={field.placeholder}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                      />
                    )}
                    {field.hint && (
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 italic flex items-start gap-1">
                        <Info className="w-3 h-3 shrink-0 mt-0.5" />
                        <span>{field.hint}</span>
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ))
          )}
        </div>

        {/* FOOTER */}
        <div className="p-4 bg-slate-50 dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 shrink-0">
          {missingRequired.length > 0 && (
            <div className="mb-3 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[10px] text-amber-900 dark:text-amber-200 leading-relaxed">
                <strong>{missingRequired.length} field wajib belum diisi:</strong>{' '}
                {missingRequired.slice(0, 3).map(f => f.label).join(', ')}
                {missingRequired.length > 3 && ` +${missingRequired.length - 3} lainnya`}
              </p>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <button type="button" onClick={() => setShowPreview(!showPreview)}
                className="px-3 py-2 rounded-xl text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5">
                <Eye className="w-3 h-3" /> {showPreview ? 'Sembunyikan' : 'Preview'}
              </button>
              <button type="button" onClick={handleReset}
                className="px-3 py-2 rounded-xl text-[11px] font-bold text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 flex items-center gap-1.5">
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
              {lastSaved && (
                <span className="text-[10px] text-slate-400 italic">
                  Tersimpan {lastSaved}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button type="button" onClick={handleGenerate}
                disabled={missingRequired.length > 0}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white font-black text-xs shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2">
                <FileDown className="w-4 h-4" />
                Generate Laporan
              </button>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};
