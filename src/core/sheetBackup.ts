/**
 * sheetBackup.ts — Integrasi & Cadangan Penilaian ke Google Sheet (via Apps Script)
 * ---------------------------------------------------------------------------------
 * Dipakai bersama Code.gs:
 * - Membaca & menggabungkan data penilaian dari Firestore + Google Sheet (Apps Script)
 * - Normalisasi baris dari Google Sheet (angka desimal/koma, JSON scores, tanggal, kategori penilai)
 * - Mendukung konfigurasi URL Apps Script melalui env (`VITE_SHEET_BACKUP_URL`),
 *   `localStorage`, atau Firestore (`systemSettings/sheetBackup`) agar bisa diatur langsung dari aplikasi.
 * - Menyediakan sinkronisasi manual (tarik dari Sheet & pulihkan ke Firestore).
 */

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { ASSESSMENT_MATRIX, normalizeUserRole } from './constants';
import { qSetDoc } from './firestoreQueue';

type Row = Record<string, any>;

const ENV_SHEET_URL: string = String(import.meta.env.VITE_SHEET_BACKUP_URL || '').trim();
const LS_SHEET_URL_KEY = 'spppt-sheet-backup-url';
const SHEET_URL_EVENT = 'spppt-sheet-url-changed';
const FIRESTORE_TIMEOUT_MS = 8000;
const POLL_MS = 15000;

export type SheetAssessorCategory = 'GURU' | 'ATASAN' | 'REKAN' | 'BAWAHAN';

// =====================================================
// KONFIGURASI URL APPS SCRIPT
// =====================================================

export function getSheetBackupUrl(): string {
  try {
    const saved = localStorage.getItem(LS_SHEET_URL_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    /* ignore */
  }
  return ENV_SHEET_URL;
}

export function isSheetBackupConfigured(): boolean {
  return Boolean(getSheetBackupUrl());
}

export function getSheetUrlSource(): 'local' | 'env' | 'none' {
  try {
    const saved = localStorage.getItem(LS_SHEET_URL_KEY);
    if (saved && saved.trim()) return 'local';
  } catch {
    /* ignore */
  }
  return ENV_SHEET_URL ? 'env' : 'none';
}

export function setLocalSheetBackupUrl(url: string): void {
  const clean = url.trim();
  try {
    if (clean) localStorage.setItem(LS_SHEET_URL_KEY, clean);
    else localStorage.removeItem(LS_SHEET_URL_KEY);
  } catch {
    /* ignore */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SHEET_URL_EVENT, { detail: { url: clean } }));
  }
}

export async function saveSheetBackupUrl(url: string, saveToFirestore = true): Promise<string> {
  const clean = url.trim();
  if (clean && !/^https?:\/\/.+/i.test(clean)) {
    throw new Error('URL Apps Script harus dimulai dengan https:// atau http://');
  }
  setLocalSheetBackupUrl(clean);

  if (saveToFirestore && auth.currentUser) {
    try {
      await setDoc(
        doc(db, 'systemSettings', 'sheetBackup'),
        {
          url: clean,
          updatedAt: new Date().toISOString(),
          updatedBy: auth.currentUser.uid,
        },
        { merge: true }
      );
    } catch (err) {
      console.warn('[SheetBackup] Gagal simpan URL ke Firestore (tersimpan lokal):', err);
    }
  }
  return clean;
}

export async function loadSharedSheetBackupUrl(): Promise<string> {
  if (!auth.currentUser) return getSheetBackupUrl();
  try {
    const snap = await getDoc(doc(db, 'systemSettings', 'sheetBackup'));
    if (snap.exists()) {
      const remoteUrl = String(snap.data()?.url || '').trim();
      if (remoteUrl) {
        const currentLocal = (() => {
          try { return localStorage.getItem(LS_SHEET_URL_KEY) || ''; } catch { return ''; }
        })();
        if (remoteUrl !== currentLocal) {
          setLocalSheetBackupUrl(remoteUrl);
        }
        return remoteUrl;
      }
    }
  } catch (err) {
    console.warn('[SheetBackup] Gagal membaca systemSettings/sheetBackup:', err);
  }
  return getSheetBackupUrl();
}

// =====================================================
// HELPER AUTH & NETWORK
// =====================================================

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

async function parseAppsScriptJson(res: Response): Promise<any> {
  const text = await res.text();
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error(`Apps Script mengembalikan respons kosong (HTTP ${res.status})`);
  }
  if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html') || trimmed.startsWith('<')) {
    throw new Error(
      'Apps Script mengembalikan halaman HTML, bukan JSON. Pastikan Deploy Web App diatur: "Execute as: Me" dan "Who has access: Anyone".'
    );
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new Error(`Respons Apps Script bukan JSON valid: ${trimmed.slice(0, 140)}`);
  }
}

