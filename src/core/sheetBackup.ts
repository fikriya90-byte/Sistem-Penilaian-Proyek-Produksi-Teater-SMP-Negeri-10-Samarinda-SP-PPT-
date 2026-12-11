/**
 * sheetBackup.ts — Integrasi & Cadangan Penilaian ke Google Sheet (via Apps Script)
 * ---------------------------------------------------------------------------------
 * Dipakai bersama Code.gs:
 * - Membaca & menggabungkan data penilaian dari Firestore + Google Sheet (Apps Script)
 * - Mendukung fallback proxy server-side (`/api/sheet-proxy`) bila browser terblokir CORS/302
 * - Normalisasi baris dari Google Sheet (objek maupun array 2D, desimal/koma, JSON scores, tanggal, kategori penilai)
 * - Mendukung konfigurasi URL Apps Script melalui env (`VITE_SHEET_BACKUP_URL`),
 *   `localStorage`, atau Firestore (`systemSettings/sheetBackup`) agar bisa diatur langsung dari aplikasi.
 * - Menyediakan sinkronisasi manual (tarik dari Sheet, diagnostik respons mentah, & pulihkan ke Firestore).
 */

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { ASSESSMENT_MATRIX, normalizeUserRole } from './constants';
import { qSetDoc } from './firestoreQueue';
import {
  CacheKeys,
  enqueueOfflineWrite,
  getCached,
  isBrowserOnline,
  registerOutboxProcessor,
  saveOfflineClassSnapshot,
  setCached,
} from './offlineCache';

type Row = Record<string, any>;

const ENV_SHEET_URL: string = String(import.meta.env.VITE_SHEET_BACKUP_URL || '').trim();
const LS_SHEET_URL_KEY = 'spppt-sheet-backup-url';
const SHEET_URL_EVENT = 'spppt-sheet-url-changed';
const FIRESTORE_TIMEOUT_MS = 8000;
const POLL_MS = 60000;
const SHEET_CACHE_TTL_MS = 5 * 60 * 1000;
const pendingDiagRequests = new Map<string, Promise<SheetDiagnosticsResult>>();

export type SheetAssessorCategory = 'GURU' | 'ATASAN' | 'REKAN' | 'BAWAHAN';

export interface SheetDiagnosticsResult {
  url: string;
  via: 'direct' | 'proxy' | 'none';
  httpStatus: number | null;
  rawCount: number;
  normalizedCount: number;
  matchedCount: number;
  unmatchedClassIds: string[];
  rawKeys: string[];
  rawResponseKeys: string[];
  sampleRaw: any;
  sampleNormalized: Row | null;
  rows: Row[];
  error: string | null;
}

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
// HELPER AUTH & NETWORK (DIRECT + PROXY FALLBACK)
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

function parseAppsScriptText(text: string, status: number): any {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error(`Apps Script mengembalikan respons kosong (HTTP ${status})`);
  }
  if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html') || trimmed.startsWith('<')) {
    throw new Error(
      'Apps Script mengembalikan halaman HTML, bukan JSON. Pastikan Deploy Web App diatur: "Execute as: Me" dan "Who has access: Anyone".'
    );
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new Error(`Respons Apps Script bukan JSON valid (HTTP ${status}): ${trimmed.slice(0, 140)}`);
  }
}

async function requestViaProxy(
  url: string,
  method: 'GET' | 'POST',
  payloadText?: string
): Promise<{ json: any; httpStatus: number; via: 'proxy' }> {
  const proxyRes = await fetch('/api/sheet-proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, method, payloadText }),
  });

  const proxyContentType = proxyRes.headers.get('content-type') || '';
  if (!proxyContentType.includes('application/json')) {
    throw new Error(`Proxy tidak tersedia (HTTP ${proxyRes.status})`);
  }

  const proxyJson = await proxyRes.json();
  if (!proxyJson || proxyJson.proxyOk !== true) {
    throw new Error(proxyJson?.error || `Proxy gagal menghubungi Apps Script (HTTP ${proxyRes.status})`);
  }

  const upstreamStatus = Number(proxyJson.status || 200);
  if (proxyJson.json !== null && proxyJson.json !== undefined) {
    return { json: proxyJson.json, httpStatus: upstreamStatus, via: 'proxy' };
  }
  return {
    json: parseAppsScriptText(String(proxyJson.bodyText || ''), upstreamStatus),
    httpStatus: upstreamStatus,
    via: 'proxy',
  };
}

