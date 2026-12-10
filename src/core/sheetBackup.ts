/**
 * sheetBackup.ts — cadangan penilaian ke Google Sheet (via Apps Script)
 * ---------------------------------------------------------------------
 * Dipakai bersama Code.gs. Saat penulisan ke Firestore gagal karena kuota
 * habis atau tidak ada koneksi (sampai batas waktu), penilaian dikirim ke
 * Google Sheet. Daftar nilai dibaca ulang dari Sheet setiap 15 detik.
 *
 * Catatan:
 * - Ini "hampir real-time" (polling 15 detik), bukan push. Sheet tidak
 *   mengirim perubahan ke browser.
 * - ID token dikirim sebagai query string saat membaca. Token berumur 1 jam,
 *   dan log eksekusi Apps Script dapat mencatat parameter itu.
 *
 * Pemakaian contoh di AssessmentModule:
 *   const via = await saveAssessmentWithBackup(payload, () =>
 *     setDoc(doc(db, 'assessments', customId), payload, { merge: true })
 *   );
 *   if (via === 'sheet') showToast('Disimpan ke cadangan, akan disinkron otomatis.');
 *
 * Tambahkan ke .env: VITE_SHEET_BACKUP_URL=https://script.google.com/macros/s/.../exec
 */

import { auth } from './firebase';

const SHEET_URL: string | undefined = import.meta.env.VITE_SHEET_BACKUP_URL;
const FIRESTORE_TIMEOUT_MS = 8000;
const POLL_MS = 15000;

async function getIdToken(): Promise<string> {
  const u = auth.currentUser;
  if (!u) throw new Error('Belum login');
  return u.getIdToken();
}

/** Kesalahan yang berarti kuota habis atau offline (bukan karena izin). */
function isBackupWorthy(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    code === 'resource-exhausted' ||
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    msg.includes('quota') ||
    msg.includes('timeout')
  );
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => {
      reject(Object.assign(new Error('timeout'), { code: 'deadline-exceeded' }));
    }, ms);
    p.then(
      v => { clearTimeout(t); resolve(v); },
      e => { clearTimeout(t); reject(e); }
    );
  });
}

async function postToSheet(record: Record<string, any>): Promise<void> {
  if (!SHEET_URL) throw new Error('VITE_SHEET_BACKUP_URL belum diisi');
  const idToken = await getIdToken();
  // text/plain menghindari preflight CORS pada Apps Script.
  const res = await fetch(SHEET_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'save', idToken, record }),
  });
  const json = await res.json();
  if (!json.ok) throw new Error('Sheet backup: ' + json.error);
}

/**
 * Coba tulis ke Firestore. Jika kuota habis atau tidak ada koneksi (sampai
 * batas waktu), tulis ke Sheet. Kesalahan izin tetap dilempar apa adanya.
 * Mengembalikan 'firestore' atau 'sheet' sesuai tujuan akhirnya.
 */
export async function saveAssessmentWithBackup(
  record: Record<string, any>,
  firestoreWrite: () => Promise<unknown>
): Promise<'firestore' | 'sheet'> {
  try {
    await withTimeout(firestoreWrite(), FIRESTORE_TIMEOUT_MS);
    return 'firestore';
  } catch (err) {
    if (!isBackupWorthy(err)) throw err;
    await postToSheet(record);
    return 'sheet';
  }
}

/** Ambil penilaian satu kelas dari Sheet. */
export async function fetchSheetAssessments(classId: string): Promise<Record<string, any>[]> {
  if (!SHEET_URL) return [];
  const idToken = await getIdToken();
  const url = `${SHEET_URL}?classId=${encodeURIComponent(classId)}&idToken=${encodeURIComponent(idToken)}`;
  const res = await fetch(url);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error);
  return json.rows as Record<string, any>[];
}

/** Pantau penilaian dari Sheet setiap 15 detik. Mengembalikan fungsi berhenti. */
export function subscribeSheetAssessments(
  classId: string,
  onRows: (rows: Record<string, any>[]) => void,
  onError?: (err: any) => void
): () => void {
  let stopped = false;
  const tick = async () => {
    try {
      const rows = await fetchSheetAssessments(classId);
      if (!stopped) onRows(rows);
    } catch (err) {
      if (!stopped && onError) onError(err);
    }
  };
  tick();
  const id = setInterval(tick, POLL_MS);
  return () => {
    stopped = true;
    clearInterval(id);
  };
}

/** Gabungkan hasil Firestore dan Sheet. Untuk ID yang sama, updatedAt terbaru yang dipakai. */
export function mergeAssessments(
  fromFirestore: Record<string, any>[],
  fromSheet: Record<string, any>[]
): Record<string, any>[] {
  const map = new Map<string, Record<string, any>>();
  for (const r of [...fromFirestore, ...fromSheet]) {
    const cur = map.get(r.id);
    if (!cur || String(r.updatedAt || '') > String(cur.updatedAt || '')) {
      map.set(r.id, r);
    }
  }
  return [...map.values()];
}

/** Jadwal tahap satu kelas dari Sheet. Dipakai saat pembacaan Firestore tidak tersedia. */
export async function fetchSheetConfig(classId: string): Promise<{ stageDeadlines: Record<string, any>; currentStage: string | null }> {
  if (!SHEET_URL) throw new Error('VITE_SHEET_BACKUP_URL belum diisi');
  const idToken = await getIdToken();
  const url = `${SHEET_URL}?action=config&classId=${encodeURIComponent(classId)}&idToken=${encodeURIComponent(idToken)}`;
  const res = await fetch(url);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error);
  return json.config;
}

/** Cek kode kelas untuk pendaftaran siswa (tanpa login). Mengembalikan kelas atau null. */
export async function lookupClassByCodePublic(code: string): Promise<{ id: string; name: string; code: string } | null> {
  if (!SHEET_URL || !code || !code.trim()) return null;
  try {
    const res = await fetch(SHEET_URL + '?action=classByCode&code=' + encodeURIComponent(code.trim()));
    const json = await res.json();
    return json.ok ? (json.class as any) : null;
  } catch {
    return null;
  }
}
