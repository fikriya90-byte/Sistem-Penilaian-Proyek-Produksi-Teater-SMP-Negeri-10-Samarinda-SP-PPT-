// src/services/sheetBackup.ts
// Cadangan penilaian ke Google Sheet (Apps Script).
// Firestore = sumber utama. Sheet = cadangan saat kuota habis / offline.
// Saat membaca, data Sheet digabung dengan Firestore dan dinormalisasi.

import { auth } from '../core/firebase';

type Row = Record<string, any>;

const SHEET_URL: string | undefined = import.meta.env.VITE_SHEET_BACKUP_URL;
const FIRESTORE_TIMEOUT_MS = 8000;
const POLL_MS = 15000;

async function getIdToken(): Promise<string> {
  const u = auth.currentUser;
  if (!u) throw new Error('Belum login');
  return u.getIdToken();
}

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

// =====================================================
// NORMALISASI
// =====================================================
function toNumber(v: any, fallback = 0): number {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toIso(v: any): string {
  if (v === null || v === undefined || v === '') return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function parseScores(v: any): Record<string, number> {
  let obj: any = v;
  if (typeof v === 'string') {
    try { obj = JSON.parse(v); } catch { obj = {}; }
  }
  if (!obj || typeof obj !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(obj)) out[k] = toNumber(val);
  return out;
}

/** Ubah baris mentah (Firestore atau Sheet) menjadi bentuk seragam. null jika tidak valid. */
export function normalizeAssessmentRow(r: Row): Row | null {
  const studentId = String(r?.studentId ?? '').trim();
  const assessorId = String(r?.assessorId ?? '').trim();
  const stage = String(r?.stage ?? '').trim();
  if (!studentId || !assessorId || !stage) return null;

  return {
    ...r,
    id: String(r.id || `${studentId}_${assessorId}_${stage}`),
    classId: String(r.classId ?? ''),
    studentId,
    studentName: String(r.studentName ?? ''),
    studentRole: String(r.studentRole ?? ''),
    assessorId,
    assessorName: String(r.assessorName ?? ''),
    assessorRole: String(r.assessorRole ?? ''),
    assessorCategory: String(r.assessorCategory ?? ''),
    stage,
    scores: parseScores(r.scores),
    totalScore: toNumber(r.totalScore),
    version: toNumber(r.version, 1),
    isFinal: r.isFinal === true || String(r.isFinal).toLowerCase() === 'true',
    comment: String(r.comment ?? ''),
    createdAt: toIso(r.createdAt),
    updatedAt: toIso(r.updatedAt || r.createdAt),
  };
}

/** Kunci logis: satu penilai, satu siswa, satu tahap = satu penilaian. */
export function assessmentLogicalKey(r: Row): string {
  return `${r.studentId}|${r.assessorId}|${r.stage}`;
}

function isNewerRow(a: Row, b: Row): boolean {
  const va = a.version ?? 0, vb = b.version ?? 0;
  if (va !== vb) return va > vb;
  return String(a.updatedAt || '') > String(b.updatedAt || '');
}

// =====================================================
// GABUNG FIRESTORE + SHEET (tanpa dobel)
// =====================================================
export function mergeAssessments(fromFirestore: Row[], fromSheet: Row[]): Row[] {
  const map = new Map<string, Row>();
  const add = (raw: Row, source: 'firestore' | 'sheet') => {
    const n = normalizeAssessmentRow(raw);
    if (!n) return;
    n._source = source;
    const key = assessmentLogicalKey(n);
    const cur = map.get(key);
    // Sheet hanya menang jika lebih baru; jika seri, Firestore dipertahankan.
    if (!cur || isNewerRow(n, cur)) map.set(key, n);
  };
  fromFirestore.forEach(r => add(r, 'firestore'));
  fromSheet.forEach(r => add(r, 'sheet'));
  return [...map.values()];
}

// =====================================================
// TULIS & BACA SHEET
// =====================================================
async function postToSheet(record: Row): Promise<void> {
  if (!SHEET_URL) throw new Error('VITE_SHEET_BACKUP_URL belum diisi');
  const idToken = await getIdToken();
  const res = await fetch(SHEET_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'save', idToken, record: normalizeAssessmentRow(record) ?? record }),
  });
  const json = await res.json();
  if (!json.ok) throw new Error('Sheet backup: ' + json.error);
}

