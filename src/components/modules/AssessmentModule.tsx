import React, { useState, useEffect } from 'react';
import {
  Award, Lock, Unlock, Search, Edit3, RefreshCw, AlertCircle, Timer,
  Download, Trash2, RotateCcw, X, Eye
} from 'lucide-react';
import { useAuth } from '../../core/authContext';
import {
  SCORE_SCALE, STAGES, getAssessorWeights, getAssessmentMatrix,
  normalizeUserRole, isPemeranRole, getAssessorCategoryFor, getCriteriaForRole,
} from '../../core/constants';
import { AssessmentRecord, ProductionStage, UserProfile } from '../../core/types';
import { fetchUsersByClass, fetchAllUsers, recordAuditLog } from '../../services/firestoreService';
import { computeTaskResponsibility, computeAttendanceScore } from '../../services/autoScoreService';
import { collection, query, where, doc } from 'firebase/firestore';
import { qOnSnapshot, qGetDocs, qSetDoc, qWriteBatch } from '../../core/firestoreQueue'; // ✅ GUNAKAN ANTRIAN
import { db } from '../../core/firebase';
import { useToast } from '../common/Toast';
import { exportMultiSheetXLSX } from '../../utils/exportXLSX';

type AssessorCategory = 'GURU' | 'ATASAN' | 'REKAN' | 'BAWAHAN';

const CATEGORY_LABEL: Record<AssessorCategory, string> = {
  GURU: 'Guru Pengampu', ATASAN: 'Koordinator', REKAN: 'Rekan Kerja', BAWAHAN: 'Anggota Tim',
};

function isAssessmentOpen(sd: any, sid: ProductionStage) {
  const cfg = sd?.[sid];
  if (!cfg) return { open: false, reason: 'disabled' as const };
  const raw = cfg.assessmentEnabled;
  const isEnabled = raw === true || raw === 'true';
  if (!isEnabled) return { open: false, reason: 'disabled' as const };
  
  let sMs: number | undefined, eMs: number | undefined;
  if (cfg.startDate) { const iso = new Date(`${cfg.startDate}T${cfg.startTime || '00:00'}:00`).toISOString(); sMs = new Date(iso).getTime(); }
  if (cfg.endDate) { const iso = new Date(`${cfg.endDate}T${cfg.endTime || '23:59'}:00`).toISOString(); eMs = new Date(iso).getTime(); }
  
  const now = Date.now();
  if (sMs && !isNaN(sMs) && now < sMs) return { open: false, reason: 'not-started' as const, startMs: sMs, endMs: eMs };
  if (eMs && !isNaN(eMs) && now > eMs) return { open: false, reason: 'ended' as const, startMs: sMs, endMs: eMs };
  return { open: true, reason: 'open' as const, startMs: sMs, endMs: eMs };
}

