import React, { useState, useEffect } from 'react';
import {
  Award, Lock, Unlock, Search, Edit3, RefreshCw, Download, X, AlertCircle, CheckCircle
} from 'lucide-react';
import { useAuth } from '../../core/authContext';
import {
  STAGES, getAssessmentMatrix, normalizeUserRole, INDICATORS
} from '../../core/constants';
import { AssessmentRecord, ProductionStage, UserProfile } from '../../core/types';
import { fetchUsersByClass, fetchAllUsers, recordAuditLog } from '../../services/firestoreService';
import { collection, query, where, doc } from 'firebase/firestore';
import { qOnSnapshot, qSetDoc } from '../../core/firestoreQueue';
import { saveAssessmentWithBackup, fetchSheetConfig, subscribeSheetAssessments, mergeAssessments, inferAssessorCategory } from '../../core/sheetBackup'; // ✅ GUNAKAN ANTRIAN
import { db } from '../../core/firebase';
import { useToast } from '../common/Toast';
import { exportMultiSheetXLSX } from '../../utils/exportXLSX';

// Helper untuk cek jadwal penilaian
function isAssessmentOpen(sd: any, sid: ProductionStage, activeStage?: string | null) {
  const cfg = sd?.[sid] || {};
  // Tahap yang sedang aktif (currentStage dari Kelola Tahapan) dianggap dibuka guru.
  const isActive = !!activeStage && activeStage === sid;
  // Guru menyimpan 'enabled' (AssessmentScheduleModule & StageManagerModule); 'assessmentEnabled' untuk data lama.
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

// Helper untuk mengambil indikator yang tepat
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
  const allAssessments = React.useMemo(() => mergeAssessments(assessments as any[], sheetAssessments as any[]) as AssessmentRecord[], [assessments, sheetAssessments]);
  const [selectedStage, setSelectedStage] = useState<ProductionStage>('PELAKSANAAN');
  const [searchQuery, setSearchQuery] = useState('');
  const [cfgError, setCfgError] = useState<string | null>(null);
  const [stageConfig, setStageConfig] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);

  // State Draf Lokal
  const [drafts, setDrafts] = useState<Record<string, Record<string, number>>>({});
  
  // State Modal
  const [selectedStudent, setSelectedStudent] = useState<UserProfile | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const canManageAll = isGuruPengampu || isAdminRole;

  // 1. Cek apakah user bisa menilai target
  const canGradeStudent = (s: UserProfile) => {
    if (!user) return false;
    if (canManageAll) return true;
    if (s.uid === user.uid) return false;
    
    const targetRole = normalizeUserRole(s.role);
    const matrix = getAssessmentMatrix(targetRole);
    return matrix.some(r => r.roles.includes(normalizeUserRole(user.role)));
  };

  // 2. Load Data Siswa & Konfigurasi
  useEffect(() => {
    if (!activeClass) return;
    setIsLoading(true);
    
    (async () => {
      try {
        let list = await fetchUsersByClass(activeClass.id);
        if (!list || list.length === 0) {
          const all = await fetchAllUsers();
          const n = (activeClass.name || '').toLowerCase().trim();
          list = all.filter(u => u.classId === activeClass.id || (u.className || '').toLowerCase().trim() === n);
        }
        setStudents(list.filter(s => !['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(s.role)));
      } catch { setStudents([]); }
    })();

    const refConfig = doc(db, 'classes', activeClass.id, 'config', 'stageManager');
    // Cadangan: kalau Firestore tidak membalas dalam 4 detik (misalnya kuota habis), pakai jadwal dari Sheet.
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
      if (snap.exists()) { const d = snap.data(); setStageConfig(d); if (d.currentStage) setSelectedStage(d.currentStage); }
    }, (err: any) => setCfgError(String(err?.code || err?.message || err)));

    const qAssess = query(collection(db, 'assessments'), where('classId', '==', activeClass.id));
    const u2 = qOnSnapshot(qAssess, (snap: any) => {
      setAssessments(snap.docs.map((d: any) => ({ ...d.data(), id: d.id } as AssessmentRecord)));
      setIsLoading(false);
    });

    // Data dari Sheet cadangan ikut ditampilkan (aman saat kuota habis; digabung per ID, yang terbaru dipakai).
    const uSheet = subscribeSheetAssessments(activeClass.id, rows => setSheetAssessments(rows as any), () => { /* abaikan jika Sheet belum diisi */ });

    return () => { u1(); u2(); uSheet(); };
  }, [activeClass]);

  // 3. Load Draf Lokal saat Tahap berubah
  useEffect(() => {
    if (!user || !activeClass) return;
    const key = `spppt-drafts-${user.uid}-${activeClass.id}-${selectedStage}`;
    try {
      const saved = localStorage.getItem(key);
      setDrafts(saved ? JSON.parse(saved) : {});
    } catch { setDrafts({}); }
  }, [user, activeClass, selectedStage]);

  // 4. Simpan ke Draf Lokal
  const saveDraftLocally = (studentId: string, indicatorId: string, score: number) => {
    const newDrafts = { ...drafts };
    if (!newDrafts[studentId]) newDrafts[studentId] = {};
    newDrafts[studentId][indicatorId] = score;
    
    setDrafts(newDrafts);
    if (user && activeClass) {
      localStorage.setItem(`spppt-drafts-${user.uid}-${activeClass.id}-${selectedStage}`, JSON.stringify(newDrafts));
    }
  };

  // 5. Buka Modal Penilaian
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

  // 6. KIRIM FINAL (Batch Submit)
  const handleSubmitFinal = async () => {
    if (!user || !activeClass || !selectedStudent) return;
    
    const targetRole = normalizeUserRole(selectedStudent.role);
    const indicators = getIndicatorsFor(selectedStage, targetRole);
    const studentDraft = drafts[selectedStudent.uid] || {};
    
    // Validasi kelengkapan
    const isComplete = indicators.every(ind => typeof studentDraft[ind.id] === 'number');
    if (!isComplete) {
      showToast('Harap isi semua indikator sebelum mengirim!', 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      // Hitung rata-rata (Skala 1-4)
      let totalScore14 = 0;
      indicators.forEach(ind => { totalScore14 += studentDraft[ind.id]; });
      const avgScore14 = totalScore14 / indicators.length;
      const totalScore100 = avgScore14 * 25;

      const customId = `${user.uid}_${selectedStudent.uid}_${selectedStage}`;
      
      // KIRIM KE FIREBASE VIA ANTRIAN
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
        assessorType: 'REKAN', // dibaca aturan Firestore untuk izin penilaian antar-peran
        stage: selectedStage,
        scores: studentDraft, // { p1: 4, p2: 3, p3: 2 }
        totalScore: totalScore100,
        isFinal: true,
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString()
      };
      const via = await saveAssessmentWithBackup(assessmentRecord, () =>
        qSetDoc(doc(db, 'assessments', customId), assessmentRecord, { merge: true })
      );
      if (via === 'sheet') showToast('Disimpan ke cadangan, akan disinkron otomatis.', 'warning');

      // Hapus dari LocalStorage karena sudah terkirim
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

  // 7. Download Rekap (Sederhana)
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

  // 8. Cek status draf & penilaian siswa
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

  const aStatus = isAssessmentOpen(stageConfig?.stageDeadlines, selectedStage, stageConfig?.currentStage);

  return (
    <div className="space-y-6 pb-24">
      {/* HEADER */}
      <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="p-3 rounded-2xl bg-amber-500/10 text-amber-600"><Award className="w-7 h-7" /></span>
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">Penilaian 360</h2>
              <p className="text-xs text-slate-500">Isi form penilaian rekan dan tim Anda</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={handleRekap} className="px-3 py-2 rounded-xl bg-blue-500 hover:bg-blue-600 text-white font-bold text-xs flex items-center gap-1.5"><Download className="w-3.5 h-3.5" /> Rekap Excel</button>
            <button onClick={() => window.location.reload()} className="px-3 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs"><RefreshCw className="w-3.5 h-3.5" /></button>
          </div>
        </div>

        {cfgError && (
          <div className="mt-4 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
            Jadwal penilaian tidak bisa dibaca dari server ({cfgError}). Kirim pesan ini ke guru atau pengembang.
          </div>
        )}

        <div className="mt-4 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Tahapan:</span>
            {stageConfig?.currentStage && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-300">Aktif: {stageConfig.currentStage}</span>}
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-none">
            {STAGES.map(s => {
              const isA = selectedStage === s.id;
              const st = isAssessmentOpen(stageConfig?.stageDeadlines, s.id, stageConfig?.currentStage);
              return (
                <button key={s.id} onClick={() => setSelectedStage(s.id)} disabled={!st.open && !canManageAll}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition flex items-center gap-2 ${isA ? (st.open ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-white' : 'bg-rose-500 text-white') : st.open ? 'bg-white text-slate-600 border' : 'bg-slate-100 text-slate-400 opacity-60'}`}>
                  {!st.open && <Lock className="w-3 h-3" />}
                  {st.open && <Unlock className="w-3 h-3 opacity-70" />}
                  <span>{s.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* INFO DRAF LOKAL */}
      <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
        <div>
          <p className="text-xs font-bold text-blue-900">Sistem Draf Lokal Aktif</p>
          <p className="text-[11px] text-blue-800 mt-1">Pilihan nilai Anda tersimpan otomatis di perangkat ini. Tekan <strong>Kirim Final</strong> pada modal penilaian untuk mengirimkannya ke server.</p>
        </div>
      </div>

      {/* SEARCH */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
          <input type="text" placeholder="Cari nama siswa atau peran..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold" />
        </div>
      </div>

      {/* LIST SISWA */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {filtered.map(s => {
          const status = getStudentStatus(s.uid);
          const isGradable = canGradeStudent(s);

          return (
            <div key={s.uid} className={`p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-3 ${!isGradable ? 'opacity-60' : ''}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{s.displayName}</p>
                  <p className="text-[10px] text-slate-500">{s.role} • {s.divisionName || '-'}</p>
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

      {/* MODAL PENILAIAN */}
      {isModalOpen && selectedStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/70 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-lg bg-slate-50 rounded-3xl shadow-2xl my-auto max-h-[90vh] flex flex-col overflow-hidden">
            
            {/* Header Modal */}
            <div className="p-5 bg-white border-b border-slate-200 flex justify-between items-center shrink-0">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">Penilaian: {selectedStudent.displayName}</h3>
                <p className="text-[11px] text-slate-500">{selectedStudent.role} • {STAGES.find(x => x.id === selectedStage)?.name}</p>
              </div>
              <button onClick={() => setIsModalOpen(false)} className="p-2 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            {/* Body Modal (Form Indikator) */}
            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {getIndicatorsFor(selectedStage, selectedStudent.role).map((ind, idx) => {
                const studentDraft = drafts[selectedStudent.uid] || {};
                return (
                  <div key={ind.id} className="p-4 rounded-xl border border-slate-200 bg-white">
                    <p className="text-sm font-bold text-slate-800 mb-3">{idx + 1}. {ind.text}</p>
                    <div className="flex gap-2">
                      {[1, 2, 3, 4].map(score => (
                        <button
                          key={score}
                          onClick={() => saveDraftLocally(selectedStudent.uid, ind.id, score)}
                          className={`flex-1 py-3 rounded-lg font-bold text-sm transition ${
                            studentDraft[ind.id] === score
                              ? 'bg-amber-500 text-white shadow-md'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {score}
                        </button>
                      ))}
                    </div>
                    <div className="flex justify-between text-[10px] text-slate-500 mt-1 px-1">
                      <span>Perlu Bimbingan</span>
                      <span>Sangat Baik</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer Modal (Tombol Kirim) */}
            <div className="p-4 bg-white border-t border-slate-200 shrink-0">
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
