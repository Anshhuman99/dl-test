import { adaptiveResultsCsv, getAdaptiveExamReport } from './adaptive-reporting';
import { Pool } from 'pg';
import { getDatabasePool } from './db';
import { ServiceError } from './cbt-service';

export interface StudentExamHistoryRecord {
  attemptId: string;
  examId: string;
  examTitle: string;
  startedAt: string;
  submittedAt: string | null;
  status: string;
  score: number | null;
  totalMarks: number;
  percentage: number | null;
  grade: string | null;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  isDisqualified: boolean;
  attemptNumber: number;
}

export interface InstitutionalBatchReport {
  exam: {
    id: string;
    title: string;
    totalMarks: number;
    passPercentage: number;
  };
  overall: {
    totalCandidates: number;
    submittedCount: number;
    averageScore: number;
    medianScore: number;
    highestScore: number;
    lowestScore: number;
    passRate: number;
    gradeDistribution: Record<string, number>;
  };
  byDepartment: Array<{
    department: string;
    candidateCount: number;
    submittedCount: number;
    averageScore: number;
    passRate: number;
  }>;
  byBatch: Array<{
    batch: string;
    candidateCount: number;
    submittedCount: number;
    averageScore: number;
    passRate: number;
  }>;
}

/**
 * Computes letter grade based on percentage score and exam grading scale.
 */
export function computeLetterGrade(
  percentage: number,
  gradingScale?: Record<string, number> | null
): string {
  const scale = gradingScale || { A: 85, B: 70, C: 55, D: 40 };

  // Sort grade thresholds descending: e.g. [['A', 85], ['B', 70], ['C', 55], ['D', 40]]
  const sorted = Object.entries(scale).sort((a, b) => Number(b[1]) - Number(a[1]));

  for (const [grade, threshold] of sorted) {
    if (percentage >= Number(threshold)) {
      return grade;
    }
  }

  return 'F';
}

/**
 * Retrieves full examination history for a student candidate.
 */
export async function getStudentExamHistory(
  institutionId: string,
  studentId: string,
  poolOverride?: Pool
): Promise<StudentExamHistoryRecord[]> {
  const pool = poolOverride || getDatabasePool();

  const query = `
    SELECT 
      ea.id AS attempt_id,
      ea.exam_id,
      e.title AS exam_title,
      e.total_marks AS exam_total_marks,
      e.grading_scale,
      ea.status,
      ea.started_at,
      ea.submitted_at,
      ea.score,
      ea.correct_count,
      ea.incorrect_count,
      ea.unanswered_count,
      ea.is_disqualified,
      ea.attempt_number
    FROM exam_attempts ea
    JOIN exams e ON e.id = ea.exam_id
    WHERE ea.student_id = $1 AND ea.institution_id = $2
    ORDER BY ea.started_at DESC
  `;

  const res = await pool.query(query, [studentId, institutionId]);

  return res.rows.map((row) => {
    const totalMarks = Number(row.exam_total_marks) || 1;
    const score = row.score !== null ? Number(row.score) : null;
    const percentage = score !== null ? Math.max(0, Math.round((score / totalMarks) * 1000) / 10) : null;
    const grade = percentage !== null ? computeLetterGrade(percentage, row.grading_scale) : null;

    return {
      attemptId: row.attempt_id,
      examId: row.exam_id,
      examTitle: row.exam_title,
      startedAt: new Date(row.started_at).toISOString(),
      submittedAt: row.submitted_at ? new Date(row.submitted_at).toISOString() : null,
      status: row.status,
      score,
      totalMarks,
      percentage,
      grade,
      correctCount: row.correct_count,
      incorrectCount: row.incorrect_count,
      unansweredCount: row.unanswered_count,
      isDisqualified: Boolean(row.is_disqualified),
      attemptNumber: row.attempt_number || 1,
    };
  });
}

/**
 * Generates an institutional examination performance report comparing departments and batches.
 */
