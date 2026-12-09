// src/services/autoScoreService.ts
import { AttendanceRecord, AttendanceSession, DeadlineSubmission, ProductionStage, TaskItem, UserProfile, AssessmentRecord } from '../core/types';
import { ASSESSOR_WEIGHTS, normalizeUserRole, STAGES, ASSESSMENT_MATRIX } from '../core/constants';

// =====================================================
// 1. SKOR TANGGUNG JAWAB / DEADLINE (Sesuai Spesifikasi 6.2)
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
  stage?: ProductionStage // Opsional, untuk fleksibilitas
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

    // Legacy fallback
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
      const diffDays = Math.floor((subMs - dueMs) / 86400000);

      if (diffDays <= -1) {
        awal += 1;
        details.push({ taskId: task.id, title: task.title, status: 'AWAL', dueDate: task.dueDate });
      } else if (diffDays === 0) {
        tepat += 1;
        details.push({ taskId: task.id, title: task.title, status: 'TEPAT', dueDate: task.dueDate });
      } else if (diffDays <= 2) {
        telatRingan += 1;
        if (isCritical && diffDays > 1) criticalLate += 1;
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

  // Sesuai Spesifikasi Poin 6.2 Tabel Deadline:
  // >= 90% -> 4 | 75-89% -> 3 | 50-74% -> 2 | < 50% -> 1
  let score: 1 | 2 | 3 | 4;
  if (pctOnTime >= 90 && criticalMissed === 0) score = 4;
  else if (pctOnTime >= 75 && criticalMissed === 0) score = 3;
  else if (pctOnTime >= 50) score = 2;
  else score = 1;

  // Penalti fatal jika melewatkan tugas kritis
  if (criticalMissed > 0) score = 1;

  return {
    score, totalTasks, awal, tepat, telatRingan, telatBerat, belum,
    pctOnTime, criticalLate, criticalMissed, details,
  };
}

// =====================================================
// 2. SKOR KEHADIRAN / PRESENSI (Sesuai Spesifikasi 6.2)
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
  const myRecords = records.filter(r =>
    r.studentId === student.uid && sessionIds.has(r.sessionId)
  );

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
  const totalMyRecords = myRecords.length;

  if (totalSessions === 0) {
    return { score: 4, totalSessions: 0, hadir: 0, izinSakit: 0, alpa: 0, pct: 100, hasFatalAlpa: false };
  }

  if (totalMyRecords === 0) {
    return { score: 1, totalSessions, hadir: 0, izinSakit: 0, alpa: totalSessions, pct: 0, hasFatalAlpa: true };
  }

  const effectiveHadir = hadir + izinSakit;
  const pct = Math.round((effectiveHadir / totalSessions) * 100);

  // Sesuai Spesifikasi Poin 6.2 Tabel Presensi:
  // >= 90% -> 4 | 80-89% -> 3 | 70-79% -> 2 | < 70% -> 1
  let score: 1 | 2 | 3 | 4;
  if (pct >= 90) score = 4;
  else if (pct >= 80) score = 3;
  else if (pct >= 70) score = 2;
  else score = 1;

  if (alpa >= 3 || hasFatalAlpa) score = Math.min(score, 2) as any;

  return { score, totalSessions, hadir, izinSakit, alpa, pct, hasFatalAlpa };
}

// =====================================================
// 3. KEDISIPLINAN PEMERAN (Untuk Evaluasi Internal)
// =====================================================
export function computePemeranDiscipline(taskScore: number, attendScore: number): 1 | 2 | 3 | 4 {
  const avg = (taskScore + attendScore) / 2;
  return Math.floor(avg) as 1 | 2 | 3 | 4;
}

