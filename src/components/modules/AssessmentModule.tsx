import React, { useState, useEffect } from 'react';
import {
  Award, Lock, Unlock, Search, Edit3, RefreshCw, Download, X, AlertCircle, CheckCircle, Crown, Save, Sparkles, Users,
} from 'lucide-react';
import { useAuth } from '../../core/authContext';
import {
  STAGES, getAssessmentMatrix, normalizeUserRole, INDICATORS,
  PERFORMANCE_GROUP_RUBRIC, SCORE_SCALE,
} from '../../core/constants';
import {
  buildGroupPerformanceAssessmentRecord,
  computeRubricScore100,
  extractGroupPerformanceScore,
  PerformanceRubricScores,
  resolveAccumulationWeights,
} from '../../core/gradingEngine';
import { AssessmentRecord, ProductionStage, UserProfile } from '../../core/types';
import { fetchUsersByClass, invalidateUsersCache, recordAuditLog } from '../../services/firestoreService';
import { collection, query, where, doc } from 'firebase/firestore';
import { qOnSnapshot, qSetDoc } from '../../core/firestoreQueue';
import {
  saveAssessmentWithBackup, backupRecordToSheetBestEffort,
  fetchSheetConfig, subscribeSheetAssessments, mergeAssessments, inferAssessorCategory,
} from '../../core/sheetBackup';
import { db } from '../../core/firebase';
import { useToast } from '../common/Toast';
import { exportMultiSheetXLSX } from '../../utils/exportXLSX';

function isAssessmentOpen(sd: any, sid: ProductionStage, activeStage?: string | null) {
  const cfg = sd?.[sid] || {};
  const isActive = !!activeStage && activeStage === sid;
  const raw = cfg.enabled ?? cfg.assessmentEnabled;
  const isEnabled = raw === true || raw === 'true' || isActive;
  if (!isEnabled) return { open: false, reason: 'disabled' as const };
  if (isActive) {
    const endOnly = cfg.endDate ? new Date(cfg.endDate + 'T' + (cfg.endTime || '23:59') + ':00').getTime() : NaN;
    if (!isNaN(endOnly) && Date.now() > endOnly) return { open: false, reason: 'ended' as const, endMs: endOnly };
    return { open: true, reason: 'open' as const };
  }

  let sMs: number | undefined, eMs: number | undefined;
  if (cfg.startDate) { const iso = new Date(`${cfg.startDate}T${cfg.startTime || '00:00'}:00`).toISOString(); sMs = new Date(iso).getTime(); }
  if (cfg.endDate) { const iso = new Date(`${cfg.endDate}T${cfg.endTime || '23:59'}:00`).toISOString(); eMs = new Date(iso).getTime(); }

  const now = Date.now();
  if (sMs && !isNaN(sMs) && now < sMs) return { open: false, reason: 'not-started' as const, startMs: sMs, endMs: eMs };
  if (eMs && !isNaN(eMs) && now > eMs) return { open: false, reason: 'ended' as const, startMs: sMs, endMs: eMs };
  return { open: true, reason: 'open' as const, startMs: sMs, endMs: eMs };
}

function getIndicatorsFor(stage: string, role: string) {
  const normRole = normalizeUserRole(role);
  if (INDICATORS[stage]?.[normRole]) return INDICATORS[stage][normRole];
  if (normRole.startsWith('Anggota ')) return INDICATORS[stage]?.['Anggota Divisi'];
  return [
    { id: 'u1', text: 'Kualitas hasil kerja' },
    { id: 'u2', text: 'Kerja sama tim' },
    { id: 'u3', text: 'Tanggung jawab' }
  ];
}

