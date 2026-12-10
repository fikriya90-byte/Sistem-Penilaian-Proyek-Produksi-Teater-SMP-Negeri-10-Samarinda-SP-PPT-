// src/services/firestoreService.ts
import {
  collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, query,
  setDoc, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../core/firebase';
import {
  AssessmentRecord, AttendanceRecord, AttendanceSession, AuditLogItem,
  BroadcastMessage, ClassRoom, ProductionDocument, ProductionProject,
  PromptBookScene, ScheduleEvent, StudentComplaint, SystemNotification,
  TaskItem, UserProfile, UserRole,
} from '../core/types';
import { normalizeUserRole } from '../core/constants';
import { CacheKeys, getCached, invalidateCache, isBrowserOnline, setCached } from '../core/offlineCache';

const USERS_TTL_MS = 10 * 60 * 1000;
const CLASSES_TTL_MS = 10 * 60 * 1000;
const pendingUsersFetch = new Map<string, Promise<UserProfile[]>>();
let pendingClassesFetch: Promise<ClassRoom[]> | null = null;

export function invalidateUsersCache(classId?: string): void {
  if (classId) {
    invalidateCache(CacheKeys.usersByClass(classId));
  } else {
    invalidateCache('users:');
  }
}

export function invalidateClassesCache(): void {
  invalidateCache(CacheKeys.classes());
}

// ==========================================
// SANITIZE
// ==========================================
function sanitizeData<T extends Record<string, any>>(data: T): T {
  const cleaned: any = {};
  for (const key in data) {
    if (Object.prototype.hasOwnProperty.call(data, key) &&
        data[key] !== undefined && data[key] !== null) {
      cleaned[key] = data[key];
    }
  }
  return cleaned as T;
}

// ==========================================
// ROLE → DIVISI MAPPING
// ==========================================
const ROLE_DIV_MAP: Record<string, { id: string; name: any }> = {
  'Pimpinan Produksi': { id: 'div-inti', name: 'Pengurus Inti' },
  'Sekretaris': { id: 'div-inti', name: 'Pengurus Inti' },
  'Bendahara': { id: 'div-inti', name: 'Pengurus Inti' },
  'Sutradara': { id: 'div-pemain', name: 'Pemeran' },
  'Asisten Sutradara': { id: 'div-pemain', name: 'Pemeran' },
  'Pemain': { id: 'div-pemain', name: 'Pemeran' },
  'Pemeran': { id: 'div-pemain', name: 'Pemeran' },
  'Koordinator Perlengkapan': { id: 'div-perlengkapan', name: 'Perlengkapan' },
  'Anggota Perlengkapan': { id: 'div-perlengkapan', name: 'Perlengkapan' },
  'Koordinator Publikasi': { id: 'div-pubdok', name: 'Publikasi & Dokumentasi' },
  'Anggota Publikasi': { id: 'div-pubdok', name: 'Publikasi & Dokumentasi' },
  'Koordinator Tata Panggung': { id: 'div-panggung', name: 'Tata Panggung' },
  'Anggota Tata Panggung': { id: 'div-panggung', name: 'Tata Panggung' },
  'Koordinator Tata Rias': { id: 'div-rias', name: 'Tata Rias' },
  'Anggota Tata Rias': { id: 'div-rias', name: 'Tata Rias' },
  'Koordinator Tata Busana': { id: 'div-busana', name: 'Tata Busana' },
  'Anggota Tata Busana': { id: 'div-busana', name: 'Tata Busana' },
  'Koordinator Tata Musik': { id: 'div-musik', name: 'Tata Musik & Suara' },
  'Anggota Tata Musik': { id: 'div-musik', name: 'Tata Musik & Suara' },
};

function enrichUser(u: UserProfile): UserProfile {
  const normalizedRole = normalizeUserRole(u.role) as UserRole;
  const mapped = ROLE_DIV_MAP[normalizedRole];
  return {
    ...u,
    role: normalizedRole,
    divisionId: u.divisionId || mapped?.id || '',
    divisionName: u.divisionName || mapped?.name || 'Pemeran',
    classIds: Array.isArray(u.classIds) ? u.classIds : (u.classId ? [u.classId] : []),
  };
}

// ==========================================
// USERS (CACHED & DEDUPLICATED)
// ==========================================
export async function fetchUsersByClass(classId: string, forceRefresh = false): Promise<UserProfile[]> {
  if (!classId) return [];

  const cacheKey = CacheKeys.usersByClass(classId);
  const cached = getCached<UserProfile[]>(cacheKey, USERS_TTL_MS, true);

  if (!forceRefresh && cached.data && (!cached.isStale || !isBrowserOnline())) {
    return cached.data;
  }

  if (!isBrowserOnline()) {
    return cached.data || [];
  }

  const existingPromise = pendingUsersFetch.get(classId);
  if (existingPromise && !forceRefresh) {
    return existingPromise;
  }

  const run = (async (): Promise<UserProfile[]> => {
    const found: Record<string, UserProfile> = {};

    try {
      const [primarySnap, secondarySnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), where('classId', '==', classId))).catch(() => null),
        getDocs(query(collection(db, 'users'), where('classIds', 'array-contains', classId))).catch(() => null),
      ]);

      primarySnap?.docs.forEach(d => {
        found[d.id] = enrichUser({ ...d.data(), uid: d.id } as UserProfile);
      });
      secondarySnap?.docs.forEach(d => {
        if (!found[d.id]) {
          found[d.id] = enrichUser({ ...d.data(), uid: d.id } as UserProfile);
        }
      });

      if (Object.keys(found).length === 0) {
        try {
          const classSnap = await getDoc(doc(db, 'classes', classId));
          const className = classSnap.exists() ? (classSnap.data().name as string | undefined) : undefined;
          if (className) {
            const qLegacy = query(collection(db, 'users'), where('className', '==', className));
            const legacySnap = await getDocs(qLegacy);
            legacySnap.docs.forEach(d => {
              found[d.id] = enrichUser({ ...d.data(), uid: d.id } as UserProfile);
            });
          }
        } catch (err) {
          console.warn('fetchUsersByClass: legacy className fallback failed:', err);
        }
      }

      const sorted = Object.values(found).sort((a, b) => (a.displayName || '').localeCompare(b.displayName || ''));
      if (sorted.length > 0 || !cached.data) {
        setCached(cacheKey, sorted);
      }
      return sorted;
    } catch (err) {
      console.warn('fetchUsersByClass error, fallback cache:', err);
      return cached.data || [];
    } finally {
      pendingUsersFetch.delete(classId);
    }
  })();

  pendingUsersFetch.set(classId, run);
  return run;
}

