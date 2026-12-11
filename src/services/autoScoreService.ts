// src/services/autoScoreService.ts
import { AttendanceRecord, AttendanceSession, DeadlineSubmission, ProductionStage, TaskItem, UserProfile, AssessmentRecord } from '../core/types';
import {
  ASSESSMENT_MATRIX,
  ASSESSOR_WEIGHTS,
  STAGES,
  isTeacherAssessorRole,
  isTeacherExemptFromGradingRole,
  normalizeUserRole,
} from '../core/constants';

// =====================================================
// 0. BOBOT NILAI AKHIR (skala 100, total harus = 100)
// Ubah angka di sini saja.
// =====================================================
export const FINAL_WEIGHTS = {
  PERTUNJUKAN_GURU: 30, // satu penilaian guru untuk seluruh pertunjukan, berlaku ke semua siswa
  STAGE: { PERSIAPAN: 10, PELAKSANAAN: 15, PERTUNJUKAN: 15, PASCA: 10 } as Record<string, number>,
  DEADLINE: 10,
  ATTENDANCE: 10,
};

(function validateWeights() {
  const stageSum = Object.values(FINAL_WEIGHTS.STAGE).reduce((a, b) => a + b, 0);
  const total = FINAL_WEIGHTS.PERTUNJUKAN_GURU + stageSum + FINAL_WEIGHTS.DEADLINE + FINAL_WEIGHTS.ATTENDANCE;
  if (total !== 100) console.warn(`[autoScore] Total bobot = ${total}, seharusnya 100.`);
})();

const DAY_MS = 86400000;
const TEACHER_GROUP = 'GURU';
const PERFORMANCE_KEY = 'PENAMPILAN_GURU';

function clamp100(v: any): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

// =====================================================
// 1. SKOR TANGGUNG JAWAB / DEADLINE
// =====================================================
export interface TaskResponsibilityResult {
  score: 1 | 2 | 3 | 4;
  totalTasks: number;
  awal: number;
  tepat: number;
  telatRingan: number;
  telatBerat: number;
  belum: number;
  pctOnTime: number;
  criticalLate: number;
  criticalMissed: number;
  details: Array<{ taskId: string; title: string; status: string; dueDate: string }>;
}

