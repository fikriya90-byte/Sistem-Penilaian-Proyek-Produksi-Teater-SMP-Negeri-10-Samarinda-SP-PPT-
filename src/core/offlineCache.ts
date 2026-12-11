// src/core/offlineCache.ts
// Manajemen Cache Lokal (hemat kuota Firestore) & Antrean Outbox Semi-Offline

const CACHE_PREFIX = 'spppt-cache-v1:';
const OUTBOX_KEY = 'spppt-offline-outbox-v1';
const EXTRA_SNAPSHOT_PREFIX = 'spppt-extra-backup-v1:';

export interface CacheEnvelope<T> {
  data: T;
  cachedAt: number;
  version?: string;
}

export interface CacheReadResult<T> {
  data: T | null;
  isStale: boolean;
  cachedAt: number | null;
}

export function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

/** Simpan JSON ke localStorage dengan pemangkasan cache lama jika kuota storage penuh. */
export function safeStorageSet(fullKey: string, value: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(fullKey, value);
    return true;
  } catch {
    try {
      // Bersihkan entri cache lama (jangan sentuh outbox, auth, atau theme)
      const candidates: Array<{ key: string; ts: number }> = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (k.startsWith(CACHE_PREFIX) || k.startsWith(EXTRA_SNAPSHOT_PREFIX)) {
          let ts = 0;
          try {
            const parsed = JSON.parse(localStorage.getItem(k) || '{}');
            ts = Number(parsed.cachedAt || parsed.savedAt || 0);
          } catch {
            ts = 0;
          }
          candidates.push({ key: k, ts });
        }
      }
      candidates.sort((a, b) => a.ts - b.ts);
      const removeCount = Math.max(1, Math.ceil(candidates.length / 2));
      for (let i = 0; i < removeCount && i < candidates.length; i++) {
        localStorage.removeItem(candidates[i].key);
      }
      localStorage.setItem(fullKey, value);
      return true;
    } catch {
      return false;
    }
  }
}

export function setCached<T>(key: string, data: T): void {
  const envelope: CacheEnvelope<T> = {
    data,
    cachedAt: Date.now(),
    version: '1',
  };
  safeStorageSet(`${CACHE_PREFIX}${key}`, JSON.stringify(envelope));
}

export function getCached<T>(
  key: string,
  maxAgeMs: number,
  allowStaleWhenOffline = true
): CacheReadResult<T> {
  if (typeof localStorage === 'undefined') {
    return { data: null, isStale: false, cachedAt: null };
  }
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return { data: null, isStale: false, cachedAt: null };
    const parsed = JSON.parse(raw) as CacheEnvelope<T>;
    if (!parsed || parsed.data === undefined) {
      return { data: null, isStale: false, cachedAt: null };
    }
    const age = Date.now() - Number(parsed.cachedAt || 0);
    const isFresh = age >= 0 && age <= maxAgeMs;
    if (isFresh) {
      return { data: parsed.data, isStale: false, cachedAt: parsed.cachedAt };
    }
    if (allowStaleWhenOffline && !isBrowserOnline()) {
      return { data: parsed.data, isStale: true, cachedAt: parsed.cachedAt };
    }
    return { data: parsed.data, isStale: true, cachedAt: parsed.cachedAt };
  } catch {
    return { data: null, isStale: false, cachedAt: null };
  }
}

export function invalidateCache(keyOrPrefix: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const fullTarget = `${CACHE_PREFIX}${keyOrPrefix}`;
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(fullTarget)) {
        toRemove.push(k);
      }
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
}

// ============================================================
// CACHE KEYS & SNAPSHOT HELPERS
// ============================================================
export const CacheKeys = {
  usersByClass: (classId: string) => `users:${classId}`,
  classes: () => 'classes:all',
  sheetRows: (classId: string) => `sheet-rows:${classId || 'ALL'}`,
  sheetConfig: (classId: string) => `sheet-config:${classId}`,
  allClassRecap: () => 'recap:all-classes',
  reminderCooldown: (uid: string, classId: string) => `reminder-cd:${uid}:${classId}`,
};

