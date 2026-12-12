import React, { useState, useEffect, useMemo } from 'react';
import {
  Eye, EyeOff, Lock, LogIn, Mail, ShieldCheck, UserPlus, X, AlertCircle, Phone, CheckCircle2, WifiOff, Send,
} from 'lucide-react';
import { useAuth, LoginTabType } from '../../core/authContext';
import { auth } from '../../core/firebase';
import { sendPasswordResetEmail } from 'firebase/auth';
import { APP_CONFIG } from '../../core/constants';
import { UserRole } from '../../core/types';
import { useToast } from '../common/Toast';
import { ForgotPasswordModal } from './ForgotPasswordModal';
import { useOnlineStatus } from '../../hooks/usePWA';
import {
  saveInputDraft,
  loadInputDraft,
  clearInputDraft,
  sanitizeClassCode,
  sanitizePhoneNumber,
  normalizeClassCode,
} from '../../core/draftStore';

type LoginTab = LoginTabType;

// ============ DAFTAR ROLE UNTUK REGISTRASI SISWA ============
const STUDENT_ROLE_GROUPS: { label: string; roles: { value: UserRole; label: string }[] }[] = [
  {
    label: 'Pengurus Inti',
    roles: [
      { value: 'Pimpinan Produksi', label: 'Pimpinan Produksi' },
      { value: 'Sekretaris', label: 'Sekretaris' },
      { value: 'Bendahara', label: 'Bendahara' },
    ],
  },
  {
    label: 'Pemeran & Penyutradaraan',
    roles: [
      { value: 'Sutradara', label: 'Sutradara' },
      { value: 'Asisten Sutradara', label: 'Asisten Sutradara' },
      { value: 'Pemeran', label: 'Pemeran (Aktor / Aktris)' },
    ],
  },
  {
    label: 'Koordinator Divisi',
    roles: [
      { value: 'Koordinator Perlengkapan', label: 'Koordinator Perlengkapan' },
      { value: 'Koordinator Publikasi', label: 'Koordinator Publikasi & Dokumentasi' },
      { value: 'Koordinator Tata Panggung', label: 'Koordinator Tata Panggung' },
      { value: 'Koordinator Tata Rias', label: 'Koordinator Tata Rias' },
      { value: 'Koordinator Tata Busana', label: 'Koordinator Tata Busana' },
      { value: 'Koordinator Tata Musik', label: 'Koordinator Tata Musik & Suara' },
    ],
  },
  {
    label: 'Anggota Divisi',
    roles: [
      { value: 'Anggota Perlengkapan', label: 'Anggota Perlengkapan' },
      { value: 'Anggota Publikasi', label: 'Anggota Publikasi & Dokumentasi' },
      { value: 'Anggota Tata Panggung', label: 'Anggota Tata Panggung' },
      { value: 'Anggota Tata Rias', label: 'Anggota Tata Rias' },
      { value: 'Anggota Tata Busana', label: 'Anggota Tata Busana' },
      { value: 'Anggota Tata Musik', label: 'Anggota Tata Musik & Suara' },
    ],
  },
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const LoginModal: React.FC = () => {
  const { loginWithEmail, registerUser, classes } = useAuth();
  const { showToast } = useToast();
  const isOnline = useOnlineStatus();

  const [activeTab, setActiveTab] = useState<LoginTab>('siswa');
  const [isRegistering, setIsRegistering] = useState(false);
  const [isForgotPasswordOpen, setIsForgotPasswordOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showRegPassword, setShowRegPassword] = useState(false);

  // Login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Register state
  const [regClassCode, setRegClassCode] = useState('');
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [regRole, setRegRole] = useState<UserRole>('Pemeran');
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Restore draft pendaftaran jika ada
  useEffect(() => {
    const draft = loadInputDraft<any>('register-student');
    if (draft?.data) {
      if (draft.data.regClassCode) setRegClassCode(draft.data.regClassCode);
      if (draft.data.regName) setRegName(draft.data.regName);
      if (draft.data.regEmail) setRegEmail(draft.data.regEmail);
      if (draft.data.regPhone) setRegPhone(draft.data.regPhone);
      if (draft.data.regRole) setRegRole(draft.data.regRole);
    }
  }, []);

  // Simpan draft pendaftaran otomatis saat mengetik
  useEffect(() => {
    if (regClassCode || regName || regEmail || regPhone) {
      saveInputDraft('register-student', {
        regClassCode,
        regName,
        regEmail,
        regPhone,
        regRole,
      });
    }
  }, [regClassCode, regName, regEmail, regPhone, regRole]);

  // Role mismatch
  const [roleMismatch, setRoleMismatch] = useState<{
    loggedInAs: string;
    targetTab: LoginTab;
    targetLabel: string;
  } | null>(null);

  // Pratinjau pencocokan kode kelas secara langsung (dari kelas yang sudah dimuat)
  const matchedClass = useMemo(() => {
    const norm = normalizeClassCode(regClassCode);
    if (!norm || classes.length === 0) return null;
    return classes.find(c => normalizeClassCode(c.code) === norm) || null;
  }, [regClassCode, classes]);

  const [directResetSuccess, setDirectResetSuccess] = useState<string | null>(null);
  const [sendingDirectReset, setSendingDirectReset] = useState(false);

  const handleDirectSendReset = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      showToast('Masukkan alamat email terlebih dahulu.', 'warning');
      return;
    }
    setSendingDirectReset(true);
    setDirectResetSuccess(null);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setDirectResetSuccess(`Link reset password resmi telah dikirim ke ${cleanEmail}. Buka aplikasi Gmail / Inbox Anda, klik tautan "Reset Password", buat kata sandi baru (minimal 6 karakter), lalu masuk kembali.`);
      setLoginError(null);
      showToast(`Link reset telah dikirim ke ${cleanEmail}`, 'success');
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/user-not-found') {
        showToast('Email ini belum terdaftar di sistem.', 'error');
      } else if (code === 'auth/too-many-requests') {
        showToast('Terlalu banyak permintaan reset. Silakan tunggu beberapa menit.', 'warning');
      } else {
        showToast('Gagal mengirim link reset: ' + (err?.message || 'Error'), 'error');
      }
    } finally {
      setSendingDirectReset(false);
    }
  };

  const handleTabChange = (tab: LoginTab) => {
    setActiveTab(tab);
    setEmail('');
    setPassword('');
    setShowPassword(false);
    setRoleMismatch(null);
    setLoginError(null);
    setDirectResetSuccess(null);
  };

  const handleSwitchToSuggestedTab = (targetTab: LoginTab) => {
    setActiveTab(targetTab);
    setRoleMismatch(null);
    setLoginError(null);
  };

  // ==========================================
  // LOGIN
  // ==========================================
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setRoleMismatch(null);

    if (!isOnline) {
      const msg = 'Perangkat sedang offline. Sambungkan internet untuk login.';
      setLoginError(msg);
      showToast(msg, 'warning');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      const msg = 'Harap masukkan Email.';
      setLoginError(msg);
      showToast(msg, 'warning');
      return;
    }
    if (!EMAIL_REGEX.test(cleanEmail)) {
      const msg = 'Format email tidak valid. Contoh: nama@gmail.com';
      setLoginError(msg);
      showToast(msg, 'warning');
      return;
    }
    if (!password) {
      const msg = 'Harap masukkan Kata Sandi.';
      setLoginError(msg);
      showToast(msg, 'warning');
      return;
    }

    setSubmitting(true);
    const res = await loginWithEmail(cleanEmail, password, {
      expectedTab: activeTab,
      rememberMe,
    });
    setSubmitting(false);

    if (!res.ok) {
      if (res.roleMismatch) {
        setRoleMismatch(res.roleMismatch);
        showToast(res.message || `Akun ini terdaftar sebagai ${res.roleMismatch.loggedInAs}.`, 'warning');
      } else if (res.needsProfileCompletion) {
        setRegEmail(res.needsProfileCompletion.email);
        if (res.needsProfileCompletion.displayName && !regName) {
          setRegName(res.needsProfileCompletion.displayName);
        }
        setRegPassword(password);
        setRegConfirmPassword(password);
        setRegisterError(null);
        setIsRegistering(true);
        showToast('Akun login valid! Lengkapi Kode Kelas & Profil untuk menyelesaikan pendaftaran.', 'info');
      } else {
        const msg = res.message || 'Login gagal.';
        setLoginError(msg);
        showToast(msg, 'error');
      }
      return;
    }

    // Set flag agar modal konfirmasi muncul di dashboard
    try { sessionStorage.setItem('spppt-just-logged-in', '1'); } catch { /* ignore */ }
    showToast('Login berhasil! Selamat datang di SP-PPT.', 'success');
  };

  // ==========================================
  // REGISTER
  // ==========================================
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegisterError(null);

    if (!isOnline) {
      const msg = 'Perangkat sedang offline. Sambungkan internet untuk mendaftar.';
      setRegisterError(msg);
      showToast(msg, 'warning');
      return;
    }

    if (!regClassCode.trim()) {
      const msg = 'Harap isi Kode Kelas.';
      setRegisterError(msg);
      showToast(msg, 'warning');
      return;
    }
    if (regName.trim().length < 2) {
      const msg = 'Nama lengkap minimal 2 karakter.';
      setRegisterError(msg);
      showToast(msg, 'warning');
      return;
    }
    const cleanEmail = regEmail.trim().toLowerCase();
    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      const msg = 'Format email tidak valid. Contoh: nama@gmail.com';
      setRegisterError(msg);
      showToast(msg, 'warning');
      return;
    }

    const cleanPhone = regPhone.replace(/\D/g, '');
    if (!regPhone.trim()) {
      const msg = 'Nomor WhatsApp wajib diisi untuk komunikasi koordinasi produksi.';
      setRegisterError(msg);
      showToast(msg, 'warning');
      return;
    }
    if (cleanPhone.length < 9 || cleanPhone.length > 15) {
      const msg = 'Nomor WhatsApp tidak valid (9-15 digit). Contoh: 08123456789';
      setRegisterError(msg);
      showToast(msg, 'warning');
      return;
    }

    if (regPassword.length < 6) {
      const msg = 'Kata sandi minimal 6 karakter.';
      setRegisterError(msg);
      showToast(msg, 'warning');
      return;
    }
    if (regPassword !== regConfirmPassword) {
      const msg = 'Konfirmasi kata sandi tidak cocok!';
      setRegisterError(msg);
      showToast(msg, 'error');
      return;
    }

    setSubmitting(true);
    const result = await registerUser({
      classCode: regClassCode,
      displayName: regName.trim(),
      email: cleanEmail,
      phone: cleanPhone,
      pass: regPassword,
      role: regRole,
      isTeacherRegistration: false,
    });
    setSubmitting(false);

    if (result.success) {
      showToast(result.message, 'success');
      clearInputDraft('register-student');
      setIsRegistering(false);
      setRegisterError(null);
      setRegClassCode('');
      setRegName('');
      setRegEmail('');
      setRegPhone('');
      setRegPassword('');
      setRegConfirmPassword('');
      setRegRole('Pemeran');
    } else {
      setRegisterError(result.message);
      showToast(result.message, 'error');
    }
  };

  const tabConfig = {
    siswa: { label: 'Siswa', title: 'Email Siswa', activeClass: 'bg-white text-slate-900 shadow-sm' },
    guru: { label: 'Guru', title: 'Email Guru', activeClass: 'bg-white text-amber-800 shadow-sm' },
    admin: { label: 'Admin', title: 'Email Administrator', activeClass: 'bg-white text-blue-800 shadow-sm' },
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 overflow-y-auto bg-slate-950/75 backdrop-blur-sm"
        style={{
          backgroundImage: `radial-gradient(circle at center, rgba(15, 23, 42, 0.58), rgba(10, 15, 30, 0.88)), url(${APP_CONFIG.bgMotif})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }}
      >
        <div className="w-full max-w-lg bg-white/95 dark:bg-slate-900/95 rounded-3xl shadow-2xl border border-amber-200/60 dark:border-amber-500/30 overflow-hidden my-auto backdrop-blur-xl">
          {/* HEADER */}
          <div className="p-6 bg-gradient-to-b from-amber-500/15 via-amber-500/5 to-transparent border-b border-slate-200/70 dark:border-slate-700/70 text-center">
            <div className="flex items-center justify-center gap-3 mb-3">
              <img src={APP_CONFIG.logoSchool} alt="Logo SMPN 10" className="w-14 h-14 object-contain drop-shadow-md" />
              <img src={APP_CONFIG.logoMapel} alt="Logo Seni Budaya" className="w-14 h-14 object-contain drop-shadow-md" />
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight font-display">
              SP-PPT SAMARINDA
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 font-semibold mt-1">
              Sistem Penilaian & Manajemen Proyek Produksi Teater Kelas IX
            </p>
            <p className="text-[11px] text-amber-700 dark:text-amber-400 font-bold mt-0.5 tabular-nums">
              SMP Negeri 10 Samarinda • T.A. 2025/2026
            </p>
          </div>

          {!isOnline && (
            <div className="mx-6 mt-4 p-3 rounded-2xl bg-amber-50 border border-amber-300 flex items-center gap-2.5 text-xs text-amber-900">
              <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Koneksi internet terputus. Sambungkan jaringan untuk login atau mendaftar akun baru.</span>
            </div>
          )}

          {/* TAB SWITCHER */}
          {!isRegistering && (
            <div className="grid grid-cols-3 p-1.5 m-4 bg-slate-100 rounded-2xl text-xs font-bold text-slate-600">
              <button type="button" onClick={() => handleTabChange('siswa')}
                className={`py-2 rounded-xl transition ${activeTab === 'siswa' ? tabConfig.siswa.activeClass : 'hover:text-slate-900'}`}>
                {tabConfig.siswa.label}
              </button>
              <button type="button" onClick={() => handleTabChange('guru')}
                className={`py-2 rounded-xl transition ${activeTab === 'guru' ? tabConfig.guru.activeClass : 'hover:text-slate-900'}`}>
                {tabConfig.guru.label}
              </button>
              <button type="button" onClick={() => handleTabChange('admin')}
                className={`py-2 rounded-xl transition ${activeTab === 'admin' ? tabConfig.admin.activeClass : 'hover:text-slate-900'}`}>
                {tabConfig.admin.label}
              </button>
            </div>
          )}

          {/* BODY */}
          <div className="p-6 pt-2">
            {!isRegistering ? (
              /* ============================ LOGIN FORM ============================ */
              <form onSubmit={handleLogin} className="space-y-4" autoComplete="off">
                {roleMismatch && (
                  <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                    <div className="flex-1 text-xs text-rose-900">
                      <p className="font-extrabold">Role tidak cocok dengan tab login</p>
                      <p className="mt-1 leading-relaxed">
                        Akun <strong>{email}</strong> terdaftar sebagai <strong>{roleMismatch.loggedInAs}</strong>.
                        Silakan gunakan tab <strong>{roleMismatch.targetLabel}</strong> untuk masuk.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleSwitchToSuggestedTab(roleMismatch.targetTab)}
                        className="mt-2 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px]"
                      >
                        Ganti ke Tab {roleMismatch.targetLabel}
                      </button>
                    </div>
                    <button type="button" onClick={() => setRoleMismatch(null)}
                      className="p-1 text-rose-400 hover:text-rose-600">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {directResetSuccess && (
                  <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-2">
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <p className="flex-1 font-semibold leading-relaxed">{directResetSuccess}</p>
                      <button type="button" onClick={() => setDirectResetSuccess(null)} className="text-emerald-500 hover:text-emerald-700">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {loginError && (
                  <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 space-y-2.5">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <p className="flex-1 text-xs text-rose-900 font-semibold leading-relaxed">{loginError}</p>
                      <button type="button" onClick={() => setLoginError(null)} className="text-rose-400 hover:text-rose-600">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {email.trim() && (
                      <button
                        type="button"
                        onClick={handleDirectSendReset}
                        disabled={sendingDirectReset}
                        className="w-full py-2 px-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition shadow-sm disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {sendingDirectReset ? 'Mengirim link reset...' : `Kirim Link Reset Password ke ${email.trim()}`}
                      </button>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {tabConfig[activeTab].title}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 absolute left-3.5 top-3.5 text-slate-400" />
                    <input type="email" required name="spppt_email_field" autoComplete="email"
                      value={email} onChange={(e) => { setEmail(e.target.value); setRoleMismatch(null); setLoginError(null); }}
                      placeholder="Ketik email Anda"
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500" />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-bold text-slate-700">Kata Sandi</label>
                    <button type="button"
                      onClick={() => setIsForgotPasswordOpen(true)}
                      className="text-[11px] font-semibold text-amber-600 hover:text-amber-700 hover:underline">
                      Lupa Password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 absolute left-3.5 top-3.5 text-slate-400" />
                    <input type={showPassword ? 'text' : 'password'} required name="spppt_password_field"
                      autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setLoginError(null); }}
                      placeholder="Ketik kata sandi Anda"
                      className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500" />
                    <button type="button" onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3.5 top-3 text-slate-400 hover:text-slate-600"
                      title={showPassword ? 'Sembunyikan sandi' : 'Lihat sandi'}>
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-600">
                  <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)}
                    className="rounded border-slate-300 text-amber-500 focus:ring-amber-400" />
                  <span>Ingat saya di perangkat ini</span>
                </label>

                <button type="submit" disabled={submitting}
                  className={`w-full py-3 px-4 rounded-xl font-bold text-sm shadow-md transition flex items-center justify-center gap-2 disabled:opacity-50 ${
                    activeTab === 'admin'
                      ? 'bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white'
                      : 'bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-slate-950'
                  }`}>
                  <LogIn className="w-4 h-4" />
                  <span>
                    {submitting ? 'Memproses...' : `Masuk Sebagai ${
                      activeTab === 'siswa' ? 'Siswa' : activeTab === 'guru' ? 'Guru' : 'Administrator'
                    }`}
                  </span>
                </button>

                {activeTab !== 'admin' && (
                  <div className="text-center pt-2 border-t border-slate-100">
                    <p className="text-xs text-slate-500">
                      Belum memiliki akun?{' '}
                      <button type="button"
                        onClick={() => { setIsRegistering(true); setLoginError(null); setRoleMismatch(null); }}
                        className="font-bold text-amber-600 hover:text-amber-700">
                        Daftar Siswa
                      </button>
                    </p>
                    <p className="text-[10px] text-slate-400 mt-1">
                      Akun Guru dibuat oleh Administrator melalui panel sistem.
                    </p>
                  </div>
                )}

                {activeTab === 'admin' && (
                  <div className="text-center pt-2 border-t border-slate-100">
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Akun Administrator dibuat manual oleh pihak sekolah.
                      <br />
                      Hubungi pengelola sistem jika membutuhkan akses.
                    </p>
                  </div>
                )}
              </form>
            ) : (
              /* ============================ REGISTER FORM ============================ */
              <form onSubmit={handleRegister} className="space-y-3" autoComplete="off">
                <div className="flex items-center justify-between pb-1 border-b border-slate-100">
                  <span className="font-extrabold text-sm text-slate-800 flex items-center gap-1.5">
                    <UserPlus className="w-4 h-4 text-amber-500" />
                    Registrasi Siswa Baru
                  </span>
                  <div className="flex items-center gap-2">
                    {(regName || regEmail || regClassCode) && (
                      <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                        ✓ Draft tersimpan
                      </span>
                    )}
                    <button type="button" onClick={() => { setIsRegistering(false); setRegisterError(null); }}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-800">
                      Kembali ke Login
                    </button>
                  </div>
                </div>

                {registerError && (
                  <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <p className="flex-1 text-xs text-rose-900 font-semibold leading-relaxed">{registerError}</p>
                    <button type="button" onClick={() => setRegisterError(null)} className="text-rose-400 hover:text-rose-600">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                    Kode Kelas Resmi <span className="text-rose-500">*</span>
                  </label>
                  <input type="text" required autoComplete="off" value={regClassCode}
                    onChange={(e) => { setRegClassCode(sanitizeClassCode(e.target.value)); setRegisterError(null); }}
                    placeholder="Contoh: IX-PATWQ3P7 atau IXA-4927"
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs font-semibold text-slate-800 uppercase ${
                      matchedClass ? 'border-emerald-400 bg-emerald-50/40' : 'border-slate-200'
                    }`} />
                  {matchedClass ? (
                    <p className="text-[10px] text-emerald-700 font-bold mt-0.5 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Kelas ditemukan: {matchedClass.name}
                    </p>
                  ) : (
                    <p className="text-[10px] text-slate-400 mt-0.5">Dapatkan kode kelas resmi dari guru seni teater Anda.</p>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                    Nama Lengkap <span className="text-rose-500">*</span>
                  </label>
                  <input type="text" required autoComplete="off" value={regName}
                    onChange={(e) => { setRegName(e.target.value); setRegisterError(null); }}
                    placeholder="Ketik nama lengkap Anda"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                      Email <span className="text-rose-500">*</span>
                    </label>
                    <input type="email" required autoComplete="off" value={regEmail}
                      onChange={(e) => { setRegEmail(e.target.value.replace(/\s+/g, '').toLowerCase()); setRegisterError(null); }}
                      placeholder="Ketik email Anda"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                      No. WhatsApp <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <Phone className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                      <input type="tel" required autoComplete="off" value={regPhone}
                        onChange={(e) => { setRegPhone(sanitizePhoneNumber(e.target.value)); setRegisterError(null); }}
                        placeholder="0812xxxxxxx"
                        className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800" />
                    </div>
                    <p className="text-[10px] text-slate-400 mt-0.5">Wajib 9–15 digit untuk koordinasi.</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                      Kata Sandi <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input type={showRegPassword ? 'text' : 'password'} required autoComplete="new-password" value={regPassword}
                        onChange={(e) => { setRegPassword(e.target.value); setRegisterError(null); }} placeholder="Min 6 karakter"
                        className="w-full pl-3.5 pr-9 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800" />
                      <button type="button" onClick={() => setShowRegPassword(!showRegPassword)}
                        className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600"
                        title={showRegPassword ? 'Sembunyikan sandi' : 'Lihat sandi'}>
                        {showRegPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    {regPassword.length > 0 && regPassword.length < 6 && (
                      <p className="text-[10px] text-rose-600 mt-0.5">Minimal 6 karakter.</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                      Ulangi Sandi <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input type={showRegPassword ? 'text' : 'password'} required autoComplete="new-password" value={regConfirmPassword}
                        onChange={(e) => { setRegConfirmPassword(e.target.value); setRegisterError(null); }} placeholder="Ketik ulang sandi"
                        className="w-full pl-3.5 pr-9 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800" />
                      <button type="button" onClick={() => setShowRegPassword(!showRegPassword)}
                        className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600"
                        title={showRegPassword ? 'Sembunyikan sandi' : 'Lihat sandi'}>
                        {showRegPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    {regConfirmPassword.length > 0 && regPassword !== regConfirmPassword && (
                      <p className="text-[10px] text-rose-600 mt-0.5">Konfirmasi sandi belum cocok.</p>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                    Pilih Peran / Jabatan dalam Produksi <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={regRole}
                    onChange={(e) => setRegRole(e.target.value as UserRole)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 bg-white"
                  >
                    {STUDENT_ROLE_GROUPS.map((group) => (
                      <optgroup key={group.label} label={group.label}>
                        {group.roles.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">
                    Pilih peran Anda dalam kepanitiaan produksi. Guru/koordinator dapat mengubah peran setelah verifikasi.
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <p className="text-[10px] text-blue-900 leading-relaxed">
                    <strong>Data Anda aman.</strong> Password hanya diketahui Anda dan Guru (untuk bantuan reset).
                    Jangan bagikan password ke siapa pun.
                  </p>
                </div>

                <button type="submit" disabled={submitting}
                  className="w-full mt-2 py-3 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-slate-950 font-bold text-sm shadow-md transition flex items-center justify-center gap-2 disabled:opacity-50">
                  <UserPlus className="w-4 h-4" />
                  <span>{submitting ? 'Memproses...' : 'Daftarkan Akun Siswa'}</span>
                </button>
              </form>
            )}
          </div>

          {/* FOOTER */}
          <div className="p-3 bg-slate-50 border-t border-slate-100 text-center">
            <p className="text-[10px] text-slate-400">
              SP-PPT © 2026 SMP Negeri 10 Samarinda
            </p>
          </div>
        </div>
      </div>

      {/* ============ MODAL LUPA PASSWORD ============ */}
      {isForgotPasswordOpen && (
        <ForgotPasswordModal onClose={() => setIsForgotPasswordOpen(false)} />
      )}
    </>
  );
};
