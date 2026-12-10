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

type Row = Record<string, any>;

const ENV_SHEET_URL: string = String(import.meta.env.VITE_SHEET_BACKUP_URL || '').trim();
const LS_SHEET_URL_KEY = 'spppt-sheet-backup-url';
const SHEET_URL_EVENT = 'spppt-sheet-url-changed';
const FIRESTORE_TIMEOUT_MS = 8000;
const POLL_MS = 15000;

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

async function postToSheet(record: Row): Promise<void> {
  const sheetUrl = getSheetBackupUrl();
  if (!sheetUrl) throw new Error('URL Apps Script (VITE_SHEET_BACKUP_URL) belum diisi');
  const idToken = await getIdToken();
  const normalized = normalizeAssessmentRow(record) ?? record;
  const { json } = await requestAppsScript(sheetUrl, {
    method: 'POST',
    body: JSON.stringify({ action: 'save', idToken, record: normalized }),
  });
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

/** Kirim salinan baris ke Google Sheet bila URL Apps Script terpasang (best-effort, tidak melempar error). */
export async function backupRecordToSheetBestEffort(record: Row): Promise<boolean> {
  if (!getSheetBackupUrl()) return false;
  try {
    await postToSheet(record);
    return true;
  } catch {
    return false;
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
    return {
      url: sheetUrl,
      via,
      httpStatus,
      rawCount: 0,
      normalizedCount: 0,
      matchedCount: 0,
      unmatchedClassIds: [],
      rawKeys: [],
      rawResponseKeys: [],
      sampleRaw: null,
      sampleNormalized: null,
      rows: [],
      error: err?.message || 'Gagal membaca data dari Apps Script',
    };
  }
}

/** Ambil penilaian satu kelas dari Sheet (sudah dinormalisasi). */
export async function fetchSheetAssessments(classId: string): Promise<Row[]> {
  if (!getSheetBackupUrl()) return [];
  const diag = await fetchSheetAssessmentsWithDiagnostics(classId);
  if (diag.error) {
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
  const { json } = await requestAppsScript(url, { method: 'GET' });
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
    const { json } = await requestAppsScript(
      `${sheetUrl}${separator}action=classByCode&code=${encodeURIComponent(code.trim())}`,
      { method: 'GET' }
    );
    return json.ok ? (json.class as any) : null;
  } catch {
    return null;
  }
}