export function saveOfflineClassSnapshot(classId: string, snapshot: any): void {
  safeStorageSet(
    `${EXTRA_SNAPSHOT_PREFIX}${classId}`,
    JSON.stringify({ savedAt: Date.now(), snapshot })
  );
}

export function getOfflineClassSnapshot<T = any>(classId: string): { savedAt: number; snapshot: T } | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${EXTRA_SNAPSHOT_PREFIX}${classId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.snapshot ? parsed : null;
  } catch {
    return null;
  }
}

// ============================================================
// PERSISTENT OFFLINE OUTBOX QUEUE (AUTO-SYNC SAAT ONLINE)
// ============================================================
export type OutboxItemType = 'sheet_assessment' | 'sheet_extra' | 'sheet_batch_backup' | 'sheet_kas_archive';

export interface OfflineOutboxItem {
  id: string;
  type: OutboxItemType;
  label: string;
  payload: any;
  createdAt: string;
  retries: number;
  lastError?: string;
}

type OutboxListener = (items: OfflineOutboxItem[]) => void;
type OutboxProcessor = (item: OfflineOutboxItem) => Promise<void>;

const outboxListeners = new Set<OutboxListener>();
let outboxProcessor: OutboxProcessor | null = null;
let flushingNow = false;
let onlineHookBound = false;

export function getOfflineOutbox(): OfflineOutboxItem[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistOutbox(items: OfflineOutboxItem[]): void {
  safeStorageSet(OUTBOX_KEY, JSON.stringify(items));
  outboxListeners.forEach((cb) => {
    try {
      cb(items);
    } catch {
      /* ignore */
    }
  });
}

export function subscribeOfflineOutbox(cb: OutboxListener): () => void {
  outboxListeners.add(cb);
  cb(getOfflineOutbox());
  return () => {
    outboxListeners.delete(cb);
  };
}

export function enqueueOfflineWrite(
  item: Omit<OfflineOutboxItem, 'id' | 'createdAt' | 'retries'> & { dedupeKey?: string }
): OfflineOutboxItem {
  const current = getOfflineOutbox();
  const id = item.dedupeKey || `${item.type}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const newItem: OfflineOutboxItem = {
    id,
    type: item.type,
    label: item.label,
    payload: item.payload,
    createdAt: new Date().toISOString(),
    retries: 0,
  };
  const filtered = current.filter((x) => x.id !== id);
  filtered.push(newItem);
  // Batasi maksimal 150 item agar storage tetap ringan
  const trimmed = filtered.slice(-150);
  persistOutbox(trimmed);
  return newItem;
}

export function clearOfflineOutbox(): void {
  persistOutbox([]);
}

export function registerOutboxProcessor(processor: OutboxProcessor): void {
  outboxProcessor = processor;
  if (!onlineHookBound && typeof window !== 'undefined') {
    onlineHookBound = true;
    window.addEventListener('online', () => {
      flushOfflineOutbox().catch(() => {});
    });
  }
}

export async function flushOfflineOutbox(): Promise<{
  flushed: number;
  failed: number;
  remaining: number;
}> {
  if (flushingNow || !outboxProcessor || !isBrowserOnline()) {
    const cur = getOfflineOutbox();
    return { flushed: 0, failed: 0, remaining: cur.length };
  }

  const queue = getOfflineOutbox();
  if (queue.length === 0) {
    return { flushed: 0, failed: 0, remaining: 0 };
  }

  flushingNow = true;
  let flushed = 0;
  let failed = 0;
  const nextQueue: OfflineOutboxItem[] = [];

  try {
    for (const item of queue) {
      if (!isBrowserOnline()) {
        nextQueue.push(item);
        continue;
      }
      try {
        await outboxProcessor(item);
        flushed++;
      } catch (err: any) {
        failed++;
        const retries = (item.retries || 0) + 1;
        // Pertahankan sampai 12 kali percobaan
        if (retries <= 12) {
          nextQueue.push({
            ...item,
            retries,
            lastError: err?.message || 'Gagal sinkronisasi',
          });
        }
      }
    }
    persistOutbox(nextQueue);
  } finally {
    flushingNow = false;
  }

  return { flushed, failed, remaining: nextQueue.length };
}
