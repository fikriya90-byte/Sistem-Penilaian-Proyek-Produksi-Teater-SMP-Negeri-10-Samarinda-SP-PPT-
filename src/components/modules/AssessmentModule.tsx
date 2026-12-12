import React, { useState, useEffect } from 'react';
import {
  Award, Lock, Unlock, Search, Edit3, RefreshCw, Download, X, AlertCircle, CheckCircle, Crown, Save, Sparkles, Users, MessageSquare, MessageCircle, RotateCcw,
} from 'lucide-react';
import { GradeRevisionChatModal } from '../common/GradeRevisionChatModal';
import { useAuth } from '../../core/authContext';
import {
  STAGES, getAssessmentMatrix, normalizeUserRole, INDICATORS,
  PERFORMANCE_GROUP_RUBRIC, SCORE_SCALE, isTeacherExemptFromGradingRole,
  getPredikat,
} from '../../core/constants';
import {
  buildGroupPerformanceAssessmentRecord,
  computeRubricScore100,
  detectPerformanceRubricMode,
  extractGroupPerformanceScore,
  getPerformanceRubricBreakdown,
  isGroupPerformanceAssessment,
  PerformanceRubricMode,
  PerformanceRubricScores,
  resolveAccumulationWeights,
} from '../../core/gradingEngine';
import { AssessmentRecord, GradeRevisionRequest, ProductionStage, UserProfile } from '../../core/types';
import {
  fetchUsersByClass,
  invalidateUsersCache,
  recordAuditLog,
  subscribeMyGradeRevisionRequests,
  markGradeRevisionCompleted,
  notifyTeachers,
  createGradeRevisionRequestWithChat,
} from '../../services/firestoreService';
import { collection, query, where, doc } from 'firebase/firestore';
import { qOnSnapshot, qSetDoc } from '../../core/firestoreQueue';
import {
  saveAssessmentWithBackup, backupRecordToSheetBestEffort,
  fetchSheetConfig, subscribeSheetAssessments, mergeAssessments, inferAssessorCategory,
} from '../../core/sheetBackup';
import { db, formatFirestoreErrorMessage } from '../../core/firebase';
import { useToast } from '../common/Toast';
import { exportMultiSheetXLSX } from '../../utils/exportXLSX';
import {
  saveInputDraft,
  loadInputDraft,
  clearInputDraft,
  sanitizeNumberInRange,
} from '../../core/draftStore';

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
  const [perfRubricMode, setPerfRubricMode] = useState<PerformanceRubricMode>('points');
  const [perfRubric, setPerfRubric] = useState<PerformanceRubricScores>({});
  const [perfScoreInput, setPerfScoreInput] = useState<string>('');
  const [perfComment, setPerfComment] = useState<string>('');
  const [savingPerf, setSavingPerf] = useState(false);

  // State Modal Log Relasi Penilaian 360° / Riwayat Penilaian Saya
  const [isWhoModalOpen, setIsWhoModalOpen] = useState(false);
  const [whoSearchQuery, setWhoSearchQuery] = useState('');
  const [whoStudentFilter, setWhoStudentFilter] = useState<string>('ALL');
  const [myRevisionRequests, setMyRevisionRequests] = useState<GradeRevisionRequest[]>([]);
  const [activeRevisionRequestId, setActiveRevisionRequestId] = useState<string | null>(null);
  const [revisionReasonInput, setRevisionReasonInput] = useState<string>('');

  const canManageAll = isGuruPengampu || isAdminRole;

  const canGradeStudent = (s: UserProfile) => {
    if (!user) return false;
    if (s.uid === user.uid) return false;
    if (canManageAll && isTeacherExemptFromGradingRole(s.role)) return false;
    if (canManageAll) return true;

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

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = subscribeMyGradeRevisionRequests(user.uid, setMyRevisionRequests);
    return () => unsub();
  }, [user?.uid]);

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
      setPerfRubricMode(detectPerformanceRubricMode(savedGroupPerformance.rubric));
    }
    if (savedGroupPerformance.comment) {
      setPerfComment(savedGroupPerformance.comment);
    }

    // Jika belum ada nilai tersimpan di server, coba pulihkan dari draft lokal jika ada
    if (savedGroupPerformance.score === null && activeClass) {
      const draft = loadInputDraft<any>('perf-rubric-' + activeClass.id);
      if (draft?.data) {
        if (draft.data.perfScoreInput) setPerfScoreInput(draft.data.perfScoreInput);
        if (draft.data.perfRubric) setPerfRubric(draft.data.perfRubric);
        if (draft.data.perfRubricMode) setPerfRubricMode(draft.data.perfRubricMode);
        if (draft.data.perfComment) setPerfComment(draft.data.perfComment);
      }
    }
  }, [savedGroupPerformance.score, savedGroupPerformance.comment, savedGroupPerformance.updatedAt, activeClass?.id]);

  // Simpan draft lokal Nilai Pertunjukan saat guru mengedit
  useEffect(() => {
    if (!activeClass || !canManageAll) return;
    if (perfScoreInput || Object.keys(perfRubric).length > 0 || perfComment) {
      saveInputDraft('perf-rubric-' + activeClass.id, {
        perfScoreInput,
        perfRubric,
        perfRubricMode,
        perfComment,
      });
    }
  }, [perfScoreInput, perfRubric, perfRubricMode, perfComment, activeClass?.id, canManageAll]);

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

  const findExistingAssessmentFor = (studentId: string) => {
    const customId = `${user?.uid}_${studentId}_${selectedStage}`;
    return allAssessments.find(
      a => a.id === customId || (a.studentId === studentId && a.stage === selectedStage && a.assessorId === user?.uid)
    );
  };

  const findApprovedRevisionFor = (studentId: string, assessmentId?: string) => {
    return myRevisionRequests.find(
      r =>
        r.classId === activeClass?.id &&
        r.requestType === 'EDIT_GIVEN' &&
        r.status === 'APPROVED' &&
        ((assessmentId && r.targetAssessmentId === assessmentId) ||
          (r.targetStudentId === studentId && r.stage === selectedStage))
    );
  };

  const findPendingRevisionFor = (studentId: string, assessmentId?: string) => {
    return myRevisionRequests.find(
      r =>
        r.classId === activeClass?.id &&
        r.requestType === 'EDIT_GIVEN' &&
        r.status === 'PENDING' &&
        ((assessmentId && r.targetAssessmentId === assessmentId) ||
          (r.targetStudentId === studentId && r.stage === selectedStage))
    );
  };

  const handleOpenWhatsAppForRevision = async (rev?: GradeRevisionRequest | null) => {
    if (!activeClass || !rev) return;
    try {
      const list = await fetchUsersByClass(activeClass.id);
      const guru = list.find(u => ['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(u.role) && u.phone);
      let phoneClean = (guru?.phone || '').replace(/\D/g, '');
      if (phoneClean.startsWith('0')) phoneClean = '62' + phoneClean.slice(1);
      const targetName = rev.targetStudentName || 'rekan';
      const text = `Halo Bapak/Ibu Guru, saya ${user?.displayName} (${user?.role}) ingin mengonfirmasi revisi penilaian untuk ${targetName} pada tahap ${rev.stage}. Usulan nilai baru telah saya input di aplikasi SP-PPT (dari ${rev.currentScore ?? '-'} menjadi ${rev.proposedTotalScore ?? '-'}). Mohon persetujuan dan konfirmasinya. Terima kasih.`;
      const url = phoneClean
        ? `https://wa.me/${phoneClean}?text=${encodeURIComponent(text)}`
        : `https://wa.me/?text=${encodeURIComponent(text)}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      showToast('Gagal membuka WhatsApp guru.', 'error');
    }
  };

  const openGrading = (s: UserProfile) => {
    const aStatus = isAssessmentOpen(stageConfig?.stageDeadlines, selectedStage, stageConfig?.currentStage);
    if (!canManageAll && !aStatus.open) {
      showToast('Penilaian tahap ini sedang ditutup atau belum dibuka.', 'warning');
      return;
    }
    if (canManageAll && isTeacherExemptFromGradingRole(s.role)) {
      showToast('Penilaian guru terhadap Sutradara dan Pimpinan Produksi ditiadakan.', 'info');
      return;
    }
    if (!canGradeStudent(s)) {
      showToast('Anda tidak berwenang menilai siswa ini.', 'warning');
      return;
    }
    const existing = findExistingAssessmentFor(s.uid);
    const pendingRev = findPendingRevisionFor(s.uid, existing?.id);
    if (pendingRev && !canManageAll) {
      setActiveRevisionRequestId(pendingRev.id);
      return;
    }

    if (existing?.scores && (!drafts[s.uid] || Object.keys(drafts[s.uid]).length === 0)) {
      const nextDrafts = { ...drafts, [s.uid]: { ...existing.scores } };
      setDrafts(nextDrafts);
      if (user && activeClass) {
        localStorage.setItem(`spppt-drafts-${user.uid}-${activeClass.id}-${selectedStage}`, JSON.stringify(nextDrafts));
      }
    }
    setSelectedStudent(s);
    setRevisionReasonInput('');
    setIsModalOpen(true);
  };

  const handleSubmitFinal = async () => {
    if (!user || !activeClass || !selectedStudent) return;
    if (canManageAll && isTeacherExemptFromGradingRole(selectedStudent.role)) {
      showToast('Penilaian guru terhadap Sutradara dan Pimpinan Produksi ditiadakan.', 'warning');
      return;
    }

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
      const totalScore100 = Math.round(avgScore14 * 25 * 10) / 10;

      const customId = `${user.uid}_${selectedStudent.uid}_${selectedStage}`;
      const existingRec = findExistingAssessmentFor(selectedStudent.uid);
      const approvedRev = findApprovedRevisionFor(selectedStudent.uid, existingRec?.id || customId);
      const now = new Date().toISOString();

      if (!canManageAll && existingRec && !approvedRev) {
        const cleanReason = revisionReasonInput.trim() || `Mengusulkan revisi nilai untuk ${selectedStudent.displayName} (${selectedStage}) dari ${existingRec.totalScore} ke ${totalScore100}`;
        const reqId = await createGradeRevisionRequestWithChat({
          classId: activeClass.id,
          student: { uid: user.uid, displayName: user.displayName, role: user.role },
          requestType: 'EDIT_GIVEN',
          stage: selectedStage,
          targetAssessmentId: existingRec.id,
          targetStudentId: selectedStudent.uid,
          targetStudentName: selectedStudent.displayName,
          targetAssessorName: existingRec.assessorName || user.displayName,
          currentScore: existingRec.totalScore,
          currentScores: existingRec.scores,
          proposedScores: studentDraft,
          proposedTotalScore: totalScore100,
          reason: cleanReason,
          initialChatMessage: `Halo guru, saya ingin merevisi nilai untuk ${selectedStudent.displayName} pada tahap ${selectedStage} dari ${existingRec.totalScore} menjadi ${totalScore100}. Alasan: ${cleanReason}. Mohon konfirmasi dan persetujuannya.`,
        });

        const nextDrafts = { ...drafts };
        delete nextDrafts[selectedStudent.uid];
        setDrafts(nextDrafts);
        localStorage.setItem(`spppt-drafts-${user.uid}-${activeClass.id}-${selectedStage}`, JSON.stringify(nextDrafts));

        showToast(`✅ Usulan revisi nilai untuk ${selectedStudent.displayName} telah dikirim ke guru. Nilai resmi lama tetap dipakai hingga guru mengonfirmasi via WhatsApp.`, 'success');
        setIsModalOpen(false);
        setIsSubmitting(false);
        setActiveRevisionRequestId(reqId);
        return;
      }

      if (existingRec) {
        try {
          const histRef = doc(collection(db, 'assessmentHistory'));
          await qSetDoc(histRef, {
            ...existingRec,
            id: histRef.id,
            originalId: customId,
            supersededAt: now,
            supersededBy: user.displayName,
            supersededByUid: user.uid,
            revisionReason: approvedRev ? 'Revisi siswa atas izin guru' : 'Pembaruan penilaian',
          });
        } catch (err) {
          console.warn('[AssessmentModule] archive history non-fatal:', err);
        }
      }

      const assessmentRecord: AssessmentRecord = {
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
        version: existingRec ? (existingRec.version || 1) + 1 : 1,
        revisionRequestId: approvedRev?.id || existingRec?.revisionRequestId,
        updatedAt: now,
        createdAt: existingRec?.createdAt || now,
      };
      const via = await saveAssessmentWithBackup(assessmentRecord, () =>
        qSetDoc(doc(db, 'assessments', customId), assessmentRecord, { merge: true })
      );
      if (via === 'sheet') {
        showToast('Disimpan ke cadangan Google Sheet, akan disinkron otomatis.', 'warning');
      } else if (via === 'outbox') {
        showToast('Perangkat offline — nilai masuk antrean & akan otomatis dikirim saat online.', 'info');
      }

      if (approvedRev) {
        await markGradeRevisionCompleted(approvedRev.id);
        await notifyTeachers(activeClass.id, {
          title: `Nilai Diperbarui — ${user.displayName}`,
          message: `${user.displayName} telah mengirimkan revisi nilai untuk ${selectedStudent.displayName} (${selectedStage}) menjadi ${totalScore100}.`,
          category: 'Nilai',
          link: 'rekap-nilai',
          requestId: approvedRev.id,
          senderId: user.uid,
          senderName: user.displayName,
          actionType: 'GRADE_REVISION_REQUEST',
        });
      }

      const newDrafts = { ...drafts };
      delete newDrafts[selectedStudent.uid];
      setDrafts(newDrafts);
      localStorage.setItem(`spppt-drafts-${user.uid}-${activeClass.id}-${selectedStage}`, JSON.stringify(newDrafts));

      await recordAuditLog({
        userId: user.uid, userName: user.displayName, role: user.role,
        action: existingRec ? 'UPDATE' : 'ASSESS', targetType: 'Assessment', targetId: selectedStudent.uid,
        details: `${existingRec ? 'Revisi ' : ''}Nilai ${totalScore100} untuk ${selectedStudent.displayName} (${selectedStage})`,
      });

      showToast(
        approvedRev
          ? `Nilai revisi untuk ${selectedStudent.displayName} berhasil disimpan!`
          : `Nilai untuk ${selectedStudent.displayName} berhasil dikirim!`,
        'success'
      );
      setIsModalOpen(false);
    } catch (err: any) {
      showToast('Gagal mengirim: ' + formatFirestoreErrorMessage(err), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSelectPerfRubric = (
    key: (typeof PERFORMANCE_GROUP_RUBRIC)[number]['key'],
    val: number | null,
    modeOverride?: PerformanceRubricMode
  ) => {
    const activeMode = modeOverride || perfRubricMode;
    const next: PerformanceRubricScores = { ...perfRubric, mode: activeMode };
    if (val === null || Number.isNaN(val)) {
      delete next[key];
    } else {
      next[key] = val;
    }
    setPerfRubric(next);
    const computed = computeRubricScore100(next, activeMode);
    if (computed !== null) {
      setPerfScoreInput(String(computed));
    }
  };

  const handleSwitchPerfRubricMode = (nextMode: PerformanceRubricMode) => {
    if (nextMode === perfRubricMode) return;
    const converted: PerformanceRubricScores = { mode: nextMode };
    PERFORMANCE_GROUP_RUBRIC.forEach(item => {
      const raw = perfRubric[item.key];
      if (raw === undefined || raw === null || !Number.isFinite(Number(raw))) return;
      const num = Number(raw);
      if (nextMode === 'scale4') {
        // Convert direct points (0..weight) to closest 1..4 scale
        const pct = item.weight > 0 ? (num / item.weight) * 100 : 0;
        const s4 = pct >= 87.5 ? 4 : pct >= 62.5 ? 3 : pct >= 37.5 ? 2 : 1;
        converted[item.key] = s4;
      } else {
        // Convert 1..4 scale to direct points (0..weight)
        const clampedS4 = Math.min(4, Math.max(1, num));
        converted[item.key] = Math.round(((clampedS4 * 25) / 100) * item.weight * 10) / 10;
      }
    });
    setPerfRubricMode(nextMode);
    setPerfRubric(converted);
    const computed = computeRubricScore100(converted, nextMode);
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
    const rubricToSave: PerformanceRubricScores = {
      ...perfRubric,
      mode: perfRubricMode,
    };
    setSavingPerf(true);
    try {
      await qSetDoc(
        doc(db, 'classes', activeClass.id, 'config', 'stageManager'),
        {
          overallPerformanceScore: rounded,
          performanceRubric: rubricToSave,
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
        rubric: rubricToSave,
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
      clearInputDraft('perf-rubric-' + activeClass.id);
    } catch (err: any) {
      showToast('Gagal menyimpan Nilai Pertunjukan: ' + (err?.message || 'Unknown'), 'error');
    } finally {
      setSavingPerf(false);
    }
  };

  const handleRekap = () => {
    if (!canManageAll) {
      const myStageAssessments = allAssessments.filter(
        a => !isGroupPerformanceAssessment(a) && a.stage === selectedStage && a.assessorId === user?.uid
      );
      const mySheet = {
        name: 'Riwayat Penilaian Saya',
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
          'Waktu Penilaian',
        ],
        rows: myStageAssessments.map((a, i) => {
          const pred = getPredikat(a.totalScore);
          const cat = (a as any).assessorCategory || 'REKAN';
          const scoresDetail = a.scores
            ? Object.entries(a.scores).map(([k, v]) => `${k}: ${v}`).join(', ')
            : '-';
          return [
            i + 1,
            a.assessorName || user?.displayName || '-',
            a.assessorRole || user?.role || '-',
            cat,
            a.studentName || '-',
            a.studentRole || '-',
            a.studentDivision || '-',
            a.stage,
            a.totalScore ?? '-',
            pred.predikat,
            scoresDetail,
            a.comment || '-',
            a.createdAt ? new Date(a.createdAt).toLocaleString('id-ID') : '-',
          ];
        }),
      };
      exportMultiSheetXLSX(
        `Riwayat_Penilaian_Saya_${activeClass?.name || 'Kelas'}_${selectedStage}_${new Date().toISOString().slice(0, 10)}.xlsx`,
        [mySheet]
      );
      showToast(`✅ Riwayat penilaian Anda (${selectedStage}) berhasil di-export!`, 'success');
      return;
    }

    const sortedStudents = [...students].sort((a, b) =>
      (a.displayName || '').localeCompare(b.displayName || '', 'id', { sensitivity: 'base' })
    );

    // Sheet 1: Rekap Nilai Siswa (Tahap Terpilih)
    const sheet1 = {
      name: `Rekap Siswa - ${selectedStage}`,
      headers: [
        'No',
        'Kelas',
        'Nama Siswa',
        'Peran',
        'Divisi',
        'Tahap',
        'Jumlah Penilai',
        'Rata-rata Skor (0-100)',
        'Predikat',
        'Status Penilaian',
      ],
      rows: sortedStudents.map((s, idx) => {
        const recs = allAssessments.filter(a => !isGroupPerformanceAssessment(a) && a.studentId === s.uid && a.stage === selectedStage);
        const avgScore = recs.length > 0
          ? Math.round((recs.reduce((acc, r) => acc + (r.totalScore || 0), 0) / recs.length) * 10) / 10
          : null;
        const pred = avgScore !== null ? getPredikat(avgScore) : null;
        return [
          idx + 1,
          activeClass?.name || '-',
          s.displayName,
          s.role,
          s.divisionName || 'Pemeran',
          selectedStage,
          recs.length,
          avgScore ?? '-',
          pred ? pred.predikat : '-',
          recs.length > 0 ? 'Sudah Dinilai' : 'Belum Dinilai',
        ];
      }),
    };

    // Sheet 2: Log Relasi Penilaian 360 (Detail Relasi & Indikator Tahap Ini)
    const stageAssessments = allAssessments.filter(a => !isGroupPerformanceAssessment(a) && a.stage === selectedStage);
    const sheet2 = {
      name: 'Log Relasi Penilaian 360',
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
        'Waktu Penilaian',
      ],
      rows: stageAssessments.map((a, i) => {
        const pred = getPredikat(a.totalScore);
        const cat = (a as any).assessorCategory || 'REKAN';
        const scoresDetail = a.scores
          ? Object.entries(a.scores).map(([k, v]) => `${k}: ${v}`).join(', ')
          : '-';
        return [
          i + 1,
          a.assessorName || '-',
          a.assessorRole || '-',
          cat,
          a.studentName || '-',
          a.studentRole || '-',
          a.studentDivision || '-',
          a.stage,
          a.totalScore ?? '-',
          pred.predikat,
          scoresDetail,
          a.comment || '-',
          a.createdAt ? new Date(a.createdAt).toLocaleString('id-ID') : '-',
        ];
      }),
    };

    // Sheet 3: Nilai Pertunjukan Kelompok
    const gpRubric = getPerformanceRubricBreakdown(savedGroupPerformance.rubric);
    const sheet3 = {
      name: 'Nilai Pertunjukan',
      headers: ['Parameter', 'Nilai / Keterangan'],
      rows: [
        ['Kelas', activeClass?.name || '-'],
        ['Nilai Pertunjukan Kelompok (0-100)', savedGroupPerformance.score ?? 'Belum Dinilai'],
        ['Catatan Guru', savedGroupPerformance.comment || '-'],
        ['Terakhir Disimpan', savedGroupPerformance.updatedAt ? new Date(savedGroupPerformance.updatedAt).toLocaleString('id-ID') : '-'],
        ['Disimpan Oleh', savedGroupPerformance.updatedBy || '-'],
        ['', ''],
        ['Rincian Aspek Rubrik', ''],
        ...gpRubric.items.map(it => [`• ${it.label} (Maks ${it.maxPoints})`, it.points ?? '-']),
      ],
    };

    exportMultiSheetXLSX(
      `Rekap_Nilai_${activeClass?.name || 'Kelas'}_${selectedStage}_${new Date().toISOString().slice(0, 10)}.xlsx`,
      [sheet1, sheet2, sheet3]
    );
    showToast(`✅ Rekap nilai dan log relasi penilaian 360° (${selectedStage}) berhasil di-export!`, 'success');
  };

  const getStudentStatus = (studentId: string) => {
    const existing = findExistingAssessmentFor(studentId);
    if (existing) {
      const pendingRev = findPendingRevisionFor(studentId, existing.id);
      if (pendingRev) {
        return {
          label: 'Menunggu Konfirmasi Guru',
          color: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40',
          isUnlocked: false,
          isLocked: false,
          hasPendingRevision: true,
          pendingRev,
        };
      }

      const approvedRev = findApprovedRevisionFor(studentId, existing.id);
      if (existing.isFinal === false || approvedRev) {
        return {
          label: 'Izin Ubah Disetujui',
          color: 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-500/20 dark:text-purple-300 dark:border-purple-500/40',
          isUnlocked: true,
          isLocked: false,
          hasPendingRevision: false,
        };
      }

      return {
        label: 'Sudah Dinilai',
        color: 'bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40',
        isUnlocked: false,
        isLocked: false,
        canProposeRevision: !canManageAll,
        hasPendingRevision: false,
      };
    }

    const hasDraft = drafts[studentId] && Object.keys(drafts[studentId]).length > 0;
    if (hasDraft) return { label: 'Draf Tersimpan', color: 'bg-amber-100 text-amber-700 border-amber-300', isUnlocked: false, isLocked: false, hasPendingRevision: false };

    return { label: 'Belum Dinilai', color: 'bg-slate-100 text-slate-500 border-slate-300', isUnlocked: false, isLocked: false, hasPendingRevision: false };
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
            <button
              type="button"
              onClick={() => setIsWhoModalOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 transition shadow-xs"
              title={canManageAll ? 'Lihat log relasi penilaian 360° per siswa' : 'Lihat riwayat penilaian yang Anda berikan'}
            >
              <Users className="w-3.5 h-3.5" /> {canManageAll ? 'Log Relasi Penilaian 360°' : 'Riwayat Penilaian Saya'}
            </button>
            {canManageAll && (
              <button onClick={handleRekap} className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 transition">
                <Download className="w-3.5 h-3.5" /> Rekap Excel
              </button>
            )}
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

          {/* RUBRIK PENILAIAN KELOMPOK (5 ASPEK: 30 + 25 + 20 + 15 + 10 = 100) */}
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm space-y-5">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <h4 className="text-sm font-black text-slate-900 dark:text-white">
                  Rubrik Penilaian Pertunjukan (Total 100 Poin)
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {perfRubricMode === 'points'
                    ? 'Isi langsung poin tiap aspek sesuai batas maksimalnya — otomatis dijumlahkan menjadi Total (0–100).'
                    : 'Pilih skala 1–4 pada tiap aspek — otomatis dikonversi sesuai bobot masing-masing (30/25/20/15/10).'}
                </p>
              </div>
              {canManageAll && (
                <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => handleSwitchPerfRubricMode('points')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition ${
                      perfRubricMode === 'points'
                        ? 'bg-purple-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Poin (0–Maks)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchPerfRubricMode('scale4')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition ${
                      perfRubricMode === 'scale4'
                        ? 'bg-purple-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Skala 1–4
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {PERFORMANCE_GROUP_RUBRIC.map(item => {
                const rawVal = perfRubric[item.key];
                const numVal = rawVal !== undefined && rawVal !== null && Number.isFinite(Number(rawVal)) ? Number(rawVal) : null;
                const earnedPts = numVal === null
                  ? null
                  : perfRubricMode === 'scale4'
                    ? Math.round(((Math.min(4, Math.max(1, numVal)) * 25) / 100) * item.weight * 10) / 10
                    : Math.round(Math.min(item.weight, Math.max(0, numVal)) * 10) / 10;
                const pctFill = earnedPts !== null && item.weight > 0 ? Math.min(100, Math.round((earnedPts / item.weight) * 100)) : 0;

                return (
                  <div key={item.key} className="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-extrabold text-slate-900 dark:text-white">{item.label}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{item.desc}</p>
                      </div>
                      <span className="text-[11px] font-mono font-black px-2.5 py-0.5 rounded-lg bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300 shrink-0 tabular-nums">
                        Maks {item.weight}
                      </span>
                    </div>

                    {perfRubricMode === 'points' ? (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <div className="relative flex-1">
                            <input
                              type="number"
                              min={0}
                              max={item.weight}
                              step="0.5"
                              disabled={!canManageAll}
                              value={numVal !== null ? numVal : ''}
                              onChange={e => {
                                const v = e.target.value;
                                if (v.trim() === '') {
                                  handleSelectPerfRubric(item.key, null, 'points');
                                  return;
                                }
                                const parsed = Number(v.replace(',', '.'));
                                if (!Number.isFinite(parsed)) return;
                                const clamped = Math.min(item.weight, Math.max(0, parsed));
                                handleSelectPerfRubric(item.key, clamped, 'points');
                              }}
                              placeholder={`0 – ${item.weight}`}
                              className="w-full px-3.5 py-2 pr-14 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-base font-black font-mono tabular-nums text-slate-900 dark:text-white focus:border-purple-500 focus:outline-none disabled:opacity-60"
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-mono font-bold text-slate-400">
                              / {item.weight}
                            </span>
                          </div>
                          {canManageAll && (
                            <div className="flex items-center gap-1 shrink-0">
                              {[0.75, 0.85, 0.9, 1].map(ratio => {
                                const preset = Math.round(item.weight * ratio * 10) / 10;
                                const active = numVal === preset;
                                return (
                                  <button
                                    key={ratio}
                                    type="button"
                                    onClick={() => handleSelectPerfRubric(item.key, preset, 'points')}
                                    title={`Isi ${Math.round(ratio * 100)}% (${preset} poin)`}
                                    className={`px-2 py-1.5 rounded-lg text-[10px] font-mono font-bold border transition tabular-nums ${
                                      active
                                        ? 'bg-purple-600 text-white border-purple-600'
                                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-purple-400'
                                    }`}
                                  >
                                    {ratio === 1 ? 'Maks' : preset}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-purple-500 to-indigo-500 transition-all duration-200"
                            style={{ width: `${pctFill}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-4 gap-2">
                        {[1, 2, 3, 4].map(val => (
                          <button
                            key={val}
                            type="button"
                            disabled={!canManageAll}
                            onClick={() => handleSelectPerfRubric(item.key, val, 'scale4')}
                            className={`py-2 rounded-xl text-xs font-bold border transition disabled:opacity-60 tabular-nums ${
                              numVal === val
                                ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-purple-400'
                            }`}
                          >
                            {val} ({SCORE_SCALE[val].score100})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* RINGKASAN TABEL 5 ASPEK + TOTAL */}
            {(() => {
              const breakdown = getPerformanceRubricBreakdown({ ...perfRubric, mode: perfRubricMode });
              const displayTotal = breakdown.totalPoints !== null
                ? breakdown.totalPoints
                : (isPerfValid ? parsedPerfNumeric : null);
              return (
                <div className="overflow-x-auto rounded-2xl border border-purple-200 dark:border-purple-500/30 bg-purple-50/50 dark:bg-purple-500/5">
                  <table className="w-full text-center text-xs">
                    <thead className="bg-purple-100/80 dark:bg-purple-500/20 text-purple-950 dark:text-purple-100 font-bold border-b border-purple-200 dark:border-purple-500/30">
                      <tr>
                        {breakdown.items.map(it => (
                          <th key={it.key} className="py-2.5 px-2.5 whitespace-nowrap">
                            <div>{it.label}</div>
                            <div className="text-[10px] font-mono text-purple-700 dark:text-purple-300">({it.maxPoints})</div>
                          </th>
                        ))}
                        <th className="py-2.5 px-3 bg-purple-600 text-white whitespace-nowrap">
                          <div>Total</div>
                          <div className="text-[10px] font-mono text-purple-100">(100)</div>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="font-mono font-black text-sm tabular-nums">
                        {breakdown.items.map(it => (
                          <td key={it.key} className="py-2.5 px-2.5 text-slate-800 dark:text-slate-100">
                            {it.points !== null ? it.points : <span className="text-slate-400">-</span>}
                          </td>
                        ))}
                        <td className="py-2.5 px-3 bg-purple-600/10 text-purple-800 dark:text-purple-200 text-base">
                          {displayTotal !== null ? displayTotal.toFixed(1) : '-'}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              );
            })()}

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
                const isTeacherExempt = canManageAll && isTeacherExemptFromGradingRole(s.role);
                const status = isTeacherExempt
                  ? {
                      label: 'Ditiadakan Guru',
                      color: 'bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600',
                      isUnlocked: false,
                      isLocked: true,
                      hasPendingRevision: false,
                      canProposeRevision: false,
                    }
                  : getStudentStatus(s.uid);
                const isGradable = canGradeStudent(s);

                return (
                  <div key={s.uid} className={`p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm space-y-3 ${!isGradable ? 'opacity-65' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{s.displayName}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">{s.role} • {s.divisionName || '-'}</p>
                      </div>
                      <span className={`text-[10px] font-bold px-2 py-1 rounded-md border shrink-0 ${status.color}`}>
                        {status.label}
                      </span>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => openGrading(s)}
                        disabled={!isGradable}
                        className={`flex-1 py-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:bg-slate-800 dark:disabled:text-slate-400 transition ${
                          status.isUnlocked
                            ? 'bg-purple-600 hover:bg-purple-700 text-white shadow-sm'
                            : status.hasPendingRevision
                              ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-500/40 hover:bg-amber-200'
                              : status.canProposeRevision
                                ? 'bg-amber-50 dark:bg-slate-800 hover:bg-amber-100 dark:hover:bg-slate-750 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40 shadow-xs'
                                : 'bg-amber-500 hover:bg-amber-600 text-slate-950'
                        }`}
                      >
                        {isTeacherExempt ? (
                          <>Penilaian Guru Ditiadakan</>
                        ) : status.isUnlocked ? (
                          <><Unlock className="w-3.5 h-3.5" /> Ubah Nilai (Disetujui Guru)</>
                        ) : status.hasPendingRevision ? (
                          <><MessageSquare className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 animate-pulse" /> Menunggu Guru (Chat)</>
                        ) : status.canProposeRevision ? (
                          <><RotateCcw className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" /> Revisi / Ubah Nilai</>
                        ) : (
                          <><Edit3 className="w-3.5 h-3.5" /> {status.label === 'Sudah Dinilai' ? 'Edit Nilai' : 'Beri Nilai'}</>
                        )}
                      </button>

                      {status.hasPendingRevision && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenWhatsAppForRevision((status as any).pendingRev);
                          }}
                          className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1 shadow-xs transition shrink-0"
                          title="Hubungi Guru via WhatsApp untuk konfirmasi persetujuan revisi"
                        >
                          <MessageCircle className="w-3.5 h-3.5" /> WA
                        </button>
                      )}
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
              {Boolean(selectedStudent && findExistingAssessmentFor(selectedStudent.uid) && !canManageAll && !findApprovedRevisionFor(selectedStudent.uid, findExistingAssessmentFor(selectedStudent.uid)?.id)) && (
                <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border-2 border-amber-300 dark:border-amber-500/40 text-xs text-amber-950 dark:text-amber-200 space-y-1.5 shadow-xs">
                  <div className="flex items-center gap-2">
                    <RotateCcw className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    <p className="font-black text-sm">Pengajuan Revisi Nilai Rekan</p>
                  </div>
                  <p className="text-[11px] leading-relaxed text-amber-900 dark:text-amber-300">
                    Ubah indikator di bawah sesuai penilaian baru Anda. Usulan ini akan dikirim ke Guru.
                    <strong> Nilai resmi lama tetap dipakai</strong> sampai Guru mengonfirmasi melalui WhatsApp.
                  </p>
                </div>
              )}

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

              {Boolean(selectedStudent && findExistingAssessmentFor(selectedStudent.uid) && !canManageAll && !findApprovedRevisionFor(selectedStudent.uid, findExistingAssessmentFor(selectedStudent.uid)?.id)) && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 space-y-2">
                  <label className="block text-xs font-bold text-slate-800 dark:text-white">
                    Alasan Pengajuan Revisi <span className="text-rose-500">*</span>
                  </label>
                  <textarea
                    rows={2}
                    value={revisionReasonInput}
                    onChange={(e) => setRevisionReasonInput(e.target.value)}
                    placeholder="Contoh: Maaf tidak sengaja memencet indikator nomor 2..."
                    className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                  />
                </div>
              )}
            </div>

            <div className="p-4 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-700 shrink-0">
              <button
                onClick={handleSubmitFinal}
                disabled={isSubmitting}
                className={`w-full py-3 rounded-xl font-bold text-sm shadow-md disabled:opacity-50 text-white transition ${
                  Boolean(selectedStudent && findExistingAssessmentFor(selectedStudent.uid) && !canManageAll && !findApprovedRevisionFor(selectedStudent.uid, findExistingAssessmentFor(selectedStudent.uid)?.id))
                    ? 'bg-gradient-to-r from-amber-600 to-purple-600 hover:from-amber-700 hover:to-purple-700'
                    : 'bg-emerald-500 hover:bg-emerald-600'
                }`}
              >
                {isSubmitting
                  ? 'Memproses...'
                  : Boolean(selectedStudent && findExistingAssessmentFor(selectedStudent.uid) && !canManageAll && !findApprovedRevisionFor(selectedStudent.uid, findExistingAssessmentFor(selectedStudent.uid)?.id))
                    ? 'Ajukan Usulan Revisi & Hubungi Guru via WA'
                    : 'Kirim Final ke Server'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL LOG RELASI PENILAIAN 360° / RIWAYAT PENILAIAN SAYA */}
      {isWhoModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col max-h-[85vh] overflow-hidden">
            {/* Header */}
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 bg-gradient-to-r from-indigo-900/10 via-slate-50 to-white dark:from-slate-800 dark:to-slate-900 shrink-0">
              <div className="flex items-center gap-3">
                <span className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-xs">
                  <Users className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">
                    {canManageAll
                      ? `Log Relasi Penilaian 360° — ${activeClass.name}`
                      : `Riwayat Penilaian Saya — ${activeClass.name}`}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {canManageAll
                      ? <>Daftar log evaluasi penilai &amp; terilai untuk tahap <strong>{selectedStage}</strong></>
                      : <>Menampilkan hanya evaluasi yang Anda kirimkan untuk teman sasaran pada tahap <strong>{selectedStage}</strong></>}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRekap}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition"
                  title={canManageAll ? 'Unduh log relasi penilaian 360° ke Excel' : 'Unduh riwayat penilaian saya ke Excel'}
                >
                  <Download className="w-3.5 h-3.5" /> Export Excel
                </button>
                <button
                  type="button"
                  onClick={() => setIsWhoModalOpen(false)}
                  className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Search & Per-Student Filter */}
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-850 shrink-0 flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder={canManageAll ? 'Cari nama penilai atau siswa yang dinilai...' : 'Cari nama siswa yang Anda nilai...'}
                  value={whoSearchQuery}
                  onChange={(e) => setWhoSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-white"
                />
              </div>
              {canManageAll && (
                <select
                  value={whoStudentFilter}
                  onChange={(e) => setWhoStudentFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-white"
                >
                  <option value="ALL">Semua Siswa ({students.length})</option>
                  {students.map(st => (
                    <option key={st.uid} value={st.uid}>{st.displayName} ({st.role})</option>
                  ))}
                </select>
              )}
            </div>

            {/* List */}
            <div className="p-5 overflow-y-auto flex-1 space-y-3">
              {(() => {
                const list = allAssessments.filter(a => {
                  if (isGroupPerformanceAssessment(a)) return false;
                  if (a.stage !== selectedStage) return false;
                  if (!canManageAll && a.assessorId !== user?.uid) return false;
                  if (canManageAll && whoStudentFilter !== 'ALL' && a.studentId !== whoStudentFilter && a.assessorId !== whoStudentFilter) {
                    return false;
                  }
                  if (!whoSearchQuery.trim()) return true;
                  const q = whoSearchQuery.toLowerCase();
                  return (
                    (a.assessorName || '').toLowerCase().includes(q) ||
                    (a.studentName || '').toLowerCase().includes(q) ||
                    (a.assessorRole || '').toLowerCase().includes(q) ||
                    (a.studentRole || '').toLowerCase().includes(q)
                  );
                });

                if (list.length === 0) {
                  return (
                    <div className="p-12 text-center text-slate-400">
                      <AlertCircle className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                      <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                        {canManageAll
                          ? `Belum ada penilaian tercatat untuk tahap ${selectedStage}.`
                          : `Anda belum mengirimkan penilaian untuk tahap ${selectedStage}.`}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-1">
                        {canManageAll
                          ? 'Siswa atau guru belum mengirimkan form evaluasi untuk tahap ini.'
                          : 'Penilaian yang telah Anda kirim untuk teman sasaran akan muncul di sini.'}
                      </p>
                    </div>
                  );
                }

                return list.map(a => {
                  const pred = getPredikat(a.totalScore);
                  const cat = (a as any).assessorCategory || 'REKAN';
                  return (
                    <div
                      key={a.id}
                      className="p-4 rounded-2xl bg-white dark:bg-slate-850 border border-slate-200 dark:border-slate-700 shadow-xs space-y-2.5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-bold text-slate-900 dark:text-white">{a.assessorName}</span>
                          <span className="text-[10px] text-slate-400">({a.assessorRole})</span>
                          <span className="text-indigo-600 font-bold px-1">➔</span>
                          <span className="font-bold text-indigo-700 dark:text-indigo-300">{a.studentName}</span>
                          <span className="text-[10px] text-slate-400">({a.studentRole})</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                            {cat}
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${pred.color}`}>
                            {a.totalScore} ({pred.predikat})
                          </span>
                        </div>
                      </div>

                      {a.comment && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 italic bg-slate-50 dark:bg-slate-800 p-2 rounded-xl border border-slate-100 dark:border-slate-750">
                          &ldquo;{a.comment}&rdquo;
                        </p>
                      )}

                      <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1">
                        <span>Tahap: {a.stage}</span>
                        <span>{a.createdAt ? new Date(a.createdAt).toLocaleString('id-ID') : '-'}</span>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsWhoModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {activeRevisionRequestId && (
        <GradeRevisionChatModal
          requestId={activeRevisionRequestId}
          initialRequest={myRevisionRequests.find(r => r.id === activeRevisionRequestId) || null}
          onClose={() => setActiveRevisionRequestId(null)}
        />
      )}
    </div>
  );
};
