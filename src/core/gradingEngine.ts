import {
  ASSESSMENT_MATRIX,
  ASSESSOR_WEIGHTS,
  DEFAULT_ACCUMULATION_WEIGHTS,
  PERFORMANCE_GROUP_RUBRIC,
  STAGES,
  getPredikat,
  isTeacherAssessorRole,
  isTeacherExemptFromGradingRole,
  normalizeUserRole,
} from './constants';
import { inferAssessorCategory } from './sheetBackup';
import { AssessmentRecord, ProductionStage, UserProfile } from './types';

export type AssessorCategoryKey = 'GURU' | 'ATASAN' | 'REKAN' | 'BAWAHAN';

export type AccumulationComponentKey =
  | 'PERSIAPAN'
  | 'PELAKSANAAN'
  | 'PERTUNJUKAN'
  | 'PASCA'
  | 'NILAI_PERTUNJUKAN';

export interface AccumulationWeights {
  PERSIAPAN: number;
  PELAKSANAAN: number;
  PERTUNJUKAN: number;
  PASCA: number;
  NILAI_PERTUNJUKAN: number;
}

export type PerformanceRubricMode = 'points' | 'scale4';

export interface PerformanceRubricScores {
  mode?: PerformanceRubricMode;
  keaktoran?: number;
  sutradaraBlocking?: number;
  artistikBusana?: number;
  musikSuasana?: number;
  kreativitasKompak?: number;
  // Legacy 4-aspect keys preserved for backward compatibility
  kekompakan?: number;
  artistik?: number;
  penghayatan?: number;
  kelancaran?: number;
}

export interface GroupPerformanceData {
  score: number | null;
  rubric: PerformanceRubricScores;
  comment: string;
  updatedAt: string;
  updatedBy: string;
  source: 'firestore' | 'sheet' | 'none';
}

export interface StageAssessorBreakdownItem {
  categoryKey: string;
  label: string;
  weightPct: number;
  avgScore: number | null;
  count: number;
}

export interface AccumulationComponentDetail {
  key: AccumulationComponentKey;
  label: string;
  shortLabel: string;
  weightPct: number;
  score: number | null;
  contribution: number;
  hasData: boolean;
  assessorCount: number;
  categoryAvg: Record<AssessorCategoryKey, number | null>;
  assessorBreakdown: StageAssessorBreakdownItem[];
  isGroupPerformance: boolean;
}

export interface StudentAccumulationSummary {
  components: AccumulationComponentDetail[];
  perStage: Record<ProductionStage, AccumulationComponentDetail>;
  groupPerformance: GroupPerformanceData;
  weights: AccumulationWeights;
  accumulatedScore: number;
  projectedScore: number;
  filledWeightPct: number;
  stagesWithData: number;
  hasAnyData: boolean;
  predikat: ReturnType<typeof getPredikat>;
}

const MATRIX_LABEL: Record<string, string> = {
  GURU: 'Guru Pengampu',
  PIMPROD: 'Pimpinan Produksi',
  SUTRADARA: 'Sutradara',
  ASISTEN: 'Asisten Sutradara',
  KOORDINATOR: 'Koordinator Divisi',
  ATASAN: 'Atasan / Koordinator',
  PEMERAN: 'Pemeran',
  SESAMA_PEMERAN: 'Sesama Pemeran',
  REKAN: 'Rekan Satu Divisi',
  ANGGOTA: 'Anggota Tim',
  BAWAHAN: 'Anggota Tim',
};

const STAGE_SHORT_LABEL: Record<ProductionStage, string> = {
  PERSIAPAN: 'Persiapan',
  PELAKSANAAN: 'Pelaksanaan',
  PERTUNJUKAN: 'Proses Pertunjukan',
  PASCA: 'Evaluasi / Pasca',
};