export function computeTaskResponsibility(
  student: UserProfile,
  tasks: TaskItem[],
  submissions: DeadlineSubmission[],
  stage?: ProductionStage
): TaskResponsibilityResult {
  const myTasks = tasks.filter(t => {
    const tStage = (t as any).stage ?? (t as any).stageId;
    if (stage && tStage && tStage !== stage) return false;
    if (t.status === 'CANCELLED') return false;

    const scope = (t as any).targetScope;
    if (scope === 'SEMUA') return true;
    if (scope === 'PERAN') return (t as any).targetRole === student.role;
    if (scope === 'DIVISI') return (t as any).targetDivision === student.divisionName;
    if (scope === 'CUSTOM') {
      const tr = (t as any).targetRoles || [];
      const td = (t as any).targetDivisions || [];
      const tu = (t as any).targetUserIds || [];
      if (tr.length > 0 && tr.includes(student.role)) return true;
      if (td.length > 0 && student.divisionName && td.includes(student.divisionName)) return true;
      if (tu.length > 0) return tu.includes(student.uid);
      return true;
    }

    return (
      t.assigneeId === student.uid ||
      (t as any).targetRole === student.role ||
      (t as any).targetDivision === student.divisionName ||
      t.assigneeName === 'Semua Siswa' ||
      t.assigneeName === 'Semua Anggota Divisi'
    );
  });

  let awal = 0, tepat = 0, telatRingan = 0, telatBerat = 0, belum = 0;
  let criticalLate = 0, criticalMissed = 0;
  const details: TaskResponsibilityResult['details'] = [];

  myTasks.forEach(task => {
    const sub = submissions.find(s => s.deadlineId === task.id && s.studentId === student.uid);
    const isCritical = !!task.isCritical;

    if (!sub || sub.status === 'BELUM') {
      belum += 1;
      if (isCritical) criticalMissed += 1;
      details.push({ taskId: task.id, title: task.title, status: 'BELUM', dueDate: task.dueDate });
      return;
    }

    if (sub.status === 'SELESAI' && sub.submittedAt) {
      const dueMs = new Date(task.dueDate).getTime();
      const subMs = new Date(sub.submittedAt).getTime();
      if (!Number.isFinite(dueMs) || !Number.isFinite(subMs)) {
        tepat += 1;
        details.push({ taskId: task.id, title: task.title, status: 'TEPAT', dueDate: task.dueDate });
        return;
      }
      const diffMs = subMs - dueMs;

      if (diffMs <= -DAY_MS) {
        awal += 1;
        details.push({ taskId: task.id, title: task.title, status: 'AWAL', dueDate: task.dueDate });
      } else if (diffMs <= 0) {
        tepat += 1;
        details.push({ taskId: task.id, title: task.title, status: 'TEPAT', dueDate: task.dueDate });
      } else if (diffMs <= 2 * DAY_MS) {
        telatRingan += 1;
        if (isCritical) criticalLate += 1;
        details.push({ taskId: task.id, title: task.title, status: 'TELAT_RINGAN', dueDate: task.dueDate });
      } else {
        telatBerat += 1;
        if (isCritical) criticalLate += 1;
        details.push({ taskId: task.id, title: task.title, status: 'TELAT_BERAT', dueDate: task.dueDate });
      }
    } else if (sub.status === 'TERLAMBAT') {
      telatBerat += 1;
      if (isCritical) criticalLate += 1;
      details.push({ taskId: task.id, title: task.title, status: 'TELAT_BERAT', dueDate: task.dueDate });
    }
  });

  const totalTasks = myTasks.length;
  if (totalTasks === 0) {
    return {
      score: 4, totalTasks: 0,
      awal: 0, tepat: 0, telatRingan: 0, telatBerat: 0, belum: 0,
      pctOnTime: 100, criticalLate: 0, criticalMissed: 0, details: [],
    };
  }

  const onTime = awal + tepat;
  const pctOnTime = Math.round((onTime / totalTasks) * 100);

  // >= 90% -> 4 | 75-89% -> 3 | 50-74% -> 2 | < 50% -> 1
  let score: 1 | 2 | 3 | 4;
  if (pctOnTime >= 90 && criticalMissed === 0) score = 4;
  else if (pctOnTime >= 75 && criticalMissed === 0) score = 3;
  else if (pctOnTime >= 50) score = 2;
  else score = 1;

  // Tugas kritis terlewat = nilai 1
  if (criticalMissed > 0) score = 1;

  return {
    score, totalTasks, awal, tepat, telatRingan, telatBerat, belum,
    pctOnTime, criticalLate, criticalMissed, details,
  };
}

// =====================================================
// 2. SKOR KEHADIRAN
// =====================================================
export interface AttendanceResult {
  score: 1 | 2 | 3 | 4;
  totalSessions: number;
  hadir: number;
  izinSakit: number;
  alpa: number;
  pct: number;
  hasFatalAlpa: boolean;
}

export function computeAttendanceScore(
  student: UserProfile,
  sessions: AttendanceSession[],
  records: AttendanceRecord[],
  stage?: ProductionStage
): AttendanceResult {
  const stageSessions = sessions.filter(s => {
    if (!stage) return true;
    const sStage = (s as any).stage ?? (s as any).stageId;
    return sStage === stage;
  });

  const sessionIds = new Set(stageSessions.map(s => s.id));
  const myRecords = records.filter(r => r.studentId === student.uid && sessionIds.has(r.sessionId));

  let hadir = 0, izinSakit = 0, alpa = 0;
  let hasFatalAlpa = false;

  myRecords.forEach(r => {
    if (r.status === 'Hadir') hadir += 1;
    else if (r.status === 'Izin' || r.status === 'Sakit') izinSakit += 1;
    else if (r.status === 'Alpa') {
      alpa += 1;
      const session = stageSessions.find(s => s.id === r.sessionId);
      if (session && (session.activityType === 'Gladi' || session.activityType === 'Pementasan')) {
        hasFatalAlpa = true;
      }
    }
  });

  const totalSessions = stageSessions.length;
  if (totalSessions === 0) {
    return { score: 4, totalSessions: 0, hadir: 0, izinSakit: 0, alpa: 0, pct: 100, hasFatalAlpa: false };
  }
  if (myRecords.length === 0) {
    return { score: 1, totalSessions, hadir: 0, izinSakit: 0, alpa: totalSessions, pct: 0, hasFatalAlpa: true };
  }

  // Sesi tanpa catatan dihitung tidak hadir
  const effectiveHadir = hadir + izinSakit;
  const pct = Math.round((effectiveHadir / totalSessions) * 100);

  // >= 90 -> 4 | 80-89 -> 3 | 70-79 -> 2 | < 70 -> 1
  let score: 1 | 2 | 3 | 4;
  if (pct >= 90) score = 4;
  else if (pct >= 80) score = 3;
  else if (pct >= 70) score = 2;
  else score = 1;

  if (alpa >= 3 || hasFatalAlpa) score = Math.min(score, 2) as 1 | 2 | 3 | 4;

  return { score, totalSessions, hadir, izinSakit, alpa, pct, hasFatalAlpa };
}

