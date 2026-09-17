import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_STUDENT_A_ID,
  USER_STUDENT_B_ID,
  USER_TEACHER_A_ID,
  USER_TEACHER_B_ID,
} from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import { createExam, addQuestion, publishExam } from '@/lib/cbt-service';
import { POST as studentStartAttemptHandler } from '@/app/api/student/exams/[examId]/start/route';
import { POST as saveAnswerHandler } from '@/app/api/student/attempts/[attemptId]/answers/route';
import { POST as submitAttemptHandler } from '@/app/api/student/attempts/[attemptId]/submit/route';
import { GET as getAttemptResultHandler } from '@/app/api/student/attempts/[attemptId]/result/route';
import { GET as listSubmissionsHandler } from '@/app/api/teacher/exams/[examId]/submissions/route';

describe('Phase 05 Acceptance Tests: Evaluation, Scoring & Submission Lifecycle', () => {
  let pool: Pool;
  let studentTokenA: string;
  let studentTokenB: string;
  let teacherTokenA: string;
  let teacherTokenB: string;
  let evalExamId: string;

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);
    studentTokenB = await createSession(USER_STUDENT_B_ID, pool);
    teacherTokenA = await createSession(USER_TEACHER_A_ID, pool);
    teacherTokenB = await createSession(USER_TEACHER_B_ID, pool);

    // Create dedicated published exam for evaluation tests
    const created = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Dedicated Evaluation Test Exam',
      instructions: 'Answer both questions.',
      durationMinutes: 45,
      totalMarks: 10,
      negativeMarking: 2,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    evalExamId = created.id;

    await addQuestion(evalExamId, INSTITUTION_A_ID, {
      text: 'Question 1: What is the capital of France?',
      marks: 5,
      options: [
        { label: 'A', text: 'London', isCorrect: false },
        { label: 'B', text: 'Paris', isCorrect: true },
        { label: 'C', text: 'Berlin', isCorrect: false },
        { label: 'D', text: 'Madrid', isCorrect: false },
      ],
    });

    await addQuestion(evalExamId, INSTITUTION_A_ID, {
      text: 'Question 2: What is the boiling point of water at sea level?',
      marks: 5,
      options: [
        { label: 'A', text: '90°C', isCorrect: false },
        { label: 'B', text: '100°C', isCorrect: true },
        { label: 'C', text: '110°C', isCorrect: false },
        { label: 'D', text: '120°C', isCorrect: false },
      ],
    });

    await publishExam(evalExamId, INSTITUTION_A_ID);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  function req(
    method: string,
    token?: string,
    body?: unknown,
    url: string = 'http://localhost:3000/api/student/attempts'
  ): NextRequest {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    return new NextRequest(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  it('evaluates student attempt with deterministic scoring (positive marks and negative deduction)', async () => {
    // Student A starts exam
    const startRes = await studentStartAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ examId: evalExamId }),
    });
    const attempt = (await startRes.json()).attempt;
    const attemptId = attempt.id;

    const [q1, q2] = attempt.questions;

    // Answer Question 1 correctly: Select Option B (Paris, 5 marks)
    const opt1B = q1.options.find((o: { label: string }) => o.label === 'B');
    await saveAnswerHandler(
      req('POST', studentTokenA, {
        questionId: q1.id,
        selectedOptionId: opt1B.id,
      }),
      { params: Promise.resolve({ attemptId }) }
    );

    // Answer Question 2 incorrectly: Select Option A (90°C, correct is 100°C, -2 marks)
    const opt2A = q2.options.find((o: { label: string }) => o.label === 'A');
    await saveAnswerHandler(
      req('POST', studentTokenA, {
        questionId: q2.id,
        selectedOptionId: opt2A.id,
      }),
      { params: Promise.resolve({ attemptId }) }
    );

    // Submit Attempt
    const submitRes = await submitAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ attemptId }),
    });
    expect(submitRes.status).toBe(200);

    const result = (await submitRes.json()).result;
    // Expected: 5 (Q1 correct) - 2 (Q2 wrong) = 3 marks!
    expect(result.status).toBe('SUBMITTED');
    expect(result.score).toBe(3);
    expect(result.totalMarks).toBe(10);
    expect(result.percentage).toBe(30);
    expect(result.correctCount).toBe(1);
    expect(result.incorrectCount).toBe(1);
    expect(result.unansweredCount).toBe(0);
    expect(result.submittedAt).toBeDefined();
  });

  it('locks attempt upon submission and prevents further answer modifications', async () => {
    // Find Student A's attempt which is now SUBMITTED
    const startRes = await studentStartAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ examId: evalExamId }),
    });
    const attemptId = (await startRes.json()).attempt.id;

    // Attempting to modify answer after submission must be rejected (403)
    const modifyRes = await saveAnswerHandler(
      req('POST', studentTokenA, {
        questionId: 'some-question-id',
        selectedOptionId: 'some-option-id',
      }),
      { params: Promise.resolve({ attemptId }) }
    );
    expect(modifyRes.status).toBe(403);
  });

  it('submission is idempotent: repeated submit requests return consistent results', async () => {
    const startRes = await studentStartAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ examId: evalExamId }),
    });
    const attemptId = (await startRes.json()).attempt.id;

    const res2 = await submitAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ attemptId }),
    });
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.result.score).toBe(3);
    expect(body2.result.status).toBe('SUBMITTED');
  });

  it('allows student to fetch their evaluation result and enforces tenant isolation', async () => {
    const startRes = await studentStartAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ examId: evalExamId }),
    });
    const attemptId = (await startRes.json()).attempt.id;

    const res = await getAttemptResultHandler(req('GET', studentTokenA), {
      params: Promise.resolve({ attemptId }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.attemptId).toBe(attemptId);
    expect(body.result.score).toBe(3);

    // Student B cannot access Student A's result (404)
    const crossRes = await getAttemptResultHandler(req('GET', studentTokenB), {
      params: Promise.resolve({ attemptId }),
    });
    expect(crossRes.status).toBe(404);
  });

  it('allows teacher to review candidate submissions for their institution and blocks cross-tenant access', async () => {
    // Teacher A views submissions for evalExamId
    const listRes = await listSubmissionsHandler(req('GET', teacherTokenA), {
      params: Promise.resolve({ examId: evalExamId }),
    });
    expect(listRes.status).toBe(200);
    const body = await listRes.json();
    expect(body.examTitle).toContain('Dedicated Evaluation Test Exam');
    expect(Array.isArray(body.submissions)).toBe(true);
    expect(body.submissions.length).toBeGreaterThan(0);

    const subA = body.submissions.find((s: { studentId: string }) => s.studentId === USER_STUDENT_A_ID);
    expect(subA).toBeDefined();
    expect(subA.score).toBe(3);
    expect(subA.status).toBe('SUBMITTED');

    // Teacher B (different tenant) attempts to view submissions for Exam A -> 404
    const crossList = await listSubmissionsHandler(req('GET', teacherTokenB), {
      params: Promise.resolve({ examId: evalExamId }),
    });
    expect(crossList.status).toBe(404);
  });
});
