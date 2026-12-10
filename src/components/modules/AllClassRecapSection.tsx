import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  BarChart3, CloudDownload, RefreshCw, Upload, FileSpreadsheet,
  CheckSquare, Square, Link2, Settings, Award, Users, TrendingUp,
  ChevronRight, Sparkles, CheckCircle2, AlertTriangle,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from '../../core/firebase';
import { useToast } from '../common/Toast';
import { ClassRoom, AssessmentRecord, UserProfile } from '../../core/types';
import { fetchUsersByClass } from '../../services/firestoreService';
import {
  computeStudentAccumulation,
  resolveAccumulationWeights,
  StudentAccumulationSummary,
  AccumulationWeights,
} from '../../core/gradingEngine';
import {
  getSheetBackupUrl,
  loadSharedSheetBackupUrl,
  saveSheetBackupUrl,
  fetchSheetAssessmentsWithDiagnostics,
  mergeAssessments,
  syncSheetRowsToFirestore,
  assessmentLogicalKey,
  SheetDiagnosticsResult,
} from '../../core/sheetBackup';
import { exportMultiSheetXLSX, XLSXSheet } from '../../utils/exportXLSX';
import { CacheKeys, getCached, isBrowserOnline, setCached } from '../../core/offlineCache';

const RECAP_TTL_MS = 5 * 60 * 1000;

interface AllClassRecapSectionProps {
  classes: ClassRoom[];
  canConfigureSheet?: boolean;
  onOpenClassRecap?: (c: ClassRoom) => void;
}

interface ClassStudentRow {
  student: UserProfile;
  summary: StudentAccumulationSummary;
}

interface ClassRecapSummary {
  classRoom: ClassRoom;
  studentsCount: number;
  gradedCount: number;
  groupPerformanceScore: number | null;
  avgAccumulated: number;
  highest: number;
  lowest: number;
  distribution: { A: number; B: number; C: number; D: number; E: number; NONE: number };
  firestoreCount: number;
  sheetCount: number;
  sheetOnlyPendingCount: number;
  weights: AccumulationWeights;
  studentRows: ClassStudentRow[];
  fsAssessments: AssessmentRecord[];
  matchedSheetRows: AssessmentRecord[];
}

const EXCLUDED_ROLES = ['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'];

