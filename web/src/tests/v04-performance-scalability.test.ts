import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { getDatabasePool, closeDatabasePool, getPoolMetrics, getDatabasePoolConfig } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  DEFAULT_PASSWORD,
} from '@/lib/db-schema';
import { hashPassword } from '@/lib/password';
import {
  startOrResumeAttempt,
  saveStudentAnswer,
  submitExamAttempt,
  getExamAnalytics,
} from '@/lib/cbt-service';
import { exportDetailedSubmissionsCSV } from '@/lib/reporting-service';

describe('v0.4 Phase 1: Performance & Scalability Benchmarks', () => {
  let pool: Pool;
  const examId = 'a0000000-0000-0000-0000-000000000102'; // Apex General Science Exam
  const CONCURRENT_STUDENTS = 20;
  const studentIds: string[] = [];
  const attemptIds: string[] = [];

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    // Create 20 synthetic student accounts for concurrency benchmarks
    const pwdHash = await hashPassword(DEFAULT_PASSWORD);
    for (let i = 1; i <= CONCURRENT_STUDENTS; i++) {
      const email = `perf.student.${i}@apex.edu`;
      const res = await pool.query(
        `INSERT INTO users (institution_id, email, name, password_hash, role, department, batch, status)
         VALUES ($1, $2, $3, $4, 'STUDENT', 'SCIENCE', 'BATCH-2026', 'ACTIVE')
         ON CONFLICT (email) DO UPDATE SET status = 'ACTIVE'
         RETURNING id`,
        [INSTITUTION_A_ID, email, `Perf Student ${i}`, pwdHash]
      );
      studentIds.push(res.rows[0].id);
    }

    // Clean up any prior attempts for these test students on this exam
    await pool.query(
      `DELETE FROM exam_attempts WHERE exam_id = $1 AND student_id = ANY($2::uuid[])`,
      [examId, studentIds]
    );
  });

  afterAll(async () => {
    // Clean up test attempts and users
    if (studentIds.length > 0) {
      await pool.query(`DELETE FROM exam_attempts WHERE student_id = ANY($1::uuid[])`, [studentIds]);
      await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [studentIds]);
    }
    await closeDatabasePool();
  });

  it('verifies connection pool configuration and metrics telemetry', () => {
    const config = getDatabasePoolConfig();
    expect(config.max).toBeGreaterThanOrEqual(10);
    expect(config.connectionTimeoutMillis).toBeDefined();
    expect(config.idleTimeoutMillis).toBeDefined();

    const metrics = getPoolMetrics(pool);
    expect(metrics).toBeDefined();
    expect(typeof metrics.totalCount).toBe('number');
    expect(typeof metrics.idleCount).toBe('number');
    expect(typeof metrics.waitingCount).toBe('number');
    expect(metrics.max).toBeGreaterThanOrEqual(10);
  });

  it('benchmarks database query performance with composite indexes', async () => {
    // Benchmark 1: Query exam attempts by composite key (exam_id, student_id, status)
    const t0 = performance.now();
    for (let i = 0; i < 30; i++) {
      await pool.query(
        `SELECT id, status, started_at FROM exam_attempts 
         WHERE exam_id = $1 AND student_id = $2 AND status = 'IN_PROGRESS'`,
        [examId, studentIds[0]]
      );
    }
    const durationAttemptQuery = performance.now() - t0;
    const avgAttemptQueryMs = durationAttemptQuery / 30;
    expect(avgAttemptQueryMs).toBeLessThan(15);

    // Benchmark 2: Query student answers by composite index (attempt_id, question_id)
    const t1 = performance.now();
    for (let i = 0; i < 30; i++) {
      await pool.query(
        `SELECT id, selected_option_id FROM student_answers 
         WHERE attempt_id = $1 AND question_id = $2`,
        ['a0000000-0000-0000-0000-000000000201', 'a0000000-0000-0000-0000-000000000031']
      );
    }
    const durationAnswerQuery = performance.now() - t1;
    const avgAnswerQueryMs = durationAnswerQuery / 30;
    expect(avgAnswerQueryMs).toBeLessThan(15);

    // Benchmark 3: Query audit events with (institution_id, action, created_at DESC)
    const t2 = performance.now();
    for (let i = 0; i < 20; i++) {
      await pool.query(
        `SELECT id, action, created_at FROM admin_audit_logs 
         WHERE institution_id = $1 
         ORDER BY created_at DESC LIMIT 25`,
        [INSTITUTION_A_ID]
      );
    }
    const durationAuditQuery = performance.now() - t2;
    const avgAuditQueryMs = durationAuditQuery / 20;
    expect(avgAuditQueryMs).toBeLessThan(20);
  });

  it('benchmarks concurrent exam attempt start across 20 simultaneous students', async () => {
    const startTime = performance.now();

    // Fire 20 concurrent start attempt requests
    const startPromises = studentIds.map((studentId) =>
      startOrResumeAttempt(examId, INSTITUTION_A_ID, studentId, '192.168.1.100')
    );

    const results = await Promise.all(startPromises);
    const totalDurationMs = performance.now() - startTime;
    const avgLatencyMs = totalDurationMs / CONCURRENT_STUDENTS;

    expect(results).toHaveLength(CONCURRENT_STUDENTS);
    results.forEach((attempt) => {
      expect(attempt.status).toBe('IN_PROGRESS');
      expect(attempt.id).toBeDefined();
      attemptIds.push(attempt.id);
    });

    // Verify all attempt IDs are unique
    const uniqueIds = new Set(attemptIds);
    expect(uniqueIds.size).toBe(CONCURRENT_STUDENTS);

    // Concurrency latency expectations
    expect(totalDurationMs).toBeLessThan(4000);
    expect(avgLatencyMs).toBeLessThan(200);

    // Ensure connection pool did not leak or remain starved
    const poolState = getPoolMetrics(pool);
    expect(poolState.waitingCount).toBe(0);
  });

  it('benchmarks concurrent answer persistence and batch updates', async () => {
    // Get questions for the exam
    const questionsRes = await pool.query(
      `SELECT q.id, qo.id AS option_id 
       FROM questions q 
       JOIN question_options qo ON qo.question_id = q.id 
       WHERE q.exam_id = $1 LIMIT 5`,
      [examId]
    );
    expect(questionsRes.rows.length).toBeGreaterThan(0);
    const firstQ = questionsRes.rows[0];

    const startTime = performance.now();

    // Concurrently persist answers for all 20 candidates
    const answerPromises = attemptIds.map((attemptId, idx) => {
      const studentId = studentIds[idx];
      return saveStudentAnswer(attemptId, INSTITUTION_A_ID, studentId, {
        questionId: firstQ.id,
        selectedOptionId: firstQ.option_id,
      });
    });

    const savedAnswers = await Promise.all(answerPromises);
    const totalDurationMs = performance.now() - startTime;
    const avgLatencyMs = totalDurationMs / CONCURRENT_STUDENTS;

    expect(savedAnswers).toHaveLength(CONCURRENT_STUDENTS);
    savedAnswers.forEach((ans) => {
      expect(ans.questionId).toBe(firstQ.id);
      expect(ans.selectedOptionId).toBe(firstQ.option_id);
    });

    expect(totalDurationMs).toBeLessThan(3000);
    expect(avgLatencyMs).toBeLessThan(150);
  });

  it('benchmarks concurrent exam evaluation and submission', async () => {
    const startTime = performance.now();

    // Concurrently submit all 20 candidate attempts
    const submitPromises = attemptIds.map((attemptId, idx) => {
      const studentId = studentIds[idx];
      return submitExamAttempt(attemptId, INSTITUTION_A_ID, studentId);
    });

    const evaluations = await Promise.all(submitPromises);
    const totalDurationMs = performance.now() - startTime;
    const avgLatencyMs = totalDurationMs / CONCURRENT_STUDENTS;

    expect(evaluations).toHaveLength(CONCURRENT_STUDENTS);
    evaluations.forEach((evalResult) => {
      expect(evalResult.status).toBe('SUBMITTED');
      expect(typeof evalResult.score).toBe('number');
      expect(evalResult.submittedAt).toBeDefined();
    });

    expect(totalDurationMs).toBeLessThan(3500);
    expect(avgLatencyMs).toBeLessThan(175);
  });

  it('benchmarks analytics aggregation and CSV report generation under volume', async () => {
    // Benchmark 1: Analytics psychometrics computation
    const t0 = performance.now();
    const analytics = await getExamAnalytics(examId, INSTITUTION_A_ID);
    const durationAnalyticsMs = performance.now() - t0;

    expect(analytics).toBeDefined();
    expect(analytics.submittedAttempts).toBeGreaterThanOrEqual(CONCURRENT_STUDENTS);
    expect(durationAnalyticsMs).toBeLessThan(300);

    // Benchmark 2: Detailed CSV roster export generation
    const t1 = performance.now();
    const csvExport = await exportDetailedSubmissionsCSV(INSTITUTION_A_ID, examId);
    const durationCsvMs = performance.now() - t1;

    expect(typeof csvExport).toBe('string');
    expect(csvExport).toContain('Student Name,Email,Department,Batch');
    expect(durationCsvMs).toBeLessThan(300);
  });
});
