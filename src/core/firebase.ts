import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAuth, Auth } from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  memoryLocalCache,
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
// 3. STORAGE KEYS & INDEXEDDB RECOVERY UTILITIES
// ============================================================
export const FIRESTORE_CACHE_FALLBACK_KEY = 'spppt_firestore_cache_fallback';
export const FIRESTORE_IDB_ERROR_TS_KEY = 'spppt_last_idb_error_ts';

/**
 * Cek apakah sebuah error berasal dari IndexedDB transaksi / versi yang gagal di peramban.
 */
export function isIndexedDbError(err: any): boolean {
  if (!err) return false;
  const msg = String(err?.message || err?.error || err?.name || err || '').toLowerCase();
  return (
    msg.includes('indexeddbtransactionerror') ||
    msg.includes('aborterror') ||
    msg.includes('version change transaction was aborted') ||
    msg.includes('upgradeneeded event handler') ||
    msg.includes('locally write mutations') ||
    msg.includes('database connection is closing') ||
    msg.includes('internal error in indexeddb') ||
    msg.includes('failed to persist write')
  );
}

/**
 * Menghapus database IndexedDB Firestore yang korup di peramban.
 */
export async function resetCorruptFirestoreIndexedDb(): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;
  try {
    if (typeof window.indexedDB.databases === 'function') {
      const dbs = await window.indexedDB.databases();
      for (const d of dbs) {
        if (d.name && (d.name.includes('firestore') || d.name.includes('[DEFAULT]'))) {
          try {
            window.indexedDB.deleteDatabase(d.name);
            console.log('[Firebase] Berhasil menghapus cache corrupt IndexedDB:', d.name);
          } catch (e) {
            console.warn('[Firebase] Gagal menghapus database IndexedDB:', d.name, e);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[Firebase] Gagal memindai database IndexedDB:', err);
  }

  // Hapus nama-nama database umum Firestore
  try {
    const projId = (firebaseConfig as any)?.projectId || 'penilaian-proyek-teater-siswa';
    window.indexedDB.deleteDatabase(`firestore/[DEFAULT]/${projId}/(default)`);
    window.indexedDB.deleteDatabase(`firestore/[DEFAULT]/${projId}`);
    window.indexedDB.deleteDatabase(`firestore/${projId}`);
    window.indexedDB.deleteDatabase('[DEFAULT]');
  } catch {
    /* ignore */
  }
}

/**
 * Memulihkan otomatis saat terjadi kegagalan IndexedDB:
 * Mengaktifkan fallback ke memory cache dan membersihkan database lokal yang korup.
 */
export function recoverFromIndexedDbError(err?: any): boolean {
  if (err && !isIndexedDbError(err)) return false;
  if (typeof window === 'undefined') return false;

  try {
    localStorage.setItem(FIRESTORE_CACHE_FALLBACK_KEY, 'memory');
    localStorage.setItem(FIRESTORE_IDB_ERROR_TS_KEY, String(Date.now()));
    console.warn('[Firebase Auto-Healing] Fallback mode memory diaktifkan & database IndexedDB dibersihkan.');
    resetCorruptFirestoreIndexedDb();
    return true;
  } catch {
    return false;
  }
}

/**
 * Pemulihan manual yang dapat dipanggil dari UI tombol reset/pulihkan.
 */
export async function clearAllDatabaseCacheAndReload(): Promise<void> {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(FIRESTORE_CACHE_FALLBACK_KEY, 'memory');
    localStorage.setItem(FIRESTORE_IDB_ERROR_TS_KEY, String(Date.now()));
  }
  await resetCorruptFirestoreIndexedDb();
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

// ============================================================
// 4. FIRESTORE DENGAN PERSISTENT CACHE & RESILIENT FALLBACK
// ============================================================
function initFirestoreDb(): Firestore {
  const isFallbackMemory =
    typeof localStorage !== 'undefined' &&
    localStorage.getItem(FIRESTORE_CACHE_FALLBACK_KEY) === 'memory';

  if (isFallbackMemory) {
    console.info('[Firebase] Inisialisasi Firestore dengan memoryLocalCache (mode fallback aktif).');
    // Bersihkan database corrupt di background agar disk penyimpanan peramban kembali bersih
    resetCorruptFirestoreIndexedDb().catch(() => {});
    try {
      return initializeFirestore(app, {
        localCache: memoryLocalCache(),
        ignoreUndefinedProperties: true,
      });
    } catch {
      return getFirestore(app);
    }
  }

  // Cek apakah peramban berjalan di perangkat mobile (Android / iOS)
  const isMobile =
    typeof navigator !== 'undefined' &&
    (/android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(navigator.userAgent || '') ||
      (typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 2));

  try {
    // Pada mobile Android/iOS, persistentMultipleTabManager rentan terhadap AbortError pada event handler upgradeneeded
    // saat tab Chrome ditangguhkan / freeze di latar belakang oleh sistem Android.
    // persistentSingleTabManager({ forceOwnership: true }) jauh lebih stabil dan tahan freeze di Chrome Android.
    const tabManager = isMobile
      ? persistentSingleTabManager({ forceOwnership: true })
      : persistentMultipleTabManager();

    return initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager,
        cacheSizeBytes: 40 * 1024 * 1024,
      }),
      ignoreUndefinedProperties: true,
    });
  } catch (err: any) {
    console.warn('[Firebase] Persistent cache gagal diinisialisasi, beralih ke memoryLocalCache:', err);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(FIRESTORE_CACHE_FALLBACK_KEY, 'memory');
      }
      return initializeFirestore(app, {
        localCache: memoryLocalCache(),
        ignoreUndefinedProperties: true,
      });
    } catch {
      return getFirestore(app);
    }
  }
}

export const db: Firestore = initFirestoreDb();

// Listen global error events untuk menangkap error IndexedDB transaksi / abort tak terduga
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    if (isIndexedDbError(event?.reason)) {
      console.error('[Firebase] Terdeteksi unhandled IndexedDB error:', event.reason);
      recoverFromIndexedDbError(event.reason);
    }
  });
  window.addEventListener('error', (event) => {
    if (isIndexedDbError(event?.error || event?.message)) {
      console.error('[Firebase] Terdeteksi error IndexedDB:', event.error || event.message);
      recoverFromIndexedDbError(event.error || event.message);
    }
  });
}

// ============================================================
// 5. ERROR HANDLER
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
  if (isIndexedDbError(error)) {
    recoverFromIndexedDbError(error);
  }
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
  if (isIndexedDbError(err)) {
    recoverFromIndexedDbError(err);
    return 'Penyimpanan lokal peramban (IndexedDB) mengalami gangguan. Mode memori cadangan telah disiapkan otomatis. Silakan muat ulang halaman atau klik tombol Pulihkan.';
  }
  const raw = String(err?.message || err || 'Terjadi kesalahan.');
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.error) {
        if (isIndexedDbError(parsed.error)) {
          recoverFromIndexedDbError(parsed.error);
          return 'Penyimpanan lokal peramban (IndexedDB) mengalami gangguan. Mode memori cadangan telah disiapkan otomatis. Silakan muat ulang halaman.';
        }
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
// 6. UTILITAS TAMBAHAN — CEK KONEKSI & BACA SERVER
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
    const isFallback = localStorage.getItem(FIRESTORE_CACHE_FALLBACK_KEY) === 'memory';
    if (isFallback) {
      console.log('[Firebase] Mode cache: MemoryLocalCache (aman & bebas error IndexedDB).');
    } else {
      console.log('[Firebase] Mode cache: Persistent cache aktif (hemat kuota & semi-offline).');
    }
  }
}
