import React, { useState, useEffect } from 'react';
import {
  KeyRound, Lock, Eye, EyeOff, CheckCircle2, AlertTriangle, X, RefreshCw, LogIn,
} from 'lucide-react';
import { verifyPasswordResetCode, confirmPasswordReset } from 'firebase/auth';
import { auth } from '../../core/firebase';
import { useAuth } from '../../core/authContext';
import { useToast } from '../common/Toast';

interface ResetPasswordModalProps {
  oobCode: string;
  onClose: () => void;
}

export const ResetPasswordModal: React.FC<ResetPasswordModalProps> = ({ oobCode, onClose }) => {
  const { loginWithEmail } = useAuth();
  const { showToast } = useToast();

  const [verifying, setVerifying] = useState(true);
  const [verifiedEmail, setVerifiedEmail] = useState<string>('');
  const [verifyError, setVerifyError] = useState<string>('');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [completed, setCompleted] = useState(false);
  const [loggingInAfterReset, setLoggingInAfterReset] = useState(false);

  useEffect(() => {
    let active = true;
    setVerifying(true);
    setVerifyError('');

    verifyPasswordResetCode(auth, oobCode)
      .then((email) => {
        if (!active) return;
        setVerifiedEmail(email);
        setVerifying(false);
      })
      .catch((err: any) => {
        if (!active) return;
        const code = err?.code || '';
        let msg = 'Tautan reset kata sandi tidak valid atau sudah kedaluwarsa.';
        if (code === 'auth/expired-action-code') {
          msg = 'Tautan reset kata sandi sudah kedaluwarsa. Silakan ajukan reset ulang dari menu "Lupa Password?".';
        } else if (code === 'auth/invalid-action-code') {
          msg = 'Tautan reset kata sandi sudah pernah digunakan atau tidak valid. Silakan minta tautan baru.';
        }
        setVerifyError(msg);
        setVerifying(false);
      });

    return () => { active = false; };
  }, [oobCode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');

    const cleanPwd = newPassword.replace(/[\u200B-\u200D\uFEFF\r\n]/g, '');
    if (cleanPwd.length < 6) {
      setSubmitError('Kata sandi baru minimal 6 karakter.');
      return;
    }
    if (cleanPwd !== confirmPassword.replace(/[\u200B-\u200D\uFEFF\r\n]/g, '')) {
      setSubmitError('Konfirmasi kata sandi baru tidak cocok.');
      return;
    }

    setSubmitting(true);
    try {
      await confirmPasswordReset(auth, oobCode, cleanPwd);
      setCompleted(true);
      showToast('Kata sandi berhasil diperbarui! Mengarahkan masuk...', 'success');

      if (verifiedEmail) {
        setLoggingInAfterReset(true);
        const loginRes = await loginWithEmail(verifiedEmail, cleanPwd, { rememberMe: true });
        setLoggingInAfterReset(false);
        if (loginRes.ok) {
          try { sessionStorage.setItem('spppt-just-logged-in', '1'); } catch { /* ignore */ }
          onClose();
          return;
        }
      }
    } catch (err: any) {
      const code = err?.code || '';
      let msg = 'Gagal memperbarui kata sandi.';
      if (code === 'auth/weak-password') {
        msg = 'Kata sandi terlalu lemah. Gunakan minimal 6 karakter.';
      } else if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
        msg = 'Tautan reset sudah kedaluwarsa atau pernah dipakai. Ajukan tautan reset baru.';
      } else if (err?.message) {
        msg = err.message;
      }
      setSubmitError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
      setLoggingInAfterReset(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-6 bg-slate-950/85 backdrop-blur-sm overflow-y-auto">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden my-auto">
        <div className="p-5 bg-gradient-to-r from-amber-500 to-orange-600 text-white">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="p-2 rounded-xl bg-white/20 backdrop-blur-sm">
                <KeyRound className="w-5 h-5" />
              </span>
              <div>
                <h2 className="text-base font-black">Buat Kata Sandi Baru</h2>
                <p className="text-[11px] opacity-90">Pemulihan Akun SP-PPT</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/20 transition"
              title="Tutup"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {verifying ? (
            <div className="py-8 text-center">
              <RefreshCw className="w-8 h-8 mx-auto mb-3 animate-spin text-amber-500" />
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Memverifikasi tautan reset kata sandi...
              </p>
            </div>
          ) : verifyError ? (
            <>
              <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <p className="text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
                  {verifyError}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-bold text-xs"
              >
                Kembali ke Halaman Login
              </button>
            </>
          ) : completed ? (
            <>
              <div className="text-center py-3">
                <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-500/20 border-2 border-emerald-300 mb-3">
                  <CheckCircle2 className="w-7 h-7 text-emerald-600 dark:text-emerald-400" />
                </div>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Kata Sandi Berhasil Diubah!
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                  Akun <strong className="font-mono">{verifiedEmail}</strong> sudah siap digunakan dengan kata sandi baru Anda.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={loggingInAfterReset}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 transition"
              >
                <LogIn className="w-4 h-4" />
                {loggingInAfterReset ? 'Sedang masuk...' : 'Lanjut ke Halaman Login'}
              </button>
            </>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <p className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Akun</p>
                <p className="text-xs font-mono font-bold text-slate-900 dark:text-white break-all mt-0.5">
                  {verifiedEmail}
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Kata Sandi Baru (min. 6 karakter)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
                  <input
                    type={showPwd ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => { setNewPassword(e.target.value); setSubmitError(''); }}
                    placeholder="Ketik kata sandi baru"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd(!showPwd)}
                    className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                  >
                    {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Ulangi Kata Sandi Baru
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
                  <input
                    type={showPwd ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => { setConfirmPassword(e.target.value); setSubmitError(''); }}
                    placeholder="Ketik ulang kata sandi baru"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
                  />
                </div>
              </div>

              {submitError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-rose-900 dark:text-rose-200">{submitError}</p>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white font-bold text-xs shadow-md transition disabled:opacity-50"
              >
                {submitting ? 'Menyimpan Kata Sandi...' : 'Simpan Kata Sandi Baru & Masuk'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