// =====================================================
// 3. KEDISIPLINAN PEMERAN
// =====================================================
export function computePemeranDiscipline(taskScore: number, attendScore: number): 1 | 2 | 3 | 4 {
  const avg = (taskScore + attendScore) / 2;
  return Math.floor(avg) as 1 | 2 | 3 | 4;
}

// =====================================================
// 4. HELPER PENILAI
// =====================================================
export function getGroupCategoryKey(targetRole: string, assessorRole: string): string {
  const t = normalizeUserRole(targetRole);
  const a = normalizeUserRole(assessorRole);

  if (isTeacherAssessorRole(a)) {
    return isTeacherExemptFromGradingRole(t) ? 'EXCLUDED' : TEACHER_GROUP;
  }

  const matrix = ASSESSMENT_MATRIX[t] || [];
  for (const rel of matrix) {
    if (rel.roles.includes(a)) return rel.category;
  }
  return 'LAINNYA';
}

// Satu penilai hanya dihitung sekali: ambil versi terbaru.
function isNewerForm(a: AssessmentRecord, b: AssessmentRecord): boolean {
  const va = a.version ?? 0, vb = b.version ?? 0;
  if (va !== vb) return va > vb;
  return String(a.updatedAt || a.createdAt || '') > String(b.updatedAt || b.createdAt || '');
}

function latestFormPerAssessor(forms: AssessmentRecord[]): AssessmentRecord[] {
  const map = new Map<string, AssessmentRecord>();
  for (const f of forms) {
    const cur = map.get(f.assessorId);
    if (!cur || isNewerForm(f, cur)) map.set(f.assessorId, f);
  }
  return [...map.values()];
}

// Skor grup (skala 1-4) = rata-rata penilai dalam grup.
function groupScore14(forms: AssessmentRecord[]): number | null {
  const latest = latestFormPerAssessor(forms);
  if (latest.length === 0) return null;
  const sum = latest.reduce((acc, f) => acc + clamp100(f.totalScore) / 25, 0);
  return sum / latest.length;
}

// =====================================================
// 5. NILAI PERTUNJUKAN KHUSUS GURU (satu nilai untuk semua siswa)
// Disimpan di classes/{id}/config/stageManager -> overallPerformanceScore (0-100)
// =====================================================
export interface TeacherPerformanceResult {
  isFilled: boolean;
  score100: number | null;
  score14: number | null;
}