export async function getInstitutionalBatchReport(
  institutionId: string,
  examId: string,
  poolOverride?: Pool
): Promise<InstitutionalBatchReport> {
  const pool = poolOverride || getDatabasePool();

  // 1. Fetch exam
  const examRes = await pool.query(
    `SELECT id, title, total_marks, pass_percentage, grading_scale
     FROM exams
     WHERE id = $1 AND institution_id = $2`,
    [examId, institutionId]
  );

  if (examRes.rows.length === 0) {
    throw new ServiceError('Exam not found', 404);
  }

  const exam = examRes.rows[0];
  const totalMarks = Number(exam.total_marks);
  const passPercentage = Number(exam.pass_percentage || 40.0);
  const gradingScale = exam.grading_scale;

  // 2. Fetch all candidates and attempts for this exam
  const query = `
    SELECT 
      ea.id AS attempt_id,
      u.id AS student_id,
      COALESCE(u.department, 'General') AS department,
      COALESCE(u.batch, 'General') AS batch,
      ea.status,
      ea.score,
      ea.is_disqualified
    FROM exam_attempts ea
    JOIN users u ON u.id = ea.student_id
    WHERE ea.exam_id = $1 AND ea.institution_id = $2
  `;

  const res = await pool.query(query, [examId, institutionId]);
  const rows = res.rows;

  const totalCandidates = rows.length;
  const submittedRows = rows.filter((r) => r.status === 'SUBMITTED' && r.score !== null);
  const scores = submittedRows.map((r) => Number(r.score));

  scores.sort((a, b) => a - b);

  let averageScore = 0;
  let medianScore = 0;
  let highestScore = 0;
  let lowestScore = 0;
  let passCount = 0;
  const gradeDistribution: Record<string, number> = { A: 0, B: 0, C: 0, D: 0, F: 0 };

  if (scores.length > 0) {
    const sum = scores.reduce((acc, s) => acc + s, 0);
    averageScore = Math.round((sum / scores.length) * 100) / 100;
    const mid = Math.floor(scores.length / 2);
    medianScore = scores.length % 2 === 0 ? (scores[mid - 1] + scores[mid]) / 2 : scores[mid];
    highestScore = scores[scores.length - 1];
    lowestScore = scores[0];

    for (const s of scores) {
      const pct = Math.max(0, (s / totalMarks) * 100);
      if (pct >= passPercentage) passCount++;
      const grade = computeLetterGrade(pct, gradingScale);
      gradeDistribution[grade] = (gradeDistribution[grade] || 0) + 1;
    }
  }

  const passRate = scores.length > 0 ? Math.round((passCount / scores.length) * 1000) / 10 : 0;

  // Group by department
  const deptMap: Record<string, { total: number; submitted: number; scores: number[]; pass: number }> = {};
  for (const r of rows) {
    const d = r.department;
    if (!deptMap[d]) deptMap[d] = { total: 0, submitted: 0, scores: [], pass: 0 };
    deptMap[d].total++;
    if (r.status === 'SUBMITTED' && r.score !== null) {
      const sc = Number(r.score);
      deptMap[d].submitted++;
      deptMap[d].scores.push(sc);
      if ((sc / totalMarks) * 100 >= passPercentage) {
        deptMap[d].pass++;
      }
    }
  }

  const byDepartment = Object.entries(deptMap).map(([dept, data]) => {
    const avg = data.scores.length > 0 ? Math.round((data.scores.reduce((a, b) => a + b, 0) / data.scores.length) * 100) / 100 : 0;
    const pRate = data.submitted > 0 ? Math.round((data.pass / data.submitted) * 1000) / 10 : 0;
    return {
      department: dept,
      candidateCount: data.total,
      submittedCount: data.submitted,
      averageScore: avg,
      passRate: pRate,
    };
  });

  // Group by batch
  const batchMap: Record<string, { total: number; submitted: number; scores: number[]; pass: number }> = {};
  for (const r of rows) {
    const b = r.batch;
    if (!batchMap[b]) batchMap[b] = { total: 0, submitted: 0, scores: [], pass: 0 };
    batchMap[b].total++;
    if (r.status === 'SUBMITTED' && r.score !== null) {
      const sc = Number(r.score);
      batchMap[b].submitted++;
      batchMap[b].scores.push(sc);
      if ((sc / totalMarks) * 100 >= passPercentage) {
        batchMap[b].pass++;
      }
    }
  }

  const byBatch = Object.entries(batchMap).map(([batch, data]) => {
    const avg = data.scores.length > 0 ? Math.round((data.scores.reduce((a, b) => a + b, 0) / data.scores.length) * 100) / 100 : 0;
    const pRate = data.submitted > 0 ? Math.round((data.pass / data.submitted) * 1000) / 10 : 0;
    return {
      batch: batch,
      candidateCount: data.total,
      submittedCount: data.submitted,
      averageScore: avg,
      passRate: pRate,
    };
  });

  return {
    exam: {
      id: exam.id,
      title: exam.title,
      totalMarks,
      passPercentage,
    },
    overall: {
      totalCandidates,
      submittedCount: scores.length,
      averageScore,
      medianScore,
      highestScore,
      lowestScore,
      passRate,
      gradeDistribution,
    },
    byDepartment,
    byBatch,
  };
}

