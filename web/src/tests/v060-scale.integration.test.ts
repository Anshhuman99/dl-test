import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { getRedis } from '../../redis.mjs';
import { addQuestion, createExam, publishExam, saveStudentAnswer, startOrResumeAttempt, submitExamAttempt } from '@/lib/cbt-service';
import { getDatabasePool } from '@/lib/db';
import { initDatabase } from '@/lib/db-schema';
import { checkRateLimit, resetRateLimit } from '@/lib/rate-limit';
import { claimProctoringState } from '@/lib/shared-proctoring-state';

async function waitForLock(pool: Pool, pattern: string) {
  for (let i = 0; i < 50; i++) {
    const { rows: [row] } = await pool.query(
      "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE $1) AS waiting",
      [pattern],
    );
    if (row.waiting) return;
    await sleep(25);
  }
  throw new Error('Expected concurrent request to wait on a PostgreSQL lock.');
}

it('includes an answer ordered before submission and rejects writes after submission', async () => {
  const db = getDatabasePool();
  await initDatabase(db);
  const key = randomUUID();
  const { rows: [tenant] } = await db.query(
    'INSERT INTO institutions (name, slug) VALUES ($1, $2) RETURNING id', ['Scale test', key],
  );

  try {
    const { rows: [teacher, student] } = await db.query(
      `INSERT INTO users (institution_id, email, name, password_hash, role)
       VALUES ($1, $2, 'Teacher', 'unused', 'TEACHER'), ($1, $3, 'Student', 'unused', 'STUDENT') RETURNING id`,
      [tenant.id, `${key}-t@example.test`, `${key}-s@example.test`],
    );
    const exam = await createExam(tenant.id, teacher.id, {
      title: 'Concurrent submission', instructions: 'Choose the correct answer.', durationMinutes: 30, totalMarks: 1,
      negativeMarking: 0, startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    });
    const updatedExam = await addQuestion(exam.id, tenant.id, {
      text: 'Choose A', marks: 1, options: [
        { label: 'A', text: 'A', isCorrect: true }, { label: 'B', text: 'B', isCorrect: false },
        { label: 'C', text: 'C', isCorrect: false }, { label: 'D', text: 'D', isCorrect: false },
      ],
    });
    const [question] = updatedExam.questions;
    await publishExam(exam.id, tenant.id);
    const attempt = await startOrResumeAttempt(exam.id, tenant.id, student.id);
    const { rows: [correct] } = await db.query(
      'SELECT id FROM question_options WHERE question_id = $1 AND is_correct', [question.id],
    );
    const answer = { questionId: question.id, selectedOptionId: correct.id };
    await saveStudentAnswer(attempt.id, tenant.id, student.id, { ...answer, selectedOptionId: null });

    const blocker = await db.connect();
    let write: ReturnType<typeof saveStudentAnswer> | undefined;
    let submit: ReturnType<typeof submitExamAttempt> | undefined;
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT 1 FROM student_answers WHERE attempt_id = $1 FOR UPDATE', [attempt.id]);
      write = saveStudentAnswer(attempt.id, tenant.id, student.id, answer);
      void write.catch(() => {});
      await waitForLock(db, '%WITH locked_attempt AS (%');
      submit = submitExamAttempt(attempt.id, tenant.id, student.id);
      void submit.catch(() => {});
      await waitForLock(db, '%SELECT ea.*, e.title AS exam_title%');
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      await Promise.allSettled([write, submit]);
    }

    expect(await write).toMatchObject(answer);
    expect(await submit).toMatchObject({ score: 1, status: 'SUBMITTED' });
    await expect(saveStudentAnswer(attempt.id, tenant.id, student.id, { ...answer, selectedOptionId: null }))
      .rejects.toMatchObject({ status: 403 });
  } finally {
    await db.query('DELETE FROM institutions WHERE id = $1', [tenant.id]);
  }
});

describe.skipIf(!process.env.REDIS_TEST_URL)('v0.6 Redis coordination', () => {
  async function withRedis(run: () => Promise<void>) {
    const previous = [process.env.REDIS_URL, process.env.REDIS_KEY_PREFIX, process.env.BIOMETRIC_ENCRYPTION_KEY];
    process.env.REDIS_URL = process.env.REDIS_TEST_URL;
    process.env.REDIS_KEY_PREFIX = `test-${randomUUID()}`;
    process.env.BIOMETRIC_ENCRYPTION_KEY = 'ab'.repeat(32);
    const redis = getRedis();
    try {
      if (redis?.status !== 'ready') {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Redis test endpoint did not become ready.')), 1500);
          redis?.once('ready', () => { clearTimeout(timeout); resolve(); });
        });
      }
      await run();
    } finally {
      redis?.disconnect();
      delete (globalThis as Record<string, unknown>).__diTestRedis;
      for (const [index, name] of ['REDIS_URL', 'REDIS_KEY_PREFIX', 'BIOMETRIC_ENCRYPTION_KEY'].entries()) {
        if (previous[index] === undefined) delete process.env[name];
        else process.env[name] = previous[index];
      }
    }
  }

  it('counts parallel requests atomically and resets the shared limit', async () => {
    await withRedis(async () => {
      const results = await Promise.all(Array.from({ length: 30 }, () => checkRateLimit('login', 10, 5000)));
      expect(results.filter(result => result.allowed)).toHaveLength(10);
      await resetRateLimit('login');
      expect(await checkRateLimit('login', 10, 5000)).toMatchObject({ allowed: true, remaining: 9 });
    });
  });

  it('serializes samples and reads encrypted state from the next owner', async () => {
    await withRedis(async () => {
      const claim = () => claimProctoringState<{ lastSample: number }>('webcam', 'attempt', 'tenant', 'student', 1000);
      const first = await claim();
      expect(first?.value).toBeUndefined();
      await expect(claim()).rejects.toMatchObject({ status: 429 });
      await first?.complete({ lastSample: 123 });
      const second = await claim();
      expect(second?.value).toEqual({ lastSample: 123 });
      await second?.complete();
    });
  });
});