/**
 * Tulis ke Firestore. Jika kuota habis / offline / timeout, tulis ke Sheet.
 * Kesalahan izin tetap dilempar.
 */
export async function saveAssessmentWithBackup(
  record: Row,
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

/** Ambil penilaian satu kelas dari Sheet (sudah dinormalisasi). */
export async function fetchSheetAssessments(classId: string): Promise<Row[]> {
  if (!SHEET_URL) return [];
  const idToken = await getIdToken();
  const url = `${SHEET_URL}?classId=${encodeURIComponent(classId)}&idToken=${encodeURIComponent(idToken)}`;
  const res = await fetch(url);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error);
  const rows: Row[] = Array.isArray(json.rows) ? json.rows : [];
  return rows
    .map(r => normalizeAssessmentRow({ ...r, classId: r.classId || classId }))
    .filter((r): r is Row => r !== null);
}

/**
 * Ambil data Firestore + Sheet sekaligus, lalu gabungkan.
 * Jika Sheet gagal, Firestore tetap dipakai dan error dilaporkan.
 */
export async function loadAssessmentsMerged(
  classId: string,
  firestoreRows: Row[]
): Promise<{ rows: Row[]; sheetCount: number; sheetOnlyCount: number; sheetError: string | null }> {
  let sheetRows: Row[] = [];
  let sheetError: string | null = null;
  try {
    sheetRows = await fetchSheetAssessments(classId);
  } catch (err: any) {
    sheetError = err?.message || 'Gagal membaca Sheet';
  }

  const fsNorm = firestoreRows.map(normalizeAssessmentRow).filter((r): r is Row => r !== null);
  const fsKeys = new Set(fsNorm.map(assessmentLogicalKey));
  const sheetOnlyCount = sheetRows.filter(r => !fsKeys.has(assessmentLogicalKey(r))).length;

  return {
    rows: mergeAssessments(fsNorm, sheetRows),
    sheetCount: sheetRows.length,
    sheetOnlyCount,
    sheetError,
  };
}

/**
 * Salin penilaian yang hanya ada di Sheet ke Firestore.
 * Panggil hanya saat koneksi normal dan kuota tersedia.
 * writeOne: fungsi tulis satu dokumen, mis. (row) => setDoc(doc(db,'assessments',row.id), row, {merge:true})
 */
export async function syncSheetRowsToFirestore(
  firestoreRows: Row[],
  sheetRows: Row[],
  writeOne: (row: Row) => Promise<unknown>
): Promise<{ synced: number; failed: number }> {
  const fsKeys = new Set(
    firestoreRows.map(normalizeAssessmentRow).filter((r): r is Row => r !== null).map(assessmentLogicalKey)
  );
  let synced = 0, failed = 0;
  for (const row of sheetRows) {
    if (fsKeys.has(assessmentLogicalKey(row))) continue;
    try {
      await writeOne(row);
      synced++;
    } catch {
      failed++;
    }
  }
  return { synced, failed };
}

/** Pantau Sheet setiap 15 detik. Mengembalikan fungsi berhenti. */
export function subscribeSheetAssessments(
  classId: string,
  onRows: (rows: Row[]) => void,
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
  return () => { stopped = true; clearInterval(id); };
}

/** Jadwal tahap satu kelas dari Sheet. */
export async function fetchSheetConfig(classId: string): Promise<{ stageDeadlines: Record<string, any>; currentStage: string | null }> {
  if (!SHEET_URL) throw new Error('VITE_SHEET_BACKUP_URL belum diisi');
  const idToken = await getIdToken();
  const url = `${SHEET_URL}?action=config&classId=${encodeURIComponent(classId)}&idToken=${encodeURIComponent(idToken)}`;
  const res = await fetch(url);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error);
  return json.config;
}

/** Cek kode kelas untuk pendaftaran siswa (tanpa login). */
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
