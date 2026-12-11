// src/utils/exportGradeImage.ts
// Generator gambar PNG 100% client-side menggunakan HTML5 Canvas.
// Zero extra Firebase reads/writes, zero external dependencies, bekerja offline.

import { AssessmentRecord, ProductionStage, UserProfile } from '../core/types';
import { getPredikat, INDICATORS, normalizeUserRole, STAGES } from '../core/constants';
import { AccumulationWeights } from '../core/gradingEngine';

export interface StageRecapForImage {
  stageScore: number | null;
  categoryAvg: Record<'GURU' | 'ATASAN' | 'REKAN' | 'BAWAHAN', number | null>;
  assessmentCount: number;
  attendance: {
    hadir: number;
    izin: number;
    sakit: number;
    alpa: number;
    pct: number;
  };
  task: {
    tepatWaktu: number;
    terlambat: number;
    belum: number;
    pctOnTime: number;
  };
  contribution: number;
}

export interface StudentDetailImageParams {
  className: string;
  academicYear?: string;
  student: UserProfile;
  accumulatedScore: number;
  predikat: { predikat: string; label: string };
  totalWeightFilled: number;
  groupPerformanceScore: number | null;
  groupPerformanceContribution: number;
  groupPerformanceComment?: string;
  weights: AccumulationWeights;
  perStage: Record<ProductionStage, StageRecapForImage>;
  assessments: AssessmentRecord[];
}

export interface WhoAssessesWhomImageParams {
  className: string;
  filterLabel: string;
  assessments: AssessmentRecord[];
}

const STAGE_TITLES: Record<ProductionStage, string> = {
  PERSIAPAN: 'Tahap 1: Persiapan',
  PELAKSANAAN: 'Tahap 2: Pelaksanaan',
  PERTUNJUKAN: 'Tahap 3: Proses Pertunjukan',
  PASCA: 'Tahap 4: Evaluasi',
};

