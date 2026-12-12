import React, { useState, useEffect } from 'react';
import {
  Award, Printer, MessageSquare, CheckCircle, Clock, Target,
  BarChart3, Star, TrendingUp, Bot, EyeOff, Users, Shield,
  Sparkles, Info, Lock, Send, Download, MessageCircle, AlertCircle, X,
} from 'lucide-react';
import {
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar,
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, Cell,
} from 'recharts';
import { useAuth } from '../../core/authContext';
import { useToast } from '../common/Toast';
import {
  PEMERAN_CRITERIA, GENERAL_CRITERIA, SCORE_SCALE, STAGES,
  normalizeUserRole, isPemeranRole, canRoleAssessTarget,
} from '../../core/constants';
import { AssessmentRecord, GradeRevisionRequest, ProductionStage } from '../../core/types';
import {
  subscribeAssessments,
  createGradeRevisionRequestWithChat,
  subscribeMyGradeRevisionRequests,
} from '../../services/firestoreService';
import { collection, query, where, onSnapshot, doc } from 'firebase/firestore';
import { db, formatFirestoreErrorMessage } from '../../core/firebase';
import { exportMultiSheetXLSX } from '../../utils/exportXLSX';
import { subscribeSheetAssessments, mergeAssessments, fetchSheetConfig } from '../../core/sheetBackup';
import {
  computeStudentAccumulation,
  isGroupPerformanceAssessment,
} from '../../core/gradingEngine';
import { AccumulationBreakdownCard } from '../common/AccumulationBreakdownCard';
import { GradeRevisionChatModal, checkRevisionBadWords } from '../common/GradeRevisionChatModal';

// ✅ FIX: Definisikan tipe dengan aman
type AssessorCategory = 'GURU' | 'ATASAN' | 'REKAN' | 'BAWAHAN';

const CATEGORY_LABEL: Record<AssessorCategory, string> = {
  GURU: 'Guru Pengampu',
  ATASAN: 'Koordinator',
  REKAN: 'Rekan Kerja',
  BAWAHAN: 'Anggota Tim',
};

function buildWhatsAppUrl(phone: string, text: string): string {
  let clean = (phone || '').replace(/\D/g, '');
  if (clean.startsWith('0')) clean = '62' + clean.slice(1);
  return clean ? `https://wa.me/${clean}?text=${encodeURIComponent(text)}` : '#';
}

function buildISOFromParts(dateStr: string, timeStr: string): string {
  if (!dateStr) return '';
  const t = timeStr || '00:00';
  try { return new Date(`${dateStr}T${t}:00`).toISOString(); } catch { return ''; }
}

function isAssessmentOpen(stageDeadlines: any, stageId: ProductionStage) {
  const cfg = stageDeadlines?.[stageId];
  if (!cfg) return { open: false, reason: 'no-config' as const };

  // Guru menyimpan 'enabled'; 'assessmentEnabled' dibaca untuk data lama.
  const rawEnabled = cfg.enabled ?? cfg.assessmentEnabled;
  const isEnabled = rawEnabled === true || rawEnabled === 'true';
  if (!isEnabled) return { open: false, reason: 'disabled' as const };

  let startMs: number | undefined;
  let endMs: number | undefined;

  if (cfg.assessmentStartDate) {
    const iso = buildISOFromParts(cfg.assessmentStartDate, cfg.assessmentStartTime || '00:00');
    if (iso) startMs = new Date(iso).getTime();
  } else if (cfg.assessmentStart) {
    const ms = new Date(cfg.assessmentStart).getTime();
    if (!isNaN(ms)) startMs = ms;
  }

  if (cfg.assessmentEndDate) {
    const iso = buildISOFromParts(cfg.assessmentEndDate, cfg.assessmentEndTime || '23:59');
    if (iso) endMs = new Date(iso).getTime();
  } else if (cfg.assessmentEnd) {
    const ms = new Date(cfg.assessmentEnd).getTime();
    if (!isNaN(ms)) endMs = ms;
  }

  const now = Date.now();
  if (startMs && !isNaN(startMs) && now < startMs) return { open: false, reason: 'not-started' as const, startMs, endMs };
  if (endMs && !isNaN(endMs) && now > endMs) return { open: false, reason: 'ended' as const, startMs, endMs };
  return { open: true, reason: 'open' as const, startMs, endMs };
}

function formatDateTime(iso: string | undefined): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: 'numeric', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }) + ' WITA';
  } catch { return '-'; }
}

function formatDuration(ms: number): string {
  if (ms <= 0) return '0 detik';
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  if (d > 0) return `${d} hari ${h} jam`;
  if (h > 0) return `${h} jam ${m} menit`;
  if (m > 0) return `${m} menit`;
  return `${Math.floor(ms / 1000)} detik`;
}