export const AssessmentModule: React.FC = () => {
  const { user, activeClass, isAdminRole, isGuruPengampu } = useAuth();
  const { showToast } = useToast();

  const [students, setStudents] = useState<UserProfile[]>([]);
  const [assessments, setAssessments] = useState<AssessmentRecord[]>([]);
  const [sheetAssessments, setSheetAssessments] = useState<AssessmentRecord[]>([]);
  const allAssessments = React.useMemo(
    () => mergeAssessments(assessments as any[], sheetAssessments as any[]) as AssessmentRecord[],
    [assessments, sheetAssessments]
  );
  const [selectedStage, setSelectedStage] = useState<ProductionStage>('PELAKSANAAN');
  const [activeTab, setActiveTab] = useState<'INDIVIDU' | 'NILAI_PERTUNJUKAN'>('INDIVIDU');
  const [searchQuery, setSearchQuery] = useState('');
  const [cfgError, setCfgError] = useState<string | null>(null);
  const [stageConfig, setStageConfig] = useState<any>(null);
  const [weightsConfig, setWeightsConfig] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);

  // State Draf Lokal 360 Individu
  const [drafts, setDrafts] = useState<Record<string, Record<string, number>>>({});

  // State Modal 360 Individu
  const [selectedStudent, setSelectedStudent] = useState<UserProfile | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // State Khusus Nilai Pertunjukan Kelompok (Guru)
  const [perfRubric, setPerfRubric] = useState<PerformanceRubricScores>({});
  const [perfScoreInput, setPerfScoreInput] = useState<string>('');
  const [perfComment, setPerfComment] = useState<string>('');
  const [savingPerf, setSavingPerf] = useState(false);

  const canManageAll = isGuruPengampu || isAdminRole;

  const canGradeStudent = (s: UserProfile) => {
    if (!user) return false;
    if (canManageAll) return true;
    if (s.uid === user.uid) return false;

    const targetRole = normalizeUserRole(s.role);
    const matrix = getAssessmentMatrix(targetRole);
    return matrix.some(r => r.roles.includes(normalizeUserRole(user.role)));
  };

  useEffect(() => {
    if (!activeClass) return;
    setIsLoading(true);

    (async () => {
      try {
        const list = await fetchUsersByClass(activeClass.id);
        setStudents(list.filter(s => !['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(s.role)));
      } catch { setStudents([]); }
    })();

    const refConfig = doc(db, 'classes', activeClass.id, 'config', 'stageManager');
    let gotCfg = false;
    setTimeout(() => {
      if (gotCfg) return;
      fetchSheetConfig(activeClass.id).then(cfg => {
        if (gotCfg || !cfg) return;
        setStageConfig(cfg);
        if (cfg.currentStage) setSelectedStage(cfg.currentStage as ProductionStage);
      }).catch(() => {});
    }, 4000);
    const u1 = qOnSnapshot(refConfig, (snap: any) => {
      gotCfg = true;
      setCfgError(null);
      if (snap.exists()) {
        const d = snap.data();
        setStageConfig(d);
        if (d.currentStage) setSelectedStage(d.currentStage);
      } else {
        setStageConfig({});
      }
    }, (err: any) => setCfgError(String(err?.code || err?.message || err)));

    const refWeights = doc(db, 'classes', activeClass.id, 'config', 'assessorWeights');
    const uWeights = qOnSnapshot(refWeights, (snap: any) => {
      setWeightsConfig(snap.exists() ? snap.data() : null);
    }, () => {});

    const qAssess = query(collection(db, 'assessments'), where('classId', '==', activeClass.id));
    const u2 = qOnSnapshot(qAssess, (snap: any) => {
      setAssessments(snap.docs.map((d: any) => ({ ...d.data(), id: d.id } as AssessmentRecord)));
      setIsLoading(false);
    });

    const uSheet = subscribeSheetAssessments(activeClass.id, rows => setSheetAssessments(rows as any), () => {});

    return () => { u1(); uWeights(); u2(); uSheet(); };
  }, [activeClass]);

  const savedGroupPerformance = React.useMemo(
    () => extractGroupPerformanceScore(stageConfig, allAssessments),
    [stageConfig, allAssessments]
  );

  const accumulationWeights = React.useMemo(
    () => resolveAccumulationWeights(weightsConfig),
    [weightsConfig]
  );

  // Sinkronkan form Nilai Pertunjukan dengan nilai tersimpan saat data datang
  useEffect(() => {
    if (savedGroupPerformance.score !== null) {
      setPerfScoreInput(String(savedGroupPerformance.score));
    }
    if (savedGroupPerformance.rubric && Object.keys(savedGroupPerformance.rubric).length > 0) {
      setPerfRubric(savedGroupPerformance.rubric);
    }
    if (savedGroupPerformance.comment) {
      setPerfComment(savedGroupPerformance.comment);
    }
  }, [savedGroupPerformance.score, savedGroupPerformance.comment, savedGroupPerformance.updatedAt]);

  useEffect(() => {
    if (!user || !activeClass) return;
    const key = `spppt-drafts-${user.uid}-${activeClass.id}-${selectedStage}`;
    try {
      const saved = localStorage.getItem(key);
      setDrafts(saved ? JSON.parse(saved) : {});
    } catch { setDrafts({}); }
  }, [user, activeClass, selectedStage]);

  const saveDraftLocally = (studentId: string, indicatorId: string, score: number) => {
    const newDrafts = { ...drafts };
    if (!newDrafts[studentId]) newDrafts[studentId] = {};
    newDrafts[studentId][indicatorId] = score;

    setDrafts(newDrafts);
    if (user && activeClass) {
      localStorage.setItem(`spppt-drafts-${user.uid}-${activeClass.id}-${selectedStage}`, JSON.stringify(newDrafts));
    }
  };

  const openGrading = (s: UserProfile) => {
    const aStatus = isAssessmentOpen(stageConfig?.stageDeadlines, selectedStage, stageConfig?.currentStage);
    if (!canManageAll && !aStatus.open) {
      showToast('Penilaian tahap ini sedang ditutup atau belum dibuka.', 'warning');
      return;
    }
    if (!canGradeStudent(s)) {
      showToast('Anda tidak berwenang menilai siswa ini.', 'warning');
      return;
    }
    setSelectedStudent(s);
    setIsModalOpen(true);
  };

  const handleSubmitFinal = async () => {
    if (!user || !activeClass || !selectedStudent) return;

    const targetRole = normalizeUserRole(selectedStudent.role);
    const indicators = getIndicatorsFor(selectedStage, targetRole);
    const studentDraft = drafts[selectedStudent.uid] || {};

    const isComplete = indicators.every(ind => typeof studentDraft[ind.id] === 'number');
    if (!isComplete) {
      showToast('Harap isi semua indikator sebelum mengirim!', 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      let totalScore14 = 0;
      indicators.forEach(ind => { totalScore14 += studentDraft[ind.id]; });
      const avgScore14 = totalScore14 / indicators.length;
      const totalScore100 = avgScore14 * 25;

      const customId = `${user.uid}_${selectedStudent.uid}_${selectedStage}`;

      const assessmentRecord = {
        id: customId,
        classId: activeClass.id,
        studentId: selectedStudent.uid,
        studentName: selectedStudent.displayName,
        studentRole: selectedStudent.role,
        studentDivision: selectedStudent.divisionName,
        assessorId: user.uid,
        assessorName: user.displayName,
        assessorRole: user.role,
        assessorCategory: inferAssessorCategory(undefined, user.role, selectedStudent.role),
        assessorType: 'REKAN',
        stage: selectedStage,
        scores: studentDraft,
        totalScore: totalScore100,
        isFinal: true,
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString()
      };
      const via = await saveAssessmentWithBackup(assessmentRecord, () =>
        qSetDoc(doc(db, 'assessments', customId), assessmentRecord, { merge: true })
      );
      if (via === 'sheet') {
        showToast('Disimpan ke cadangan Google Sheet, akan disinkron otomatis.', 'warning');
      } else if (via === 'outbox') {
        showToast('Perangkat offline — nilai masuk antrean & akan otomatis dikirim saat online.', 'info');
      }

      const newDrafts = { ...drafts };
      delete newDrafts[selectedStudent.uid];
      setDrafts(newDrafts);
      localStorage.setItem(`spppt-drafts-${user.uid}-${activeClass.id}-${selectedStage}`, JSON.stringify(newDrafts));

      await recordAuditLog({
        userId: user.uid, userName: user.displayName, role: user.role,
        action: 'ASSESS', targetType: 'Assessment', targetId: selectedStudent.uid,
        details: `Nilai ${totalScore100} untuk ${selectedStudent.displayName} (${selectedStage})`,
      });

      showToast(`Nilai untuk ${selectedStudent.displayName} berhasil dikirim!`, 'success');
      setIsModalOpen(false);
    } catch (err: any) {
      showToast('Gagal mengirim: ' + err.message, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSelectPerfRubric = (key: keyof PerformanceRubricScores, val: number) => {
    const updated = { ...perfRubric, [key]: val };
    setPerfRubric(updated);
    const computed = computeRubricScore100(updated);
    if (computed !== null) {
      setPerfScoreInput(String(computed));
    }
  };

  const handleSaveGroupPerformance = async () => {
    if (!user || !activeClass || !canManageAll) return;
    const numeric = perfScoreInput.trim() === '' ? NaN : Number(perfScoreInput.replace(',', '.'));
    if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
      showToast('Nilai Pertunjukan harus berupa angka 0–100.', 'warning');
      return;
    }

    const rounded = Math.round(numeric * 10) / 10;
    const now = new Date().toISOString();
    setSavingPerf(true);
    try {
      await qSetDoc(
        doc(db, 'classes', activeClass.id, 'config', 'stageManager'),
        {
          overallPerformanceScore: rounded,
          performanceRubric: perfRubric,
          performanceComment: perfComment.trim(),
          performanceUpdatedAt: now,
          performanceUpdatedBy: user.displayName,
          updatedAt: now,
        },
        { merge: true }
      );

      const groupRecord = buildGroupPerformanceAssessmentRecord({
        classId: activeClass.id,
        assessorId: user.uid,
        assessorName: user.displayName,
        assessorRole: user.role,
        score: rounded,
        rubric: perfRubric,
        comment: perfComment.trim(),
      });

      const groupVia = await saveAssessmentWithBackup(groupRecord, () =>
        qSetDoc(doc(db, 'assessments', groupRecord.id), groupRecord, { merge: true })
      );
      if (groupVia === 'firestore') {
        await backupRecordToSheetBestEffort(groupRecord);
      }

      await recordAuditLog({
        userId: user.uid,
        userName: user.displayName,
        role: user.role,
        action: 'ASSESS',
        targetType: 'PerformanceGrade',
        targetId: activeClass.id,
        details: `Nilai Pertunjukan Kelompok: ${rounded}/100 (berlaku otomatis untuk ${students.length} siswa)`,
      });

      showToast(
        `✅ Nilai Pertunjukan (${rounded}) disimpan dan otomatis berlaku untuk seluruh siswa kelas ${activeClass.name}!`,
        'success'
      );
    } catch (err: any) {
      showToast('Gagal menyimpan Nilai Pertunjukan: ' + (err?.message || 'Unknown'), 'error');
    } finally {
      setSavingPerf(false);
    }
  };

  const handleRekap = () => {
    const sheet1 = {
      name: 'Rekap Penilaian',
      headers: ['Nama Siswa', 'Peran', 'Total Form', 'Status'],
      rows: students.map(s => {
        const recs = allAssessments.filter(a => a.studentId === s.uid && a.stage === selectedStage);
        return [s.displayName, s.role, recs.length, recs.length > 0 ? 'Sudah Dinilai' : 'Belum'];
      }),
    };
    exportMultiSheetXLSX(`Rekap_${activeClass?.name || 'Kelas'}_${selectedStage}.xlsx`, [sheet1]);
    showToast('Rekap diunduh!', 'success');
  };

  const getStudentStatus = (studentId: string) => {
    const hasSubmitted = allAssessments.some(a => a.studentId === studentId && a.stage === selectedStage && a.assessorId === user?.uid);
    if (hasSubmitted) return { label: 'Sudah Dinilai', color: 'bg-emerald-100 text-emerald-700 border-emerald-300' };

    const hasDraft = drafts[studentId] && Object.keys(drafts[studentId]).length > 0;
    if (hasDraft) return { label: 'Draf Tersimpan', color: 'bg-amber-100 text-amber-700 border-amber-300' };

    return { label: 'Belum Dinilai', color: 'bg-slate-100 text-slate-500 border-slate-300' };
  };

  const filtered = students.filter(s => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (s.displayName || '').toLowerCase().includes(q) || (s.role || '').toLowerCase().includes(q);
  });

  if (!activeClass) return <div className="p-8 text-center text-amber-600 font-bold">Anda Belum Masuk ke Kelas</div>;

  const perfWeight = accumulationWeights.NILAI_PERTUNJUKAN;
  const parsedPerfNumeric = perfScoreInput.trim() === '' ? NaN : Number(perfScoreInput.replace(',', '.'));
  const isPerfValid = Number.isFinite(parsedPerfNumeric) && parsedPerfNumeric >= 0 && parsedPerfNumeric <= 100;
  const perfContributionPreview = isPerfValid ? Math.round((parsedPerfNumeric * (perfWeight / 100)) * 100) / 100 : null;

  return (
    <div className="space-y-6 pb-24">
      {/* HEADER */}
      <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="p-3 rounded-2xl bg-amber-500/10 text-amber-600"><Award className="w-7 h-7" /></span>
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">Penilaian 360 & Nilai Pertunjukan</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Isi form penilaian rekan/tim serta penilaian kelompok pada tempat khusus <strong>Nilai Pertunjukan</strong>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={handleRekap} className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 transition">
              <Download className="w-3.5 h-3.5" /> Rekap Excel
            </button>
            <button
              onClick={async () => {
                if (!activeClass) return;
                invalidateUsersCache(activeClass.id);
                try {
                  const list = await fetchUsersByClass(activeClass.id, true);
                  setStudents(list.filter(s => !['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(s.role)));
                  showToast('Data siswa & penilaian diperbarui.', 'info');
                } catch {
                  showToast('Gagal menyegarkan data (mode offline).', 'warning');
                }
              }}
              className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs transition"
              title="Segarkan Data"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* MODE SWITCHER: PENILAIAN 360 INDIVIDU vs NILAI PERTUNJUKAN KELOMPOK */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('INDIVIDU')}
            className={`p-3.5 rounded-2xl border-2 text-left transition flex items-center justify-between gap-3 ${
              activeTab === 'INDIVIDU'
                ? 'border-amber-500 bg-amber-50 dark:bg-amber-500/10 shadow-sm'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 hover:border-amber-300'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className={`p-2 rounded-xl ${activeTab === 'INDIVIDU' ? 'bg-amber-500 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                <Users className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-black text-slate-900 dark:text-white">Penilaian 360° Individu</p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  Total porsi {100 - perfWeight}% (4 Tahapan Produksi)
                </p>
              </div>
            </div>
            <span className="text-[10px] font-mono font-black px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
              {100 - perfWeight}%
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('NILAI_PERTUNJUKAN')}
            className={`p-3.5 rounded-2xl border-2 text-left transition flex items-center justify-between gap-3 ${
              activeTab === 'NILAI_PERTUNJUKAN'
                ? 'border-purple-600 bg-gradient-to-r from-purple-50 to-amber-50 dark:from-purple-500/15 dark:to-amber-500/10 shadow-sm'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 hover:border-purple-300'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className={`p-2 rounded-xl ${activeTab === 'NILAI_PERTUNJUKAN' ? 'bg-purple-600 text-white' : 'bg-purple-100 dark:bg-purple-500/20 text-purple-600 dark:text-purple-300'}`}>
                <Crown className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-black text-slate-900 dark:text-white">Nilai Pertunjukan (Kelompok)</p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  {savedGroupPerformance.score !== null
                    ? `Nilai tersimpan: ${savedGroupPerformance.score}/100 (Berlaku sekelas)`
                    : 'Khusus Guru • Berlaku otomatis sekelas'}
                </p>
              </div>
            </div>
            <span className="text-[10px] font-mono font-black px-2 py-0.5 rounded-md bg-purple-600 text-white">
              {perfWeight}%
            </span>
          </button>
        </div>

        {cfgError && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
            Jadwal penilaian tidak bisa dibaca dari server ({cfgError}).
          </div>
        )}

        {activeTab === 'INDIVIDU' && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Tahapan:</span>
              {stageConfig?.currentStage && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-300">
                  Aktif: {stageConfig.currentStage}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-none">
              {STAGES.map(s => {
                const isA = selectedStage === s.id;
                const st = isAssessmentOpen(stageConfig?.stageDeadlines, s.id, stageConfig?.currentStage);
                const w = accumulationWeights[s.id];
                return (
                  <button key={s.id} onClick={() => setSelectedStage(s.id)} disabled={!st.open && !canManageAll}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition flex items-center gap-2 ${isA ? (st.open ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-white' : 'bg-rose-500 text-white') : st.open ? 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700' : 'bg-slate-100 dark:bg-slate-800/50 text-slate-400 opacity-60'}`}>
                    {!st.open && <Lock className="w-3 h-3" />}
                    {st.open && <Unlock className="w-3 h-3 opacity-70" />}
                    <span>{s.name} ({w}%)</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* TAB KHUSUS: NILAI PERTUNJUKAN KELOMPOK                  */}
      {/* ═══════════════════════════════════════════════════════ */}
      {activeTab === 'NILAI_PERTUNJUKAN' ? (
        <div className="space-y-5 max-w-4xl">
          <div className="p-6 rounded-3xl bg-gradient-to-r from-purple-900 via-indigo-900 to-amber-900 text-white shadow-xl border border-purple-500/30">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="p-3 rounded-2xl bg-amber-400/20 text-amber-300 border border-amber-400/30">
                  <Crown className="w-7 h-7" />
                </span>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-200 border border-amber-300/30">
                    Nilai Pertunjukan Kelompok • Bobot {perfWeight}%
                  </span>
                  <h3 className="text-xl font-black mt-1">Nilai Pertunjukan — {activeClass.name}</h3>
                  <p className="text-xs text-slate-200 mt-0.5">
                    Satu nilai pertunjukan kelompok dari Guru Pengampu otomatis berlaku untuk seluruh siswa ({students.length} siswa) di kelas ini.
                  </p>
                </div>
              </div>
              {savedGroupPerformance.score !== null && (
                <div className="p-3.5 rounded-2xl bg-white/10 border border-white/20 text-center shrink-0">
                  <p className="text-[10px] uppercase font-bold text-amber-200">Nilai Aktif</p>
                  <p className="text-3xl font-black font-mono text-white">{savedGroupPerformance.score.toFixed(1)}</p>
                  <p className="text-[10px] text-emerald-300 font-bold">
                    +{(savedGroupPerformance.score * (perfWeight / 100)).toFixed(1)} poin
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-purple-50 dark:bg-purple-500/10 border border-purple-200 dark:border-purple-500/30 flex items-start gap-3 text-xs text-purple-900 dark:text-purple-200">
            <Sparkles className="w-5 h-5 text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <p className="font-black">Bagaimana Nilai Pertunjukan Masuk ke Akumulasi (100%)?</p>
              <p className="mt-1">
                Sistem akumulasi akhir terdiri atas <strong>Nilai Pertunjukan Kelompok ({perfWeight}%)</strong> + <strong>Persiapan ({accumulationWeights.PERSIAPAN}%)</strong> + <strong>Pelaksanaan ({accumulationWeights.PELAKSANAAN}%)</strong> + <strong>Proses Pertunjukan ({accumulationWeights.PERTUNJUKAN}%)</strong> + <strong>Evaluasi/Pasca ({accumulationWeights.PASCA}%)</strong> = <strong>100%</strong>.
              </p>
            </div>
          </div>

          {/* RUBRIK PENILAIAN KELOMPOK */}
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm space-y-5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h4 className="text-sm font-black text-slate-900 dark:text-white">Rubrik Pementasan Kelompok (Opsional sebagai Acuan Skor)</h4>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Skala 1–4 otomatis dihitung ke skor 0–100</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {PERFORMANCE_GROUP_RUBRIC.map(item => {
                const currentVal = perfRubric[item.key];
                return (
                  <div key={item.key} className="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-extrabold text-slate-900 dark:text-white">{item.label}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{item.desc}</p>
                      </div>
                      <span className="text-[10px] font-mono font-black px-2 py-0.5 rounded bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300 shrink-0">
                        {item.weight}%
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      {[1, 2, 3, 4].map(val => (
                        <button
                          key={val}
                          type="button"
                          disabled={!canManageAll}
                          onClick={() => handleSelectPerfRubric(item.key, val)}
                          className={`py-2 rounded-xl text-xs font-bold border transition disabled:opacity-60 ${
                            currentVal === val
                              ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-purple-400'
                          }`}
                        >
                          {val} ({SCORE_SCALE[val].score100})
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                  Skor Final Nilai Pertunjukan Kelompok (0–100) {canManageAll && <span className="text-rose-500">*</span>}
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={perfScoreInput}
                  disabled={!canManageAll}
                  onChange={e => setPerfScoreInput(e.target.value)}
                  placeholder="Contoh: 90"
                  className="w-full px-4 py-3 rounded-xl border-2 border-purple-200 dark:border-purple-500/40 bg-white dark:bg-slate-800 text-2xl font-black font-mono text-slate-900 dark:text-white disabled:opacity-60"
                />
                {perfScoreInput.trim() !== '' && !isPerfValid && (
                  <p className="text-[11px] text-rose-600 mt-1">Masukkan angka valid antara 0 dan 100.</p>
                )}
                {isPerfValid && perfContributionPreview !== null && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold mt-1.5">
                    Kontribusi ke Nilai Akhir setiap siswa: <strong>{parsedPerfNumeric} × {perfWeight}% = +{perfContributionPreview.toFixed(2)} poin</strong>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                  Catatan Evaluasi Pertunjukan untuk Kelompok
                </label>
                <textarea
                  rows={4}
                  value={perfComment}
                  disabled={!canManageAll}
                  onChange={e => setPerfComment(e.target.value)}
                  placeholder="Apresiasi kekuatan pementasan, catatan akting/teknis panggung, dan masukan bagi seluruh tim kelas..."
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-white disabled:opacity-60"
                />
              </div>
            </div>

            {savedGroupPerformance.updatedAt && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-500" />
                Terakhir disimpan {new Date(savedGroupPerformance.updatedAt).toLocaleString('id-ID')} oleh <strong>{savedGroupPerformance.updatedBy || 'Guru Pengampu'}</strong>
              </p>
            )}

            {canManageAll ? (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSaveGroupPerformance}
                  disabled={savingPerf || !isPerfValid}
                  className="px-6 py-3 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white font-bold text-sm shadow-lg flex items-center gap-2 disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  {savingPerf ? 'Menyimpan Nilai Pertunjukan...' : 'Simpan Nilai Pertunjukan (Berlaku Sekelas)'}
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 italic text-center">
                Nilai Pertunjukan Kelompok diisi khusus oleh Guru Pengampu / Admin dan otomatis masuk ke nilai akhir Anda.
              </p>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* BANNER JALAN PINTAS KE NILAI PERTUNJUKAN SAAT DI TAHAP PERTUNJUKAN */}
          {selectedStage === 'PERTUNJUKAN' && (
            <div className="p-4 rounded-2xl bg-gradient-to-r from-purple-50 to-amber-50 dark:from-purple-500/10 dark:to-amber-500/10 border-2 border-purple-200 dark:border-purple-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Crown className="w-5 h-5 text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <p className="font-black text-purple-900 dark:text-purple-200">
                    Nilai Pertunjukan Kelompok (Porsi {perfWeight}% Nilai Akhir)
                  </p>
                  <p className="text-[11px] text-purple-800 dark:text-purple-300 mt-0.5">
                    {savedGroupPerformance.score !== null
                      ? <>Skor kelompok kelas saat ini: <strong>{savedGroupPerformance.score.toFixed(1)}/100</strong> (+{(savedGroupPerformance.score * (perfWeight / 100)).toFixed(1)} poin untuk seluruh siswa).</>
                      : 'Guru menilai pementasan satu kelompok kelas di tempat khusus "Nilai Pertunjukan" yang berlaku otomatis ke seluruh siswa.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('NILAI_PERTUNJUKAN')}
                className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs shrink-0 flex items-center gap-1.5"
              >
                <Crown className="w-3.5 h-3.5" />
                {canManageAll ? 'Buka Nilai Pertunjukan' : 'Lihat Nilai Pertunjukan'}
              </button>
            </div>
          )}

          {/* INFO DRAF LOKAL */}
          <div className="p-4 rounded-2xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-blue-900 dark:text-blue-200">Sistem Draf Lokal Aktif</p>
              <p className="text-[11px] text-blue-800 dark:text-blue-300 mt-1">
                Pilihan nilai Anda tersimpan otomatis di perangkat ini. Tekan <strong>Kirim Final</strong> pada modal penilaian untuk mengirimkannya ke server.
              </p>
            </div>
          </div>

          {/* SEARCH */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
              <input type="text" placeholder="Cari nama siswa atau peran..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-white" />
            </div>
          </div>

          {/* LIST SISWA */}
          {isLoading && students.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">Memuat daftar siswa...</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filtered.map(s => {
                const status = getStudentStatus(s.uid);
                const isGradable = canGradeStudent(s);

                return (
                  <div key={s.uid} className={`p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm space-y-3 ${!isGradable ? 'opacity-60' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{s.displayName}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">{s.role} • {s.divisionName || '-'}</p>
                      </div>
                      <span className={`text-[10px] font-bold px-2 py-1 rounded-md border ${status.color}`}>
                        {status.label}
                      </span>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => openGrading(s)}
                        disabled={!isGradable}
                        className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs flex items-center justify-center gap-1 disabled:opacity-50"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> {status.label === 'Sudah Dinilai' ? 'Edit Nilai' : 'Beri Nilai'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* MODAL PENILAIAN */}
      {isModalOpen && selectedStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/70 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-lg bg-slate-50 dark:bg-slate-900 rounded-3xl shadow-2xl my-auto max-h-[90vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-700">
            <div className="p-5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 flex justify-between items-center shrink-0">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Penilaian: {selectedStudent.displayName}</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{selectedStudent.role} • {STAGES.find(x => x.id === selectedStage)?.name}</p>
              </div>
              <button onClick={() => setIsModalOpen(false)} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {getIndicatorsFor(selectedStage, selectedStudent.role).map((ind, idx) => {
                const studentDraft = drafts[selectedStudent.uid] || {};
                return (
                  <div key={ind.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                    <p className="text-sm font-bold text-slate-800 dark:text-white mb-3">{idx + 1}. {ind.text}</p>
                    <div className="flex gap-2">
                      {[1, 2, 3, 4].map(score => (
                        <button
                          key={score}
                          onClick={() => saveDraftLocally(selectedStudent.uid, ind.id, score)}
                          className={`flex-1 py-3 rounded-lg font-bold text-sm transition ${
                            studentDraft[ind.id] === score
                              ? 'bg-amber-500 text-white shadow-md'
                              : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-600'
                          }`}
                        >
                          {score}
                        </button>
                      ))}
                    </div>
                    <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-400 mt-1 px-1">
                      <span>Perlu Bimbingan</span>
                      <span>Sangat Baik</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="p-4 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-700 shrink-0">
              <button
                onClick={handleSubmitFinal}
                disabled={isSubmitting}
                className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-sm shadow-md disabled:opacity-50"
              >
                {isSubmitting ? 'Mengirim ke Server...' : 'Kirim Final ke Server'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
