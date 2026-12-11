import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { ClassRoom, AssessmentRecord, UserProfile } from './types';
import { fetchUsersByClass } from '../services/firestoreService';
import {
  AccumulationWeights,
  StudentAccumulationSummary,
  computeStudentAccumulation,
  resolveAccumulationWeights,
} from './gradingEngine';
import {
  SheetDiagnosticsResult,
  assessmentLogicalKey,
  fetchSheetAssessmentsWithDiagnostics,
  getSheetBackupUrl,
  loadSharedSheetBackupUrl,
  mergeAssessments,
} from './sheetBackup';
import { CacheKeys, getCached, isBrowserOnline, setCached } from './offlineCache';
import { XLSXSheet, exportMultiSheetXLSX } from '../utils/exportXLSX';

export const ALL_CLASS_RECAP_TTL_MS = 5 * 60 * 1000;
const EXCLUDED_ROLES = ['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'];

export interface ClassStudentRow {
  student: UserProfile;
  summary: StudentAccumulationSummary;
}

export interface ClassRecapSummary {
  classRoom: ClassRoom;
  studentsCount: number;
  gradedCount: number;
  groupPerformanceScore: number | null;
  avgAccumulated: number;
  highest: number;
  lowest: number;
  distribution: { A: number; B: number; C: number; D: number; E: number; NONE: number };
  firestoreCount: number;
  sheetCount: number;
  sheetOnlyPendingCount: number;
  weights: AccumulationWeights;
  studentRows: ClassStudentRow[];
  fsAssessments: AssessmentRecord[];
  matchedSheetRows: AssessmentRecord[];
}

export function compareClassNamesNatural(a: ClassRoom, b: ClassRoom): number {
  return (a.name || '').localeCompare(b.name || '', 'id', { numeric: true, sensitivity: 'base' });
}

export function sortStudentRowsAlphabetically(rows: ClassStudentRow[]): ClassStudentRow[] {
  return [...rows].sort((a, b) =>
    (a.student.displayName || '').localeCompare(b.student.displayName || '', 'id', { sensitivity: 'base' })
  );
}

