import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebasebaseConfig);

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

  // Keep the UI message concise and actionable.
  if (originalMsg.includes('Missing or insufficient permissions')) {
    throw new Error('Akses ditolak oleh aturan keamanan. Hubungi Admin/Guru.');
  }
  if (originalMsg.includes('requires an index')) {
    throw new Error('Database sedang sibuk/menyiapkan data. Tunggu 1 menit lalu coba lagi.');
  }
  if (originalMsg.includes('Unsupported field value: undefined')) {
    throw new Error('Data tidak lengkap (ada form yang kosong). Mohon periksa kembali.');
  }
}