export function resolveAccumulationWeights(weightsConfig?: any): AccumulationWeights {
  const sw = weightsConfig?.stageWeights ?? weightsConfig;
  if (sw && typeof sw === 'object') {
    const p1 = Number(sw.PERSIAPAN);
    const p2 = Number(sw.PELAKSANAAN);
    const p3 = Number(sw.PERTUNJUKAN);
    const p4 = Number(sw.PASCA);
    const np = Number(sw.NILAI_PERTUNJUKAN);
    if (
      [p1, p2, p3, p4, np].every(n => Number.isFinite(n) && n >= 0) &&
      Math.round(p1 + p2 + p3 + p4 + np) === 100
    ) {
      return {
        PERSIAPAN: p1,
        PELAKSANAAN: p2,
        PERTUNJUKAN: p3,
        PASCA: p4,
        NILAI_PERTUNJUKAN: np,
      };
    }
  }
  return { ...DEFAULT_ACCUMULATION_WEIGHTS };
}

const LEGACY_RUBRIC_WEIGHTS: Array<{ key: 'kekompakan' | 'artistik' | 'penghayatan' | 'kelancaran'; weight: number }> = [
  { key: 'kekompakan', weight: 25 },
  { key: 'artistik', weight: 25 },
  { key: 'penghayatan', weight: 30 },
  { key: 'kelancaran', weight: 20 },
];

export function detectPerformanceRubricMode(rubric?: PerformanceRubricScores | null): PerformanceRubricMode {
  if (!rubric || typeof rubric !== 'object') return 'points';
  if (rubric.mode === 'scale4') return 'scale4';
  if (rubric.mode === 'points') return 'points';
  const hasNew = PERFORMANCE_GROUP_RUBRIC.some(item => {
    const v = Number(rubric[item.key]);
    return Number.isFinite(v);
  });
  if (hasNew) {
    // If all entered values are <= 4 and some > 0, still default to 'points' unless explicitly marked 'scale4',
    // because 0..100 points can legitimately be <= 4 for low scores, while legacy records used old keys.
    return 'points';
  }
  const hasLegacy = LEGACY_RUBRIC_WEIGHTS.some(item => Number.isFinite(Number(rubric[item.key])));
  return hasLegacy ? 'scale4' : 'points';
}

export function computeRubricScore100(
  rubric: PerformanceRubricScores,
  explicitMode?: PerformanceRubricMode
): number | null {
  if (!rubric || typeof rubric !== 'object') return null;
  const mode = explicitMode || detectPerformanceRubricMode(rubric);

  const hasNewKeys = PERFORMANCE_GROUP_RUBRIC.some(item => {
    const raw = rubric[item.key];
    return raw !== undefined && raw !== null && Number.isFinite(Number(raw));
  });

  if (hasNewKeys) {
    if (mode === 'scale4') {
      let weighted = 0;
      let wTotal = 0;
      for (const item of PERFORMANCE_GROUP_RUBRIC) {
        const val = Number(rubric[item.key]);
        if (Number.isFinite(val) && val >= 1 && val <= 4) {
          weighted += val * 25 * item.weight;
          wTotal += item.weight;
        }
      }
      if (wTotal === 0) return null;
      return Math.round((weighted / wTotal) * 10) / 10;
    }

    // Direct point mode: sum of Keaktoran (30) + Sutradara (25) + Artistik (20) + Musik (15) + Kreativitas (10) = 100
    let sum = 0;
    let count = 0;
    for (const item of PERFORMANCE_GROUP_RUBRIC) {
      const raw = rubric[item.key];
      if (raw === undefined || raw === null) continue;
      const val = Number(raw);
      if (Number.isFinite(val) && val >= 0) {
        sum += Math.min(item.weight, Math.max(0, val));
        count++;
      }
    }
    if (count === 0) return null;
    return Math.round(Math.min(100, sum) * 10) / 10;
  }

  // Fallback for legacy 4-key records (scale 1..4)
  let weighted = 0;
  let wTotal = 0;
  for (const item of LEGACY_RUBRIC_WEIGHTS) {
    const val = Number(rubric[item.key]);
    if (Number.isFinite(val) && val >= 1 && val <= 4) {
      weighted += val * 25 * item.weight;
      wTotal += item.weight;
    }
  }
  if (wTotal === 0) return null;
  return Math.round((weighted / wTotal) * 10) / 10;
}

