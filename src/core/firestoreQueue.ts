import { 
  getDocs, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, onSnapshot,
  Query, DocumentReference, DocumentData, QuerySnapshot, DocumentSnapshot, WriteBatch
} from 'firebase/firestore';

class FirestoreQueue {
  private queue: Array<{ execute: () => Promise<any>; resolve: any; reject: any; retries: number }> = [];
  private processing = false;
  private pauseUntil = 0;

  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.queue.push({ execute: fn, resolve, reject, retries: 0 });
      this.process();
    });
  }

  private async process() {
    if (this.processing || this.queue.length === 0) return;
    if (Date.now() < this.pauseUntil) {
      setTimeout(() => this.process(), this.pauseUntil - Date.now());
      return;
    }

    this.processing = true;
    const task = this.queue.shift()!;
    
    try {
      const result = await task.execute();
      task.resolve(result);
      this.processing = false;
      setTimeout(() => this.process(), 500); // Jeda 0.5 detik antar request
    } catch (error: any) {
      const msg = error?.message || '';
      const code = error?.code || '';
      
      // Deteksi Kuota Habis / Permission Error Palsu / Offline
      const isRetryable = 
        code === 'resource-exhausted' || 
        code === 'unavailable' || 
        msg.includes('quota') || 
        msg.includes('Missing or insufficient permissions');

      if (isRetryable && task.retries < 10) {
        task.retries++;
        const delay = Math.min(3000 * Math.pow(2, task.retries), 60000); // 6s, 12s, 24s, maks 60s
        console.warn(`[Antrian] Firebase Sibuk. Menunda request ${delay/1000} detik.`);
        this.pauseUntil = Date.now() + delay;
        this.queue.unshift(task); 
      } else {
        task.reject(error);
      }
      this.processing = false;
      setTimeout(() => this.process(), 1000);
    }
  }
}

export const firestoreQueue = new FirestoreQueue();

// Wrapper Fungsi
export const qGetDocs = <T = DocumentData>(q: Query<T>) => firestoreQueue.enqueue(() => getDocs(q));
export const qGetDoc = <T = DocumentData>(ref: DocumentReference<T>) => firestoreQueue.enqueue(() => getDoc(ref));
export const qSetDoc = <T extends DocumentData>(ref: DocumentReference<T>, data: any, opt?: any) => firestoreQueue.enqueue(() => setDoc(ref, data, opt));
export const qUpdateDoc = <T extends DocumentData>(ref: DocumentReference<T>, data: any) => firestoreQueue.enqueue(() => updateDoc(ref, data));
export const qDeleteDoc = (ref: DocumentReference) => firestoreQueue.enqueue(() => deleteDoc(ref));

// Wrapper Batch
export const qWriteBatch = (db: any) => {
  const batch = writeBatch(db);
  return {
    set: (ref: any, data: any) => batch.set(ref, data),
    update: (ref: any, data: any) => batch.update(ref, data),
    delete: (ref: any) => batch.delete(ref),
    commit: () => firestoreQueue.enqueue(() => batch.commit())
  };
};