// =====================================================
// NORMALISASI DATA PENILAIAN
// =====================================================

function toNumber(v: any, fallback = 0): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (typeof v === 'string') {
    const cleaned = v.trim().replace(',', '.');
    if (!cleaned) return fallback;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : fallback;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toIso(v: any): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'object' && typeof v.toDate === 'function') {
    try { return v.toDate().toISOString(); } catch { return ''; }
  }
  if (typeof v === 'number') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function parseJsonObject(v: any): Record<string, any> {
  let obj: any = v;
  for (let i = 0; i < 2 && typeof obj === 'string'; i++) {
    const s = obj.trim();
    if (!s) return {};
    try { obj = JSON.parse(s); } catch { return {}; }
  }
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
}

function parseScores(v: any): Record<string, number> {
  const obj = parseJsonObject(v);
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(obj)) {
    const n = toNumber(val, NaN);
    if (Number.isFinite(n)) out[k] = n;
  }
  return out;
}

export function inferAssessorCategory(
  rawCategory: any,
  assessorRole: string,
  studentRole: string
): SheetAssessorCategory {
  const upper = String(rawCategory || '').trim().toUpperCase();
  if (upper === 'GURU' || upper === 'ATASAN' || upper === 'REKAN' || upper === 'BAWAHAN') {
    return upper as SheetAssessorCategory;
  }

  const normAssessor = normalizeUserRole(assessorRole);
  const normStudent = normalizeUserRole(studentRole);

  if (
    normAssessor === 'Guru Pengampu' ||
    normAssessor === 'Guru Pembina' ||
    normAssessor === 'Admin' ||
    normAssessor === 'Super Admin'
  ) {
    return 'GURU';
  }

  const matrix = ASSESSMENT_MATRIX[normStudent] || [];
  for (const rel of matrix) {
    if (rel.roles.includes(normAssessor)) {
      const cat = rel.category.toUpperCase();
      if (cat === 'GURU') return 'GURU';
      if (cat === 'BAWAHAN' || cat === 'ANGGOTA') return 'BAWAHAN';
      if (cat === 'PIMPROD' || cat === 'SUTRADARA' || cat === 'KOORDINATOR' || cat === 'ASISTEN') {
        return 'ATASAN';
      }
      if (cat === 'REKAN' || cat === 'SESAMA_PEMERAN' || cat === 'PEMERAN') return 'REKAN';
    }
  }

  if (
    normAssessor === 'Pimpinan Produksi' ||
    normAssessor === 'Sutradara' ||
    normAssessor.startsWith('Koordinator ')
  ) {
    return 'ATASAN';
  }

  return 'REKAN';
}

function normalizeStage(v: any): string {
  const s = String(v ?? '').trim().toUpperCase();
  if (s === 'TAHAP 1' || s === 'PERSIAPAN') return 'PERSIAPAN';
  if (s === 'TAHAP 2' || s === 'PELAKSANAAN') return 'PELAKSANAAN';
  if (s === 'TAHAP 3' || s === 'PERTUNJUKAN') return 'PERTUNJUKAN';
  if (s === 'TAHAP 4' || s === 'PASCA' || s === 'EVALUASI') return 'PASCA';
  return s;
}

/** Ubah baris mentah (Firestore atau Sheet) menjadi bentuk seragam. null jika tidak valid. */
export function normalizeAssessmentRow(r: Row): Row | null {
  if (!r || typeof r !== 'object') return null;

  const studentId = String(r.studentId ?? r.student_id ?? '').trim();
  const assessorId = String(r.assessorId ?? r.assessor_id ?? '').trim();
  const stage = normalizeStage(r.stage ?? r.stageId ?? r.tahap);
  if (!studentId || !assessorId || !stage) return null;

  const studentRole = String(r.studentRole ?? r.student_role ?? '').trim();
  const assessorRole = String(r.assessorRole ?? r.assessor_role ?? '').trim();
  const scores = parseScores(r.scores);

  let totalScore = toNumber(r.totalScore ?? r.total_score ?? r.score ?? r.nilai, NaN);
  if (!Number.isFinite(totalScore)) {
    const vals = Object.values(scores);
    if (vals.length > 0) {
      const avg14 = vals.reduce((s, v) => s + v, 0) / vals.length;
      totalScore = avg14 <= 4 ? Math.round(avg14 * 25 * 10) / 10 : Math.round(avg14 * 10) / 10;
    } else {
      totalScore = 0;
    }
  }

  const autoScores = parseJsonObject(r.autoScores);
  const assessorCategory = inferAssessorCategory(
    r.assessorCategory ?? r.category,
    assessorRole,
    studentRole
  );

  return {
    ...r,
    id: String(r.id || `${assessorId}_${studentId}_${stage}`),
    classId: String(r.classId ?? r.class_id ?? '').trim(),
    studentId,
    studentName: String(r.studentName ?? r.student_name ?? '').trim(),
    studentRole,
    studentDivision: String(r.studentDivision ?? r.student_division ?? '').trim() || undefined,
    assessorId,
    assessorName: String(r.assessorName ?? r.assessor_name ?? '').trim(),
    assessorRole,
    assessorCategory,
    assessorType: String(r.assessorType ?? 'REKAN'),
    stage,
    scores,
    ...(Object.keys(autoScores).length > 0 ? { autoScores } : {}),
    totalScore,
    version: toNumber(r.version, 1),
    isFinal: r.isFinal === undefined ? true : (r.isFinal === true || String(r.isFinal).toLowerCase() === 'true'),
    comment: String(r.comment ?? r.komentar ?? ''),
    createdAt: toIso(r.createdAt ?? r.created_at),
    updatedAt: toIso(r.updatedAt ?? r.updated_at ?? r.createdAt ?? r.created_at),
  };
}