export async function repairUsersForClass(classId: string, className: string): Promise<{ fixed: number; total: number }> {
  let fixed = 0, total = 0;
  try {
    const users = await fetchUsersByClass(classId, true);
    const batch = writeBatch(db);
    users.forEach(u => {
      total++;
      if (u.classId !== classId || u.className !== className) {
        batch.update(doc(db, 'users', u.uid), {
          classId,
          classIds: Array.isArray(u.classIds) ? Array.from(new Set([...u.classIds, classId])) : [classId],
          className,
          updatedAt: new Date().toISOString(),
        });
        fixed++;
      }
    });
    if (fixed > 0) {
      await batch.commit();
      invalidateUsersCache(classId);
    }
  } catch (err) {
    console.error('repairUsersForClass error:', err);
    throw err;
  }
  return { fixed, total };
}

export async function fetchAllUsers(): Promise<UserProfile[]> {
  try {
    const snap = await getDocs(collection(db, 'users'));
    return snap.docs.map(d => enrichUser({ ...d.data(), uid: d.id } as UserProfile));
  } catch (error) { handleFirestoreError(error, OperationType.LIST, 'users'); }
}

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return enrichUser({ ...snap.data(), uid: snap.id } as UserProfile);
  } catch (error) { handleFirestoreError(error, OperationType.GET, `users/${uid}`); }
}

