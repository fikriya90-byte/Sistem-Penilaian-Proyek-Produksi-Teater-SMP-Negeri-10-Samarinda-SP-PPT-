// src/services/adminService.ts
import { initializeApp, getApps, deleteApp } from 'firebase/app';
import {
  initializeAuth,
  inMemoryPersistence,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile,
  sendPasswordResetEmail,
} from 'firebase/auth';
import {
  doc, setDoc, deleteDoc, getDoc, collection, getDocs, updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../core/firebase';
import firebaseConfig from '../../firebase-applet-config.json';
import { UserProfile } from '../core/types';
import { getDivisionFromRole } from '../core/constants';

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendPasswordResetEmailSafe(rawEmail: string): Promise<{
  success: boolean;
  email: string;
  message: string;
}> {
  const cleanEmail = String(rawEmail || '').trim().toLowerCase();
  if (!cleanEmail || !EMAIL_FORMAT_REGEX.test(cleanEmail)) {
    return {
      success: false,
      email: cleanEmail,
      message: 'Format email tidak valid. Pastikan penulisan email sudah benar.',
    };
  }

  try {
    auth.languageCode = 'id';
  } catch { /* ignore */ }

  const origin = typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : '';

  try {
    if (origin && /^https?:\/\//i.test(origin)) {
      try {
        await sendPasswordResetEmail(auth, cleanEmail, {
          url: origin,
          handleCodeInApp: false,
        });
      } catch (continueErr: any) {
        const cCode = continueErr?.code || '';
        if (
          cCode === 'auth/unauthorized-continue-uri' ||
          cCode === 'auth/invalid-continue-uri' ||
          cCode === 'auth/missing-continue-uri'
        ) {
          await sendPasswordResetEmail(auth, cleanEmail);
        } else {
          throw continueErr;
        }
      }
    } else {
      await sendPasswordResetEmail(auth, cleanEmail);
    }

    return {
      success: true,
      email: cleanEmail,
      message: `Link reset password telah dikirim ke ${cleanEmail}. Cek Inbox atau folder Spam/Promosi.`,
    };
  } catch (err: any) {
    const code = err?.code || '';
    let message = 'Gagal mengirim link reset password.';
    if (code === 'auth/user-not-found') {
      message = 'Email ini belum terdaftar di sistem autentikasi. Periksa kembali penulisan email.';
    } else if (code === 'auth/invalid-email') {
      message = 'Format email tidak valid.';
    } else if (code === 'auth/too-many-requests') {
      message = 'Terlalu banyak permintaan reset. Silakan tunggu beberapa menit lalu coba lagi.';
    } else if (code === 'auth/network-request-failed') {
      message = 'Koneksi internet bermasalah. Periksa jaringan Anda lalu coba lagi.';
    } else if (err?.message) {
      message = err.message;
    }
    return { success: false, email: cleanEmail, message };
  }
}

// =====================================================
// 1. BUAT AKUN GURU PENGAMPU BARU
// WAJIB: phone + minimal 1 classId
// Mendukung multi-kelas (classIds array)
// =====================================================
export async function createTeacherAccount(data: {
  email: string;
  password: string;
  displayName: string;
  phone: string;              // ← WAJIB
  classIds: string[];         // ← WAJIB min 1
  classNames?: string[];      // opsional, untuk cache display
}): Promise<{ success: boolean; uid?: string; message: string }> {
  // Validasi
  if (!data.phone || data.phone.replace(/\D/g, '').length < 9) {
    return { success: false, message: 'Nomor WhatsApp wajib diisi (min 9 digit).' };
  }
  if (!Array.isArray(data.classIds) || data.classIds.length === 0) {
    return { success: false, message: 'Guru Pengampu wajib diampu minimal 1 kelas.' };
  }

  const SECONDARY_APP_NAME = 'SecondaryAdminApp';
  let secondaryApp;

  try {
    const existing = getApps().find(app => app.name === SECONDARY_APP_NAME);
    if (existing) {
      await deleteApp(existing).catch(() => {});
    }

    secondaryApp = initializeApp(firebaseConfig as any, SECONDARY_APP_NAME);
    const secondaryAuth = initializeAuth(secondaryApp, { persistence: inMemoryPersistence });

    const res = await createUserWithEmailAndPassword(
      secondaryAuth,
      data.email.trim().toLowerCase(),
      data.password
    );

    try {
      await updateProfile(res.user, { displayName: data.displayName.trim() });
    } catch (_) { /* non-fatal */ }

    const classNames = data.classNames && data.classNames.length === data.classIds.length
      ? data.classNames
      : data.classIds;

    const teacherProfile: UserProfile = {
      uid: res.user.uid,
      email: data.email.trim().toLowerCase(),
      displayName: data.displayName.trim(),
      role: 'Guru Pengampu',
      classId: data.classIds[0],               // primary
      classIds: data.classIds,                  // all classes
      className: classNames[0] || '',
      phone: data.phone.trim(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'users', res.user.uid), teacherProfile);

    // Simpan credentials (untuk fitur "Lihat Pass" — diketahui admin)
    try {
      await setDoc(doc(db, 'userCredentials', res.user.uid), {
        uid: res.user.uid,
        email: data.email.trim().toLowerCase(),
        password: data.password,
        displayName: data.displayName.trim(),
        role: 'Guru Pengampu',
        classIds: data.classIds,
        passwordOutOfSync: false,
        createdAt: new Date().toISOString(),
      });
    } catch (_) { /* non-fatal */ }

    // Update teacherId di setiap kelas yang diampu
    try {
      for (const classId of data.classIds) {
        await updateDoc(doc(db, 'classes', classId), {
          teacherId: res.user.uid,
          teacherName: data.displayName.trim(),
          updatedAt: new Date().toISOString(),
        }).catch(() => { /* skip if class not exists */ });
      }
    } catch (_) { /* non-fatal */ }

    await signOut(secondaryAuth);

    return {
      success: true,
      uid: res.user.uid,
      message: `Akun guru ${data.email} berhasil dibuat untuk ${data.classIds.length} kelas.`,
    };
  } catch (err: any) {
    const code = err?.code || '';
    let message = 'Gagal membuat akun guru.';
    if (code === 'auth/email-already-in-use') message = 'Email sudah terdaftar.';
    else if (code === 'auth/weak-password') message = 'Password minimal 6 karakter.';
    else if (code === 'auth/invalid-email') message = 'Format email tidak valid.';
    else message = err?.message || message;
    return { success: false, message };
  } finally {
    if (secondaryApp) {
      await deleteApp(secondaryApp).catch(() => {});
    }
  }
}

// =====================================================
// 2. RESET PASSWORD VIA EMAIL
// =====================================================
export async function sendPasswordReset(email: string): Promise<{ success: boolean; message: string }> {
  const res = await sendPasswordResetEmailSafe(email);
  return { success: res.success, message: res.message };
}

// =====================================================
// 3. RESET PASSWORD SISWA (dari Guru)
// =====================================================
export async function resetStudentPassword(email: string): Promise<{ success: boolean; message: string }> {
  const res = await sendPasswordResetEmailSafe(email);
  if (res.success) {
    return {
      success: true,
      message: `Link reset password terkirim ke ${res.email}. Minta siswa cek Inbox atau folder Spam/Promosi & klik tautan untuk buat password baru.`,
    };
  }
  return { success: false, message: res.message };
}

// =====================================================
// 4. HAPUS PROFIL USER
// =====================================================
export async function deleteUserProfile(uid: string): Promise<{ success: boolean; message: string }> {
  try {
    await deleteDoc(doc(db, 'users', uid));
    try { await deleteDoc(doc(db, 'userCredentials', uid)); } catch (_) { /* non-fatal */ }
    return { success: true, message: 'Profil user berhasil dihapus dari Firestore.' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Gagal menghapus profil.' };
  }
}

// =====================================================
// 5. PERBAIKI PROFIL SETENGAH JADI
// =====================================================
export async function repairUserProfile(
  uid: string,
  credentials: { email: string; displayName: string; password: string; role?: string; classId?: string; className?: string }
): Promise<{ success: boolean; message: string }> {
  try {
    const existingSnap = await getDoc(doc(db, 'users', uid));
    if (existingSnap.exists()) {
      return { success: false, message: 'Profil sudah ada, tidak perlu diperbaiki.' };
    }

    await setDoc(doc(db, 'users', uid), {
      uid,
      email: credentials.email.trim().toLowerCase(),
      displayName: credentials.displayName.trim(),
      role: credentials.role || 'Pemeran',
      classId: credentials.classId || '',
      classIds: credentials.classId ? [credentials.classId] : [],
      className: credentials.className || '',
      phone: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      repairedAt: new Date().toISOString(),
      note: 'Profil dipulihkan otomatis dari userCredentials',
    });

    return { success: true, message: `Profil ${credentials.displayName} berhasil dipulihkan.` };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Gagal memulihkan profil.' };
  }
}

// =====================================================
// 6. PERBAIKI SEMUA PROFIL YANG HILANG (BULK)
// =====================================================
export async function repairAllMissingProfiles(): Promise<{
  success: boolean;
  repaired: number;
  skipped: number;
  errors: string[];
  message: string;
}> {
  const errors: string[] = [];
  let repaired = 0;
  let skipped = 0;

  try {
    const credSnap = await getDocs(collection(db, 'userCredentials'));
    if (credSnap.empty) {
      return { success: true, repaired: 0, skipped: 0, errors: [], message: 'Tidak ada credentials tersimpan.' };
    }

    for (const credDoc of credSnap.docs) {
      const cred = credDoc.data();
      const uid = cred.uid || credDoc.id;

      try {
        const profileSnap = await getDoc(doc(db, 'users', uid));
        if (profileSnap.exists()) { skipped++; continue; }

        await setDoc(doc(db, 'users', uid), {
          uid,
          email: cred.email || '',
          displayName: cred.displayName || '(Tanpa Nama)',
          role: cred.role || 'Pemeran',
          classId: cred.classId || '',
          classIds: Array.isArray(cred.classIds) ? cred.classIds : (cred.classId ? [cred.classId] : []),
          className: cred.className || '',
          phone: '',
          createdAt: cred.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          repairedAt: new Date().toISOString(),
          note: 'Profil dipulihkan otomatis dari userCredentials',
        });
        repaired++;
      } catch (err: any) {
        errors.push(`${cred.email || uid}: ${err?.message || 'error'}`);
      }
    }

    return {
      success: true,
      repaired,
      skipped,
      errors,
      message: `Perbaikan selesai. ${repaired} profil dipulihkan, ${skipped} sudah OK${errors.length > 0 ? `, ${errors.length} error` : ''}.`,
    };
  } catch (err: any) {
    return {
      success: false, repaired, skipped, errors,
      message: 'Gagal: ' + (err?.message || 'Unknown'),
    };
  }
}

// =====================================================
// 7. AMBIL CREDENTIALS
// =====================================================
export async function getUserCredentials(uid: string): Promise<{
  success: boolean;
  password?: string;
  email?: string;
  displayName?: string;
  passwordOutOfSync?: boolean;
  passwordUpdatedAt?: string;
  message: string;
}> {
  try {
    const snap = await getDoc(doc(db, 'userCredentials', uid));
    if (!snap.exists()) {
      return { success: false, message: 'Kredensial tidak tersedia (siswa mungkin mendaftar sebelum fitur ini aktif).' };
    }
    const data = snap.data();
    return {
      success: true,
      password: data.password,
      email: data.email,
      displayName: data.displayName,
      passwordOutOfSync: !!data.passwordOutOfSync,
      passwordUpdatedAt: data.passwordUpdatedAt || data.updatedAt,
      message: 'OK',
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Gagal memuat kredensial.' };
  }
}

// =====================================================
// 8. GANTI PASSWORD SISWA LANGSUNG (CUSTOM ATAU ACAK)
// =====================================================
export function generateReadablePassword(length = 8): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = upper + lower + digits;
  const pick = (pool: string) => pool.charAt(Math.floor(Math.random() * pool.length));
  const chars = [pick(upper), pick(lower), pick(digits), pick(upper)];
  while (chars.length < length) {
    chars.push(pick(all));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export async function getAdminPasswordResetCapabilities(): Promise<{
  directAdminResetAvailable: boolean;
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch('/api/admin/auth-capabilities', {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timer);
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return { directAdminResetAvailable: false };
    }
    const data = await res.json();
    return { directAdminResetAvailable: Boolean(data?.directAdminResetAvailable) };
  } catch {
    return { directAdminResetAvailable: false };
  }
}

export interface ChangeStudentPasswordResult {
  success: boolean;
  mode?: 'direct' | 'reset_email';
  source?: 'server_admin' | 'client_sync' | 'reset_email';
  email?: string;
  password?: string;
  displayName?: string;
  requiresFallback?: boolean;
  adminNotConfigured?: boolean;
  reason?: 'missing_old_password' | 'old_password_mismatch' | 'auth_not_found' | 'too_many_requests' | 'error';
  message: string;
}

export async function changeStudentPasswordDirect(
  student: UserProfile,
  options?: {
    customNewPassword?: string;
    manualOldPassword?: string;
    sendResetEmailOnMismatch?: boolean;
  }
): Promise<ChangeStudentPasswordResult> {
  let credData: any = null;
  try {
    const credSnap = await getDoc(doc(db, 'userCredentials', student.uid));
    if (credSnap.exists()) credData = credSnap.data();
  } catch {
    /* ignore */
  }

  const candidateEmail = String(credData?.email || student.email || '').trim().toLowerCase();
  if (!candidateEmail || !EMAIL_FORMAT_REGEX.test(candidateEmail)) {
    return {
      success: false,
      requiresFallback: false,
      reason: 'error',
      message: 'Email siswa tidak valid atau belum terdaftar.',
    };
  }

  const cleanCustomNew = options?.customNewPassword !== undefined
    ? String(options.customNewPassword).replace(/[\u200B-\u200D\uFEFF\r\n]/g, '').trim()
    : '';

  if (options?.customNewPassword !== undefined && (cleanCustomNew.length < 6 || cleanCustomNew.length > 128)) {
    return {
      success: false,
      reason: 'error',
      email: candidateEmail,
      message: cleanCustomNew.length > 128
        ? 'Password baru maksimal 128 karakter.'
        : 'Password baru minimal 6 karakter.',
    };
  }

  const newPassword = cleanCustomNew || generateReadablePassword(8);
  const now = new Date().toISOString();
  const division = getDivisionFromRole(student.role || 'Pemeran');

  let serverAdminUnavailable = false;

  // 1. Prioritas utama: ubah langsung via server Firebase Admin (tanpa verifikasi password lama/email)
  if (!options?.manualOldPassword && !options?.sendResetEmailOnMismatch && auth.currentUser) {
    try {
      const idToken = await auth.currentUser.getIdToken();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch('/api/admin/set-student-password', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          studentUid: student.uid,
          newPassword,
        }),
      });
      clearTimeout(timer);

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const json = await res.json();
        if (res.ok && json?.ok) {
          const syncedEmail = json.email || candidateEmail;
          const syncedPwd = json.password || newPassword;
          if (!json.firestoreSyncedOnServer) {
            await setDoc(doc(db, 'userCredentials', student.uid), {
              uid: student.uid,
              email: syncedEmail,
              password: syncedPwd,
              previousPassword: null,
              passwordOutOfSync: false,
              passwordChangedByTeacher: true,
              passwordUpdatedAt: now,
              displayName: student.displayName,
              role: student.role,
              classId: student.classId || '',
              className: student.className || '',
              phone: student.phone || '',
              updatedAt: now,
            }, { merge: true }).catch(() => {});
          }
          return {
            success: true,
            mode: 'direct',
            source: 'server_admin',
            email: syncedEmail,
            password: syncedPwd,
            displayName: student.displayName,
            message: `Password baru untuk ${student.displayName} berhasil diperbarui langsung di Firebase Auth & Firestore dan siap langsung dipakai login.`,
          };
        }

        const errCode = String(json?.code || '');
        if (errCode === 'admin_not_configured' || errCode === 'admin_permission_denied' || res.status === 503) {
          serverAdminUnavailable = true;
        } else if (errCode === 'auth_user_not_found') {
          return {
            success: false,
            requiresFallback: false,
            reason: 'auth_not_found',
            email: candidateEmail,
            message: json?.error || 'Akun siswa tidak ditemukan di Firebase Authentication.',
          };
        } else if (res.status === 400 || res.status === 401 || res.status === 403) {
          return {
            success: false,
            requiresFallback: false,
            reason: 'error',
            email: candidateEmail,
            message: json?.error || 'Tidak memiliki izin untuk mengubah password siswa ini.',
          };
        } else {
          serverAdminUnavailable = true;
        }
      } else {
        // Static hosting (404 HTML) atau endpoint API tidak tersedia
        serverAdminUnavailable = true;
      }
    } catch {
      serverAdminUnavailable = true;
    }
  }

  // 2. Fallback sinkron client: gunakan kredensial tersimpan / password lama siswa via secondaryAuth
  const rawCandidates = [
    options?.manualOldPassword,
    options?.manualOldPassword?.trim(),
    credData?.password,
    typeof credData?.password === 'string' ? credData.password.trim() : undefined,
    credData?.previousPassword,
  ];
  const oldPasswordCandidates: string[] = [];
  for (const cand of rawCandidates) {
    if (typeof cand === 'string' && cand.length > 0 && !oldPasswordCandidates.includes(cand)) {
      oldPasswordCandidates.push(cand);
    }
  }

  if (oldPasswordCandidates.length > 0) {
    const SECONDARY_APP_NAME = `SecondaryStudentPwdApp_${Date.now()}`;
    let secondaryApp;
    let lastAuthCode = '';

    try {
      secondaryApp = initializeApp(firebaseConfig as any, SECONDARY_APP_NAME);
      const secondaryAuth = initializeAuth(secondaryApp, { persistence: inMemoryPersistence });

      let signedInUser: any = null;
      for (const oldPass of oldPasswordCandidates) {
        try {
          const credRes = await signInWithEmailAndPassword(secondaryAuth, candidateEmail, oldPass);
          signedInUser = credRes.user;
          break;
        } catch (signInErr: any) {
          lastAuthCode = signInErr?.code || '';
          if (lastAuthCode === 'auth/too-many-requests' || lastAuthCode === 'auth/network-request-failed') {
            throw signInErr;
          }
        }
      }

      if (signedInUser) {
        await updatePassword(signedInUser, newPassword);
        await signOut(secondaryAuth).catch(() => {});

        // Berhasil diubah langsung di Firebase Auth -> Simpan password terverifikasi ke userCredentials
        await setDoc(doc(db, 'userCredentials', student.uid), {
          uid: student.uid,
          email: candidateEmail,
          password: newPassword,
          previousPassword: null,
          passwordOutOfSync: false,
          passwordChangedByTeacher: true,
          passwordUpdatedAt: now,
          displayName: student.displayName,
          role: student.role,
          classId: student.classId || '',
          className: student.className || '',
          phone: student.phone || '',
          updatedAt: now,
        }, { merge: true });

        await setDoc(doc(db, 'users', student.uid), {
          uid: student.uid,
          email: candidateEmail,
          displayName: student.displayName,
          role: student.role || 'Pemeran',
          classId: student.classId || '',
          classIds: Array.isArray(student.classIds) && student.classIds.length > 0
            ? student.classIds
            : (student.classId ? [student.classId] : []),
          className: student.className || '',
          phone: student.phone || '',
          ...(division?.id ? { divisionId: student.divisionId || division.id } : {}),
          ...(division?.name ? { divisionName: student.divisionName || division.name } : {}),
          updatedAt: now,
        }, { merge: true }).catch(() => {});

        return {
          success: true,
          mode: 'direct',
          source: 'client_sync',
          email: candidateEmail,
          password: newPassword,
          displayName: student.displayName,
          message: `Password baru untuk ${student.displayName} berhasil disimpan di sistem login Firebase dan siap langsung dipakai.`,
        };
      }
    } catch (err: any) {
      const code = err?.code || lastAuthCode || '';
      if (code === 'auth/too-many-requests') {
        return {
          success: false,
          requiresFallback: true,
          adminNotConfigured: serverAdminUnavailable,
          reason: 'too_many_requests',
          email: candidateEmail,
          message: 'Terlalu banyak percobaan login pada akun ini. Tunggu beberapa menit atau kirim Link Reset Password ke email siswa.',
        };
      }
      if (code === 'auth/network-request-failed') {
        return {
          success: false,
          requiresFallback: false,
          reason: 'error',
          email: candidateEmail,
          message: 'Koneksi internet bermasalah saat memperbarui password. Silakan coba lagi.',
        };
      }
      console.warn('[changeStudentPasswordDirect] Auth mismatch:', code || err);
    } finally {
      if (secondaryApp) {
        await deleteApp(secondaryApp).catch(() => {});
      }
    }
  }

  // Tandai kredensial sebagai out-of-sync jika sebelumnya ada password tersimpan agar "Lihat Pass" tidak menyesatkan
  if (credData?.password && !credData?.passwordOutOfSync) {
    try {
      await setDoc(doc(db, 'userCredentials', student.uid), {
        passwordOutOfSync: true,
        passwordSyncCheckedAt: now,
      }, { merge: true });
    } catch { /* non-fatal */ }
  }

  if (options?.sendResetEmailOnMismatch) {
    const resetRes = await sendPasswordResetEmailSafe(candidateEmail);
    if (resetRes.success) {
      return {
        success: true,
        mode: 'reset_email',
        source: 'reset_email',
        email: candidateEmail,
        displayName: student.displayName,
        message: `Link reset password resmi telah dikirim ke ${candidateEmail}. Minta siswa membuka aplikasi Gmail/Inbox (cek juga Spam), klik tautan reset, buat kata sandi baru, lalu login kembali.`,
      };
    }
    return {
      success: false,
      requiresFallback: true,
      adminNotConfigured: serverAdminUnavailable,
      reason: 'error',
      email: candidateEmail,
      message: resetRes.message,
    };
  }

  const mismatchMsg = serverAdminUnavailable
    ? (oldPasswordCandidates.length > 0
        ? 'Password di Firestore tidak lagi cocok dengan akun login Firebase siswa (karena siswa sudah pernah mengubah/mereset password). Mengubah Firestore saja tidak bisa membuat siswa login karena verifikasi login dikelola oleh server Firebase Auth.'
        : 'Password lama siswa belum tercatat di Firestore dan izin admin server pada proyek Firebase belum aktif.')
    : (oldPasswordCandidates.length > 0
        ? 'Password tersimpan tidak lagi cocok dengan akun login siswa. Masukkan password terakhir siswa jika diketahui, atau kirim Link Reset Password ke email siswa.'
        : 'Password lama siswa belum tercatat di sistem. Masukkan password terakhir siswa jika diketahui, atau kirim Link Reset Password ke email siswa.');

  return {
    success: false,
    requiresFallback: true,
    adminNotConfigured: serverAdminUnavailable,
    reason: oldPasswordCandidates.length > 0 ? 'old_password_mismatch' : 'missing_old_password',
    email: candidateEmail,
    message: mismatchMsg,
  };
}

export async function changeStudentPasswordAuto(
  student: UserProfile,
  manualOldPassword?: string
): Promise<ChangeStudentPasswordResult> {
  return changeStudentPasswordDirect(student, {
    manualOldPassword,
    sendResetEmailOnMismatch: false,
  });
}