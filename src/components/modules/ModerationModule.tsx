// src/components/modules/ModerationModule.tsx
import React, { useState, useEffect, useMemo } from 'react';
import {
  Shield, AlertTriangle, CheckCircle, Eye, History,
  Search, MessageSquare, Clock, Users, ArrowRight, FileSpreadsheet,
  Grid, List, Filter, Edit3, X, Sparkles, UserCheck, RefreshCw,
  Layers, CheckCircle2, ChevronRight,
} from 'lucide-react';
import { doc, setDoc, collection } from 'firebase/firestore';
import { db, formatFirestoreErrorMessage } from '../../core/firebase';
import { useAuth } from '../../core/authContext';
import { useToast } from '../common/Toast';
import { getPredikat, STAGES, normalizeUserRole } from '../../core/constants';
import { AssessmentRecord, GradeRevisionRequest, UserProfile, ProductionStage } from '../../core/types';
import {
  subscribeAssessments, subscribeAssessmentHistory, recordAuditLog,
  fetchUsersByClass, subscribeGradeRevisionRequestsForClass,
} from '../../services/firestoreService';
import {
  subscribeSheetAssessments, mergeAssessments, saveAssessmentWithBackup,
} from '../../core/sheetBackup';
import { exportMultiSheetXLSX, XLSXSheet } from '../../utils/exportXLSX';
import { GradeRevisionChatModal } from '../common/GradeRevisionChatModal';

interface Anomaly {
  type: string;
  severity: 'high' | 'medium' | 'low';
  description: string;
}