export const AllClassRecapSection: React.FC<AllClassRecapSectionProps> = ({
  classes,
  canConfigureSheet = true,
  onOpenClassRecap,
}) => {
  const { showToast } = useToast();

  const [loading, setLoading] = useState(false);
  const [summaries, setSummaries] = useState<ClassRecapSummary[]>([]);
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);

  const [sheetUrlInput, setSheetUrlInput] = useState<string>(() => getSheetBackupUrl());
  const [showUrlEditor, setShowUrlEditor] = useState(false);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetSyncing, setSheetSyncing] = useState(false);
  const [sheetDiag, setSheetDiag] = useState<SheetDiagnosticsResult | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [lastSyncText, setLastSyncText] = useState<string | null>(null);

  useEffect(() => {
    const cached = getCached<ClassRecapSummary[]>(CacheKeys.allClassRecap(), RECAP_TTL_MS, true);
    if (cached.data && cached.data.length > 0 && summaries.length === 0) {
      setSummaries(cached.data);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setSelectedClassIds(prev => {
      const validIds = new Set(classes.map(c => c.id));
      const kept = prev.filter(id => validIds.has(id));
      return kept.length > 0 ? kept : classes.map(c => c.id);
    });
  }, [classes]);

  const loadAllClassData = useCallback(async (showFeedback = false) => {
    if (classes.length === 0) {
      setSummaries([]);
      return;
    }

    const cached = getCached<ClassRecapSummary[]>(CacheKeys.allClassRecap(), RECAP_TTL_MS, true);
    if (!showFeedback && cached.data && cached.data.length > 0) {
      setSummaries(cached.data);
      if (!isBrowserOnline() || !cached.isStale) {
        return;
      }
    }

    setLoading(true);
    setSheetLoading(true);
    try {
      if (isBrowserOnline()) {
        await loadSharedSheetBackupUrl().catch(() => '');
      }
      const activeUrl = getSheetBackupUrl();
      setSheetUrlInput(activeUrl);

      let allSheetRows: any[] = [];
      if (activeUrl) {
        const diag = await fetchSheetAssessmentsWithDiagnostics('');
        setSheetDiag(diag);
        if (diag.error) {
          setSheetError(diag.error);
        } else {
          setSheetError(null);
          allSheetRows = diag.rows as any[];
          setLastSyncText(new Date().toLocaleTimeString('id-ID'));
        }
      } else {
        setSheetDiag(null);
        setSheetError(null);
      }

      const perClassResults = await Promise.all(
        classes.map(async (c): Promise<ClassRecapSummary> => {
          const [rawUsers, fsSnap, stageCfgSnap, weightCfgSnap] = await Promise.all([
            fetchUsersByClass(c.id).catch(() => [] as UserProfile[]),
            getDocs(query(collection(db, 'assessments'), where('classId', '==', c.id))).catch(() => null),
            getDoc(doc(db, 'classes', c.id, 'config', 'stageManager')).catch(() => null),
            getDoc(doc(db, 'classes', c.id, 'config', 'assessorWeights')).catch(() => null),
          ]);

          const students = rawUsers.filter(u => !EXCLUDED_ROLES.includes(u.role));
          const fsAssessments: AssessmentRecord[] = fsSnap
            ? fsSnap.docs.map(d => ({ ...(d.data() as any), id: d.id } as AssessmentRecord))
            : [];

          const stageConfig = stageCfgSnap && stageCfgSnap.exists() ? stageCfgSnap.data() : null;
          const weightsConfig = weightCfgSnap && weightCfgSnap.exists() ? weightCfgSnap.data() : null;
          const weights = resolveAccumulationWeights(weightsConfig);

          const cIdLower = c.id.trim().toLowerCase();
          const cNameLower = (c.name || '').trim().toLowerCase();
          const cCodeLower = (c.code || '').trim().toLowerCase();

          const matchedSheetRows = allSheetRows.filter(r => {
            const rc = String(r.classId || '').trim().toLowerCase();
            if (!rc) return false;
            return rc === cIdLower || (cNameLower && rc === cNameLower) || (cCodeLower && rc === cCodeLower);
          }) as AssessmentRecord[];

          const merged = mergeAssessments(fsAssessments as any[], matchedSheetRows as any[]) as AssessmentRecord[];

          const fsKeys = new Set(fsAssessments.map(r => assessmentLogicalKey(r as any)));
          const sheetOnlyPendingCount = matchedSheetRows.filter(
            r => !fsKeys.has(assessmentLogicalKey(r as any))
          ).length;

          const userIdsSet = new Set(students.map(s => s.uid));
          const nameCounts = new Map<string, number>();
          students.forEach(s => {
            const n = (s.displayName || '').trim().toLowerCase();
            if (n) nameCounts.set(n, (nameCounts.get(n) || 0) + 1);
          });
          const duplicateNamesSet = new Set(
            [...nameCounts.entries()].filter(([, cnt]) => cnt > 1).map(([n]) => n)
          );

          const studentRows: ClassStudentRow[] = students.map(student => ({
            student,
            summary: computeStudentAccumulation({
              student,
              assessments: merged,
              stageConfig,
              weightsConfig,
              userIdsSet,
              duplicateNamesSet,
            }),
          })).sort((a, b) => {
            if (!a.summary.hasAnyData && b.summary.hasAnyData) return 1;
            if (a.summary.hasAnyData && !b.summary.hasAnyData) return -1;
            return b.summary.accumulatedScore - a.summary.accumulatedScore;
          });

          const withData = studentRows.filter(r => r.summary.hasAnyData);
          const avgAccumulated = withData.length > 0
            ? Math.round((withData.reduce((s, r) => s + r.summary.accumulatedScore, 0) / withData.length) * 10) / 10
            : 0;
          const highest = withData.length > 0
            ? Math.max(...withData.map(r => r.summary.accumulatedScore))
            : 0;
          const lowest = withData.length > 0
            ? Math.min(...withData.map(r => r.summary.accumulatedScore))
            : 0;

          const distribution = { A: 0, B: 0, C: 0, D: 0, E: 0, NONE: 0 };
          studentRows.forEach(r => {
            if (!r.summary.hasAnyData) distribution.NONE++;
            else distribution[r.summary.predikat.predikat]++;
          });

          const firstSummary = studentRows[0]?.summary;
          const gpScore = firstSummary
            ? firstSummary.groupPerformance.score
            : (stageConfig?.overallPerformanceScore !== undefined && stageConfig?.overallPerformanceScore !== null
                ? Number(stageConfig.overallPerformanceScore)
                : null);

          return {
            classRoom: c,
            studentsCount: students.length,
            gradedCount: withData.length,
            groupPerformanceScore: Number.isFinite(gpScore as any) ? gpScore : null,
            avgAccumulated,
            highest,
            lowest,
            distribution,
            firestoreCount: fsAssessments.length,
            sheetCount: matchedSheetRows.length,
            sheetOnlyPendingCount,
            weights,
            studentRows,
            fsAssessments,
            matchedSheetRows,
          };
        })
      );

      setSummaries(perClassResults);
      setCached(CacheKeys.allClassRecap(), perClassResults);
      if (showFeedback) {
        showToast(`Data rekap ${perClassResults.length} kelas diperbarui.`, 'success');
      }
    } catch (err: any) {
      if (showFeedback) {
        showToast('Gagal memuat rekap lintas kelas: ' + (err?.message || 'Unknown'), 'error');
      }
    } finally {
      setLoading(false);
      setSheetLoading(false);
    }
  }, [classes, showToast]);

  useEffect(() => {
    loadAllClassData(false);
  }, [loadAllClassData]);

  const handleSaveSheetUrl = async () => {
    try {
      const saved = await saveSheetBackupUrl(sheetUrlInput, canConfigureSheet);
      setSheetUrlInput(saved);
      setShowUrlEditor(false);
      showToast(saved ? 'URL Apps Script disimpan! Menyinkronkan seluruh kelas...' : 'URL Apps Script dihapus.', saved ? 'success' : 'info');
      await loadAllClassData(true);
    } catch (err: any) {
      showToast(err?.message || 'URL tidak valid', 'error');
    }
  };

  const handleSyncAllSheetsToFirestore = async () => {
    const withSheet = summaries.filter(s => s.matchedSheetRows.length > 0);
    if (withSheet.length === 0) {
      showToast('Belum ada data Google Sheet yang cocok dengan kelas mana pun.', 'warning');
      return;
    }
    setSheetSyncing(true);
    let totalSynced = 0;
    let totalSkipped = 0;
    let totalFailed = 0;
    try {
      for (const s of withSheet) {
        const normalizedRows = s.matchedSheetRows.map(r => ({
          ...r,
          classId: s.classRoom.id,
        }));
        const res = await syncSheetRowsToFirestore(s.fsAssessments as any[], normalizedRows as any[]);
        totalSynced += res.synced;
        totalSkipped += res.skipped;
        totalFailed += res.failed;
      }
      if (totalSynced > 0) {
        showToast(`✅ ${totalSynced} nilai dari Google Sheet dipulihkan ke Firestore (${totalSkipped} sudah sama).`, 'success');
        await loadAllClassData(false);
      } else if (totalFailed > 0) {
        showToast(`Gagal memulihkan ${totalFailed} data ke Firestore.`, 'error');
      } else {
        showToast('Seluruh data Google Sheet sudah sinkron dengan Firestore.', 'info');
      }
    } catch (err: any) {
      showToast('Gagal sinkron ke Firestore: ' + (err?.message || 'Unknown'), 'error');
    } finally {
      setSheetSyncing(false);
    }
  };

  const toggleSelectClass = (classId: string) => {
    setSelectedClassIds(prev =>
      prev.includes(classId) ? prev.filter(id => id !== classId) : [...prev, classId]
    );
  };

  const handleExportClasses = (mode: 'selected' | 'all') => {
    const targetSummaries = mode === 'all'
      ? summaries
      : summaries.filter(s => selectedClassIds.includes(s.classRoom.id));

    if (targetSummaries.length === 0) {
      showToast('Pilih minimal 1 kelas terlebih dahulu untuk diekspor.', 'warning');
      return;
    }

    const sheetRingkasanKelas: XLSXSheet = {
      name: 'Ringkasan Antar Kelas',
      headers: [
        'Kelas', 'Kode Kelas', 'Jml Siswa', 'Sudah Dinilai',
        'Nilai Pertunjukan Kelompok', 'Rata-rata Akumulasi', 'Tertinggi', 'Terendah',
        'Predikat A', 'Predikat B', 'Predikat C', 'Predikat D', 'Predikat E', 'Belum',
        'Data Firestore', 'Data Sheet',
      ],
      rows: targetSummaries.map(s => [
        s.classRoom.name,
        s.classRoom.code,
        s.studentsCount,
        s.gradedCount,
        s.groupPerformanceScore ?? '-',
        s.avgAccumulated,
        s.highest,
        s.lowest,
        s.distribution.A,
        s.distribution.B,
        s.distribution.C,
        s.distribution.D,
        s.distribution.E,
        s.distribution.NONE,
        s.firestoreCount,
        s.sheetCount,
      ]),
    };

    const sheetGabunganSiswa: XLSXSheet = {
      name: 'Rekap Semua Siswa',
      headers: [
        'Kelas', 'No', 'Nama Siswa', 'Peran', 'Divisi',
        'Persiapan', 'Pelaksanaan', 'Proses Pertunjukan', 'Evaluasi',
        'Nilai Pertunjukan Kelompok', 'NILAI AKHIR', 'Predikat', 'Bobot Terisi',
      ],
      rows: targetSummaries.flatMap(s =>
        s.studentRows.map((row, idx) => [
          s.classRoom.name,
          idx + 1,
          row.student.displayName,
          row.student.role,
          row.student.divisionName || 'Pemeran',
          row.summary.perStage.PERSIAPAN.score ?? '-',
          row.summary.perStage.PELAKSANAAN.score ?? '-',
          row.summary.perStage.PERTUNJUKAN.score ?? '-',
          row.summary.perStage.PASCA.score ?? '-',
          row.summary.groupPerformance.score ?? '-',
          row.summary.accumulatedScore,
          row.summary.hasAnyData ? row.summary.predikat.predikat : '-',
          `${row.summary.filledWeightPct}%`,
        ])
      ),
    };

    const perClassSheets: XLSXSheet[] = targetSummaries.map(s => {
      const w = s.weights;
      return {
        name: `Kelas ${s.classRoom.name}`,
        headers: [
          'No', 'Nama Siswa', 'Peran', 'Divisi',
          `Persiapan (${w.PERSIAPAN}%)`,
          `Pelaksanaan (${w.PELAKSANAAN}%)`,
          `Proses Pentas (${w.PERTUNJUKAN}%)`,
          `Evaluasi (${w.PASCA}%)`,
          `Nilai Pertunjukan (${w.NILAI_PERTUNJUKAN}%)`,
          'NILAI AKHIR', 'Predikat', 'Keterangan', 'Bobot Terisi',
        ],
        rows: s.studentRows.map((row, idx) => [
          idx + 1,
          row.student.displayName,
          row.student.role,
          row.student.divisionName || 'Pemeran',
          row.summary.perStage.PERSIAPAN.score ?? '-',
          row.summary.perStage.PELAKSANAAN.score ?? '-',
          row.summary.perStage.PERTUNJUKAN.score ?? '-',
          row.summary.perStage.PASCA.score ?? '-',
          row.summary.groupPerformance.score ?? '-',
          row.summary.accumulatedScore,
          row.summary.hasAnyData ? row.summary.predikat.predikat : '-',
          row.summary.hasAnyData ? row.summary.predikat.label : 'Belum dinilai',
          `${row.summary.filledWeightPct}%`,
        ]),
      };
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    const label = mode === 'all'
      ? 'Semua_Kelas'
      : targetSummaries.length === 1
        ? targetSummaries[0].classRoom.name.replace(/\s+/g, '_')
        : `${targetSummaries.length}_Kelas_Pilihan`;

    exportMultiSheetXLSX(
      `Rekap_Nilai_${label}_${dateTag}.xlsx`,
      [sheetRingkasanKelas, sheetGabunganSiswa, ...perClassSheets]
    );

    showToast(`✅ Berhasil export Excel untuk ${targetSummaries.length} kelas (${2 + perClassSheets.length} sheet)!`, 'success');
  };

  const globalStats = useMemo(() => {
    const totalStudents = summaries.reduce((s, c) => s + c.studentsCount, 0);
    const totalGraded = summaries.reduce((s, c) => s + c.gradedCount, 0);
    const classesWithAvg = summaries.filter(c => c.gradedCount > 0);
    const overallAvg = classesWithAvg.length > 0
      ? Math.round((classesWithAvg.reduce((s, c) => s + c.avgAccumulated, 0) / classesWithAvg.length) * 10) / 10
      : 0;
    const classesWithGroupScore = summaries.filter(c => c.groupPerformanceScore !== null).length;
    const totalFs = summaries.reduce((s, c) => s + c.firestoreCount, 0);
    const totalSheet = summaries.reduce((s, c) => s + c.sheetCount, 0);
    const totalPendingSync = summaries.reduce((s, c) => s + c.sheetOnlyPendingCount, 0);
    return {
      totalStudents,
      totalGraded,
      overallAvg,
      classesWithGroupScore,
      totalFs,
      totalSheet,
      totalPendingSync,
    };
  }, [summaries]);

  if (classes.length === 0) return null;

  return (
    <div className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-slate-900 border-2 border-indigo-200 dark:border-indigo-500/30 shadow-sm space-y-5">
      {/* Header Section */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-start gap-3">
          <span className="p-3 rounded-2xl bg-gradient-to-br from-indigo-600 to-purple-700 text-white shadow-md shrink-0">
            <BarChart3 className="w-6 h-6" />
          </span>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-black text-slate-900 dark:text-white">
                Rekap Nilai Seluruh Kelas
              </h2>
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
                Akumulasi 4 Tahap (65%) + Nilai Pertunjukan (35%)
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Pantau pencapaian seluruh kelas, sinkronkan dengan Google Apps Script / Sheet, dan ekspor kelas pilihan maupun semua kelas ke Excel.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => loadAllClassData(true)}
            disabled={loading || sheetLoading}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${(loading || sheetLoading) ? 'animate-spin' : ''}`} />
            Tarik Apps Script &amp; Refresh
          </button>
          {globalStats.totalSheet > 0 && canConfigureSheet && (
            <button
              type="button"
              onClick={handleSyncAllSheetsToFirestore}
              disabled={sheetSyncing}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm disabled:opacity-50"
            >
              <Upload className={`w-3.5 h-3.5 ${sheetSyncing ? 'animate-pulse' : ''}`} />
              {sheetSyncing ? 'Menyinkronkan...' : `Pulihkan Sheet → Firestore${globalStats.totalPendingSync > 0 ? ` (${globalStats.totalPendingSync})` : ''}`}
            </button>
          )}
        </div>
      </div>

      {/* Global KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
          <p className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 flex items-center gap-1">
            <Users className="w-3.5 h-3.5 text-amber-500" /> Cakupan Siswa
          </p>
          <p className="text-xl font-black text-slate-900 dark:text-white mt-1 font-mono">
            {globalStats.totalGraded} <span className="text-xs font-semibold text-slate-400">/ {globalStats.totalStudents} dinilai</span>
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{classes.length} kelas aktif</p>
        </div>

        <div className="p-3.5 rounded-2xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30">
          <p className="text-[10px] font-bold uppercase text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5" /> Rata-rata Lintas Kelas
          </p>
          <p className="text-2xl font-black text-indigo-800 dark:text-indigo-200 mt-1 font-mono">
            {globalStats.overallAvg.toFixed(1)}
          </p>
          <p className="text-[10px] text-indigo-600 dark:text-indigo-400">Akumulasi total 100%</p>
        </div>

        <div className="p-3.5 rounded-2xl bg-fuchsia-50 dark:bg-fuchsia-500/10 border border-fuchsia-200 dark:border-fuchsia-500/30">
          <p className="text-[10px] font-bold uppercase text-fuchsia-700 dark:text-fuchsia-300 flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5" /> Nilai Pertunjukan (35%)
          </p>
          <p className="text-xl font-black text-fuchsia-800 dark:text-fuchsia-200 mt-1 font-mono">
            {globalStats.classesWithGroupScore} <span className="text-xs font-semibold opacity-75">/ {classes.length} kelas</span>
          </p>
          <p className="text-[10px] text-fuchsia-700/80 dark:text-fuchsia-300/80">Sudah dinilai oleh guru</p>
        </div>

        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30">
          <p className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
            <CloudDownload className="w-3.5 h-3.5" /> Sinkron Sheet &amp; DB
          </p>
          <p className="text-sm font-black text-emerald-800 dark:text-emerald-200 mt-1 font-mono">
            FS: {globalStats.totalFs} • Sheet: {globalStats.totalSheet}
          </p>
          <p className="text-[10px] text-emerald-700/80 dark:text-emerald-300/80 truncate">
            {getSheetBackupUrl()
              ? (sheetError ? 'Gangguan koneksi Sheet' : `Terhubung${lastSyncText ? ` • ${lastSyncText}` : ''}`)
              : 'URL Apps Script belum diatur'}
          </p>
        </div>
      </div>

      {/* Apps Script Inline Bar */}
      <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <CloudDownload className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-bold text-slate-800 dark:text-white">Google Apps Script Lintas Kelas:</span>
            {getSheetBackupUrl() ? (
              sheetError ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-300">
                  <AlertTriangle className="w-3 h-3" /> {sheetError}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-300">
                  <CheckCircle2 className="w-3 h-3" /> Terhubung ({sheetDiag?.rawCount ?? globalStats.totalSheet} baris terbaca)
                </span>
              )
            ) : (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                Belum Diatur
              </span>
            )}
          </div>

          {canConfigureSheet && (
            <button
              type="button"
              onClick={() => setShowUrlEditor(v => !v)}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 self-start sm:self-center"
            >
              <Settings className="w-3.5 h-3.5" />
              {showUrlEditor ? 'Tutup Pengaturan URL' : 'Atur URL Apps Script'}
            </button>
          )}
        </div>

        {(showUrlEditor || (!getSheetBackupUrl() && canConfigureSheet)) && (
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <div className="relative flex-1">
              <Link2 className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="url"
                value={sheetUrlInput}
                onChange={e => setSheetUrlInput(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-mono text-slate-800 dark:text-white"
              />
            </div>
            <button
              type="button"
              onClick={handleSaveSheetUrl}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shrink-0"
            >
              Simpan &amp; Tarik Semua Kelas
            </button>
          </div>
        )}
      </div>

      {/* Export Controls (Pilihan Kelas atau Semua Kelas) */}
      <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <span className="font-extrabold text-emerald-950 dark:text-emerald-200">
            Pilih Kelas Export ({selectedClassIds.length}/{classes.length}):
          </span>
          <button
            type="button"
            onClick={() => setSelectedClassIds(classes.map(c => c.id))}
            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-500/40 text-[11px] font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100"
          >
            Pilih Semua
          </button>
          <button
            type="button"
            onClick={() => setSelectedClassIds([])}
            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100"
          >
            Kosongkan
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => handleExportClasses('selected')}
            disabled={selectedClassIds.length === 0}
            className="px-4 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-300 border-2 border-emerald-400 dark:border-emerald-500/50 font-bold text-xs flex items-center gap-1.5 disabled:opacity-40"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export Kelas Pilihan ({selectedClassIds.length})
          </button>
          <button
            type="button"
            onClick={() => handleExportClasses('all')}
            disabled={summaries.length === 0}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm disabled:opacity-40"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export Semua Kelas ({classes.length})
          </button>
        </div>
      </div>

      {/* Comparison Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="py-3 px-3 text-center w-10">Pilih</th>
              <th className="py-3 px-3">Kelas</th>
              <th className="py-3 px-3 text-center">Siswa Dinilai</th>
              <th className="py-3 px-3 text-center bg-fuchsia-50 dark:bg-fuchsia-500/10 text-fuchsia-800 dark:text-fuchsia-300">
                Nilai Pertunjukan (35%)
              </th>
              <th className="py-3 px-3 text-center bg-indigo-50 dark:bg-indigo-500/10 text-indigo-800 dark:text-indigo-300">
                Rata-rata Akumulasi
              </th>
              <th className="py-3 px-3 text-center">Min – Maks</th>
              <th className="py-3 px-3 text-center">Predikat (A / B / C / D / E)</th>
              <th className="py-3 px-3 text-center">Sinkron Data</th>
              <th className="py-3 px-3 text-center">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading && summaries.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-slate-400">
                  <RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin" />
                  Memuat rekap seluruh kelas...
                </td>
              </tr>
            ) : (
              summaries.map(s => {
                const isSelected = selectedClassIds.includes(s.classRoom.id);
                return (
                  <tr
                    key={s.classRoom.id}
                    className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${isSelected ? 'bg-emerald-50/30 dark:bg-emerald-500/5' : ''}`}
                  >
                    <td className="py-3 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => toggleSelectClass(s.classRoom.id)}
                        className="p-1 rounded-lg text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-500/20"
                        title={isSelected ? 'Hapus dari pilihan export' : 'Pilih kelas untuk export'}
                      >
                        {isSelected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-slate-400" />}
                      </button>
                    </td>
                    <td className="py-3 px-3">
                      <p className="font-black text-slate-900 dark:text-white">{s.classRoom.name}</p>
                      <p className="text-[10px] font-mono text-slate-400">{s.classRoom.code}</p>
                    </td>
                    <td className="py-3 px-3 text-center font-mono font-bold text-slate-700 dark:text-slate-300">
                      {s.gradedCount}/{s.studentsCount}
                    </td>
                    <td className="py-3 px-3 text-center font-mono font-black bg-fuchsia-50/50 dark:bg-fuchsia-500/5">
                      {s.groupPerformanceScore !== null ? (
                        <span className="text-fuchsia-700 dark:text-fuchsia-300">
                          {s.groupPerformanceScore.toFixed(1)}
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[10px] font-normal">Belum</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center font-mono font-black bg-indigo-50/50 dark:bg-indigo-500/5">
                      {s.gradedCount > 0 ? (
                        <span className="text-base text-indigo-700 dark:text-indigo-300">
                          {s.avgAccumulated.toFixed(1)}
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      {s.gradedCount > 0 ? `${s.lowest.toFixed(1)} – ${s.highest.toFixed(1)}` : '-'}
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-[11px]">
                      <span className="font-bold text-amber-600">{s.distribution.A}</span>/
                      <span className="font-bold text-blue-600">{s.distribution.B}</span>/
                      <span className="font-bold text-emerald-600">{s.distribution.C}</span>/
                      <span className="font-bold text-orange-600">{s.distribution.D}</span>/
                      <span className="font-bold text-rose-600">{s.distribution.E}</span>
                    </td>
                    <td className="py-3 px-3 text-center text-[10px]">
                      <div className="font-mono text-slate-600 dark:text-slate-300">
                        FS: <strong>{s.firestoreCount}</strong> • Sheet: <strong>{s.sheetCount}</strong>
                      </div>
                      {s.sheetOnlyPendingCount > 0 && (
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[9px]">
                          +{s.sheetOnlyPendingCount} dari Sheet
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center">
                      {onOpenClassRecap && (
                        <button
                          type="button"
                          onClick={() => onOpenClassRecap(s.classRoom)}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-[11px] inline-flex items-center gap-1 transition"
                        >
                          Lihat Rekap <ChevronRight className="w-3 h-3" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <Award className="w-4 h-4 text-amber-500 shrink-0" />
        <span>
          Setiap kelas menggunakan gabungan data <strong>Firestore + Google Sheet (Apps Script)</strong> dan menghitung nilai akhir dari 4 tahap 360° (65%) + Nilai Pertunjukan Kelompok (35%).
        </span>
      </div>
    </div>
  );
};
