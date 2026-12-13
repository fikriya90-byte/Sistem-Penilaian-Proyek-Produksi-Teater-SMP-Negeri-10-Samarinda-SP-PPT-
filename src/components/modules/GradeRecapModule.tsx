import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  BarChart3, Download, Printer, Search, Filter, Users, Award,
  TrendingUp, AlertTriangle, RefreshCw, CheckCircle, XCircle,
  Clock, Star, ChevronDown, ChevronRight, FileSpreadsheet, Target,
  Layers, Calendar, Info, Sigma, Eye, User as UserIcon, Link2, Upload, CloudDownload, Settings, School, Sparkles,
  Image as ImageIcon, ArrowRight, MessageSquare, Edit3, X,
} from 'lucide-react';
import { doc, onSnapshot, setDoc, collection } from 'firebase/firestore';
import { db, formatFirestoreErrorMessage } from '../../core/firebase';
import { useAuth } from '../../core/authContext';
import {
  subscribeSheetAssessments, mergeAssessments,
  fetchSheetAssessmentsWithDiagnostics, SheetDiagnosticsResult,
  getSheetBackupUrl, saveSheetBackupUrl, syncSheetRowsToFirestore,
  inferAssessorCategory, loadSharedSheetBackupUrl, assessmentLogicalKey, fetchSheetConfig,
  saveAssessmentWithBackup, backupRecordToSheetBestEffort,
} from '../../core/sheetBackup';
import { useToast } from '../common/Toast';
import {
  STAGES, normalizeUserRole, getPredikat, INDICATORS,
} from '../../core/constants';
import {
  AssessmentRecord, UserProfile, AttendanceRecord, AttendanceSession,
  ProductionStage,
} from '../../core/types';
import {
  fetchUsersByClass, subscribeAssessments, subscribeAttendanceSessions,
  subscribeAllAttendanceRecords, subscribeDeadlinesByClass,
  subscribeDeadlineSubmissionsByClass, recordAuditLog,
} from '../../services/firestoreService';
import { exportMultiSheetXLSX } from '../../utils/exportXLSX';
import { exportStudentGradeDetailPNG, exportWhoAssessesWhomPNG } from '../../utils/exportGradeImage';
import {
  computeStudentAccumulation,
  extractGroupPerformanceScore,
  getPerformanceRubricBreakdown,
  isGroupPerformanceAssessment,
  resolveAccumulationWeights,
  StudentAccumulationSummary,
} from '../../core/gradingEngine';
import {
  exportClassRecapSummariesXLSX,
  fetchAllClassRecapSummaries,
} from '../../core/allClassRecap';
import { AccumulationBreakdownCard } from '../common/AccumulationBreakdownCard';

type AssessorCategory = 'GURU' | 'ATASAN' | 'REKAN' | 'BAWAHAN';

const CATEGORY_LABEL: Record<AssessorCategory, string> = {
  GURU: 'Guru Pengampu',
  ATASAN: 'Koordinator',
  REKAN: 'Rekan Kerja',
  BAWAHAN: 'Anggota Tim',
};

const STAGE_LABEL: Record<ProductionStage, string> = {
  PERSIAPAN: 'Persiapan',
  PELAKSANAAN: 'Pelaksanaan',
  PERTUNJUKAN: 'Pertunjukan',
  PASCA: 'Pasca',
};

interface StageDetail {
  stageScore: number | null;
  categoryAvg: Record<AssessorCategory, number | null>;
  assessmentCount: number;
  attendance: {
    totalSessions: number;
    hadir: number;
    izin: number;
    sakit: number;
    alpa: number;
    pct: number;
  };
  task: {
    totalTasks: number;
    tepatWaktu: number;
    terlambat: number;
    belum: number;
    pctOnTime: number;
  };
  contribution: number;
}

interface StudentRecap {
  user: UserProfile;
  perStage: Record<ProductionStage, StageDetail>;
  summary: StudentAccumulationSummary;
  groupPerformanceScore: number | null;
  groupPerformanceContribution: number;
  accumulatedScore: number;
  finalPredikat: { predikat: 'A' | 'B' | 'C' | 'D' | 'E'; label: string; color: string };
  stagesWithData: number;
  componentsWithData: number;
  totalWeightFilled: number;
}

function computeAttendanceForStage(
  studentId: string,
  stage: ProductionStage,
  sessions: AttendanceSession[],
  records: AttendanceRecord[]
) {
  const stageSessions = sessions.filter(s => !(s as any).stageId || (s as any).stageId === stage);
  const sessionIds = new Set(stageSessions.map(s => s.id));
  const myRecs = records.filter(r => r.studentId === studentId && sessionIds.has(r.sessionId));

  let hadir = 0, izin = 0, sakit = 0, alpa = 0;
  myRecs.forEach(r => {
    if (r.status === 'Hadir') hadir++;
    else if (r.status === 'Izin') izin++;
    else if (r.status === 'Sakit') sakit++;
    else if (r.status === 'Alpa') alpa++;
  });
  const total = myRecs.length;
  const pct = total > 0 ? Math.round(((hadir + izin + sakit) / total) * 100) : 100;
  return { totalSessions: total, hadir, izin, sakit, alpa, pct };
}

function computeTaskForStage(
  student: UserProfile,
  stage: ProductionStage,
  deadlines: any[],
  submissions: any[]
) {
  const myDeadlines = deadlines.filter(d => {
    if (d.stage && d.stage !== stage) return false;
    if (d.status === 'CANCELLED') return false;
    const scope = d.targetScope;
    if (scope === 'SEMUA') return true;
    if (scope === 'PERAN') return d.targetRole === student.role;
    if (scope === 'DIVISI') return d.targetDivision === student.divisionName;
    if (scope === 'CUSTOM') {
      const tr: string[] = d.targetRoles || [];
      const td: string[] = d.targetDivisions || [];
      const tu: string[] = d.targetUserIds || [];
      if (tr.length > 0 && tr.includes(student.role)) return true;
      if (td.length > 0 && student.divisionName && td.includes(student.divisionName)) return true;
      if (tu.length === 0) return true;
      return tu.includes(student.uid);
    }
    return false;
  });

  let tepatWaktu = 0, terlambat = 0, belum = 0;
  myDeadlines.forEach(d => {
    const sub = submissions.find((s: any) => s.deadlineId === d.id && s.studentId === student.uid);
    if (!sub || sub.status === 'BELUM') { belum++; return; }
    if (sub.status === 'SELESAI') {
      const dueMs = new Date(d.dueDate).getTime();
      const subMs = sub.submittedAt ? new Date(sub.submittedAt).getTime() : Date.now();
      if (subMs <= dueMs) tepatWaktu++;
      else terlambat++;
    } else if (sub.status === 'TERLAMBAT') { terlambat++; }
    else { belum++; }
  });
  const total = myDeadlines.length;
  const pctOnTime = total > 0 ? Math.round((tepatWaktu / total) * 100) : 100;
  return { totalTasks: total, tepatWaktu, terlambat, belum, pctOnTime };
}

function createEmptyStageDetail(): StageDetail {
  return {
    stageScore: null,
    categoryAvg: { GURU: null, ATASAN: null, REKAN: null, BAWAHAN: null },
    assessmentCount: 0,
    attendance: { totalSessions: 0, hadir: 0, izin: 0, sakit: 0, alpa: 0, pct: 100 },
    task: { totalTasks: 0, tepatWaktu: 0, terlambat: 0, belum: 0, pctOnTime: 100 },
    contribution: 0,
  };
}

