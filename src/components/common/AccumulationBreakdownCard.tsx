import React from 'react';
import {
  Sigma, Sparkles, Users, Award, CheckCircle2, Clock, Info, MessageSquare,
} from 'lucide-react';
import {
  AccumulationComponentDetail,
  StudentAccumulationSummary,
  getPerformanceRubricBreakdown,
  getRole360WeightBreakdown,
} from '../../core/gradingEngine';

interface AccumulationBreakdownCardProps {
  summary: StudentAccumulationSummary;
  studentName: string;
  studentRole: string;
  customRoleWeights?: Record<string, number>;
  hidePersonalScores?: boolean;
  compact?: boolean;
}

const COMPONENT_COLOR: Record<string, { bar: string; badge: string; text: string }> = {
  PERSIAPAN: {
    bar: 'bg-amber-500',
    badge: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30',
    text: 'text-amber-700 dark:text-amber-300',
  },
  PELAKSANAAN: {
    bar: 'bg-blue-500',
    badge: 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/30',
    text: 'text-blue-700 dark:text-blue-300',
  },
  PERTUNJUKAN: {
    bar: 'bg-purple-500',
    badge: 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-500/20 dark:text-purple-300 dark:border-purple-500/30',
    text: 'text-purple-700 dark:text-purple-300',
  },
  PASCA: {
    bar: 'bg-emerald-500',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30',
    text: 'text-emerald-700 dark:text-emerald-300',
  },
  NILAI_PERTUNJUKAN: {
    bar: 'bg-gradient-to-r from-fuchsia-500 to-rose-500',
    badge: 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300 dark:bg-fuchsia-500/20 dark:text-fuchsia-300 dark:border-fuchsia-500/30',
    text: 'text-fuchsia-700 dark:text-fuchsia-300',
  },
};