export interface PerformanceRubricBreakdownItem {
  key: (typeof PERFORMANCE_GROUP_RUBRIC)[number]['key'];
  label: string;
  maxPoints: number;
  points: number | null;
  scale4Value: number | null;
}

export function getPerformanceRubricBreakdown(rubric?: PerformanceRubricScores | null): {
  mode: PerformanceRubricMode;
  items: PerformanceRubricBreakdownItem[];
  totalPoints: number | null;
  hasAnyAspect: boolean;
} {
  const safe = rubric && typeof rubric === 'object' ? rubric : {};
  const mode = detectPerformanceRubricMode(safe);
  const items: PerformanceRubricBreakdownItem[] = PERFORMANCE_GROUP_RUBRIC.map(item => {
    const raw = safe[item.key];
    const num = raw !== undefined && raw !== null ? Number(raw) : NaN;
    if (!Number.isFinite(num)) {
      return {
        key: item.key,
        label: item.label,
        maxPoints: item.weight,
        points: null,
        scale4Value: null,
      };
    }
    if (mode === 'scale4') {
      const clampedScale = Math.min(4, Math.max(1, num));
      const pts = Math.round(((clampedScale * 25) / 100) * item.weight * 10) / 10;
      return {
        key: item.key,
        label: item.label,
        maxPoints: item.weight,
        points: pts,
        scale4Value: clampedScale,
      };
    }
    const clampedPts = Math.round(Math.min(item.weight, Math.max(0, num)) * 10) / 10;
    return {
      key: item.key,
      label: item.label,
      maxPoints: item.weight,
      points: clampedPts,
      scale4Value: null,
    };
  });

  const hasAnyAspect = items.some(i => i.points !== null);
  const totalPoints = hasAnyAspect
    ? Math.round(items.reduce((acc, i) => acc + (i.points ?? 0), 0) * 10) / 10
    : null;

  return { mode, items, totalPoints, hasAnyAspect };
}

export function isGroupPerformanceAssessment(a: Partial<AssessmentRecord>): boolean {
  const sid = String(a?.studentId || '').trim();
  const id = String(a?.id || '').trim();
  return sid === 'ALL_GROUP' || id.startsWith('performance_group_');
}

export function extractGroupPerformanceScore(
  stageConfig?: any,
  assessments: AssessmentRecord[] = []
): GroupPerformanceData {
  const rawScore = stageConfig?.overallPerformanceScore;
  const numScore = rawScore !== null && rawScore !== undefined && rawScore !== '' ? Number(rawScore) : NaN;
  if (Number.isFinite(numScore)) {
    const clamped = Math.min(100, Math.max(0, Math.round(numScore * 10) / 10));
    return {
      score: clamped,
      rubric: (stageConfig?.performanceRubric && typeof stageConfig.performanceRubric === 'object')
        ? stageConfig.performanceRubric
        : {},
      comment: String(stageConfig?.performanceComment || ''),
      updatedAt: String(stageConfig?.performanceUpdatedAt || ''),
      updatedBy: String(stageConfig?.performanceUpdatedBy || ''),
      source: 'firestore',
    };
  }

  const groupRows = assessments
    .filter(a => isGroupPerformanceAssessment(a))
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

  if (groupRows.length > 0) {
    const top = groupRows[0];
    const s = Number(top.totalScore);
    if (Number.isFinite(s)) {
      return {
        score: Math.min(100, Math.max(0, Math.round(s * 10) / 10)),
        rubric: (top.scores as any) || {},
        comment: String(top.comment || ''),
        updatedAt: String(top.updatedAt || top.createdAt || ''),
        updatedBy: String(top.assessorName || ''),
        source: ((top as any)._source === 'sheet') ? 'sheet' : 'firestore',
      };
    }
  }

  return {
    score: null,
    rubric: {},
    comment: '',
    updatedAt: '',
    updatedBy: '',
    source: 'none',
  };
}