async function requestAppsScript(
  url: string,
  options?: { method?: 'GET' | 'POST'; body?: string }
): Promise<{ json: any; httpStatus: number; via: 'direct' | 'proxy' }> {
  const method = options?.method || 'GET';
  const body = options?.body;
  let directError: Error | null = null;

  try {
    const res = await fetch(url, {
      method,
      redirect: 'follow',
      ...(method === 'POST'
        ? {
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body,
          }
        : {}),
    });
    const text = await res.text();
    const parsed = parseAppsScriptText(text, res.status);
    return { json: parsed, httpStatus: res.status, via: 'direct' };
  } catch (err: any) {
    directError = err instanceof Error ? err : new Error(String(err || 'Gagal fetch langsung'));
  }

  // Fallback ke /api/sheet-proxy saat running dengan Express dev/server (mengatasi CORS/302 redirect browser)
  try {
    return await requestViaProxy(url, method, body);
  } catch (proxyErr: any) {
    const proxyMsg = String(proxyErr?.message || '');
    // Jika proxy tidak ada (mis. hosting statis GitHub Pages), tampilkan error browser yang lebih informatif.
    if (proxyMsg.includes('Proxy tidak tersedia') || proxyMsg.includes('Failed to fetch')) {
      const msg = directError?.message || 'Gagal menghubungi Apps Script';
      if (msg.toLowerCase().includes('failed to fetch')) {
        throw new Error(
          'Browser terblokir saat menghubungi Apps Script (CORS/koneksi). Pastikan URL berakhiran /exec dan deployment Web App disetel "Who has access: Anyone".'
        );
      }
      throw directError;
    }
    throw proxyErr;
  }
}

// =====================================================
// NORMALISASI DATA PENILAIAN (OBJEK & ARRAY 2D)
// =====================================================

function canonicalKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function buildCanonicalMap(r: Row): Record<string, any> {
  const map: Record<string, any> = {};
  for (const [k, v] of Object.entries(r)) {
    const ck = canonicalKey(k);
    if (ck && map[ck] === undefined) {
      map[ck] = v;
    }
  }
  return map;
}

function pickField(r: Row, cmap: Record<string, any>, aliases: string[]): any {
  for (const key of aliases) {
    if (r[key] !== undefined && r[key] !== null && r[key] !== '') return r[key];
  }
  for (const key of aliases) {
    const ck = canonicalKey(key);
    if (cmap[ck] !== undefined && cmap[ck] !== null && cmap[ck] !== '') return cmap[ck];
  }
  return undefined;
}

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
  if (s === 'TAHAP 1' || s === 'PERSIAPAN' || s === '1') return 'PERSIAPAN';
  if (s === 'TAHAP 2' || s === 'PELAKSANAAN' || s === '2') return 'PELAKSANAAN';
  if (s === 'TAHAP 3' || s === 'PERTUNJUKAN' || s === 'PENTAS' || s === '3') return 'PERTUNJUKAN';
  if (s === 'TAHAP 4' || s === 'PASCA' || s === 'EVALUASI' || s === '4') return 'PASCA';
  return s;
}

/** Konversi array 2D (baris header + baris data) menjadi array objek jika perlu. */
function rowsToObjects(rows: any[], explicitHeaders?: any[]): Row[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const hasExplicitHeaders = Array.isArray(explicitHeaders) && explicitHeaders.length > 0;
  const firstIsArray = Array.isArray(rows[0]);

  if (!firstIsArray && !hasExplicitHeaders) {
    return rows.filter(r => r && typeof r === 'object' && !Array.isArray(r));
  }

  if (hasExplicitHeaders && firstIsArray) {
    const headers = explicitHeaders.map(h => String(h ?? '').trim());
    return rows
      .filter(r => Array.isArray(r))
      .map(arr => {
        const obj: Row = {};
        headers.forEach((h, i) => {
          if (h) obj[h] = arr[i];
        });
        return obj;
      });
  }

  if (firstIsArray) {
    const headers = (rows[0] as any[]).map(h => String(h ?? '').trim());
    return rows.slice(1)
      .filter(r => Array.isArray(r))
      .map(arr => {
        const obj: Row = {};
        headers.forEach((h, i) => {
          if (h) obj[h] = arr[i];
        });
        return obj;
      });
  }

  return rows.filter(r => r && typeof r === 'object');
}

function extractRowsFromPayload(json: any): Row[] {
  if (Array.isArray(json)) return rowsToObjects(json);
  if (!json || typeof json !== 'object') return [];

  const explicitHeaders = Array.isArray(json.headers) ? json.headers : undefined;

  if (Array.isArray(json.rows)) return rowsToObjects(json.rows, explicitHeaders);
  if (Array.isArray(json.values)) return rowsToObjects(json.values, explicitHeaders);
  if (Array.isArray(json.data)) return rowsToObjects(json.data, explicitHeaders);
  if (Array.isArray(json.assessments)) return rowsToObjects(json.assessments, explicitHeaders);
  if (Array.isArray(json.records)) return rowsToObjects(json.records, explicitHeaders);
  if (json.data && typeof json.data === 'object') {
    if (Array.isArray(json.data.rows)) return rowsToObjects(json.data.rows, json.data.headers || explicitHeaders);
    if (Array.isArray(json.data.values)) return rowsToObjects(json.data.values, json.data.headers || explicitHeaders);
    if (Array.isArray(json.data.assessments)) return rowsToObjects(json.data.assessments, json.data.headers || explicitHeaders);
  }
  return [];
}