export const MyGradeModule: React.FC = () => {
  const { user, activeClass, isGuruPengampu, isAdminRole } = useAuth();
  const { showToast } = useToast();
  const [assessmentsFs, setAssessmentsFs] = useState<AssessmentRecord[]>([]);
  const [sheetAssessments, setSheetAssessments] = useState<AssessmentRecord[]>([]);
  const assessments = React.useMemo(
    () => mergeAssessments(assessmentsFs as any[], sheetAssessments as any[]) as AssessmentRecord[],
    [assessmentsFs, sheetAssessments]
  );
  const [classmates, setClassmates] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedStage, setSelectedStage] = useState<ProductionStage>('PELAKSANAAN');
  const [stageConfig, setStageConfig] = useState<any>(null);
  const [weightsConfig, setWeightsConfig] = useState<any>(null);
  const [, setTick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setTick(n => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  const [isRevisionModalOpen, setIsRevisionModalOpen] = useState(false);
  const [revisionType, setRevisionType] = useState<'EDIT_GIVEN' | 'REVIEW_RECEIVED'>('EDIT_GIVEN');
  const [selectedGivenAssessmentId, setSelectedGivenAssessmentId] = useState('');
  const [revisionStage, setRevisionStage] = useState<ProductionStage>('PELAKSANAAN');
  const [revisionReason, setRevisionReason] = useState('');
  const [revisionChatMessage, setRevisionChatMessage] = useState('');
  const [submittingRevision, setSubmittingRevision] = useState(false);
  const [myRevisionRequests, setMyRevisionRequests] = useState<GradeRevisionRequest[]>([]);
  const [activeRevisionRequestId, setActiveRevisionRequestId] = useState<string | null>(null);

  const myGivenAssessments = React.useMemo(
    () =>
      assessments
        .filter(a => a.assessorId === user?.uid && !isGroupPerformanceAssessment(a))
        .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime()),
    [assessments, user?.uid]
  );

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = subscribeMyGradeRevisionRequests(user.uid, setMyRevisionRequests);
    return () => unsub();
  }, [user?.uid]);

  const openRevisionModal = () => {
    if (myGivenAssessments.length > 0) {
      setRevisionType('EDIT_GIVEN');
      setSelectedGivenAssessmentId(myGivenAssessments[0].id);
      setRevisionStage(myGivenAssessments[0].stage);
    } else {
      setRevisionType('REVIEW_RECEIVED');
      setSelectedGivenAssessmentId('');
    }
    setRevisionReason('');
    setRevisionChatMessage('');
    setIsRevisionModalOpen(true);
  };

  const handleRequestRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeClass) return;

    const cleanReason = revisionReason.trim();
    const cleanChat = revisionChatMessage.trim();
    if (!cleanReason) {
      showToast('Harap tuliskan alasan pengajuan revisi nilai.', 'warning');
      return;
    }
    if (!cleanChat) {
      showToast('Anda wajib menuliskan pesan chat kepada Guru sebelum mengirim pengajuan.', 'warning');
      return;
    }

    const badReason = checkRevisionBadWords(cleanReason);
    const badChat = checkRevisionBadWords(cleanChat);
    if (badReason.has || badChat.has) {
      showToast('Pesan atau alasan mengandung kata tidak pantas. Mohon gunakan bahasa sopan.', 'error');
      return;
    }

    let selectedGiven: AssessmentRecord | undefined;
    if (revisionType === 'EDIT_GIVEN') {
      selectedGiven = myGivenAssessments.find(a => a.id === selectedGivenAssessmentId);
      if (!selectedGiven) {
        showToast('Pilih penilaian rekan yang ingin diubah terlebih dahulu.', 'warning');
        return;
      }
    }

    setSubmittingRevision(true);
    try {
      const targetStage = selectedGiven ? selectedGiven.stage : revisionStage;
      const reqId = await createGradeRevisionRequestWithChat({
        classId: activeClass.id,
        student: { uid: user.uid, displayName: user.displayName, role: user.role },
        requestType: revisionType,
        stage: targetStage,
        targetAssessmentId: selectedGiven?.id,
        targetStudentId: selectedGiven ? selectedGiven.studentId : user.uid,
        targetStudentName: selectedGiven ? selectedGiven.studentName : user.displayName,
        targetAssessorName: selectedGiven ? user.displayName : undefined,
        currentScore: selectedGiven ? selectedGiven.totalScore : (stageScores[targetStage] ?? undefined),
        reason: cleanReason,
        initialChatMessage: cleanChat,
      });
      showToast('Pengajuan dan pesan chat berhasil dikirim ke Guru. Menunggu konfirmasi guru.', 'success');
      setIsRevisionModalOpen(false);
      setRevisionReason('');
      setRevisionChatMessage('');
      setActiveRevisionRequestId(reqId);
    } catch (err: any) {
      showToast('Gagal mengajukan revisi: ' + formatFirestoreErrorMessage(err), 'error');
    } finally {
      setSubmittingRevision(false);
    }
  };

  const canBypassGate = isGuruPengampu || isAdminRole;

  useEffect(() => {
    if (!activeClass || !user) return;
    const unsub = subscribeAssessments(activeClass.id, (records) => {
      setAssessmentsFs(records);
      setLoading(false);
    });
    const unsubSheet = subscribeSheetAssessments(
      activeClass.id,
      rows => {
        setSheetAssessments(rows as any);
        setLoading(false);
      },
      () => {}
    );
    const t = setTimeout(() => setLoading(false), 2000);
    return () => { unsub(); unsubSheet(); clearTimeout(t); };
  }, [activeClass, user]);

  useEffect(() => {
    if (!activeClass) return;
    let gotCfg = false;
    const fallbackTimer = setTimeout(() => {
      if (gotCfg) return;
      fetchSheetConfig(activeClass.id).then(cfg => {
        if (gotCfg || !cfg) return;
        setStageConfig(cfg);
        if (cfg.currentStage) setSelectedStage(cfg.currentStage as ProductionStage);
      }).catch(() => {});
    }, 4000);
    const ref = doc(db, 'classes', activeClass.id, 'config', 'stageManager');
    const unsub = onSnapshot(ref, snap => {
      gotCfg = true;
      if (snap.exists()) {
        const data = snap.data();
        setStageConfig(data);
        if (data.currentStage) setSelectedStage(data.currentStage);
      }
    });
    const wRef = doc(db, 'classes', activeClass.id, 'config', 'assessorWeights');
    const unsubWeights = onSnapshot(wRef, snap => {
      if (snap.exists()) {
        setWeightsConfig(snap.data());
      } else {
        setWeightsConfig(null);
      }
    });
    return () => { clearTimeout(fallbackTimer); unsub(); unsubWeights(); };
  }, [activeClass]);

  useEffect(() => {
    if (!activeClass) return;
    const q = query(collection(db, 'users'), where('classId', '==', activeClass.id));
    const unsub = onSnapshot(q, snap => {
      const users = snap.docs.map(d => {
        const raw: any = { ...d.data(), uid: d.id };
        return { ...raw, role: normalizeUserRole(raw.role) };
      });
      setClassmates(users);
    });
    return () => unsub();
  }, [activeClass]);

  // ============================================================
  // PEER GATE LOGIC
  // ============================================================
  const peerStatus = (() => {
    if (!user || classmates.length === 0) {
      return { total: 0, filled: 0, pending: 0, pct: 100, isComplete: true, targets: [] as any[] };
    }

    const targets = classmates.filter(s => {
      if (s.uid === user.uid) return false;
      if (['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(s.role)) return false;
      return canRoleAssessTarget(s.role, user.role);
    });

    const filled = targets.filter(t =>
      assessments.some(a =>
        a.assessorId === user.uid &&
        a.studentId === t.uid &&
        a.stage === selectedStage
      )
    ).length;

    const total = targets.length;
    return {
      total, filled, pending: total - filled,
      pct: total > 0 ? Math.round((filled / total) * 100) : 100,
      isComplete: filled >= total, targets,
    };
  })();

  const peerGateUnlocked = canBypassGate || peerStatus.isComplete || peerStatus.total === 0;

  // ============ WAKTU PENILAIAN GATE ============
  const assessmentStatus = isAssessmentOpen(stageConfig?.stageDeadlines, selectedStage);
  const assessmentTimeOpen = canBypassGate || assessmentStatus.open;

  const myAssessments = assessments.filter(
    a => a.studentId === user?.uid && !isGroupPerformanceAssessment(a)
  );

  const accumulation = React.useMemo(() => {
    if (!user) {
      return computeStudentAccumulation({
        student: { uid: '', displayName: '', email: '', role: 'Pemeran', classId: '', className: '' },
        assessments: [],
      });
    }
    return computeStudentAccumulation({
      student: user,
      assessments,
      stageConfig,
      weightsConfig,
    });
  }, [user, assessments, stageConfig, weightsConfig]);

  const stageScores: Record<ProductionStage, number | null> = {
    PERSIAPAN: accumulation.perStage.PERSIAPAN.score,
    PELAKSANAAN: accumulation.perStage.PELAKSANAAN.score,
    PERTUNJUKAN: accumulation.perStage.PERTUNJUKAN.score,
    PASCA: accumulation.perStage.PASCA.score,
  };

  const finalScore = accumulation.accumulatedScore;
  const predikatInfo = accumulation.predikat;
  const hasAnyScore = accumulation.hasAnyData;
  const customRoleWeights = user ? weightsConfig?.weights?.[normalizeUserRole(user.role)] : undefined;

  const isActor = isPemeranRole(user?.role);
  const allCriteria = isActor ? PEMERAN_CRITERIA : GENERAL_CRITERIA;

  const handleDownload = () => {
    if (!user) return;
    const sheet1 = {
      name: 'Ringkasan Akumulasi',
      headers: ['Komponen', 'Bobot', 'Nilai (0-100)', 'Kontribusi Poin', 'Keterangan'],
      rows: [
        ...accumulation.components.map(c => [
          c.label,
          `${c.weightPct}%`,
          c.score !== null ? c.score : '-',
          c.score !== null ? c.contribution : 0,
          c.isGroupPerformance ? 'Nilai Kelompok dari Guru' : `${c.assessorCount} penilaian 360°`,
        ]),
        ['TOTAL AKUMULASI', '100%', '', accumulation.accumulatedScore, `${predikatInfo.predikat} - ${predikatInfo.label}`],
      ],
    };
    const sheet2 = {
      name: 'Nilai Akhir',
      headers: ['Field', 'Nilai'],
      rows: [
        ['Nama', user.displayName],
        ['Peran', user.role],
        ['Divisi', user.divisionName || '-'],
        ['Kelas', activeClass?.name || '-'],
        ['Nilai Pertunjukan Kelompok', accumulation.groupPerformance.score ?? '-'],
        ['Bobot Terisi', `${accumulation.filledWeightPct}%`],
        ['Nilai Akhir Akumulasi', finalScore],
        ['Predikat', predikatInfo.predikat],
        ['Keterangan', predikatInfo.label],
        ['Tanggal Unduh', new Date().toLocaleString('id-ID')],
      ],
    };
    const criteriaScores: Record<string, number[]> = {};
    myAssessments.forEach(a => {
      Object.entries(a.scores || {}).forEach(([k, v]) => {
        if (!criteriaScores[k]) criteriaScores[k] = [];
        criteriaScores[k].push(v);
      });
    });
    const sheet3 = {
      name: 'Rincian Kriteria', headers: ['Kriteria', 'Bobot', 'Rata-rata (1-4)', 'Konversi (0-100)', 'Sumber'],
      rows: allCriteria.map(c => {
        const arr = criteriaScores[c.key] || [];
        const avg = arr.length > 0 ? arr.reduce((s, x) => s + x, 0) / arr.length : 0;
        return [c.label, `${c.weight}%`, avg ? avg.toFixed(2) : '-', avg ? SCORE_SCALE[Math.round(avg)]?.score100 : '-', c.source === 'MANUAL' ? 'Manual' : 'Otomatis'];
      }),
    };
    const comments = myAssessments.filter(a => a.comment && a.comment.trim()).sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    const sheet4 = {
      name: 'Komentar', headers: ['Tanggal', 'Tahap', 'Kategori', 'Nilai', 'Komentar'],
      rows: [
        ...(accumulation.groupPerformance.score !== null && accumulation.groupPerformance.comment
          ? [[
              accumulation.groupPerformance.updatedAt
                ? new Date(accumulation.groupPerformance.updatedAt).toLocaleString('id-ID')
                : '-',
              'NILAI PERTUNJUKAN KELOMPOK',
              'Guru Pengampu',
              accumulation.groupPerformance.score,
              accumulation.groupPerformance.comment,
            ]]
          : []),
        ...comments.map(c => [new Date(c.createdAt || '').toLocaleString('id-ID'), c.stage, CATEGORY_LABEL[((c as any).assessorCategory as AssessorCategory) || 'REKAN'], c.totalScore, c.comment || '']),
      ],
    };
    exportMultiSheetXLSX(`Rapor_${user.displayName.replace(/\s+/g, '_')}_${activeClass?.name || 'Kelas'}_${new Date().toISOString().slice(0, 10)}.xls`, [sheet1, sheet2, sheet3, sheet4]);
    showToast('Rapor berhasil diunduh!', 'success');
  };

  const handleWAAskTeacher = () => {
    const guru = classmates.find(c => c.role === 'Guru Pengampu' || c.role === 'Guru Pembina');
    if (!guru?.phone) { showToast('Nomor WhatsApp Guru belum tersedia.', 'warning'); return; }
    const text = `Halo Pak/Bu ${guru.displayName},\n\nSaya ${user?.displayName} (${user?.role}) dari kelas ${activeClass?.name}.\n\nSaya ingin *menanyakan/membahas nilai saya* di tahap ${selectedStage}.\n\nNilai akhir saya saat ini: ${finalScore} (${predikatInfo.predikat}).\n\nMohon arahan dan bimbingannya. Terima kasih 🙏`;
    window.open(buildWhatsAppUrl(guru.phone, text), '_blank', 'noopener,noreferrer');
  };

  if (loading) return <div className="p-12 text-center text-slate-400 text-xs">Memuat...</div>;
  if (!user) return null;

  const classRevisionRequests = myRevisionRequests.filter(r => r.classId === activeClass?.id);

  const renderRevisionRequestsCard = () => (
    <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm space-y-3 print:hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-purple-600 dark:text-purple-400" />
            Pengajuan &amp; Chat Revisi Nilai ({classRevisionRequests.length})
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Ajukan izin ubah nilai rekan atau peninjauan nilai kepada guru disertai chat konfirmasi langsung.
          </p>
        </div>
        <button
          type="button"
          onClick={openRevisionModal}
          className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs shrink-0"
        >
          <Clock className="w-3.5 h-3.5" /> Ajukan Revisi Nilai
        </button>
      </div>

      {classRevisionRequests.length === 0 ? (
        <p className="text-xs text-slate-400 italic py-2">
          Belum ada pengajuan revisi nilai. Klik &ldquo;Ajukan Revisi Nilai&rdquo; untuk mengirim permohonan &amp; chat ke Guru.
        </p>
      ) : (
        <div className="space-y-2">
          {classRevisionRequests.map(req => {
            const badgeCls =
              req.status === 'APPROVED'
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40'
                : req.status === 'REJECTED'
                  ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/40'
                  : req.status === 'COMPLETED'
                    ? 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/40'
                    : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40';
            const statusText =
              req.status === 'APPROVED'
                ? 'Disetujui Guru'
                : req.status === 'REJECTED'
                  ? 'Ditolak Guru'
                  : req.status === 'COMPLETED'
                    ? 'Nilai Diperbarui'
                    : 'Menunggu Konfirmasi';

            return (
              <div
                key={req.id}
                className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-200">
                      {req.requestType === 'EDIT_GIVEN' ? 'Ubah Nilai ke Teman' : 'Tinjau Nilai Saya'}
                    </span>
                    <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                      Tahap {req.stage}
                      {req.targetStudentName ? ` • ${req.targetStudentName}` : ''}
                    </span>
                    <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded border ${badgeCls}`}>
                      {statusText}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-200 line-clamp-1">
                    {req.reason}
                  </p>
                  {req.lastMessagePreview && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 italic truncate">
                      Chat terakhir ({req.lastMessageBy || 'Pengguna'}): &ldquo;{req.lastMessagePreview}&rdquo;
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {req.status === 'APPROVED' && req.requestType === 'EDIT_GIVEN' && (
                    <button
                      type="button"
                      onClick={() => window.dispatchEvent(new CustomEvent('spppt-navigate', { detail: { module: 'nilai' } }))}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px]"
                    >
                      Ubah Nilai
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveRevisionRequestId(req.id)}
                    className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] flex items-center gap-1"
                  >
                    <MessageSquare className="w-3.5 h-3.5" /> Buka Chat Guru
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderRevisionModals = () => (
    <>
      {isRevisionModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden my-auto">
            <div className="p-5 bg-gradient-to-r from-purple-600 to-indigo-600 text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-black">Ajukan Izin Revisi Nilai &amp; Chat Guru</h3>
                <p className="text-[11px] text-purple-100 mt-0.5">
                  Perubahan nilai memerlukan konfirmasi persetujuan guru melalui notifikasi &amp; chat.
                </p>
              </div>
              <button type="button" onClick={() => setIsRevisionModalOpen(false)} className="p-1 rounded-lg hover:bg-white/20">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRequestRevision} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Jenis Pengajuan Revisi
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRevisionType('EDIT_GIVEN')}
                    className={`p-3 rounded-xl border text-left transition ${
                      revisionType === 'EDIT_GIVEN'
                        ? 'border-purple-600 bg-purple-50 dark:bg-purple-500/15 text-purple-900 dark:text-purple-100'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <p className="text-xs font-black">Ubah Nilai ke Teman</p>
                    <p className="text-[10px] opacity-80 mt-0.5">Buka kunci nilai rekan yang pernah Anda kirim.</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRevisionType('REVIEW_RECEIVED')}
                    className={`p-3 rounded-xl border text-left transition ${
                      revisionType === 'REVIEW_RECEIVED'
                        ? 'border-purple-600 bg-purple-50 dark:bg-purple-500/15 text-purple-900 dark:text-purple-100'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <p className="text-xs font-black">Tinjau Nilai yang Diterima</p>
                    <p className="text-[10px] opacity-80 mt-0.5">Minta guru memeriksa nilai Anda pada tahap tertentu.</p>
                  </button>
                </div>
              </div>

              {revisionType === 'EDIT_GIVEN' ? (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Pilih Penilaian Rekan yang Ingin Diubah <span className="text-rose-500">*</span>
                  </label>
                  {myGivenAssessments.length === 0 ? (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-200">
                      Anda belum pernah mengirim penilaian rekan di kelas ini. Pilih &ldquo;Tinjau Nilai yang Diterima&rdquo; jika ingin membahas nilai Anda.
                    </div>
                  ) : (
                    <select
                      value={selectedGivenAssessmentId}
                      onChange={e => {
                        setSelectedGivenAssessmentId(e.target.value);
                        const found = myGivenAssessments.find(a => a.id === e.target.value);
                        if (found) setRevisionStage(found.stage);
                      }}
                      className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
                    >
                      {myGivenAssessments.map(a => (
                        <option key={a.id} value={a.id}>
                          {a.studentName} ({a.studentRole}) — {a.stage} • Skor {a.totalScore}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Tahap Produksi</label>
                  <select
                    value={revisionStage}
                    onChange={e => setRevisionStage(e.target.value as ProductionStage)}
                    className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
                  >
                    {STAGES.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Alasan Pengajuan Revisi <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={2}
                  required
                  value={revisionReason}
                  onChange={e => setRevisionReason(e.target.value)}
                  placeholder="Contoh: Salah pencet indikator nomor 2 / ada bukti kontribusi tambahan..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Pesan Chat Pembuka ke Guru (Wajib) <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={revisionChatMessage}
                  onChange={e => setRevisionChatMessage(e.target.value)}
                  placeholder="Tulis pesan sopan kepada Guru untuk menjelaskan permohonan izin ubah nilai Anda..."
                  className="w-full p-2.5 rounded-xl border border-purple-300 dark:border-purple-500/40 bg-purple-50/40 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-white"
                />
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                  Ruang chat Guru ↔ Siswa otomatis terbuka setelah Anda mengirim pengajuan.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsRevisionModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingRevision || (revisionType === 'EDIT_GIVEN' && myGivenAssessments.length === 0)}
                  className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {submittingRevision ? 'Mengirim...' : 'Kirim Pengajuan & Chat Guru'}
                </button>
              </div>
            </form>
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
    </>
  );

  // ============ GATE 1: PEER ASSESSMENT ============
  if (!peerGateUnlocked) {
    return (
      <div className="space-y-6 max-w-2xl mx-auto">
        <div className="p-8 rounded-3xl bg-gradient-to-br from-amber-50 to-orange-50 dark:from-amber-500/10 dark:to-orange-500/10 border-2 border-amber-300 dark:border-amber-500/40 text-center">
          <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-amber-100 dark:bg-amber-500/20 border-4 border-amber-300 dark:border-amber-500/40 mb-4">
            <Lock className="w-10 h-10 text-amber-600 dark:text-amber-400" />
          </div>
          <h2 className="text-xl font-black text-amber-900 dark:text-amber-200">Nilai Anda Belum Bisa Dibuka</h2>
          <p className="text-xs text-amber-800 dark:text-amber-300 mt-3 leading-relaxed max-w-md mx-auto">
            Untuk menjaga keadilan penilaian 360°, <strong>Anda harus menyelesaikan penilaian rekan kerja</strong> terlebih dahulu sebelum melihat nilai sendiri.
          </p>

          <div className="mt-5 p-4 rounded-2xl bg-white/70 dark:bg-slate-800/70 border border-amber-200 dark:border-amber-500/30 max-w-sm mx-auto">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold text-amber-900 dark:text-amber-200">Progress Penilaian Anda</span>
              <span className="text-[11px] font-black text-amber-900 dark:text-amber-200">{peerStatus.filled}/{peerStatus.total}</span>
            </div>
            <div className="w-full h-3 bg-amber-100 dark:bg-amber-500/20 rounded-full overflow-hidden">
              <div className="h-full bg-gradient-to-r from-amber-400 to-amber-600 transition-all" style={{ width: `${peerStatus.pct}%` }} />
            </div>
            <p className="text-[10px] text-amber-700 dark:text-amber-300 mt-2">
              Masih ada <strong>{peerStatus.pending} orang</strong> yang belum Anda nilai.
            </p>
          </div>

          <button
            onClick={() => window.dispatchEvent(new CustomEvent('spppt-navigate', { detail: { module: 'nilai' } }))}
            className="mt-5 px-6 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white font-black text-sm shadow-lg transition flex items-center gap-2 mx-auto"
          >
            <Star className="w-4 h-4" /> Isi Penilaian Rekan Sekarang
          </button>
        </div>

        {peerStatus.targets.length > 0 && (
          <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-600" /> Daftar Orang yang Harus Anda Nilai
            </h3>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {peerStatus.targets.map(t => {
                const isFilled = assessments.some(a => a.assessorId === user.uid && a.studentId === t.uid && a.stage === selectedStage);
                return (
                  <div key={t.uid} className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${isFilled ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-300 dark:border-emerald-500/40' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>
                    <div className="flex items-center gap-2 min-w-0">
                      <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold ${isFilled ? 'bg-emerald-500 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                        {isFilled ? <CheckCircle className="w-3.5 h-3.5" /> : t.displayName.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{t.displayName}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">{t.role}</p>
                      </div>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${isFilled ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300' : 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300'}`}>
                      {isFilled ? 'Sudah' : 'Belum'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <AccumulationBreakdownCard
          summary={accumulation}
          studentName={user.displayName}
          studentRole={user.role}
          customRoleWeights={customRoleWeights}
          hidePersonalScores
          compact
        />

        {renderRevisionRequestsCard()}
        {renderRevisionModals()}
      </div>
    );
  }

  // ============ GATE 2: WAKTU PENILAIAN ============
  if (!assessmentTimeOpen) {
    return (
      <div className="space-y-6 max-w-3xl mx-auto">
        <div className={`p-8 rounded-3xl border-2 text-center ${assessmentStatus.reason === 'not-started' ? 'bg-gradient-to-br from-blue-50 to-indigo-50 dark:from-blue-500/10 dark:to-indigo-500/10 border-blue-300 dark:border-blue-500/40' : 'bg-gradient-to-br from-rose-50 to-orange-50 dark:from-rose-500/10 dark:to-orange-500/10 border-rose-300 dark:border-rose-500/40'}`}>
          <div className={`inline-flex items-center justify-center w-20 h-20 rounded-full border-4 mb-4 ${assessmentStatus.reason === 'not-started' ? 'bg-blue-100 dark:bg-blue-500/20 border-blue-300 dark:border-blue-500/40' : 'bg-rose-100 dark:bg-rose-500/20 border-rose-300 dark:border-rose-500/40'}`}>
            {assessmentStatus.reason === 'not-started' ? <Clock className="w-10 h-10 text-blue-600 dark:text-blue-400" /> : <Lock className="w-10 h-10 text-rose-600 dark:text-rose-400" />}
          </div>
          <h2 className={`text-xl font-black ${assessmentStatus.reason === 'not-started' ? 'text-blue-900 dark:text-blue-200' : 'text-rose-900 dark:text-rose-200'}`}>
            {assessmentStatus.reason === 'not-started' ? 'Waktu Penilaian Belum Dibuka' : assessmentStatus.reason === 'ended' ? 'Waktu Penilaian Sudah Ditutup' : 'Penilaian Tahap Ini Dinonaktifkan'}
          </h2>
          <p className={`text-xs mt-3 leading-relaxed max-w-md mx-auto ${assessmentStatus.reason === 'not-started' ? 'text-blue-800 dark:text-blue-300' : 'text-rose-800 dark:text-rose-300'}`}>
            {assessmentStatus.reason === 'not-started' && assessmentStatus.startMs ? (
              <>Penilaian untuk tahap <strong>{selectedStage}</strong> akan dibuka dalam <strong>{formatDuration(assessmentStatus.startMs - Date.now())}</strong>.<br />Tepat pada: <strong>{formatDateTime(new Date(assessmentStatus.startMs).toISOString())}</strong></>
            ) : assessmentStatus.reason === 'ended' && assessmentStatus.endMs ? (
              <>Penilaian tahap <strong>{selectedStage}</strong> sudah ditutup pada <strong>{formatDateTime(new Date(assessmentStatus.endMs).toISOString())}</strong>. Nilai rapor Anda tetap bisa diunduh setelah tahap berikutnya dibuka.</>
            ) : (
              <>Guru menonaktifkan penilaian untuk tahap <strong>{selectedStage}</strong>.</>
            )}
          </p>

          <div className={`mt-5 p-4 rounded-2xl bg-white/70 dark:bg-slate-800/70 border max-w-md mx-auto ${assessmentStatus.reason === 'not-started' ? 'border-blue-200 dark:border-blue-500/30' : 'border-rose-200 dark:border-rose-500/30'}`}>
            <p className="text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Info Tahap Aktif</p>
            <p className="text-xs text-slate-600 dark:text-slate-400">Tahap aktif kelas Anda: <strong className="text-slate-900 dark:text-white">{stageConfig?.currentStage || '-'}</strong></p>
          </div>
        </div>

        <AccumulationBreakdownCard
          summary={accumulation}
          studentName={user.displayName}
          studentRole={user.role}
          customRoleWeights={customRoleWeights}
          hidePersonalScores
          compact
        />

        {renderRevisionRequestsCard()}
        {renderRevisionModals()}
      </div>
    );
  }

  // ============ TAMPIL NILAI ============
  if (!hasAnyScore) {
    return (
      <div className="space-y-6 max-w-3xl mx-auto">
        <div className="p-10 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
          <Award className="w-12 h-12 mx-auto text-slate-300 mb-3" />
          <h3 className="text-sm font-extrabold text-slate-700 dark:text-slate-200">Belum Ada Nilai Masuk</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Nilai akan muncul secara bertahap setelah penilai dan guru mengisi formulir. Berikut rincian persentase perhitungan nilai akhir Anda:</p>
        </div>
        <AccumulationBreakdownCard
          summary={accumulation}
          studentName={user.displayName}
          studentRole={user.role}
          customRoleWeights={customRoleWeights}
          compact
        />

        {renderRevisionRequestsCard()}
        {renderRevisionModals()}
      </div>
    );
  }

  const radarData = accumulation.components.map(c => ({
    stage: c.shortLabel,
    score: c.score || 0,
  }));
  const barData = accumulation.components.map(c => ({
    name: c.isGroupPerformance ? 'Pertunjukan (Kel.)' : c.shortLabel,
    Nilai: c.score || 0,
  }));

  const categoryData = [
    { name: 'GURU', value: myAssessments.filter(a => (a as any).assessorCategory === 'GURU').length, color: '#F59E0B' },
    { name: 'ATASAN', value: myAssessments.filter(a => (a as any).assessorCategory === 'ATASAN').length, color: '#3B82F6' },
    { name: 'REKAN', value: myAssessments.filter(a => (a as any).assessorCategory === 'REKAN').length, color: '#10B981' },
    { name: 'BAWAHAN', value: myAssessments.filter(a => (a as any).assessorCategory === 'BAWAHAN').length, color: '#8B5CF6' },
  ].filter(d => d.value > 0);

  const comments = myAssessments.filter(a => a.comment && a.comment.trim()).sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

  const criteriaScores: Record<string, number[]> = {};
  myAssessments.forEach(a => {
    Object.entries(a.scores || {}).forEach(([k, v]) => {
      if (!criteriaScores[k]) criteriaScores[k] = [];
      criteriaScores[k].push(v);
    });
  });

  const getCategoryBadgeClass = (cat: AssessorCategory) => {
    const map: Record<AssessorCategory, string> = {
      GURU: 'bg-amber-100 text-amber-800 border-amber-300',
      ATASAN: 'bg-blue-100 text-blue-800 border-blue-300',
      REKAN: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      BAWAHAN: 'bg-purple-100 text-purple-800 border-purple-300',
    };
    return map[cat];
  };

  return (
    <div className="space-y-6" id="rapor-container">
      <div className="p-6 rounded-3xl bg-gradient-to-r from-amber-600 via-amber-700 to-orange-800 text-white shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="p-3 rounded-2xl bg-white/20 border border-white/30"><Award className="w-7 h-7" /></span>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-200 bg-white/10 px-2.5 py-0.5 rounded-full border border-white/30">Rapor Digital 360°</span>
              <h2 className="text-xl font-black text-white mt-1">Nilai Saya — {activeClass?.name || ''}</h2>
              <p className="text-xs text-amber-100 mt-0.5">{user?.displayName} • {user?.role}{user?.divisionName ? ` • ${user.divisionName}` : ''}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap print:hidden">
            <button onClick={openRevisionModal} className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs flex items-center gap-2 shadow-lg"><Clock className="w-4 h-4" /> Ajukan Revisi Nilai</button>
            <button onClick={handleWAAskTeacher} className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs flex items-center gap-2 shadow-lg"><MessageCircle className="w-4 h-4" /> Tanya Guru</button>
            <button onClick={handleDownload} className="px-4 py-2.5 rounded-xl bg-blue-500 hover:bg-blue-600 text-white font-bold text-xs flex items-center gap-2 shadow-lg"><Download className="w-4 h-4" /> Unduh Rapor</button>
            <button onClick={() => setTimeout(() => window.print(), 300)} className="px-4 py-2.5 rounded-xl bg-white text-amber-800 hover:bg-amber-50 font-bold text-xs flex items-center gap-2 shadow-lg"><Printer className="w-4 h-4" /> PDF</button>
          </div>
        </div>
        {canBypassGate && (
          <div className="mt-4 p-2.5 rounded-xl bg-white/10 border border-white/20 text-[11px] text-amber-100 flex items-center gap-2">
            <Shield className="w-3.5 h-3.5" /><span><strong>Mode Guru/Admin:</strong> melihat rapor tanpa gate.</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className={`p-6 rounded-3xl border-2 shadow-md ${predikatInfo.color}`}>
          <p className="text-[11px] font-bold uppercase tracking-wider opacity-80">Nilai Akhir Akumulasi</p>
          <p className="text-5xl font-black mt-2 font-mono">{finalScore.toFixed(1)}</p>
          <p className="text-lg font-black mt-2">Predikat {predikatInfo.predikat}</p>
          <p className="text-xs mt-1 font-medium opacity-90">{predikatInfo.label}</p>
          <p className="text-[11px] mt-2 font-mono opacity-80">
            Bobot terisi: {accumulation.filledWeightPct}% / 100%
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm md:col-span-2">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white mb-1 flex items-center gap-2"><Target className="w-4 h-4 text-amber-600" /> Grafik Radar 5 Komponen Akumulasi</h3>
          <div className="w-full h-56">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData} outerRadius="75%">
                <PolarGrid stroke="#E2E8F0" />
                <PolarAngleAxis dataKey="stage" tick={{ fontSize: 10, fill: '#475569' }} />
                <PolarRadiusAxis domain={[0, 100]} tick={{ fontSize: 9, fill: '#94A3B8' }} />
                <Radar name="Nilai" dataKey="score" stroke="#D97706" fill="#F59E0B" fillOpacity={0.5} />
                <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8 }} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <AccumulationBreakdownCard
        summary={accumulation}
        studentName={user.displayName}
        studentRole={user.role}
        customRoleWeights={customRoleWeights}
      />

      {categoryData.length > 0 && (
        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white mb-3 flex items-center gap-2"><Users className="w-4 h-4 text-blue-600" /> Siapa yang Menilai Saya</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {categoryData.map((cat, i) => (
              <div key={i} className={`p-3 rounded-2xl border-2 ${getCategoryBadgeClass(cat.name as AssessorCategory)}`}>
                <p className="text-[10px] font-bold uppercase opacity-80">{CATEGORY_LABEL[cat.name as AssessorCategory]}</p>
                <p className="text-2xl font-black font-mono mt-1">{cat.value}</p>
                <p className="text-[10px] opacity-70">penilaian</p>
              </div>
            ))}
          </div>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-3 italic flex items-center gap-1"><EyeOff className="w-3 h-3" /> Penilaian rekan kerja & anggota tim ditampilkan anonim.</p>
        </div>
      )}

      <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm">
        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white mb-3 flex items-center gap-2"><BarChart3 className="w-4 h-4 text-blue-600" /> Perbandingan Nilai Antar Tahapan</h3>
        <div className="w-full h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
              <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8 }} />
              <Bar dataKey="Nilai" radius={[6, 6, 0, 0]}>
                {barData.map((entry, i) => (
                  <Cell key={i} fill={entry.Nilai >= 90 ? '#F59E0B' : entry.Nilai >= 80 ? '#3B82F6' : entry.Nilai >= 70 ? '#10B981' : entry.Nilai >= 60 ? '#F97316' : '#EF4444'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm">
        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white mb-3 flex items-center gap-2"><CheckCircle className="w-4 h-4 text-emerald-600" /> Rincian Per Kriteria</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {allCriteria.map(c => {
            const isAuto = c.source !== 'MANUAL';
            const arr = criteriaScores[c.key] || [];
            const avg = arr.length > 0 ? arr.reduce((s, x) => s + x, 0) / arr.length : 0;
            const colorClass = avg >= 3.5 ? 'border-emerald-300 bg-emerald-50 dark:bg-emerald-500/10' : avg >= 2.5 ? 'border-blue-300 bg-blue-50 dark:bg-blue-500/10' : avg >= 1.5 ? 'border-amber-300 bg-amber-50 dark:bg-amber-500/10' : avg > 0 ? 'border-rose-300 bg-rose-50 dark:bg-rose-500/10' : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800';
            return (
              <div key={c.key} className={`p-3 rounded-2xl border ${colorClass}`}>
                <div className="flex items-start justify-between mb-1 gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-white">{c.label}</span>
                  <span className="text-[10px] font-bold text-slate-500 shrink-0">{c.weight}%</span>
                </div>
                <div className="flex items-center gap-1.5 mb-2">
                  {isAuto ? (
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 flex items-center gap-0.5"><Bot className="w-2.5 h-2.5" /> OTOMATIS</span>
                  ) : (
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300">MANUAL</span>
                  )}
                </div>
                <div className="flex items-end justify-between mt-2">
                  <span className="text-2xl font-black text-slate-900 dark:text-white font-mono">{avg > 0 ? avg.toFixed(1) : '-'}</span>
                  <span className="text-[10px] text-slate-500">{avg > 0 ? `≈ ${SCORE_SCALE[Math.round(avg)]?.score100}` : 'Belum dinilai'}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm">
        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white mb-3 flex items-center gap-2"><MessageSquare className="w-4 h-4 text-purple-600" /> Komentar dari Penilai ({comments.length})</h3>
        {comments.length === 0 ? (
          <p className="text-xs text-slate-400 italic text-center py-6">Belum ada komentar.</p>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {comments.map(c => {
              const cat = ((c as any).assessorCategory as AssessorCategory) || 'REKAN';
              const shouldAnonymize = cat === 'BAWAHAN' || cat === 'REKAN';
              return (
                <div key={c.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700">
                  <div className="flex items-center justify-between text-[11px] mb-1 flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`font-bold px-2 py-0.5 rounded-md border ${getCategoryBadgeClass(cat)}`}>{CATEGORY_LABEL[cat]}</span>
                      {shouldAnonymize ? (
                        <span className="text-[10px] text-slate-500 flex items-center gap-1"><EyeOff className="w-3 h-3" /> Anonim</span>
                      ) : (
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">{c.assessorName}</span>
                      )}
                    </div>
                    <span className="text-slate-400 text-[10px]">{new Date(c.createdAt || 0).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed italic">"{c.comment}"</p>
                  <p className="text-[10px] text-slate-400 mt-1">Tahap: {c.stage} • Nilai: {c.totalScore}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {renderRevisionRequestsCard()}

      <div className="hidden print:block text-center text-[10px] text-slate-500 pt-4 border-t">
        SP-PPT — SMP Negeri 10 Samarinda • T.A. 2025/2026 • Dicetak: {new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}
      </div>

      {renderRevisionModals()}
    </div>
  );
};
