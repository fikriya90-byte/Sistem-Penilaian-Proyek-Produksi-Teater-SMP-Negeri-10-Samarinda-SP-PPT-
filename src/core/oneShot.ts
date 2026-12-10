import { getDocs, type Query } from 'firebase/firestore';

/** Baca sekali (bukan real-time) untuk menghemat kuota. Mengembalikan fungsi berhenti kosong. */
export function oneShotSnap(q: Query, cb: (snap: any) => void, _onError?: (err: any) => void): () => void {
  getDocs(q).then(cb).catch(err => {
    console.warn('oneShotSnap gagal:', err);
    _onError?.(err);
  });
  return () => {};
}