const CAT_LABELS: Record<string, string> = {
  GURU: 'Guru Pengampu',
  ATASAN: 'Koordinator',
  REKAN: 'Rekan Kerja',
  BAWAHAN: 'Anggota Tim',
};

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  if (!text) return [];
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      // If single word exceeds maxWidth, split safely
      if (ctx.measureText(w).width > maxWidth) {
        let chunk = '';
        for (const ch of w) {
          if (ctx.measureText(chunk + ch).width <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      } else {
        current = w;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function formatScoresBreakdown(rec: AssessmentRecord): string {
  const scores = rec.scores || {};
  const entries = Object.entries(scores);
  if (entries.length === 0) return '-';
  const normRole = normalizeUserRole(rec.studentRole);
  const inds = INDICATORS[rec.stage]?.[normRole] || [];
  return entries
    .map(([k, v]) => {
      const found = inds.find(ind => ind.id === k);
      const label = found ? found.text.slice(0, 28) + (found.text.length > 28 ? '…' : '') : k;
      return `${label}: ${v}/4`;
    })
    .join('  •  ');
}

function downloadCanvasAsPNG(canvas: HTMLCanvasElement, filename: string) {
  const trigger = (url: string, revokeAfter: boolean) => {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    if (revokeAfter) {
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
  };

  if (canvas.toBlob) {
    canvas.toBlob(blob => {
      if (!blob) {
        trigger(canvas.toDataURL('image/png'), false);
        return;
      }
      const url = URL.createObjectURL(blob);
      trigger(url, true);
    }, 'image/png');
  } else {
    trigger(canvas.toDataURL('image/png'), false);
  }
}

export function exportStudentGradeDetailPNG(params: StudentDetailImageParams): string {
  const {
    className,
    academicYear = '2025/2026',
    student,
    accumulatedScore,
    predikat,
    totalWeightFilled,
    groupPerformanceScore,
    groupPerformanceContribution,
    groupPerformanceComment,
    weights,
    perStage,
    assessments,
  } = params;

  const WIDTH = 1120;
  const PAD = 44;
  const INNER_W = WIDTH - PAD * 2;
  const SCALE = 2; // Crisp high-DPI output

  // Helper canvas for text measurement
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;

  const studentAssessments = assessments
    .filter(a => a.studentId === student.uid)
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

  // Pre-compute dynamic layout height
  type StageBlockLayout = {
    stageId: ProductionStage;
    items: {
      rec: AssessmentRecord;
      scoreBreakdownLines: string[];
      revisionLines: string[];
      commentLines: string[];
      boxHeight: number;
    }[];
    sectionHeight: number;
  };

  const stageLayouts: StageBlockLayout[] = STAGES.map(st => {
    const items = studentAssessments
      .filter(a => a.stage === st.id)
      .map(rec => {
        mCtx.font = '500 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        const breakdownStr = `Indikator: ${formatScoresBreakdown(rec)}`;
        const scoreBreakdownLines = wrapTextLines(mCtx, breakdownStr, INNER_W - 60);

        mCtx.font = '700 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        const rev = rec.teacherRevision;
        const revisionLines = rev
          ? wrapTextLines(mCtx, `Revisi Guru (${rev.originalScore} -> ${rev.newScore} oleh ${rev.revisedBy}): ${rev.reason}`, INNER_W - 60)
          : [];

        mCtx.font = 'italic 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        const commentText = rec.comment && rec.comment.trim()
          ? `"${rec.comment.trim()}"`
          : 'Tidak ada catatan/komentar tambahan.';
        const commentLines = wrapTextLines(mCtx, commentText, INNER_W - 60);

        const boxHeight =
          64 + // header row (assessor + score badge)
          scoreBreakdownLines.length * 24 +
          revisionLines.length * 22 +
          commentLines.length * 24 +
          26;
        return { rec, scoreBreakdownLines, revisionLines, commentLines, boxHeight };
      });

    const headerH = 92; // stage title + averages strip
    const emptyH = items.length === 0 ? 56 : 0;
    const itemsH = items.reduce((sum, it) => sum + it.boxHeight + 12, 0);
    const sectionHeight = headerH + emptyH + itemsH + 18;
    return { stageId: st.id, items, sectionHeight };
  });

  // Group Performance Comment Height
  mCtx.font = '500 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  const gpCommentLines = groupPerformanceComment
    ? wrapTextLines(mCtx, `Catatan Nilai Pertunjukan Kelompok: "${groupPerformanceComment}"`, INNER_W - 40)
    : [];
  const gpSectionH = 88 + (gpCommentLines.length > 0 ? gpCommentLines.length * 24 + 16 : 0);

  const HEADER_H = 175;
  const STUDENT_CARD_H = 148;
  const TABLE_H = 265;
  const FOOTER_H = 74;
  const TOTAL_H =
    HEADER_H +
    24 +
    STUDENT_CARD_H +
    24 +
    TABLE_H +
    20 +
    gpSectionH +
    28 +
    52 + // "RINCIAN SIAPA YANG MENILAI" section heading
    stageLayouts.reduce((s, l) => s + l.sectionHeight + 18, 0) +
    FOOTER_H;

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = TOTAL_H * SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);

  // Page Background
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, WIDTH, TOTAL_H);

  // Top Header Banner
  const headerGrad = ctx.createLinearGradient(0, 0, WIDTH, HEADER_H);
  headerGrad.addColorStop(0, '#1E1B4B');
  headerGrad.addColorStop(0.6, '#0F172A');
  headerGrad.addColorStop(1, '#78350F');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, WIDTH, HEADER_H);

  // Accent bar
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(0, HEADER_H - 6, WIDTH, 6);

  ctx.fillStyle = '#FCD34D';
  ctx.font = '700 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(`SMP NEGERI 10 SAMARINDA • SP-PPT (T.A. ${academicYear})`, PAD, 48);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 32px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText('BUKTI RINCIAN NILAI & PENILAI (360°)', PAD, 92);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(
    `Transparansi Detail Komponen Nilai & Daftar Penilai • Kelas ${className}`,
    PAD,
    126
  );

  const dateNowStr = new Date().toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(`Dicetak oleh Guru pada ${dateNowStr}`, PAD, 152);

  let y = HEADER_H + 24;

  // Student Card + Final Score Box
  drawRoundedRect(ctx, PAD, y, INNER_W, STUDENT_CARD_H, 18);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Left: Student Info
  ctx.fillStyle = '#64748B';
  ctx.font = '700 14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText('IDENTITAS SISWA', PAD + 26, y + 34);

  ctx.fillStyle = '#0F172A';
  ctx.font = '800 28px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(student.displayName, PAD + 26, y + 72);

  ctx.fillStyle = '#475569';
  ctx.font = '600 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(
    `Kelas: ${className}   •   Peran: ${student.role}   •   Divisi: ${student.divisionName || 'Pemeran'}`,
    PAD + 26,
    y + 106
  );

  ctx.fillStyle = '#64748B';
  ctx.font = '500 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(
    `Total Form Penilaian Diterima: ${studentAssessments.length} form   •   Bobot Komponen Terisi: ${totalWeightFilled}%`,
    PAD + 26,
    y + 132
  );

  // Right: Final Score Badge
  const scoreBoxW = 240;
  const scoreBoxX = PAD + INNER_W - scoreBoxW - 20;
  drawRoundedRect(ctx, scoreBoxX, y + 18, scoreBoxW, STUDENT_CARD_H - 36, 14);
  ctx.fillStyle = '#EEF2FF';
  ctx.fill();
  ctx.strokeStyle = '#818CF8';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#4338CA';
  ctx.font = '700 14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('NILAI AKHIR AKUMULASI', scoreBoxX + scoreBoxW / 2, y + 44);

  ctx.fillStyle = '#1E1B4B';
  ctx.font = '900 40px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(accumulatedScore.toFixed(1), scoreBoxX + scoreBoxW / 2, y + 92);

  ctx.fillStyle = '#4F46E5';
  ctx.font = '800 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(`Predikat ${predikat.predikat} (${predikat.label})`, scoreBoxX + scoreBoxW / 2, y + 118);
  ctx.textAlign = 'left';

  y += STUDENT_CARD_H + 24;

  // 5-Component Breakdown Table
  drawRoundedRect(ctx, PAD, y, INNER_W, TABLE_H, 18);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = '800 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText('REKAP KOMPONEN NILAI AKHIR (100%)', PAD + 24, y + 36);

  const tblY = y + 54;
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(PAD + 16, tblY, INNER_W - 32, 36);

  const cols = [
    { label: 'Komponen', x: PAD + 28 },
    { label: 'Bobot', x: PAD + 330 },
    { label: 'Nilai (0-100)', x: PAD + 440 },
    { label: 'Kontribusi', x: PAD + 595 },
    { label: 'Kehadiran', x: PAD + 740 },
    { label: 'Ketepatan Tugas', x: PAD + 885 },
  ];
  ctx.fillStyle = '#334155';
  ctx.font = '700 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  cols.forEach(c => ctx.fillText(c.label, c.x, tblY + 24));

  let rowY = tblY + 36;
  STAGES.forEach((st, idx) => {
    const d = perStage[st.id];
    const pct = weights[st.id];
    if (idx % 2 === 1) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(PAD + 16, rowY, INNER_W - 32, 34);
    }
    ctx.fillStyle = '#0F172A';
    ctx.font = '600 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText(STAGE_TITLES[st.id], cols[0].x, rowY + 23);
    ctx.fillText(`${pct}%`, cols[1].x, rowY + 23);
    ctx.font = '700 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText(d.stageScore !== null ? d.stageScore.toFixed(1) : '-', cols[2].x, rowY + 23);
    ctx.fillStyle = '#4F46E5';
    ctx.fillText(d.stageScore !== null ? `+${d.contribution.toFixed(1)}` : '-', cols[3].x, rowY + 23);
    ctx.fillStyle = '#059669';
    ctx.font = '600 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText(`${d.attendance.pct}%`, cols[4].x, rowY + 23);
    ctx.fillStyle = '#2563EB';
    ctx.fillText(`${d.task.pctOnTime}%`, cols[5].x, rowY + 23);
    rowY += 34;
  });

  // Row 5: Nilai Pertunjukan Kelompok
  ctx.fillStyle = '#FDF4FF';
  ctx.fillRect(PAD + 16, rowY, INNER_W - 32, 36);
  ctx.fillStyle = '#86198F';
  ctx.font = '700 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText('Nilai Pertunjukan (Kelompok)', cols[0].x, rowY + 24);
  ctx.fillText(`${weights.NILAI_PERTUNJUKAN}%`, cols[1].x, rowY + 24);
  ctx.fillText(groupPerformanceScore !== null ? groupPerformanceScore.toFixed(1) : '-', cols[2].x, rowY + 24);
  ctx.fillText(groupPerformanceScore !== null ? `+${groupPerformanceContribution.toFixed(1)}` : '-', cols[3].x, rowY + 24);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText('Nilai Kelompok Kelas', cols[4].x, rowY + 24);

  y += TABLE_H + 20;

  // Group Performance Info Box
  drawRoundedRect(ctx, PAD, y, INNER_W, gpSectionH, 16);
  ctx.fillStyle = '#FAF5FF';
  ctx.fill();
  ctx.strokeStyle = '#E9D5FF';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#7E22CE';
  ctx.font = '800 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText('NILAI PERTUNJUKAN KELOMPOK (BERLAKU UNTUK SELURUH KELAS)', PAD + 22, y + 32);

  ctx.fillStyle = '#3B0764';
  ctx.font = '600 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(
    groupPerformanceScore !== null
      ? `Skor: ${groupPerformanceScore.toFixed(1)} / 100   •   Bobot: ${weights.NILAI_PERTUNJUKAN}%   •   Kontribusi ke Nilai Akhir: +${groupPerformanceContribution.toFixed(1)}`
      : 'Belum ada Nilai Pertunjukan Kelompok yang disimpan Guru.',
    PAD + 22,
    y + 62
  );

  if (gpCommentLines.length > 0) {
    ctx.fillStyle = '#581C87';
    ctx.font = 'italic 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    gpCommentLines.forEach((line, i) => {
      ctx.fillText(line, PAD + 22, y + 90 + i * 24);
    });
  }

  y += gpSectionH + 28;

  // Section Heading: Siapa yang Menilai
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 22px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText('RINCIAN SIAPA YANG MENILAI (BUKTI PENILAIAN 360° PER TAHAP)', PAD, y + 28);
  y += 52;

  // Render Each Stage & Its Assessors
  stageLayouts.forEach(layout => {
    const d = perStage[layout.stageId];

    drawRoundedRect(ctx, PAD, y, INNER_W, layout.sectionHeight, 18);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Stage Header Strip
    drawRoundedRect(ctx, PAD + 14, y + 14, INNER_W - 28, 66, 12);
    ctx.fillStyle = '#F1F5F9';
    ctx.fill();

    ctx.fillStyle = '#0F172A';
    ctx.font = '800 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText(STAGE_TITLES[layout.stageId], PAD + 30, y + 40);

    ctx.fillStyle = '#475569';
    ctx.font = '600 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    const avgSummary = `Guru: ${d.categoryAvg.GURU?.toFixed(1) ?? '-'}  |  Koordinator: ${d.categoryAvg.ATASAN?.toFixed(1) ?? '-'}  |  Rekan: ${d.categoryAvg.REKAN?.toFixed(1) ?? '-'}  |  Anggota: ${d.categoryAvg.BAWAHAN?.toFixed(1) ?? '-'}`;
    ctx.fillText(avgSummary, PAD + 30, y + 66);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#4338CA';
    ctx.font = '800 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText(
      d.stageScore !== null ? `Skor Tahap: ${d.stageScore.toFixed(1)} (${layout.items.length} penilai)` : 'Belum dinilai',
      PAD + INNER_W - 30,
      y + 52
    );
    ctx.textAlign = 'left';

    let itemY = y + 94;
    if (layout.items.length === 0) {
      ctx.fillStyle = '#94A3B8';
      ctx.font = 'italic 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText('Belum ada penilai yang mengirimkan form evaluasi pada tahap ini.', PAD + 30, itemY + 26);
    } else {
      layout.items.forEach(it => {
        const { rec, scoreBreakdownLines, revisionLines, commentLines, boxHeight } = it;
        const pred = getPredikat(rec.totalScore);
        const cat = CAT_LABELS[(rec as any).assessorCategory || 'REKAN'] || 'Rekan Kerja';

        drawRoundedRect(ctx, PAD + 18, itemY, INNER_W - 36, boxHeight, 12);
        ctx.fillStyle = '#F8FAFC';
        ctx.fill();
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Assessor Name & Role
        ctx.fillStyle = '#0F172A';
        ctx.font = '800 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        ctx.fillText(
          `${rec.assessorName || 'Penilai'}  (${rec.assessorRole || '-'})`,
          PAD + 34,
          itemY + 28
        );

        // Category + Time
        const dateStr = rec.createdAt ? new Date(rec.createdAt).toLocaleString('id-ID') : '-';
        ctx.fillStyle = '#64748B';
        ctx.font = '600 14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        ctx.fillText(`Kategori Penilai: ${cat}   •   Waktu: ${dateStr}`, PAD + 34, itemY + 50);

        // Score Pill on Right
        drawRoundedRect(ctx, PAD + INNER_W - 210, itemY + 14, 174, 34, 8);
        ctx.fillStyle = '#EEF2FF';
        ctx.fill();
        ctx.strokeStyle = '#A5B4FC';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.fillStyle = '#3730A3';
        ctx.font = '800 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        ctx.fillText(`${rec.totalScore} (${pred.predikat})`, PAD + INNER_W - 123, itemY + 37);
        ctx.textAlign = 'left';

        // Breakdown lines
        let lineY = itemY + 76;
        ctx.fillStyle = '#334155';
        ctx.font = '500 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        scoreBreakdownLines.forEach(ln => {
          ctx.fillText(ln, PAD + 34, lineY);
          lineY += 24;
        });

        // Revision lines (if teacher revised)
        if (revisionLines.length > 0) {
          ctx.fillStyle = '#B45309';
          ctx.font = '700 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
          revisionLines.forEach(ln => {
            ctx.fillText(ln, PAD + 34, lineY);
            lineY += 22;
          });
        }

        // Comment lines
        ctx.fillStyle = rec.comment && rec.comment.trim() ? '#1E293B' : '#94A3B8';
        ctx.font = 'italic 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        commentLines.forEach(ln => {
          ctx.fillText(ln, PAD + 34, lineY);
          lineY += 24;
        });

        itemY += boxHeight + 12;
      });
    }

    y += layout.sectionHeight + 18;
  });

  // Footer
  ctx.fillStyle = '#64748B';
  ctx.font = '600 14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(
    `Dokumen Transparansi Penilaian • ${student.displayName} (${className}) • Dihasilkan secara lokal tanpa kuota server`,
    WIDTH / 2,
    TOTAL_H - 32
  );
  ctx.textAlign = 'left';

  const safeStudent = student.displayName.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeClass = className.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `Bukti_Nilai_${safeStudent}_${safeClass}_${new Date().toISOString().slice(0, 10)}.png`;
  downloadCanvasAsPNG(canvas, filename);
  return filename;
}