export const GradeRecapModule: React.FC = () => {
  const { user, activeClass, classes, setActiveClass, isTeacher, isGuruPengampu, isAdminRole, isPimprod } = useAuth();
  const { showToast } = useToast();

  // ✅ Staff bisa lihat rekap kelas, tetapi rincian relasi penilai hanya untuk Guru/Admin (tidak untuk siswa termasuk Pimprod)
  const isStaff = isTeacher || isGuruPengampu || isAdminRole || isPimprod;
  const canViewAssessmentRelations = isTeacher || isGuruPengampu || isAdminRole;
  const canConfigureSheet = isTeacher || isGuruPengampu || isAdminRole;
  const canReviseGrades = isTeacher || isGuruPengampu || isAdminRole;
  const isStudent = !isStaff;

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [assessmentsFs, setAssessments] = useState<AssessmentRecord[]>([]);
  const [sheetRows, setSheetRows] = useState<AssessmentRecord[]>([]);
  // Rekap memakai data Firestore + data cadangan dari Sheet (digabung per ID, yang terbaru dipakai).
  const assessments = useMemo(() => mergeAssessments(assessmentsFs as any[], sheetRows as any[]) as AssessmentRecord[], [assessmentsFs, sheetRows]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [attRecords, setAttRecords] = useState<AttendanceRecord[]>([]);
  const [deadlines, setDeadlines] = useState<any[]>([]);
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [stageConfig, setStageConfig] = useState<any>(null);
  const [weightsConfig, setWeightsConfig] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterDivisi, setFilterDivisi] = useState<string>('ALL');
  const [filterPredikat, setFilterPredikat] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'name_asc' | 'score_desc'>('name_asc');
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(null);

  // Tab internal khusus Guru/Staff: Rekap Nilai vs Siapa Menilai Siapa (tanpa baca ulang Firestore)
  const [recapTab, setRecapTab] = useState<'rekap' | 'siapa_menilai_siapa'>('rekap');
  const [whoSearch, setWhoSearch] = useState('');
  const [whoStageFilter, setWhoStageFilter] = useState<string>('ALL');
  const [whoCategoryFilter, setWhoCategoryFilter] = useState<string>('ALL');
  const [whoStudentFilter, setWhoStudentFilter] = useState<string>('ALL');

  // ✅ Modal Revisi Nilai langsung oleh Guru dari Rekap Nilai / Siapa Menilai Siapa
  const [editingAssessment, setEditingAssessment] = useState<AssessmentRecord | null>(null);
  const [editScore, setEditScore] = useState('');
  const [editScoresMap, setEditScoresMap] = useState<Record<string, number>>({});
  const [editReason, setEditReason] = useState('');
  const [isSavingRevision, setIsSavingRevision] = useState(false);

  // ✅ Status & konfigurasi Apps Script (Google Sheet)
  const [sheetUrlInput, setSheetUrlInput] = useState<string>(() => getSheetBackupUrl());
  const [showSheetConfig, setShowSheetConfig] = useState(false);
  const [showSheetDiagnostics, setShowSheetDiagnostics] = useState(false);
  const [sheetDiag, setSheetDiag] = useState<SheetDiagnosticsResult | null>(null);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetSyncing, setSheetSyncing] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [lastSheetSync, setLastSheetSync] = useState<string | null>(null);
  const [exportingAllClasses, setExportingAllClasses] = useState(false);

  // ✅ Auto-expand untuk siswa
  useEffect(() => {
    if (isStudent && user) setExpandedStudentId(user.uid);
  }, [isStudent, user]);

  // Muat URL Apps Script bersama meskipun belum masuk kelas
  useEffect(() => {
    loadSharedSheetBackupUrl()
      .then(url => {
        if (url) setSheetUrlInput(url);
      })
      .catch(() => {});
  }, []);

  const handlePullFromSheet = useCallback(async (silent = false) => {
    if (!getSheetBackupUrl()) {
      await loadSharedSheetBackupUrl();
      setSheetUrlInput(getSheetBackupUrl());
    }
    if (!getSheetBackupUrl()) {
      setSheetRows([]);
      setSheetDiag(null);
      setSheetError('URL Apps Script belum diatur.');
      if (!silent) showToast('Masukkan URL Web App Apps Script terlebih dahulu.', 'warning');
      return;
    }
    setSheetLoading(true);
    setSheetError(null);
    try {
      const diag = await fetchSheetAssessmentsWithDiagnostics(activeClass?.id || '');
      setSheetDiag(diag);
      if (diag.error) {
        setSheetError(diag.error);
        if (!silent) showToast('Gagal menarik data Sheet: ' + diag.error, 'error');
        return;
      }
      setSheetRows(diag.rows as any);
      setLastSheetSync(new Date().toLocaleTimeString('id-ID'));
      if (!silent) {
        if (diag.matchedCount === 0 && diag.unmatchedClassIds.length > 0 && activeClass) {
          showToast(
            `Terhubung ke Sheet, tetapi classId di Sheet (${diag.unmatchedClassIds.join(', ')}) berbeda dengan kelas aktif (${activeClass.id}).`,
            'warning'
          );
          setShowSheetDiagnostics(true);
        } else {
          showToast(`✅ Berhasil memuat ${diag.rows.length} data nilai dari Apps Script (Google Sheet)!`, 'success');
        }
      }
    } catch (err: any) {
      const msg = err?.message || 'Gagal membaca data dari Apps Script';
      setSheetError(msg);
      if (!silent) showToast('Gagal menarik data Sheet: ' + msg, 'error');
    } finally {
      setSheetLoading(false);
    }
  }, [activeClass, showToast]);

  const handleSaveSheetUrl = async () => {
    try {
      const saved = await saveSheetBackupUrl(sheetUrlInput, canConfigureSheet);
      setSheetUrlInput(saved);
      setShowSheetConfig(false);
      if (saved) {
        showToast('URL Apps Script disimpan! Memuat data dari Google Sheet...', 'success');
        await handlePullFromSheet(false);
      } else {
        setSheetRows([]);
        setSheetDiag(null);
        setSheetError('URL Apps Script dihapus.');
        showToast('URL Apps Script dihapus.', 'info');
      }
    } catch (err: any) {
      showToast(err?.message || 'URL tidak valid', 'error');
    }
  };

  const handleSyncSheetToFirestore = async () => {
    if (!activeClass) {
      showToast('Pilih kelas terlebih dahulu sebelum memulihkan data ke Firestore.', 'warning');
      return;
    }
    if (sheetRows.length === 0) {
      showToast('Belum ada data dari Apps Script untuk disinkronkan.', 'warning');
      return;
    }
    setSheetSyncing(true);
    try {
      const res = await syncSheetRowsToFirestore(assessmentsFs as any[], sheetRows as any[]);
      if (res.synced > 0) {
        showToast(`✅ ${res.synced} nilai dari Sheet berhasil dipulihkan ke Firestore! (${res.skipped} sudah sama)`, 'success');
      } else if (res.failed > 0) {
        showToast(`Gagal memulihkan ${res.failed} nilai ke Firestore.`, 'error');
      } else {
        showToast('Semua data Sheet sudah sinkron dengan Firestore.', 'info');
      }
    } catch (err: any) {
      showToast('Gagal sinkron ke Firestore: ' + (err?.message || 'Unknown'), 'error');
    } finally {
      setSheetSyncing(false);
    }
  };

  useEffect(() => {
    if (!activeClass) {
      setLoading(false);
      return;
    }
    setLoading(true);
    loadSharedSheetBackupUrl().then(url => {
      if (url) setSheetUrlInput(url);
    }).catch(() => {});

    fetchUsersByClass(activeClass.id).then(u => {
      setUsers(u.filter(x =>
        x.role !== 'Guru Pengampu' && x.role !== 'Guru Pembina' &&
        x.role !== 'Admin' && x.role !== 'Super Admin'
      ));
    });

    const u1 = subscribeAssessments(activeClass.id, setAssessments);
    const uSheet = subscribeSheetAssessments(
      activeClass.id,
      rows => {
        setSheetRows(rows as any);
        setSheetError(null);
        if (getSheetBackupUrl()) setLastSheetSync(new Date().toLocaleTimeString('id-ID'));
      },
      err => {
        setSheetError(err?.message || 'Gagal membaca data dari Apps Script');
      }
    );
    const u2 = subscribeAttendanceSessions(activeClass.id, setSessions);
    const u3 = subscribeAllAttendanceRecords(activeClass.id, setAttRecords);
    const u4 = subscribeDeadlinesByClass(activeClass.id, setDeadlines);
    const u5 = subscribeDeadlineSubmissionsByClass(activeClass.id, setSubmissions);

    let gotStageCfg = false;
    const cfgFallbackTimer = setTimeout(() => {
      if (gotStageCfg) return;
      fetchSheetConfig(activeClass.id).then(cfg => {
        if (!gotStageCfg && cfg) setStageConfig(cfg);
      }).catch(() => {});
    }, 3500);

    const uStageCfg = onSnapshot(doc(db, 'classes', activeClass.id, 'config', 'stageManager'), snap => {
      gotStageCfg = true;
      setStageConfig(snap.exists() ? snap.data() : null);
    });
    const uWeightCfg = onSnapshot(doc(db, 'classes', activeClass.id, 'config', 'assessorWeights'), snap => {
      setWeightsConfig(snap.exists() ? snap.data() : null);
    });

    const t = setTimeout(() => setLoading(false), 1500);
    return () => {
      u1(); uSheet(); u2(); u3(); u4(); u5();
      uStageCfg(); uWeightCfg();
      clearTimeout(cfgFallbackTimer);
      clearTimeout(t);
    };
  }, [activeClass]);

  const sheetOnlyPendingCount = useMemo(() => {
    const fsKeys = new Set((assessmentsFs as any[]).map(r => assessmentLogicalKey({ ...r, studentId: r.studentId, assessorId: r.assessorId, stage: r.stage })));
    return (sheetRows as any[]).filter(r => !fsKeys.has(assessmentLogicalKey(r))).length;
  }, [assessmentsFs, sheetRows]);

  const userIdsSet = useMemo(() => new Set(users.map(u => u.uid)), [users]);
  const duplicateNamesSet = useMemo(() => {
    const counts = new Map<string, number>();
    users.forEach(u => {
      const n = (u.displayName || '').trim().toLowerCase();
      if (n) counts.set(n, (counts.get(n) || 0) + 1);
    });
    return new Set([...counts.entries()].filter(([, c]) => c > 1).map(([n]) => n));
  }, [users]);

  const accumulationWeights = useMemo(
    () => resolveAccumulationWeights(weightsConfig),
    [weightsConfig]
  );

  const groupPerformanceData = useMemo(
    () => extractGroupPerformanceScore(stageConfig, assessments),
    [stageConfig, assessments]
  );

  // ═══════════════════════════════════════════════════════
  // KOMPUTASI RECAP (5 KOMPONEN = 100%)
  // ═══════════════════════════════════════════════════════
  const recapData: StudentRecap[] = useMemo(() => {
    return users.map(u => {
      const perStage: Record<ProductionStage, StageDetail> = {
        PERSIAPAN: createEmptyStageDetail(),
        PELAKSANAAN: createEmptyStageDetail(),
        PERTUNJUKAN: createEmptyStageDetail(),
        PASCA: createEmptyStageDetail(),
      };

      const summary = computeStudentAccumulation({
        student: u,
        assessments,
        stageConfig,
        weightsConfig,
        userIdsSet,
        duplicateNamesSet,
      });

      STAGES.forEach(s => {
        const comp = summary.perStage[s.id];
        const attendance = computeAttendanceForStage(u.uid, s.id, sessions, attRecords);
        const task = computeTaskForStage(u, s.id, deadlines, submissions);

        perStage[s.id] = {
          stageScore: comp.score,
          categoryAvg: comp.categoryAvg,
          assessmentCount: comp.assessorCount,
          attendance,
          task,
          contribution: comp.contribution,
        };
      });

      const gpComp = summary.components.find(c => c.key === 'NILAI_PERTUNJUKAN');
      const componentsWithData = summary.components.filter(c => c.hasData).length;

      return {
        user: u,
        perStage,
        summary,
        groupPerformanceScore: summary.groupPerformance.score,
        groupPerformanceContribution: gpComp?.contribution ?? 0,
        accumulatedScore: summary.accumulatedScore,
        finalPredikat: summary.predikat,
        stagesWithData: componentsWithData,
        componentsWithData,
        totalWeightFilled: summary.filledWeightPct,
      };
    }).sort((a, b) => {
      if (a.stagesWithData === 0 && b.stagesWithData > 0) return 1;
      if (b.stagesWithData === 0 && a.stagesWithData > 0) return -1;
      return b.accumulatedScore - a.accumulatedScore;
    });
  }, [users, assessments, stageConfig, weightsConfig, sessions, attRecords, deadlines, submissions, userIdsSet, duplicateNamesSet]);

  // Untuk staff: filter lengkap + urut abjad atau nilai
  const filteredRecap = useMemo(() => {
    const list = recapData.filter(r => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = r.user.displayName.toLowerCase().includes(q);
        const matchRole = r.user.role.toLowerCase().includes(q);
        const matchDiv = (r.user.divisionName || '').toLowerCase().includes(q);
        if (!matchName && !matchRole && !matchDiv) return false;
      }
      if (filterDivisi !== 'ALL') {
        if ((r.user.divisionName || 'Pemeran') !== filterDivisi) return false;
      }
      if (filterPredikat !== 'ALL') {
        if (r.stagesWithData === 0) return filterPredikat === 'NONE';
        if (r.finalPredikat.predikat !== filterPredikat) return false;
      }
      return true;
    });
    if (sortBy === 'name_asc') {
      return [...list].sort((a, b) =>
        (a.user.displayName || '').localeCompare(b.user.displayName || '', 'id', { sensitivity: 'base' })
      );
    }
    return list;
  }, [recapData, searchQuery, filterDivisi, filterPredikat, sortBy]);

  // ✅ Untuk siswa: hanya dirinya sendiri
  const visibleRecap = useMemo(() => {
    if (!isStudent) return filteredRecap;
    if (!user) return [];
    const mine = recapData.find(r => r.user.uid === user.uid);
    return mine ? [mine] : [];
  }, [isStudent, user, recapData, filteredRecap]);

  const classStats = useMemo(() => {
    const withScore = recapData.filter(r => r.stagesWithData > 0);
    if (withScore.length === 0) {
      return {
        avg: 0, highest: 0, lowest: 0, totalWithScore: 0,
        distribution: { A: 0, B: 0, C: 0, D: 0, E: 0, NONE: recapData.length },
        avgWeightFilled: 0,
      };
    }
    const avg = Math.round((withScore.reduce((s, r) => s + r.accumulatedScore, 0) / withScore.length) * 10) / 10;
    const highest = Math.max(...withScore.map(r => r.accumulatedScore));
    const lowest = Math.min(...withScore.map(r => r.accumulatedScore));

    const distribution: any = { A: 0, B: 0, C: 0, D: 0, E: 0, NONE: 0 };
    recapData.forEach(r => {
      if (r.stagesWithData === 0) distribution.NONE++;
      else distribution[r.finalPredikat.predikat]++;
    });

    const avgWeightFilled = Math.round(
      withScore.reduce((s, r) => s + r.totalWeightFilled, 0) / withScore.length
    );

    return { avg, highest, lowest, totalWithScore: withScore.length, distribution, avgWeightFilled };
  }, [recapData]);

  const divisiList = useMemo(() => {
    const set = new Set<string>();
    users.forEach(u => set.add(u.divisionName || 'Pemeran'));
    return Array.from(set).sort();
  }, [users]);

  // ═══════════════════════════════════════════════════════
  // EXPORT XLSX — Beda untuk staff vs siswa
  // ═══════════════════════════════════════════════════════
  const handleExportXLSX = () => {
    try {
      const w = accumulationWeights;
      const weightFormulaDesc = `Persiapan ${w.PERSIAPAN}% • Pelaksanaan ${w.PELAKSANAAN}% • Proses Pertunjukan ${w.PERTUNJUKAN}% • Evaluasi ${w.PASCA}% • Nilai Pertunjukan Kelompok ${w.NILAI_PERTUNJUKAN}%`;

      // ══════════════ MODE SISWA: hanya rapor pribadi ══════════════
      if (isStudent) {
        const r = visibleRecap[0];
        if (!r) {
          showToast('Belum ada data nilai untuk diunduh.', 'warning');
          return;
        }

        const sheetRingkasan = {
          name: 'Rapor Saya',
          headers: ['Field', 'Nilai'],
          rows: [
            ['Kelas', activeClass?.name || '-'],
            ['Nama', r.user.displayName],
            ['Peran', r.user.role],
            ['Divisi', r.user.divisionName || 'Pemeran'],
            ['', ''],
            ['Nilai Pertunjukan (Kelompok)', r.groupPerformanceScore ?? '-'],
            ['NILAI AKHIR', r.accumulatedScore],
            ['Predikat', r.stagesWithData > 0 ? r.finalPredikat.predikat : '-'],
            ['Keterangan', r.stagesWithData > 0 ? r.finalPredikat.label : 'Belum dinilai'],
            ['Bobot Terisi', `${r.totalWeightFilled}%`],
            ['Komponen Selesai', `${r.componentsWithData}/5`],
            ['', ''],
            ['Rumus Nilai Akhir', 'Σ (Nilai Komponen × Bobot%)'],
            ['Bobot Komponen', weightFormulaDesc],
            ['', ''],
            ['Tanggal Unduh', new Date().toLocaleString('id-ID')],
          ],
        };

        const sheetPerTahap = {
          name: 'Rincian Komponen',
          headers: [
            'Komponen', 'Bobot', 'Nilai', 'Kontribusi',
            'Guru', 'Koordinator', 'Rekan Kerja', 'Anggota Tim', 'Jml Penilaian',
            'Hadir', 'Izin', 'Sakit', 'Alpa', '% Kehadiran',
            'Tepat Waktu', 'Terlambat', 'Belum', '% Tepat Waktu',
          ],
          rows: [
            ...STAGES.map(s => {
              const d = r.perStage[s.id];
              const pct = w[s.id];
              return [
                STAGE_LABEL[s.id],
                `${pct}%`,
                d.stageScore ?? '-',
                d.stageScore !== null ? d.contribution : '-',
                d.categoryAvg.GURU ?? '-',
                d.categoryAvg.ATASAN ?? '-',
                d.categoryAvg.REKAN ?? '-',
                d.categoryAvg.BAWAHAN ?? '-',
                d.assessmentCount,
                d.attendance.hadir,
                d.attendance.izin,
                d.attendance.sakit,
                d.attendance.alpa,
                `${d.attendance.pct}%`,
                d.task.tepatWaktu,
                d.task.terlambat,
                d.task.belum,
                `${d.task.pctOnTime}%`,
              ];
            }),
            [
              'Nilai Pertunjukan (Kelompok)',
              `${w.NILAI_PERTUNJUKAN}%`,
              r.groupPerformanceScore ?? '-',
              r.groupPerformanceScore !== null ? r.groupPerformanceContribution : '-',
              r.groupPerformanceScore ?? '-',
              '-', '-', '-', r.groupPerformanceScore !== null ? 1 : 0,
              '-', '-', '-', '-', '-', '-', '-', '-', '-',
            ],
          ],
        };

        const myComments = assessments
          .filter(a => !isGroupPerformanceAssessment(a) && a.studentId === r.user.uid && a.comment && a.comment.trim())
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

        const sheetKomentar = {
          name: 'Komentar Penilai',
          headers: ['Tanggal', 'Tahap', 'Kategori', 'Nilai', 'Komentar'],
          rows: [
            ...(r.summary.groupPerformance.score !== null && r.summary.groupPerformance.comment
              ? [[
                  r.summary.groupPerformance.updatedAt
                    ? new Date(r.summary.groupPerformance.updatedAt).toLocaleString('id-ID')
                    : '-',
                  'NILAI PERTUNJUKAN KELOMPOK',
                  'Guru Pengampu',
                  r.summary.groupPerformance.score,
                  r.summary.groupPerformance.comment,
                ]]
              : []),
            ...(myComments.length === 0 && !r.summary.groupPerformance.comment
              ? [['-', '-', '-', '-', 'Belum ada komentar dari penilai']]
              : myComments.map(c => [
                  new Date(c.createdAt || '').toLocaleString('id-ID'),
                  STAGE_LABEL[c.stage as ProductionStage] || c.stage,
                  CATEGORY_LABEL[((c as any).assessorCategory as AssessorCategory) || 'REKAN'],
                  c.totalScore,
                  c.comment || '',
                ])),
          ],
        };

        const safeName = r.user.displayName.replace(/[^a-zA-Z0-9]/g, '_');
        exportMultiSheetXLSX(
          `Rapor_${safeName}_${activeClass?.name || 'Kelas'}_${new Date().toISOString().slice(0, 10)}.xlsx`,
          [sheetRingkasan, sheetPerTahap, sheetKomentar]
        );

        showToast(`✅ Rapor pribadi berhasil diunduh (3 sheet)!`, 'success');
        return;
      }

      // ══════════════ MODE STAFF: 8 sheet lengkap ══════════════
      const gpRubricBreakdown = getPerformanceRubricBreakdown(groupPerformanceData.rubric);
      const sheetRingkasan = {
        name: 'Ringkasan',
        headers: ['Metrik', 'Nilai'],
        rows: [
          ['Kelas', activeClass?.name || '-'],
          ['Tahun Ajaran', activeClass?.academicYear || '2025/2026'],
          ['Mode Perhitungan', 'AKUMULASI 5 KOMPONEN (4 Tahap + Nilai Pertunjukan Kelompok)'],
          ['Nilai Pertunjukan Kelompok', groupPerformanceData.score ?? 'Belum Dinilai'],
          ...(gpRubricBreakdown.hasAnyAspect
            ? gpRubricBreakdown.items.map(it => [`  • ${it.label} (${it.maxPoints})`, it.points ?? '-'])
            : []),
          ['', ''],
          ['Total Siswa', users.length],
          ['Siswa Sudah Dinilai', classStats.totalWithScore],
          ['Siswa Belum Dinilai', classStats.distribution.NONE],
          ['Rata-rata Kelas', classStats.avg],
          ['Nilai Tertinggi', classStats.highest],
          ['Nilai Terendah', classStats.lowest],
          ['Rata-rata Bobot Terisi', `${classStats.avgWeightFilled}%`],
          ['', ''],
          ['Distribusi Predikat', ''],
          ['A (90-100)', classStats.distribution.A],
          ['B (80-89)', classStats.distribution.B],
          ['C (70-79)', classStats.distribution.C],
          ['D (60-69)', classStats.distribution.D],
          ['E (<60)', classStats.distribution.E],
          ['Belum Dinilai', classStats.distribution.NONE],
          ['', ''],
          ['Rumus', 'Nilai Akhir = Σ (Nilai Komponen × Bobot%)'],
          ['Bobot', weightFormulaDesc],
          ['Catatan', 'Nilai Pertunjukan Kelompok diberikan oleh Guru dan otomatis diterapkan ke seluruh siswa kelas'],
          ['', ''],
          ['Tanggal Export', new Date().toLocaleString('id-ID')],
        ],
      };

      const classLabel = activeClass?.name || '-';
      const exportRows = [...filteredRecap].sort((a, b) =>
        (a.user.displayName || '').localeCompare(b.user.displayName || '', 'id', { sensitivity: 'base' })
      );

      const sheetNilaiAkhir = {
        name: 'Nilai Akhir',
        headers: [
          'No', 'Nama', 'Kelas', 'Peran', 'Divisi',
          `Persiapan (${w.PERSIAPAN}%)`,
          `Pelaksanaan (${w.PELAKSANAAN}%)`,
          `Proses Pentas (${w.PERTUNJUKAN}%)`,
          `Evaluasi (${w.PASCA}%)`,
          `Nilai Pertunjukan (${w.NILAI_PERTUNJUKAN}%)`,
          'NILAI AKHIR', 'Predikat', 'Keterangan', 'Bobot Terisi', 'Komponen Terisi',
        ],
        rows: exportRows.map((r, i) => [
          i + 1,
          r.user.displayName,
          classLabel,
          r.user.role,
          r.user.divisionName || '-',
          r.perStage.PERSIAPAN.stageScore ?? '-',
          r.perStage.PELAKSANAAN.stageScore ?? '-',
          r.perStage.PERTUNJUKAN.stageScore ?? '-',
          r.perStage.PASCA.stageScore ?? '-',
          r.groupPerformanceScore ?? '-',
          r.accumulatedScore,
          r.stagesWithData > 0 ? r.finalPredikat.predikat : '-',
          r.stagesWithData > 0 ? r.finalPredikat.label : 'Belum dinilai',
          `${r.totalWeightFilled}%`,
          `${r.componentsWithData}/5`,
        ]),
      };

      const sheetKontribusi = {
        name: 'Kontribusi Per Komponen',
        headers: [
          'Nama', 'Kelas', 'Peran',
          'Persiapan (Nilai)', 'Persiapan (Kontribusi)', 'Persiapan (Bobot)',
          'Pelaksanaan (Nilai)', 'Pelaksanaan (Kontribusi)', 'Pelaksanaan (Bobot)',
          'Proses Pentas (Nilai)', 'Proses Pentas (Kontribusi)', 'Proses Pentas (Bobot)',
          'Evaluasi (Nilai)', 'Evaluasi (Kontribusi)', 'Evaluasi (Bobot)',
          'Nilai Pertunjukan (Nilai)', 'Nilai Pertunjukan (Kontribusi)', 'Nilai Pertunjukan (Bobot)',
          'TOTAL AKUMULASI',
        ],
        rows: exportRows.map(r => {
          const row: (string | number)[] = [r.user.displayName, classLabel, r.user.role];
          STAGES.forEach(s => {
            const d = r.perStage[s.id];
            row.push(
              d.stageScore ?? '-',
              d.stageScore !== null ? d.contribution : '-',
              `${w[s.id]}%`
            );
          });
          row.push(
            r.groupPerformanceScore ?? '-',
            r.groupPerformanceScore !== null ? r.groupPerformanceContribution : '-',
            `${w.NILAI_PERTUNJUKAN}%`,
            r.accumulatedScore
          );
          return row;
        }),
      };

      const sheetKategoriHeaders: string[] = ['Nama', 'Kelas', 'Peran'];
      STAGES.forEach(s => {
        sheetKategoriHeaders.push(
          `${STAGE_LABEL[s.id]} - Guru`,
          `${STAGE_LABEL[s.id]} - Koordinator`,
          `${STAGE_LABEL[s.id]} - Rekan`,
          `${STAGE_LABEL[s.id]} - Anggota`
        );
      });
      const sheetKategori = {
        name: 'Rincian Kategori',
        headers: sheetKategoriHeaders,
        rows: exportRows.map(r => {
          const row: (string | number)[] = [r.user.displayName, classLabel, r.user.role];
          STAGES.forEach(s => {
            const d = r.perStage[s.id];
            row.push(
              d.categoryAvg.GURU ?? '-',
              d.categoryAvg.ATASAN ?? '-',
              d.categoryAvg.REKAN ?? '-',
              d.categoryAvg.BAWAHAN ?? '-'
            );
          });
          return row;
        }),
      };

      const sheetKehadiranHeaders: string[] = ['Nama', 'Kelas', 'Peran'];
      STAGES.forEach(s => {
        sheetKehadiranHeaders.push(
          `${STAGE_LABEL[s.id]} - Hadir`,
          `${STAGE_LABEL[s.id]} - Izin`,
          `${STAGE_LABEL[s.id]} - Sakit`,
          `${STAGE_LABEL[s.id]} - Alpa`,
          `${STAGE_LABEL[s.id]} - %`
        );
      });
      const sheetKehadiran = {
        name: 'Kehadiran',
        headers: sheetKehadiranHeaders,
        rows: exportRows.map(r => {
          const row: (string | number)[] = [r.user.displayName, classLabel, r.user.role];
          STAGES.forEach(s => {
            const a = r.perStage[s.id].attendance;
            row.push(a.hadir, a.izin, a.sakit, a.alpa, `${a.pct}%`);
          });
          return row;
        }),
      };

      const sheetTugasHeaders: string[] = ['Nama', 'Kelas', 'Peran'];
      STAGES.forEach(s => {
        sheetTugasHeaders.push(
          `${STAGE_LABEL[s.id]} - Tepat`,
          `${STAGE_LABEL[s.id]} - Telat`,
          `${STAGE_LABEL[s.id]} - Belum`,
          `${STAGE_LABEL[s.id]} - %`
        );
      });
      const sheetTugas = {
        name: 'Ketepatan Tugas',
        headers: sheetTugasHeaders,
        rows: exportRows.map(r => {
          const row: (string | number)[] = [r.user.displayName, classLabel, r.user.role];
          STAGES.forEach(s => {
            const t = r.perStage[s.id].task;
            row.push(t.tepatWaktu, t.terlambat, t.belum, `${t.pctOnTime}%`);
          });
          return row;
        }),
      };

      const allComments = assessments
        .filter(a => a.comment && a.comment.trim())
        .map(a => {
          const isGroup = isGroupPerformanceAssessment(a);
          const student = isGroup ? null : users.find(u => u.uid === a.studentId);
          return {
            studentName: isGroup ? 'SELURUH KELOMPOK KELAS' : (student?.displayName || a.studentName),
            studentRole: isGroup ? 'Kelompok' : (student?.role || a.studentRole || '-'),
            assessorName: a.assessorName,
            category: CATEGORY_LABEL[((a as any).assessorCategory as AssessorCategory) || 'REKAN'],
            stage: isGroup ? 'Nilai Pertunjukan (Kelompok)' : (STAGE_LABEL[a.stage as ProductionStage] || a.stage),
            score: a.totalScore,
            comment: a.comment || '',
          };
        });

      const sheetKomentar = {
        name: 'Komentar',
        headers: ['Siswa', 'Peran', 'Penilai', 'Kategori', 'Tahap', 'Nilai', 'Komentar'],
        rows: allComments.map(c => [
          c.studentName, c.studentRole, c.assessorName,
          c.category, c.stage, c.score, c.comment,
        ]),
      };

      const divisiStats: Record<string, { total: number; sum: number; count: number }> = {};
      recapData.forEach(r => {
        if (r.stagesWithData === 0) return;
        const div = r.user.divisionName || 'Pemeran';
        if (!divisiStats[div]) divisiStats[div] = { total: 0, sum: 0, count: 0 };
        divisiStats[div].total += 1;
        divisiStats[div].sum += r.accumulatedScore;
        divisiStats[div].count += 1;
      });
      const sheetDivisi = {
        name: 'Per Divisi',
        headers: ['Divisi', 'Jumlah Siswa', 'Rata-rata Nilai', 'Nilai Tertinggi'],
        rows: Object.entries(divisiStats).map(([div, s]) => {
          const divStudents = recapData.filter(r =>
            (r.user.divisionName || 'Pemeran') === div && r.stagesWithData > 0
          );
          const highest = divStudents.length > 0
            ? Math.max(...divStudents.map(r => r.accumulatedScore)) : 0;
          return [div, s.count, Math.round((s.sum / s.count) * 10) / 10, highest];
        }),
      };

      // Sheet 9: Log Relasi Penilai (Audit Relasi, Skor Indikator & Komentar — khusus Guru/Admin)
      const validAssessments = assessments.filter(a => !isGroupPerformanceAssessment(a));
      const sheetLogRelasi = {
        name: 'Log Relasi Penilai',
        headers: [
          'No',
          'Nama Penilai',
          'Peran Penilai',
          'Kategori Hubungan',
          'Siswa Dinilai',
          'Peran Siswa',
          'Divisi Siswa',
          'Tahap',
          'Skor Akhir (0-100)',
          'Predikat',
          'Rincian Skor Indikator',
          'Komentar / Catatan',
          'Status Revisi Guru',
          'Waktu Penilaian',
        ],
        rows: validAssessments.map((a, i) => {
          const student = users.find(u => u.uid === a.studentId);
          const pred = getPredikat(a.totalScore);
          const cat = CATEGORY_LABEL[((a as any).assessorCategory as AssessorCategory) || 'REKAN'];
          const scoresDetail = a.scores
            ? Object.entries(a.scores)
                .map(([k, v]) => `${k}: ${v}`)
                .join(', ')
            : '-';
          const rev = a.teacherRevision;
          const revStatus = rev
            ? `Direvisi oleh ${rev.revisedBy} (${rev.originalScore} ➔ ${rev.newScore}): ${rev.reason}`
            : 'Asli';
          return [
            i + 1,
            a.assessorName || '-',
            a.assessorRole || '-',
            cat,
            student?.displayName || a.studentName || '-',
            student?.role || a.studentRole || '-',
            student?.divisionName || a.studentDivision || '-',
            STAGE_LABEL[a.stage as ProductionStage] || a.stage,
            a.totalScore ?? '-',
            pred.predikat,
            scoresDetail,
            a.comment || '-',
            revStatus,
            a.createdAt ? new Date(a.createdAt).toLocaleString('id-ID') : '-',
          ];
        }),
      };

      const exportSheets = canViewAssessmentRelations
        ? [sheetRingkasan, sheetNilaiAkhir, sheetKontribusi, sheetKategori, sheetKehadiran, sheetTugas, sheetLogRelasi, sheetKomentar, sheetDivisi]
        : [sheetRingkasan, sheetNilaiAkhir, sheetKontribusi, sheetKategori, sheetKehadiran, sheetTugas, sheetKomentar, sheetDivisi];

      exportMultiSheetXLSX(
        `Rekap_Nilai_${activeClass?.name || 'Kelas'}_${new Date().toISOString().slice(0, 10)}.xlsx`,
        exportSheets
      );

      showToast(
        canViewAssessmentRelations
          ? `✅ Rekap lengkap 9 sheet (termasuk log relasi penilai 360°) berhasil di-export!`
          : `✅ Rekap nilai (${exportSheets.length} sheet) berhasil di-export!`,
        'success'
      );
    } catch (err: any) {
      showToast('Gagal export: ' + (err?.message || 'Unknown'), 'error');
      console.error(err);
    }
  };

  const handleExportAllClassesXLSX = async () => {
    if (isStudent || classes.length === 0) return;
    setExportingAllClasses(true);
    try {
      const { summaries } = await fetchAllClassRecapSummaries(classes, { forceRefresh: true });
      if (summaries.length === 0) {
        showToast('Belum ada kelas untuk diekspor.', 'warning');
        return;
      }
      const res = exportClassRecapSummariesXLSX(summaries, 'all');
      showToast(
        `✅ Berhasil export nilai ${res.classCount} kelas (${res.sheetCount} sheet — daftar nama siswa & nilai per sheet per kelas, urut A–Z)!`,
        'success'
      );
    } catch (err: any) {
      showToast('Gagal export semua kelas: ' + (err?.message || 'Unknown'), 'error');
    } finally {
      setExportingAllClasses(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  // ✅ Simpan detail nilai & siapa yang menilai ke gambar PNG (100% lokal di memori, 0 kuota Firestore)
  const handleSaveStudentImage = (r: StudentRecap) => {
    try {
      const individualAssessments = assessments.filter(a => !isGroupPerformanceAssessment(a));
      const file = exportStudentGradeDetailPNG({
        className: activeClass?.name || 'Kelas',
        academicYear: activeClass?.academicYear || '2025/2026',
        student: r.user,
        accumulatedScore: r.accumulatedScore,
        predikat: r.finalPredikat,
        totalWeightFilled: r.totalWeightFilled,
        groupPerformanceScore: r.groupPerformanceScore,
        groupPerformanceContribution: r.groupPerformanceContribution,
        groupPerformanceComment: groupPerformanceData.comment,
        weights: accumulationWeights,
        perStage: r.perStage,
        assessments: individualAssessments,
      });
      showToast(`📸 Gambar bukti rincian nilai ${r.user.displayName} disimpan (${file})!`, 'success');
    } catch (err: any) {
      showToast('Gagal membuat gambar bukti: ' + (err?.message || 'Unknown'), 'error');
    }
  };

  const handleSaveWhoImage = (list: AssessmentRecord[], filterLabel: string) => {
    try {
      const file = exportWhoAssessesWhomPNG({
        className: activeClass?.name || 'Kelas',
        filterLabel,
        assessments: list,
      });
      showToast(`📸 Gambar log relasi penilaian 360° disimpan (${file})!`, 'success');
    } catch (err: any) {
      showToast('Gagal membuat gambar: ' + (err?.message || 'Unknown'), 'error');
    }
  };

  // ✅ Revisi Nilai langsung oleh Guru dari Siapa Menilai Siapa / Rincian Penilai
  const handleOpenRevision = (rec: AssessmentRecord) => {
    if (!canReviseGrades) return;
    setEditingAssessment(rec);
    setEditScore(String(rec.totalScore ?? ''));
    setEditScoresMap({ ...(rec.scores || {}) });
    setEditReason(rec.teacherRevision?.reason || '');
  };

  const handleIndicatorScoreAdjust = (indId: string, val: number) => {
    const next = { ...editScoresMap, [indId]: val };
    setEditScoresMap(next);
    const vals = Object.values(next);
    if (vals.length > 0) {
      const avg = vals.reduce((s, n) => s + n, 0) / vals.length;
      const pct = Math.round(avg * 25 * 10) / 10;
      setEditScore(String(pct));
    }
  };

  const handleSaveRevision = async () => {
    if (!user || !editingAssessment || !activeClass || !canReviseGrades) return;
    const num = Number(editScore.replace(',', '.'));
    if (!Number.isFinite(num) || num < 0 || num > 100) {
      showToast('Nilai harus berupa angka antara 0 dan 100.', 'warning');
      return;
    }
    if (!editReason.trim()) {
      showToast('Harap isi alasan revisi nilai untuk transparansi.', 'warning');
      return;
    }

    setIsSavingRevision(true);
    try {
      const now = new Date().toISOString();
      const roundedScore = Math.round(num * 10) / 10;
      const customId = editingAssessment.id || `${editingAssessment.assessorId}_${editingAssessment.studentId}_${editingAssessment.stage}`;
      const targetRef = doc(db, 'assessments', customId);

      // 1. Catat riwayat versi lama ke assessmentHistory (jika belum tersimpan / sebelum ditimpa)
      try {
        const histRef = doc(collection(db, 'assessmentHistory'));
        await setDoc(histRef, {
          ...editingAssessment,
          id: histRef.id,
          originalId: customId,
          supersededAt: now,
          supersededBy: user.displayName,
          supersededByUid: user.uid,
          revisionReason: editReason.trim(),
        });
      } catch (histErr) {
        console.warn('[GradeRecapModule] non-fatal assessmentHistory write:', histErr);
      }

      const cleanRecord: any = { ...editingAssessment };
      delete cleanRecord._source;

      const updatedRecord: AssessmentRecord = {
        ...cleanRecord,
        id: customId,
        classId: editingAssessment.classId || activeClass.id,
        scores: Object.keys(editScoresMap).length > 0 ? editScoresMap : (editingAssessment.scores || {}),
        totalScore: roundedScore,
        isFinal: true,
        version: (editingAssessment.version || 1) + 1,
        teacherRevision: {
          revisedAt: now,
          revisedBy: user.displayName,
          revisedByUid: user.uid,
          originalScore: editingAssessment.totalScore,
          newScore: roundedScore,
          reason: editReason.trim(),
        },
        updatedAt: now,
      };

      const saveDest = await saveAssessmentWithBackup(updatedRecord, () =>
        setDoc(targetRef, updatedRecord, { merge: true })
      );
      if (saveDest === 'firestore') {
        backupRecordToSheetBestEffort(updatedRecord).catch(() => {});
      }

      // Perbarui state lokal jika bersumber dari Sheet agar UI langsung sinkron
      setSheetRows(prev => {
        const idx = prev.findIndex(r => assessmentLogicalKey(r as any) === assessmentLogicalKey(updatedRecord as any));
        if (idx === -1) return prev;
        const copy = [...prev];
        copy[idx] = updatedRecord;
        return copy;
      });

      await recordAuditLog({
        userId: user.uid,
        userName: user.displayName,
        role: user.role,
        action: 'UPDATE',
        targetType: 'AssessmentRevision',
        targetId: customId,
        details: `Revisi guru (Rekap Nilai): ${editingAssessment.assessorName} ➔ ${editingAssessment.studentName} (${editingAssessment.stage}) dari ${editingAssessment.totalScore} ke ${roundedScore}. Alasan: ${editReason.trim()}`,
      });

      showToast(`✅ Nilai berhasil direvisi menjadi ${roundedScore} & riwayat tersimpan!`, 'success');
      setEditingAssessment(null);
    } catch (err: any) {
      showToast('Gagal menyimpan revisi: ' + formatFirestoreErrorMessage(err), 'error');
    } finally {
      setIsSavingRevision(false);
    }
  };

  const sheetMatchedRosterCount = useMemo(() => {
    if (!activeClass || users.length === 0) return 0;
    return (sheetRows as any[]).filter(r => {
      if (userIdsSet.has(r.studentId)) return true;
      const n = String(r.studentName || '').trim().toLowerCase();
      return Boolean(n) && users.some(u => (u.displayName || '').trim().toLowerCase() === n);
    }).length;
  }, [activeClass, users, sheetRows, userIdsSet]);

  // ═══════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════

  if (!user) {
    return (
      <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
        <AlertTriangle className="w-12 h-12 mx-auto text-amber-500 mb-3" />
        <h3 className="text-sm font-extrabold text-slate-700 dark:text-slate-200">Silakan Login</h3>
      </div>
    );
  }

  const renderAppsScriptPanel = () => {
    if (isStudent) return null;
    const configuredUrl = getSheetBackupUrl();
    const isUrlOpen = showSheetConfig || (!configuredUrl && canConfigureSheet);

    return (
      <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border-2 border-emerald-200 dark:border-emerald-500/30 shadow-sm space-y-3 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 shrink-0">
              <CloudDownload className="w-5 h-5" />
            </div>
            <div className="text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-black text-slate-900 dark:text-white">Integrasi Apps Script (Google Sheet)</span>
                {configuredUrl ? (
                  sheetError ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-300">
                      Gangguan Koneksi
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-300">
                      Terhubung{lastSheetSync ? ` • ${lastSheetSync}` : ''}
                    </span>
                  )
                ) : (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                    URL Apps Script Belum Diatur
                  </span>
                )}
                {sheetDiag && sheetDiag.via !== 'none' && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                    {sheetDiag.via === 'proxy' ? 'Server Proxy' : 'Direct Fetch'}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                {activeClass ? (
                  <>
                    Firestore: <strong>{assessmentsFs.length}</strong> nilai • Google Sheet: <strong>{sheetRows.length}</strong> nilai • Total Gabungan: <strong>{assessments.length}</strong> nilai
                    {sheetOnlyPendingCount > 0 && (
                      <span className="text-amber-700 dark:text-amber-300 font-bold ml-1">
                        ({sheetOnlyPendingCount} nilai dari Sheet belum ada di Firestore)
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    Google Sheet terbaca: <strong>{sheetRows.length}</strong> baris nilai • Pilih kelas di bawah untuk melihat rekap lengkap.
                  </>
                )}
              </p>
              {sheetError && configuredUrl && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 font-semibold">
                  ⚠️ {sheetError}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => handlePullFromSheet(false)}
              disabled={sheetLoading}
              className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sheetLoading ? 'animate-spin' : ''}`} />
              {activeClass ? 'Tarik Ulang' : 'Uji & Tarik Data'}
            </button>
            {sheetRows.length > 0 && activeClass && canConfigureSheet && (
              <button
                type="button"
                onClick={handleSyncSheetToFirestore}
                disabled={sheetSyncing}
                className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 disabled:opacity-50"
              >
                <Upload className={`w-3.5 h-3.5 ${sheetSyncing ? 'animate-pulse' : ''}`} />
                {sheetSyncing ? 'Menyinkronkan...' : 'Pulihkan ke Firestore'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSheetDiagnostics(v => !v)}
              className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 border border-slate-200 dark:border-slate-700"
            >
              <Info className="w-3.5 h-3.5" />
              {showSheetDiagnostics ? 'Tutup Diagnostik' : 'Diagnostik'}
            </button>
            {canConfigureSheet && (
              <button
                type="button"
                onClick={() => { setSheetUrlInput(getSheetBackupUrl()); setShowSheetConfig(v => !v); }}
                className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 border border-slate-200 dark:border-slate-700"
              >
                <Settings className="w-3.5 h-3.5" />
                {showSheetConfig ? 'Tutup Pengaturan' : 'Atur URL Apps Script'}
              </button>
            )}
          </div>
        </div>

        {isUrlOpen && (
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-emerald-600" />
              URL Web App Google Apps Script (`.../exec`)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={sheetUrlInput}
                onChange={e => setSheetUrlInput(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-mono text-slate-800 dark:text-white"
              />
              <button
                type="button"
                onClick={handleSaveSheetUrl}
                disabled={sheetLoading}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shrink-0 disabled:opacity-50"
              >
                {sheetLoading ? 'Menarik...' : 'Simpan & Tarik Data'}
              </button>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              Pastikan Apps Script sudah di-deploy sebagai <strong>Web App</strong> dengan pengaturan <strong>Execute as: Me</strong> dan <strong>Who has access: Anyone</strong>. URL ini otomatis tersimpan ke pengaturan bersama kelas.
            </p>
          </div>
        )}

        {showSheetDiagnostics && (
          <div className="p-3.5 rounded-xl bg-slate-900 text-slate-100 border border-slate-700 space-y-2 text-[11px]">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="font-bold text-emerald-400">Diagnostik & Pratinjau Data Google Sheet</span>
              {sheetDiag?.httpStatus && (
                <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-800 border border-slate-700">
                  HTTP {sheetDiag.httpStatus} • {sheetDiag.via}
                </span>
              )}
            </div>
            {!sheetDiag ? (
              <p className="text-slate-400">
                Klik tombol <strong>Tarik Ulang</strong> atau <strong>Simpan & Tarik Data</strong> untuk memeriksa respons mentah dari Apps Script.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                  <div className="p-2 rounded-lg bg-slate-800 border border-slate-700">
                    <span className="text-slate-400 block">Baris Mentah</span>
                    <span className="font-mono font-bold text-sm">{sheetDiag.rawCount}</span>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-800 border border-slate-700">
                    <span className="text-slate-400 block">Valid Format</span>
                    <span className="font-mono font-bold text-sm">{sheetDiag.normalizedCount}</span>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-800 border border-slate-700">
                    <span className="text-slate-400 block">Cocok ClassId</span>
                    <span className="font-mono font-bold text-sm text-emerald-400">{sheetDiag.matchedCount}</span>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-800 border border-slate-700">
                    <span className="text-slate-400 block">Cocok Daftar Siswa</span>
                    <span className="font-mono font-bold text-sm text-amber-300">
                      {activeClass ? `${sheetMatchedRosterCount}/${sheetRows.length}` : '-'}
                    </span>
                  </div>
                </div>

                {sheetDiag.unmatchedClassIds.length > 0 && activeClass && (
                  <p className="text-amber-300 text-[10px]">
                    ⚠️ Ditemukan data dengan <code>classId</code> lain: {sheetDiag.unmatchedClassIds.join(', ')} (kelas aktif saat ini: <code>{activeClass.id}</code>).
                  </p>
                )}

                {sheetDiag.rawKeys.length > 0 && (
                  <p className="text-[10px] text-slate-300">
                    Kolom terdeteksi: <span className="font-mono text-emerald-300">{sheetDiag.rawKeys.join(', ')}</span>
                  </p>
                )}

                {sheetDiag.sampleNormalized && (
                  <div>
                    <span className="text-[10px] text-slate-400 block mb-1">Contoh 1 data terbaca setelah normalisasi:</span>
                    <pre className="p-2 rounded-lg bg-slate-950 border border-slate-800 overflow-x-auto text-[10px] text-emerald-300 max-h-40">
                      {JSON.stringify({
                        classId: sheetDiag.sampleNormalized.classId,
                        studentId: sheetDiag.sampleNormalized.studentId,
                        studentName: sheetDiag.sampleNormalized.studentName,
                        studentRole: sheetDiag.sampleNormalized.studentRole,
                        assessorId: sheetDiag.sampleNormalized.assessorId,
                        assessorName: sheetDiag.sampleNormalized.assessorName,
                        assessorRole: sheetDiag.sampleNormalized.assessorRole,
                        assessorCategory: sheetDiag.sampleNormalized.assessorCategory,
                        stage: sheetDiag.sampleNormalized.stage,
                        totalScore: sheetDiag.sampleNormalized.totalScore,
                      }, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  if (!activeClass) {
    if (isStudent) {
      return (
        <div className="p-12 text-center bg-amber-50 dark:bg-amber-500/10 border-2 border-amber-300 dark:border-amber-500/40 rounded-3xl max-w-2xl mx-auto my-8">
          <AlertTriangle className="w-16 h-16 mx-auto text-amber-600 mb-4" />
          <h3 className="text-base font-extrabold text-amber-900 dark:text-amber-200">Anda Belum Masuk ke Kelas</h3>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        <div className="p-6 rounded-3xl bg-gradient-to-r from-indigo-900 via-slate-900 to-amber-900 text-white shadow-xl border border-indigo-500/20">
          <div className="flex items-center gap-3">
            <span className="p-3 rounded-2xl bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
              <BarChart3 className="w-7 h-7" />
            </span>
            <div>
              <h2 className="text-xl font-black text-white">Rekap Nilai Akhir & Integrasi Google Sheet</h2>
              <p className="text-xs text-slate-300 mt-0.5">
                Tempelkan URL Web App Apps Script Anda, lalu pilih kelas untuk menampilkan rekap nilai siswa.
              </p>
            </div>
          </div>
        </div>

        {renderAppsScriptPanel()}

        <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <School className="w-5 h-5 text-amber-500" />
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Pilih Kelas untuk Menampilkan Rekap Nilai</h3>
          </div>
          {classes.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Belum ada daftar kelas yang dimuat. Buat atau masuk ke kelas melalui menu Kelas terlebih dahulu.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {classes.map(c => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveClass(c)}
                  className="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-amber-400 hover:bg-amber-50/50 dark:hover:bg-amber-500/10 text-left transition"
                >
                  <p className="text-sm font-extrabold text-slate-900 dark:text-white">{c.name}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono">
                    ID: {c.id}{c.code ? ` • Kode: ${c.code}` : ''}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6" id="rapor-container">
      {/* HEADER */}
      <div className="p-6 rounded-3xl bg-gradient-to-r from-indigo-900 via-slate-900 to-amber-900 text-white shadow-xl border border-indigo-500/20 print:bg-white print:text-black print:shadow-none print:border print:border-slate-300 print:rounded-none print:p-0 print:mb-2">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="p-3 rounded-2xl bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 print:hidden">
              <BarChart3 className="w-7 h-7" />
            </span>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-300 bg-indigo-500/20 px-2.5 py-0.5 rounded-full border border-indigo-500/30 print:hidden flex items-center gap-1">
                <Sigma className="w-3 h-3" /> AKUMULASI
              </span>
              <h2 className="text-xl font-black text-white mt-1 print:text-black print:text-base print:mt-0">
                {isStudent ? 'Rapor Nilai Saya' : 'Rekap Nilai Akhir'} — {activeClass.name}
              </h2>
              <p className="text-xs text-slate-300 mt-0.5 print:text-slate-600 print:text-[10px]">
                {isStudent
                  ? `${user.displayName} • ${user.role}`
                  : `${users.length} siswa • Nilai Akhir = Σ (Nilai Tahap × Bobot)`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap print:hidden">
            {!isStudent && classes.length > 1 && (
              <select
                value={activeClass.id}
                onChange={e => {
                  const found = classes.find(c => c.id === e.target.value);
                  if (found) setActiveClass(found);
                }}
                className="px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs font-bold"
              >
                {classes.map(c => (
                  <option key={c.id} value={c.id} className="text-slate-900">
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <button onClick={handleExportXLSX}
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs flex items-center gap-2 shadow-lg">
              <FileSpreadsheet className="w-4 h-4" />
              {isStudent ? 'Unduh Rapor (Excel)' : 'Export Kelas Ini (A–Z)'}
            </button>
            {!isStudent && classes.length > 1 && (
              <button
                type="button"
                onClick={handleExportAllClassesXLSX}
                disabled={exportingAllClasses}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-lg disabled:opacity-50"
                title="Ekspor seluruh nilai semua kelas; setiap kelas diurutkan berdasarkan abjad nama (A–Z)"
              >
                <FileSpreadsheet className="w-4 h-4" />
                {exportingAllClasses ? 'Menyiapkan...' : `Export Semua Kelas (${classes.length})`}
              </button>
            )}
            <button onClick={handlePrint}
              className="px-4 py-2.5 rounded-xl bg-white text-indigo-900 hover:bg-indigo-50 font-bold text-xs flex items-center gap-2 shadow-lg">
              <Printer className="w-4 h-4" /> Cetak / PDF
            </button>
            <button onClick={() => handlePullFromSheet(false)} disabled={sheetLoading}
              className="px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-xs flex items-center gap-1.5 disabled:opacity-50">
              <RefreshCw className={`w-3.5 h-3.5 ${sheetLoading ? 'animate-spin' : ''}`} />
              {sheetLoading ? 'Menarik...' : 'Tarik Nilai Sheet'}
            </button>
          </div>
        </div>
      </div>

      {/* PANEL SUMBER DATA & APPS SCRIPT (GOOGLE SHEET) — STAFF */}
      {renderAppsScriptPanel()}

      {/* INFO AKUMULASI 5 KOMPONEN */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-indigo-50 via-purple-50 to-fuchsia-50 dark:from-indigo-500/10 dark:via-purple-500/10 dark:to-fuchsia-500/10 border-2 border-indigo-200 dark:border-indigo-500/40 flex flex-col lg:flex-row lg:items-center justify-between gap-3 print:hidden">
        <div className="flex items-start gap-3">
          <Sigma className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
          <div className="text-[11px] text-indigo-900 dark:text-indigo-200 leading-relaxed">
            <p className="font-black text-xs mb-1">📊 Sistem Nilai Akumulasi (100%)</p>
            <p>
              <strong>Nilai Akhir = Σ (Nilai Komponen × Bobot)</strong>: Persiapan {accumulationWeights.PERSIAPAN}% • Pelaksanaan {accumulationWeights.PELAKSANAAN}% • Proses Pertunjukan {accumulationWeights.PERTUNJUKAN}% • Evaluasi {accumulationWeights.PASCA}% • <span className="font-bold text-fuchsia-700 dark:text-fuchsia-300">Nilai Pertunjukan Kelompok {accumulationWeights.NILAI_PERTUNJUKAN}%</span>.
              {isStudent && ' Klik tanda panah (▶) pada baris nama Anda atau lihat rincian di bawah untuk melihat transparansi persentase.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border-2 border-fuchsia-300 dark:border-fuchsia-500/40 flex items-center gap-2 shadow-sm">
            <Sparkles className="w-4 h-4 text-fuchsia-600 dark:text-fuchsia-400 shrink-0" />
            <div>
              <p className="text-[9px] font-bold uppercase text-fuchsia-700 dark:text-fuchsia-300">Nilai Pertunjukan Kelompok</p>
              <p className="text-sm font-black font-mono text-fuchsia-900 dark:text-fuchsia-200">
                {groupPerformanceData.score !== null ? `${groupPerformanceData.score.toFixed(1)} / 100` : 'Belum Dinilai'}
              </p>
            </div>
          </div>
          {canConfigureSheet && (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('spppt-navigate', { detail: { module: 'nilai' } }))}
              className="px-3 py-2 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-700 text-white font-bold text-xs shadow-sm transition shrink-0"
            >
              Input Nilai Pertunjukan
            </button>
          )}
        </div>
      </div>

      {/* SWITCH TAB KHUSUS GURU / ADMIN — REKAP NILAI vs LOG RELASI PENILAI */}
      {canViewAssessmentRelations && (
        <div className="flex items-center justify-between gap-3 flex-wrap print:hidden">
          <div className="inline-flex items-center gap-1.5 p-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xs">
            <button
              type="button"
              onClick={() => setRecapTab('rekap')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 ${
                recapTab === 'rekap'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              Rekap Nilai &amp; Rincian Siswa ({recapData.length})
            </button>
            <button
              type="button"
              onClick={() => setRecapTab('siapa_menilai_siapa')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 ${
                recapTab === 'siapa_menilai_siapa'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Users className="w-4 h-4" />
              Log Relasi Penilai ({assessments.filter(a => !isGroupPerformanceAssessment(a)).length})
            </button>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            💡 Klik baris siswa atau buka tab <strong>Log Relasi Penilai</strong> &amp; unduh bukti <strong>PNG</strong> tanpa tambahan kuota Firebase
          </span>
        </div>
      )}

      {/* STATISTIK KELAS — hanya untuk STAFF & tab rekap */}
      {!isStudent && recapTab === 'rekap' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 print:hidden">
            <div className="p-4 rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white shadow-md">
              <TrendingUp className="w-5 h-5 mb-1 opacity-90" />
              <p className="text-[10px] font-bold uppercase opacity-90">Rata-rata Kelas</p>
              <p className="text-3xl font-black mt-1">{classStats.avg}</p>
              <p className="text-[9px] opacity-80 mt-0.5">Mode: Akumulasi</p>
            </div>
            <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 shadow-sm">
              <Award className="w-5 h-5 text-emerald-600 dark:text-emerald-400 mb-1" />
              <p className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">Tertinggi</p>
              <p className="text-2xl font-black text-emerald-800 dark:text-emerald-200">{classStats.highest}</p>
            </div>
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 shadow-sm">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 mb-1" />
              <p className="text-[10px] font-semibold text-rose-700 dark:text-rose-300">Terendah</p>
              <p className="text-2xl font-black text-rose-800 dark:text-rose-200">{classStats.lowest}</p>
            </div>
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 shadow-sm">
              <Sigma className="w-5 h-5 text-amber-600 dark:text-amber-400 mb-1" />
              <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">Bobot Terisi</p>
              <p className="text-2xl font-black text-amber-800 dark:text-amber-200">{classStats.avgWeightFilled}%</p>
              <p className="text-[9px] text-amber-600 dark:text-amber-400">rata-rata per siswa</p>
            </div>
          </div>

          <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm print:hidden">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
              <Target className="w-4 h-4 text-amber-600" /> Distribusi Predikat Kelas
            </h3>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {(['A', 'B', 'C', 'D', 'E', 'NONE'] as const).map(p => {
                const count = p === 'NONE' ? classStats.distribution.NONE : classStats.distribution[p];
                const label = p === 'NONE' ? 'Belum' : p;
                const color =
                  p === 'A' ? 'bg-amber-100 text-amber-800 border-amber-300' :
                  p === 'B' ? 'bg-blue-100 text-blue-800 border-blue-300' :
                  p === 'C' ? 'bg-emerald-100 text-emerald-800 border-emerald-300' :
                  p === 'D' ? 'bg-orange-100 text-orange-800 border-orange-300' :
                  p === 'E' ? 'bg-rose-100 text-rose-800 border-rose-300' :
                  'bg-slate-100 text-slate-600 border-slate-300';
                return (
                  <div key={p} className={`p-3 rounded-2xl border-2 text-center ${color}`}>
                    <p className="text-2xl font-black">{count}</p>
                    <p className="text-[10px] font-bold uppercase mt-0.5">
                      {p === 'NONE' ? 'Belum Dinilai' : `Predikat ${label}`}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* BANNER PRIVASI untuk siswa */}
      {isStudent && (
        <div className="p-4 rounded-2xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 flex items-start gap-3 print:hidden">
          <Eye className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
          <div className="text-[11px] text-blue-900 dark:text-blue-200 leading-relaxed">
            <p className="font-bold">🔒 Mode Siswa — Hanya Nilai Anda</p>
            <p className="mt-0.5">
              Halaman ini menampilkan <strong>hanya nilai Anda sendiri</strong>. Data teman sekelas tidak ditampilkan.
              Untuk melihat seluruh kelas, hubungi Guru Pengampu.
            </p>
          </div>
        </div>
      )}

      {/* FILTER BAR — hanya untuk STAFF & tab rekap */}
      {!isStudent && recapTab === 'rekap' && (
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col md:flex-row gap-3 print:hidden">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
            <input type="text" placeholder="Cari nama, peran, atau divisi..."
              value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white" />
          </div>
          <select value={filterDivisi} onChange={(e) => setFilterDivisi(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white">
            <option value="ALL">Semua Divisi</option>
            {divisiList.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
          <select value={filterPredikat} onChange={(e) => setFilterPredikat(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white">
            <option value="ALL">Semua Predikat</option>
            <option value="A">A (90-100)</option>
            <option value="B">B (80-89)</option>
            <option value="C">C (70-79)</option>
            <option value="D">D (60-69)</option>
            <option value="E">E (&lt;60)</option>
            <option value="NONE">Belum Dinilai</option>
          </select>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as 'name_asc' | 'score_desc')}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white">
            <option value="name_asc">Urut: Abjad Nama (A–Z)</option>
            <option value="score_desc">Urut: Nilai Tertinggi</option>
          </select>
        </div>
      )}

      {!isStudent && recapTab === 'rekap' && (
        <div className="text-xs text-slate-500 dark:text-slate-400 px-1 print:hidden">
          Menampilkan <strong>{filteredRecap.length}</strong> dari {recapData.length} siswa
        </div>
      )}

      {/* TAB LOG RELASI PENILAI (KHUSUS GURU / ADMIN — MENGGUNAKAN DATA MEMORI, 0 KUOTA FIREBASE) */}
      {canViewAssessmentRelations && recapTab === 'siapa_menilai_siapa' && (() => {
        const rawWhoList = assessments.filter(a => !isGroupPerformanceAssessment(a));
        const filteredWho = rawWhoList
          .filter(a => {
            if (whoStageFilter !== 'ALL' && a.stage !== whoStageFilter) return false;
            const cat = ((a as any).assessorCategory || 'REKAN') as string;
            if (whoCategoryFilter !== 'ALL' && cat !== whoCategoryFilter) return false;
            if (whoStudentFilter !== 'ALL' && a.studentId !== whoStudentFilter) return false;
            if (whoSearch.trim()) {
              const q = whoSearch.toLowerCase();
              return (
                (a.assessorName || '').toLowerCase().includes(q) ||
                (a.assessorRole || '').toLowerCase().includes(q) ||
                (a.studentName || '').toLowerCase().includes(q) ||
                (a.studentRole || '').toLowerCase().includes(q) ||
                (a.comment || '').toLowerCase().includes(q)
              );
            }
            return true;
          })
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

        const selectedStudentObj = users.find(u => u.uid === whoStudentFilter);
        const filterSummary = [
          whoStageFilter === 'ALL' ? 'Semua Tahap' : STAGE_LABEL[whoStageFilter as ProductionStage] || whoStageFilter,
          whoCategoryFilter === 'ALL' ? 'Semua Kategori' : CATEGORY_LABEL[whoCategoryFilter as AssessorCategory] || whoCategoryFilter,
          selectedStudentObj ? `Siswa: ${selectedStudentObj.displayName}` : 'Semua Siswa',
        ].join(' • ');

        return (
          <div className="space-y-4 print:hidden">
            {/* Filter & Tombol Simpan Gambar */}
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-indigo-600" />
                    Audit Relasi Penilaian 360° — {activeClass.name}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Menampilkan relasi penilai, skor per indikator, dan catatan langsung dari data rekap aktif (0 bacaan Firestore tambahan).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSaveWhoImage(filteredWho, filterSummary)}
                  disabled={filteredWho.length === 0}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-2 shadow-sm disabled:opacity-50 shrink-0"
                >
                  <ImageIcon className="w-4 h-4" />
                  Simpan Gambar Bukti (PNG)
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Cari nama penilai / siswa / komentar..."
                    value={whoSearch}
                    onChange={e => setWhoSearch(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
                  />
                </div>
                <select
                  value={whoStudentFilter}
                  onChange={e => setWhoStudentFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
                >
                  <option value="ALL">Semua Siswa Dinilai ({users.length})</option>
                  {users.map(u => (
                    <option key={u.uid} value={u.uid}>{u.displayName} ({u.role})</option>
                  ))}
                </select>
                <select
                  value={whoStageFilter}
                  onChange={e => setWhoStageFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
                >
                  <option value="ALL">Semua Tahap</option>
                  {STAGES.map(s => (
                    <option key={s.id} value={s.id}>{STAGE_LABEL[s.id]}</option>
                  ))}
                </select>
                <select
                  value={whoCategoryFilter}
                  onChange={e => setWhoCategoryFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
                >
                  <option value="ALL">Semua Kategori Penilai</option>
                  <option value="GURU">Guru Pengampu</option>
                  <option value="ATASAN">Koordinator</option>
                  <option value="REKAN">Rekan Kerja</option>
                  <option value="BAWAHAN">Anggota Tim</option>
                </select>
              </div>
            </div>

            {filteredWho.length === 0 ? (
              <div className="p-10 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
                <Users className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Tidak ada riwayat penilaian sesuai filter.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredWho.map(a => {
                  const pred = getPredikat(a.totalScore);
                  const cat = ((a as any).assessorCategory || 'REKAN') as AssessorCategory;
                  const student = users.find(u => u.uid === a.studentId);
                  const targetRole = normalizeUserRole(student?.role || a.studentRole);
                  const inds = INDICATORS[a.stage]?.[targetRole] || [];

                  return (
                    <div
                      key={a.id}
                      className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xs space-y-2.5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center flex-wrap gap-1.5 text-xs">
                          <span className="font-black text-slate-900 dark:text-white">{a.assessorName || '-'}</span>
                          <span className="text-[10px] text-slate-500">({a.assessorRole || '-'})</span>
                          <ArrowRight className="w-3.5 h-3.5 text-indigo-600 mx-0.5" />
                          <span className="font-black text-indigo-700 dark:text-indigo-300">
                            {student?.displayName || a.studentName || '-'}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            ({student?.role || a.studentRole || '-'}{(student?.divisionName || a.studentDivision) ? ` • ${student?.divisionName || a.studentDivision}` : ''})
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            {CATEGORY_LABEL[cat] || cat}
                          </span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
                            {STAGE_LABEL[a.stage as ProductionStage] || a.stage}
                          </span>
                          <span className={`text-[10px] font-black px-2 py-0.5 rounded-md border font-mono ${pred.color}`}>
                            {a.totalScore} ({pred.predikat})
                          </span>
                          {canReviseGrades && (
                            <button
                              type="button"
                              onClick={() => handleOpenRevision(a)}
                              className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40 flex items-center gap-1 transition"
                            >
                              <Edit3 className="w-3 h-3" />
                              Revisi Nilai
                            </button>
                          )}
                        </div>
                      </div>

                      {a.scores && Object.keys(a.scores).length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {Object.entries(a.scores).map(([indId, val]) => {
                            const indObj = inds.find(x => x.id === indId);
                            return (
                              <span
                                key={indId}
                                className="text-[10px] px-2 py-0.5 rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                              >
                                {indObj ? indObj.text : indId}: <strong className="text-slate-900 dark:text-white">{val}/4</strong>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {a.teacherRevision && (
                        <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                          <Edit3 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                          <div>
                            <p className="font-bold">
                              Direvisi Guru ({a.teacherRevision.originalScore} ➔ {a.teacherRevision.newScore}) oleh {a.teacherRevision.revisedBy}
                            </p>
                            <p className="text-[10px] opacity-90">Alasan: {a.teacherRevision.reason}</p>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-slate-100 dark:border-slate-800">
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 italic flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          {a.comment && a.comment.trim() ? `"${a.comment}"` : 'Tidak ada komentar tambahan.'}
                        </p>
                        {a.createdAt && (
                          <span className="text-[10px] text-slate-400 font-mono">
                            {new Date(a.createdAt).toLocaleString('id-ID')}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* TABEL UTAMA */}
      {(isStudent || recapTab === 'rekap') && (loading ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
          <RefreshCw className="w-8 h-8 mx-auto mb-2 animate-spin text-slate-300" />
          <p className="text-xs text-slate-400">Memuat data rekap...</p>
        </div>
      ) : visibleRecap.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
          <BarChart3 className="w-12 h-12 mx-auto text-slate-300 dark:text-slate-600 mb-3" />
          <h3 className="text-sm font-extrabold text-slate-700 dark:text-slate-200">
            {isStudent ? 'Belum Ada Nilai untuk Anda' : 'Tidak Ada Data'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {isStudent
              ? 'Nilai akan muncul setelah guru/koordinator mengisi penilaian tahap Anda.'
              : 'Coba ubah filter atau pastikan sudah ada penilaian.'}
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm print:border print:border-slate-300 print:rounded-none">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold print:bg-slate-100">
                <tr>
                  <th className="py-3 px-3 text-center w-12">No</th>
                  <th className="py-3 px-3">Nama</th>
                  <th className="py-3 px-3">Peran</th>
                  <th className="py-3 px-3 text-center">
                    Persiapan
                    <div className="text-[9px] font-normal text-slate-400">({accumulationWeights.PERSIAPAN}%)</div>
                  </th>
                  <th className="py-3 px-3 text-center">
                    Pelaksanaan
                    <div className="text-[9px] font-normal text-slate-400">({accumulationWeights.PELAKSANAAN}%)</div>
                  </th>
                  <th className="py-3 px-3 text-center">
                    Proses Pentas
                    <div className="text-[9px] font-normal text-slate-400">({accumulationWeights.PERTUNJUKAN}%)</div>
                  </th>
                  <th className="py-3 px-3 text-center">
                    Evaluasi
                    <div className="text-[9px] font-normal text-slate-400">({accumulationWeights.PASCA}%)</div>
                  </th>
                  <th className="py-3 px-3 text-center bg-fuchsia-50 dark:bg-fuchsia-500/10 text-fuchsia-800 dark:text-fuchsia-300">
                    Nilai Pertunjukan
                    <div className="text-[9px] font-normal text-fuchsia-600 dark:text-fuchsia-400">Kelompok ({accumulationWeights.NILAI_PERTUNJUKAN}%)</div>
                  </th>
                  <th className="py-3 px-3 text-center bg-indigo-50 dark:bg-indigo-500/10">
                    NILAI AKHIR
                    <div className="text-[9px] font-normal mt-0.5 text-indigo-600 dark:text-indigo-400">(Σ 100%)</div>
                  </th>
                  <th className="py-3 px-3 text-center">Predikat</th>
                  <th className="py-3 px-3 text-center w-24 print:hidden">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {visibleRecap.map((r, i) => {
                  const isExpanded = expandedStudentId === r.user.uid;
                  return (
                    <React.Fragment key={r.user.uid}>
                      <tr className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 ${r.stagesWithData === 0 ? 'opacity-60' : ''}`}>
                        <td className="py-3 px-3 text-center text-slate-500 font-mono">{i + 1}</td>
                        <td className="py-3 px-3">
                          <p className="font-bold text-slate-900 dark:text-white">{r.user.displayName}</p>
                          <p className="text-[10px] text-slate-400">{r.user.divisionName || 'Pemeran'}</p>
                        </td>
                        <td className="py-3 px-3 text-[11px] text-slate-600 dark:text-slate-400">{r.user.role}</td>
                        {STAGES.map(s => {
                          const sc = r.perStage[s.id].stageScore;
                          const pct = accumulationWeights[s.id];
                          return (
                            <td key={s.id} className="py-3 px-3 text-center font-mono font-bold">
                              {sc !== null ? (
                                <div>
                                  <span className={`${
                                    sc >= 90 ? 'text-amber-600' :
                                    sc >= 80 ? 'text-blue-600' :
                                    sc >= 70 ? 'text-emerald-600' :
                                    sc >= 60 ? 'text-orange-600' : 'text-rose-600'
                                  }`}>{sc.toFixed(1)}</span>
                                  <div className="text-[9px] font-normal text-slate-400 print:hidden">
                                    ×{pct}% = {r.perStage[s.id].contribution.toFixed(1)}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-300 dark:text-slate-600">-</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="py-3 px-3 text-center font-mono font-bold bg-fuchsia-50/50 dark:bg-fuchsia-500/5">
                          {r.groupPerformanceScore !== null ? (
                            <div>
                              <span className="text-fuchsia-700 dark:text-fuchsia-300">
                                {r.groupPerformanceScore.toFixed(1)}
                              </span>
                              <div className="text-[9px] font-normal text-fuchsia-600/80 dark:text-fuchsia-400/80 print:hidden">
                                ×{accumulationWeights.NILAI_PERTUNJUKAN}% = {r.groupPerformanceContribution.toFixed(1)}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">-</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center bg-indigo-50/50 dark:bg-indigo-500/5">
                          {r.stagesWithData > 0 ? (
                            <div>
                              <span className="text-base font-black text-indigo-700 dark:text-indigo-300 font-mono">
                                {r.accumulatedScore.toFixed(1)}
                              </span>
                              <div className="text-[9px] text-slate-400 mt-0.5">
                                Bobot: {r.totalWeightFilled}%
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400 italic">-</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center">
                          {r.stagesWithData > 0 ? (
                            <span className={`text-[11px] font-black px-2.5 py-1 rounded-md border ${r.finalPredikat.color}`}>
                              {r.finalPredikat.predikat}
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">Belum</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center print:hidden">
                          <div className="flex items-center justify-center gap-1">
                            {!isStudent && (
                              <button
                                type="button"
                                onClick={() => handleSaveStudentImage(r)}
                                className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 transition"
                                title={`Simpan gambar bukti rincian nilai & penilai untuk ${r.user.displayName} (PNG)`}
                              >
                                <ImageIcon className="w-4 h-4" />
                              </button>
                            )}
                            <button onClick={() => setExpandedStudentId(isExpanded ? null : r.user.uid)}
                              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                              title="Lihat detail nilai & daftar penilai">
                              {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/60 dark:bg-slate-800/40 print:bg-transparent">
                          <td colSpan={11} className="p-4">
                            <div className="space-y-4">
                              {/* BAR AKSI BUKTI GAMBAR & INFO */}
                              <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
                                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                                  <span className="font-extrabold text-slate-900 dark:text-white">
                                    Rincian Transparansi Nilai — {r.user.displayName}
                                  </span>
                                  <span className="block text-[10px] text-slate-400">
                                    Berisi rekap komponen, daftar penilai per tahap, skor indikator, dan komentar (disimpan langsung sebagai gambar tanpa kuota Firestore).
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleSaveStudentImage(r)}
                                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-2 shadow-sm transition shrink-0"
                                >
                                  <ImageIcon className="w-4 h-4" />
                                  Simpan Gambar Bukti (PNG)
                                </button>
                              </div>

                              <AccumulationBreakdownCard
                                summary={r.summary}
                                studentName={r.user.displayName}
                                studentRole={r.user.role}
                                customRoleWeights={weightsConfig?.weights?.[normalizeUserRole(r.user.role)]}
                                compact
                              />

                              {STAGES.map(s => {
                                const d = r.perStage[s.id];
                                const pct = accumulationWeights[s.id];
                                const stageAssessors = assessments
                                  .filter(a => !isGroupPerformanceAssessment(a) && a.studentId === r.user.uid && a.stage === s.id)
                                  .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
                                const targetRole = normalizeUserRole(r.user.role);
                                const stageInds = INDICATORS[s.id]?.[targetRole] || [];

                                return (
                                  <div key={s.id} className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 print:border-slate-300 space-y-3">
                                    <div className="flex items-center justify-between flex-wrap gap-2">
                                      <span className="text-xs font-black text-slate-800 dark:text-white">
                                        📌 {STAGE_LABEL[s.id]}
                                        <span className="text-[10px] font-normal text-slate-400 ml-1">(Bobot {pct}%)</span>
                                      </span>
                                      {d.stageScore !== null && (
                                        <span className="text-xs font-black text-slate-900 dark:text-white font-mono">
                                          Nilai: {d.stageScore.toFixed(1)}
                                          <span className="text-[10px] text-indigo-600 ml-2 font-normal print:hidden">
                                            → kontribusi: {d.contribution.toFixed(1)}
                                          </span>
                                        </span>
                                      )}
                                    </div>

                                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[10px]">
                                      {(['GURU', 'ATASAN', 'REKAN', 'BAWAHAN'] as AssessorCategory[]).map(cat => (
                                        <div key={cat} className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700">
                                          <p className="text-slate-500 dark:text-slate-400 font-bold">{CATEGORY_LABEL[cat]}</p>
                                          <p className="text-xs font-black text-slate-900 dark:text-white mt-0.5">
                                            {d.categoryAvg[cat] !== null ? d.categoryAvg[cat]?.toFixed(1) : '-'}
                                          </p>
                                        </div>
                                      ))}
                                      <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30">
                                        <p className="text-emerald-700 dark:text-emerald-300 font-bold">Kehadiran</p>
                                        <p className="text-xs font-black text-emerald-800 dark:text-emerald-200 mt-0.5">{d.attendance.pct}%</p>
                                        <p className="text-[9px] text-emerald-600 dark:text-emerald-400">
                                          {d.attendance.hadir}H • {d.attendance.izin}I • {d.attendance.sakit}S • {d.attendance.alpa}A
                                        </p>
                                      </div>
                                      <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30">
                                        <p className="text-blue-700 dark:text-blue-300 font-bold">Ketepatan Tugas</p>
                                        <p className="text-xs font-black text-blue-800 dark:text-blue-200 mt-0.5">{d.task.pctOnTime}%</p>
                                        <p className="text-[9px] text-blue-600 dark:text-blue-400">
                                          {d.task.tepatWaktu}T • {d.task.terlambat}L • {d.task.belum}B
                                        </p>
                                      </div>
                                    </div>

                                    {/* RINCIAN DAFTAR PENILAI (KHUSUS GURU / ADMIN) */}
                                    {canViewAssessmentRelations && stageAssessors.length > 0 && (
                                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                                        <p className="text-[11px] font-extrabold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                                          <Users className="w-3.5 h-3.5" />
                                          Daftar Penilai ({stageAssessors.length} penilai):
                                        </p>
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                          {stageAssessors.map(a => {
                                            const pred = getPredikat(a.totalScore);
                                            const cat = ((a as any).assessorCategory || 'REKAN') as AssessorCategory;
                                            return (
                                              <div
                                                key={a.id}
                                                className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-1.5"
                                              >
                                                <div className="flex items-start justify-between gap-2">
                                                  <div className="min-w-0">
                                                    <p className="text-[11px] font-black text-slate-900 dark:text-white truncate">
                                                      {a.assessorName || 'Penilai'}
                                                    </p>
                                                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                                      {a.assessorRole || '-'} • {CATEGORY_LABEL[cat] || cat}
                                                    </p>
                                                  </div>
                                                  <div className="flex items-center gap-1 shrink-0">
                                                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-md border font-mono ${pred.color}`}>
                                                      {a.totalScore} ({pred.predikat})
                                                    </span>
                                                    {canReviseGrades && (
                                                      <button
                                                        type="button"
                                                        onClick={() => handleOpenRevision(a)}
                                                        className="p-1 rounded-md bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40 transition print:hidden"
                                                        title={`Revisi nilai dari ${a.assessorName}`}
                                                      >
                                                        <Edit3 className="w-3 h-3" />
                                                      </button>
                                                    )}
                                                  </div>
                                                </div>

                                                {a.scores && Object.keys(a.scores).length > 0 && (
                                                  <div className="flex flex-wrap gap-1">
                                                    {Object.entries(a.scores).map(([indId, val]) => {
                                                      const indObj = stageInds.find(x => x.id === indId);
                                                      return (
                                                        <span
                                                          key={indId}
                                                          className="text-[9px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                                                          title={indObj?.text || indId}
                                                        >
                                                          {indObj ? indObj.text.slice(0, 26) + (indObj.text.length > 26 ? '…' : '') : indId}: <strong>{val}</strong>
                                                        </span>
                                                      );
                                                    })}
                                                  </div>
                                                )}

                                                {a.teacherRevision && (
                                                  <p className="text-[10px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-2 py-1">
                                                    ✏️ Direvisi Guru: {a.teacherRevision.originalScore} ➔ {a.teacherRevision.newScore} ({a.teacherRevision.reason})
                                                  </p>
                                                )}

                                                {a.comment && a.comment.trim() && (
                                                  <p className="text-[10px] text-slate-600 dark:text-slate-300 italic">
                                                    &ldquo;{a.comment}&rdquo;
                                                  </p>
                                                )}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    )}

                                    {d.assessmentCount === 0 && (
                                      <p className="text-[10px] text-slate-400 italic mt-2">
                                        ⚠️ Belum ada penilaian 360° untuk tahap ini
                                      </p>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      {/* MODAL REVISI NILAI GURU */}
      {editingAssessment && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 backdrop-blur-xs print:hidden">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <Edit3 className="w-5 h-5 text-amber-600" />
                  Revisi Nilai Penilaian
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Penilai: <strong>{editingAssessment.assessorName}</strong> ({editingAssessment.assessorRole}) ➔ Siswa: <strong>{editingAssessment.studentName}</strong> ({STAGE_LABEL[editingAssessment.stage as ProductionStage] || editingAssessment.stage})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingAssessment(null)}
                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-300 font-semibold">Nilai Sebelum Revisi</span>
              <span className="text-base font-black font-mono text-slate-900 dark:text-white">
                {editingAssessment.totalScore} ({getPredikat(editingAssessment.totalScore).predikat})
              </span>
            </div>

            {Object.keys(editScoresMap).length > 0 && (() => {
              const targetRole = normalizeUserRole(editingAssessment.studentRole);
              const inds = INDICATORS[editingAssessment.stage]?.[targetRole] || [];
              return (
                <div className="space-y-2">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                    Sesuaikan Skor Indikator (Opsional — Otomatis Hitung Total)
                  </label>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {Object.entries(editScoresMap).map(([indId, val]) => {
                      const indObj = inds.find(x => x.id === indId);
                      return (
                        <div key={indId} className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                          <span className="text-[11px] text-slate-700 dark:text-slate-200 font-medium leading-tight">
                            {indObj ? indObj.text : indId}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {[1, 2, 3, 4].map(n => (
                              <button
                                key={n}
                                type="button"
                                onClick={() => handleIndicatorScoreAdjust(indId, n)}
                                className={`w-7 h-7 rounded-lg text-xs font-black transition ${
                                  val === n
                                    ? 'bg-indigo-600 text-white shadow-xs'
                                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                                }`}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block mb-1">
                Nilai Akhir Baru (0 – 100) *
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.1"
                value={editScore}
                onChange={e => setEditScore(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-black font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block mb-1">
                Alasan / Catatan Revisi Guru *
              </label>
              <textarea
                rows={3}
                value={editReason}
                onChange={e => setEditReason(e.target.value)}
                placeholder="Contoh: Penyesuaian setelah klarifikasi bukti kerja siswa / koreksi nilai ekstrem."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
              />
              <p className="text-[10px] text-slate-400 mt-1">
                Nilai lama dicatat permanen ke riwayat penilaian agar tetap transparan.
              </p>
            </div>

            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setEditingAssessment(null)}
                disabled={isSavingRevision}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveRevision}
                disabled={isSavingRevision}
                className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs shadow-sm disabled:opacity-60 flex items-center gap-1.5"
              >
                <CheckCircle className="w-4 h-4" />
                {isSavingRevision ? 'Menyimpan...' : 'Simpan Revisi'}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="hidden print:block text-center text-[10px] text-slate-500 pt-4 border-t border-slate-300">
        SP-PPT — SMP Negeri 10 Samarinda • T.A. 2025/2026 •{' '}
        {isStudent
          ? `Rapor: ${user.displayName} (${activeClass.name})`
          : `Rekap Nilai Akhir (Akumulasi) ${activeClass.name}`}
        {' '}• Dicetak: {new Date().toLocaleDateString('id-ID')}
      </div>
    </div>
  );
};