function getMatrixCategoryForWeight(targetRole: string, assessorRole: string): string {
  const t = normalizeUserRole(targetRole);
  const a = normalizeUserRole(assessorRole);
  if (isTeacherAssessorRole(a)) {
    return isTeacherExemptFromGradingRole(t) ? '' : 'GURU';
  }
  const matrix = ASSESSMENT_MATRIX[t] || [];
  for (const rel of matrix) {
    if (rel.roles.includes(a)) return rel.category;
  }
  return '';
}

export function getRole360WeightBreakdown(
  studentRole: string,
  customRoleWeights?: Record<string, number>
): Array<{ categoryKey: string; label: string; weightPct: number }> {
  const normRole = normalizeUserRole(studentRole);
  const exemptTeacher = isTeacherExemptFromGradingRole(normRole);
  const base = customRoleWeights || ASSESSOR_WEIGHTS[normRole]?.REGULAR || { ATASAN: 50, REKAN: 50 };
  const entries = Object.entries(base)
    .filter(([k, w]) => k !== 'PENAMPILAN_GURU' && !(exemptTeacher && k === 'GURU') && Number(w) > 0);
  const sum = entries.reduce((acc, [, w]) => acc + Number(w), 0);
  if (sum <= 0) return [];
  return entries.map(([k, w]) => ({
    categoryKey: k,
    label: MATRIX_LABEL[k] || k,
    weightPct: Math.round((Number(w) / sum) * 1000) / 10,
  }));
}