export function exportWhoAssessesWhomPNG(params: WhoAssessesWhomImageParams): string {
  const { className, filterLabel, assessments } = params;
  const WIDTH = 1120;
  const PAD = 40;
  const INNER_W = WIDTH - PAD * 2;
  const SCALE = 2;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;

  const limited = assessments.slice(0, 80); // Safeguard reasonable canvas height
  const itemLayouts = limited.map(rec => {
    mCtx.font = '700 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    const rev = rec.teacherRevision;
    const revisionLines = rev
      ? wrapTextLines(mCtx, `Revisi Guru (${rev.originalScore} -> ${rev.newScore} oleh ${rev.revisedBy}): ${rev.reason}`, INNER_W - 56)
      : [];
    mCtx.font = 'italic 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    const commentLines = rec.comment && rec.comment.trim()
      ? wrapTextLines(mCtx, `"${rec.comment.trim()}"`, INNER_W - 56)
      : ['Tidak ada komentar tambahan.'];
    const height = 74 + revisionLines.length * 22 + commentLines.length * 22 + 18;
    return { rec, revisionLines, commentLines, height };
  });

  const HEADER_H = 148;
  const FOOTER_H = 64;
  const TOTAL_H =
    HEADER_H +
    24 +
    (itemLayouts.length === 0 ? 120 : itemLayouts.reduce((s, it) => s + it.height + 12, 0)) +
    FOOTER_H;

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = TOTAL_H * SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, WIDTH, TOTAL_H);

  const headerGrad = ctx.createLinearGradient(0, 0, WIDTH, HEADER_H);
  headerGrad.addColorStop(0, '#1E1B4B');
  headerGrad.addColorStop(1, '#0F172A');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, WIDTH, HEADER_H);

  ctx.fillStyle = '#10B981';
  ctx.fillRect(0, HEADER_H - 5, WIDTH, 5);

  ctx.fillStyle = '#A5B4FC';
  ctx.font = '700 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(`SMP NEGERI 10 SAMARINDA • AUDIT TRANSPARANSI PENILAIAN 360°`, PAD, 42);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 30px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(`DAFTAR SIAPA MENILAI SIAPA — ${className}`, PAD, 84);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(
    `${filterLabel}   •   Total: ${limited.length} catatan   •   Dicetak: ${new Date().toLocaleString('id-ID')}`,
    PAD,
    118
  );

  let y = HEADER_H + 24;
  if (itemLayouts.length === 0) {
    ctx.fillStyle = '#64748B';
    ctx.font = '600 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText('Belum ada data penilaian yang sesuai filter.', PAD, y + 40);
  } else {
    itemLayouts.forEach(({ rec, revisionLines, commentLines, height }) => {
      const pred = getPredikat(rec.totalScore);
      const cat = CAT_LABELS[(rec as any).assessorCategory || 'REKAN'] || 'Rekan Kerja';

      drawRoundedRect(ctx, PAD, y, INNER_W, height, 14);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#0F172A';
      ctx.font = '800 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText(
        `${rec.assessorName || '-'} (${rec.assessorRole || '-'})  ➔  ${rec.studentName || '-'} (${rec.studentRole || '-'})`,
        PAD + 24,
        y + 32
      );

      ctx.fillStyle = '#475569';
      ctx.font = '600 14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText(
        `Tahap: ${STAGE_TITLES[rec.stage as ProductionStage] || rec.stage}   •   Kategori: ${cat}   •   Waktu: ${rec.createdAt ? new Date(rec.createdAt).toLocaleString('id-ID') : '-'}`,
        PAD + 24,
        y + 56
      );

      drawRoundedRect(ctx, PAD + INNER_W - 196, y + 16, 172, 34, 8);
      ctx.fillStyle = '#EEF2FF';
      ctx.fill();
      ctx.strokeStyle = '#A5B4FC';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#3730A3';
      ctx.font = '800 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText(`${rec.totalScore} (${pred.predikat})`, PAD + INNER_W - 110, y + 39);
      ctx.textAlign = 'left';

      let lineY = y + 82;
      if (revisionLines.length > 0) {
        ctx.fillStyle = '#B45309';
        ctx.font = '700 14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        revisionLines.forEach(ln => {
          ctx.fillText(ln, PAD + 24, lineY);
          lineY += 22;
        });
      }
      ctx.fillStyle = rec.comment && rec.comment.trim() ? '#334155' : '#94A3B8';
      ctx.font = 'italic 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      commentLines.forEach(ln => {
        ctx.fillText(ln, PAD + 24, lineY);
        lineY += 22;
      });

      y += height + 12;
    });
  }

  ctx.fillStyle = '#64748B';
  ctx.font = '600 14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(
    `Bukti Audit Penilaian 360° • ${className} • Dihasilkan secara lokal tanpa kuota server`,
    WIDTH / 2,
    TOTAL_H - 28
  );
  ctx.textAlign = 'left';

  const safeClass = className.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `Bukti_Siapa_Menilai_Siapa_${safeClass}_${new Date().toISOString().slice(0, 10)}.png`;
  downloadCanvasAsPNG(canvas, filename);
  return filename;
}