export const AccumulationBreakdownCard: React.FC<AccumulationBreakdownCardProps> = ({
  summary,
  studentName,
  studentRole,
  customRoleWeights,
  hidePersonalScores = false,
  compact = false,
}) => {
  const role360Plan = getRole360WeightBreakdown(studentRole, customRoleWeights);
  const { components, groupPerformance, accumulatedScore, projectedScore, filledWeightPct } = summary;
  const groupComp = components.find(c => c.key === 'NILAI_PERTUNJUKAN');

  return (
    <div className={`rounded-3xl bg-white dark:bg-slate-900 border-2 border-indigo-200 dark:border-indigo-500/30 shadow-sm ${compact ? 'p-4 space-y-4' : 'p-5 sm:p-6 space-y-5'}`}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="p-2 rounded-xl bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 shrink-0">
            <Sigma className="w-5 h-5" />
          </span>
          <div>
            <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
              Penjelasan & Persentase Akumulasi Nilai (100%)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Transparansi perhitungan untuk <strong>{studentName}</strong> ({studentRole}) — gabungan nilai 4 tahap 360° &amp; Nilai Pertunjukan Kelompok.
            </p>
          </div>
        </div>
        {!hidePersonalScores && (
          <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
            <div className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 text-right">
              <p className="text-[10px] font-bold text-indigo-600 dark:text-indigo-300">Akumulasi Saat Ini</p>
              <p className="text-lg font-black font-mono text-indigo-800 dark:text-indigo-200 leading-tight">
                {accumulatedScore.toFixed(1)}
              </p>
            </div>
            {filledWeightPct > 0 && filledWeightPct < 100 && (
              <div className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-right">
                <p className="text-[10px] font-bold text-amber-700 dark:text-amber-300">Proyeksi (100%)</p>
                <p className="text-lg font-black font-mono text-amber-800 dark:text-amber-200 leading-tight">
                  {projectedScore.toFixed(1)}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Stacked Percentage Bar */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-300">
          <span>Proporsi Bobot Akumulasi Nilai Akhir</span>
          <span className="font-mono text-indigo-600 dark:text-indigo-300">
            Total Bobot: 100%{!hidePersonalScores ? ` • Terisi: ${filledWeightPct}%` : ''}
          </span>
        </div>
        <div className="w-full h-7 rounded-2xl overflow-hidden flex border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shadow-inner">
          {components.map(c => {
            const palette = COMPONENT_COLOR[c.key] || COMPONENT_COLOR.PERSIAPAN;
            return (
              <div
                key={c.key}
                style={{ width: `${c.weightPct}%` }}
                title={`${c.shortLabel}: ${c.weightPct}%`}
                className={`${palette.bar} text-white text-[10px] font-black flex items-center justify-center border-r border-white/30 last:border-r-0 truncate px-1`}
              >
                {c.weightPct >= 12 ? `${c.weightPct}%` : ''}
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          {components.map(c => {
            const palette = COMPONENT_COLOR[c.key] || COMPONENT_COLOR.PERSIAPAN;
            return (
              <span key={c.key} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[10px] font-bold ${palette.badge}`}>
                <span className={`w-2 h-2 rounded-full ${palette.bar}`} />
                {c.shortLabel}: <span className="font-mono">{c.weightPct}%</span>
              </span>
            );
          })}
        </div>
      </div>

      {/* Formula Box */}
      <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-start gap-2.5 text-[11px] text-slate-700 dark:text-slate-300">
        <Info className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <p className="font-bold text-slate-900 dark:text-white">
            Rumus: Nilai Akhir = Σ (Nilai Komponen × Bobot%)
          </p>
          <p className="mt-0.5">
            Komponen <strong>Nilai Pertunjukan ({groupComp?.weightPct ?? 35}%)</strong> dinilai langsung oleh Guru untuk seluruh kelas/kelompok sehingga setiap anggota mendapat poin dasar pertunjukan yang sama, ditambah nilai individu 360° di 4 tahap produksi (total 65%).
          </p>
        </div>
      </div>

      {/* 5-Component Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="py-2.5 px-3">Komponen Penilaian</th>
              <th className="py-2.5 px-3 text-center">Bobot</th>
              <th className="py-2.5 px-3 text-center">Nilai (0–100)</th>
              <th className="py-2.5 px-3 text-center hidden sm:table-cell">Rumus Hitung</th>
              <th className="py-2.5 px-3 text-center">Kontribusi Poin</th>
              <th className="py-2.5 px-3 text-center">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {components.map((c: AccumulationComponentDetail) => {
              const showScore = !hidePersonalScores || c.isGroupPerformance;
              const palette = COMPONENT_COLOR[c.key] || COMPONENT_COLOR.PERSIAPAN;
              return (
                <tr
                  key={c.key}
                  className={c.isGroupPerformance ? 'bg-fuchsia-50/70 dark:bg-fuchsia-500/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'}
                >
                  <td className="py-2.5 px-3">
                    <div className="flex items-center gap-2">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${palette.bar}`} />
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          {c.label}
                          {c.isGroupPerformance && (
                            <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-fuchsia-600 text-white uppercase">
                              Kelompok
                            </span>
                          )}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          {c.isGroupPerformance
                            ? 'Nilai tunggal kelompok dari Guru — berlaku untuk seluruh siswa kelas'
                            : `${c.assessorCount} penilaian 360° tercatat`}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono font-black text-slate-800 dark:text-slate-200">
                    {c.weightPct}%
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono font-black">
                    {!showScore ? (
                      <span className="text-slate-400 text-[10px]">Terkunci</span>
                    ) : c.score !== null ? (
                      <span className={palette.text}>{c.score.toFixed(1)}</span>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono text-[11px] text-slate-500 dark:text-slate-400 hidden sm:table-cell">
                    {!showScore ? '—' : c.score !== null ? `${c.score.toFixed(1)} × ${c.weightPct}%` : `- × ${c.weightPct}%`}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono font-black text-indigo-700 dark:text-indigo-300">
                    {!showScore ? '—' : c.score !== null ? `+${c.contribution.toFixed(2)}` : '0.00'}
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    {!showScore ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                        Terkunci
                      </span>
                    ) : c.hasData ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" /> Terisi
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                        <Clock className="w-3 h-3" /> Menunggu
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-indigo-50 dark:bg-indigo-500/15 border-t-2 border-indigo-200 dark:border-indigo-500/40 font-black">
            <tr>
              <td className="py-3 px-3 text-indigo-900 dark:text-indigo-200">
                TOTAL AKUMULASI NILAI AKHIR
              </td>
              <td className="py-3 px-3 text-center font-mono text-indigo-900 dark:text-indigo-200">
                100%
              </td>
              <td className="py-3 px-3 text-center font-mono text-slate-500 dark:text-slate-400">—</td>
              <td className="py-3 px-3 text-center font-mono text-[11px] text-indigo-700 dark:text-indigo-300 hidden sm:table-cell">
                Σ Kontribusi
              </td>
              <td className="py-3 px-3 text-center font-mono text-base text-indigo-700 dark:text-indigo-200">
                {hidePersonalScores ? '—' : accumulatedScore.toFixed(1)}
              </td>
              <td className="py-3 px-3 text-center text-[10px] text-indigo-700 dark:text-indigo-300">
                {hidePersonalScores ? '-' : `${summary.predikat.predikat} (${filledWeightPct}%)`}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Highlight Nilai Pertunjukan Kelompok */}
      {(() => {
        const rubricBreakdown = getPerformanceRubricBreakdown(groupPerformance.rubric);
        return (
          <div className="p-4 rounded-2xl bg-gradient-to-r from-fuchsia-50 via-purple-50 to-indigo-50 dark:from-fuchsia-500/10 dark:via-purple-500/10 dark:to-indigo-500/10 border border-fuchsia-200 dark:border-fuchsia-500/30 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-fuchsia-600 dark:text-fuchsia-400 shrink-0" />
                <span className="text-xs font-black text-fuchsia-950 dark:text-fuchsia-200">
                  Nilai Pertunjukan Kelompok (Porsi {groupComp?.weightPct ?? 35}% dari Nilai Akhir)
                </span>
              </div>
              <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-fuchsia-200 dark:border-fuchsia-500/30 font-black text-fuchsia-700 dark:text-fuchsia-300">
                  Skor Kelompok: {groupPerformance.score !== null ? groupPerformance.score.toFixed(1) : 'Belum Dinilai'}
                </span>
                {groupPerformance.score !== null && groupComp && (
                  <span className="px-2.5 py-1 rounded-lg bg-fuchsia-600 text-white font-black">
                    +{groupComp.contribution.toFixed(2)} poin
                  </span>
                )}
              </div>
            </div>

            {rubricBreakdown.hasAnyAspect && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {rubricBreakdown.items.map(it => (
                  <div
                    key={it.key}
                    className="p-2 rounded-xl bg-white/85 dark:bg-slate-900/80 border border-fuchsia-200/80 dark:border-fuchsia-500/25"
                  >
                    <p className="text-[10px] font-bold text-slate-600 dark:text-slate-300 leading-tight">
                      {it.label}
                    </p>
                    <p className="text-xs font-black font-mono tabular-nums text-fuchsia-700 dark:text-fuchsia-300 mt-1">
                      {it.points !== null ? it.points : '-'}
                      <span className="text-[10px] font-semibold text-slate-400"> / {it.maxPoints}</span>
                    </p>
                  </div>
                ))}
                <div className="p-2 rounded-xl bg-fuchsia-600 text-white flex flex-col justify-between">
                  <p className="text-[10px] font-bold text-fuchsia-100 leading-tight">Total Rubrik</p>
                  <p className="text-sm font-black font-mono tabular-nums mt-1">
                    {rubricBreakdown.totalPoints !== null ? rubricBreakdown.totalPoints.toFixed(1) : '-'}
                    <span className="text-[10px] font-semibold text-fuchsia-200"> / 100</span>
                  </p>
                </div>
              </div>
            )}

            {groupPerformance.comment ? (
              <p className="text-[11px] text-fuchsia-900 dark:text-fuchsia-200 flex items-start gap-1.5 italic">
                <MessageSquare className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>Catatan Guru Pertunjukan: &ldquo;{groupPerformance.comment}&rdquo;</span>
              </p>
            ) : (
              <p className="text-[10px] text-fuchsia-800/80 dark:text-fuchsia-300/80">
                Nilai ini diberikan oleh Guru Pengampu untuk seluruh tim produksi &amp; pemeran berdasarkan pementasan kelas.
              </p>
            )}
          </div>
        );
      })()}

      {/* Kontribusi Penilai 360° per Peran */}
      {role360Plan.length > 0 && (
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <p className="text-xs font-extrabold text-slate-800 dark:text-white flex items-center gap-1.5">
              <Users className="w-4 h-4 text-blue-600" />
              Persentase Penilai 360° pada Tiap Tahap untuk Peran {studentRole}
            </p>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              Menentukan nilai individu pada Persiapan, Pelaksanaan, Proses Pertunjukan &amp; Evaluasi
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {role360Plan.map(item => (
              <div key={item.categoryKey} className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 truncate">{item.label}</p>
                <p className="text-base font-black font-mono text-slate-900 dark:text-white mt-0.5">{item.weightPct}%</p>
              </div>
            ))}
          </div>
          {!hidePersonalScores && (
            <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
              <Award className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Nilai tiap tahap individu dihitung rata-rata tertimbang dari penilai di atas, lalu dikalikan bobot tahap masing-masing.</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
