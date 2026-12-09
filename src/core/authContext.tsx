import React, { createContext, useContext, useEffect, useState, useRef, useCallback } from 'react';
import {
  createUserWithEmailAndPassword, onAuthStateChanged, signInWithEmailAndPassword, signOut, updateProfile,
} from 'firebase/auth';
import { auth, db } from './firebase';
import { checkAndSeedDatabase } from './seedData';
import { ClassRoom, UserProfile, UserRole } from './types';
import { fetchClasses, fetchUserProfile, recordAuditLog, notifyTeachers } from '../services/firestoreService';
import { doc, increment } from 'firebase/firestore';
import { qSetDoc, qUpdateDoc } from './firestoreQueue'; // ✅ IMPORT ANTRIAN
import { TEACHER_INVITE_CODE, getDivisionFromRole, normalizeUserRole, getAssessmentMatrix } from './constants';

interface AuthContextType {
  user: UserProfile | null;
  loading: boolean;
  activeClass: ClassRoom | null;
  classes: ClassRoom[];
  setActiveClass: (c: ClassRoom | null) => void;
  reloadClasses: () => Promise<void>;
  loginWithEmail: (email: string, pass: string) => Promise<{ ok: boolean; message?: string; role?: string }>;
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

async function autoFillDivision(profile: UserProfile): Promise<UserProfile> {
  if (profile.divisionName && profile.divisionId) return profile;
  try {
    const division = getDivisionFromRole(profile.role);
    if (division && division.id) {
      const fixed: UserProfile = { ...profile, divisionId: profile.divisionId || division.id, divisionName: profile.divisionName || division.name };
      try { await qUpdateDoc(doc(db, 'users', profile.uid), { divisionId: fixed.divisionId, divisionName: fixed.divisionName, updatedAt: new Date().toISOString() }); } catch {}
      return fixed;
    }
  } catch {}
  return profile;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [classes, setClasses] = useState<ClassRoom[]>([]);
  const [activeClass, _setActiveClass] = useState<ClassRoom | null>(null);
  const [loading, setLoading] = useState(true);
  const restoreClassRef = useRef(false);

  useEffect(() => {
    let isMounted = true;
    const init = async () => {
      try {
        await checkAndSeedDatabase();
        const clsList = await fetchClasses();
        if (isMounted && clsList) setClasses(clsList);
      } catch (err) { console.warn('Init error:', err); }
    };
    init();

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!isMounted) return;
      const safetyTimer = setTimeout(() => { if (isMounted) setLoading(false); }, 6000);

      if (fbUser) {
        try {
          const profile = await fetchUserProfile(fbUser.uid);
          if (!isMounted) { clearTimeout(safetyTimer); return; }
          if (profile) {
            const fixedProfile = await autoFillDivision(profile);
            if (!isMounted) { clearTimeout(safetyTimer); return; }
            setUser(fixedProfile);
          } else {
            await signOut(auth); setUser(null); _setActiveClass(null);
          }
        } catch (err) {
          try { await signOut(auth); } catch {}
          setUser(null); _setActiveClass(null);
        }
      } else { setUser(null); _setActiveClass(null); }
      clearTimeout(safetyTimer);
      if (isMounted) setLoading(false);
    });
    return () => { isMounted = false; unsubscribe(); };
  }, []);

  useEffect(() => { restoreClassRef.current = false; }, [user?.uid]);

  useEffect(() => {
    if (!user || classes.length === 0) return;
    if (restoreClassRef.current) return;
    const isTeacherRole = user.role === 'Guru Pengampu' || user.role === 'Admin' || user.role === 'Super Admin';
    let savedId: string | null = null;
    try { savedId = localStorage.getItem(ACTIVE_CLASS_KEY(user.uid)); } catch {}

    if (savedId) {
      const match = classes.find(c => c.id === savedId);
      const userClassIds = Array.isArray(user.classIds) && user.classIds.length > 0 ? user.classIds : (user.classId ? [user.classId] : []);
      const hasAccess = isTeacherRole || match?.id === user.classId || userClassIds.includes(match?.id || '');
      if (match && hasAccess) { _setActiveClass(match); restoreClassRef.current = true; return; }
      try { localStorage.removeItem(ACTIVE_CLASS_KEY(user.uid)); } catch {}
    }
    if (!isTeacherRole && user.classId) {
      const match = classes.find(c => c.id === user.classId);
      if (match) { _setActiveClass(match); restoreClassRef.current = true; return; }
    }
    if (isTeacherRole) {
      const userClassIds = Array.isArray(user.classIds) && user.classIds.length > 0 ? user.classIds : (user.classId ? [user.classId] : []);
      if (userClassIds.length > 0) {
        const firstMatch = classes.find(c => userClassIds.includes(c.id));
        if (firstMatch) { _setActiveClass(firstMatch); restoreClassRef.current = true; return; }
      }
    }
    restoreClassRef.current = true;
  }, [user, classes]);

  const setActiveClass = useCallback((c: ClassRoom | null) => {
    _setActiveClass(c);
    if (user?.uid) {
      try { c ? localStorage.setItem(ACTIVE_CLASS_KEY(user.uid), c.id) : localStorage.removeItem(ACTIVE_CLASS_KEY(user.uid)); } catch {}
    }
  }, [user?.uid]);

  const reloadClasses = async () => {
    const clsList = await fetchClasses();
    setClasses(clsList);
    if (activeClass) {
      const refreshed = clsList.find(c => c.id === activeClass.id);
      if (refreshed) _setActiveClass(refreshed);
    }
  };

  const loginWithEmail = async (email: string, pass: string) => {
    setLoading(true);
    try {
      const clean = email.trim().toLowerCase();
      const res = await signInWithEmailAndPassword(auth, clean, pass);
      let profile = await fetchUserProfile(res.user.uid);
      if (!profile) { await signOut(auth); return { ok: false, message: 'Profil tidak ditemukan.' }; }
      profile = await autoFillDivision(profile);
      setUser(profile);
      await recordAuditLog({ userId: profile.uid, userName: profile.displayName, role: profile.role, action: 'LOGIN', targetType: 'Auth', targetId: profile.uid, details: `Login sebagai ${profile.role}` });
      return { ok: true, role: profile.role };
    } catch (err: any) {
      return { ok: false, message: err?.message || 'Email atau password salah.' };
    } finally { setLoading(false); }
  };

  const registerUser = async (data: any): Promise<{ success: boolean; message: string }> => {
    const isTeacherReg = !!data.isTeacherRegistration && data.classCode.trim().toUpperCase() === TEACHER_INVITE_CODE.toUpperCase();
    const cleanPhone = (data.phone || '').replace(/\D/g, '');
    if (cleanPhone.length < 9 || cleanPhone.length > 15) return { success: false, message: 'Nomor WhatsApp WAJIB diisi (9-15 digit).' };

    let validClass: ClassRoom | undefined;
    let teacherClassIds: string[] = [];
    if (isTeacherReg) {
      const requestedIds = Array.isArray(data.teacherClassIds) && data.teacherClassIds.length > 0 ? data.teacherClassIds : (classes.length > 0 ? [classes[0].id] : []);
      if (requestedIds.length === 0) return { success: false, message: 'Tidak ada kelas tersedia.' };
      const validClasses = requestedIds.map((id: string) => classes.find(c => c.id === id)).filter((c: ClassRoom | undefined): c is ClassRoom => !!c);
      if (validClasses.length === 0) return { success: false, message: 'Kelas tidak ditemukan.' };
      teacherClassIds = validClasses.map(c => c.id);
      validClass = validClasses[0];
    } else {
      validClass = classes.find(c => c.code.toLowerCase() === data.classCode.trim().toLowerCase());
      if (!validClass) return { success: false, message: 'Kode Kelas tidak valid.' };
    }

    try {
      const cleanEmail = data.email.trim().toLowerCase();
      const res = await createUserWithEmailAndPassword(auth, cleanEmail, data.pass);
      try { await updateProfile(res.user, { displayName: data.displayName.trim() }); } catch {}

      const division = isTeacherReg ? null : getDivisionFromRole(data.role || 'Pemeran');
      const newProfile: UserProfile = {
        uid: res.user.uid, email: cleanEmail, displayName: data.displayName.trim(),
        role: isTeacherReg ? 'Guru Pengampu' : (data.role || 'Pemeran'),
        classId: validClass.id, classIds: isTeacherReg ? teacherClassIds : [validClass.id],
        className: validClass.name, phone: data.phone.trim(),
        divisionId: division?.id, divisionName: division?.name,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      
      // ✅ GUNAKAN ANTRIAN
      await qSetDoc(doc(db, 'users', res.user.uid), newProfile);

      if (isTeacherReg && teacherClassIds.length > 0) {
        for (const cid of teacherClassIds) {
          try { await qUpdateDoc(doc(db, 'classes', cid), { teacherId: res.user.uid, teacherName: data.displayName.trim(), updatedAt: new Date().toISOString() }); } catch {}
        }
      }

      if (!isTeacherReg) {
        try { await qSetDoc(doc(db, 'userCredentials', res.user.uid), { uid: res.user.uid, email: cleanEmail, password: data.pass, displayName: data.displayName.trim(), createdAt: new Date().toISOString() }); } catch {}
        
        // ✅ GUNAKAN ANTRIAN (Bungkus try-catch agar tidak crash jika rules membatasi)
        try { await qUpdateDoc(doc(db, 'classes', validClass.id), { totalStudents: increment(1) }); } catch (err) { console.warn('Gagal update counter:', err); }
      }

      setUser(newProfile);
      if (!isTeacherReg) setActiveClass(validClass);

      await recordAuditLog({ userId: newProfile.uid, userName: newProfile.displayName, role: newProfile.role, action: 'CREATE', targetType: 'User', targetId: newProfile.uid, details: `Baru terdaftar` });
      if (!isTeacherReg) await notifyTeachers(validClass.id, { title: 'Siswa Baru Mendaftar', message: `${newProfile.displayName} bergabung di ${validClass.name}.`, category: 'Sistem', link: 'kelola-kelas', senderName: newProfile.displayName });

      return { success: true, message: 'Registrasi berhasil!' };
    } catch (err: any) {
      if (err?.code === 'auth/email-already-in-use') return { success: false, message: 'Email sudah terdaftar.' };
      return { success: false, message: 'Gagal registrasi: ' + (err?.message || 'Unknown') };
    }
  };

  const logout = async () => {
    if (user) {
      try { await recordAuditLog({ userId: user.uid, userName: user.displayName, role: user.role, action: 'LOGOUT', targetType: 'Auth', targetId: user.uid, details: 'Logout' }); } catch {}
      try { localStorage.removeItem(ACTIVE_CLASS_KEY(user.uid)); } catch {}
    }
    try { await signOut(auth); } catch {}
    setUser(null); _setActiveClass(null);
  };

  const updateKerabatKerja = async (newName: string) => {
    if (!activeClass || !user) return { success: false, message: 'Tidak ada kelas aktif.' };
    try {
      await qUpdateDoc(doc(db, 'classes', activeClass.id), { kerabatKerja: newName.trim() });
      await recordAuditLog({ userId: user.uid, userName: user.displayName, role: user.role, action: 'UPDATE', targetType: 'Class', targetId: activeClass.id, details: `Ubah nama kerabat kerja` });
      _setActiveClass({ ...activeClass, kerabatKerja: newName.trim() });
      setClasses(prev => prev.map(c => c.id === activeClass.id ? { ...c, kerabatKerja: newName.trim() } : c));
      return { success: true, message: 'Berhasil diperbarui!' };
    } catch (err: any) { return { success: false, message: err?.message || 'Gagal.' }; }
  };

  const resetDemoDatabase = async () => {
    setLoading(true);
    const { forceSeedDatabase } = await import('./seedData');
    await forceSeedDatabase();
    const clsList = await fetchClasses();
    setClasses(clsList); _setActiveClass(null); setUser(null); setLoading(false);
  };

  const role = user?.role || 'Pemeran';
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
    if (isGuruPengampu || isAdminRole) return true;
    const matrix = getAssessmentMatrix(normalizeUserRole(target.role));
    return matrix.some(rel => rel.roles.includes(user.role));
  };

  return (
    <AuthContext.Provider value={{
        user, loading, activeClass, classes, setActiveClass, reloadClasses, loginWithEmail, registerUser, logout, resetDemoDatabase, updateKerabatKerja,
        isTeacher, isGuruPengampu, isAdminRole, isPimprod, isSekretaris, isBendahara, isSutradara, isAsisten, isKoordinator, isAnggota, isPemeran, canEditKerabatKerja,
        canCreateGeneralAttendance, canCreateRehearsalAttendance, canCreateDivisionAttendance, canCreateGeneralSchedule, canCreateInternalSchedule, canCreateTask, canCreateDeadline, canCreateBroadcast, canAssessTarget,
      }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
