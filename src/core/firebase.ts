// src/core/firebase.ts
import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAuth, Auth } from 'firebase/auth';
import {
  initializeFirestore,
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
// ⚡ INI KUNCI PENGHEMATAN KUOTA:
// - Data disimpan di IndexedDB (offline-first)
// - Query sama dalam sesi → 0 read (dari cache)
// - Multi-tab sync aman
// - Batas cache 40MB
// ============================================================
let firestoreDb: Firestore;

try {
  firestoreDb = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
      cacheSizeBytes: 40 * 1024 * 1024, // 40 MB
    }),
    // Abaikan undefined, hemat bandwidth
    ignoreUndefinedProperties: true,
  });
} catch (err) {
  // Fallback jika IndexedDB diblokir (mode incognito, dll)
  // Tetap pakai memory cache bawaan
  console.warn('[Firebase] Persistent cache unavailable, using memory cache:', err);
  // Jika initializeFirestore sudah pernah dipanggil, pakai instance lama
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { getFirestore } = require('firebase/firestore');
  firestoreDb = getFirestore(app);
}

export const db: Firestore = firestoreDb;

// ============================================================
// 4. ERROR HANDLER (dipertahankan sesuai kontrak modul lain)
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

// ============================================================
// 5. UTILITAS TAMBAHAN — WAJIB BACA DARI SERVER
// ============================================================
// Untuk data kritis (mis. status pembayaran terkini), terkadang
// Anda butuh memastikan data FRESH dari server, bukan cache.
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

// ============================================================
// 6. LOG STATUS CACHE SAAT START
// ============================================================
if (typeof window !== 'undefined') {
  // Log hanya sekali saat boot
  const logFlag = '__spppt_firebase_boot_logged';
  if (!(window as any)[logFlag]) {
    (window as any)[logFlag] = true;
    console.log(
      '%c[Firebase]%c Persistent cache: AKTIF (40MB) — hemat kuota read',
      'background:#10b981;color:white;padding:2px 6px;border-radius:4px;font-weight:bold',
      'color:#10b981;font-weight:bold'
    );
  }
}
