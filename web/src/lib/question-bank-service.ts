import { Pool } from 'pg';
import { getDatabasePool } from './db';

export interface BankQuestionOptionInput {
  label: 'A' | 'B' | 'C' | 'D';
  text: string;
  isCorrect: boolean;
}

export interface BankQuestionOptionRecord extends BankQuestionOptionInput {
  id: string;
  questionId: string;
}

export interface BankQuestionInput {
  text: string;
  marks?: number;
  topic?: string | null;
  difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
  options: BankQuestionOptionInput[];
}

export interface BankQuestionRecord {
  id: string;
  institutionId: string;
  bankId: string;
  text: string;
  marks: number;
  topic: string | null;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  createdAt: string;
  updatedAt: string;
  options: BankQuestionOptionRecord[];
}

export interface QuestionBankRecord {
  id: string;
  institutionId: string;
  createdBy: string;
  title: string;
  description: string;
  subject: string;
  questionCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExamTemplateRecord {
  id: string;
  institutionId: string;
  createdBy: string;
  title: string;
  description: string;
  durationMinutes: number;
  totalMarks: number;
  negativeMarking: number;
  passPercentage: number;
  targetDepartment: string | null;
  targetBatch: string | null;
  gradingScale: Record<string, number>;
  templateData: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/**
 * Creates a new Question Bank.
 */
export async function createQuestionBank(
  institutionId: string,
  teacherId: string,
  data: { title: string; description?: string; subject: string },
  poolOverride?: Pool
): Promise<QuestionBankRecord> {
  const pool = poolOverride || getDatabasePool();
  const title = data.title.trim();
  const subject = data.subject.trim();

  if (!title || !subject) {
    throw new Error('Title and Subject are required for question bank');
  }

  const res = await pool.query(
    `INSERT INTO question_banks (institution_id, created_by, title, description, subject)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, institution_id, created_by, title, description, subject, created_at, updated_at`,
    [institutionId, teacherId, title, data.description || '', subject]
  );

  const row = res.rows[0];
  return {
    id: row.id,
    institutionId: row.institution_id,
    createdBy: row.created_by,
    title: row.title,
    description: row.description,
    subject: row.subject,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/**
 * Lists question banks for an institution with optional filtering.
 */
export async function listQuestionBanks(
  institutionId: string,
  filters?: { subject?: string; searchQuery?: string },
  poolOverride?: Pool
): Promise<QuestionBankRecord[]> {
  const pool = poolOverride || getDatabasePool();
  const conditions = ['qb.institution_id = $1'];
  const values: unknown[] = [institutionId];
  let idx = 2;

  if (filters?.subject) {
    conditions.push(`qb.subject ILIKE $${idx++}`);
    values.push(`%${filters.subject}%`);
  }

  if (filters?.searchQuery) {
    conditions.push(`(qb.title ILIKE $${idx} OR qb.description ILIKE $${idx})`);
    values.push(`%${filters.searchQuery}%`);
    idx++;
  }

  const query = `
    SELECT qb.id, qb.institution_id, qb.created_by, qb.title, qb.description, qb.subject,
           qb.created_at, qb.updated_at,
           COUNT(bq.id)::int AS question_count
    FROM question_banks qb
    LEFT JOIN bank_questions bq ON bq.bank_id = qb.id
    WHERE ${conditions.join(' AND ')}
    GROUP BY qb.id
    ORDER BY qb.updated_at DESC
  `;

  const res = await pool.query(query, values);
  return res.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    createdBy: row.created_by,
    title: row.title,
    description: row.description,
    subject: row.subject,
    questionCount: row.question_count,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  }));
}

/**
 * Retrieves a question bank by ID.
 */
export async function getQuestionBank(
  institutionId: string,
  bankId: string,
  poolOverride?: Pool
): Promise<QuestionBankRecord | null> {
  const pool = poolOverride || getDatabasePool();
  const res = await pool.query(
    `SELECT qb.id, qb.institution_id, qb.created_by, qb.title, qb.description, qb.subject,
            qb.created_at, qb.updated_at,
            COUNT(bq.id)::int AS question_count
     FROM question_banks qb
     LEFT JOIN bank_questions bq ON bq.bank_id = qb.id
     WHERE qb.id = $1 AND qb.institution_id = $2
     GROUP BY qb.id`,
    [bankId, institutionId]
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  return {
    id: row.id,
    institutionId: row.institution_id,
    createdBy: row.created_by,
    title: row.title,
    description: row.description,
    subject: row.subject,
    questionCount: row.question_count,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/**
 * Deletes a question bank.
 */
export async function deleteQuestionBank(
  institutionId: string,
  bankId: string,
  poolOverride?: Pool
): Promise<boolean> {
  const pool = poolOverride || getDatabasePool();
  const res = await pool.query(
    `DELETE FROM question_banks WHERE id = $1 AND institution_id = $2 RETURNING id`,
    [bankId, institutionId]
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Adds a question with options into a question bank.
 */
export async function addBankQuestion(
  institutionId: string,
  bankId: string,
  input: BankQuestionInput,
  poolOverride?: Pool
): Promise<BankQuestionRecord> {
  const pool = poolOverride || getDatabasePool();
  const text = input.text.trim();
  if (!text) throw new Error('Question text is required');

  if (!input.options || input.options.length < 2 || input.options.length > 4) {
    throw new Error('Question must have between 2 and 4 options');
  }

  const correctOptions = input.options.filter((o) => o.isCorrect);
  if (correctOptions.length !== 1) {
    throw new Error('Question must have exactly one correct option');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Verify bank exists and belongs to institution
    const bankCheck = await client.query(
      `SELECT id FROM question_banks WHERE id = $1 AND institution_id = $2`,
      [bankId, institutionId]
    );
    if (bankCheck.rows.length === 0) {
      throw new Error('Question bank not found');
    }

    const marks = input.marks && input.marks > 0 ? input.marks : 1;
    const difficulty = input.difficulty || 'MEDIUM';

    const qRes = await client.query(
      `INSERT INTO bank_questions (institution_id, bank_id, text, marks, topic, difficulty)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, institution_id, bank_id, text, marks, topic, difficulty, created_at, updated_at`,
      [institutionId, bankId, text, marks, input.topic || null, difficulty]
    );
    const qRow = qRes.rows[0];

    const insertedOptions: BankQuestionOptionRecord[] = [];
    for (const opt of input.options) {
      const optRes = await client.query(
        `INSERT INTO bank_question_options (institution_id, question_id, label, text, is_correct)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, question_id, label, text, is_correct`,
        [institutionId, qRow.id, opt.label, opt.text.trim(), opt.isCorrect]
      );
      const optRow = optRes.rows[0];
      insertedOptions.push({
        id: optRow.id,
        questionId: optRow.question_id,
        label: optRow.label,
        text: optRow.text,
        isCorrect: optRow.is_correct,
      });
    }

    await client.query('COMMIT');

    return {
      id: qRow.id,
      institutionId: qRow.institution_id,
      bankId: qRow.bank_id,
      text: qRow.text,
      marks: Number(qRow.marks),
      topic: qRow.topic,
      difficulty: qRow.difficulty,
      createdAt: new Date(qRow.created_at).toISOString(),
      updatedAt: new Date(qRow.updated_at).toISOString(),
      options: insertedOptions,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Searches questions in bank by topic, difficulty, keyword, or subject.
 */
export async function searchBankQuestions(
  institutionId: string,
  filters?: {
    bankId?: string;
    subject?: string;
    topic?: string;
    difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
    searchQuery?: string;
    limit?: number;
    offset?: number;
  },
  poolOverride?: Pool
): Promise<{ questions: BankQuestionRecord[]; total: number }> {
  const pool = poolOverride || getDatabasePool();
  const conditions = ['bq.institution_id = $1'];
  const values: unknown[] = [institutionId];
  let idx = 2;

  if (filters?.bankId) {
    conditions.push(`bq.bank_id = $${idx++}`);
    values.push(filters.bankId);
  }

  if (filters?.subject) {
    conditions.push(`qb.subject ILIKE $${idx++}`);
    values.push(`%${filters.subject}%`);
  }

  if (filters?.topic) {
    conditions.push(`bq.topic ILIKE $${idx++}`);
    values.push(`%${filters.topic}%`);
  }

  if (filters?.difficulty) {
    conditions.push(`bq.difficulty = $${idx++}`);
    values.push(filters.difficulty);
  }

  if (filters?.searchQuery) {
    conditions.push(`bq.text ILIKE $${idx++}`);
    values.push(`%${filters.searchQuery}%`);
  }

  const whereClause = conditions.join(' AND ');

  const countRes = await pool.query(
    `SELECT COUNT(bq.id) AS count
     FROM bank_questions bq
     JOIN question_banks qb ON qb.id = bq.bank_id
     WHERE ${whereClause}`,
    values
  );
  const total = parseInt(countRes.rows[0].count, 10);

  const limit = Math.min(Math.max(filters?.limit || 50, 1), 500);
  const offset = Math.max(filters?.offset || 0, 0);

  values.push(limit, offset);
  const qRes = await pool.query(
    `SELECT bq.id, bq.institution_id, bq.bank_id, bq.text, bq.marks, bq.topic, bq.difficulty,
            bq.created_at, bq.updated_at
     FROM bank_questions bq
     JOIN question_banks qb ON qb.id = bq.bank_id
     WHERE ${whereClause}
     ORDER BY bq.created_at DESC
     LIMIT $${idx++} OFFSET $${idx++}`,
    values
  );

  const questionIds = qRes.rows.map((r) => r.id);
  let optionsMap: Record<string, BankQuestionOptionRecord[]> = {};

  if (questionIds.length > 0) {
    const optRes = await pool.query(
      `SELECT id, question_id, label, text, is_correct
       FROM bank_question_options
       WHERE question_id = ANY($1::uuid[])
       ORDER BY label ASC`,
      [questionIds]
    );

    optionsMap = optRes.rows.reduce<Record<string, BankQuestionOptionRecord[]>>((acc, row) => {
      if (!acc[row.question_id]) acc[row.question_id] = [];
      acc[row.question_id].push({
        id: row.id,
        questionId: row.question_id,
        label: row.label,
        text: row.text,
        isCorrect: row.is_correct,
      });
      return acc;
    }, {});
  }

  const questions: BankQuestionRecord[] = qRes.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    bankId: row.bank_id,
    text: row.text,
    marks: Number(row.marks),
    topic: row.topic,
    difficulty: row.difficulty,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    options: optionsMap[row.id] || [],
  }));

  return { questions, total };
}

/**
 * Parses CSV question format:
 * text,marks,topic,difficulty,option_a,option_b,option_c,option_d,correct_option
 */
export function parseQuestionsCSV(csvContent: string): BankQuestionInput[] {
  const lines = csvContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length <= 1) return [];

  const results: BankQuestionInput[] = [];

  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',').map((p) => p.trim().replace(/^["']|["']$/g, ''));
    if (parts.length < 7) continue;

    const text = parts[0];
    const marks = parseFloat(parts[1]) || 1;
    const topic = parts[2] || null;
    const diffRaw = (parts[3] || 'MEDIUM').toUpperCase();
    const difficulty = (['EASY', 'MEDIUM', 'HARD'].includes(diffRaw) ? diffRaw : 'MEDIUM') as 'EASY' | 'MEDIUM' | 'HARD';
    const optA = parts[4];
    const optB = parts[5];
    const optC = parts[6] || '';
    const optD = parts[7] || '';
    const correctOpt = (parts[8] || parts[parts.length - 1] || 'A').toUpperCase().trim();

    const options: BankQuestionOptionInput[] = [
      { label: 'A', text: optA, isCorrect: correctOpt === 'A' },
      { label: 'B', text: optB, isCorrect: correctOpt === 'B' },
    ];

    if (optC) {
      options.push({ label: 'C', text: optC, isCorrect: correctOpt === 'C' });
    }
    if (optD) {
      options.push({ label: 'D', text: optD, isCorrect: correctOpt === 'D' });
    }

    if (!options.some((o) => o.isCorrect)) {
      options[0].isCorrect = true;
    }

    results.push({ text, marks, topic, difficulty, options });
  }

  return results;
}

/**
 * Exports questions from a question bank as CSV.
 */
export async function exportBankQuestionsToCSV(
  institutionId: string,
  bankId: string,
  poolOverride?: Pool
): Promise<string> {
  const { questions } = await searchBankQuestions(
    institutionId,
    { bankId, limit: 1000 },
    poolOverride
  );

  const header = 'text,marks,topic,difficulty,option_a,option_b,option_c,option_d,correct_option';
  const rows = questions.map((q) => {
    const optA = q.options.find((o) => o.label === 'A')?.text || '';
    const optB = q.options.find((o) => o.label === 'B')?.text || '';
    const optC = q.options.find((o) => o.label === 'C')?.text || '';
    const optD = q.options.find((o) => o.label === 'D')?.text || '';
    const correctLabel = q.options.find((o) => o.isCorrect)?.label || 'A';

    const clean = (str: string) => `"${str.replace(/"/g, '""')}"`;
    return [
      clean(q.text),
      q.marks,
      clean(q.topic || ''),
      q.difficulty,
      clean(optA),
      clean(optB),
      clean(optC),
      clean(optD),
      correctLabel,
    ].join(',');
  });

  return [header, ...rows].join('\n');
}

/**
 * Creates an Exam Template.
 */
export async function createExamTemplate(
  institutionId: string,
  teacherId: string,
  data: {
    title: string;
    description?: string;
    durationMinutes?: number;
    totalMarks?: number;
    negativeMarking?: number;
    passPercentage?: number;
    targetDepartment?: string | null;
    targetBatch?: string | null;
    gradingScale?: Record<string, number>;
    templateData?: Record<string, unknown>;
  },
  poolOverride?: Pool
): Promise<ExamTemplateRecord> {
  const pool = poolOverride || getDatabasePool();
  const title = data.title.trim();
  if (!title) throw new Error('Template title is required');

  const duration = data.durationMinutes || 60;
  const totalMarks = data.totalMarks || 100;
  const negativeMarking = data.negativeMarking || 0;
  const passPercentage = data.passPercentage || 40.0;
  const gradingScale = data.gradingScale || { A: 85, B: 70, C: 55, D: 40 };

  const res = await pool.query(
    `INSERT INTO exam_templates (
       institution_id, created_by, title, description, duration_minutes, total_marks,
       negative_marking, pass_percentage, target_department, target_batch, grading_scale, template_data
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id, institution_id, created_by, title, description, duration_minutes, total_marks,
               negative_marking, pass_percentage, target_department, target_batch, grading_scale,
               template_data, created_at, updated_at`,
    [
      institutionId,
      teacherId,
      title,
      data.description || '',
      duration,
      totalMarks,
      negativeMarking,
      passPercentage,
      data.targetDepartment || null,
      data.targetBatch || null,
      JSON.stringify(gradingScale),
      JSON.stringify(data.templateData || {}),
    ]
  );

  const row = res.rows[0];
  return {
    id: row.id,
    institutionId: row.institution_id,
    createdBy: row.created_by,
    title: row.title,
    description: row.description,
    durationMinutes: row.duration_minutes,
    totalMarks: Number(row.total_marks),
    negativeMarking: Number(row.negative_marking),
    passPercentage: Number(row.pass_percentage),
    targetDepartment: row.target_department,
    targetBatch: row.target_batch,
    gradingScale: row.grading_scale,
    templateData: row.template_data,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/**
 * Lists Exam Templates for an institution.
 */
export async function listExamTemplates(
  institutionId: string,
  poolOverride?: Pool
): Promise<ExamTemplateRecord[]> {
  const pool = poolOverride || getDatabasePool();
  const res = await pool.query(
    `SELECT id, institution_id, created_by, title, description, duration_minutes, total_marks,
            negative_marking, pass_percentage, target_department, target_batch, grading_scale,
            template_data, created_at, updated_at
     FROM exam_templates
     WHERE institution_id = $1
     ORDER BY updated_at DESC`,
    [institutionId]
  );

  return res.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    createdBy: row.created_by,
    title: row.title,
    description: row.description,
    durationMinutes: row.duration_minutes,
    totalMarks: Number(row.total_marks),
    negativeMarking: Number(row.negative_marking),
    passPercentage: Number(row.pass_percentage),
    targetDepartment: row.target_department,
    targetBatch: row.target_batch,
    gradingScale: row.grading_scale,
    templateData: row.template_data,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  }));
}

/**
 * Clones an existing Exam into a new Draft Exam, duplicating all questions and options.
 */
export async function cloneExam(
  institutionId: string,
  teacherId: string,
  sourceExamId: string,
  newTitle?: string,
  poolOverride?: Pool
): Promise<{ id: string; title: string; questionCount: number }> {
  const pool = poolOverride || getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Fetch source exam
    const examRes = await client.query(
      `SELECT * FROM exams WHERE id = $1 AND institution_id = $2`,
      [sourceExamId, institutionId]
    );

    if (examRes.rows.length === 0) {
      throw new Error('Source exam not found');
    }

    const src = examRes.rows[0];
    const cloneTitle = newTitle?.trim() || `${src.title} (Copy)`;

    // 2. Insert new Draft exam
    const insertRes = await client.query(
      `INSERT INTO exams (
         institution_id, created_by, title, instructions, duration_minutes, total_marks,
         negative_marking, status, allowed_ip_range, require_fullscreen, require_face_verification,
         max_violations, pass_percentage, max_attempts, target_department, target_batch, grading_scale
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT', $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING id, title`,
      [
        institutionId,
        teacherId,
        cloneTitle,
        src.instructions || '',
        src.duration_minutes,
        src.total_marks,
        src.negative_marking,
        src.allowed_ip_range,
        src.require_fullscreen,
        src.require_face_verification,
        src.max_violations,
        src.pass_percentage,
        src.max_attempts || 1,
        src.target_department,
        src.target_batch,
        src.grading_scale,
      ]
    );

    const newExamId = insertRes.rows[0].id;

    // 3. Fetch questions from source exam
    const qRes = await client.query(
      `SELECT * FROM questions WHERE exam_id = $1 AND institution_id = $2 ORDER BY position ASC`,
      [sourceExamId, institutionId]
    );

    for (const q of qRes.rows) {
      const newQRes = await client.query(
        `INSERT INTO questions (institution_id, exam_id, text, position, marks, subject, topic, difficulty)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [institutionId, newExamId, q.text, q.position, q.marks, q.subject, q.topic, q.difficulty]
      );
      const newQId = newQRes.rows[0].id;

      // Copy options
      const optRes = await client.query(
        `SELECT * FROM question_options WHERE question_id = $1 AND institution_id = $2 ORDER BY label ASC`,
        [q.id, institutionId]
      );

      for (const opt of optRes.rows) {
        await client.query(
          `INSERT INTO question_options (institution_id, question_id, label, text, is_correct)
           VALUES ($1, $2, $3, $4, $5)`,
          [institutionId, newQId, opt.label, opt.text, opt.is_correct]
        );
      }
    }

    await client.query('COMMIT');
    return {
      id: newExamId,
      title: cloneTitle,
      questionCount: qRes.rows.length,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