/** Kunci logis: satu penilai, satu siswa, satu tahap = satu penilaian. */
export function assessmentLogicalKey(r: Row): string {
  return `${r.studentId}|${r.assessorId}|${r.stage}`;
}

function isNewerRow(a: Row, b: Row): boolean {
  const va = toNumber(a.version, 0);
  const vb = toNumber(b.version, 0);
  if (va !== vb) return va > vb;
  return String(a.updatedAt || '') > String(b.updatedAt || '');
}

/** Gabungkan hasil Firestore dan Sheet berdasarkan kunci logis. Yang lebih baru dipakai; seri -> Firestore. */
export function mergeAssessments(fromFirestore: Row[], fromSheet: Row[]): Row[] {
  const map = new Map<string, Row>();
  const add = (raw: Row, source: 'firestore' | 'sheet') => {
    const n = normalizeAssessmentRow(raw);
    if (!n) return;
    n._source = source;
    const key = assessmentLogicalKey(n);
    const cur = map.get(key);
    if (!cur || isNewerRow(n, cur)) {
      map.set(key, n);
    }
  };
  fromFirestore.forEach(r => add(r, 'firestore'));
  fromSheet.forEach(r => add(r, 'sheet'));
  return [...map.values()];
}

// =====================================================
// TULIS & BACA GOOGLE APPS SCRIPT (SHEET)
// =====================================================

async function postToSheet(record: Row): Promise<void> {
  const sheetUrl = getSheetBackupUrl();
  if (!sheetUrl) throw new Error('URL Apps Script (VITE_SHEET_BACKUP_URL) belum diisi');
  const idToken = await getIdToken();
  const normalized = normalizeAssessmentRow(record) ?? record;
  // text/plain menghindari preflight CORS pada Apps Script.
  const res = await fetch(sheetUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'save', idToken, record: normalized }),
  });
  const json = await parseAppsScriptJson(res);
  if (!json.ok && json.status !== 'ok' && json.status !== 'success') {
    throw new Error('Sheet backup: ' + (json.error || json.message || 'Gagal menyimpan ke Sheet'));
  }
}

/**
 * Coba tulis ke Firestore. Jika kuota habis atau tidak ada koneksi (sampai
 * batas waktu), tulis ke Sheet. Kesalahan izin tetap dilempar apa adanya.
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

function extractRowsFromPayload(json: any): Row[] {
  if (Array.isArray(json)) return json;
  if (!json || typeof json !== 'object') return [];
  if (Array.isArray(json.rows)) return json.rows;
  if (Array.isArray(json.data)) return json.data;
  if (Array.isArray(json.assessments)) return json.assessments;
  if (Array.isArray(json.records)) return json.records;
  return [];
}

/** Ambil penilaian satu kelas dari Sheet (sudah dinormalisasi). */
export async function fetchSheetAssessments(classId: string): Promise<Row[]> {
  const sheetUrl = getSheetBackupUrl();
  if (!sheetUrl) return [];
  const idToken = await getIdToken();
  const separator = sheetUrl.includes('?') ? '&' : '?';
  const url = `${sheetUrl}${separator}classId=${encodeURIComponent(classId)}&idToken=${encodeURIComponent(idToken)}`;
  const res = await fetch(url, { redirect: 'follow' });
  const json = await parseAppsScriptJson(res);
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const isOk = json.ok === true || json.status === 'ok' || json.status === 'success' || Array.isArray(json.rows) || Array.isArray(json.data);
    if (!isOk) {
      throw new Error(json.error || json.message || 'Gagal membaca data dari Apps Script');
    }
  }
  const rows = extractRowsFromPayload(json);
  return rows
    .map(r => normalizeAssessmentRow({ ...r, classId: r.classId || classId }))
    .filter((r): r is Row => r !== null);
}