/** Ubah baris mentah (Firestore atau Sheet) menjadi bentuk seragam. null jika tidak valid. */
export function normalizeAssessmentRow(r: Row): Row | null {
  if (!r || typeof r !== 'object') return null;

  const cmap = buildCanonicalMap(r);

  const studentName = String(
    pickField(r, cmap, ['studentName', 'student_name', 'namaSiswa', 'nama_siswa', 'nama']) ?? ''
  ).trim();

  const rawStudentId = pickField(r, cmap, [
    'studentId', 'student_id', 'uidSiswa', 'uid_siswa', 'idSiswa', 'id_siswa',
  ]);
  const studentId = String(rawStudentId ?? (studentName ? `name:${studentName.toLowerCase()}` : '')).trim();

  const rawAssessorId = pickField(r, cmap, [
    'assessorId', 'assessor_id', 'uidPenilai', 'uid_penilai', 'idPenilai', 'id_penilai',
  ]);
  const assessorName = String(
    pickField(r, cmap, ['assessorName', 'assessor_name', 'namaPenilai', 'nama_penilai', 'penilai']) ?? ''
  ).trim();
  const assessorId = String(rawAssessorId ?? (assessorName ? `assessor:${assessorName.toLowerCase()}` : 'sheet_assessor')).trim();

  const stage = normalizeStage(
    pickField(r, cmap, ['stage', 'stageId', 'stage_id', 'tahap', 'tahapan'])
  );

  if (!studentId || !assessorId || !stage) return null;

  const studentRole = String(
    pickField(r, cmap, ['studentRole', 'student_role', 'peranSiswa', 'peran_siswa', 'peran']) ?? ''
  ).trim();
  const assessorRole = String(
    pickField(r, cmap, ['assessorRole', 'assessor_role', 'peranPenilai', 'peran_penilai']) ?? ''
  ).trim();
  const scores = parseScores(pickField(r, cmap, ['scores', 'skor', 'rincianSkor', 'rincian_skor']));

  let totalScore = toNumber(
    pickField(r, cmap, ['totalScore', 'total_score', 'nilaiAkhir', 'nilai_akhir', 'score', 'nilai']),
    NaN
  );
  if (!Number.isFinite(totalScore)) {
    const vals = Object.values(scores);
    if (vals.length > 0) {
      const avg14 = vals.reduce((s, v) => s + v, 0) / vals.length;
      totalScore = avg14 <= 4 ? Math.round(avg14 * 25 * 10) / 10 : Math.round(avg14 * 10) / 10;
    } else {
      totalScore = 0;
    }
  }

  const autoScores = parseJsonObject(pickField(r, cmap, ['autoScores', 'auto_scores']));
  const assessorCategory = inferAssessorCategory(
    pickField(r, cmap, ['assessorCategory', 'assessor_category', 'category', 'kategori', 'kategoriPenilai']),
    assessorRole,
    studentRole
  );

  const classId = String(
    pickField(r, cmap, ['classId', 'class_id', 'idKelas', 'id_kelas', 'kelasId', 'kelas']) ?? ''
  ).trim();
  const studentDivision = String(
    pickField(r, cmap, ['studentDivision', 'student_division', 'divisiSiswa', 'divisi']) ?? ''
  ).trim();
  const comment = String(
    pickField(r, cmap, ['comment', 'komentar', 'catatan', 'notes']) ?? ''
  );
  const createdAt = toIso(pickField(r, cmap, ['createdAt', 'created_at', 'timestamp', 'tanggal', 'waktu']));
  const updatedAt = toIso(
    pickField(r, cmap, ['updatedAt', 'updated_at', 'createdAt', 'created_at', 'timestamp', 'tanggal'])
  );
  const rawIsFinal = pickField(r, cmap, ['isFinal', 'is_final', 'final']);
  const rawRevision = pickField(r, cmap, ['teacherRevision', 'teacher_revision', 'revisiGuru']);
  const parsedRevision = rawRevision ? parseJsonObject(rawRevision) : {};
  const hasRevision = Boolean(parsedRevision && (parsedRevision.revisedAt || parsedRevision.newScore !== undefined));

  return {
    ...r,
    id: String(r.id || `${assessorId}_${studentId}_${stage}`),
    classId,
    studentId,
    studentName,
    studentRole,
    studentDivision: studentDivision || undefined,
    assessorId,
    assessorName,
    assessorRole,
    assessorCategory,
    assessorType: String(pickField(r, cmap, ['assessorType', 'assessor_type']) ?? 'REKAN'),
    stage,
    scores,
    ...(Object.keys(autoScores).length > 0 ? { autoScores } : {}),
    ...(hasRevision ? { teacherRevision: parsedRevision } : {}),
    totalScore,
    version: toNumber(pickField(r, cmap, ['version', 'versi']), 1),
    isFinal: rawIsFinal === undefined ? true : (rawIsFinal === true || String(rawIsFinal).toLowerCase() === 'true'),
    comment,
    createdAt,
    updatedAt,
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

async function sendSheetAction(action: string, payload: Record<string, any>): Promise<any> {
  const sheetUrl = getSheetBackupUrl();
  if (!sheetUrl) throw new Error('URL Apps Script belum diisi');
  const idToken = await getIdToken();
  const { json } = await requestAppsScript(sheetUrl, {
    method: 'POST',
    body: JSON.stringify({ action, idToken, ...payload }),
  });
  if (!json.ok && json.status !== 'ok' && json.status !== 'success') {
    throw new Error(json.error || json.message || `Apps Script gagal menjalankan ${action}`);
  }
  return json;
}

async function postToSheet(record: Row): Promise<void> {
  const normalized = normalizeAssessmentRow(record) ?? record;
  await sendSheetAction('save', { record: normalized });
}

function isQueueableOfflineOrNetworkError(err: any): boolean {
  if (!isBrowserOnline()) return true;
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('koneksi') ||
    msg.includes('cors')
  );
}

// Daftarkan processor outbox agar tulisan Sheet/ekstra otomatis terkirim ulang saat kembali online
registerOutboxProcessor(async (item) => {
  if (!getSheetBackupUrl()) {
    throw new Error('URL Apps Script belum diisi');
  }
  if (item.type === 'sheet_assessment') {
    await postToSheet(item.payload);
  } else if (item.type === 'sheet_extra') {
    await sendSheetAction('backupExtra', item.payload);
  } else if (item.type === 'sheet_batch_backup') {
    await sendSheetAction('backupBatch', item.payload);
  } else if (item.type === 'sheet_kas_archive') {
    await sendSheetAction('backupKasArchive', item.payload);
  }
});

/**
 * Coba tulis ke Firestore. Jika kuota habis atau tidak ada koneksi (sampai
 * batas waktu), tulis ke Sheet — atau antrekan ke Outbox offline jika sedang offline.
 */
export async function saveAssessmentWithBackup(
  record: Row,
  firestoreWrite: () => Promise<unknown>
): Promise<'firestore' | 'sheet' | 'outbox'> {
  try {
    await withTimeout(firestoreWrite(), FIRESTORE_TIMEOUT_MS);
    return 'firestore';
  } catch (err) {
    if (!isBackupWorthy(err)) throw err;
    try {
      await postToSheet(record);
      return 'sheet';
    } catch (sheetErr) {
      if (isQueueableOfflineOrNetworkError(sheetErr)) {
        const norm = normalizeAssessmentRow(record) ?? record;
        enqueueOfflineWrite({
          type: 'sheet_assessment',
          label: `Nilai ${norm.studentName || norm.studentId} (${norm.stage})`,
          payload: norm,
          dedupeKey: `assess_${norm.assessorId}_${norm.studentId}_${norm.stage}`,
        });
        return 'outbox';
      }
      throw sheetErr;
    }
  }
}

/** Kirim salinan baris ke Google Sheet bila URL Apps Script terpasang (best-effort + outbox bila offline). */
export async function backupRecordToSheetBestEffort(record: Row): Promise<boolean> {
  if (!getSheetBackupUrl()) return false;
  if (!isBrowserOnline()) {
    const norm = normalizeAssessmentRow(record) ?? record;
    enqueueOfflineWrite({
      type: 'sheet_assessment',
      label: `Nilai ${norm.studentName || norm.studentId} (${norm.stage})`,
      payload: norm,
      dedupeKey: `assess_${norm.assessorId}_${norm.studentId}_${norm.stage}`,
    });
    return false;
  }
  try {
    await postToSheet(record);
    return true;
  } catch (err) {
    if (isQueueableOfflineOrNetworkError(err)) {
      const norm = normalizeAssessmentRow(record) ?? record;
      enqueueOfflineWrite({
        type: 'sheet_assessment',
        label: `Nilai ${norm.studentName || norm.studentId} (${norm.stage})`,
        payload: norm,
        dedupeKey: `assess_${norm.assessorId}_${norm.studentId}_${norm.stage}`,
      });
    }
    return false;
  }
}

// =====================================================
// SINKRONISASI EKSTRA & BACKUP LENGKAP KE APPS SCRIPT
// =====================================================

export interface ExtraSyncModuleOption {
  id: string;
  label: string;
  collections: string[];
  description: string;
}

export const EXTRA_SYNC_MODULES: ExtraSyncModuleOption[] = [
  { id: 'assessments', label: 'Nilai 360 & Pertunjukan', collections: ['assessments'], description: 'Seluruh rekaman penilaian siswa & kelompok' },
  { id: 'users', label: 'Data Siswa & Peran', collections: ['users'], description: 'Daftar siswa, peran kerabat kerja, divisi, kontak' },
  { id: 'configs', label: 'Tahapan & Bobot Nilai', collections: ['classes', 'stageManager', 'assessorWeights'], description: 'Konfigurasi tahap produksi & bobot akumulasi' },
  { id: 'attendance', label: 'Presensi & Kehadiran', collections: ['attendanceSessions', 'attendanceRecords'], description: 'Sesi absensi & catatan hadir/izin/sakit/alpa' },
  { id: 'deadlines', label: 'Tugas, Deadline & Progres', collections: ['deadlines', 'deadlineSubmissions', 'tasks'], description: 'Daftar tugas dan pengumpulan siswa' },
  { id: 'schedules', label: 'Jadwal & Timeline', collections: ['schedules', 'timelineWeeks', 'divisionSchedules'], description: 'Agenda latihan, gladi, rapat, dan timeline' },
  { id: 'finance', label: 'Kas & RAB Produksi', collections: ['kasSettings', 'kasPeriods', 'kasPayments', 'cashEntries', 'kasArchives', 'rabItems', 'rabDocuments'], description: 'Catatan kas kelas, arsip kas & rencana anggaran' },
  { id: 'production', label: 'Notulensi, Info & Studio', collections: ['notulensi', 'information', 'broadcasts', 'properties', 'musicCues', 'faceCharts', 'costumes'], description: 'Arsip rapat, pengumuman, dan data divisi' },
];

export async function syncExtraDatasetToSheet(
  classId: string,
  className: string,
  moduleKey: string,
  records: Record<string, any>
): Promise<{ status: 'synced' | 'queued'; error?: string }> {
  const payload = {
    classId,
    className,
    module: moduleKey,
    syncedAt: new Date().toISOString(),
    records,
  };

  if (!getSheetBackupUrl() || !isBrowserOnline()) {
    enqueueOfflineWrite({
      type: 'sheet_extra',
      label: `Backup ${moduleKey} (${className || classId})`,
      payload,
      dedupeKey: `extra_${classId}_${moduleKey}`,
    });
    return { status: 'queued' };
  }

  try {
    await sendSheetAction('backupExtra', payload);
    return { status: 'synced' };
  } catch (err: any) {
    if (isQueueableOfflineOrNetworkError(err)) {
      enqueueOfflineWrite({
        type: 'sheet_extra',
        label: `Backup ${moduleKey} (${className || classId})`,
        payload,
        dedupeKey: `extra_${classId}_${moduleKey}`,
      });
      return { status: 'queued', error: err?.message };
    }
    throw err;
  }
}

export async function syncFullClassBackupToSheet(
  backup: {
    classId: string;
    className: string;
    createdAt: string;
    collections: Record<string, any[]>;
    configs?: Record<string, any>;
    stats?: Record<string, number>;
  },
  selectedGroupIds?: string[]
): Promise<{
  status: 'synced' | 'queued' | 'local-only';
  syncedGroups: string[];
  queuedGroups: string[];
  message: string;
}> {
  // Selalu simpan snapshot offline di perangkat terlebih dahulu agar aman dari kuota habis
  saveOfflineClassSnapshot(backup.classId, backup);

  const activeGroups = selectedGroupIds && selectedGroupIds.length > 0
    ? EXTRA_SYNC_MODULES.filter((m) => selectedGroupIds.includes(m.id))
    : EXTRA_SYNC_MODULES;

  const groupedPayload: Record<string, Record<string, any>> = {};
  activeGroups.forEach((grp) => {
    const data: Record<string, any> = {};
    grp.collections.forEach((col) => {
      if (col === 'stageManager' || col === 'assessorWeights') {
        if (backup.configs?.[col]) data[col] = backup.configs[col];
      } else if (backup.collections[col]) {
        data[col] = backup.collections[col];
      }
    });
    groupedPayload[grp.id] = data;
  });

  if (!getSheetBackupUrl()) {
    return {
      status: 'local-only',
      syncedGroups: [],
      queuedGroups: [],
      message: 'Snapshot tersimpan di penyimpanan offline perangkat (URL Apps Script belum diisi).',
    };
  }

  if (!isBrowserOnline()) {
    enqueueOfflineWrite({
      type: 'sheet_batch_backup',
      label: `Backup Lengkap ${backup.className || backup.classId}`,
      payload: {
        classId: backup.classId,
        className: backup.className,
        createdAt: backup.createdAt,
        groups: groupedPayload,
      },
      dedupeKey: `batch_${backup.classId}`,
    });
    return {
      status: 'queued',
      syncedGroups: [],
      queuedGroups: activeGroups.map((g) => g.id),
      message: 'Sedang offline — backup penuh disimpan di antrean & akan otomatis dikirim saat online.',
    };
  }

  // Coba kirim 1x batch dulu (lebih cepat & hemat request)
  try {
    await sendSheetAction('backupBatch', {
      classId: backup.classId,
      className: backup.className,
      createdAt: backup.createdAt,
      groups: groupedPayload,
    });
    return {
      status: 'synced',
      syncedGroups: activeGroups.map((g) => g.id),
      queuedGroups: [],
      message: `Seluruh ${activeGroups.length} paket data berhasil disinkronkan ke Google Sheet.`,
    };
  } catch (batchErr: any) {
    // Fallback per modul (mis. bila Apps Script hanya mendukung action save/backupExtra atau ukuran batch besar)
    const syncedGroups: string[] = [];
    const queuedGroups: string[] = [];

    for (const grp of activeGroups) {
      if (grp.id === 'assessments') {
        const assessRows = backup.collections.assessments || [];
        let assessOk = 0;
        for (const row of assessRows.slice(0, 120)) {
          const ok = await backupRecordToSheetBestEffort(row);
          if (ok) assessOk++;
        }
        if (assessOk > 0 || assessRows.length === 0) syncedGroups.push(grp.id);
        else queuedGroups.push(grp.id);
        continue;
      }

      try {
        const res = await syncExtraDatasetToSheet(
          backup.classId,
          backup.className,
          grp.id,
          groupedPayload[grp.id]
        );
        if (res.status === 'synced') syncedGroups.push(grp.id);
        else queuedGroups.push(grp.id);
      } catch {
        queuedGroups.push(grp.id);
      }
    }

    if (syncedGroups.length > 0) {
      return {
        status: queuedGroups.length > 0 ? 'queued' : 'synced',
        syncedGroups,
        queuedGroups,
        message: `${syncedGroups.length} modul tersinkron ke Google Sheet${queuedGroups.length > 0 ? `, ${queuedGroups.length} masuk antrean offline` : ''}.`,
      };
    }

    // Jika Apps Script belum mendukung action backupBatch/backupExtra, tetap beri pesan jelas + aman offline
    enqueueOfflineWrite({
      type: 'sheet_batch_backup',
      label: `Backup Lengkap ${backup.className || backup.classId}`,
      payload: {
        classId: backup.classId,
        className: backup.className,
        createdAt: backup.createdAt,
        groups: groupedPayload,
      },
      dedupeKey: `batch_${backup.classId}`,
    });

    return {
      status: 'queued',
      syncedGroups: [],
      queuedGroups: activeGroups.map((g) => g.id),
      message: `Backup tersimpan offline & masuk antrean (${batchErr?.message || 'Periksa dukungan action backupBatch di Code.gs'}).`,
    };
  }
}

export async function fetchExtraDatasetFromSheet(
  classId: string,
  moduleKey: string
): Promise<Record<string, any> | null> {
  const sheetUrl = getSheetBackupUrl();
  const cacheKey = `sheet-extra:${classId}:${moduleKey}`;
  const cached = getCached<Record<string, any>>(cacheKey, SHEET_CACHE_TTL_MS, true);

  if (!sheetUrl || !isBrowserOnline()) {
    return cached.data;
  }

  try {
    const idToken = await getIdToken();
    const separator = sheetUrl.includes('?') ? '&' : '?';
    const url = `${sheetUrl}${separator}action=getExtra&classId=${encodeURIComponent(classId)}&module=${encodeURIComponent(moduleKey)}&idToken=${encodeURIComponent(idToken)}`;
    const { json } = await requestAppsScript(url, { method: 'GET' });
    if (json && (json.ok || json.status === 'ok') && json.records) {
      setCached(cacheKey, json.records);
      return json.records;
    }
    return cached.data;
  } catch {
    return cached.data;
  }
}

export async function syncKasArchiveToSheet(archive: Record<string, any>): Promise<{ status: 'synced' | 'queued'; error?: string }> {
  const payload = { archive };
  const label = `Arsip Kas: ${archive.title || archive.id}`;
  const dedupeKey = `kas_archive_${archive.classId}_${archive.id}`;

  if (!getSheetBackupUrl() || !isBrowserOnline()) {
    enqueueOfflineWrite({
      type: 'sheet_kas_archive',
      label,
      payload,
      dedupeKey,
    });
    return { status: 'queued' };
  }

  try {
    await sendSheetAction('backupKasArchive', payload);
    return { status: 'synced' };
  } catch (err: any) {
    if (isQueueableOfflineOrNetworkError(err)) {
      enqueueOfflineWrite({
        type: 'sheet_kas_archive',
        label,
        payload,
        dedupeKey,
      });
      return { status: 'queued', error: err?.message };
    }
    throw err;
  }
}

export async function fetchKasArchivesFromSheet(classId: string): Promise<any[]> {
  const sheetUrl = getSheetBackupUrl();
  const cacheKey = `sheet-kas-archives:${classId}`;
  const cached = getCached<any[]>(cacheKey, SHEET_CACHE_TTL_MS, true);

  if (!sheetUrl) {
    throw new Error('URL Apps Script belum diisi.');
  }
  if (!isBrowserOnline()) {
    if (cached.data) return cached.data;
    throw new Error('Perangkat sedang offline.');
  }

  try {
    const idToken = await getIdToken();
    const separator = sheetUrl.includes('?') ? '&' : '?';
    const url = `${sheetUrl}${separator}action=getKasArchives&classId=${encodeURIComponent(classId)}&idToken=${encodeURIComponent(idToken)}`;
    const { json } = await requestAppsScript(url, { method: 'GET' });
    if (json && (json.ok || json.status === 'ok')) {
      const list = Array.isArray(json.archives)
        ? json.archives.map((a: any) => ({ ...a, source: 'sheet' }))
        : [];
      setCached(cacheKey, list);
      return list;
    }
    throw new Error(json?.error || 'Apps Script belum mendukung action getKasArchives. Pastikan Code.gs sudah diperbarui.');
  } catch (err) {
    if (cached.data && isQueueableOfflineOrNetworkError(err)) {
      return cached.data;
    }
    throw err;
  }
}

/** Ambil penilaian satu kelas dari Sheet beserta info diagnostik lengkap. */
export async function fetchSheetAssessmentsWithDiagnostics(
  classId: string,
  urlOverride?: string
): Promise<SheetDiagnosticsResult> {
  const sheetUrl = (urlOverride !== undefined ? urlOverride : getSheetBackupUrl()).trim();
  if (!sheetUrl) {
    return {
      url: '',
      via: 'none',
      httpStatus: null,
      rawCount: 0,
      normalizedCount: 0,
      matchedCount: 0,
      unmatchedClassIds: [],
      rawKeys: [],
      rawResponseKeys: [],
      sampleRaw: null,
      sampleNormalized: null,
      rows: [],
      error: 'URL Apps Script belum diisi.',
    };
  }

  const cacheKey = CacheKeys.sheetRows(classId);
  if (!urlOverride && !isBrowserOnline()) {
    const cached = getCached<Row[]>(cacheKey, SHEET_CACHE_TTL_MS, true);
    return {
      url: sheetUrl,
      via: 'none',
      httpStatus: null,
      rawCount: cached.data?.length || 0,
      normalizedCount: cached.data?.length || 0,
      matchedCount: cached.data?.length || 0,
      unmatchedClassIds: [],
      rawKeys: [],
      rawResponseKeys: [],
      sampleRaw: null,
      sampleNormalized: cached.data?.[0] ?? null,
      rows: cached.data || [],
      error: cached.data ? null : 'Perangkat sedang offline & belum ada cache Google Sheet.',
    };
  }

  const reqKey = `${sheetUrl}|${classId}`;
  const existingReq = pendingDiagRequests.get(reqKey);
  if (existingReq) return existingReq;

  const exec = (async (): Promise<SheetDiagnosticsResult> => {
    let via: 'direct' | 'proxy' | 'none' = 'none';
    let httpStatus: number | null = null;

    try {
      const idToken = await getIdToken();
      const separator = sheetUrl.includes('?') ? '&' : '?';
      const queryUrl = classId
        ? `${sheetUrl}${separator}classId=${encodeURIComponent(classId)}&idToken=${encodeURIComponent(idToken)}`
        : `${sheetUrl}${separator}idToken=${encodeURIComponent(idToken)}`;

      const response = await requestAppsScript(queryUrl, { method: 'GET' });
      via = response.via;
      httpStatus = response.httpStatus;
      const json = response.json;

      const rawResponseKeys =
        json && typeof json === 'object' && !Array.isArray(json)
          ? Object.keys(json)
          : Array.isArray(json)
            ? ['[Array]']
            : [];

      if (json && typeof json === 'object' && !Array.isArray(json)) {
        const hasArrayPayload =
          Array.isArray(json.rows) ||
          Array.isArray(json.values) ||
          Array.isArray(json.data) ||
          Array.isArray(json.assessments) ||
          Array.isArray(json.records) ||
          (json.data && typeof json.data === 'object' && (Array.isArray(json.data.rows) || Array.isArray(json.data.values)));

        const isOk =
          json.ok === true ||
          json.status === 'ok' ||
          json.status === 'success' ||
          hasArrayPayload;

        if (!isOk) {
          throw new Error(json.error || json.message || 'Apps Script mengembalikan status gagal');
        }
      }

      const rawRows = extractRowsFromPayload(json);
      const sampleRaw = rawRows[0] ?? null;
      const rawKeys = sampleRaw && typeof sampleRaw === 'object' ? Object.keys(sampleRaw) : [];

      const allNormalized = rawRows
        .map(r => normalizeAssessmentRow({ ...r, classId: r.classId ?? r.class_id ?? classId }))
        .filter((r): r is Row => r !== null);

      const targetClassLower = classId.trim().toLowerCase();
      const unmatchedSet = new Set<string>();

      const matchedRows = targetClassLower
        ? allNormalized.filter(r => {
            const rowCid = String(r.classId || '').trim();
            if (!rowCid) return true;
            if (rowCid.toLowerCase() === targetClassLower) return true;
            unmatchedSet.add(rowCid);
            return false;
          })
        : allNormalized;

      setCached(cacheKey, matchedRows);

      return {
        url: sheetUrl,
        via,
        httpStatus,
        rawCount: rawRows.length,
        normalizedCount: allNormalized.length,
        matchedCount: matchedRows.length,
        unmatchedClassIds: Array.from(unmatchedSet),
        rawKeys,
        rawResponseKeys,
        sampleRaw,
        sampleNormalized: matchedRows[0] ?? allNormalized[0] ?? null,
        rows: matchedRows,
        error: null,
      };
    } catch (err: any) {
      const cached = getCached<Row[]>(cacheKey, SHEET_CACHE_TTL_MS, true);
      return {
        url: sheetUrl,
        via,
        httpStatus,
        rawCount: cached.data?.length || 0,
        normalizedCount: cached.data?.length || 0,
        matchedCount: cached.data?.length || 0,
        unmatchedClassIds: [],
        rawKeys: [],
        rawResponseKeys: [],
        sampleRaw: null,
        sampleNormalized: cached.data?.[0] ?? null,
        rows: cached.data || [],
        error: err?.message || 'Gagal membaca data dari Apps Script',
      };
    } finally {
      pendingDiagRequests.delete(reqKey);
    }
  })();

  pendingDiagRequests.set(reqKey, exec);
  return exec;
}

/** Ambil penilaian satu kelas dari Sheet (sudah dinormalisasi + fallback cache lokal). */
export async function fetchSheetAssessments(classId: string): Promise<Row[]> {
  if (!getSheetBackupUrl()) return [];
  const cacheKey = CacheKeys.sheetRows(classId);
  const diag = await fetchSheetAssessmentsWithDiagnostics(classId);
  if (diag.error) {
    const cached = getCached<Row[]>(cacheKey, SHEET_CACHE_TTL_MS, true);
    if (cached.data && cached.data.length > 0) {
      return cached.data;
    }
    throw new Error(diag.error);
  }
  return diag.rows;
}

/** Uji koneksi URL Apps Script tanpa harus masuk kelas tertentu. */
export async function testSheetConnection(
  urlOverride?: string,
  classId = ''
): Promise<SheetDiagnosticsResult> {
  return fetchSheetAssessmentsWithDiagnostics(classId, urlOverride);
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

/** Pantau penilaian dari Sheet setiap 60 detik (hanya saat tab aktif & online) + langsung emit cache lokal. */
export function subscribeSheetAssessments(
  classId: string,
  onRows: (rows: Row[]) => void,
  onError?: (err: any) => void
): () => void {
  let stopped = false;

  const cached = getCached<Row[]>(CacheKeys.sheetRows(classId), SHEET_CACHE_TTL_MS, true);
  if (cached.data && cached.data.length > 0) {
    onRows(cached.data);
  }

  const tick = async (force = false) => {
    if (!getSheetBackupUrl()) {
      if (!stopped) onRows([]);
      return;
    }
    if (!isBrowserOnline()) return;
    if (!force && typeof document !== 'undefined' && document.hidden) return;
    try {
      const rows = await fetchSheetAssessments(classId);
      if (!stopped) onRows(rows);
    } catch (err) {
      if (!stopped && onError) onError(err);
    }
  };

  const onUrlChange = () => { tick(true); };
  const onOnline = () => { tick(true); };
  if (typeof window !== 'undefined') {
    window.addEventListener(SHEET_URL_EVENT, onUrlChange);
    window.addEventListener('online', onOnline);
  }

  tick(true);
  const id = setInterval(() => tick(false), POLL_MS);
  return () => {
    stopped = true;
    clearInterval(id);
    if (typeof window !== 'undefined') {
      window.removeEventListener(SHEET_URL_EVENT, onUrlChange);
      window.removeEventListener('online', onOnline);
    }
  };
}

/** Jadwal tahap satu kelas dari Sheet (dengan cache lokal semi-offline). */
export async function fetchSheetConfig(classId: string): Promise<{ stageDeadlines: Record<string, any>; currentStage: string | null }> {
  const cfgKey = CacheKeys.sheetConfig(classId);
  const cached = getCached<{ stageDeadlines: Record<string, any>; currentStage: string | null }>(cfgKey, SHEET_CACHE_TTL_MS, true);

  const sheetUrl = getSheetBackupUrl();
  if (!sheetUrl) {
    if (cached.data) return cached.data;
    throw new Error('URL Apps Script (VITE_SHEET_BACKUP_URL) belum diisi');
  }
  if (!isBrowserOnline()) {
    if (cached.data) return cached.data;
    throw new Error('Perangkat sedang offline');
  }

  try {
    const idToken = await getIdToken();
    const separator = sheetUrl.includes('?') ? '&' : '?';
    const url = `${sheetUrl}${separator}action=config&classId=${encodeURIComponent(classId)}&idToken=${encodeURIComponent(idToken)}`;
    const { json } = await requestAppsScript(url, { method: 'GET' });
    if (!json.ok && json.status !== 'ok' && json.status !== 'success') {
      throw new Error(json.error || json.message || 'Gagal membaca config dari Sheet');
    }
    setCached(cfgKey, json.config);
    return json.config;
  } catch (err) {
    if (cached.data) return cached.data;
    throw err;
  }
}

/** Cek kode kelas untuk pendaftaran siswa (tanpa login). Mengembalikan kelas atau null. */
export async function lookupClassByCodePublic(code: string): Promise<{ id: string; name: string; code: string } | null> {
  const sheetUrl = getSheetBackupUrl();
  if (!sheetUrl || !code || !code.trim()) return null;
  try {
    const separator = sheetUrl.includes('?') ? '&' : '?';
    const cleanCode = code.replace(/[\s\-_]+/g, '').trim();
    const { json } = await requestAppsScript(
      `${sheetUrl}${separator}action=classByCode&code=${encodeURIComponent(cleanCode)}`,
      { method: 'GET' }
    );
    return json.ok ? (json.class as any) : null;
  } catch {
    return null;
  }
}