export const ModerationModule: React.FC = () => {
  const { user, activeClass, isGuruPengampu, isAdminRole } = useAuth();
  const { showToast } = useToast();

  const [assessmentsFs, setAssessmentsFs] = useState<AssessmentRecord[]>([]);
  const [sheetRows, setSheetRows] = useState<AssessmentRecord[]>([]);
  const assessments = useMemo(
    () => mergeAssessments(assessmentsFs as any[], sheetRows as any[]) as AssessmentRecord[],
    [assessmentsFs, sheetRows]
  );
  const [history, setHistory] = useState<any[]>([]);
  const [students, setStudents] = useState<UserProfile[]>([]);
  const [isLoadingStudents, setIsLoadingStudents] = useState(false);

  // Filter & Navigasi State
  const [activeTab, setActiveTab] = useState<'siapa_menilai_siapa' | 'anomali' | 'pengajuan_siswa' | 'history'>('siapa_menilai_siapa');
  const [revisionRequests, setRevisionRequests] = useState<GradeRevisionRequest[]>([]);
  const [activeRevisionRequestId, setActiveRevisionRequestId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'card' | 'matrix' | 'focus'>('card');
  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('SEMUA');
  const [categoryFilter, setCategoryFilter] = useState<string>('SEMUA');
  const [selectedStudentId, setSelectedStudentId] = useState<string>('SEMUA');
  const [selectedAssessorId, setSelectedAssessorId] = useState<string>('SEMUA');

  // Modal Revisi Nilai Guru
  const [editingAssessment, setEditingAssessment] = useState<AssessmentRecord | null>(null);
  const [editScore, setEditScore] = useState<string>('');
  const [editReason, setEditReason] = useState<string>('');
  const [isSavingRevision, setIsSavingRevision] = useState(false);

  // Ambil data siswa di kelas aktif
  const loadClassStudents = async () => {
    if (!activeClass) return;
    setIsLoadingStudents(true);
    try {
      const list = await fetchUsersByClass(activeClass.id, true);
      setStudents(list.filter(s => !['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(s.role)));
    } catch (err) {
      console.warn('Gagal memuat siswa:', err);
    } finally {
      setIsLoadingStudents(false);
    }
  };

  useEffect(() => {
    if (!activeClass) return;
    loadClassStudents();
    const unsub1 = subscribeAssessments(activeClass.id, setAssessmentsFs);
    const unsubSheet = subscribeSheetAssessments(activeClass.id, rows => setSheetRows(rows as any), () => {});
    const unsub2 = subscribeAssessmentHistory(activeClass.id, setHistory);
    const unsubRev = subscribeGradeRevisionRequestsForClass(activeClass.id, setRevisionRequests);
    return () => { unsub1(); unsubSheet(); unsub2(); unsubRev(); };
  }, [activeClass?.id]);

  // Deteksi Anomali Penilaian
  const detectAnomalies = (rec: AssessmentRecord): Anomaly[] => {
    const anomalies: Anomaly[] = [];
    const scores = Object.values(rec.scores || {});
    if (scores.length === 0) return anomalies;

    const allHigh = scores.every(s => s === 4);
    if (allHigh) {
      anomalies.push({
        type: 'Nilai Ekstrem Tinggi',
        severity: 'medium',
        description: 'Semua kriteria manual diberi nilai 4',
      });
    }

    const allLow = scores.every(s => s === 1);
    if (allLow) {
      anomalies.push({
        type: 'Nilai Ekstrem Rendah',
        severity: 'high',
        description: 'Semua kriteria diberi nilai 1',
      });
    }

    const allSame = scores.every(s => s === scores[0]);
    if (allSame && scores.length > 2 && scores[0] !== 1 && scores[0] !== 4) {
      anomalies.push({
        type: 'Pola Seragam',
        severity: 'low',
        description: 'Semua kriteria diberi nilai identik',
      });
    }

    const hasLowScore = scores.some(s => s <= 2);
    if (hasLowScore && (!rec.comment || rec.comment.trim().length < 5)) {
      anomalies.push({
        type: 'Komentar Kosong',
        severity: 'high',
        description: 'Ada nilai ≤ 2 namun tidak ada catatan evaluasi',
      });
    }

    return anomalies;
  };

  const assessWithAnomalies = useMemo(() => {
    return assessments.map(a => ({
      assessment: a,
      anomalies: detectAnomalies(a),
    }));
  }, [assessments]);

  // Filter daftar penilaian
  const filteredAssessments = useMemo(() => {
    return assessWithAnomalies.filter(({ assessment }) => {
      if (activeTab === 'anomali' && detectAnomalies(assessment).length === 0) return false;

      // Filter tahap
      if (stageFilter !== 'SEMUA' && assessment.stage !== stageFilter) return false;

      // Filter kategori hubungan
      const cat = (assessment as any).assessorCategory || 'REKAN';
      if (categoryFilter !== 'SEMUA' && cat !== categoryFilter) return false;

      // Filter Siswa Tertentu yang dinilai
      if (selectedStudentId !== 'SEMUA' && assessment.studentId !== selectedStudentId) return false;

      // Filter Penilai Tertentu
      if (selectedAssessorId !== 'SEMUA' && assessment.assessorId !== selectedAssessorId) return false;

      // Search Query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          (assessment.studentName || '').toLowerCase().includes(q) ||
          (assessment.assessorName || '').toLowerCase().includes(q) ||
          (assessment.stage || '').toLowerCase().includes(q) ||
          (assessment.assessorRole || '').toLowerCase().includes(q) ||
          (assessment.studentRole || '').toLowerCase().includes(q) ||
          (assessment.comment || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [assessWithAnomalies, activeTab, stageFilter, categoryFilter, selectedStudentId, selectedAssessorId, searchQuery]);

  // Daftar penilai unik untuk filter
  const uniqueAssessors = useMemo(() => {
    const map = new Map<string, { id: string; name: string; role: string }>();
    assessments.forEach(a => {
      if (a.assessorId && !map.has(a.assessorId)) {
        map.set(a.assessorId, {
          id: a.assessorId,
          name: a.assessorName || 'Penilai',
          role: a.assessorRole || 'Peran',
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }, [assessments]);

  // Validasi instan
  const handleValidate = async (rec: AssessmentRecord) => {
    if (!user) return;
    await recordAuditLog({
      userId: user.uid,
      userName: user.displayName,
      role: user.role,
      action: 'UPDATE',
      targetType: 'AssessmentModeration',
      targetId: rec.id,
      details: `Validasi: ${rec.assessorName} → ${rec.studentName}`,
    });
    showToast(`Penilaian untuk ${rec.studentName} divalidasi.`, 'success');
  };

  // Buka Modal Revisi Guru
  const handleOpenRevision = (rec: AssessmentRecord) => {
    setEditingAssessment(rec);
    setEditScore(String(rec.totalScore ?? ''));
    setEditReason('');
  };

  // Simpan Revisi Nilai Guru
  const handleSaveRevision = async () => {
    if (!user || !editingAssessment || !activeClass) return;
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
      const customId = editingAssessment.id || `${editingAssessment.assessorId}_${editingAssessment.studentId}_${editingAssessment.stage}`;
      const targetRef = doc(db, 'assessments', customId);

      // Catat ke assessmentHistory untuk pelacakan versi (non-fatal)
      const cleanOldRecord: any = { ...editingAssessment };
      delete cleanOldRecord._source;
      Object.keys(cleanOldRecord).forEach(k => {
        if (cleanOldRecord[k] === undefined) delete cleanOldRecord[k];
      });

      try {
        const histRef = doc(collection(db, 'assessmentHistory'));
        await setDoc(histRef, {
          ...cleanOldRecord,
          classId: editingAssessment.classId || activeClass.id,
          id: histRef.id,
          originalId: customId,
          supersededAt: now,
          supersededBy: user.displayName,
          supersededByUid: user.uid,
          revisionReason: editReason.trim(),
        });
      } catch (histErr) {
        console.warn('[ModerationModule] non-fatal assessmentHistory write:', histErr);
      }

      const updatedRecord: AssessmentRecord = {
        ...cleanOldRecord,
        id: customId,
        classId: editingAssessment.classId || activeClass.id,
        totalScore: Math.round(num * 10) / 10,
        version: (editingAssessment.version || 1) + 1,
        teacherRevision: {
          revisedAt: now,
          revisedBy: user.displayName,
          revisedByUid: user.uid,
          originalScore: editingAssessment.totalScore,
          newScore: Math.round(num * 10) / 10,
          reason: editReason.trim(),
        },
        updatedAt: now,
      };

      await saveAssessmentWithBackup(updatedRecord, () =>
        setDoc(targetRef, updatedRecord, { merge: true })
      );

      await recordAuditLog({
        userId: user.uid,
        userName: user.displayName,
        role: user.role,
        action: 'UPDATE',
        targetType: 'AssessmentRevision',
        targetId: customId,
        details: `Revisi guru: ${editingAssessment.assessorName} ➔ ${editingAssessment.studentName} (${editingAssessment.stage}) dari ${editingAssessment.totalScore} ke ${num}. Alasan: ${editReason.trim()}`,
      });

      showToast(`Nilai berhasil direvisi menjadi ${num}!`, 'success');
      setEditingAssessment(null);
    } catch (err: any) {
      showToast('Gagal menyimpan revisi: ' + formatFirestoreErrorMessage(err), 'error');
    } finally {
      setIsSavingRevision(false);
    }
  };

  // EXPORT EXCEL LENGKAP: 2 Sheet (Daftar Siapa Menilai Siapa + Matriks Evaluasi)
  const handleExportAuditXLSX = () => {
    // Sheet 1: Rincian Lengkap Relasi Penilaian 360°
    const sheetDaftar: XLSXSheet = {
      name: 'Relasi Penilaian 360',
      headers: [
        'No',
        'Nama Penilai',
        'Peran Penilai',
        'Kategori Hubungan',
        'Siswa Dinilai',
        'Peran Siswa',
        'Divisi Siswa',
        'Tahap Produksi',
        'Skor Akhir (0-100)',
        'Predikat',
        'Rincian Skor Indikator',
        'Komentar / Evaluasi',
        'Status Revisi Guru',
        'Tanggal Penilaian',
      ],
      rows: assessments.map((a, i) => {
        const pred = getPredikat(a.totalScore);
        const cat = (a as any).assessorCategory || 'REKAN';
        const scoresDetail = a.scores
          ? Object.entries(a.scores).map(([k, v]) => `${k}: ${v}`).join(', ')
          : '-';
        const revStatus = (a as any).teacherRevision
          ? `Direvisi oleh ${(a as any).teacherRevision.revisedBy} (${(a as any).teacherRevision.originalScore} ➔ ${(a as any).teacherRevision.newScore}): ${(a as any).teacherRevision.reason}`
          : 'Asli';

        return [
          i + 1,
          a.assessorName || '-',
          a.assessorRole || '-',
          cat,
          a.studentName || '-',
          a.studentRole || '-',
          a.studentDivision || '-',
          a.stage || '-',
          a.totalScore ?? '-',
          pred.predikat,
          scoresDetail,
          a.comment || '-',
          revStatus,
          a.createdAt ? new Date(a.createdAt).toLocaleString('id-ID') : '-',
        ];
      }),
    };

    // Sheet 2: Matriks Hubungan Siswa Dinilai vs Penilai
    const sortedStudents = [...students].sort((a, b) => (a.displayName || '').localeCompare(b.displayName || '', 'id'));
    const assessorCols = uniqueAssessors;
    const matrixHeaders = ['No', 'Nama Siswa', 'Peran', 'Divisi', ...assessorCols.map(ac => `${ac.name} (${ac.role})`)];

    const matrixRows = sortedStudents.map((st, idx) => {
      const row: (string | number)[] = [idx + 1, st.displayName, st.role, st.divisionName || 'Pemeran'];
      assessorCols.forEach(ac => {
        const matched = assessments.filter(a => a.studentId === st.uid && a.assessorId === ac.id);
        if (matched.length === 0) {
          row.push('-');
        } else {
          const summary = matched.map(m => `${m.stage}: ${m.totalScore}`).join(' | ');
          row.push(summary);
        }
      });
      return row;
    });

    const sheetMatriks: XLSXSheet = {
      name: 'Matriks Siswa vs Penilai',
      headers: matrixHeaders,
      rows: matrixRows,
    };

    exportMultiSheetXLSX(
      `Audit_Relasi_Penilaian_360_${activeClass?.name || 'Kelas'}_${new Date().toISOString().slice(0, 10)}.xlsx`,
      [sheetDaftar, sheetMatriks]
    );
    showToast('✅ Berhasil export audit Relasi Penilaian 360° (2 sheet Excel)!', 'success');
  };

  if (!isGuruPengampu && !isAdminRole) {
    return (
      <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
        <Shield className="w-12 h-12 mx-auto text-slate-300 mb-3" />
        <h3 className="text-sm font-extrabold text-slate-700 dark:text-slate-200">Akses Terbatas</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Hanya Guru Pengampu dan Administrator yang dapat mengakses audit Relasi Penilaian 360°.
        </p>
      </div>
    );
  }

  const highCount = assessWithAnomalies.filter(a => a.anomalies.some(x => x.severity === 'high')).length;
  const totalAnomaly = assessWithAnomalies.filter(a => a.anomalies.length > 0).length;

  const getCategoryBadge = (cat: string) => {
    const colors: Record<string, string> = {
      GURU: 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/40',
      ATASAN: 'bg-blue-100 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300 border-blue-300 dark:border-blue-500/40',
      REKAN: 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40',
      BAWAHAN: 'bg-purple-100 dark:bg-purple-500/20 text-purple-800 dark:text-purple-300 border-purple-300 dark:border-purple-500/40',
    };
    return colors[cat] || 'bg-slate-100 text-slate-700 border-slate-300';
  };

  // Data khusus untuk Fokus Siswa
  const focusedStudent = students.find(s => s.uid === selectedStudentId);
  const assessmentsReceived = assessments.filter(a => a.studentId === selectedStudentId);
  const assessmentsGiven = assessments.filter(a => a.assessorId === selectedStudentId);

  return (
    <div className="space-y-6 pb-24">
      {/* HEADER BANNER */}
      <div className="p-6 rounded-3xl bg-gradient-to-r from-indigo-900 via-slate-900 to-slate-800 text-white shadow-xl border border-indigo-500/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="p-3 rounded-2xl bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
              <History className="w-7 h-7" />
            </span>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-300 bg-indigo-500/20 px-2.5 py-0.5 rounded-full border border-indigo-500/30">
                Audit &amp; Moderasi Penilaian
              </span>
              <h2 className="text-xl font-black text-white mt-1">Audit &amp; Relasi Penilaian 360°</h2>
              <p className="text-xs text-slate-300 mt-0.5">
                Transparansi penuh relasi penilai, rincian skor 360°, dan revisi penilaian guru kelas {activeClass?.name || ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleExportAuditXLSX}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-2 shadow-md transition shrink-0"
              title="Unduh seluruh data relasi penilaian 360° dan matriks ke Excel"
            >
              <FileSpreadsheet className="w-4 h-4" /> Export Excel Lengkap
            </button>
            <button
              type="button"
              onClick={loadClassStudents}
              className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
              title="Segarkan data siswa"
            >
              <RefreshCw className={`w-4 h-4 ${isLoadingStudents ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* STATS OVERVIEW */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm">
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Total Form Penilaian</p>
          <p className="text-2xl font-black text-slate-900 dark:text-white font-mono">{assessments.length}</p>
        </div>
        <div className="p-4 rounded-2xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 shadow-sm">
          <p className="text-[11px] text-indigo-700 dark:text-indigo-300 font-semibold">Total Siswa Kelas</p>
          <p className="text-2xl font-black text-indigo-800 dark:text-indigo-200 font-mono">{students.length}</p>
        </div>
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 shadow-sm">
          <p className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold">Anomali Terdeteksi</p>
          <p className="text-2xl font-black text-amber-800 dark:text-amber-200 font-mono">{totalAnomaly}</p>
        </div>
        <div className="p-4 rounded-2xl bg-purple-50 dark:bg-purple-500/10 border border-purple-200 dark:border-purple-500/30 shadow-sm">
          <p className="text-[11px] text-purple-700 dark:text-purple-300 font-semibold">Riwayat Revisi</p>
          <p className="text-2xl font-black text-purple-800 dark:text-purple-200 font-mono">{history.length}</p>
        </div>
      </div>

      {/* CONTROLS & TABS */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => { setActiveTab('siapa_menilai_siapa'); }}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
                activeTab === 'siapa_menilai_siapa'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-indigo-400'
              }`}
            >
              <Users className="w-3.5 h-3.5" /> Relasi Penilaian 360° ({assessments.length})
            </button>
            <button
              onClick={() => setActiveTab('anomali')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
                activeTab === 'anomali'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-amber-400'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" /> Anomali ({totalAnomaly})
            </button>
            <button
              onClick={() => setActiveTab('pengajuan_siswa')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
                activeTab === 'pengajuan_siswa'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-purple-400'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" /> Pengajuan Siswa ({revisionRequests.filter(r => r.status === 'PENDING').length})
            </button>
            <button
              onClick={() => setActiveTab('history')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
                activeTab === 'history'
                  ? 'bg-slate-900 dark:bg-slate-700 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
              }`}
            >
              <History className="w-3.5 h-3.5" /> Log Revisi Versi ({history.length})
            </button>
          </div>

          {/* VIEW MODE TOGGLE (Hanya untuk tab Siapa Menilai Siapa) */}
          {activeTab === 'siapa_menilai_siapa' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setViewMode('card')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                  viewMode === 'card'
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
                title="Tampilan Kartu Relasi"
              >
                <List className="w-3.5 h-3.5" /> Kartu
              </button>
              <button
                type="button"
                onClick={() => setViewMode('matrix')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                  viewMode === 'matrix'
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
                title="Tampilan Matriks Grid (Siswa vs Penilai)"
              >
                <Grid className="w-3.5 h-3.5" /> Matriks
              </button>
              <button
                type="button"
                onClick={() => setViewMode('focus')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                  viewMode === 'focus'
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
                title="Fokus Per Siswa (Diterima vs Diberikan)"
              >
                <UserCheck className="w-3.5 h-3.5" /> Fokus Siswa
              </button>
            </div>
          )}
        </div>

        {/* BAR FILTER LENGKAP */}
        {activeTab !== 'history' && activeTab !== 'pengajuan_siswa' && (
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Search */}
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Cari Penilai / Siswa</label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Ketik nama atau peran..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white focus:outline-indigo-500"
                />
              </div>
            </div>

            {/* Filter Tahap */}
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Tahap Produksi</label>
              <select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
              >
                <option value="SEMUA">Semua Tahap (1-4)</option>
                {STAGES.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>

            {/* Filter Kategori Hubungan */}
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Kategori Hubungan</label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
              >
                <option value="SEMUA">Semua Kategori</option>
                <option value="GURU">Guru Pengampu</option>
                <option value="ATASAN">Koordinator / Atasan</option>
                <option value="REKAN">Rekan Sejawat</option>
                <option value="BAWAHAN">Anggota / Bawahan</option>
              </select>
            </div>

            {/* Filter Siswa Tertentu */}
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Filter Siswa Dinilai</label>
              <select
                value={selectedStudentId}
                onChange={(e) => setSelectedStudentId(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
              >
                <option value="SEMUA">Semua Siswa ({students.length})</option>
                {students.map(s => (
                  <option key={s.uid} value={s.uid}>{s.displayName} ({s.role})</option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      {/* ============================================================ */}
      {/* TAMPILAN 1: KARTU RELASI PENILAI ➔ SISWA (DEFAULT)           */}
      {/* ============================================================ */}
      {activeTab !== 'history' && activeTab !== 'pengajuan_siswa' && viewMode === 'card' && (
        <>
          {filteredAssessments.length === 0 ? (
            <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
              <CheckCircle className="w-12 h-12 mx-auto text-emerald-400 mb-3" />
              <h3 className="text-sm font-extrabold text-slate-700 dark:text-slate-200">
                {activeTab === 'anomali' ? 'Tidak Ada Anomali' : 'Tidak Ada Penilaian Sesuai Filter'}
              </h3>
              <p className="text-xs text-slate-500 mt-1">Coba sesuaikan kata kunci pencarian atau filter tahap di atas.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAssessments.map(({ assessment, anomalies }) => {
                if (activeTab === 'anomali' && anomalies.length === 0) return null;
                const pred = getPredikat(assessment.totalScore);
                const cat = (assessment as any).assessorCategory || 'REKAN';
                const hasTeacherRevision = !!(assessment as any).teacherRevision;

                return (
                  <div
                    key={assessment.id}
                    className={`p-5 rounded-3xl bg-white dark:bg-slate-900 border shadow-xs transition ${
                      anomalies.length > 0 && activeTab === 'anomali'
                        ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50/20 dark:bg-amber-500/5'
                        : 'border-slate-200 dark:border-slate-700 hover:border-indigo-300'
                    }`}
                  >
                    <div className="flex items-start justify-between flex-wrap gap-4">
                      <div className="flex-1 min-w-0">
                        {/* HEADER RELASI: PENILAI ➔ SISWA */}
                        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold text-xs shrink-0">
                              👤
                            </div>
                            <div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Penilai</span>
                              <p className="text-xs font-black text-slate-900 dark:text-white">
                                {assessment.assessorName || 'Guru/Penilai'}
                                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 ml-1">
                                  ({assessment.assessorRole || 'Peran'})
                                </span>
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 self-center text-indigo-600 dark:text-indigo-400 font-bold">
                            <span className="text-[11px] uppercase tracking-wider hidden sm:inline">menilai</span>
                            <ArrowRight className="w-4 h-4" />
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center font-bold text-xs shrink-0">
                              🎯
                            </div>
                            <div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Siswa Dinilai</span>
                              <p className="text-xs font-black text-slate-900 dark:text-white">
                                {assessment.studentName || 'Siswa'}
                                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 ml-1">
                                  ({assessment.studentRole || 'Pemeran'}{assessment.studentDivision ? ` • ${assessment.studentDivision}` : ''})
                                </span>
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* BADGES & SKOR */}
                        <div className="flex items-center gap-2 flex-wrap mb-2">
                          <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-md border ${getCategoryBadge(cat)}`}>
                            Kategori: {cat}
                          </span>
                          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-500/30">
                            Tahap: {assessment.stage}
                          </span>
                          <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-md border ${pred.color}`}>
                            Skor: {assessment.totalScore} • Predikat {pred.predikat}
                          </span>
                          {hasTeacherRevision && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 border border-purple-300 flex items-center gap-1">
                              <Sparkles className="w-3 h-3" /> Revisi Guru
                            </span>
                          )}
                          {assessment.createdAt && (
                            <span className="text-[10px] text-slate-400 flex items-center gap-1 ml-auto">
                              <Clock className="w-3 h-3" /> {new Date(assessment.createdAt).toLocaleString('id-ID')}
                            </span>
                          )}
                        </div>

                        {/* CATATAN KOMENTAR */}
                        {assessment.comment ? (
                          <p className="text-xs text-slate-700 dark:text-slate-300 italic bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800">
                            &ldquo;{assessment.comment}&rdquo;
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-400 italic">Tidak ada catatan/komentar dari penilai.</p>
                        )}

                        {/* CATATAN REVISI GURU JIKA ADA */}
                        {hasTeacherRevision && (
                          <div className="mt-2 p-2 rounded-xl bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 text-[11px] text-purple-900 dark:text-purple-200">
                            <span className="font-bold">Catatan Revisi Guru ({(assessment as any).teacherRevision.revisedBy}):</span>{' '}
                            {(assessment as any).teacherRevision.reason} (Skor asal: {(assessment as any).teacherRevision.originalScore})
                          </div>
                        )}
                      </div>

                      {/* TOMBOL TINDAKAN: REVISI NILAI & VALIDASI */}
                      <div className="flex sm:flex-col items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenRevision(assessment)}
                          className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 font-bold text-[11px] flex items-center gap-1.5 transition"
                          title="Ubah nilai atau berikan catatan moderasi guru"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Revisi Nilai
                        </button>

                        {activeTab === 'anomali' && (
                          <button
                            onClick={() => handleValidate(assessment)}
                            className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border border-emerald-200 font-bold text-[11px] flex items-center gap-1"
                          >
                            <CheckCircle className="w-3.5 h-3.5" /> Validasi
                          </button>
                        )}
                      </div>
                    </div>

                    {anomalies.length > 0 && activeTab === 'anomali' && (
                      <div className="mt-3 pt-3 border-t border-amber-200 dark:border-amber-500/30 space-y-1.5">
                        {anomalies.map((a, i) => (
                          <div
                            key={i}
                            className={`flex items-start gap-2 text-[11px] p-2 rounded-lg ${
                              a.severity === 'high'
                                ? 'bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-200 border border-rose-200'
                                : a.severity === 'medium'
                                  ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 border border-amber-200'
                                  : 'bg-blue-50 dark:bg-blue-500/10 text-blue-800 dark:text-blue-200 border border-blue-200'
                            }`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span><strong>{a.type}:</strong> {a.description}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ============================================================ */}
      {/* TAMPILAN 2: MATRIKS GRID 2D (SISWA DINILAI vs PENILAI)       */}
      {/* ============================================================ */}
      {activeTab === 'siapa_menilai_siapa' && viewMode === 'matrix' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
          <div className="p-4 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
            <div>
              <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">
                Matriks Evaluasi 360° Antar Kerabat Kerja
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Baris = Siswa Dinilai • Kolom = Penilai • Angka = Skor (Predikat). Klik sel untuk melihat/merevisi.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 dark:bg-slate-800 sticky top-0 z-10 text-slate-700 dark:text-slate-200 font-bold">
                <tr>
                  <th className="py-3 px-3 border-b border-r border-slate-200 dark:border-slate-700 w-10 text-center sticky left-0 bg-slate-100 dark:bg-slate-800 z-20">No</th>
                  <th className="py-3 px-4 border-b border-r border-slate-200 dark:border-slate-700 min-w-[180px] sticky left-10 bg-slate-100 dark:bg-slate-800 z-20">Siswa Dinilai</th>
                  <th className="py-3 px-3 border-b border-r border-slate-200 dark:border-slate-700 min-w-[120px]">Peran / Divisi</th>
                  {uniqueAssessors.map(ac => (
                    <th key={ac.id} className="py-3 px-3 border-b border-r border-slate-200 dark:border-slate-700 min-w-[140px] text-center">
                      <p className="font-bold truncate max-w-[130px]">{ac.name}</p>
                      <span className="text-[10px] text-slate-400 font-normal">{ac.role}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {students.map((st, idx) => (
                  <tr key={st.uid} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                    <td className="py-2.5 px-3 border-r border-slate-100 dark:border-slate-800 text-center font-mono text-[11px] text-slate-400 sticky left-0 bg-white dark:bg-slate-900 z-10">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-4 border-r border-slate-100 dark:border-slate-800 font-bold text-slate-900 dark:text-white sticky left-10 bg-white dark:bg-slate-900 z-10">
                      {st.displayName}
                    </td>
                    <td className="py-2.5 px-3 border-r border-slate-100 dark:border-slate-800 text-slate-500 text-[11px]">
                      {st.role}
                      <span className="block text-[10px] text-slate-400">{st.divisionName || 'Pemeran'}</span>
                    </td>
                    {uniqueAssessors.map(ac => {
                      const matched = assessments.filter(a => a.studentId === st.uid && a.assessorId === ac.id && (stageFilter === 'SEMUA' || a.stage === stageFilter));
                      if (matched.length === 0) {
                        return (
                          <td key={ac.id} className="py-2.5 px-3 border-r border-slate-100 dark:border-slate-800 text-center text-slate-300 dark:text-slate-600 font-mono text-xs">
                            -
                          </td>
                        );
                      }
                      return (
                        <td key={ac.id} className="py-2.5 px-3 border-r border-slate-100 dark:border-slate-800 text-center">
                          <div className="flex flex-col gap-1 items-center">
                            {matched.map(m => {
                              const pred = getPredikat(m.totalScore);
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => handleOpenRevision(m)}
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold font-mono border transition hover:scale-105 ${pred.color}`}
                                  title={`${m.assessorName} menilai ${st.displayName} (${m.stage}): ${m.totalScore} - Klik untuk merevisi`}
                                >
                                  {m.totalScore} ({pred.predikat})
                                </button>
                              );
                            })}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAMPILAN 3: FOKUS SISWA (DITERIMA vs DIBERIKAN)               */}
      {/* ============================================================ */}
      {activeTab === 'siapa_menilai_siapa' && viewMode === 'focus' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <UserCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <div>
                <p className="text-xs font-bold text-indigo-900 dark:text-indigo-200">Mode Analisis Per Siswa</p>
                <p className="text-[11px] text-indigo-700 dark:text-indigo-300">
                  Lihat dua arah: daftar penilai yang mengevaluasi siswa ini, serta daftar rekan/anggota yang dievaluasi olehnya.
                </p>
              </div>
            </div>
            <div className="w-full sm:w-72">
              <select
                value={selectedStudentId}
                onChange={(e) => setSelectedStudentId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-indigo-300 dark:border-indigo-500/40 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-white"
              >
                <option value="SEMUA">-- Pilih Siswa yang Ingin Dianalisis --</option>
                {students.map(s => (
                  <option key={s.uid} value={s.uid}>{s.displayName} ({s.role})</option>
                ))}
              </select>
            </div>
          </div>

          {selectedStudentId === 'SEMUA' ? (
            <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700">
              <Users className="w-12 h-12 mx-auto text-slate-300 mb-2" />
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Pilih salah satu siswa di atas untuk melihat relasi timbal-balik.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* KOLOM A: PENILAIAN YANG DITERIMA */}
              <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 font-bold text-xs">📥</span>
                    <div>
                      <h4 className="text-xs font-black text-slate-900 dark:text-white">
                        Penilaian yang Diterima ({assessmentsReceived.length})
                      </h4>
                      <p className="text-[10px] text-slate-400">Daftar penilai yang telah mengevaluasi {focusedStudent?.displayName || 'siswa ini'}</p>
                    </div>
                  </div>
                </div>

                {assessmentsReceived.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-6 text-center">Belum ada penilai yang mengirim nilai untuk siswa ini.</p>
                ) : (
                  <div className="space-y-2.5">
                    {assessmentsReceived.map(a => {
                      const pred = getPredikat(a.totalScore);
                      return (
                        <div key={a.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-3">
                          <div>
                            <p className="text-xs font-bold text-slate-900 dark:text-white">{a.assessorName}</p>
                            <p className="text-[10px] text-slate-500">{a.assessorRole} • Tahap: {a.stage}</p>
                            {a.comment && <p className="text-[11px] text-slate-600 dark:text-slate-300 italic mt-1">&ldquo;{a.comment}&rdquo;</p>}
                          </div>
                          <div className="text-right shrink-0">
                            <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${pred.color}`}>
                              {a.totalScore} ({pred.predikat})
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenRevision(a)}
                              className="block text-[10px] text-indigo-600 dark:text-indigo-400 font-bold hover:underline mt-1"
                            >
                              Revisi
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* KOLOM B: PENILAIAN YANG DIBERIKAN */}
              <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="p-2 rounded-xl bg-indigo-500/10 text-indigo-600 font-bold text-xs">📤</span>
                    <div>
                      <h4 className="text-xs font-black text-slate-900 dark:text-white">
                        Penilaian yang Diberikan ({assessmentsGiven.length})
                      </h4>
                      <p className="text-[10px] text-slate-400">Daftar rekan/anggota yang telah dievaluasi oleh {focusedStudent?.displayName || 'siswa ini'}</p>
                    </div>
                  </div>
                </div>

                {assessmentsGiven.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-6 text-center">Siswa ini belum mengirimkan penilaian untuk rekan mana pun.</p>
                ) : (
                  <div className="space-y-2.5">
                    {assessmentsGiven.map(a => {
                      const pred = getPredikat(a.totalScore);
                      return (
                        <div key={a.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-3">
                          <div>
                            <p className="text-xs font-bold text-slate-900 dark:text-white">{a.studentName}</p>
                            <p className="text-[10px] text-slate-500">{a.studentRole} • Tahap: {a.stage}</p>
                            {a.comment && <p className="text-[11px] text-slate-600 dark:text-slate-300 italic mt-1">&ldquo;{a.comment}&rdquo;</p>}
                          </div>
                          <div className="text-right shrink-0">
                            <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${pred.color}`}>
                              {a.totalScore} ({pred.predikat})
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenRevision(a)}
                              className="block text-[10px] text-indigo-600 dark:text-indigo-400 font-bold hover:underline mt-1"
                            >
                              Revisi
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAMPILAN 4: LOG RIWAYAT REVISI VERSI                         */}
      {/* ============================================================ */}
      {activeTab === 'history' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
          <div className="p-4 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
            <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">
              Log Riwayat Revisi Versi Penilaian
            </h3>
            <p className="text-[11px] text-slate-500">
              Audit jejak pengubahan nilai oleh guru pengampu untuk menjaga integritas dan akuntabilitas evaluasi.
            </p>
          </div>

          {history.length === 0 ? (
            <div className="p-12 text-center">
              <History className="w-12 h-12 mx-auto text-slate-300 mb-3" />
              <h3 className="text-sm font-extrabold text-slate-700 dark:text-slate-200">Belum Ada Riwayat Revisi</h3>
              <p className="text-xs text-slate-500 mt-1">Setiap kali guru merevisi nilai, riwayat lama otomatis diarsipkan di sini.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold">
                  <tr>
                    <th className="py-3 px-4">Waktu Revisi</th>
                    <th className="py-3 px-4">Siswa Dinilai</th>
                    <th className="py-3 px-4">Penilai Asal</th>
                    <th className="py-3 px-4">Tahap</th>
                    <th className="py-3 px-4 text-center">Nilai Sebelumnya</th>
                    <th className="py-3 px-4">Direvisi Oleh</th>
                    <th className="py-3 px-4">Alasan Revisi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {history.map((h: any, i) => (
                    <tr key={h.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-3 px-4 text-slate-500 font-mono text-[10px]">
                        {new Date(h.supersededAt || 0).toLocaleString('id-ID')}
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-900 dark:text-white">{h.studentName}</td>
                      <td className="py-3 px-4">
                        <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">{h.assessorName}</p>
                        <p className="text-[10px] text-slate-400">{h.assessorRole}</p>
                      </td>
                      <td className="py-3 px-4 text-slate-600 text-[11px]">{h.stage}</td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-rose-600">
                        {h.totalScore}
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300 text-[11px] font-semibold">
                        {h.supersededBy || 'Guru'}
                      </td>
                      <td className="py-3 px-4 text-slate-500 italic text-[11px] max-w-xs truncate">
                        {h.revisionReason || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAMPILAN 5: PENGAJUAN REVISI SISWA + CHAT KONFIRMASI         */}
      {/* ============================================================ */}
      {activeTab === 'pengajuan_siswa' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
          <div className="p-4 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
            <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">
              Daftar Pengajuan Izin Ubah / Revisi Nilai Siswa
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Siswa wajib mengirim chat kepada guru saat mengajukan izin ubah nilai. Buka chat untuk menyetujui atau menolak pengajuan.
            </p>
          </div>

          {revisionRequests.length === 0 ? (
            <div className="p-12 text-center">
              <MessageSquare className="w-12 h-12 mx-auto text-slate-300 mb-3" />
              <h3 className="text-sm font-extrabold text-slate-700 dark:text-slate-200">Belum Ada Pengajuan Siswa</h3>
              <p className="text-xs text-slate-500 mt-1">Pengajuan izin ubah nilai dan pesan chat siswa akan muncul di sini.</p>
            </div>
          ) : (
            <div className="p-4 space-y-3">
              {revisionRequests.map(req => {
                const stBadge =
                  req.status === 'APPROVED'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300'
                    : req.status === 'REJECTED'
                      ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-500/20 dark:text-rose-300'
                      : req.status === 'COMPLETED'
                        ? 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-500/20 dark:text-blue-300'
                        : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300';
                return (
                  <div
                    key={req.id}
                    className="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-black text-slate-900 dark:text-white">{req.studentName}</span>
                        <span className="text-[10px] text-slate-500">({req.role})</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-200">
                          {req.requestType === 'EDIT_GIVEN'
                            ? `Ubah Nilai ➔ ${req.targetStudentName || 'Rekan'}`
                            : 'Tinjau Nilai Diterima'}
                        </span>
                        <span className="text-[10px] font-bold text-slate-500">Tahap {req.stage}</span>
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded border ${stBadge}`}>
                          {req.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300">
                        <strong>Alasan:</strong> {req.reason}
                      </p>
                      {req.lastMessagePreview && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 italic truncate">
                          Chat ({req.lastMessageBy || req.studentName}): &ldquo;{req.lastMessagePreview}&rdquo;
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveRevisionRequestId(req.id)}
                      className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 shadow-xs"
                    >
                      <MessageSquare className="w-3.5 h-3.5" /> Buka Chat &amp; Konfirmasi
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL REVISI NILAI GURU                                      */}
      {/* ============================================================ */}
      {editingAssessment && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="p-2 rounded-xl bg-indigo-500/10 text-indigo-600">
                  <Edit3 className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Revisi Penilaian Guru</h3>
                  <p className="text-[11px] text-slate-500">Moderasi skor dengan pencatatan riwayat transparan</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingAssessment(null)}
                className="p-1 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Info Relasi */}
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Penilai:</span>
                <span className="font-bold text-slate-800 dark:text-white">
                  {editingAssessment.assessorName} ({editingAssessment.assessorRole})
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Siswa Dinilai:</span>
                <span className="font-bold text-slate-800 dark:text-white">
                  {editingAssessment.studentName} ({editingAssessment.studentRole})
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Tahap Produksi:</span>
                <span className="font-bold text-indigo-600 dark:text-indigo-400">{editingAssessment.stage}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Skor Asli:</span>
                <span className="font-bold text-slate-700 dark:text-slate-300 font-mono">
                  {editingAssessment.totalScore}
                </span>
              </div>
            </div>

            {/* Form Input Revisi */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Nilai Revisi Baru (Skala 0–100) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={editScore}
                  onChange={(e) => setEditScore(e.target.value)}
                  placeholder="Misal: 85"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-base font-bold font-mono text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Alasan Revisi Guru <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="Contoh: Koreksi bobot kontribusi divisi artistik sesuai bukti observasi pementasan..."
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-white"
                />
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditingAssessment(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveRevision}
                disabled={isSavingRevision}
                className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-md disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {isSavingRevision ? 'Menyimpan...' : 'Simpan Revisi Nilai'}
              </button>
            </div>
          </div>
        </div>
      )}
      {activeRevisionRequestId && (
        <GradeRevisionChatModal
          requestId={activeRevisionRequestId}
          initialRequest={revisionRequests.find(r => r.id === activeRevisionRequestId) || null}
          onClose={() => setActiveRevisionRequestId(null)}
        />
      )}
    </div>
  );
};
