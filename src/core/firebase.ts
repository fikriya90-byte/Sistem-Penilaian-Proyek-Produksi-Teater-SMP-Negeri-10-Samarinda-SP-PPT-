// src/core/firebase.ts
import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAuth, Auth } from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  Firestore,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// ============================================================
// 1. INISIALISASI APP (SINGLETON)
// ============================================================
const app: FirebaseApp = getApps().length > 0
  ? getApps()[0]
  : initializeApp(firebaseConfig as any);

// ============================================================
// 2. AUTH
// ============================================================
export const auth: Auth = getAuth(app);

// ============================================================
// 3. FIRESTORE DENGAN PERSISTENT CACHE
// ============================================================
// Kunci penghematan kuota & dukungan semi-offline:
// - Data disimpan di IndexedDB (offline-first)
// - Query sama dalam sesi -> hemat read (dari cache lokal)
// - Multi-tab sync aman
// - Batas cache 40MB
let firestoreDb: Firestore;

try {
  firestoreDb = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
      cacheSizeBytes: 40 * 1024 * 1024,
    }),
    ignoreUndefinedProperties: true,
  });
} catch (err) {
  // Fallback aman untuk ESM (tanpa require CommonJS) jika IndexedDB diblokir
  console.warn('[Firebase] Persistent cache unavailable, using memory cache:', err);
  firestoreDb = getFirestore(app);
}

export const db: Firestore = firestoreDb;

// ============================================================
// 4. ERROR HANDLER
// ============================================================
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('[FirestoreError]', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreErrorMessage(err: any): string {
  const raw = String(err?.message || err || 'Terjadi kesalahan.');
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.error) {
        if (String(parsed.error).toLowerCase().includes('permission')) {
          return `Akses Firestore ditolak (${parsed.path || 'database'}). Pastikan Anda masih login atau hubungi Guru/Admin untuk sinkronisasi aturan Firestore.`;
        }
        return String(parsed.error);
      }
    } catch {
      /* ignore JSON parse error */
    }
  }
  if (raw.toLowerCase().includes('missing or insufficient permissions')) {
    return 'Izin Firestore ditolak (Missing or insufficient permissions). Silakan muat ulang halaman & login ulang, atau pastikan Rules Firestore terbaru sudah di-deploy.';
  }
  return raw;
}

// ============================================================
// 5. UTILITAS TAMBAHAN — CEK KONEKSI & BACA SERVER
// ============================================================
export async function getDocForceServer<T = any>(path: string): Promise<T | null> {
  try {
    const snap = await getDocFromServer(doc(db, path));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as T) : null;
  } catch (err) {
    console.warn('[getDocForceServer] failed:', err);
    return null;
  }
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  if (!auth.currentUser) return false;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('client is offline')) {
      console.warn('[Firebase] Koneksi server Firestore sedang offline, memakai cache lokal.');
      return false;
    }
    return false;
  }
}

if (typeof window !== 'undefined') {
  const logFlag = '__spppt_firebase_boot_logged';
  if (!(window as any)[logFlag]) {
    (window as any)[logFlag] = true;
    console.log('[Firebase] Persistent cache aktif (40MB) — mode semi-offline & hemat kuota.');
  }
}
