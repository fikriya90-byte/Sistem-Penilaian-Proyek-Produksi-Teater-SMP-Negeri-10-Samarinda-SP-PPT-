import {
  getDocs, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, onSnapshot,
  Query, DocumentReference, DocumentData, Unsubscribe,
} from 'firebase/firestore';
import { isIndexedDbError, recoverFromIndexedDbError } from './firebase';

class FirestoreQueue {
  public queue: Array<{ execute: () => Promise<any>; resolve: any; reject: any; retries: number; write: boolean }> = [];
  private processing = false;
  private pauseUntil = 0;
  private listeners: ((count: number) => void)[] = [];

  enqueue<T>(fn: () => Promise<T>, write = false): Promise<T> {
    return new Promise((resolve, reject) => {
      this.queue.push({ execute: fn, resolve, reject, retries: 0, write });
      this.notify();
      this.process();
    });
  }

  subscribe(cb: (count: number) => void) {
    this.listeners.push(cb);
    cb(this.queue.length);
    return () => { this.listeners = this.listeners.filter(l => l !== cb); };
  }

  private notify() {
    this.listeners.forEach(cb => cb(this.queue.length));
  }

  private async process() {
    if (this.processing || this.queue.length === 0) return;
    if (Date.now() < this.pauseUntil) {
      setTimeout(() => this.process(), this.pauseUntil - Date.now());
      return;
    }

    this.processing = true;
    const task = this.queue[0];

    try {
      const result = await (task.write ? raceWrite(task.execute) : task.execute());
      this.queue.shift();
      task.resolve(result);
      this.notify();
      this.processing = false;
      setTimeout(() => this.process(), 400);
    } catch (error: any) {
      const msg = error?.message || '';
      const code = error?.code || '';
      const isIdb = isIndexedDbError(error);

      if (isIdb) {
        // Jangan coba ulang 15x untuk error lokal IndexedDB (bukan masalah jaringan/kuota)
        recoverFromIndexedDbError(error);
        this.queue.shift();
        task.reject(error);
        this.notify();
      } else {
        const isRetryable = code === 'resource-exhausted' || code === 'unavailable' || msg.includes('quota');

        if (isRetryable && task.retries < 15) {
          task.retries++;
          const delay = Math.min(3000 * Math.pow(2, task.retries), 60000);
          this.pauseUntil = Date.now() + delay;
        } else {
          this.queue.shift();
          task.reject(error);
          this.notify();
        }
      }
      this.processing = false;
      setTimeout(() => this.process(), 1000);
    }
  }
}

// Tulisan yang belum dikonfirmasi server dalam batas waktu DIANGGAP GAGAL
// (error deadline-exceeded), agar pemanggil bisa fallback ke cadangan Sheet.
// Firestore SDK tetap menyimpan tulisan itu secara lokal dan menyinkronkannya nanti,
// jadi penilaian yang sama bisa muncul di Sheet dan Firestore. Keduanya digabung
// berdasarkan kunci logis (siswa + penilai + tahap) di sheetBackup.ts.
const WRITE_WAIT_MS = 8000;

function raceWrite(exec: () => Promise<any>): Promise<any> {
  const p = exec();
  return new Promise((resolve, reject) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      console.warn('[Antrian] Tulisan belum dikonfirmasi server dalam 8 detik. Dianggap gagal, cadangan dipakai.');
      reject(Object.assign(new Error('Tulisan belum dikonfirmasi server (timeout)'), { code: 'deadline-exceeded' }));
    }, WRITE_WAIT_MS);

    p.then(
      v => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(v);
        } else {
          console.info('[Antrian] Tulisan tertunda akhirnya terkonfirmasi server.');
        }
      },
      e => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(e);
        } else {
          console.error('[Antrian] Sinkronisasi tulisan tertunda gagal:', e);
        }
      }
    );
  });
}

export const firestoreQueue = new FirestoreQueue();

export const qGetDocs = (q: any) => firestoreQueue.enqueue(() => getDocs(q));
export const qGetDoc = (ref: any) => firestoreQueue.enqueue(() => getDoc(ref));
export const qSetDoc = (ref: any, data: any, opt?: any) => firestoreQueue.enqueue(() => setDoc(ref, data, opt), true);
export const qUpdateDoc = (ref: any, data: any) => firestoreQueue.enqueue(() => updateDoc(ref, data), true);
export const qDeleteDoc = (ref: any) => firestoreQueue.enqueue(() => deleteDoc(ref), true);

export const qWriteBatch = (db: any) => {
  const batch = writeBatch(db);
  return {
    set: (ref: any, data: any) => batch.set(ref, data),
    update: (ref: any, data: any) => batch.update(ref, data),
    delete: (ref: any) => batch.delete(ref),
    commit: () => firestoreQueue.enqueue(() => batch.commit(), true),
  };
};

export function qOnSnapshot(
  target: any,
  onNext: (snapshot: any) => void,
  onError?: (error: any) => void
): Unsubscribe {
  let unsub: Unsubscribe = () => {};
  let retries = 0;
  let cancelled = false;

  const start = () => {
    if (cancelled) return;
    unsub = onSnapshot(
      target,
      (snap: any) => { retries = 0; onNext(snap); },
      (error: any) => {
        const msg = error?.message || '';
        const code = error?.code || '';
        const isRetryable = code === 'resource-exhausted' || code === 'unavailable' || msg.includes('quota');

        if (isRetryable) {
          retries++;
          const delay = Math.min(3000 * Math.pow(2, retries), 60000);
          if (!cancelled) setTimeout(start, delay);
        } else {
          if (onError) onError(error);
        }
      }
    );
  };

  start();
  return () => { cancelled = true; unsub(); };
}
