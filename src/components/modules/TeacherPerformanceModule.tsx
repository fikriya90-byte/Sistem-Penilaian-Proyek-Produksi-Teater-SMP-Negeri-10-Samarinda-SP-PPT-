// src/components/modules/TeacherPerformanceModule.tsx
import React, { useEffect, useState } from 'react';
import { doc } from 'firebase/firestore';
import { Crown, Save, Info, CheckCircle2 } from 'lucide-react';
import { db } from '../../core/firebase';
import { qSetDoc, qOnSnapshot } from '../../core/firestoreQueue';
import { useAuth } from '../../core/authContext';
import { useToast } from '../common/Toast';
import { recordAuditLog } from '../../services/firestoreService';
import { FINAL_WEIGHTS } from '../../services/autoScoreService';
import { saveInputDraft, loadInputDraft, clearInputDraft, sanitizeNumberInRange } from '../../core/draftStore';

export const TeacherPerformanceModule: React.FC = () => {
  const { user, activeClass, isGuruPengampu, isAdminRole } = useAuth();
  const { showToast } = useToast();
  const canEdit = !!(isGuruPengampu || isAdminRole);

  const [score, setScore] = useState('');
  const [comment, setComment] = useState('');
  const [savedAt, setSavedAt] = useState('');
  const [savedBy, setSavedBy] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!activeClass) return;
    const ref = doc(db, 'classes', activeClass.id, 'config', 'stageManager');
    const unsub = qOnSnapshot(ref, (snap: any) => {
      const d = snap.exists() ? snap.data() : {};
      if (d.overallPerformanceScore != null) {
        setScore(String(d.overallPerformanceScore));
      } else {
        const draft = loadInputDraft<any>('teacher-perf-' + activeClass.id);
        if (draft?.data?.score != null) setScore(String(draft.data.score));
      }
      if (d.performanceComment) {
        setComment(d.performanceComment);
      } else {
        const draft = loadInputDraft<any>('teacher-perf-' + activeClass.id);
        if (draft?.data?.comment) setComment(draft.data.comment);
      }
      setSavedAt(d.performanceUpdatedAt || '');
      setSavedBy(d.performanceUpdatedBy || '');
      setLoaded(true);
    });
    return () => unsub();
  }, [activeClass]);

  // Simpan draft lokal saat guru menginput
  useEffect(() => {
    if (!activeClass || !canEdit) return;
    if (score || comment) {
      saveInputDraft('teacher-perf-' + activeClass.id, { score, comment });
    }
  }, [score, comment, activeClass?.id, canEdit]);

  if (!activeClass) {
    return <div className="p-8 text-center text-slate-500">Pilih kelas terlebih dahulu.</div>;
  }

  const numeric = score.trim() === '' ? NaN : Number(score);
  const valid = Number.isFinite(numeric) && numeric >= 0 && numeric <= 100;
  const score14 = valid ? numeric / 25 : null;
  const maxContribution = (4 * FINAL_WEIGHTS.PERTUNJUKAN_GURU) / 100;
  const contribution = score14 !== null ? (score14 * FINAL_WEIGHTS.PERTUNJUKAN_GURU) / 100 : null;

  const handleSave = async () => {
    if (!user || !canEdit) return;
    if (!valid) {
      showToast('Nilai pertunjukan harus angka 0–100.', 'warning');
      return;
    }
    setSaving(true);
    const now = new Date().toISOString();
    try {
      await qSetDoc(
        doc(db, 'classes', activeClass.id, 'config', 'stageManager'),
        {
          overallPerformanceScore: numeric,
          performanceComment: comment.trim(),
          performanceUpdatedAt: now,
          performanceUpdatedBy: user.displayName,
          updatedAt: now,
        },
        { merge: true }
      );
      await recordAuditLog({
        userId: user.uid,
        userName: user.displayName,
        role: user.role,
        action: 'ASSESS',
        targetType: 'PerformanceGrade',
        targetId: activeClass.id,
        details: `Nilai pertunjukan guru: ${numeric}/100 (berlaku untuk semua siswa)`,
      });
      setSavedAt(now);
      setSavedBy(user.displayName);
      if (activeClass) clearInputDraft('teacher-perf-' + activeClass.id);
      showToast('Nilai pertunjukan disimpan dan berlaku untuk semua siswa.', 'success');
    } catch (err: any) {
      showToast('Gagal menyimpan: ' + (err?.message || 'Unknown'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl mx-auto pb-24">
      <div className="p-6 rounded-3xl bg-gradient-to-r from-amber-900 via-orange-900 to-slate-900 text-white shadow-xl">
        <div className="flex items-center gap-3">
          <span className="p-3 rounded-2xl bg-amber-500/20 text-amber-300 border border-amber-500/30">
            <Crown className="w-7 h-7" />
          </span>
          <div>
            <h2 className="text-xl font-black">Penilaian Pertunjukan (Guru)</h2>
            <p className="text-xs text-slate-300">Satu nilai untuk seluruh pertunjukan, berlaku untuk semua siswa</p>
          </div>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <p>
          Bobot nilai ini <strong>{FINAL_WEIGHTS.PERTUNJUKAN_GURU}%</strong> dari nilai akhir.
          Kontribusi maksimal ke nilai akhir: <strong>{maxContribution.toFixed(2)}</strong> dari 4,00.
          Nilai tidak akan dirilis sebelum Anda menutup periode produksi.
        </p>
      </div>

      <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-4">
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
            Nilai Pertunjukan (0–100) {canEdit && <span className="text-rose-500">*</span>}
          </label>
          <input
            type="number"
            min={0}
            max={100}
            step="0.5"
            value={score}
            disabled={!canEdit}
            onChange={e => {
              const raw = e.target.value;
              if (raw === '') {
                setScore('');
                return;
              }
              const num = Number(raw.replace(',', '.'));
              if (!Number.isFinite(num)) return;
              setScore(String(sanitizeNumberInRange(num, 0, 100)));
            }}
            className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-lg font-black text-slate-900 dark:text-white disabled:opacity-60"
          />
          {score.trim() !== '' && !valid && (
            <p className="text-[11px] text-rose-600 mt-1">Masukkan angka antara 0 dan 100.</p>
          )}
          {valid && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Skala 1–4: {score14!.toFixed(2)} · Kontribusi: {contribution!.toFixed(2)} dari {maxContribution.toFixed(2)}
            </p>
          )}
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Catatan Guru</label>
          <textarea
            rows={4}
            value={comment}
            disabled={!canEdit}
            onChange={e => setComment(e.target.value)}
            placeholder="Catatan umum pementasan: kekuatan, kendala, dan saran perbaikan"
            className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-white disabled:opacity-60"
          />
        </div>

        {loaded && savedAt && (
          <p className="text-[11px] text-slate-500 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            Terakhir disimpan {new Date(savedAt).toLocaleString('id-ID')} oleh {savedBy || '-'}
          </p>
        )}

        {canEdit ? (
          <button
            onClick={handleSave}
            disabled={saving || !valid}
            className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Menyimpan...' : 'Simpan Nilai Pertunjukan'}
          </button>
        ) : (
          <p className="text-xs text-slate-500 text-center">Hanya Guru Pengampu yang dapat mengubah nilai ini.</p>
        )}
      </div>
    </div>
  );
};