export function computeStage360Score(
  assessments: AssessmentRecord[],
  studentId: string,
  stage: ProductionStage,
  studentRole: string,
  customRoleWeights?: Record<string, number>,
  studentName?: string,
  allowNameFallback?: boolean
): {
  score: number | null;
  categoryAvg: Record<AssessorCategoryKey, number | null>;
  assessorBreakdown: StageAssessorBreakdownItem[];
  count: number;
} {
  const normName = (studentName || '').trim().toLowerCase();
  const recs = assessments.filter(a => {
    if (isGroupPerformanceAssessment(a)) return false;
    if (a.stage !== stage) return false;
    if (a.studentId === studentId) return true;
    if (allowNameFallback && normName && (a.studentName || '').trim().toLowerCase() === normName) return true;
    return false;
  });

  const categoryAvg: Record<AssessorCategoryKey, number | null> = {
    GURU: null,
    ATASAN: null,
    REKAN: null,
    BAWAHAN: null,
  };

  const roleWeightPlan = getRole360WeightBreakdown(studentRole, customRoleWeights);

  if (recs.length === 0) {
    return {
      score: null,
      categoryAvg,
      assessorBreakdown: roleWeightPlan.map(item => ({
        ...item,
        avgScore: null,
        count: 0,
      })),
      count: 0,
    };
  }

  const byCat: Record<AssessorCategoryKey, number[]> = {
    GURU: [],
    ATASAN: [],
    REKAN: [],
    BAWAHAN: [],
  };
  const byMatrixKey: Record<string, number[]> = {};

  const exemptTeacher = isTeacherExemptFromGradingRole(studentRole);

  recs.forEach(r => {
    const scoreNum = Number(r.totalScore);
    if (!Number.isFinite(scoreNum)) return;
    const cat = inferAssessorCategory(
      (r as any).assessorCategory,
      r.assessorRole || '',
      r.studentRole || studentRole
    );
    if (exemptTeacher && (isTeacherAssessorRole(r.assessorRole) || cat === 'GURU')) {
      return;
    }
    if (byCat[cat]) byCat[cat].push(scoreNum);

    const mKey = getMatrixCategoryForWeight(studentRole, r.assessorRole || '') || cat;
    if (!byMatrixKey[mKey]) byMatrixKey[mKey] = [];
    byMatrixKey[mKey].push(scoreNum);
  });

  (Object.keys(byCat) as AssessorCategoryKey[]).forEach(cat => {
    const arr = byCat[cat];
    if (arr.length > 0) {
      categoryAvg[cat] = Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10;
    }
  });

  const assessorBreakdown: StageAssessorBreakdownItem[] = roleWeightPlan.map(item => {
    const arr = byMatrixKey[item.categoryKey] || [];
    const avgScore = arr.length > 0
      ? Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10
      : null;
    return {
      ...item,
      avgScore,
      count: arr.length,
    };
  });

  let sum = 0;
  let wSum = 0;
  assessorBreakdown.forEach(item => {
    if (item.avgScore !== null && item.weightPct > 0) {
      sum += item.avgScore * item.weightPct;
      wSum += item.weightPct;
    }
  });

  if (wSum === 0) {
    // Fallback ke bobot kategori umum jika peran memakai kunci GURU/ATASAN/REKAN/BAWAHAN
    const fallbackWeights: Record<AssessorCategoryKey, number> = {
      GURU: Number(customRoleWeights?.GURU ?? 40),
      ATASAN: Number(customRoleWeights?.ATASAN ?? 30),
      REKAN: Number(customRoleWeights?.REKAN ?? 20),
      BAWAHAN: Number(customRoleWeights?.BAWAHAN ?? 10),
    };
    (Object.keys(categoryAvg) as AssessorCategoryKey[]).forEach(cat => {
      const avg = categoryAvg[cat];
      const w = fallbackWeights[cat];
      if (avg !== null && w > 0) {
        sum += avg * w;
        wSum += w;
      }
    });
  }

  let finalStageScore: number | null = null;
  if (wSum > 0) {
    finalStageScore = Math.round((sum / wSum) * 10) / 10;
  } else {
    const allScores = recs.map(r => Number(r.totalScore)).filter(n => Number.isFinite(n));
    if (allScores.length > 0) {
      finalStageScore = Math.round((allScores.reduce((s, v) => s + v, 0) / allScores.length) * 10) / 10;
    }
  }

  return {
    score: finalStageScore,
    categoryAvg,
    assessorBreakdown,
    count: recs.length,
  };
}