export const AssessmentModule: React.FC = () => {
  const { user, activeClass, isAdminRole, isGuruPengampu } = useAuth();
  const { showToast } = useToast();

  const [students, setStudents] = useState<UserProfile[]>([]);
  const [studentsLoading, setStudentsLoading] = useState(true);
  const [assessments, setAssessments] = useState<AssessmentRecord[]>([]);
  const [deadlines, setDeadlines] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [attRecords, setAttRecords] = useState<any[]>([]);
  const [submissions, setSubmissions] = useState<any[]>([]);
  
  const [selectedStudent, setSelectedStudent] = useState<UserProfile | null>(null);
  const [selectedStage, setSelectedStage] = useState<ProductionStage>('PELAKSANAAN');
  const [searchQuery, setSearchQuery] = useState('');
  const [isGradingOpen, setIsGradingOpen] = useState(false);
  const [manualScores, setManualScores] = useState<Record<string, number>>({});
  const [comment, setComment] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [stageConfig, setStageConfig] = useState<any>(null);

  const canManageAll = isGuruPengampu || isAdminRole;

  const canGradeStudent = (s: UserProfile) => {
    if (!user) return false;
    if (user.role === 'Admin' || user.role === 'Super Admin') return true;
    if (s.uid === user.uid) return false;
    const targetRole = normalizeUserRole(s.role);
    const matrix = getAssessmentMatrix(targetRole);
    return matrix.some(r => r.roles.includes(user.role));
  };

  useEffect(() => {
    if (!activeClass) { setStudents([]); setStudentsLoading(false); return; }
    setStudentsLoading(true);
    (async () => {
      try {
        let list = await fetchUsersByClass(activeClass.id);
        if (!list || list.length === 0) {
          const all = await fetchAllUsers();
          const n = (activeClass.name || '').toLowerCase().trim();
          list = all.filter(u => u.classId === activeClass.id || (u.className || '').toLowerCase().trim() === n);
        }
        setStudents(list.filter(s => !['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(s.role)));
      } catch { setStudents([]); } finally { setStudentsLoading(false); }
    })();
  }, [activeClass]);

  useEffect(() => {
    if (!activeClass) return;
    
    const qAssess = query(collection(db, 'assessments'), where('classId', '==', activeClass.id));
    const u1 = qOnSnapshot(qAssess, (snap: any) => setAssessments(snap.docs.map((d: any) => ({ ...d.data(), id: d.id } as AssessmentRecord))));
    
    const qDeadlines = query(collection(db, 'deadlines'), where('classId', '==', activeClass.id));
    const u2 = qOnSnapshot(qDeadlines, (snap: any) => setDeadlines(snap.docs.map((d: any) => ({ ...d.data(), id: d.id }))));
    
    const qSessions = query(collection(db, 'attendanceSessions'), where('classId', '==', activeClass.id));
    const u3 = qOnSnapshot(qSessions, (snap: any) => setSessions(snap.docs.map((d: any) => ({ ...d.data(), id: d.id }))));
    
    const qAttRecords = query(collection(db, 'attendanceRecords'), where('classId', '==', activeClass.id));
    const u4 = qOnSnapshot(qAttRecords, (snap: any) => setAttRecords(snap.docs.map((d: any) => ({ ...d.data(), id: d.id }))));
    
    const qSubs = query(collection(db, 'deadlineSubmissions'), where('classId', '==', activeClass.id));
    const u5 = qOnSnapshot(qSubs, (snap: any) => setSubmissions(snap.docs.map((d: any) => ({ ...d.data(), id: d.id }))));

    const refConfig = doc(db, 'classes', activeClass.id, 'config', 'stageManager');
    const u6 = qOnSnapshot(refConfig, (snap: any) => {
      if (snap.exists()) { const d = snap.data(); setStageConfig(d); if (d.currentStage) setSelectedStage(d.currentStage); }
    });

    return () => { u1(); u2(); u3(); u4(); u5(); u6(); };
  }, [activeClass]);

  const aStatus = isAssessmentOpen(stageConfig?.stageDeadlines, selectedStage);
  const isAssessmentLocked = !aStatus.open;

  const criteria = getCriteriaForRole(selectedStudent?.role);
  const manualCriteria = criteria.filter(c => c.source === 'MANUAL');

  const autoScoresFor = (s: UserProfile, st: ProductionStage) => {
    const task = computeTaskResponsibility(s, deadlines, submissions, st);
    const attend = computeAttendanceScore(s, sessions, attRecords, st);
    const auto: any = { tanggung_jawab: task.score, kehadiran: attend.score };
    if (isPemeranRole(s.role)) auto.kedisiplinan = Math.floor((task.score + attend.score) / 2);
    return { auto };
  };

  const calcTotal = () => {
    if (!selectedStudent) return 0;
    const { auto } = autoScoresFor(selectedStudent, selectedStage);
    let sum = 0, w = 0;
    criteria.forEach(c => {
      let sc = 3;
      if (c.source === 'MANUAL') sc = manualScores[c.key] || 3;
      else {
        const k = c.source === 'AUTO_TASK' ? 'tanggung_jawab' : c.source === 'AUTO_ATTENDANCE' ? 'kehadiran' : c.source === 'AUTO_DISCIPLINE' ? 'kedisiplinan' : null;
        if (k) sc = auto[k] || 3;
      }
      sum += (SCORE_SCALE[sc]?.score100 || 80) * c.weight;
      w += c.weight;
    });
    let finalScore = w > 0 ? Math.round((sum / w) * 10) / 10 : 80;
    if (auto.tanggung_jawab === 1) finalScore = Math.min(finalScore, 70);
    else if (isPemeranRole(selectedStudent.role) && auto.kedisiplinan !== undefined && auto.kedisiplinan <= 2) finalScore = Math.min(finalScore, 75);
    return finalScore;
  };

  const getPeerStatus = (s: UserProfile) => {
    const matrix = getAssessmentMatrix(s.role);
    const tr = new Set<string>();
    ['REKAN', 'BAWAHAN', 'ATASAN'].forEach(c => { const r = matrix.find(x => x.category === c); if (r) r.roles.forEach(y => tr.add(y)); });
    const targets = students.filter(x => x.uid !== s.uid && tr.has(x.role));
    const filled = targets.filter(t => assessments.some(a => a.assessorId === s.uid && a.studentId === t.uid && a.stage === selectedStage)).length;
    return { total: targets.length, filled, pct: targets.length > 0 ? Math.round((filled / targets.length) * 100) : 100, isComplete: filled >= targets.length };
  };

  const getAgg = (sid: string, srole: string) => {
    const recs = assessments.filter(a => a.studentId === sid && a.stage === selectedStage);
    if (recs.length === 0) return null;
    const by: Record<string, number[]> = { GURU: [], ATASAN: [], REKAN: [], BAWAHAN: [] };
    recs.forEach(r => { const c = (r as any).assessorCategory || 'REKAN'; if (!by[c]) by[c] = []; by[c].push(r.totalScore); });
    const avg = (a: number[]) => a.length > 0 ? a.reduce((s, x) => s + x, 0) / a.length : null;
    const g = avg(by.GURU), at = avg(by.ATASAN), rk = avg(by.REKAN), bw = avg(by.BAWAHAN);
    const w = getAssessorWeights(srole);
    let sum = 0, wt = 0;
    if (g !== null && w.GURU > 0) { sum += g * w.GURU; wt += w.GURU; }
    if (at !== null && w.ATASAN > 0) { sum += at * w.ATASAN; wt += w.ATASAN; }
    if (rk !== null && w.REKAN > 0) { sum += rk * w.REKAN; wt += w.REKAN; }
    if (bw !== null && w.BAWAHAN > 0) { sum += bw * w.BAWAHAN; wt += w.BAWAHAN; }
    return { finalVal: wt > 0 ? Math.round((sum / wt) * 10) / 10 : 0, guru: g, atasan: at, rekan: rk, bawahan: bw, count: recs.length, records: recs };
  };

  const openGrading = (s: UserProfile) => {
    if (!canManageAll) {
      if (isAssessmentLocked) { showToast('Penilaian tahap ini belum dibuka / sudah ditutup.', 'warning'); return; }
    }
    if (!canGradeStudent(s)) { showToast('Tidak berwenang.', 'warning'); return; }
    setSelectedStudent(s);
    const ex = assessments.find(a => a.assessorId === user?.uid && a.studentId === s.uid && a.stage === selectedStage);
    const init: Record<string, number> = {};
    getCriteriaForRole(s.role).filter(c => c.source === 'MANUAL').forEach(c => { init[c.key] = (ex?.scores && ex.scores[c.key]) || 3; });
    setManualScores(init);
    setComment(ex?.comment || '');
    setIsGradingOpen(true);
  };

  const handleSave = async () => {
    if (!user || !selectedStudent || !activeClass) return;
    if (!canManageAll && isAssessmentLocked) { showToast('Penilaian terkunci.', 'warning'); return; }
    
    const low = Object.values(manualScores).some(v => v <= 2);
    if (low && (!comment || comment.trim().length < 5)) { showToast('Komentar wajib bila ada nilai <= 2!', 'error'); return; }
    
    setIsSubmitting(true);
    try {
      const { auto } = autoScoresFor(selectedStudent, selectedStage);
      const total = calcTotal();
      const cat: AssessorCategory = canManageAll ? 'GURU' : (getAssessorCategoryFor(selectedStudent.role, user.role) as AssessorCategory || 'REKAN');
      const customId = `${user.uid}_${selectedStudent.uid}_${selectedStage}`;

      // ✅ SIMPAN MENGGUNAKAN ANTRIAN
      await qSetDoc(doc(db, 'assessments', customId), {
        id: customId, classId: activeClass.id, productionId: 'prod',
        studentId: selectedStudent.uid, studentName: selectedStudent.displayName,
        studentRole: selectedStudent.role, studentDivision: selectedStudent.divisionName,
        assessorId: user.uid, assessorName: user.displayName, assessorRole: user.role,
        assessorCategory: cat, stage: selectedStage, scores: manualScores, autoScores: auto,
        totalScore: total, comment: comment.trim(), isFinal: true,
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString()
      }, { merge: true });

      await recordAuditLog({
        userId: user.uid, userName: user.displayName, role: user.role,
        action: 'ASSESS', targetType: 'Assessment', targetId: selectedStudent.uid,
        details: `Nilai ${total} untuk ${selectedStudent.displayName} (${selectedStage})`,
      });
      showToast(`Penilaian disimpan!`, 'success');
      setIsGradingOpen(false);
    } catch (e: any) { 
      showToast('Gagal: ' + e.message, 'error'); 
    } finally { 
      setIsSubmitting(false); 
    }
  };

  const handleRekap = () => {
    const sheet1 = {
      name: 'Rekap Nilai',
      headers: ['Nama', 'Peran', 'Divisi', 'Peer', 'Nilai Akhir'],
      rows: students.map(s => {
        const a = getAgg(s.uid, s.role); const p = getPeerStatus(s);
        return [s.displayName, s.role, s.divisionName || '-', `${p.filled}/${p.total}`, a?.finalVal ?? '-'];
      }),
    };
    exportMultiSheetXLSX(`Rekap_${activeClass?.name || 'Kelas'}_${selectedStage}.xlsx`, [sheet1]);
    showToast('Rekap diunduh!', 'success');
  };

  const filtered = students.filter(s => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (s.displayName || '').toLowerCase().includes(q) || (s.role || '').toLowerCase().includes(q);
  });

  if (!activeClass) return <div className="p-8 text-center text-amber-600 font-bold">Anda Belum Masuk ke Kelas</div>;

  return (
    <div className="space-y-6 pb-24">
      {/* HEADER */}
      <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="p-3 rounded-2xl bg-amber-500/10 text-amber-600"><Award className="w-7 h-7" /></span>
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">Penilaian 360</h2>
              <p className="text-xs text-slate-500">Auto-score + Manual 360</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={handleRekap} className="px-3 py-2 rounded-xl bg-blue-500 hover:bg-blue-600 text-white font-bold text-xs flex items-center gap-1.5"><Download className="w-3.5 h-3.5" /> Rekap Excel</button>
            <button onClick={() => window.location.reload()} className="px-3 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs"><RefreshCw className="w-3.5 h-3.5" /></button>
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Tahapan:</span>
            {stageConfig?.currentStage && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-300">Aktif: {stageConfig.currentStage}</span>}
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-none">
            {STAGES.map(s => {
              const isA = selectedStage === s.id;
              const st = isAssessmentOpen(stageConfig?.stageDeadlines, s.id);
              return (
                <button key={s.id} onClick={() => setSelectedStage(s.id)} disabled={!st.open && !canManageAll}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition flex items-center gap-2 ${isA ? (st.open ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-white' : 'bg-rose-500 text-white') : st.open ? 'bg-white text-slate-600 border' : 'bg-slate-100 text-slate-400 opacity-60'}`}>
                  {!st.open && <Lock className="w-3 h-3" />}
                  {st.open && <Unlock className="w-3 h-3 opacity-70" />}
                  <span>{s.id}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* SEARCH */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
          <input type="text" placeholder="Cari nama siswa atau peran..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white text-xs font-semibold" />
        </div>
      </div>

      {/* LIST SISWA */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {filtered.map(s => {
          const peerStatus = getPeerStatus(s);
          const agg = getAgg(s.uid, s.role);
          const displayAgg = agg && agg.finalVal ? agg.finalVal : '-'; // ✅ Mencegah error ReactNode

          return (
            <div key={s.uid} className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{s.displayName}</p>
                  <p className="text-[10px] text-slate-500">{s.role} • {s.divisionName || '-'}</p>
                </div>
                {agg && <span className="text-xs font-black px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">{displayAgg}</span>}
              </div>
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span>Peer Anda:</span>
                <span className="font-bold text-slate-800">{peerStatus.filled}/{peerStatus.total}</span>
              </div>
              <div className="flex gap-2">
                <button onClick={() => openGrading(s)} className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs flex items-center justify-center gap-1">
                  <Edit3 className="w-3.5 h-3.5" /> Beri Nilai
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* MODAL GRADING */}
      {isGradingOpen && selectedStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/70 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-xl bg-white rounded-3xl shadow-2xl p-6 my-auto">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-base font-extrabold text-slate-900">Penilaian: {selectedStudent.displayName}</h3>
              <button onClick={() => setIsGradingOpen(false)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-5 h-5" /></button>
            </div>
            <div className="space-y-4">
              {manualCriteria.map(c => (
                <div key={c.key} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="flex justify-between items-start mb-2">
                    <div>
                      <p className="text-xs font-bold text-slate-900">{c.label}</p>
                      <p className="text-[10px] text-slate-500">{c.desc}</p>
                    </div>
                    <span className="text-[10px] font-bold text-amber-600 bg-amber-100 px-2 py-0.5 rounded-md">{c.weight}%</span>
                  </div>
                  <div className="flex gap-1.5">
                    {[1, 2, 3, 4].map(v => (
                      <button key={v} onClick={() => setManualScores({ ...manualScores, [c.key]: v })}
                        className={`flex-1 py-2 rounded-lg text-xs font-bold transition ${manualScores[c.key] === v ? 'bg-amber-500 text-white shadow-md' : 'bg-white border text-slate-600'}`}>
                        {v}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Komentar (Wajib jika ada nilai ≤2)</label>
                <textarea rows={2} value={comment} onChange={e => setComment(e.target.value)} className="w-full p-2.5 border rounded-xl text-xs" placeholder="Alasan penilaian..." />
              </div>
              <button onClick={handleSave} disabled={isSubmitting} className="w-full py-3 rounded-xl bg-emerald-500 text-white font-bold text-sm shadow-md">
                {isSubmitting ? 'Menyimpan...' : 'Simpan Penilaian'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
