import { NextResponse } from 'next/server';
import { getDatabasePool } from './db';
import type {
  ExamDetail,
  ExamInput,
  ExamSummary,
  QuestionDetail,
  QuestionInput,
  StudentExamSummary,
  StudentCbtQuestion,
  AttemptDetail,
  SaveAnswerInput,
  EvaluationResult,
  TeacherSubmissionSummary,
  StudentSavedAnswer,
  OptionLabel,
  ExamAnalyticsSummary,
  QuestionItemAnalysis,
  ScoreDistributionBin,
  SubjectPerformance,
  StudentExamHistoryItem,
  StudentAttemptReview,
  StudentReviewQuestion,
} from './exam-types';
import { validateExamInput, validateQuestionInput, validatePublish } from './exam-validation';
import { validateExamLanIp } from './pilot-service';
import { isValidUuid } from './validation';

import { ServiceError } from './service-error';
import { adaptiveResultsCsv, getAdaptiveExamReport, internalConsistency } from './adaptive-reporting';
import {
  beginAdaptiveAttempt, buildAdaptivePool, currentAdaptiveQuestion, finalizeAdaptiveAttempt,
  type AdaptivePool, type AdaptiveState,
} from './adaptive-service';
import type { AdaptiveSettings } from './adaptive-engine';

export { ServiceError };

export function handleApiError(err: unknown, defaultStatus: number = 500) {
  const status = err instanceof ServiceError ? err.status : defaultStatus;
  const message = err instanceof Error ? err.message : 'Operation failed';
  return NextResponse.json({ error: message }, { status });
}

// Helper to map DB row to ExamSummary
interface ExamRow {
  id: string;
  institution_id: string;
  created_by: string;
  title: string;
  instructions: string;
  duration_minutes: number;
  total_marks: string | number;
  negative_marking: string | number;
  starts_at: Date | string | null;
  ends_at: Date | string | null;
  status: 'DRAFT' | 'PUBLISHED';
  question_count?: string | number;
  adaptive_settings?: AdaptiveSettings | null;
  created_at: Date | string;
  updated_at: Date | string;
  published_at: Date | string | null;
}

function mapExamRow(row: ExamRow): ExamSummary {
  return {
    id: row.id,
    institutionId: row.institution_id,
    createdBy: row.created_by,
    title: row.title,
    instructions: row.instructions || '',
    durationMinutes: Number(row.duration_minutes),
    totalMarks: Number(row.total_marks),
    negativeMarking: Number(row.negative_marking),
    startsAt: row.starts_at ? new Date(row.starts_at).toISOString() : null,
    endsAt: row.ends_at ? new Date(row.ends_at).toISOString() : null,
    status: row.status,
    questionCount: row.adaptive_settings?.items.length ?? Number(row.question_count || 0),
    ...(row.adaptive_settings && { adaptive: true }),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
  };
}

// -----------------------------------------------------------------------------
// TEACHER / EXAM AUTHORING SERVICES (Phase 03)
// -----------------------------------------------------------------------------

export async function listTeacherExams(institutionId: string): Promise<ExamSummary[]> {
  const pool = getDatabasePool();
  const res = await pool.query(
    `
    SELECT 
      e.*,
      COUNT(q.id) AS question_count
    FROM exams e
    LEFT JOIN questions q ON q.exam_id = e.id AND q.institution_id = e.institution_id
    WHERE e.institution_id = $1
    GROUP BY e.id
    ORDER BY e.created_at DESC
  `,
    [institutionId]
  );

  return res.rows.map(mapExamRow);
}

export async function getExamById(examId: string, institutionId: string): Promise<ExamDetail | null> {
  const pool = getDatabasePool();

  const examRes = await pool.query(
    `
    SELECT 
      e.*,
      COUNT(q.id) AS question_count
    FROM exams e
    LEFT JOIN questions q ON q.exam_id = e.id AND q.institution_id = e.institution_id
    WHERE e.id = $1 AND e.institution_id = $2
    GROUP BY e.id
  `,
    [examId, institutionId]
  );

  if (examRes.rows.length === 0) {
    return null;
  }

  const examSummary = mapExamRow(examRes.rows[0]);

  // Fetch questions
  const qRes = await pool.query(
    `
    SELECT *
    FROM questions
    WHERE exam_id = $1 AND institution_id = $2
    ORDER BY position ASC
  `,
    [examId, institutionId]
  );

  // Fetch options
  const optRes = await pool.query(
    `
    SELECT qo.*
    FROM question_options qo
    JOIN questions q ON q.id = qo.question_id
    WHERE q.exam_id = $1 AND qo.institution_id = $2
    ORDER BY qo.label ASC
  `,
    [examId, institutionId]
  );

  const optionsByQuestionId = new Map<string, QuestionDetail['options']>();
  for (const opt of optRes.rows) {
    if (!optionsByQuestionId.has(opt.question_id)) {
      optionsByQuestionId.set(opt.question_id, []);
    }
    optionsByQuestionId.get(opt.question_id)!.push({
      id: opt.id,
      label: opt.label,
      text: opt.text,
      isCorrect: Boolean(opt.is_correct),
    });
  }

  const questions: QuestionDetail[] = qRes.rows.map((q) => ({
    id: q.id,
    position: Number(q.position),
    text: q.text,
    marks: Number(q.marks),
    subject: q.subject,
    topic: q.topic,
    difficulty: q.difficulty,
    options: optionsByQuestionId.get(q.id) || [],
  }));

  return {
    ...examSummary,
    adaptiveSettings: examRes.rows[0].adaptive_settings ?? null,
    questions,
  };
}

export async function createExam(
  institutionId: string,
  teacherId: string,
  input: ExamInput
): Promise<ExamDetail> {
  const validation = validateExamInput(input);
  if (!validation.valid) {
    throw new ServiceError(validation.errors.join(' '), 400);
  }

  const pool = getDatabasePool();
  const res = await pool.query(
    `
    INSERT INTO exams (
      institution_id, created_by, title, instructions,
      duration_minutes, total_marks, negative_marking, starts_at, ends_at, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'DRAFT')
    RETURNING *
  `,
    [
      institutionId,
      teacherId,
      input.title.trim(),
      input.instructions || '',
      input.durationMinutes,
      input.totalMarks,
      input.negativeMarking,
      input.startsAt,
      input.endsAt,
    ]
  );

  const summary = mapExamRow(res.rows[0]);
  return {
    ...summary,
    questionCount: 0,
    questions: [],
  };
}

export async function updateExam(
  examId: string,
  institutionId: string,
  input: ExamInput
): Promise<ExamDetail> {
  const existing = await getExamById(examId, institutionId);
  if (!existing) {
    throw new ServiceError('Exam not found.', 404);
  }

  if (existing.status === 'PUBLISHED') {
    throw new ServiceError('Published exams cannot be modified.', 400);
  }

  const validation = validateExamInput(input);
  if (!validation.valid) {
    throw new ServiceError(validation.errors.join(' '), 400);
  }

  const pool = getDatabasePool();
  await pool.query(
    `
    UPDATE exams
    SET 
      title = $1,
      instructions = $2,
      duration_minutes = $3,
      total_marks = $4,
      negative_marking = $5,
      starts_at = $6,
      ends_at = $7,
      updated_at = NOW()
    WHERE id = $8 AND institution_id = $9
  `,
    [
      input.title.trim(),
      input.instructions || '',
      input.durationMinutes,
      input.totalMarks,
      input.negativeMarking,
      input.startsAt,
      input.endsAt,
      examId,
      institutionId,
    ]
  );

  const updated = await getExamById(examId, institutionId);
  return updated!;
}

export async function deleteExam(examId: string, institutionId: string): Promise<void> {
  const existing = await getExamById(examId, institutionId);
  if (!existing) {
    throw new ServiceError('Exam not found.', 404);
  }

  if (existing.status === 'PUBLISHED') {
    throw new ServiceError('Published exams cannot be deleted.', 400);
  }

  const pool = getDatabasePool();
  await pool.query('DELETE FROM exams WHERE id = $1 AND institution_id = $2', [examId, institutionId]);
}