export async function fetchAllClassRecapSummaries(
  classes: ClassRoom[],
  options?: { forceRefresh?: boolean }
): Promise<{
  summaries: ClassRecapSummary[];
  sheetDiag: SheetDiagnosticsResult | null;
  sheetError: string | null;
  activeUrl: string;
}> {
  if (classes.length === 0) {
    return { summaries: [], sheetDiag: null, sheetError: null, activeUrl: getSheetBackupUrl() };
  }

  const cached = getCached<ClassRecapSummary[]>(CacheKeys.allClassRecap(), ALL_CLASS_RECAP_TTL_MS, true);
  if (!options?.forceRefresh && cached.data && cached.data.length > 0 && (!isBrowserOnline() || !cached.isStale)) {
    return {
      summaries: [...cached.data].sort((a, b) => compareClassNamesNatural(a.classRoom, b.classRoom)),
      sheetDiag: null,
      sheetError: null,
      activeUrl: getSheetBackupUrl(),
    };
  }

  if (isBrowserOnline()) {
    await loadSharedSheetBackupUrl().catch(() => '');
  }
  const activeUrl = getSheetBackupUrl();

  let allSheetRows: any[] = [];
  let sheetDiag: SheetDiagnosticsResult | null = null;
  let sheetError: string | null = null;

  if (activeUrl) {
    sheetDiag = await fetchSheetAssessmentsWithDiagnostics('');
    if (sheetDiag.error) {
      sheetError = sheetDiag.error;
    } else {
      allSheetRows = sheetDiag.rows as any[];
    }
  }

  const perClassResults = await Promise.all(
    classes.map(async (c): Promise<ClassRecapSummary> => {
      const [rawUsers, fsSnap, stageCfgSnap, weightCfgSnap] = await Promise.all([
        fetchUsersByClass(c.id).catch(() => [] as UserProfile[]),
        getDocs(query(collection(db, 'assessments'), where('classId', '==', c.id))).catch(() => null),
        getDoc(doc(db, 'classes', c.id, 'config', 'stageManager')).catch(() => null),
        getDoc(doc(db, 'classes', c.id, 'config', 'assessorWeights')).catch(() => null),
      ]);

      const students = rawUsers.filter(u => !EXCLUDED_ROLES.includes(u.role));
      const fsAssessments: AssessmentRecord[] = fsSnap
        ? fsSnap.docs.map(d => ({ ...(d.data() as any), id: d.id } as AssessmentRecord))
        : [];

      const stageConfig = stageCfgSnap && stageCfgSnap.exists() ? stageCfgSnap.data() : null;
      const weightsConfig = weightCfgSnap && weightCfgSnap.exists() ? weightCfgSnap.data() : null;
      const weights = resolveAccumulationWeights(weightsConfig);

      const cIdLower = c.id.trim().toLowerCase();
      const cNameLower = (c.name || '').trim().toLowerCase();
      const cCodeLower = (c.code || '').trim().toLowerCase();

      const matchedSheetRows = allSheetRows.filter(r => {
        const rc = String(r.classId || '').trim().toLowerCase();
        if (!rc) return false;
        return rc === cIdLower || (cNameLower && rc === cNameLower) || (cCodeLower && rc === cCodeLower);
      }) as AssessmentRecord[];

      const merged = mergeAssessments(fsAssessments as any[], matchedSheetRows as any[]) as AssessmentRecord[];

      const fsKeys = new Set(fsAssessments.map(r => assessmentLogicalKey(r as any)));
      const sheetOnlyPendingCount = matchedSheetRows.filter(
        r => !fsKeys.has(assessmentLogicalKey(r as any))
      ).length;

      const userIdsSet = new Set(students.map(s => s.uid));
      const nameCounts = new Map<string, number>();
      students.forEach(s => {
        const n = (s.displayName || '').trim().toLowerCase();
        if (n) nameCounts.set(n, (nameCounts.get(n) || 0) + 1);
      });
      const duplicateNamesSet = new Set(
        [...nameCounts.entries()].filter(([, cnt]) => cnt > 1).map(([n]) => n)
      );

      const studentRows: ClassStudentRow[] = students.map(student => ({
        student,
        summary: computeStudentAccumulation({
          student,
          assessments: merged,
          stageConfig,
          weightsConfig,
          userIdsSet,
          duplicateNamesSet,
        }),
      })).sort((a, b) =>
        (a.student.displayName || '').localeCompare(b.student.displayName || '', 'id', { sensitivity: 'base' })
      );

      const withData = studentRows.filter(r => r.summary.hasAnyData);
      const avgAccumulated = withData.length > 0
        ? Math.round((withData.reduce((s, r) => s + r.summary.accumulatedScore, 0) / withData.length) * 10) / 10
        : 0;
      const highest = withData.length > 0
        ? Math.max(...withData.map(r => r.summary.accumulatedScore))
        : 0;
      const lowest = withData.length > 0
        ? Math.min(...withData.map(r => r.summary.accumulatedScore))
        : 0;

      const distribution = { A: 0, B: 0, C: 0, D: 0, E: 0, NONE: 0 };
      studentRows.forEach(r => {
        if (!r.summary.hasAnyData) distribution.NONE++;
        else distribution[r.summary.predikat.predikat]++;
      });

      const firstSummary = studentRows[0]?.summary;
      const gpScore = firstSummary
        ? firstSummary.groupPerformance.score
        : (stageConfig?.overallPerformanceScore !== undefined && stageConfig?.overallPerformanceScore !== null
            ? Number(stageConfig.overallPerformanceScore)
            : null);

      return {
        classRoom: c,
        studentsCount: students.length,
        gradedCount: withData.length,
        groupPerformanceScore: Number.isFinite(gpScore as any) ? gpScore : null,
        avgAccumulated,
        highest,
        lowest,
        distribution,
        firestoreCount: fsAssessments.length,
        sheetCount: matchedSheetRows.length,
        sheetOnlyPendingCount,
        weights,
        studentRows,
        fsAssessments,
        matchedSheetRows,
      };
    })
  );

  perClassResults.sort((a, b) => compareClassNamesNatural(a.classRoom, b.classRoom));
  setCached(CacheKeys.allClassRecap(), perClassResults);

  return {
    summaries: perClassResults,
    sheetDiag,
    sheetError,
    activeUrl,
  };
}