export function computeStudentAccumulation(params: {
  student: UserProfile;
  assessments: AssessmentRecord[];
  stageConfig?: any;
  weightsConfig?: any;
  userIdsSet?: Set<string>;
  duplicateNamesSet?: Set<string>;
}): StudentAccumulationSummary {
  const {
    student,
    assessments,
    stageConfig,
    weightsConfig,
    userIdsSet,
    duplicateNamesSet,
  } = params;

  const weights = resolveAccumulationWeights(weightsConfig);
  const customRoleWeights = weightsConfig?.weights?.[normalizeUserRole(student.role)];

  const normName = (student.displayName || '').trim().toLowerCase();
  const allowNameFallback = Boolean(normName) && !(duplicateNamesSet?.has(normName));

  const studentAssessments = assessments.filter(a => {
    if (isGroupPerformanceAssessment(a)) return false;
    if (a.studentId === student.uid) return true;
    if (
      allowNameFallback &&
      (!userIdsSet || !userIdsSet.has(a.studentId)) &&
      (a.studentName || '').trim().toLowerCase() === normName
    ) {
      return true;
    }
    return false;
  });

  const components: AccumulationComponentDetail[] = [];
  const perStage = {} as Record<ProductionStage, AccumulationComponentDetail>;

  STAGES.forEach(st => {
    const stageData = computeStage360Score(
      studentAssessments,
      student.uid,
      st.id,
      student.role,
      customRoleWeights,
      student.displayName,
      allowNameFallback
    );
    const weightPct = weights[st.id];
    const contribution = stageData.score !== null
      ? Math.round((stageData.score * (weightPct / 100)) * 100) / 100
      : 0;

    const comp: AccumulationComponentDetail = {
      key: st.id,
      label: st.name,
      shortLabel: STAGE_SHORT_LABEL[st.id],
      weightPct,
      score: stageData.score,
      contribution,
      hasData: stageData.score !== null,
      assessorCount: stageData.count,
      categoryAvg: stageData.categoryAvg,
      assessorBreakdown: stageData.assessorBreakdown,
      isGroupPerformance: false,
    };
    perStage[st.id] = comp;
    components.push(comp);
  });

  const groupPerformance = extractGroupPerformanceScore(stageConfig, assessments);
  const gpWeight = weights.NILAI_PERTUNJUKAN;
  const gpContribution = groupPerformance.score !== null
    ? Math.round((groupPerformance.score * (gpWeight / 100)) * 100) / 100
    : 0;

  components.push({
    key: 'NILAI_PERTUNJUKAN',
    label: 'Nilai Pertunjukan (Kelompok — Guru)',
    shortLabel: 'Nilai Pertunjukan',
    weightPct: gpWeight,
    score: groupPerformance.score,
    contribution: gpContribution,
    hasData: groupPerformance.score !== null,
    assessorCount: groupPerformance.score !== null ? 1 : 0,
    categoryAvg: {
      GURU: groupPerformance.score,
      ATASAN: null,
      REKAN: null,
      BAWAHAN: null,
    },
    assessorBreakdown: [
      {
        categoryKey: 'PENAMPILAN_GURU',
        label: 'Penilaian Pertunjukan Kelompok (Guru)',
        weightPct: 100,
        avgScore: groupPerformance.score,
        count: groupPerformance.score !== null ? 1 : 0,
      },
    ],
    isGroupPerformance: true,
  });

  const accumulatedRaw = components.reduce((s, c) => s + (c.hasData ? c.contribution : 0), 0);
  const accumulatedScore = Math.round(accumulatedRaw * 10) / 10;
  const filledWeightPct = components.reduce((s, c) => s + (c.hasData ? c.weightPct : 0), 0);
  const projectedScore = filledWeightPct > 0
    ? Math.round(((accumulatedRaw / filledWeightPct) * 100) * 10) / 10
    : 0;
  const stagesWithData = STAGES.filter(st => perStage[st.id].hasData).length;
  const hasAnyData = components.some(c => c.hasData);

  return {
    components,
    perStage,
    groupPerformance,
    weights,
    accumulatedScore,
    projectedScore,
    filledWeightPct,
    stagesWithData,
    hasAnyData,
    predikat: getPredikat(accumulatedScore),
  };
}

export function buildGroupPerformanceAssessmentRecord(params: {
  classId: string;
  assessorId: string;
  assessorName: string;
  assessorRole: string;
  score: number;
  rubric: PerformanceRubricScores;
  comment: string;
}) {
  const now = new Date().toISOString();
  return {
    id: `performance_group_${params.classId}`,
    classId: params.classId,
    studentId: 'ALL_GROUP',
    studentName: 'NILAI PERTUNJUKAN KELOMPOK',
    studentRole: 'Pemeran',
    studentDivision: 'Pengurus Inti',
    assessorId: params.assessorId,
    assessorName: params.assessorName,
    assessorRole: params.assessorRole,
    assessorCategory: 'GURU',
    assessorType: 'REKAN',
    stage: 'PERTUNJUKAN',
    scores: params.rubric,
    totalScore: Math.min(100, Math.max(0, Math.round(params.score * 10) / 10)),
    comment: params.comment,
    isFinal: true,
    version: Date.now(),
    createdAt: now,
    updatedAt: now,
  };
}