// =====================================================
// 4. MESIN UTAMA: PERHITUNGAN NILAI AKHIR 360°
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
  
  // A. Hitung Komponen Otomatis
  const deadline = computeTaskResponsibility(student, tasks, submissions);
  const attendance = computeAttendanceScore(student, sessions, records);

  let rawFinalScore14 = 0;
  let isAllStagesComplete = true;
  const pendingReasons: string[] = [];
  
  // Bobot Tahapan & Komponen Sistem sesuai Spesifikasi 3
  const stageWeights: Record<string, number> = {
    PERSIAPAN: 15,
    PELAKSANAAN: 20,
    PERTUNJUKAN: 30,
    PASCA: 15,
  };
  const deadlineWeight = 10;
  const attendanceWeight = 10;

  const stageResults: Record<string, StageScoreResult> = {};

  // B. Hitung Skor per Tahapan (360 Derajat)
  for (const st of STAGES) {
    const isPertunjukan = st.id === 'PERTUNJUKAN';
    const roleWeights = ASSESSOR_WEIGHTS[targetRole] || ASSESSOR_WEIGHTS['Anggota Publikasi'];
    const weights = isPertunjukan ? roleWeights.PERTUNJUKAN : roleWeights.REGULAR;
    
    // Ambil form masuk untuk siswa ini di tahap ini
    const incomingForms = allAssessments.filter(
      a => a.studentId === student.uid && a.stage === st.id
    );

    const groups: Record<string, StageGroupScore> = {};
    const pendingGroups: string[] = [];
    let totalWeightedScore14 = 0;
    let isStageComplete = true;

    for (const [groupKey, weight] of Object.entries(weights)) {
      if (weight === 0) continue;
      
      let groupForms: AssessmentRecord[] = [];
      let groupScore14: number | null = null;

      if (groupKey === 'PENAMPILAN_GURU') {
        // Khusus Pertunjukan: Skor 0-100 dari Guru
        if (typeof stageConfig?.overallPerformanceScore === 'number') {
          groupScore14 = stageConfig.overallPerformanceScore / 25;
        }
      } else {
        // Filter form berdasarkan siapa yang menilai
        groupForms = incomingForms.filter(f => {
          const category = getGroupCategoryKey(targetRole, f.assessorRole);
          return category === groupKey;
        });

        if (groupForms.length > 0) {
          const sum = groupForms.reduce((acc, f) => acc + (f.totalScore / 25), 0);
          groupScore14 = sum / groupForms.length;
        }
      }

      const isFilled = groupScore14 !== null;
      groups[groupKey] = {
        groupKey,
        weight,
        score14: groupScore14,
        score100: groupScore14 !== null ? Math.round(groupScore14 * 25 * 100) / 100 : null,
        isFilled
      };

      if (isFilled) {
        totalWeightedScore14 += (groupScore14! * (weight / 100));
      } else {
        isStageComplete = false;
        pendingGroups.push(groupKey);
      }
    }

    // Syarat Publikasi Tahap: Semua kelompok penilai terisi
    const isPublished = isStageComplete;
    if (!isPublished) isAllStagesComplete = false;

    const stageScore14 = isPublished ? totalWeightedScore14 : null;
    const stageScore100 = stageScore14 !== null ? Math.round(stageScore14 * 25 * 100) / 100 : null;

    stageResults[st.id] = {
      stage: st.id,
      label: st.name,
      weight: stageWeights[st.id] || 0,
      isPublished,
      score14: stageScore14,
      score100: stageScore100,
      groups,
      pendingGroups
    };

    if (isPublished) {
      rawFinalScore14 += (stageScore14! * (stageWeights[st.id] / 100));
    }
  }

  // C. Tambahkan Komponen Sistem (Deadline & Presensi)
  rawFinalScore14 += (deadline.score * (deadlineWeight / 100));
  rawFinalScore14 += (attendance.score * (attendanceWeight / 100));

  // D. Syarat Rilis Nilai Akhir
  const isProductionClosed = Boolean(stageConfig?.productionClosed);
  const isFinalPublished = isAllStagesComplete && isProductionClosed;

  if (!isAllStagesComplete) pendingReasons.push("Ada tahapan yang penilaiannya belum lengkap.");
  if (!isProductionClosed) pendingReasons.push("Guru belum menutup periode produksi.");

  return {
    student,
    stages: stageResults,
    deadline,
    attendance,
    finalScore14: isFinalPublished ? Math.round(rawFinalScore14 * 100) / 100 : null,
    finalScore100: isFinalPublished ? Math.round(rawFinalScore14 * 25 * 100) / 100 : null,
    isFinalPublished,
    pendingReasons
  };
}

// =====================================================
// 5. HELPER: Menentukan Kategori Grup Penilai
// =====================================================
export function getGroupCategoryKey(targetRole: string, assessorRole: string): string {
  const t = normalizeUserRole(targetRole);
  const a = normalizeUserRole(assessorRole);

  if (a === 'Guru Pengampu' || a === 'Admin' || a === 'Super Admin') return 'GURU';

  // Cek Matriks Penilaian
  const matrix = ASSESSMENT_MATRIX[t] || [];
  for (const rel of matrix) {
    if (rel.roles.includes(a)) {
      return rel.category;
    }
  }
  
  return 'LAINNYA'; // Fallback
}