export function exportClassRecapSummariesXLSX(
  rawTargets: ClassRecapSummary[],
  mode: 'selected' | 'all' = 'all'
): { classCount: number; sheetCount: number } {
  const targetSummaries = [...rawTargets].sort((a, b) =>
    compareClassNamesNatural(a.classRoom, b.classRoom)
  );

  const sheetRingkasanKelas: XLSXSheet = {
    name: 'Ringkasan Antar Kelas',
    headers: [
      'Kelas', 'Kode Kelas', 'Jml Siswa', 'Sudah Dinilai',
      'Nilai Pertunjukan Kelompok', 'Rata-rata Akumulasi', 'Tertinggi', 'Terendah',
      'Predikat A', 'Predikat B', 'Predikat C', 'Predikat D', 'Predikat E', 'Belum',
      'Data Firestore', 'Data Sheet',
    ],
    rows: targetSummaries.map(s => [
      s.classRoom.name,
      s.classRoom.code,
      s.studentsCount,
      s.gradedCount,
      s.groupPerformanceScore ?? '-',
      s.avgAccumulated,
      s.highest,
      s.lowest,
      s.distribution.A,
      s.distribution.B,
      s.distribution.C,
      s.distribution.D,
      s.distribution.E,
      s.distribution.NONE,
      s.firestoreCount,
      s.sheetCount,
    ]),
  };

  const sheetGabunganSiswa: XLSXSheet = {
    name: 'Rekap Semua Siswa',
    headers: [
      'No', 'Nama Siswa', 'Kelas', 'Peran', 'Divisi',
      'Persiapan', 'Pelaksanaan', 'Proses Pertunjukan', 'Evaluasi',
      'Nilai Pertunjukan Kelompok', 'NILAI AKHIR', 'Predikat', 'Bobot Terisi',
    ],
    rows: targetSummaries.flatMap(s =>
      sortStudentRowsAlphabetically(s.studentRows).map((row, idx) => [
        idx + 1,
        row.student.displayName,
        s.classRoom.name,
        row.student.role,
        row.student.divisionName || 'Pemeran',
        row.summary.perStage.PERSIAPAN.score ?? '-',
        row.summary.perStage.PELAKSANAAN.score ?? '-',
        row.summary.perStage.PERTUNJUKAN.score ?? '-',
        row.summary.perStage.PASCA.score ?? '-',
        row.summary.groupPerformance.score ?? '-',
        row.summary.accumulatedScore,
        row.summary.hasAnyData ? row.summary.predikat.predikat : '-',
        `${row.summary.filledWeightPct}%`,
      ])
    ),
  };

  const perClassSheets: XLSXSheet[] = targetSummaries.map(s => {
    const w = s.weights;
    const alphaRows = sortStudentRowsAlphabetically(s.studentRows);
    return {
      name: `Kelas ${s.classRoom.name}`,
      headers: [
        'No', 'Nama Siswa', 'Kelas', 'Peran', 'Divisi',
        `Persiapan (${w.PERSIAPAN}%)`,
        `Pelaksanaan (${w.PELAKSANAAN}%)`,
        `Proses Pentas (${w.PERTUNJUKAN}%)`,
        `Evaluasi (${w.PASCA}%)`,
        `Nilai Pertunjukan (${w.NILAI_PERTUNJUKAN}%)`,
        'NILAI AKHIR', 'Predikat', 'Keterangan', 'Bobot Terisi',
      ],
      rows: alphaRows.map((row, idx) => [
        idx + 1,
        row.student.displayName,
        s.classRoom.name,
        row.student.role,
        row.student.divisionName || 'Pemeran',
        row.summary.perStage.PERSIAPAN.score ?? '-',
        row.summary.perStage.PELAKSANAAN.score ?? '-',
        row.summary.perStage.PERTUNJUKAN.score ?? '-',
        row.summary.perStage.PASCA.score ?? '-',
        row.summary.groupPerformance.score ?? '-',
        row.summary.accumulatedScore,
        row.summary.hasAnyData ? row.summary.predikat.predikat : '-',
        row.summary.hasAnyData ? row.summary.predikat.label : 'Belum dinilai',
        `${row.summary.filledWeightPct}%`,
      ]),
    };
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  const label = mode === 'all'
    ? 'Semua_Kelas'
    : targetSummaries.length === 1
      ? targetSummaries[0].classRoom.name.replace(/\s+/g, '_')
      : `${targetSummaries.length}_Kelas_Pilihan`;

  const allSheets = [sheetRingkasanKelas, sheetGabunganSiswa, ...perClassSheets];
  exportMultiSheetXLSX(`Rekap_Nilai_${label}_${dateTag}.xlsx`, allSheets);
  return { classCount: targetSummaries.length, sheetCount: allSheets.length };
}