/** Ambil data Firestore + Sheet lalu gabungkan beserta statistik sumbernya. */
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
  const fsMap = new Map(fsNorm.map(r => [assessmentLogicalKey(r), r]));
  const sheetOnlyCount = sheetRows.filter(r => {
    const cur = fsMap.get(assessmentLogicalKey(r));
    return !cur || isNewerRow(r, cur);
  }).length;

  return {
    rows: mergeAssessments(fsNorm, sheetRows),
    sheetCount: sheetRows.length,
    sheetOnlyCount,
    sheetError,
  };
}

/** Salin penilaian dari Sheet yang belum ada (atau lebih baru) ke Firestore. */
export async function syncSheetRowsToFirestore(
  firestoreRows: Row[],
  sheetRows: Row[],
  writeOne?: (row: Row) => Promise<unknown>
): Promise<{ synced: number; skipped: number; failed: number }> {
  const fsNorm = firestoreRows.map(normalizeAssessmentRow).filter((r): r is Row => r !== null);
  const fsMap = new Map(fsNorm.map(r => [assessmentLogicalKey(r), r]));

  const defaultWrite = (row: Row) => {
    const clean: Record<string, any> = {};
    Object.entries(row).forEach(([k, v]) => {
      if (k !== '_source' && v !== undefined) clean[k] = v;
    });
    const docId = clean.id || `${clean.assessorId}_${clean.studentId}_${clean.stage}`;
    return qSetDoc(doc(db, 'assessments', docId), clean, { merge: true });
  };

  const writer = writeOne || defaultWrite;
  let synced = 0;
  let skipped = 0;
  let failed = 0;

  for (const raw of sheetRows) {
    const row = normalizeAssessmentRow(raw);
    if (!row) {
      skipped++;
      continue;
    }
    const existing = fsMap.get(assessmentLogicalKey(row));
    if (existing && !isNewerRow(row, existing)) {
      skipped++;
      continue;
    }
    try {
      await writer(row);
      synced++;
    } catch {
      failed++;
    }
  }
  return { synced, skipped, failed };
}

/** Pantau penilaian dari Sheet setiap 15 detik + langsung refresh jika URL Apps Script diubah. */
export function subscribeSheetAssessments(
  classId: string,
  onRows: (rows: Row[]) => void,
  onError?: (err: any) => void
): () => void {
  let stopped = false;

  const tick = async () => {
    if (!getSheetBackupUrl()) {
      if (!stopped) onRows([]);
      return;
    }
    try {
      const rows = await fetchSheetAssessments(classId);
      if (!stopped) onRows(rows);
    } catch (err) {
      if (!stopped && onError) onError(err);
    }
  };

  const onUrlChange = () => { tick(); };
  if (typeof window !== 'undefined') {
    window.addEventListener(SHEET_URL_EVENT, onUrlChange);
  }

  tick();
  const id = setInterval(tick, POLL_MS);
  return () => {
    stopped = true;
    clearInterval(id);
    if (typeof window !== 'undefined') {
      window.removeEventListener(SHEET_URL_EVENT, onUrlChange);
    }
  };
}

/** Jadwal tahap satu kelas dari Sheet. Dipakai saat pembacaan Firestore tidak tersedia. */
export async function fetchSheetConfig(classId: string): Promise<{ stageDeadlines: Record<string, any>; currentStage: string | null }> {
  const sheetUrl = getSheetBackupUrl();
  if (!sheetUrl) throw new Error('URL Apps Script (VITE_SHEET_BACKUP_URL) belum diisi');
  const idToken = await getIdToken();
  const separator = sheetUrl.includes('?') ? '&' : '?';
  const url = `${sheetUrl}${separator}action=config&classId=${encodeURIComponent(classId)}&idToken=${encodeURIComponent(idToken)}`;
  const res = await fetch(url, { redirect: 'follow' });
  const json = await parseAppsScriptJson(res);
  if (!json.ok && json.status !== 'ok' && json.status !== 'success') {
    throw new Error(json.error || json.message || 'Gagal membaca config dari Sheet');
  }
  return json.config;
}

/** Cek kode kelas untuk pendaftaran siswa (tanpa login). Mengembalikan kelas atau null. */
export async function lookupClassByCodePublic(code: string): Promise<{ id: string; name: string; code: string } | null> {
  const sheetUrl = getSheetBackupUrl();
  if (!sheetUrl || !code || !code.trim()) return null;
  try {
    const separator = sheetUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${sheetUrl}${separator}action=classByCode&code=${encodeURIComponent(code.trim())}`, {
      redirect: 'follow',
    });
    const json = await parseAppsScriptJson(res);
    return json.ok ? (json.class as any) : null;
  } catch {
    return null;
  }
}