export async function addQuestion(
  examId: string,
  institutionId: string,
  input: QuestionInput
): Promise<ExamDetail> {
  const exam = await getExamById(examId, institutionId);
  if (!exam) {
    throw new ServiceError('Exam not found.', 404);
  }

  if (exam.status === 'PUBLISHED') {
    throw new ServiceError('Cannot add questions to a published exam.', 400);
  }

  const validation = validateQuestionInput(input);
  if (!validation.valid) {
    throw new ServiceError(validation.errors.join(' '), 400);
  }

  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Get max position
    const posRes = await client.query(
      `
      SELECT COALESCE(MAX(position), 0) + 1 AS next_pos
      FROM questions
      WHERE exam_id = $1 AND institution_id = $2
    `,
      [examId, institutionId]
    );
    const nextPos = Number(posRes.rows[0].next_pos);

    // Insert question
    const qRes = await client.query(
      `
      INSERT INTO questions (
        institution_id, exam_id, text, position, marks, subject, topic, difficulty
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id
    `,
      [
        institutionId,
        examId,
        input.text.trim(),
        nextPos,
        input.marks,
        input.subject?.trim() || null,
        input.topic?.trim() || null,
        input.difficulty || null,
      ]
    );
    const questionId = qRes.rows[0].id;

    // Insert options
    for (const opt of input.options) {
      await client.query(
        `
        INSERT INTO question_options (
          institution_id, question_id, label, text, is_correct
        ) VALUES ($1, $2, $3, $4, $5)
      `,
        [institutionId, questionId, opt.label, opt.text.trim(), Boolean(opt.isCorrect)]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return (await getExamById(examId, institutionId))!;
}

export async function updateQuestion(
  examId: string,
  questionId: string,
  institutionId: string,
  input: QuestionInput
): Promise<ExamDetail> {
  const exam = await getExamById(examId, institutionId);
  if (!exam) {
    throw new ServiceError('Exam not found.', 404);
  }

  if (exam.status === 'PUBLISHED') {
    throw new ServiceError('Cannot edit questions of a published exam.', 400);
  }

  const existingQ = exam.questions.find((q) => q.id === questionId);
  if (!existingQ) {
    throw new ServiceError('Question not found.', 404);
  }

  const validation = validateQuestionInput(input);
  if (!validation.valid) {
    throw new ServiceError(validation.errors.join(' '), 400);
  }

  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      `
      UPDATE questions
      SET 
        text = $1,
        marks = $2,
        subject = $3,
        topic = $4,
        difficulty = $5
      WHERE id = $6 AND exam_id = $7 AND institution_id = $8
    `,
      [
        input.text.trim(),
        input.marks,
        input.subject?.trim() || null,
        input.topic?.trim() || null,
        input.difficulty || null,
        questionId,
        examId,
        institutionId,
      ]
    );

    // Replace options
    await client.query(
      'DELETE FROM question_options WHERE question_id = $1 AND institution_id = $2',
      [questionId, institutionId]
    );

    for (const opt of input.options) {
      await client.query(
        `
        INSERT INTO question_options (
          institution_id, question_id, label, text, is_correct
        ) VALUES ($1, $2, $3, $4, $5)
      `,
        [institutionId, questionId, opt.label, opt.text.trim(), Boolean(opt.isCorrect)]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return (await getExamById(examId, institutionId))!;
}

export async function removeQuestion(
  examId: string,
  questionId: string,
  institutionId: string
): Promise<ExamDetail> {
  const exam = await getExamById(examId, institutionId);
  if (!exam) {
    throw new ServiceError('Exam not found.', 404);
  }

  if (exam.status === 'PUBLISHED') {
    throw new ServiceError('Cannot remove questions from a published exam.', 400);
  }

  const existingQ = exam.questions.find((q) => q.id === questionId);
  if (!existingQ) {
    throw new ServiceError('Question not found.', 404);
  }

  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Delete target question
    await client.query(
      'DELETE FROM questions WHERE id = $1 AND exam_id = $2 AND institution_id = $3',
      [questionId, examId, institutionId]
    );

    // Renumber remaining questions sequentially
    const remaining = await client.query(
      `
      SELECT id 
      FROM questions 
      WHERE exam_id = $1 AND institution_id = $2
      ORDER BY position ASC
    `,
      [examId, institutionId]
    );

    for (let i = 0; i < remaining.rows.length; i++) {
      await client.query(
        'UPDATE questions SET position = $1 WHERE id = $2',
        [i + 1, remaining.rows[i].id]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return (await getExamById(examId, institutionId))!;
}

export async function reorderQuestions(
  examId: string,
  institutionId: string,
  questionIds: string[]
): Promise<ExamDetail> {
  const exam = await getExamById(examId, institutionId);
  if (!exam) {
    throw new ServiceError('Exam not found.', 404);
  }

  if (exam.status === 'PUBLISHED') {
    throw new ServiceError('Cannot reorder questions in a published exam.', 400);
  }

  if (exam.questions.length !== questionIds.length) {
    throw new ServiceError('Reorder list must contain all questions of the exam.', 400);
  }

  const existingIds = new Set(exam.questions.map((q) => q.id));
  for (const id of questionIds) {
    if (!existingIds.has(id)) {
      throw new ServiceError(`Question ${id} does not belong to this exam.`, 400);
    }
  }

  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Temporarily shift positions by +10000 to avoid unique constraint collisions while satisfying position > 0
    for (let i = 0; i < questionIds.length; i++) {
      await client.query(
        'UPDATE questions SET position = $1 WHERE id = $2 AND exam_id = $3 AND institution_id = $4',
        [10000 + i + 1, questionIds[i], examId, institutionId]
      );
    }

    // Now set final sequential positions
    for (let i = 0; i < questionIds.length; i++) {
      await client.query(
        'UPDATE questions SET position = $1 WHERE id = $2 AND exam_id = $3 AND institution_id = $4',
        [i + 1, questionIds[i], examId, institutionId]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return (await getExamById(examId, institutionId))!;
}

export async function publishExam(examId: string, institutionId: string): Promise<ExamDetail> {
  const exam = await getExamById(examId, institutionId);
  if (!exam) {
    throw new ServiceError('Exam not found.', 404);
  }

  const publishCheck = validatePublish(exam);
  if (!publishCheck.canPublish) {
    throw new ServiceError(publishCheck.reasons.join(' '), 400);
  }

  const pool = getDatabasePool();
  const adaptivePool = exam.adaptiveSettings
    ? await buildAdaptivePool(exam.adaptiveSettings, institutionId, pool)
    : null;
  const result = await pool.query(
    `UPDATE exams SET status = 'PUBLISHED', published_at = NOW(), updated_at = NOW(), adaptive_pool = $3
     WHERE id = $1 AND institution_id = $2 AND status = 'DRAFT'
       AND adaptive_settings IS NOT DISTINCT FROM $4::jsonb AND date_trunc('milliseconds', updated_at) = $5::timestamptz`,
    [examId, institutionId, adaptivePool, exam.adaptiveSettings ?? null, exam.updatedAt],
  );
  if (!result.rowCount) throw new ServiceError('The draft changed. Refresh before publishing.', 409);

  return (await getExamById(examId, institutionId))!;
}

// -----------------------------------------------------------------------------
// STUDENT CBT ENGINE SERVICES (Phase 04)
// -----------------------------------------------------------------------------

export async function listStudentAvailableExams(
  institutionId: string,
  studentId: string
): Promise<StudentExamSummary[]> {
  const pool = getDatabasePool();

  const res = await pool.query(
    `
    SELECT 
      e.id,
      e.title,
      e.instructions,
      e.duration_minutes,
      e.total_marks, e.adaptive_pool IS NOT NULL AS adaptive,
      e.negative_marking,
      e.starts_at,
      e.ends_at,
      ea.id AS attempt_id,
      ea.status AS attempt_status,
      ea.score AS attempt_score
    FROM exams e
    LEFT JOIN exam_attempts ea 
      ON ea.exam_id = e.id 
      AND ea.student_id = $2 
      AND ea.institution_id = e.institution_id
    WHERE e.institution_id = $1 
      AND e.status = 'PUBLISHED'
    ORDER BY e.starts_at ASC NULLS LAST, e.created_at DESC
  `,
    [institutionId, studentId]
  );

  const now = Date.now();

  return res.rows.map((row) => {
    const startsAt = row.starts_at ? new Date(row.starts_at).toISOString() : '';
    const endsAt = row.ends_at ? new Date(row.ends_at).toISOString() : '';
    const startTime = row.starts_at ? new Date(row.starts_at).getTime() : 0;
    const endTime = row.ends_at ? new Date(row.ends_at).getTime() : Infinity;

    let scheduleStatus: 'UPCOMING' | 'ACTIVE' | 'ENDED' = 'ACTIVE';
    if (now < startTime) {
      scheduleStatus = 'UPCOMING';
    } else if (now > endTime) {
      scheduleStatus = 'ENDED';
    }

    return {
      id: row.id,
      title: row.title,
      instructions: row.instructions || '',
      durationMinutes: Number(row.duration_minutes),
      totalMarks: Number(row.total_marks),
      ...(row.adaptive && { adaptive: true }),
      negativeMarking: Number(row.negative_marking),
      startsAt,
      endsAt,
      status: scheduleStatus,
      attemptStatus: row.attempt_status || null,
      attemptId: row.attempt_id || null,
      score: row.attempt_score !== null && row.attempt_score !== undefined ? Number(row.attempt_score) : null,
    };
  });
}

export async function getStudentExamOverview(
  examId: string,
  institutionId: string
): Promise<{
  id: string;
  title: string;
  instructions: string;
  durationMinutes: number;
  totalMarks: number;
  negativeMarking: number;
  startsAt: string;
  endsAt: string;
  questionCount: number;
  adaptive?: boolean;
} | null> {
  const pool = getDatabasePool();
  const res = await pool.query(
    `
    SELECT 
      e.id,
      e.title,
      e.instructions,
      e.duration_minutes,
      e.total_marks, e.adaptive_pool IS NOT NULL AS adaptive,
      e.negative_marking,
      e.starts_at,
      e.ends_at,
      COALESCE((e.adaptive_pool->>'maxItems')::integer, COUNT(q.id)) AS question_count
    FROM exams e
    LEFT JOIN questions q ON q.exam_id = e.id AND q.institution_id = e.institution_id
    WHERE e.id = $1 AND e.institution_id = $2 AND e.status = 'PUBLISHED'
    GROUP BY e.id
  `,
    [examId, institutionId]
  );

  if (res.rows.length === 0) {
    return null;
  }

  const row = res.rows[0];
  return {
    id: row.id,
    title: row.title,
    instructions: row.instructions || '',
    durationMinutes: Number(row.duration_minutes),
    totalMarks: Number(row.total_marks),
    ...(row.adaptive && { adaptive: true }),
    negativeMarking: Number(row.negative_marking),
    startsAt: row.starts_at ? new Date(row.starts_at).toISOString() : '',
    endsAt: row.ends_at ? new Date(row.ends_at).toISOString() : '',
    questionCount: Number(row.question_count),
  };
}

export async function startOrResumeAttempt(
  examId: string,
  institutionId: string,
  studentId: string,
  clientIp?: string
): Promise<AttemptDetail> {
  const pool = getDatabasePool();

  // 1. Verify exam exists and is PUBLISHED
  const examRes = await pool.query(
    `
    SELECT *
    FROM exams
    WHERE id = $1 AND institution_id = $2 AND status = 'PUBLISHED'
  `,
    [examId, institutionId]
  );

  if (examRes.rows.length === 0) {
    throw new ServiceError('Exam not found or not published.', 404);
  }

  const exam = examRes.rows[0];

  // Validate LAN restrictions if configured
  if (exam.allowed_ip_range && exam.allowed_ip_range.trim().length > 0) {
    await validateExamLanIp(examId, institutionId, clientIp || '');
  } else if (clientIp) {
    await validateExamLanIp(examId, institutionId, clientIp);
  }

  // Look up allocated or IP-matching workstation
  let workstationId: string | null = null;
  const allocRes = await pool.query(
    `SELECT workstation_id FROM exam_allocations WHERE exam_id = $1 AND student_id = $2 AND institution_id = $3`,
    [examId, studentId, institutionId]
  );
  if (allocRes.rows.length > 0 && allocRes.rows[0].workstation_id) {
    workstationId = allocRes.rows[0].workstation_id;
  } else if (clientIp) {
    const wsRes = await pool.query(
      `SELECT id FROM lab_workstations WHERE institution_id = $1 AND ip_address = $2`,
      [institutionId, clientIp]
    );
    if (wsRes.rows.length > 0) {
      workstationId = wsRes.rows[0].id;
    }
  }

  const now = new Date();

  // 2. Schedule window check
  if (exam.starts_at && new Date(exam.starts_at) > now) {
    throw new ServiceError('This examination has not started yet.', 400);
  }

  if (exam.ends_at && new Date(exam.ends_at) <= now) {
    throw new ServiceError('This examination schedule window has ended.', 400);
  }

  // 2b. Candidate eligibility checks (status, department, batch)
  const userRes = await pool.query(
    `SELECT status, department, batch FROM users WHERE id = $1 AND institution_id = $2`,
    [studentId, institutionId]
  );
  if (userRes.rows.length > 0) {
    const u = userRes.rows[0];
    if (u.status === 'SUSPENDED') {
      throw new ServiceError('Candidate account is suspended. Examination access denied.', 403);
    }
    if (exam.target_department && u.department && u.department.toLowerCase() !== exam.target_department.toLowerCase()) {
      throw new ServiceError(`Candidate is not eligible for this examination (Department mismatch: ${exam.target_department}).`, 403);
    }
    if (exam.target_batch && u.batch && u.batch.toLowerCase() !== exam.target_batch.toLowerCase()) {
      throw new ServiceError(`Candidate is not eligible for this examination (Batch mismatch: ${exam.target_batch}).`, 403);
    }
  }

  // 3. Check for existing attempt
  const existingAttemptRes = await pool.query(
    `
    SELECT *
    FROM exam_attempts
    WHERE exam_id = $1 AND student_id = $2 AND institution_id = $3
  `,
    [examId, studentId, institutionId]
  );

  let attemptId: string;

  if (existingAttemptRes.rows.length > 0) {
    const existing = existingAttemptRes.rows[0];
    attemptId = existing.id;

    if (clientIp) {
      await pool.query(
        `UPDATE exam_attempts SET client_ip = $1, workstation_id = COALESCE(workstation_id, $2) WHERE id = $3`,
        [clientIp, workstationId, attemptId]
      );
    }

    // Check if expired while in-progress
    if (existing.status === 'IN_PROGRESS' && new Date(existing.expires_at) <= now) {
      // Auto-submit expired attempt
      await submitExamAttempt(attemptId, institutionId, studentId);
    }
  } else {
    // Calculate expires_at: LEAST(now + duration, exam.ends_at)
    const durationMs = Number(exam.duration_minutes) * 60 * 1000;
    const durationExpiry = new Date(now.getTime() + durationMs);
    let finalExpiry = durationExpiry;

    if (exam.ends_at) {
      const windowEnd = new Date(exam.ends_at);
      if (windowEnd < durationExpiry) {
        finalExpiry = windowEnd;
      }
    }

    const insertAttempt = await pool.query(
      `
      INSERT INTO exam_attempts (
        institution_id, exam_id, student_id, status, started_at, expires_at, total_marks, client_ip, workstation_id, adaptive_state
      ) VALUES ($1, $2, $3, 'IN_PROGRESS', $4, $5, $6, $7, $8, $9)
      ON CONFLICT (exam_id, student_id) DO NOTHING
      RETURNING id
    `,
      [institutionId, examId, studentId, now.toISOString(), finalExpiry.toISOString(), exam.adaptive_pool ? null : exam.total_marks, clientIp || null, workstationId,
        exam.adaptive_pool ? beginAdaptiveAttempt(exam.adaptive_pool) : null]
    );

    attemptId = insertAttempt.rows[0]?.id ?? (await pool.query(
      'SELECT id FROM exam_attempts WHERE exam_id = $1 AND institution_id = $2 AND student_id = $3',
      [examId, institutionId, studentId],
    )).rows[0].id;
  }

  return await getAttemptState(attemptId, institutionId, studentId);
}

export async function getAttemptState(
  attemptId: string,
  institutionId: string,
  studentId: string
): Promise<AttemptDetail> {
  const pool = getDatabasePool();

  const attemptRes = await pool.query(
    `
    SELECT 
      ea.*,
      e.title AS exam_title,
      e.instructions AS exam_instructions,
      e.duration_minutes AS exam_duration,
      e.total_marks AS exam_total_marks,
      e.negative_marking AS exam_negative_marking, e.adaptive_pool
    FROM exam_attempts ea
    JOIN exams e ON e.id = ea.exam_id
    WHERE ea.id = $1 AND ea.institution_id = $2 AND ea.student_id = $3
  `,
    [attemptId, institutionId, studentId]
  );

  if (attemptRes.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  const attempt = attemptRes.rows[0];
  const now = Date.now();
  const expiresAtMs = new Date(attempt.expires_at).getTime();

  // If in progress and time has passed, auto-submit
  if (attempt.status === 'IN_PROGRESS' && now >= expiresAtMs) {
    await submitExamAttempt(attemptId, institutionId, studentId);
    // Reload updated record
    const reloaded = await pool.query('SELECT * FROM exam_attempts WHERE id = $1', [attemptId]);
    attempt.status = reloaded.rows[0].status;
    attempt.submitted_at = reloaded.rows[0].submitted_at;
    attempt.score = reloaded.rows[0].score;
    attempt.adaptive_state = reloaded.rows[0].adaptive_state;
  }

  const secondsUntilExpiry = (expiresAtMs - Date.now()) / 1000;
  const remainingSeconds = Math.max(0, attempt.adaptive_state ? Math.ceil(secondsUntilExpiry) : Math.floor(secondsUntilExpiry));

  if (attempt.adaptive_state) {
    const active = attempt.status === 'IN_PROGRESS' && !attempt.is_disqualified;
    const state: AdaptiveState = attempt.adaptive_state;
    const pool: AdaptivePool = attempt.adaptive_pool;
    return {
      id: attempt.id,
      examId: attempt.exam_id,
      examTitle: attempt.exam_title,
      instructions: attempt.exam_instructions,
      durationMinutes: Number(attempt.exam_duration),
      totalMarks: 0,
      negativeMarking: 0,
      status: attempt.status,
      startedAt: new Date(attempt.started_at).toISOString(),
      expiresAt: new Date(attempt.expires_at).toISOString(),
      isDisqualified: Boolean(attempt.is_disqualified),
      submittedAt: attempt.submitted_at ? new Date(attempt.submitted_at).toISOString() : null,
      remainingSeconds: active ? remainingSeconds : 0,
      questions: active ? currentAdaptiveQuestion(pool, state) : [],
      answers: {},
      adaptive: { answered: state.responses.length, maxItems: pool.maxItems },
    };
  }

  // Fetch exam questions
  const qRes = await pool.query(
    `
    SELECT id, position, text, marks, subject, topic
    FROM questions
    WHERE exam_id = $1 AND institution_id = $2
    ORDER BY position ASC
  `,
    [attempt.exam_id, institutionId]
  );

  // Fetch question options — CRITICAL SECURITY: DO NOT SELECT is_correct!
  const optRes = await pool.query(
    `
    SELECT qo.id, qo.question_id, qo.label, qo.text
    FROM question_options qo
    JOIN questions q ON q.id = qo.question_id
    WHERE q.exam_id = $1 AND qo.institution_id = $2
    ORDER BY qo.label ASC
  `,
    [attempt.exam_id, institutionId]
  );

  const optionsMap = new Map<string, StudentCbtQuestion['options']>();
  for (const opt of optRes.rows) {
    if (!optionsMap.has(opt.question_id)) {
      optionsMap.set(opt.question_id, []);
    }
    optionsMap.get(opt.question_id)!.push({
      id: opt.id,
      label: opt.label,
      text: opt.text,
    });
  }

  const questions: StudentCbtQuestion[] = qRes.rows.map((q) => ({
    id: q.id,
    position: Number(q.position),
    text: q.text,
    marks: Number(q.marks),
    subject: q.subject,
    topic: q.topic,
    options: optionsMap.get(q.id) || [],
  }));

  // Fetch student saved answers
  const ansRes = await pool.query(
    `
    SELECT question_id, selected_option_id, selected_label, is_flagged
    FROM student_answers
    WHERE attempt_id = $1 AND institution_id = $2
  `,
    [attemptId, institutionId]
  );

  const answers: Record<string, StudentSavedAnswer> = {};
  for (const a of ansRes.rows) {
    answers[a.question_id] = {
      questionId: a.question_id,
      selectedOptionId: a.selected_option_id,
      selectedLabel: a.selected_label,
      isFlagged: Boolean(a.is_flagged),
    };
  }

  return {
    id: attempt.id,
    examId: attempt.exam_id,
    examTitle: attempt.exam_title,
    instructions: attempt.exam_instructions,
    durationMinutes: Number(attempt.exam_duration),
    totalMarks: Number(attempt.exam_total_marks),
    negativeMarking: Number(attempt.exam_negative_marking),
    status: attempt.status,
    startedAt: new Date(attempt.started_at).toISOString(),
    expiresAt: new Date(attempt.expires_at).toISOString(),
    isDisqualified: Boolean(attempt.is_disqualified),
    submittedAt: attempt.submitted_at ? new Date(attempt.submitted_at).toISOString() : null,
    remainingSeconds: attempt.status === 'IN_PROGRESS' ? remainingSeconds : 0,
    questions,
    answers,
    score: attempt.score !== null && attempt.score !== undefined ? Number(attempt.score) : null,
  };
}

export async function saveStudentAnswer(
  attemptId: string,
  institutionId: string,
  studentId: string,
  input: SaveAnswerInput
): Promise<StudentSavedAnswer> {
  const pool = getDatabasePool();
  const selectedOptionId = input.selectedOptionId || null;
  const optionId = isValidUuid(selectedOptionId) ? selectedOptionId : null;
  const isFlagged = Boolean(input.isFlagged);

  // Hold the attempt row through the write so submission sees every acknowledged answer.
  const { rows: [answer] } = await pool.query<{
    status: string;
    is_disqualified: boolean;
    expired: boolean;
    question_exists: boolean;
    label: OptionLabel | null;
  }>(
    `WITH locked_attempt AS (
       SELECT id, institution_id, exam_id, status, is_disqualified, expires_at
       FROM exam_attempts
       WHERE id = $1 AND institution_id = $2 AND student_id = $3 AND adaptive_state IS NULL
       FOR SHARE
     ), attempt AS MATERIALIZED (
       SELECT *, expires_at <= clock_timestamp() AS expired FROM locked_attempt
     ), target AS (
       SELECT q.id AS question_id, o.id AS option_id, o.label
       FROM attempt a
       LEFT JOIN questions q ON q.id = $4 AND q.exam_id = a.exam_id AND q.institution_id = a.institution_id
       LEFT JOIN question_options o ON o.id = $5 AND o.question_id = q.id AND o.institution_id = a.institution_id
     ), saved AS (
       INSERT INTO student_answers (
         institution_id, attempt_id, question_id, selected_option_id, selected_label, is_flagged, answered_at
       )
       SELECT a.institution_id, a.id, t.question_id, t.option_id, t.label, $6, NOW()
       FROM attempt a CROSS JOIN target t
       WHERE a.status = 'IN_PROGRESS' AND NOT a.is_disqualified AND NOT a.expired
         AND t.question_id IS NOT NULL AND (NOT $7::boolean OR t.option_id IS NOT NULL)
       ON CONFLICT (attempt_id, question_id) DO UPDATE SET
         selected_option_id = EXCLUDED.selected_option_id,
         selected_label = EXCLUDED.selected_label,
         is_flagged = EXCLUDED.is_flagged,
         answered_at = EXCLUDED.answered_at
     )
     SELECT a.status, a.is_disqualified, a.expired, t.question_id IS NOT NULL AS question_exists, t.label
     FROM attempt a CROSS JOIN target t`,
    [attemptId, institutionId, studentId, isValidUuid(input.questionId) ? input.questionId : null,
      optionId, isFlagged, selectedOptionId !== null],
  );
  if (!answer) throw new ServiceError('Attempt not found.', 404);
  if (answer.status !== 'IN_PROGRESS') {
    throw new ServiceError('Cannot modify answers on a submitted or expired exam.', 403);
  }
  if (answer.is_disqualified) throw new ServiceError('Attempt has been disqualified by invigilator.', 403);
  if (answer.expired) {
    await submitExamAttempt(attemptId, institutionId, studentId);
    throw new ServiceError('Examination time has expired. Exam submitted automatically.', 403);
  }
  if (!answer.question_exists) throw new ServiceError('Invalid question for this exam.', 400);
  if (selectedOptionId && !answer.label) throw new ServiceError('Invalid option for this question.', 400);
  return { questionId: input.questionId, selectedOptionId, selectedLabel: answer.label, isFlagged };
}

// -----------------------------------------------------------------------------
// EVALUATION & SUBMISSION SERVICES (Phase 05)
// -----------------------------------------------------------------------------

export async function submitExamAttempt(
  attemptId: string,
  institutionId: string,
  studentId?: string
): Promise<EvaluationResult> {
  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Lock attempt row
    let lockQuery = `
      SELECT ea.*, e.title AS exam_title, e.total_marks AS exam_total_marks, e.negative_marking, e.adaptive_pool
      FROM exam_attempts ea
      JOIN exams e ON e.id = ea.exam_id
      WHERE ea.id = $1 AND ea.institution_id = $2
      FOR UPDATE OF ea FOR SHARE OF e
    `;
    const params: unknown[] = [attemptId, institutionId];

    if (studentId) {
      lockQuery = `
        SELECT ea.*, e.title AS exam_title, e.total_marks AS exam_total_marks, e.negative_marking, e.adaptive_pool
        FROM exam_attempts ea
        JOIN exams e ON e.id = ea.exam_id
        WHERE ea.id = $1 AND ea.institution_id = $2 AND ea.student_id = $3
        FOR UPDATE OF ea FOR SHARE OF e
      `;
      params.push(studentId);
    }

    const lockRes = await client.query(lockQuery, params);
    if (lockRes.rows.length === 0) {
      throw new ServiceError('Attempt not found.', 404);
    }

    const attempt = lockRes.rows[0];

    if (attempt.adaptive_state) {
      let result = attempt;
      if (attempt.status !== 'SUBMITTED') {
        const { rows: [{ expired }] } = await client.query(
          'SELECT $1::timestamptz <= clock_timestamp() AS expired', [attempt.expires_at],
        );
        result = await finalizeAdaptiveAttempt(client, attemptId, attempt.adaptive_state, expired ? 'expiry' : 'submitted');
      }
      await client.query('COMMIT');
      return adaptiveEvaluation(result, attempt.exam_title, attempt.adaptive_pool.scale);
    }

    // If already submitted, return idempotent result
    if (attempt.status === 'SUBMITTED') {
      await client.query('COMMIT');
      const totalMarks = Number(attempt.total_marks);
      const score = Number(attempt.score);
      const percentage = totalMarks > 0 ? Math.round((score / totalMarks) * 100 * 100) / 100 : 0;

      return {
        attemptId: attempt.id,
        examId: attempt.exam_id,
        examTitle: attempt.exam_title,
        status: 'SUBMITTED',
        score,
        totalMarks,
        percentage,
        correctCount: Number(attempt.correct_count),
        incorrectCount: Number(attempt.incorrect_count),
        unansweredCount: Number(attempt.unanswered_count),
        submittedAt: new Date(attempt.submitted_at).toISOString(),
      };
    }

    // Read the answer key and saved responses together while the attempt is locked.
    const questionsRes = await client.query(
      `SELECT q.marks, qo.id AS correct_option_id, sa.selected_option_id
       FROM questions q
       JOIN question_options qo ON qo.question_id = q.id AND qo.is_correct
       LEFT JOIN student_answers sa
         ON sa.question_id = q.id AND sa.attempt_id = $3 AND sa.institution_id = q.institution_id
       WHERE q.exam_id = $1 AND q.institution_id = $2`,
      [attempt.exam_id, institutionId, attemptId],
    );

    // 4. Compute score deterministically
    const negativeMarking = Number(attempt.negative_marking || 0);
    let totalScore = 0;
    let correctCount = 0;
    let incorrectCount = 0;
    let unansweredCount = 0;

    for (const q of questionsRes.rows) {
      const qMarks = Number(q.marks);
      const selectedOpt = q.selected_option_id;

      if (!selectedOpt) {
        unansweredCount += 1;
      } else if (selectedOpt === q.correct_option_id) {
        correctCount += 1;
        totalScore += qMarks;
      } else {
        incorrectCount += 1;
        totalScore -= negativeMarking;
      }
    }

    // Clamp score to minimum 0 if desired or allow exact
    const finalScore = Math.max(0, Math.round(totalScore * 100) / 100);
    const totalMarks = Number(attempt.exam_total_marks);
    const percentage = totalMarks > 0 ? Math.round((finalScore / totalMarks) * 100 * 100) / 100 : 0;
    const submittedAt = new Date().toISOString();

    // 5. Update attempt record
    await client.query(
      `
      UPDATE exam_attempts
      SET 
        status = 'SUBMITTED',
        submitted_at = $1,
        score = $2,
        total_marks = $3,
        correct_count = $4,
        incorrect_count = $5,
        unanswered_count = $6,
        updated_at = NOW()
      WHERE id = $7
    `,
      [submittedAt, finalScore, totalMarks, correctCount, incorrectCount, unansweredCount, attemptId]
    );

    await client.query('COMMIT');

    return {
      attemptId,
      examId: attempt.exam_id,
      examTitle: attempt.exam_title,
      status: 'SUBMITTED',
      score: finalScore,
      totalMarks,
      percentage,
      correctCount,
      incorrectCount,
      unansweredCount,
      submittedAt,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function adaptiveEvaluation(
  row: { id: string; exam_id: string; submitted_at: Date; correct_count: number; incorrect_count: number;
    unanswered_count: number; adaptive_state: AdaptiveState; is_disqualified: boolean },
  title: string,
  scale: string,
): EvaluationResult {
  return {
    attemptId: row.id, examId: row.exam_id, examTitle: title, status: 'SUBMITTED',
    score: null, totalMarks: null, percentage: null,
    correctCount: row.correct_count, incorrectCount: row.incorrect_count, unansweredCount: row.unanswered_count,
    submittedAt: new Date(row.submitted_at).toISOString(),
    adaptive: { scale, estimate: row.is_disqualified ? null : row.adaptive_state.estimate, stopReason: row.adaptive_state.stopReason },
  };
}

export async function getAttemptResult(
  attemptId: string,
  institutionId: string,
  studentId: string
): Promise<EvaluationResult> {
  const pool = getDatabasePool();

  const res = await pool.query(
    `
    SELECT 
      ea.*,
      e.title AS exam_title, e.adaptive_pool
    FROM exam_attempts ea
    JOIN exams e ON e.id = ea.exam_id
    WHERE ea.id = $1 AND ea.institution_id = $2 AND ea.student_id = $3
  `,
    [attemptId, institutionId, studentId]
  );

  if (res.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  const attempt = res.rows[0];

  if (attempt.status !== 'SUBMITTED') {
    throw new ServiceError('This examination attempt has not been submitted yet.', 400);
  }

  if (attempt.adaptive_state) return adaptiveEvaluation(attempt, attempt.exam_title, attempt.adaptive_pool.scale);

  const score = Number(attempt.score);
  const totalMarks = Number(attempt.total_marks);
  const percentage = totalMarks > 0 ? Math.round((score / totalMarks) * 100 * 100) / 100 : 0;

  return {
    attemptId: attempt.id,
    examId: attempt.exam_id,
    examTitle: attempt.exam_title,
    status: attempt.status,
    score,
    totalMarks,
    percentage,
    correctCount: Number(attempt.correct_count),
    incorrectCount: Number(attempt.incorrect_count),
    unansweredCount: Number(attempt.unanswered_count),
    submittedAt: new Date(attempt.submitted_at).toISOString(),
  };
}

export async function listExamSubmissions(
  examId: string,
  institutionId: string
): Promise<{ examTitle: string; totalMarks: number; submissions: TeacherSubmissionSummary[]; adaptiveScale?: string }> {
  const pool = getDatabasePool();

  const examRes = await pool.query(
    `SELECT title, total_marks, adaptive_pool->>'scale' AS adaptive_scale FROM exams WHERE id = $1 AND institution_id = $2`,
    [examId, institutionId]
  );

  if (examRes.rows.length === 0) {
    throw new ServiceError('Exam not found.', 404);
  }

  const exam = examRes.rows[0];

  const subRes = await pool.query(
    `
    SELECT 
      ea.id AS attempt_id,
      ea.student_id,
      u.name AS student_name,
      u.email AS student_email,
      ea.status,
      ea.started_at,
      ea.submitted_at,
      ea.score,
      ea.total_marks,
      ea.correct_count,
      ea.incorrect_count,
      ea.unanswered_count, ea.adaptive_state, ea.is_disqualified
    FROM exam_attempts ea
    JOIN users u ON u.id = ea.student_id
    WHERE ea.exam_id = $1 AND ea.institution_id = $2
    ORDER BY ea.submitted_at DESC NULLS LAST, ea.started_at DESC
  `,
    [examId, institutionId]
  );

  const submissions: TeacherSubmissionSummary[] = subRes.rows.map((row) => ({
    attemptId: row.attempt_id,
    studentId: row.student_id,
    studentName: row.student_name,
    studentEmail: row.student_email,
    status: row.status,
    startedAt: new Date(row.started_at).toISOString(),
    submittedAt: row.submitted_at ? new Date(row.submitted_at).toISOString() : null,
    score: row.score !== null ? Number(row.score) : null,
    totalMarks: Number(row.total_marks),
    correctCount: Number(row.correct_count),
    incorrectCount: Number(row.incorrect_count),
    unansweredCount: Number(row.unanswered_count),
    ...(row.adaptive_state && { adaptive: {
      scale: exam.adaptive_scale,
      estimate: row.status === 'SUBMITTED' && !row.is_disqualified ? row.adaptive_state.estimate : null,
      stopReason: row.adaptive_state.stopReason,
    } }),
  }));

  return {
    examTitle: exam.title,
    totalMarks: Number(exam.total_marks),
    submissions,
    ...(exam.adaptive_scale && { adaptiveScale: exam.adaptive_scale }),
  };
}

// -----------------------------------------------------------------------------
// RESULTS & ANALYTICS SERVICES (Phase 06)
// -----------------------------------------------------------------------------

export async function getExamAnalytics(
  examId: string,
  institutionId: string
): Promise<ExamAnalyticsSummary> {
  const pool = getDatabasePool();

  // 1. Fetch Exam
  const examRes = await pool.query(
    `SELECT id, title, total_marks, negative_marking, pass_percentage, adaptive_pool IS NOT NULL AS adaptive FROM exams WHERE id = $1 AND institution_id = $2`,
    [examId, institutionId]
  );

  if (examRes.rows.length === 0) {
    throw new ServiceError('Exam not found.', 404);
  }

  const exam = examRes.rows[0];
  if (exam.adaptive) throw new ServiceError('Use the adaptive analytics report for this exam.', 400);
  const totalMarks = Number(exam.total_marks);
  const passPct = exam.pass_percentage !== null ? Number(exam.pass_percentage) : 40.0;
  const passThreshold = (passPct / 100) * totalMarks;

  // 2. Fetch Attempts
  const attemptsRes = await pool.query(
    `
    SELECT 
      id, student_id, status, score, started_at, submitted_at,
      correct_count, incorrect_count, unanswered_count, is_disqualified
    FROM exam_attempts
    WHERE exam_id = $1 AND institution_id = $2
    ORDER BY score DESC NULLS LAST
  `,
    [examId, institutionId]
  );

  const allAttempts = attemptsRes.rows;
  const totalAttempts = allAttempts.length;
  const submittedAttempts = allAttempts.filter((a) => a.status === 'SUBMITTED' && a.score !== null);
  const inProgressAttempts = allAttempts.filter((a) => a.status === 'IN_PROGRESS');
  const completionRate = totalAttempts > 0 ? Math.round((submittedAttempts.length / totalAttempts) * 100 * 10) / 10 : 0;

  const scores = submittedAttempts.map((a) => Number(a.score));

  let averageScore = 0;
  let medianScore = 0;
  let highestScore = 0;
  let lowestScore = 0;
  let standardDeviation = 0;
  let passCount = 0;
  let failCount = 0;
  let passRate = 0;

  if (scores.length > 0) {
    const sum = scores.reduce((acc, s) => acc + s, 0);
    averageScore = Math.round((sum / scores.length) * 100) / 100;
    highestScore = Math.max(...scores);
    lowestScore = Math.min(...scores);

    // Median
    const sorted = [...scores].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    medianScore = sorted.length % 2 !== 0 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100;

    // Standard Deviation
    const variance = scores.reduce((acc, s) => acc + Math.pow(s - averageScore, 2), 0) / scores.length;
    standardDeviation = Math.round(Math.sqrt(variance) * 100) / 100;

    // Pass / Fail
    passCount = scores.filter((s) => s >= passThreshold).length;
    failCount = scores.length - passCount;
    passRate = Math.round((passCount / scores.length) * 100 * 10) / 10;
  }

  // Score distribution bins (0-20%, 20-40%, 40-60%, 60-80%, 80-100%)
  const binsConfig = [
    { range: '0–20%', minPct: 0, maxPct: 20 },
    { range: '21–40%', minPct: 20, maxPct: 40 },
    { range: '41–60%', minPct: 40, maxPct: 60 },
    { range: '61–80%', minPct: 60, maxPct: 80 },
    { range: '81–100%', minPct: 80, maxPct: 100 },
  ];

  const scoreDistribution: ScoreDistributionBin[] = binsConfig.map((bin) => {
    const minVal = (bin.minPct / 100) * totalMarks;
    const maxVal = (bin.maxPct / 100) * totalMarks;

    const count = scores.filter((s) => {
      if (bin.minPct === 0) return s >= 0 && s <= maxVal;
      return s > minVal && s <= maxVal;
    }).length;

    const percentage = scores.length > 0 ? Math.round((count / scores.length) * 100 * 10) / 10 : 0;

    return {
      range: bin.range,
      min: Math.round(minVal * 10) / 10,
      max: Math.round(maxVal * 10) / 10,
      count,
      percentage,
    };
  });

  // 3. Question Item Analysis
  const questionsRes = await pool.query(
    `
    SELECT 
      q.id, q.position, q.text, q.marks, q.subject, q.topic, q.difficulty,
      qo.id AS correct_option_id, qo.label AS correct_label
    FROM questions q
    JOIN question_options qo ON qo.question_id = q.id AND qo.is_correct = TRUE
    WHERE q.exam_id = $1 AND q.institution_id = $2
    ORDER BY q.position ASC
  `,
    [examId, institutionId]
  );

  const questionItemAnalysis: QuestionItemAnalysis[] = [];
  const reliabilityTotals = new Map(submittedAttempts.filter(a => !a.is_disqualified).map(a => [a.id, 0]));
  const reliabilityProportions: number[] = [];
  const subjectMap = new Map<string, { count: number; totalMarks: number; totalAttempts: number; correctCount: number }>();

  if (questionsRes.rows.length > 0 && submittedAttempts.length > 0) {
    const attemptIds = submittedAttempts.map((a) => a.id);

    const answersRes = await pool.query(
      `
      SELECT 
        attempt_id, question_id, selected_option_id, selected_label
      FROM student_answers
      WHERE attempt_id = ANY($1::uuid[])
    `,
      [attemptIds]
    );

    // Group answers by question_id
    const answersByQuestion = new Map<string, typeof answersRes.rows>();
    for (const ans of answersRes.rows) {
      const list = answersByQuestion.get(ans.question_id) || [];
      list.push(ans);
      answersByQuestion.set(ans.question_id, list);
    }

    // Upper 27% and lower 27% attempts for discrimination index
    const sortedAttempts = [...submittedAttempts].sort((a, b) => Number(b.score) - Number(a.score));
    const groupSize = Math.max(1, Math.floor(sortedAttempts.length * 0.27));
    const upperAttempts = new Set(sortedAttempts.slice(0, groupSize).map((a) => a.id));
    const lowerAttempts = new Set(sortedAttempts.slice(-groupSize).map((a) => a.id));

    for (const q of questionsRes.rows) {
      const qAnswers = answersByQuestion.get(q.id) || [];
      let correctCount = 0;
      let incorrectCount = 0;
      let unansweredCount = 0;

      const optDist = { A: 0, B: 0, C: 0, D: 0, unselected: 0 };
      let upperCorrect = 0;
      let lowerCorrect = 0;
      let reliabilityCorrect = 0;

      const answeredAttemptIds = new Set<string>();

      for (const ans of qAnswers) {
        answeredAttemptIds.add(ans.attempt_id);
        const label = ans.selected_label as OptionLabel | null;
        if (label && label in optDist) {
          optDist[label]++;
        } else {
          optDist.unselected++;
        }

        const isCorrect = ans.selected_label === q.correct_label;
        if (isCorrect) {
          correctCount++;
          const candidateTotal = reliabilityTotals.get(ans.attempt_id);
          if (candidateTotal !== undefined) {
            reliabilityCorrect++;
            reliabilityTotals.set(ans.attempt_id, candidateTotal + 1);
          }
          if (upperAttempts.has(ans.attempt_id)) upperCorrect++;
          if (lowerAttempts.has(ans.attempt_id)) lowerCorrect++;
        } else if (ans.selected_label) {
          incorrectCount++;
        } else {
          unansweredCount++;
        }
      }

      // Add missing attempts as unanswered
      const missingCount = submittedAttempts.length - answeredAttemptIds.size;
      unansweredCount += missingCount;
      optDist.unselected += missingCount;

      if (reliabilityTotals.size) reliabilityProportions.push(reliabilityCorrect / reliabilityTotals.size);
      const totalSub = submittedAttempts.length;
      const difficultyIndex = totalSub > 0 ? Math.round((correctCount / totalSub) * 100) / 100 : 0;

      let discriminationIndex = 0;
      if (sortedAttempts.length >= 3) {
        const upperRate = upperCorrect / upperAttempts.size;
        const lowerRate = lowerCorrect / lowerAttempts.size;
        discriminationIndex = Math.round((upperRate - lowerRate) * 100) / 100;
      }

      questionItemAnalysis.push({
        questionId: q.id,
        position: q.position,
        text: q.text,
        marks: Number(q.marks),
        subject: q.subject,
        topic: q.topic,
        difficulty: q.difficulty,
        correctOptionLabel: q.correct_label as OptionLabel,
        totalAttempts: totalSub,
        correctCount,
        incorrectCount,
        unansweredCount,
        difficultyIndex,
        discriminationIndex,
        optionDistribution: optDist,
      });

      // Subject tracking
      const subj = q.subject || 'General';
      const existing = subjectMap.get(subj) || { count: 0, totalMarks: 0, totalAttempts: 0, correctCount: 0 };
      existing.count += 1;
      existing.totalMarks += Number(q.marks);
      existing.totalAttempts += totalSub;
      existing.correctCount += correctCount;
      subjectMap.set(subj, existing);
    }
  } else {
    // If no submissions yet, still return question definitions
    for (const q of questionsRes.rows) {
      questionItemAnalysis.push({
        questionId: q.id,
        position: q.position,
        text: q.text,
        marks: Number(q.marks),
        subject: q.subject,
        topic: q.topic,
        difficulty: q.difficulty,
        correctOptionLabel: q.correct_label as OptionLabel,
        totalAttempts: 0,
        correctCount: 0,
        incorrectCount: 0,
        unansweredCount: 0,
        difficultyIndex: 0,
        discriminationIndex: 0,
        optionDistribution: { A: 0, B: 0, C: 0, D: 0, unselected: 0 },
      });

      const subj = q.subject || 'General';
      const existing = subjectMap.get(subj) || { count: 0, totalMarks: 0, totalAttempts: 0, correctCount: 0 };
      existing.count += 1;
      existing.totalMarks += Number(q.marks);
      subjectMap.set(subj, existing);
    }
  }

  const subjectPerformance: SubjectPerformance[] = Array.from(subjectMap.entries()).map(([subj, data]) => ({
    subject: subj,
    questionCount: data.count,
    totalMarks: Math.round(data.totalMarks * 10) / 10,
    averageAccuracy:
      data.totalAttempts > 0 ? Math.round((data.correctCount / data.totalAttempts) * 100 * 10) / 10 : 0,
  }));

  return {
    examId: exam.id,
    examTitle: exam.title,
    totalMarks,
    passPercentage: passPct,
    totalAttempts,
    submittedAttempts: submittedAttempts.length,
    inProgressAttempts: inProgressAttempts.length,
    completionRate,
    averageScore,
    medianScore,
    highestScore,
    lowestScore,
    standardDeviation,
    passCount,
    failCount,
    passRate,
    scoreDistribution,
    questionItemAnalysis,
    subjectPerformance,
    reliability: {
      method: 'KR-20',
      sampleSize: reliabilityTotals.size,
      value: internalConsistency(questionsRes.rows.length, reliabilityProportions, [...reliabilityTotals.values()]),
    },
  };
}

export async function exportExamResultsCsv(
  examId: string,
  institutionId: string
): Promise<string> {
  const pool = getDatabasePool();

  const adaptive = await getAdaptiveExamReport(pool, examId, institutionId);
  if (adaptive) return adaptiveResultsCsv(adaptive);

  const examRes = await pool.query(
    `SELECT title, total_marks FROM exams WHERE id = $1 AND institution_id = $2`,
    [examId, institutionId]
  );

  if (examRes.rows.length === 0) {
    throw new ServiceError('Exam not found.', 404);
  }

  const exam = examRes.rows[0];
  const totalMarks = Number(exam.total_marks);

  const subRes = await pool.query(
    `
    SELECT 
      ea.id AS attempt_id,
      u.name AS student_name,
      u.email AS student_email,
      ea.status,
      ea.started_at,
      ea.submitted_at,
      ea.score,
      ea.correct_count,
      ea.incorrect_count,
      ea.unanswered_count,
      RANK() OVER (ORDER BY ea.score DESC NULLS LAST) as rank
    FROM exam_attempts ea
    JOIN users u ON u.id = ea.student_id
    WHERE ea.exam_id = $1 AND ea.institution_id = $2
    ORDER BY ea.score DESC NULLS LAST, ea.submitted_at ASC
  `,
    [examId, institutionId]
  );

  const escapeCsv = (val: string | number | null | undefined): string => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'Rank',
    'Student Name',
    'Email',
    'Status',
    'Started At',
    'Submitted At',
    'Duration (Minutes)',
    'Score',
    'Total Marks',
    'Percentage',
    'Correct',
    'Incorrect',
    'Unanswered',
  ];

  const rows = subRes.rows.map((row) => {
    const started = row.started_at ? new Date(row.started_at) : null;
    const submitted = row.submitted_at ? new Date(row.submitted_at) : null;
    let durationMins = '';
    if (started && submitted) {
      durationMins = String(Math.round((submitted.getTime() - started.getTime()) / 60000));
    }

    const score = row.score !== null ? Number(row.score) : null;
    const percentage = score !== null && totalMarks > 0 ? (Math.round((score / totalMarks) * 100 * 10) / 10).toFixed(1) : '';

    return [
      row.status === 'SUBMITTED' ? row.rank : '-',
      row.student_name,
      row.student_email,
      row.status,
      started ? started.toISOString() : '',
      submitted ? submitted.toISOString() : '',
      durationMins,
      score !== null ? score : '',
      totalMarks,
      percentage ? `${percentage}%` : '',
      row.correct_count,
      row.incorrect_count,
      row.unanswered_count,
    ].map(escapeCsv).join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}

export async function listStudentResults(
  studentId: string,
  institutionId: string
): Promise<StudentExamHistoryItem[]> {
  const pool = getDatabasePool();

  const res = await pool.query(
    `
    SELECT 
      ea.id AS attempt_id,
      ea.exam_id,
      e.title AS exam_title,
      ea.status,
      ea.started_at,
      ea.submitted_at,
      ea.score,
      ea.total_marks, ea.is_disqualified, ea.adaptive_state, e.adaptive_pool->>'scale' AS adaptive_scale,
      e.pass_percentage,
      (
        SELECT COUNT(*) + 1 
        FROM exam_attempts ea2 
        WHERE ea2.exam_id = ea.exam_id 
          AND ea2.institution_id = ea.institution_id
          AND ea2.status = 'SUBMITTED'
          AND ea2.score > ea.score
      ) AS rank,
      (
        SELECT COUNT(*) 
        FROM exam_attempts ea3 
        WHERE ea3.exam_id = ea.exam_id 
          AND ea3.institution_id = ea.institution_id
          AND ea3.status = 'SUBMITTED'
      ) AS total_candidates
    FROM exam_attempts ea
    JOIN exams e ON e.id = ea.exam_id
    WHERE ea.student_id = $1 AND ea.institution_id = $2
    ORDER BY ea.submitted_at DESC NULLS LAST, ea.started_at DESC
  `,
    [studentId, institutionId]
  );

  return res.rows.map((row) => {
    const state: AdaptiveState | null = row.adaptive_state;
    const score = row.score !== null ? Number(row.score) : null;
    const totalMarks = Number(row.total_marks);
    const passPercentage = row.pass_percentage !== null ? Number(row.pass_percentage) : 40.0;
    const percentage = score !== null && totalMarks > 0 ? Math.round((score / totalMarks) * 100 * 100) / 100 : null;
    const passed = percentage !== null ? percentage >= passPercentage : null;

    return {
      attemptId: row.attempt_id,
      examId: row.exam_id,
      examTitle: row.exam_title,
      status: row.status,
      startedAt: new Date(row.started_at).toISOString(),
      submittedAt: row.submitted_at ? new Date(row.submitted_at).toISOString() : null,
      score,
      totalMarks,
      percentage,
      rank: !state && row.status === 'SUBMITTED' ? Number(row.rank) : null,
      totalCandidates: Number(row.total_candidates),
      passed,
      ...(state && { adaptive: {
        scale: row.adaptive_scale,
        estimate: row.status === 'SUBMITTED' && !row.is_disqualified ? state.estimate : null,
        stopReason: state.stopReason,
      } }),
    };
  });
}

export async function getStudentAttemptReview(
  attemptId: string,
  institutionId: string,
  studentId: string
): Promise<StudentAttemptReview> {
  const pool = getDatabasePool();

  const attemptRes = await pool.query(
    `
    SELECT 
      ea.id, ea.exam_id, ea.status, ea.submitted_at, ea.score, ea.total_marks, ea.adaptive_state,
      e.title AS exam_title, e.negative_marking
    FROM exam_attempts ea
    JOIN exams e ON e.id = ea.exam_id
    WHERE ea.id = $1 AND ea.institution_id = $2 AND ea.student_id = $3
  `,
    [attemptId, institutionId, studentId]
  );

  if (attemptRes.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  const attempt = attemptRes.rows[0];

  if (attempt.status !== 'SUBMITTED' && attempt.status !== 'EXPIRED') {
    throw new ServiceError('Review is only available after examination submission.', 400);
  }

  if (attempt.adaptive_state) throw new ServiceError('Question review is unavailable for adaptive exams.', 404);

  const score = Number(attempt.score || 0);
  const totalMarks = Number(attempt.total_marks || 0);
  const percentage = totalMarks > 0 ? Math.round((score / totalMarks) * 100 * 100) / 100 : 0;
  const negativeMarking = Number(attempt.negative_marking || 0);

  // Rank and total candidates
  const rankRes = await pool.query(
    `
    SELECT 
      (SELECT COUNT(*) + 1 FROM exam_attempts WHERE exam_id = $1 AND institution_id = $2 AND status = 'SUBMITTED' AND score > $3) AS rank,
      (SELECT COUNT(*) FROM exam_attempts WHERE exam_id = $1 AND institution_id = $2 AND status = 'SUBMITTED') AS total_candidates
  `,
    [attempt.exam_id, institutionId, score]
  );

  const rank = Number(rankRes.rows[0]?.rank || 1);
  const totalCandidates = Number(rankRes.rows[0]?.total_candidates || 1);

  // Fetch all questions and options with is_correct
  const qRes = await pool.query(
    `
    SELECT 
      q.id AS question_id, q.position, q.text, q.marks, q.subject, q.topic,
      qo.id AS option_id, qo.label, qo.text AS option_text, qo.is_correct
    FROM questions q
    JOIN question_options qo ON qo.question_id = q.id
    WHERE q.exam_id = $1 AND q.institution_id = $2
    ORDER BY q.position ASC, qo.label ASC
  `,
    [attempt.exam_id, institutionId]
  );

  // Fetch student saved answers
  const ansRes = await pool.query(
    `
    SELECT question_id, selected_option_id, selected_label
    FROM student_answers
    WHERE attempt_id = $1 AND institution_id = $2
  `,
    [attemptId, institutionId]
  );

  const answerMap = new Map<string, { selectedOptionId: string | null; selectedLabel: OptionLabel | null }>();
  for (const row of ansRes.rows) {
    answerMap.set(row.question_id, {
      selectedOptionId: row.selected_option_id,
      selectedLabel: row.selected_label,
    });
  }

  // Aggregate questions
  const questionsMap = new Map<string, StudentReviewQuestion>();

  for (const row of qRes.rows) {
    if (!questionsMap.has(row.question_id)) {
      const studentAns = answerMap.get(row.question_id);
      questionsMap.set(row.question_id, {
        questionId: row.question_id,
        position: row.position,
        text: row.text,
        marks: Number(row.marks),
        subject: row.subject,
        topic: row.topic,
        options: [],
        selectedOptionId: studentAns?.selectedOptionId || null,
        selectedLabel: (studentAns?.selectedLabel as OptionLabel) || null,
        isCorrect: false,
        marksAwarded: 0,
      });
    }

    const q = questionsMap.get(row.question_id)!;
    q.options.push({
      id: row.option_id,
      label: row.label as OptionLabel,
      text: row.option_text,
      isCorrect: row.is_correct,
    });
  }

  // Determine correctness and marks per question
  for (const q of questionsMap.values()) {
    const correctOption = q.options.find((opt) => opt.isCorrect);
    const isCorrect = Boolean(correctOption && q.selectedOptionId && correctOption.id === q.selectedOptionId);
    q.isCorrect = isCorrect;

    if (isCorrect) {
      q.marksAwarded = q.marks;
    } else if (q.selectedOptionId) {
      q.marksAwarded = -negativeMarking;
    } else {
      q.marksAwarded = 0;
    }
  }

  return {
    attemptId,
    examId: attempt.exam_id,
    examTitle: attempt.exam_title,
    status: attempt.status,
    submittedAt: attempt.submitted_at ? new Date(attempt.submitted_at).toISOString() : new Date().toISOString(),
    score,
    totalMarks,
    percentage,
    rank,
    totalCandidates,
    questions: Array.from(questionsMap.values()),
  };
}

