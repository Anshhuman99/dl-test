import { version } from '../../package.json';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_STUDENT_A_ID,
} from '@/lib/db-schema';
import {
  startOrResumeAttempt,
  saveStudentAnswer,
  submitExamAttempt,
  getAttemptState,
} from '@/lib/cbt-service';
import { withRetry, isRetryableError } from '@/lib/retry';
import { GET as healthHandler } from '@/app/api/health/route';
import { GET as readyHandler } from '@/app/api/health/ready/route';
import { GET as liveHandler } from '@/app/api/health/live/route';

describe('v0.4 Phase 2: Reliability & Recovery', () => {
  let pool: Pool;
  const examId = 'a0000000-0000-0000-0000-000000000102'; // Apex General Science Exam

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    await pool.query(
      `UPDATE users SET department = 'SCIENCE', batch = 'BATCH-2026', status = 'ACTIVE' WHERE id = $1`,
      [USER_STUDENT_A_ID]
    );

    await pool.query(
      `DELETE FROM exam_attempts WHERE exam_id = $1 AND student_id = $2`,
      [examId, USER_STUDENT_A_ID]
    );
  });

  afterAll(async () => {
    try {
      const p = getDatabasePool();
      await p.query(`DELETE FROM users WHERE email = 'recovery.drill.candidate@apex.edu'`);
    } catch {
      // Ignore if pool closed
    }
    await closeDatabasePool();
  });

  describe('Transient Error Resilience & Retry Mechanism', () => {
    it('succeeds immediately without retrying when operation succeeds', async () => {
      let callCount = 0;
      const result = await withRetry(async () => {
        callCount++;
        return 'success';
      }, { maxRetries: 3 });

      expect(result).toBe('success');
      expect(callCount).toBe(1);
    });

    it('retries on retryable PostgreSQL deadlock and connection errors and recovers', async () => {
      let attempts = 0;
      const onRetryCalls: number[] = [];

      const result = await withRetry(async () => {
        attempts++;
        if (attempts < 3) {
          const err = new Error('deadlock detected') as unknown as Record<string, unknown>;
          err.code = '40P01';
          throw err;
        }
        return 'recovered_from_deadlock';
      }, {
        maxRetries: 3,
        baseDelayMs: 10,
        onRetry: (_err, attemptNum) => onRetryCalls.push(attemptNum),
      });

      expect(result).toBe('recovered_from_deadlock');
      expect(attempts).toBe(3);
      expect(onRetryCalls).toEqual([1, 2]);
    });

    it('fails immediately without retrying on non-retryable business/auth errors', async () => {
      let attempts = 0;
      const nonRetryableErr = new Error('Attempt not found');

      await expect(
        withRetry(async () => {
          attempts++;
          throw nonRetryableErr;
        }, { maxRetries: 3, baseDelayMs: 10 })
      ).rejects.toThrow('Attempt not found');

      expect(attempts).toBe(1);
    });

    it('correctly categorizes retryable vs non-retryable errors', () => {
      expect(isRetryableError({ code: '40001' })).toBe(true); // serialization_failure
      expect(isRetryableError({ code: '40P01' })).toBe(true); // deadlock_detected
      expect(isRetryableError({ code: '57P01' })).toBe(true); // admin_shutdown
      expect(isRetryableError(new Error('connect ECONNREFUSED 127.0.0.1:5432'))).toBe(true);
      expect(isRetryableError(new Error('timeout exceeded when trying to connect'))).toBe(true);

      expect(isRetryableError(new Error('User not found'))).toBe(false);
      expect(isRetryableError({ code: '23505' })).toBe(false); // unique_violation
      expect(isRetryableError(null)).toBe(false);
    });
  });

  describe('Health Probes: Readiness & Liveness', () => {
    it('readiness probe /api/health/ready reports HTTP 200 ready when database is available', async () => {
      const res = await readyHandler();
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.status).toBe('ready');
      expect(body.database).toBe('connected');
      expect(body.pool).toBeDefined();
    });

    it('liveness probe /api/health/live reports HTTP 200 alive', async () => {
      const res = await liveHandler();
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.status).toBe('alive');
      expect(body.uptimeSec).toBeGreaterThanOrEqual(0);
      expect(body.timestamp).toBeDefined();
    });

    it('general health route supports query params for liveness and readiness', async () => {
      const reqLive = new NextRequest('http://localhost:3000/api/health?probe=liveness');
      const resLive = await healthHandler(reqLive);
      expect(resLive.status).toBe(200);
      const dataLive = await resLive.json();
      expect(dataLive.probe).toBe('liveness');

      const reqFull = new NextRequest('http://localhost:3000/api/health');
      const resFull = await healthHandler(reqFull);
      expect(resFull.status).toBe(200);
      const dataFull = await resFull.json();
      expect(dataFull.version).toBe(version);
      expect(dataFull.pool.saturationPct).toBeDefined();
    });
  });

  describe('Service Restart & Session/Attempt Recovery Drill', () => {
    it('restores exam attempt state and saved answers across a simulated service restart', async () => {
      // 0. Ensure complete isolation from other concurrent test suites
      await pool.query(`UPDATE exams SET target_department = NULL, target_batch = NULL WHERE id = $1`, [examId]);
      const userRes = await pool.query(
        `INSERT INTO users (institution_id, email, name, password_hash, role, status)
         VALUES ($1, 'recovery.drill.candidate@apex.edu', 'Recovery Candidate', 'hash', 'STUDENT', 'ACTIVE')
         ON CONFLICT (email) DO UPDATE SET department = NULL, batch = NULL, status = 'ACTIVE'
         RETURNING id`,
        [INSTITUTION_A_ID]
      );
      const recoveryStudentId = userRes.rows[0].id;
      await pool.query(`DELETE FROM exam_attempts WHERE exam_id = $1 AND student_id = $2`, [examId, recoveryStudentId]);

      // 1. Candidate starts an attempt
      const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, recoveryStudentId);
      expect(attempt.status).toBe('IN_PROGRESS');

      // Get first question
      const qRes = await pool.query(
        `SELECT q.id, qo.id AS option_id 
         FROM questions q 
         JOIN question_options qo ON qo.question_id = q.id 
         WHERE q.exam_id = $1 LIMIT 1`,
        [examId]
      );
      const q = qRes.rows[0];

      // Save an answer
      await saveStudentAnswer(attempt.id, INSTITUTION_A_ID, recoveryStudentId, {
        questionId: q.id,
        selectedOptionId: q.option_id,
      });

      // 2. Simulate complete service restart (close existing connection pool)
      await closeDatabasePool();

      // 3. Re-acquire pool (simulating newly booted process)
      const freshPool = getDatabasePool();
      expect(freshPool).toBeDefined();

      // 4. Candidate re-requests attempt state upon browser reconnect
      const restoredState = await getAttemptState(attempt.id, INSTITUTION_A_ID, recoveryStudentId);
      expect(restoredState).toBeDefined();
      expect(restoredState.id).toBe(attempt.id);
      expect(restoredState.status).toBe('IN_PROGRESS');
      expect(restoredState.answers[q.id]).toBeDefined();
      expect(restoredState.answers[q.id].selectedOptionId).toBe(q.option_id);

      // 5. Submit attempt successfully
      const evalResult = await submitExamAttempt(attempt.id, INSTITUTION_A_ID, recoveryStudentId);
      expect(evalResult.status).toBe('SUBMITTED');
      expect(evalResult.score).toBeGreaterThanOrEqual(0);

      // 6. Test submission idempotency: Repeated submission returns same evaluation
      const repeatEval = await submitExamAttempt(attempt.id, INSTITUTION_A_ID, recoveryStudentId);
      expect(repeatEval.status).toBe('SUBMITTED');
      expect(repeatEval.score).toBe(evalResult.score);
    });
  });
});
