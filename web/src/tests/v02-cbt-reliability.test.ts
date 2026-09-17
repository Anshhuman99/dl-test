import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_TEACHER_A_ID,
  USER_STUDENT_A_ID,
  DEFAULT_PASSWORD,
} from '@/lib/db-schema';
import {
  createExam,
  addQuestion,
  publishExam,
  submitExamAttempt,
} from '@/lib/cbt-service';
import { verifyAttemptFace } from '@/lib/face-service';

import { POST as loginHandler } from '@/app/api/auth/login/route';
import { POST as studentStartAttemptHandler } from '@/app/api/student/exams/[examId]/start/route';
import { GET as studentAttemptHandler } from '@/app/api/student/attempts/[attemptId]/route';
import { POST as studentAnswerHandler } from '@/app/api/student/attempts/[attemptId]/answers/route';
import { POST as studentSubmitHandler } from '@/app/api/student/attempts/[attemptId]/submit/route';

describe('DI Test v0.2 Phase 2: CBT Reliability Integration Tests', () => {
  let pool: Pool;
  let studentAToken: string;
  let studentA2Token: string;
  let reliabilityExamId: string;
  let q1Id: string;
  let q2Id: string;
  let q1OptAId: string;
  let q1OptBId: string;
  let q2OptAId: string;

  async function login(email: string, pass: string = DEFAULT_PASSWORD): Promise<string> {
    const req = new Request('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: pass }),
    });
    const res = await loginHandler(req as unknown as NextRequest);
    const data = await res.json();
    return data.token;
  }

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    studentAToken = await login('student_a@apex.edu');
    studentA2Token = await login('student_a2@apex.edu');

    // Create a dedicated exam for reliability testing
    const created = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'CBT Reliability Verification Exam',
      instructions: 'Reliability test exam instructions.',
      durationMinutes: 30,
      totalMarks: 20,
      negativeMarking: 1,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    reliabilityExamId = created.id;

    const q1Res = await addQuestion(reliabilityExamId, INSTITUTION_A_ID, {
      text: 'What is the time complexity of binary search on a sorted array?',
      marks: 10,
      options: [
        { label: 'A', text: 'O(log n)', isCorrect: true },
        { label: 'B', text: 'O(n)', isCorrect: false },
        { label: 'C', text: 'O(n log n)', isCorrect: false },
        { label: 'D', text: 'O(1)', isCorrect: false },
      ],
    });
    const q1 = q1Res.questions.find((q) => q.text.includes('binary search'))!;
    q1Id = q1.id;
    q1OptAId = q1.options.find((o) => o.label === 'A')!.id;
    q1OptBId = q1.options.find((o) => o.label === 'B')!.id;

    const q2Res = await addQuestion(reliabilityExamId, INSTITUTION_A_ID, {
      text: 'Which data structure uses LIFO ordering?',
      marks: 10,
      options: [
        { label: 'A', text: 'Stack', isCorrect: true },
        { label: 'B', text: 'Queue', isCorrect: false },
        { label: 'C', text: 'Binary Tree', isCorrect: false },
        { label: 'D', text: 'Heap', isCorrect: false },
      ],
    });
    const q2 = q2Res.questions.find((q) => q.text.includes('LIFO'))!;
    q2Id = q2.id;
    q2OptAId = q2.options.find((o) => o.label === 'A')!.id;

    await publishExam(reliabilityExamId, INSTITUTION_A_ID);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  describe('1. Attempt Start, Resume, and Refresh Lifecycle', () => {
    let attemptId: string;

    it('creates an attempt on start with authoritative expiration time', async () => {
      const startReq = new Request(`http://localhost:3000/api/student/exams/${reliabilityExamId}/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentAToken}` },
      });
      const startRes = await studentStartAttemptHandler(startReq as unknown as NextRequest, {
        params: Promise.resolve({ examId: reliabilityExamId }),
      });
      expect(startRes.status).toBe(200);
      const data = await startRes.json();
      expect(data.attempt).toBeDefined();
      expect(data.attempt.status).toBe('IN_PROGRESS');
      expect(data.attempt.remainingSeconds).toBeGreaterThan(1700);
      expect(data.attempt.remainingSeconds).toBeLessThanOrEqual(1800);
      attemptId = data.attempt.id;
    });

    it('resumes existing attempt on subsequent start calls without duplicating attempts', async () => {
      const resumeReq = new Request(`http://localhost:3000/api/student/exams/${reliabilityExamId}/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentAToken}` },
      });
      const resumeRes = await studentStartAttemptHandler(resumeReq as unknown as NextRequest, {
        params: Promise.resolve({ examId: reliabilityExamId }),
      });
      expect(resumeRes.status).toBe(200);
      const data = await resumeRes.json();
      expect(data.attempt.id).toBe(attemptId);
      expect(data.attempt.status).toBe('IN_PROGRESS');

      // Verify only 1 attempt exists in DB for student on this exam
      const countRes = await pool.query(
        'SELECT COUNT(*)::int AS count FROM exam_attempts WHERE exam_id = $1 AND student_id = $2',
        [reliabilityExamId, USER_STUDENT_A_ID]
      );
      expect(countRes.rows[0].count).toBe(1);
    });

    it('retains all saved answers on simulated browser refresh', async () => {
      // Save an answer for Q1
      const ansReq = new Request(`http://localhost:3000/api/student/attempts/${attemptId}/answers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentAToken}`,
        },
        body: JSON.stringify({ questionId: q1Id, selectedOptionId: q1OptAId, isFlagged: true }),
      });
      const ansRes = await studentAnswerHandler(ansReq as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(ansRes.status).toBe(200);

      // Simulate browser refresh via GET /api/student/attempts/[attemptId]
      const refreshReq = new Request(`http://localhost:3000/api/student/attempts/${attemptId}`, {
        headers: { Authorization: `Bearer ${studentAToken}` },
      });
      const refreshRes = await studentAttemptHandler(refreshReq as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(refreshRes.status).toBe(200);
      const refreshData = await refreshRes.json();
      expect(refreshData.attempt.answers[q1Id]).toBeDefined();
      expect(refreshData.attempt.answers[q1Id].selectedOptionId).toBe(q1OptAId);
      expect(refreshData.attempt.answers[q1Id].selectedLabel).toBe('A');
      expect(refreshData.attempt.answers[q1Id].isFlagged).toBe(true);
    });
  });

  describe('2. Answer Modification, Persistence, and Clearing', () => {
    it('allows changing selected option and clearing selected response', async () => {
      // Get student A attempt
      const attemptRes = await pool.query(
        'SELECT id FROM exam_attempts WHERE exam_id = $1 AND student_id = $2',
        [reliabilityExamId, USER_STUDENT_A_ID]
      );
      const attemptId = attemptRes.rows[0].id;

      // Change answer from Opt A to Opt B
      const changeReq = new Request(`http://localhost:3000/api/student/attempts/${attemptId}/answers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentAToken}`,
        },
        body: JSON.stringify({ questionId: q1Id, selectedOptionId: q1OptBId, isFlagged: false }),
      });
      const changeRes = await studentAnswerHandler(changeReq as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(changeRes.status).toBe(200);
      const changeData = await changeRes.json();
      expect(changeData.answer.selectedOptionId).toBe(q1OptBId);
      expect(changeData.answer.selectedLabel).toBe('B');

      // Clear response
      const clearReq = new Request(`http://localhost:3000/api/student/attempts/${attemptId}/answers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentAToken}`,
        },
        body: JSON.stringify({ questionId: q1Id, selectedOptionId: null, isFlagged: false }),
      });
      const clearRes = await studentAnswerHandler(clearReq as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(clearRes.status).toBe(200);
      const clearData = await clearRes.json();
      expect(clearData.answer.selectedOptionId).toBeNull();
      expect(clearData.answer.selectedLabel).toBeNull();
    });
  });

  describe('3. Server-Authoritative Timer & Expiration Enforcement', () => {
    it('rejects answer submissions and auto-submits when time has expired', async () => {
      // Create student A2 attempt
      const startReq = new Request(`http://localhost:3000/api/student/exams/${reliabilityExamId}/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentA2Token}` },
      });
      const startRes = await studentStartAttemptHandler(startReq as unknown as NextRequest, {
        params: Promise.resolve({ examId: reliabilityExamId }),
      });
      expect(startRes.status).toBe(200);
      const startData = await startRes.json();
      const attemptId = startData.attempt.id;

      // Force expires_at to 10 seconds in the past in DB to simulate expired timer
      await pool.query(
        `UPDATE exam_attempts SET expires_at = NOW() - INTERVAL '10 seconds' WHERE id = $1`,
        [attemptId]
      );

      // Attempt to save an answer after expiry
      const lateAnsReq = new Request(`http://localhost:3000/api/student/attempts/${attemptId}/answers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentA2Token}`,
        },
        body: JSON.stringify({ questionId: q2Id, selectedOptionId: q2OptAId }),
      });
      const lateAnsRes = await studentAnswerHandler(lateAnsReq as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });

      // Must be rejected with 403
      expect(lateAnsRes.status).toBe(403);
      const lateData = await lateAnsRes.json();
      expect(lateData.error).toContain('expired');

      // Verify attempt is now auto-submitted in the database
      const dbCheck = await pool.query('SELECT status FROM exam_attempts WHERE id = $1', [attemptId]);
      expect(dbCheck.rows[0].status).toBe('SUBMITTED');
    });
  });

  describe('4. Concurrent & Duplicate Submission Prevention (Idempotency)', () => {
    it('handles concurrent submission requests atomically without race conditions', async () => {
      // Re-use student A attempt
      const attemptRes = await pool.query(
        'SELECT id FROM exam_attempts WHERE exam_id = $1 AND student_id = $2',
        [reliabilityExamId, USER_STUDENT_A_ID]
      );
      const attemptId = attemptRes.rows[0].id;

      // Save valid answers for Q1 (O(log n)) and Q2 (Stack)
      await pool.query(
        `UPDATE exam_attempts SET status = 'IN_PROGRESS', expires_at = NOW() + INTERVAL '30 minutes' WHERE id = $1`,
        [attemptId]
      );

      await pool.query(
        `INSERT INTO student_answers (institution_id, attempt_id, question_id, selected_option_id, selected_label)
         VALUES ($1, $2, $3, $4, 'A'), ($1, $2, $5, $6, 'A')
         ON CONFLICT (attempt_id, question_id) DO UPDATE SET selected_option_id = EXCLUDED.selected_option_id`,
        [INSTITUTION_A_ID, attemptId, q1Id, q1OptAId, q2Id, q2OptAId]
      );

      // Fire 5 concurrent submission requests simultaneously
      const submitPromises = Array.from({ length: 5 }, () =>
        submitExamAttempt(attemptId, INSTITUTION_A_ID, USER_STUDENT_A_ID)
      );

      const results = await Promise.all(submitPromises);

      // All 5 must succeed with identical evaluation scores
      for (const res of results) {
        expect(res.status).toBe('SUBMITTED');
        expect(res.score).toBe(20);
        expect(res.correctCount).toBe(2);
        expect(res.incorrectCount).toBe(0);
        expect(res.unansweredCount).toBe(0);
        expect(res.percentage).toBe(100);
      }

      // Re-invoking HTTP submit endpoint after submission also returns idempotent result
      const repeatReq = new Request(`http://localhost:3000/api/student/attempts/${attemptId}/submit`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentAToken}` },
      });
      const repeatRes = await studentSubmitHandler(repeatReq as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(repeatRes.status).toBe(200);
      const repeatData = await repeatRes.json();
      expect(repeatData.result.score).toBe(20);
      expect(repeatData.result.status).toBe('SUBMITTED');
    });
  });

  describe('5. Face Verification Resilience & Graceful Error Handling', () => {
    it('gracefully handles missing or non-matching face without crashing the attempt', async () => {
      // Re-use student A attempt (or reset status)
      const attemptRes = await pool.query(
        'SELECT id FROM exam_attempts WHERE exam_id = $1 AND student_id = $2',
        [reliabilityExamId, USER_STUDENT_A_ID]
      );
      const attemptId = attemptRes.rows[0].id;

      // Reset to IN_PROGRESS for verification test
      await pool.query(`UPDATE exam_attempts SET status = 'IN_PROGRESS' WHERE id = $1`, [attemptId]);

      // Enroll a valid baseline profile for student A
      const validDummyPhoto = Buffer.from(range(256).concat(range(256))).toString('base64');
      await pool.query(
        `INSERT INTO student_face_profiles (institution_id, user_id, photo_data, status)
         VALUES ($1, $2, $3, 'ACTIVE')
         ON CONFLICT (user_id) DO UPDATE SET photo_data = EXCLUDED.photo_data`,
        [INSTITUTION_A_ID, USER_STUDENT_A_ID, validDummyPhoto]
      );

      // Test a non-matching snapshot (concentrated in low byte bins 0 and 1, producing ~35% similarity)
      const mismatchBytes: number[] = [];
      for (let i = 0; i < 256; i++) {
        mismatchBytes.push(i % 32); // only values 0..31
      }
      const nonMatchingSnapshot = Buffer.from(mismatchBytes).toString('base64');
      const verifyRes = await verifyAttemptFace(
        attemptId,
        INSTITUTION_A_ID,
        USER_STUDENT_A_ID,
        nonMatchingSnapshot,
        'PERIODIC'
      );

      expect(verifyRes).toBeDefined();
      expect(verifyRes.isVerified).toBe(false);
      expect(['MISMATCH', 'NO_FACE']).toContain(verifyRes.status);

      // Verify that record was persisted in face_verifications without breaking the attempt
      const dbVerify = await pool.query(
        'SELECT * FROM face_verifications WHERE attempt_id = $1 ORDER BY verified_at DESC LIMIT 1',
        [attemptId]
      );
      expect(dbVerify.rows.length).toBe(1);
      expect(dbVerify.rows[0].is_verified).toBe(false);

      // Verify attempt remains intact in progress
      const checkAttempt = await pool.query('SELECT status FROM exam_attempts WHERE id = $1', [attemptId]);
      expect(checkAttempt.rows[0].status).toBe('IN_PROGRESS');
    });
  });
});

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}