/**
 * Exports detailed candidate submissions to CSV with cohort and per-question marks.
 */
export async function exportDetailedSubmissionsCSV(
  institutionId: string,
  examId: string,
  filters?: { department?: string; batch?: string },
  poolOverride?: Pool
): Promise<string> {
  const pool = poolOverride || getDatabasePool();

  const adaptive = await getAdaptiveExamReport(pool, examId, institutionId);
  if (adaptive) return adaptiveResultsCsv(adaptive, filters);

  const examRes = await pool.query(
    `SELECT title, total_marks, grading_scale FROM exams WHERE id = $1 AND institution_id = $2`,
    [examId, institutionId]
  );
  if (examRes.rows.length === 0) throw new ServiceError('Exam not found', 404);

  const exam = examRes.rows[0];
  const totalMarks = Number(exam.total_marks);
  const gradingScale = exam.grading_scale;

  // Questions
  const qRes = await pool.query(
    `SELECT id, position, marks FROM questions WHERE exam_id = $1 AND institution_id = $2 ORDER BY position ASC`,
    [examId, institutionId]
  );
  const questions = qRes.rows;

  let query = `
    SELECT 
      ea.id AS attempt_id,
      u.name AS student_name,
      u.email AS student_email,
      COALESCE(u.department, '') AS department,
      COALESCE(u.batch, '') AS batch,
      ws.station_code AS workstation_code,
      ea.status,
      ea.score,
      ea.integrity_score,
      RANK() OVER (ORDER BY ea.score DESC NULLS LAST) as rank
    FROM exam_attempts ea
    JOIN users u ON u.id = ea.student_id
    LEFT JOIN lab_workstations ws ON ws.id = ea.workstation_id
    WHERE ea.exam_id = $1 AND ea.institution_id = $2
  `;
  const params: unknown[] = [examId, institutionId];
  let idx = 3;

  if (filters?.department) {
    query += ` AND u.department = $${idx++}`;
    params.push(filters.department);
  }
  if (filters?.batch) {
    query += ` AND u.batch = $${idx++}`;
    params.push(filters.batch);
  }

  query += ` ORDER BY ea.score DESC NULLS LAST, u.name ASC`;

  const subRes = await pool.query(query, params);
  const attempts = subRes.rows;

  // Fetch answers
  const attemptIds = attempts.map((a) => a.attempt_id);
  const answersMap: Record<string, Record<string, { label: string | null }>> = {};

  if (attemptIds.length > 0) {
    const ansRes = await pool.query(
      `SELECT attempt_id, question_id, selected_label FROM student_answers WHERE attempt_id = ANY($1::uuid[])`,
      [attemptIds]
    );
    for (const ans of ansRes.rows) {
      if (!answersMap[ans.attempt_id]) answersMap[ans.attempt_id] = {};
      answersMap[ans.attempt_id][ans.question_id] = { label: ans.selected_label };
    }
  }

  const clean = (val: string | number | null | undefined): string => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };

  const headers = [
    'Rank',
    'Student Name',
    'Email',
    'Department',
    'Batch',
    'Workstation',
    'Status',
    'Score',
    'Total Marks',
    'Percentage',
    'Grade',
    'Integrity Score',
  ];

  for (const q of questions) {
    headers.push(`Q${q.position}_Answer`);
  }

  const rows = attempts.map((a) => {
    const score = a.score !== null ? Number(a.score) : null;
    const percentage = score !== null ? Math.max(0, Math.round((score / totalMarks) * 1000) / 10) : null;
    const grade = percentage !== null ? computeLetterGrade(percentage, gradingScale) : '';

    const row = [
      a.rank,
      clean(a.student_name),
      clean(a.student_email),
      clean(a.department),
      clean(a.batch),
      clean(a.workstation_code),
      a.status,
      score !== null ? score : '',
      totalMarks,
      percentage !== null ? `${percentage}%` : '',
      grade,
      a.integrity_score !== null ? `${a.integrity_score}%` : '100%',
    ];

    const studentAnswers = answersMap[a.attempt_id] || {};
    for (const q of questions) {
      const ans = studentAnswers[q.id];
      row.push(ans?.label || '-');
    }

    return row.join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}