export async function updateUserProfile(uid: string, data: Partial<UserProfile>): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), sanitizeData({ ...data, updatedAt: new Date().toISOString() }));
    invalidateUsersCache(data.classId);
  } catch (error) { handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`); }
}

const CLASSES_CACHE_KEY = 'spppt-classes-cache';

export async function fetchClasses(forceRefresh = false): Promise<ClassRoom[]> {
  const cachedV1 = getCached<ClassRoom[]>(CacheKeys.classes(), CLASSES_TTL_MS, true);
  const readLegacyCache = (): ClassRoom[] => {
    try {
      const raw = localStorage.getItem(CLASSES_CACHE_KEY);
      if (raw) return JSON.parse(raw) as ClassRoom[];
    } catch { /* ignore */ }
    return [];
  };

  if (!auth.currentUser || !isBrowserOnline()) {
    return cachedV1.data || readLegacyCache();
  }

  if (!forceRefresh && cachedV1.data && !cachedV1.isStale) {
    return cachedV1.data;
  }

  if (pendingClassesFetch && !forceRefresh) {
    return pendingClassesFetch;
  }

  pendingClassesFetch = (async () => {
    try {
      const snap = await getDocs(collection(db, 'classes'));
      const list = snap.docs
        .map(d => ({ ...d.data(), id: d.id } as ClassRoom))
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      setCached(CacheKeys.classes(), list);
      try { localStorage.setItem(CLASSES_CACHE_KEY, JSON.stringify(list)); } catch { /* ignore */ }
      return list;
    } catch (error) {
      const fallback = cachedV1.data || readLegacyCache();
      if (fallback.length > 0) return fallback;
      handleFirestoreError(error, OperationType.LIST, 'classes');
      return [];
    } finally {
      pendingClassesFetch = null;
    }
  })();

  return pendingClassesFetch;
}

// ==========================================
// PRODUCTION
// ==========================================
export async function fetchProductionByClass(classId: string): Promise<ProductionProject | null> {
  try {
    const q = query(collection(db, 'productions'), where('classId', '==', classId));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return { ...snap.docs[0].data(), id: snap.docs[0].id } as ProductionProject;
  } catch (error) { handleFirestoreError(error, OperationType.GET, 'productions'); }
}

export async function updateProductionStage(prodId: string, stage: any): Promise<void> {
  try {
    await updateDoc(doc(db, 'productions', prodId), { currentStage: stage, updatedAt: new Date().toISOString() });
  } catch (error) { handleFirestoreError(error, OperationType.UPDATE, `productions/${prodId}`); }
}

// ==========================================
// TASKS
// ==========================================
export function subscribeTasksByClass(
  classId: string,
  onUpdate: (tasks: TaskItem[]) => void,
  onError?: (err: any) => void
) {
  const q = query(collection(db, 'tasks'), where('classId', '==', classId));
  return onSnapshot(q, snap => {
    const tasks = snap.docs.map(d => ({ ...d.data(), id: d.id } as TaskItem));
    const now = new Date().getTime();
    onUpdate(tasks.map(t => (t.status !== 'APPROVED' && new Date(t.dueDate).getTime() < now) ? { ...t, status: 'OVERDUE' as const } : t));
  }, error => {
    console.warn('[subscribeTasksByClass] error:', error);
    if (onError) onError(error);
  });
}

export async function createTask(task: Omit<TaskItem, 'id'>): Promise<string> {
  try {
    const newRef = doc(collection(db, 'tasks'));
    await setDoc(newRef, sanitizeData({ ...task, id: newRef.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }));
    return newRef.id;
  } catch (error) { handleFirestoreError(error, OperationType.CREATE, 'tasks'); }
}

export async function updateTask(taskId: string, data: Partial<TaskItem>): Promise<void> {
  try { await updateDoc(doc(db, 'tasks', taskId), sanitizeData({ ...data, updatedAt: new Date().toISOString() })); }
  catch (error) { handleFirestoreError(error, OperationType.UPDATE, `tasks/${taskId}`); }
}

export async function deleteTask(taskId: string): Promise<void> {
  try { await deleteDoc(doc(db, 'tasks', taskId)); }
  catch (error) { handleFirestoreError(error, OperationType.DELETE, `tasks/${taskId}`); }
}

// ==========================================
// DEADLINES
// ==========================================
export function subscribeDeadlinesByClass(
  classId: string,
  onUpdate: (deadlines: any[]) => void,
  onError?: (err: any) => void
) {
  const q = query(collection(db, 'deadlines'), where('classId', '==', classId));
  return onSnapshot(q,
    snap => { onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id }))); },
    error => {
      console.warn('[subscribeDeadlinesByClass] error:', error);
      if (onError) onError(error);
    }
  );
}

export function subscribeDeadlineSubmissionsByClass(
  classId: string,
  onUpdate: (subs: any[]) => void,
  onError?: (err: any) => void
) {
  const q = query(collection(db, 'deadlineSubmissions'), where('classId', '==', classId));
  return onSnapshot(q,
    snap => { onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id }))); },
    error => {
      console.warn('[subscribeDeadlineSubmissionsByClass] error:', error);
      if (onError) onError(error);
    }
  );
}

// ==========================================
// ASSESSMENTS
// ==========================================
export function subscribeAssessments(
  classId: string,
  onUpdate: (assessments: AssessmentRecord[]) => void,
  onError?: (err: any) => void
) {
  const q = query(collection(db, 'assessments'), where('classId', '==', classId));
  return onSnapshot(q,
    snap => { onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id } as AssessmentRecord))); },
    error => {
      console.warn('[subscribeAssessments] error:', error);
      if (onError) onError(error);
    }
  );
}

export async function saveAssessment(assessment: Omit<AssessmentRecord, 'id'>): Promise<string> {
  try {
    const customId = `${assessment.assessorId}_${assessment.studentId}_${assessment.stage}`;
    const targetRef = doc(db, 'assessments', customId);
    const existing = await getDoc(targetRef);
    if (existing.exists()) {
      const oldData = existing.data();
      const histRef = doc(collection(db, 'assessmentHistory'));
      await setDoc(histRef, sanitizeData({ ...oldData, id: histRef.id, originalId: customId, supersededAt: new Date().toISOString(), supersededBy: assessment.assessorId }));
    }
    const version = existing.exists() ? ((existing.data()?.version || 1) + 1) : 1;
    const fullRecord: AssessmentRecord = {
      ...assessment, id: customId, version,
      updatedAt: new Date().toISOString(),
      createdAt: existing.exists() ? existing.data()?.createdAt : new Date().toISOString(),
    };
    await setDoc(targetRef, sanitizeData(fullRecord));
    return customId;
  } catch (error) { handleFirestoreError(error, OperationType.CREATE, 'assessments'); }
}

export function subscribeAssessmentHistory(classId: string, onUpdate: (records: any[]) => void) {
  const q = query(collection(db, 'assessmentHistory'), where('classId', '==', classId));
  return onSnapshot(q, snap => onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id }))));
}

// ==========================================
// ATTENDANCE (PRESENSI) — REVISI LENGKAP
// ==========================================

export function getExpectedStudentsForSession(
  session: any,
  allStudents: UserProfile[]
): UserProfile[] {
  const scope = session?.targetScope || 'SEMUA';
  switch (scope) {
    case 'SEMUA': return allStudents;
    case 'PEMAIN_MUSIK': return allStudents.filter(u =>
      u.role === 'Pemeran' || u.role === 'Sutradara' || u.role === 'Asisten Sutradara' || u.divisionName === 'Tata Musik & Suara');
    case 'PENGURUS_INTI':
    case 'PIMPINAN': return allStudents.filter(u => ['Pimpinan Produksi', 'Sekretaris', 'Bendahara'].includes(u.role));
    case 'DIVISI': return session.targetDivision ? allStudents.filter(u => u.divisionName === session.targetDivision) : [];
    case 'PERAN': return session.targetRole ? allStudents.filter(u => u.role === session.targetRole) : [];
    case 'CUSTOM': {
      const tr: string[] = session.targetRoles || [];
      const td: string[] = session.targetDivisions || [];
      const tu: string[] = session.targetUserIds || [];
      return allStudents.filter(u => tr.includes(u.role) || (u.divisionName && td.includes(u.divisionName)) || tu.includes(u.uid));
    }
    default: return allStudents;
  }
}

export function canFillAttendanceFor(
  session: any,
  fillerRole: string,
  targetUserId: string
): { allowed: boolean; reason?: string } {
  const canOnBehalf = [
    'Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin',
    'Pimpinan Produksi', 'Sekretaris',
  ].includes(fillerRole);
  if (!canOnBehalf) return { allowed: false, reason: 'Hanya Guru, Pimpro, atau Sekretaris yang dapat mengisi absen untuk orang lain.' };
  return { allowed: true };
}

export function subscribeAttendanceSessions(
  classId: string,
  onUpdate: (sessions: AttendanceSession[]) => void,
  onError?: (err: any) => void
) {
  const q = query(collection(db, 'attendanceSessions'), where('classId', '==', classId));
  return onSnapshot(q, snap => {
    const list = snap.docs.map(d => ({ ...d.data(), id: d.id } as AttendanceSession));
    list.sort((a: any, b: any) => {
      const da = a.date || a.startAt || a.createdAt || '';
      const db_ = b.date || b.startAt || b.createdAt || '';
      return new Date(db_).getTime() - new Date(da).getTime();
    });
    onUpdate(list);
  }, error => {
    console.warn('[subscribeAttendanceSessions] error:', error);
    if (onError) onError(error);
  });
}

export async function createAttendanceSession(
  session: Omit<AttendanceSession, 'id'>,
  creatorInfo?: { uid: string; displayName: string; role: string }
): Promise<string> {
  try {
    const newRef = doc(collection(db, 'attendanceSessions'));
    const payload = sanitizeData({
      ...session,
      id: newRef.id,
      createdAt: new Date().toISOString(),
      createdBy: creatorInfo?.uid || '',
      creatorName: creatorInfo?.displayName || '',
      creatorRole: creatorInfo?.role || '',
      isOpen: true,
    });
    await setDoc(newRef, payload);
    return newRef.id;
  } catch (error) { handleFirestoreError(error, OperationType.CREATE, 'attendanceSessions'); }
}

export async function closeAttendanceSession(sessionId: string): Promise<{ autoMarked: number; expectedCount: number }> {
  try {
    const sessionRef = doc(db, 'attendanceSessions', sessionId);
    const sessionSnap = await getDoc(sessionRef);
    if (!sessionSnap.exists()) throw new Error('Session tidak ditemukan');
    const session: any = sessionSnap.data();

    if (session.isOpen === false) {
      console.warn('[closeAttendanceSession] Session sudah ditutup sebelumnya.');
      return { autoMarked: 0, expectedCount: session.expectedCount || 0 };
    }

    const classId = session.classId;
    const users = await fetchUsersByClass(classId);
    const allStudents = users.filter(u => !['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(u.role));
    const expectedStudents = getExpectedStudentsForSession(session, allStudents);

    const recordsSnap = await getDocs(query(collection(db, 'attendanceRecords'), where('sessionId', '==', sessionId)));
    const recorded = new Set(recordsSnap.docs.map(d => d.data().studentId));

    const batch = writeBatch(db);
    let autoMarked = 0;
    expectedStudents.forEach(s => {
      if (!recorded.has(s.uid)) {
        const recId = `${sessionId}_${s.uid}`;
        batch.set(doc(db, 'attendanceRecords', recId), {
          id: recId,
          sessionId,
          studentId: s.uid,
          studentName: s.displayName,
          classId,
          status: 'Alpa',
          timestamp: new Date().toISOString(),
          autoMarked: true,
          autoMarkedAt: new Date().toISOString(),
          targetScope: session.targetScope || 'SEMUA',
        });
        autoMarked++;
      }
    });

    batch.update(sessionRef, {
      isOpen: false,
      closedAt: new Date().toISOString(),
      autoMarkedCount: autoMarked,
      expectedCount: expectedStudents.length,
    });

    await batch.commit();
    return { autoMarked, expectedCount: expectedStudents.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `attendanceSessions/${sessionId}`);
    return { autoMarked: 0, expectedCount: 0 };
  }
}

export function subscribeAttendanceRecords(
  sessionId: string,
  onUpdate: (records: AttendanceRecord[]) => void
) {
  const q = query(collection(db, 'attendanceRecords'), where('sessionId', '==', sessionId));
  return onSnapshot(q,
    snap => onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id } as AttendanceRecord))),
    error => { console.warn('[subscribeAttendanceRecords] error:', error); }
  );
}

export function subscribeAllAttendanceRecords(
  classId: string,
  onUpdate: (records: AttendanceRecord[]) => void
) {
  const q = query(collection(db, 'attendanceRecords'), where('classId', '==', classId));
  return onSnapshot(q,
    snap => onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id } as AttendanceRecord))),
    error => { console.warn('[subscribeAllAttendanceRecords] error:', error); }
  );
}

export async function submitAttendanceRecord(
  record: Omit<AttendanceRecord, 'id'> & {
    filledBy?: string;
    filledByName?: string;
    filledByRole?: string;
  }
): Promise<void> {
  try {
    const sessionSnap = await getDoc(doc(db, 'attendanceSessions', record.sessionId));
    if (!sessionSnap.exists()) throw new Error('Session tidak ditemukan');
    const session = sessionSnap.data();

    if (!session.isOpen) throw new Error('Session sudah ditutup, tidak bisa mengisi');

    if (record.filledBy && record.filledBy !== record.studentId) {
      const check = canFillAttendanceFor(session, record.filledByRole || '', record.studentId);
      if (!check.allowed) throw new Error(check.reason || 'Tidak berhak mengisi absen untuk orang lain');
    } else if (record.studentId) {
      // A student can only submit attendance for their own UID.
      // On-behalf entries are handled through bulkFillAttendance.
    }

    const classId = (record as any).classId || session.classId;
    const recId = `${record.sessionId}_${record.studentId}`;
    const payload = sanitizeData({
      ...record,
      classId,
      id: recId,
      timestamp: new Date().toISOString(),
      isOnBehalf: !!(record.filledBy && record.filledBy !== record.studentId),
    });
    await setDoc(doc(db, 'attendanceRecords', recId), payload, { merge: true });
  } catch (error: any) {
    const businessErrors = ['tidak ditemukan', 'sudah ditutup', 'tidak terdaftar', 'Tidak berhak', 'Hanya Guru'];
    if (businessErrors.some(msg => error?.message?.includes(msg))) throw error;
    handleFirestoreError(error, OperationType.CREATE, 'attendanceRecords');
  }
}

export async function bulkFillAttendance(
  sessionId: string,
  fillerInfo: { uid: string; displayName: string; role: string },
  entries: Array<{ studentId: string; studentName: string; status: 'Hadir' | 'Izin' | 'Sakit' | 'Alpa' }>
): Promise<{ filled: number; errors: string[] }> {
  const errors: string[] = [];
  let filled = 0;

  try {
    const sessionSnap = await getDoc(doc(db, 'attendanceSessions', sessionId));
    if (!sessionSnap.exists()) return { filled: 0, errors: ['Session tidak ditemukan'] };
    const session = sessionSnap.data();

    if (!session.isOpen) return { filled: 0, errors: ['Session sudah ditutup'] };

    const check = canFillAttendanceFor(session, fillerInfo.role, '');
    if (!check.allowed) return { filled: 0, errors: [check.reason || 'Tidak berhak'] };

    const users = await fetchUsersByClass(session.classId);
    const allStudents = users.filter(u => !['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(u.role));
    const expected = getExpectedStudentsForSession(session, allStudents);
    const validIds = new Set(expected.map(s => s.uid));

    const validEntries = entries.filter(e => {
      if (!validIds.has(e.studentId)) {
        errors.push(`${e.studentName}: tidak terdaftar di sesi ini`);
        return false;
      }
      return true;
    });

    if (validEntries.length === 0) return { filled: 0, errors };

    const batch = writeBatch(db);
    validEntries.forEach(e => {
      const recId = `${sessionId}_${e.studentId}`;
      batch.set(doc(db, 'attendanceRecords', recId), {
        id: recId,
        sessionId,
        studentId: e.studentId,
        studentName: e.studentName,
        classId: session.classId,
        status: e.status,
        timestamp: new Date().toISOString(),
        isOnBehalf: true,
        filledBy: fillerInfo.uid,
        filledByName: fillerInfo.displayName,
        filledByRole: fillerInfo.role,
        targetScope: session.targetScope || 'SEMUA',
      });
      filled++;
    });

    await batch.commit();
    return { filled, errors };
  } catch (err: any) {
    return { filled, errors: [err?.message || 'Unknown error'] };
  }
}

// ==========================================
// STAGE MANAGER CONFIG
// ==========================================

export interface StageConfig {
  activeStage: 'PERSIAPAN' | 'PELAKSANAAN' | 'PERTUNJUKAN' | 'PASCA';
  deadlines: Record<string, { active: boolean; startDate?: string; endDate?: string; notes?: string }>;
  updatedAt?: string;
  updatedBy?: string;
}

export function subscribeStageConfig(
  classId: string,
  onUpdate: (config: StageConfig | null) => void,
  onError?: (err: any) => void
) {
  const ref = doc(db, 'classes', classId);
  return onSnapshot(ref,
    snap => onUpdate(snap.exists() ? (snap.data().stageManager as StageConfig | null) : null),
    error => {
      console.warn('[subscribeStageConfig] error:', error);
      if (onError) onError(error);
    }
  );
}

export async function saveStageConfig(
  classId: string,
  config: StageConfig,
  updatedBy: { uid: string; displayName: string }
): Promise<void> {
  const ref = doc(db, 'classes', classId);
  await setDoc(ref, {
    stageManager: {
      ...config,
      updatedAt: new Date().toISOString(),
      updatedBy: updatedBy.displayName,
      updatedByUid: updatedBy.uid,
    }
  }, { merge: true });
}

// ==========================================
// SCHEDULES
// ==========================================
export function subscribeSchedules(classId: string, onUpdate: (schedules: ScheduleEvent[]) => void) {
  const q = query(collection(db, 'schedules'), where('classId', '==', classId));
  return onSnapshot(q,
    snap => onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id } as ScheduleEvent))),
    error => { console.warn('[subscribeSchedules] error:', error); }
  );
}

export async function createSchedule(event: Omit<ScheduleEvent, 'id'>): Promise<string> {
  try {
    const newRef = doc(collection(db, 'schedules'));
    await setDoc(newRef, sanitizeData({ ...event, id: newRef.id, createdAt: new Date().toISOString() }));
    return newRef.id;
  } catch (error) { handleFirestoreError(error, OperationType.CREATE, 'schedules'); }
}

export async function deleteSchedule(id: string): Promise<void> {
  try { await deleteDoc(doc(db, 'schedules', id)); }
  catch (error) { handleFirestoreError(error, OperationType.DELETE, `schedules/${id}`); }
}

// ==========================================
// DOCUMENTS & DRIVE
// ==========================================
export function subscribeDocuments(classId: string, onUpdate: (docs: ProductionDocument[]) => void) {
  const q = query(collection(db, 'documents'), where('classId', '==', classId));
  return onSnapshot(q,
    snap => onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id } as ProductionDocument))),
    error => { console.warn('[subscribeDocuments] error:', error); }
  );
}

export async function uploadDocumentMeta(docData: Omit<ProductionDocument, 'id'>): Promise<string> {
  try {
    const newRef = doc(collection(db, 'documents'));
    await setDoc(newRef, sanitizeData({ ...docData, id: newRef.id, createdAt: new Date().toISOString() }));
    return newRef.id;
  } catch (error) { handleFirestoreError(error, OperationType.CREATE, 'documents'); }
}

export function subscribeDriveSubmissions(
  classId: string,
  onUpdate: (subs: any[]) => void,
  onError?: (err: any) => void
) {
  const q = query(collection(db, 'driveSubmissions'), where('classId', '==', classId));
  return onSnapshot(q, snap => {
    const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    list.sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    onUpdate(list);
  }, error => {
    console.warn('[subscribeDriveSubmissions] error:', error);
    if (onError) onError(error);
  });
}

// ==========================================
// NOTIFICATIONS
// ==========================================
export function subscribeNotifications(userId: string, onUpdate: (notifs: SystemNotification[]) => void) {
  const q = query(collection(db, 'notifications'), where('userId', '==', userId), limit(120));
  return onSnapshot(q, snap => {
    const items = snap.docs.map(d => ({ ...d.data(), id: d.id } as SystemNotification));
    items.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    onUpdate(items);
  }, error => { console.warn('[subscribeNotifications] error:', error); });
}

export async function markNotificationAsRead(notifId: string): Promise<void> {
  try { await updateDoc(doc(db, 'notifications', notifId), { read: true }); }
  catch (error) { handleFirestoreError(error, OperationType.UPDATE, `notifications/${notifId}`); }
}

export async function markAllNotificationsAsRead(userId: string): Promise<number> {
  try {
    const q = query(collection(db, 'notifications'), where('userId', '==', userId), where('read', '==', false));
    const snap = await getDocs(q);
    if (snap.empty) return 0;
    const batch = writeBatch(db);
    snap.docs.forEach(d => batch.update(d.ref, { read: true }));
    await batch.commit();
    return snap.size;
  } catch (error) { console.warn('markAllNotificationsAsRead error:', error); return 0; }
}

export async function createNotification(notif: Omit<SystemNotification, 'id'>): Promise<void> {
  try {
    const newRef = doc(collection(db, 'notifications'));
    await setDoc(newRef, sanitizeData({ ...notif, id: newRef.id }));
  } catch (error) { handleFirestoreError(error, OperationType.CREATE, 'notifications'); }
}

export async function notifyTeachers(classId: string, notif: any): Promise<void> {
  try {
    const users = await fetchUsersByClass(classId);
    const guruList = users.filter(u => u.role === 'Guru Pengampu' || u.role === 'Admin' || u.role === 'Super Admin');
    if (guruList.length === 0) return;
    const batch = writeBatch(db);
    guruList.forEach(u => {
      const notifRef = doc(collection(db, 'notifications'));
      batch.set(notifRef, sanitizeData({
        id: notifRef.id, userId: u.uid, classId, title: notif.title, message: notif.message,
        category: notif.category, read: false, link: notif.link || '', createdAt: new Date().toISOString(),
      }));
    });
    await batch.commit();
  } catch (err) { console.warn('notifyTeachers error:', err); }
}

export async function notifyUsers(userIds: string[], notif: any): Promise<void> {
  if (userIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    userIds.forEach(uid => {
      const notifRef = doc(collection(db, 'notifications'));
      batch.set(notifRef, sanitizeData({
        id: notifRef.id,
        userId: uid,
        classId: notif.classId || '',
        title: notif.title,
        message: notif.message,
        category: notif.category,
        read: false,
        link: notif.link || '',
        createdAt: new Date().toISOString(),
      }));
    });
    await batch.commit();
  } catch (err) { console.warn('notifyUsers error:', err); }
}

// ==========================================
// BROADCASTS & COMPLAINTS
// ==========================================
export function subscribeBroadcasts(classId: string, onUpdate: (broadcasts: BroadcastMessage[]) => void) {
  const q = query(collection(db, 'broadcasts'), where('classId', '==', classId));
  return onSnapshot(q,
    snap => onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id } as BroadcastMessage))),
    error => { console.warn('[subscribeBroadcasts] error:', error); }
  );
}

export async function sendBroadcast(msg: Omit<BroadcastMessage, 'id'>): Promise<void> {
  try {
    const newRef = doc(collection(db, 'broadcasts'));
    await setDoc(newRef, sanitizeData({ ...msg, id: newRef.id, createdAt: new Date().toISOString() }));
  } catch (error) { handleFirestoreError(error, OperationType.CREATE, 'broadcasts'); }
}

export function subscribeComplaints(classId: string, onUpdate: (complaints: StudentComplaint[]) => void) {
  const q = query(collection(db, 'complaints'), where('classId', '==', classId));
  return onSnapshot(q,
    snap => onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id } as StudentComplaint))),
    error => { console.warn('[subscribeComplaints] error:', error); }
  );
}

export async function submitComplaint(data: Omit<StudentComplaint, 'id'>): Promise<string> {
  try {
    const newRef = doc(collection(db, 'complaints'));
    await setDoc(newRef, sanitizeData({ ...data, id: newRef.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }));
    return newRef.id;
  } catch (error) { handleFirestoreError(error, OperationType.CREATE, 'complaints'); }
}

export async function replyComplaint(id: string, response: string, status: 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED', respondedBy: string): Promise<void> {
  try { await updateDoc(doc(db, 'complaints', id), sanitizeData({ teacherResponse: response, status, respondedBy, updatedAt: new Date().toISOString() })); }
  catch (error) { handleFirestoreError(error, OperationType.UPDATE, `complaints/${id}`); }
}

// ==========================================
// PROMPT BOOK & AUDIT
// ==========================================
export function subscribePromptBooks(classId: string, onUpdate: (books: PromptBookScene[]) => void) {
  const q = query(collection(db, 'promptBooks'), where('classId', '==', classId));
  return onSnapshot(q,
    snap => onUpdate(snap.docs.map(d => ({ ...d.data(), id: d.id } as PromptBookScene))),
    error => { console.warn('[subscribePromptBooks] error:', error); }
  );
}

export async function savePromptBookScene(sceneData: PromptBookScene): Promise<void> {
  try { await setDoc(doc(db, 'promptBooks', sceneData.id), sanitizeData({ ...sceneData, updatedAt: new Date().toISOString() })); }
  catch (error) { handleFirestoreError(error, OperationType.WRITE, `promptBooks/${sceneData.id}`); }
}

export async function recordAuditLog(log: Omit<AuditLogItem, 'id' | 'timestamp'> & { timestamp?: string }): Promise<void> {
  try {
    const newRef = doc(collection(db, 'auditLogs'));
    await setDoc(newRef, sanitizeData({ ...log, id: newRef.id, timestamp: log.timestamp || new Date().toISOString() }));
  } catch (error) {
    console.warn('Non-fatal audit log write error:', error);
  }
}