export function computeTeacherPerformance(stageConfig: any): TeacherPerformanceResult {
  const raw = stageConfig?.overallPerformanceScore;
  if (raw === null || raw === undefined || raw === '') {
    return { isFilled: false, score100: null, score14: null };
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return { isFilled: false, score100: null, score14: null };
  const v = clamp100(n);
  return { isFilled: true, score100: v, score14: v / 25 };
}

// =====================================================
// 6. MESIN UTAMA: NILAI AKHIR
// =====================================================
export interface StageGroupScore {
  groupKey: string;
  weight: number;
  score14: number | null;
  score100: number | null;
  isFilled: boolean;
}

export interface StageScoreResult {
  stage: ProductionStage;
  label: string;
  weight: number;
  isPublished: boolean;
  score14: number | null;
  score100: number | null;
  groups: Record<string, StageGroupScore>;
  pendingGroups: string[];
}

export interface StudentGradeResult {
  student: UserProfile;
  stages: Record<string, StageScoreResult>;
  deadline: TaskResponsibilityResult;
  attendance: AttendanceResult;
  teacherPerformance: TeacherPerformanceResult;
  finalScore14: number | null;
  finalScore100: number | null;
  isFinalPublished: boolean;
  pendingReasons: string[];
}

export function calculateStudentFinalGrade(
  student: UserProfile,
  allAssessments: AssessmentRecord[],
  stageConfig: any = {},
  tasks: TaskItem[] = [],
  submissions: DeadlineSubmission[] = [],
  sessions: AttendanceSession[] = [],
  records: AttendanceRecord[] = []
): StudentGradeResult {
  const targetRole = normalizeUserRole(student.role);

  const deadline = computeTaskResponsibility(student, tasks, submissions);
  const attendance = computeAttendanceScore(student, sessions, records);
  const teacherPerformance = computeTeacherPerformance(stageConfig);

  const pendingReasons: string[] = [];
  const stageResults: Record<string, StageScoreResult> = {};
  let rawFinal14 = 0;
  let allStagesComplete = true;

  const roleWeights = ASSESSOR_WEIGHTS[targetRole] || ASSESSOR_WEIGHTS['Anggota Publikasi'];

  for (const st of STAGES) {
    const isPertunjukan = st.id === 'PERTUNJUKAN';
    const weights = ((isPertunjukan ? roleWeights.PERTUNJUKAN : roleWeights.REGULAR) || {}) as Record<string, number>;
    const incoming = allAssessments.filter(a => a.studentId === student.uid && a.stage === st.id);

    const groups: Record<string, StageGroupScore> = {};
    const pendingGroups: string[] = [];
    let weightedSum = 0;
    let totalWeight = 0;
    let complete = true;

    for (const [groupKey, rawWeight] of Object.entries(weights)) {
      const w = Number(rawWeight) || 0;
      if (w <= 0) continue;
      // Nilai pertunjukan guru dihitung terpisah di bawah.
      if (groupKey === PERFORMANCE_KEY) continue;
      if (groupKey === TEACHER_GROUP && isTeacherExemptFromGradingRole(targetRole)) continue;
      // Di tahap PERTUNJUKAN, form guru digantikan nilai pertunjukan khusus guru (hindari dobel).
      if (isPertunjukan && groupKey === TEACHER_GROUP) continue;

      totalWeight += w;
      const forms = incoming.filter(f => getGroupCategoryKey(targetRole, f.assessorRole) === groupKey);
      const s14 = groupScore14(forms);

      groups[groupKey] = {
        groupKey,
        weight: w,
        score14: s14,
        score100: s14 !== null ? Math.round(s14 * 25 * 100) / 100 : null,
        isFilled: s14 !== null,
      };

      if (s14 !== null) weightedSum += s14 * w;
      else { complete = false; pendingGroups.push(groupKey); }
    }

    const isPublished = complete && totalWeight > 0;
    if (!isPublished) allStagesComplete = false;

    const stageScore14 = isPublished ? weightedSum / totalWeight : null;
    const stageWeight = FINAL_WEIGHTS.STAGE[st.id] ?? 0;

    stageResults[st.id] = {
      stage: st.id as ProductionStage,
      label: st.name,
      weight: stageWeight,
      isPublished,
      score14: stageScore14,
      score100: stageScore14 !== null ? Math.round(stageScore14 * 25 * 100) / 100 : null,
      groups,
      pendingGroups,
    };

    if (stageScore14 !== null) rawFinal14 += stageScore14 * (stageWeight / 100);
  }

  // Penilaian pertunjukan khusus guru
  if (teacherPerformance.isFilled) {
    rawFinal14 += teacherPerformance.score14! * (FINAL_WEIGHTS.PERTUNJUKAN_GURU / 100);
  } else {
    pendingReasons.push('Guru belum mengisi penilaian pertunjukan.');
  }

  rawFinal14 += deadline.score * (FINAL_WEIGHTS.DEADLINE / 100);
  rawFinal14 += attendance.score * (FINAL_WEIGHTS.ATTENDANCE / 100);

  const isProductionClosed = Boolean(stageConfig?.productionClosed);
  const isFinalPublished = allStagesComplete && teacherPerformance.isFilled && isProductionClosed;

  if (!allStagesComplete) pendingReasons.push('Ada tahapan yang penilaiannya belum lengkap.');
  if (!isProductionClosed) pendingReasons.push('Guru belum menutup periode produksi.');

  return {
    student,
    stages: stageResults,
    deadline,
    attendance,
    teacherPerformance,
    finalScore14: isFinalPublished ? Math.round(rawFinal14 * 100) / 100 : null,
    finalScore100: isFinalPublished ? Math.round(rawFinal14 * 25 * 100) / 100 : null,
    isFinalPublished,
    pendingReasons,
  };
}
