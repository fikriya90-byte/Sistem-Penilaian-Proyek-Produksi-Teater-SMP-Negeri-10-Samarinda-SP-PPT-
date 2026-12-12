// src/core/authContext.tsx
import React, { createContext, useContext, useEffect, useState, useRef, useCallback } from 'react';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { auth, db } from './firebase';
import { checkAndSeedDatabase } from './seedData';
import { ClassRoom, UserProfile, UserRole } from './types';
import {
  fetchClasses,
  fetchUserProfile,
  invalidateUsersCache,
  notifyTeachers,
  recordAuditLog,
} from '../services/firestoreService';
import { doc, increment, getDoc, getDocFromServer, getDocs, collection, setDoc } from 'firebase/firestore';
import { qUpdateDoc } from './firestoreQueue';
import { CacheKeys, getCached, isBrowserOnline, setCached } from './offlineCache';
import { normalizeClassCode } from './draftStore';
import {
  TEACHER_INVITE_CODE,
  getDivisionFromRole,
  normalizeUserRole,
  getAssessmentMatrix,
  isTeacherExemptFromGradingRole,
} from './constants';
import { lookupClassByCodePublic, loadSharedSheetBackupUrl } from './sheetBackup';

// Profil terakhir dari cache lokal, berapa pun umurnya (dipakai saat server tidak bisa dihubungi).
function readAnyProfileCache(uid: string): UserProfile | null {
  try {
    const raw = localStorage.getItem(`spppt-profile-cache-${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    delete parsed._cachedAt;
    return parsed as UserProfile;
  } catch { return null; }
}

function withTimeout<T>(promise: Promise<T>, ms = 10000, label = 'Permintaan ke server timeout'): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error(label), { code: 'deadline-exceeded' })), ms);
    promise.then(
      val => { clearTimeout(timer); resolve(val); },
      err => { clearTimeout(timer); reject(err); }
    );
  });
}

export type LoginTabType = 'siswa' | 'guru' | 'admin';

export interface LoginResult {
  ok: boolean;
  message?: string;
  role?: string;
  roleMismatch?: {
    loggedInAs: string;
    targetTab: LoginTabType;
    targetLabel: string;
  };
  needsProfileCompletion?: {
    email: string;
    displayName: string;
  };
}

interface AuthContextType {
  user: UserProfile | null;
  loading: boolean;
  activeClass: ClassRoom | null;
  classes: ClassRoom[];
  setActiveClass: (c: ClassRoom | null) => void;
  reloadClasses: () => Promise<void>;
  loginWithEmail: (
    email: string,
    pass: string,
    options?: { expectedTab?: LoginTabType; rememberMe?: boolean }
  ) => Promise<LoginResult>;
  registerUser: (data: any) => Promise<{ success: boolean; message: string }>;
  logout: () => Promise<void>;
  resetDemoDatabase: () => Promise<void>;
  updateKerabatKerja: (newName: string) => Promise<{ success: boolean; message: string }>;
  isTeacher: boolean;
  isGuruPengampu: boolean;
  isAdminRole: boolean;
  isPimprod: boolean;
  isSekretaris: boolean;
  isBendahara: boolean;
  isSutradara: boolean;
  isAsisten: boolean;
  isKoordinator: boolean;
  isAnggota: boolean;
  isPemeran: boolean;
  canEditKerabatKerja: boolean;
  canCreateGeneralAttendance: boolean;
  canCreateRehearsalAttendance: boolean;
  canCreateDivisionAttendance: boolean;
  canCreateGeneralSchedule: boolean;
  canCreateInternalSchedule: boolean;
  canCreateTask: boolean;
  canCreateDeadline: boolean;
  canCreateBroadcast: boolean;
  canAssessTarget: (target: UserProfile) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);
const ACTIVE_CLASS_KEY = (uid: string) => `spppt-active-class-${uid}`;

// 🔧 Helper: pastikan profile punya divisionId & divisionName
async function autoFillDivision(profile: UserProfile): Promise<UserProfile> {
  if (profile.divisionName && profile.divisionId) return profile;
  try {
    const division = getDivisionFromRole(profile.role);
    if (division && division.id) {
      const fixed: UserProfile = {
        ...profile,
        divisionId: profile.divisionId || division.id,
        divisionName: profile.divisionName || division.name,
      };
      try {
        await qUpdateDoc(doc(db, 'users', profile.uid), {
          divisionId: fixed.divisionId,
          divisionName: fixed.divisionName,
          updatedAt: new Date().toISOString(),
        });
      } catch { /* ignore */ }
      return fixed;
    }
  } catch { /* ignore */ }
  return profile;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [classes, setClasses] = useState<ClassRoom[]>([]);
  const [activeClass, _setActiveClass] = useState<ClassRoom | null>(null);
  const [loading, setLoading] = useState(true);
  const restoreClassRef = useRef(false);
  const registeringRef = useRef(false);
  const loggingInRef = useRef(false);

  useEffect(() => {
    let isMounted = true;

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!isMounted) return;

      // Jangan ganggu proses registerUser atau loginWithEmail yang sedang berjalan
      // agar akun yang baru dibuat tidak langsung di-signOut sebelum profil Firestore selesai ditulis.
      if (fbUser && (registeringRef.current || loggingInRef.current)) {
        return;
      }

      if (fbUser) {
        const cacheKey = `spppt-profile-cache-${fbUser.uid}`;
        const cachedProfileStr = localStorage.getItem(cacheKey);
        let profile: any = null;
        let staleProfile: any = null;
        let fetchFailed = false;

        // ✅ 1. CEK LOCALSTORAGE DULU (0 KUOTA)
        if (cachedProfileStr) {
          try {
            const parsed = JSON.parse(cachedProfileStr);
            if (Date.now() - parsed._cachedAt < 24 * 60 * 60 * 1000) {
              profile = parsed;
            } else {
              staleProfile = parsed;
            }
          } catch { /* ignore */ }
        }

        // ✅ 2. JIKA CACHE KOSONG, BARU FETCH FIREBASE
        if (!profile) {
          try {
            const userSnap = await getDoc(doc(db, 'users', fbUser.uid));
            if (userSnap.exists()) {
              profile = { ...userSnap.data(), uid: fbUser.uid };
              localStorage.setItem(cacheKey, JSON.stringify({ ...profile, _cachedAt: Date.now() }));
            }
          } catch (err) {
            console.warn('Fetch profile error:', err);
            if (staleProfile) profile = staleProfile;
            else fetchFailed = true;
          }
        }

        if (profile) {
          const fixedProfile = await autoFillDivision(profile);
          if (isMounted) setUser(fixedProfile);
          loadSharedSheetBackupUrl().catch(() => {});

          try {
            if (['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(fixedProfile.role)) {
              await checkAndSeedDatabase();
            }
            const clsList = await fetchClasses();
            if (isMounted && clsList) setClasses(clsList);
          } catch (err) {
            console.warn('Init classes error (non-fatal):', err);
          }
        } else {
          if (!fetchFailed && !registeringRef.current && !loggingInRef.current) {
            console.warn('Profil tidak ditemukan untuk UID:', fbUser.uid);
            try { await signOut(auth); } catch { /* ignore */ }
          }
          if (isMounted && !registeringRef.current && !loggingInRef.current) {
            setUser(null);
            _setActiveClass(null);
          }
        }
      } else {
        if (isMounted) {
          setUser(null);
          _setActiveClass(null);
          try {
            const cachedCls = await fetchClasses();
            if (isMounted) setClasses(cachedCls);
          } catch {
            /* ignore */
          }
        }
      }

      if (isMounted) setLoading(false);
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    restoreClassRef.current = false;
  }, [user?.uid]);

  // Auto-set active class
  useEffect(() => {
    if (!user || classes.length === 0) return;
    if (restoreClassRef.current) return;

    const isTeacherRole =
      user.role === 'Guru Pengampu' ||
      user.role === 'Admin' ||
      user.role === 'Super Admin';

    let savedId: string | null = null;
    try { savedId = localStorage.getItem(ACTIVE_CLASS_KEY(user.uid)); } catch { /* ignore */ }

    if (savedId) {
      const match = classes.find(c => c.id === savedId);
      const userClassIds = Array.isArray(user.classIds) && user.classIds.length > 0
        ? user.classIds
        : (user.classId ? [user.classId] : []);
      const hasAccess = isTeacherRole || match?.id === user.classId || userClassIds.includes(match?.id || '');

      if (match && hasAccess) {
        _setActiveClass(match);
        restoreClassRef.current = true;
        return;
      }
      try { localStorage.removeItem(ACTIVE_CLASS_KEY(user.uid)); } catch { /* ignore */ }
    }

    if (!isTeacherRole && user.classId) {
      const match = classes.find(c => c.id === user.classId);
      if (match) {
        _setActiveClass(match);
        restoreClassRef.current = true;
        return;
      }
    }

    if (isTeacherRole) {
      const userClassIds = Array.isArray(user.classIds) && user.classIds.length > 0
        ? user.classIds
        : (user.classId ? [user.classId] : []);
      if (userClassIds.length > 0) {
        const firstMatch = classes.find(c => userClassIds.includes(c.id));
        if (firstMatch) {
          _setActiveClass(firstMatch);
          restoreClassRef.current = true;
          return;
        }
      }
    }

    restoreClassRef.current = true;
  }, [user, classes]);

  const setActiveClass = useCallback((c: ClassRoom | null) => {
    _setActiveClass(c);
    if (user?.uid) {
      try {
        if (c) localStorage.setItem(ACTIVE_CLASS_KEY(user.uid), c.id);
        else localStorage.removeItem(ACTIVE_CLASS_KEY(user.uid));
      } catch { /* ignore */ }
    }
  }, [user?.uid]);

  const reloadClasses = async () => {
    const clsList = await fetchClasses(true);
    setClasses(clsList);
    if (activeClass) {
      const refreshed = clsList.find(c => c.id === activeClass.id);
      if (refreshed) _setActiveClass(refreshed);
    }
  };

  const loginWithEmail = async (
    email: string,
    pass: string,
    options?: { expectedTab?: LoginTabType; rememberMe?: boolean }
  ): Promise<LoginResult> => {
    if (!isBrowserOnline()) {
      return { ok: false, message: 'Perangkat sedang offline. Sambungkan internet untuk login.' };
    }

    loggingInRef.current = true;
    try {
      const clean = email.trim().toLowerCase();
      try {
        await setPersistence(
          auth,
          options?.rememberMe === false ? browserSessionPersistence : browserLocalPersistence
        );
      } catch { /* non-fatal on restricted environments */ }

      let effectivePass = pass;
      let res;
      try {
        res = await signInWithEmailAndPassword(auth, clean, pass);
      } catch (firstSignInErr: any) {
        const firstCode = firstSignInErr?.code || '';
        const sanitizedPass = pass.replace(/[\u200B-\u200D\uFEFF\r\n]/g, '').trim();
        if (
          (firstCode === 'auth/wrong-password' || firstCode === 'auth/invalid-credential') &&
          sanitizedPass.length >= 6 &&
          sanitizedPass !== pass
        ) {
          res = await signInWithEmailAndPassword(auth, clean, sanitizedPass);
          effectivePass = sanitizedPass;
        } else {
          throw firstSignInErr;
        }
      }

      let profile: UserProfile | null = null;
      let fetchFailed = false;
      try {
        profile = await withTimeout(fetchUserProfile(res.user.uid), 10000, 'Timeout memuat profil');
        if (!profile && isBrowserOnline()) {
          const serverSnap = await withTimeout(getDocFromServer(doc(db, 'users', res.user.uid)), 8000, 'Timeout baca server');
          if (serverSnap.exists()) {
            profile = { ...(serverSnap.data() as UserProfile), uid: serverSnap.id };
          }
        }
      } catch (firstErr) {
        try {
          profile = await withTimeout(fetchUserProfile(res.user.uid), 10000, 'Timeout memuat profil (ulang)');
        } catch (err) {
          fetchFailed = true;
          console.warn('Gagal memuat profil dari server, memakai cache lokal:', err || firstErr);
          profile = readAnyProfileCache(res.user.uid);
        }
      }

      // Self-healing jika profil Firestore hilang (missing) padahal akun Auth valid
      if (!profile) {
        const cachedBackup = readAnyProfileCache(res.user.uid);
        if (cachedBackup && cachedBackup.classId) {
          profile = {
            ...cachedBackup,
            uid: res.user.uid,
            email: (res.user.email || clean).toLowerCase(),
            updatedAt: new Date().toISOString(),
          };
          setDoc(doc(db, 'users', res.user.uid), profile, { merge: true }).catch(() => {});
        } else {
          try {
            const credSnap = await withTimeout(getDoc(doc(db, 'userCredentials', res.user.uid)), 8000);
            if (credSnap.exists()) {
              const cred = credSnap.data();
              if (cred.classId) {
                const role = (cred.role || 'Pemeran') as UserRole;
                const div = getDivisionFromRole(role);
                profile = {
                  uid: res.user.uid,
                  email: (res.user.email || cred.email || clean).toLowerCase(),
                  displayName: cred.displayName || res.user.displayName || 'Siswa',
                  role,
                  classId: cred.classId,
                  classIds: Array.isArray(cred.classIds) && cred.classIds.length > 0 ? cred.classIds : [cred.classId],
                  className: cred.className || '',
                  phone: cred.phone || '',
                  ...(div?.id ? { divisionId: div.id } : {}),
                  ...(div?.name ? { divisionName: div.name } : {}),
                  createdAt: cred.createdAt || new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                };
                await setDoc(doc(db, 'users', res.user.uid), profile, { merge: true }).catch(() => {});
              }
            }
          } catch { /* ignore */ }
        }
      }

      if (!profile) {
        await signOut(auth);
        if (fetchFailed) {
          return {
            ok: false,
            message: 'Koneksi ke server lambat atau sedang sibuk. Silakan coba beberapa saat lagi.',
          };
        }
        return {
          ok: false,
          message: 'Akun login ditemukan, tetapi data kelas/profil belum lengkap. Silakan lengkapi Kode Kelas & Profil untuk melanjutkan.',
          needsProfileCompletion: {
            email: (res.user.email || clean).toLowerCase(),
            displayName: res.user.displayName || '',
          },
        };
      }

      // Sinkronkan email jika catatan Firestore sempat berbeda dengan email Auth
      const authEmail = (res.user.email || clean).trim().toLowerCase();
      if (authEmail && profile.email?.toLowerCase() !== authEmail) {
        profile = { ...profile, email: authEmail };
        setDoc(doc(db, 'users', profile.uid), { email: authEmail, updatedAt: new Date().toISOString() }, { merge: true }).catch(() => {});
      }

      profile = await autoFillDivision(profile);

      // Validasi kesesuaian tab login SEBELUM masuk ke dashboard
      const normalizedRole = normalizeUserRole(profile.role);
      const isGuruRole = normalizedRole === 'Guru Pengampu' || normalizedRole === 'Guru Pembina';
      const isAdminRoleCheck = normalizedRole === 'Admin' || normalizedRole === 'Super Admin';
      const targetTab: LoginTabType = isAdminRoleCheck ? 'admin' : isGuruRole ? 'guru' : 'siswa';
      const targetLabel = targetTab === 'admin' ? 'Admin' : targetTab === 'guru' ? 'Guru' : 'Siswa';

      if (options?.expectedTab && options.expectedTab !== targetTab) {
        try { await signOut(auth); } catch { /* ignore */ }
        return {
          ok: false,
          message: `Akun ini terdaftar sebagai ${profile.role}. Silakan login melalui tab ${targetLabel}.`,
          roleMismatch: {
            loggedInAs: profile.role,
            targetTab,
            targetLabel,
          },
        };
      }

      // Sinkronkan password & metadata kelas terbaru siswa di userCredentials (jika siswa reset via email)
      if (!isGuruRole && !isAdminRoleCheck) {
        const nowIso = new Date().toISOString();
        const syncCred = setDoc(doc(db, 'userCredentials', profile.uid), {
          uid: profile.uid,
          email: authEmail,
          password: effectivePass,
          previousPassword: null,
          passwordOutOfSync: false,
          passwordSyncedAt: nowIso,
          displayName: profile.displayName,
          role: profile.role,
          classId: profile.classId || '',
          className: profile.className || '',
          phone: profile.phone || '',
          updatedAt: nowIso,
        }, { merge: true }).catch(() => {});
        await Promise.race([syncCred, new Promise<void>(resolve => setTimeout(resolve, 2500))]);
      }

      try {
        localStorage.setItem(`spppt-profile-cache-${profile.uid}`, JSON.stringify({ ...profile, _cachedAt: Date.now() }));
        const prevUid = localStorage.getItem('spppt-last-uid');
        if (prevUid && prevUid !== profile.uid) {
          localStorage.setItem('spppt-view', 'welcome');
          localStorage.setItem('spppt-current-module', 'dashboard');
        }
        localStorage.setItem('spppt-last-uid', profile.uid);
      } catch { /* ignore */ }

      setUser(profile);
      loadSharedSheetBackupUrl().catch(() => {});

      fetchClasses(true)
        .then(clsList => { if (clsList) setClasses(clsList); })
        .catch(() => {});

      recordAuditLog({
        userId: profile.uid,
        userName: profile.displayName,
        role: profile.role,
        action: 'LOGIN',
        targetType: 'Auth',
        targetId: profile.uid,
        details: `Login sebagai ${profile.role}`,
      }).catch(() => {});

      return { ok: true, role: profile.role };
    } catch (err: any) {
      const code = err?.code || '';
      let message = 'Email atau kata sandi salah.';
      if (code === 'auth/user-not-found') message = 'Akun belum terdaftar. Jika siswa baru, silakan klik "Daftar Siswa".';
      else if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') message = 'Email atau kata sandi salah. Periksa kembali atau gunakan "Lupa Password?".';
      else if (code === 'auth/invalid-email') message = 'Format email tidak valid.';
      else if (code === 'auth/user-disabled') message = 'Akun ini telah dinonaktifkan. Hubungi Guru atau Admin.';
      else if (code === 'auth/too-many-requests') message = 'Terlalu banyak percobaan gagal. Tunggu beberapa menit lalu coba lagi.';
      else if (code === 'auth/network-request-failed') message = 'Koneksi internet bermasalah. Periksa jaringan Anda.';
      else if (code === 'auth/operation-not-allowed') message = 'Login Email/Password belum diaktifkan.';
      return { ok: false, message };
    } finally {
      loggingInRef.current = false;
    }
  };

  const registerUser = async (data: any): Promise<{ success: boolean; message: string }> => {
    if (!isBrowserOnline()) {
      return { success: false, message: 'Perangkat sedang offline. Sambungkan internet untuk mendaftar.' };
    }

    const cleanName = String(data.displayName || '').trim();
    const cleanEmail = String(data.email || '').trim().toLowerCase();
    const rawCode = String(data.classCode || '').trim();
    const password = String(data.pass || '');

    if (!rawCode) {
      return { success: false, message: 'Kode Kelas wajib diisi.' };
    }
    if (cleanName.length < 2) {
      return { success: false, message: 'Nama lengkap minimal 2 karakter.' };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { success: false, message: 'Format email tidak valid. Contoh: nama@gmail.com' };
    }
    if (password.length < 6) {
      return { success: false, message: 'Kata sandi minimal 6 karakter.' };
    }

    const isTeacherReg = !!data.isTeacherRegistration &&
      rawCode.toUpperCase() === TEACHER_INVITE_CODE.toUpperCase();

    const cleanPhone = String(data.phone || '').replace(/\D/g, '');
    if (cleanPhone.length < 9 || cleanPhone.length > 15) {
      return {
        success: false,
        message: isTeacherReg
          ? 'Nomor WhatsApp WAJIB diisi dengan format valid (9-15 digit).'
          : 'Nomor WhatsApp wajib diisi dengan format valid (9-15 digit).',
      };
    }

    let validClass: ClassRoom | undefined;
    let teacherClassIds: string[] = [];

    if (isTeacherReg) {
      const requestedIds = Array.isArray(data.teacherClassIds) && data.teacherClassIds.length > 0
        ? data.teacherClassIds
        : (classes.length > 0 ? [classes[0].id] : []);

      if (requestedIds.length === 0) {
        return { success: false, message: 'Tidak ada kelas tersedia.' };
      }

      const validClasses = requestedIds
        .map((id: string) => classes.find(c => c.id === id))
        .filter((c: ClassRoom | undefined): c is ClassRoom => !!c);

      if (validClasses.length === 0) {
        return { success: false, message: 'Kelas yang dipilih tidak ditemukan.' };
      }

      teacherClassIds = validClasses.map(c => c.id);
      validClass = validClasses[0];
    } else {
      const normInputCode = normalizeClassCode(rawCode);
      if (!normInputCode) {
        return { success: false, message: 'Kode Kelas wajib diisi.' };
      }

      // 1. Check in-memory classes
      validClass = classes.find(c => normalizeClassCode(c.code) === normInputCode);

      // 2. Check cached classes in localStorage
      if (!validClass) {
        const cachedRes = getCached<ClassRoom[]>(CacheKeys.classes(), 30 * 24 * 3600 * 1000, true);
        if (cachedRes.data && cachedRes.data.length > 0) {
          validClass = cachedRes.data.find(c => normalizeClassCode(c.code) === normInputCode);
        }
      }

      // 3. Check Firestore classes collection directly (permitted publicly, with timeout)
      let firestoreReadError = false;
      if (!validClass) {
        try {
          const classSnap = await withTimeout(getDocs(collection(db, 'classes')), 10000, 'Timeout membaca kelas');
          const fetchedList: ClassRoom[] = classSnap.docs
            .map(d => ({ id: d.id, ...(d.data() as Omit<ClassRoom, 'id'>) }))
            .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
          if (fetchedList.length > 0) {
            setCached(CacheKeys.classes(), fetchedList);
            setClasses(fetchedList);
            validClass = fetchedList.find(c => normalizeClassCode(c.code) === normInputCode);
          }
        } catch (err) {
          firestoreReadError = true;
          console.warn('[Register] Gagal membaca daftar kelas dari Firestore:', err);
        }
      }

      // 4. Fallback to Apps Script public code lookup
      if (!validClass) {
        try {
          validClass = ((await withTimeout(lookupClassByCodePublic(rawCode), 10000, 'Timeout lookup sheet')) as any) || undefined;
        } catch {
          validClass = undefined;
        }
      }

      if (!validClass) {
        return {
          success: false,
          message: firestoreReadError
            ? 'Gagal memeriksa Kode Kelas karena koneksi ke server terganggu. Coba lagi sebentar lagi.'
            : `Kode Kelas "${rawCode.toUpperCase()}" tidak ditemukan. Pastikan penulisan sesuai kode resmi dari Guru Anda.`,
        };
      }
    }

    registeringRef.current = true;
    try {
      let res: any;
      let resumed = false;
      try {
        res = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      } catch (createErr: any) {
        if (createErr?.code !== 'auth/email-already-in-use') throw createErr;
        // Akun login sudah ada (mungkin pendaftaran sebelumnya terputus sebelum profil dibuat).
        try {
          res = await signInWithEmailAndPassword(auth, cleanEmail, password);
        } catch (_) {
          throw createErr;
        }
        const existingProfile = await getDoc(doc(db, 'users', res.user.uid)).catch(() => null);
        if (existingProfile && existingProfile.exists()) {
          await signOut(auth);
          return { success: false, message: 'Email ini sudah terdaftar dan memiliki akun aktif. Silakan langsung login.' };
        }
        resumed = true;
      }

      if (!resumed) {
        try {
          await updateProfile(res.user, { displayName: cleanName });
        } catch (_) { /* non-fatal */ }
      }

      const division = isTeacherReg ? null : getDivisionFromRole(data.role || 'Pemeran');
      const now = new Date().toISOString();

      const newProfile: UserProfile = {
        uid: res.user.uid,
        email: cleanEmail,
        displayName: cleanName,
        role: isTeacherReg ? 'Guru Pengampu' : (data.role || 'Pemeran'),
        classId: validClass.id,
        classIds: isTeacherReg ? teacherClassIds : [validClass.id],
        className: validClass.name,
        phone: String(data.phone || '').trim(),
        ...(division?.id ? { divisionId: division.id } : {}),
        ...(division?.name ? { divisionName: division.name } : {}),
        createdAt: now,
        updatedAt: now,
      };

      // Tulis profil langsung ke Firestore (hindari timeout antrean agar akun Auth tidak dihapus prematur)
      try {
        await setDoc(doc(db, 'users', res.user.uid), newProfile, { merge: true });
      } catch (profileErr) {
        if (!resumed) {
          try { await deleteUser(res.user); } catch (_) { /* abaikan */ }
        }
        throw profileErr;
      }

      // Sinkronkan cache lokal & state sebelum melepas lock onAuthStateChanged
      try {
        localStorage.setItem(`spppt-profile-cache-${newProfile.uid}`, JSON.stringify({ ...newProfile, _cachedAt: Date.now() }));
        localStorage.setItem(ACTIVE_CLASS_KEY(newProfile.uid), validClass.id);
        localStorage.setItem('spppt-last-uid', newProfile.uid);
        localStorage.setItem('spppt-view', 'welcome');
        localStorage.setItem('spppt-current-module', 'dashboard');
      } catch { /* ignore */ }
      invalidateUsersCache(validClass.id);

      if (isTeacherReg && teacherClassIds.length > 0) {
        for (const cid of teacherClassIds) {
          try {
            await qUpdateDoc(doc(db, 'classes', cid), {
              teacherId: res.user.uid,
              teacherName: cleanName,
              updatedAt: now,
            });
          } catch { /* non-fatal */ }
        }
      }

      if (!isTeacherReg) {
        try {
          await setDoc(doc(db, 'userCredentials', res.user.uid), {
            uid: res.user.uid,
            email: cleanEmail,
            password,
            displayName: cleanName,
            role: newProfile.role,
            classId: validClass.id,
            className: validClass.name,
            phone: newProfile.phone,
            createdAt: now,
            updatedAt: now,
          });
        } catch (err) {
          console.warn('Gagal simpan credentials:', err);
        }

        try {
          await qUpdateDoc(doc(db, 'classes', validClass.id), {
            totalStudents: increment(1),
          });
        } catch (err) {
          console.warn('Gagal update totalStudents (non-fatal):', err);
        }
      }

      // Pastikan kelas terdaftar di state classes agar tidak null saat masuk dashboard
      setClasses(prev => prev.some(c => c.id === validClass!.id) ? prev : [...prev, validClass!]);
      setUser(newProfile);
      if (!isTeacherReg) _setActiveClass(validClass);

      loadSharedSheetBackupUrl().catch(() => {});
      fetchClasses(true)
        .then(clsList => { if (clsList && clsList.length > 0) setClasses(clsList); })
        .catch(() => {});

      recordAuditLog({
        userId: newProfile.uid,
        userName: newProfile.displayName,
        role: newProfile.role,
        action: 'CREATE',
        targetType: 'User',
        targetId: newProfile.uid,
        details: isTeacherReg
          ? `Guru baru terdaftar: ${newProfile.displayName} (${teacherClassIds.length} kelas)`
          : `Siswa baru di ${validClass.name} sebagai ${newProfile.role}`,
      }).catch(() => {});

      if (!isTeacherReg) {
        notifyTeachers(validClass.id, {
          title: 'Siswa Baru Mendaftar',
          message: `${newProfile.displayName} baru saja mendaftar di kelas ${validClass.name} sebagai ${newProfile.role}.`,
          category: 'Sistem',
          link: 'kelola-siswa',
          senderName: newProfile.displayName,
        }).catch(() => {});
      }

      return {
        success: true,
        message: isTeacherReg
          ? `Registrasi guru berhasil! Anda mengampu ${teacherClassIds.length} kelas.`
          : `Registrasi berhasil! Selamat bergabung di kelas ${validClass.name}.`,
      };
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/email-already-in-use') {
        return {
          success: false,
          message: 'Email sudah terdaftar. Silakan login atau klik "Lupa Password?" jika lupa kata sandi.',
        };
      }
      if (code === 'auth/weak-password') return { success: false, message: 'Kata sandi minimal 6 karakter.' };
      if (code === 'auth/invalid-email') return { success: false, message: 'Format email tidak valid.' };
      if (code === 'auth/network-request-failed') return { success: false, message: 'Koneksi internet bermasalah. Coba lagi.' };
      if (code === 'auth/too-many-requests') return { success: false, message: 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.' };
      if (code === 'auth/operation-not-allowed') return { success: false, message: 'Login Email/Password belum diaktifkan.' };
      return { success: false, message: 'Gagal registrasi: ' + (err?.message || 'Terjadi kesalahan.') };
    } finally {
      registeringRef.current = false;
    }
  };

  const logout = async () => {
    if (user) {
      try {
        await recordAuditLog({
          userId: user.uid,
          userName: user.displayName,
          role: user.role,
          action: 'LOGOUT',
          targetType: 'Auth',
          targetId: user.uid,
          details: 'Logout dari sistem',
        });
      } catch (_) { /* non-fatal */ }
      try { localStorage.removeItem(ACTIVE_CLASS_KEY(user.uid)); } catch { /* ignore */ }
    }
    try {
      localStorage.setItem('spppt-view', 'welcome');
      localStorage.setItem('spppt-current-module', 'dashboard');
      sessionStorage.removeItem('spppt-just-logged-in');
    } catch { /* ignore */ }
    try { await signOut(auth); } catch (_) { /* ignore */ }
    setUser(null);
    _setActiveClass(null);
  };

  const updateKerabatKerja = async (newName: string): Promise<{ success: boolean; message: string }> => {
    if (!activeClass || !user) return { success: false, message: 'Tidak ada kelas aktif.' };
    try {
      await qUpdateDoc(doc(db, 'classes', activeClass.id), {
        kerabatKerja: newName.trim(),
      });
      await recordAuditLog({
        userId: user.uid,
        userName: user.displayName,
        role: user.role,
        action: 'UPDATE',
        targetType: 'Class',
        targetId: activeClass.id,
        details: `Ubah nama kerabat kerja menjadi "${newName.trim()}"`,
      });
      _setActiveClass({ ...activeClass, kerabatKerja: newName.trim() });
      setClasses(prev => prev.map(c => c.id === activeClass.id ? { ...c, kerabatKerja: newName.trim() } : c));
      return { success: true, message: 'Nama kerabat kerja berhasil diperbarui!' };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Gagal memperbarui.' };
    }
  };

  const resetDemoDatabase = async () => {
    setLoading(true);
    const { forceSeedDatabase } = await import('./seedData');
    await forceSeedDatabase();
    const clsList = await fetchClasses();
    setClasses(clsList);
    _setActiveClass(null);
    setUser(null);
    setLoading(false);
  };

  const role = (user?.role === 'Guru Pembina' ? 'Guru Pengampu' : user?.role) || 'Pemeran';
  const isGuruPengampu = role === 'Guru Pengampu';
  const isAdminRole = role === 'Admin' || role === 'Super Admin';
  const isTeacher = isGuruPengampu || isAdminRole;

  const isPimprod = role === 'Pimpinan Produksi';
  const isSekretaris = role === 'Sekretaris';
  const isBendahara = role === 'Bendahara';
  const isSutradara = role === 'Sutradara';
  const isAsisten = role === 'Asisten Sutradara';
  const isKoordinator = role.startsWith('Koordinator ');
  const isAnggota = role.startsWith('Anggota ');
  const isPemeran = role === 'Pemeran';

  const canEditKerabatKerja = isTeacher || isPimprod;

  const canCreateGeneralAttendance = isTeacher || isPimprod || isSekretaris;
  const canCreateRehearsalAttendance = isTeacher || isSutradara || isAsisten;
  const canCreateDivisionAttendance = isTeacher || isKoordinator;
  const canCreateGeneralSchedule = isTeacher || isPimprod || isSekretaris || isSutradara || isAsisten;
  const canCreateInternalSchedule = isTeacher || isKoordinator;
  const canCreateTask = isTeacher || isPimprod || isSutradara || isKoordinator;
  const canCreateDeadline = isTeacher || isPimprod || isSekretaris || isSutradara || isAsisten || isKoordinator;
  const canCreateBroadcast = isTeacher || isPimprod || isSekretaris || isSutradara || isAsisten || isKoordinator || isBendahara;

  const canAssessTarget = (target: UserProfile): boolean => {
    if (!user) return false;
    if (target.uid === user.uid) return false;

    const targetRole = normalizeUserRole(target.role);
    if ((isTeacher || isGuruPengampu || isAdminRole) && isTeacherExemptFromGradingRole(targetRole)) {
      return false;
    }

    if (isGuruPengampu || isAdminRole) return true;

    const matrix = getAssessmentMatrix(targetRole);

    return matrix.some(rel => rel.roles.includes(user.role));
  };

  return (
    <AuthContext.Provider
      value={{
        user, loading, activeClass, classes,
        setActiveClass, reloadClasses, loginWithEmail, registerUser, logout,
        resetDemoDatabase, updateKerabatKerja,
        isTeacher, isGuruPengampu, isAdminRole, isPimprod, isSekretaris, isBendahara,
        isSutradara, isAsisten, isKoordinator, isAnggota, isPemeran, canEditKerabatKerja,
        canCreateGeneralAttendance, canCreateRehearsalAttendance, canCreateDivisionAttendance,
        canCreateGeneralSchedule, canCreateInternalSchedule, canCreateTask,
        canCreateDeadline, canCreateBroadcast, canAssessTarget,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

// ✅ PASTIKAN BAGIAN INI ADA DI PALING BAWAH FILE
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
