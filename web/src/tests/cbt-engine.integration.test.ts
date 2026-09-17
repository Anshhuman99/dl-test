import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_STUDENT_A_ID,
  USER_STUDENT_A2_ID,
  USER_STUDENT_B_ID,
  USER_TEACHER_A_ID,
} from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import { createExam, addQuestion, publishExam } from '@/lib/cbt-service';
import { GET as studentListExamsHandler } from '@/app/api/student/exams/route';
import { GET as studentExamOverviewHandler } from '@/app/api/student/exams/[examId]/route';
import { POST as studentStartAttemptHandler } from '@/app/api/student/exams/[examId]/start/route';
import { GET as getAttemptHandler } from '@/app/api/student/attempts/[attemptId]/route';
import { POST as saveAnswerHandler } from '@/app/api/student/attempts/[attemptId]/answers/route';

describe('Phase 04 Acceptance Tests: CBT Engine & Real-Time Test Taking', () => {
  let pool: Pool;
  let studentTokenA: string;
  let studentTokenA2: string;
  let studentTokenB: string;
  let cbtExamId: string;
  let draftExamId: string;

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);
    studentTokenA2 = await createSession(USER_STUDENT_A2_ID, pool);
    studentTokenB = await createSession(USER_STUDENT_B_ID, pool);

    // Create draft exam
    const draft = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Draft Exam For Isolation Test',
      instructions: '',
      durationMinutes: 30,
      totalMarks: 5,
      negativeMarking: 0,
      startsAt: null,
      endsAt: null,
    });
    draftExamId = draft.id;

    // Create and publish dedicated exam for CBT testing
    const created = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Dedicated CBT Engine Test Exam',
      instructions: 'Please answer all questions carefully.',
      durationMinutes: 45,
      totalMarks: 10,
      negativeMarking: 1,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    cbtExamId = created.id;

    await addQuestion(cbtExamId, INSTITUTION_A_ID, {
      text: 'Question 1: What is 2 + 2?',
      marks: 5,
      options: [
        { label: 'A', text: '3', isCorrect: false },
        { label: 'B', text: '4', isCorrect: true },
        { label: 'C', text: '5', isCorrect: false },
        { label: 'D', text: '6', isCorrect: false },
      ],
    });

    await addQuestion(cbtExamId, INSTITUTION_A_ID, {
      text: 'Question 2: What is 3 * 3?',
      marks: 5,
      options: [
        { label: 'A', text: '6', isCorrect: false },
        { label: 'B', text: '9', isCorrect: true },
        { label: 'C', text: '12', isCorrect: false },
        { label: 'D', text: '15', isCorrect: false },
      ],
    });

    await publishExam(cbtExamId, INSTITUTION_A_ID);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  function req(
    method: string,
    token?: string,
    body?: unknown,
    url: string = 'http://localhost:3000/api/student/exams'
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

  it('allows student to list available published exams in their institution', async () => {
    const res = await studentListExamsHandler(req('GET', studentTokenA));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.exams)).toBe(true);

    const publishedIds = body.exams.map((e: { id: string }) => e.id);
    expect(publishedIds).toContain(cbtExamId);
    // Draft exam must NOT appear in student list!
    expect(publishedIds).not.toContain(draftExamId);
  });

  it('enforces institutional isolation: Student B does not see Student A published exams', async () => {
    const resB = await studentListExamsHandler(req('GET', studentTokenB));
    expect(resB.status).toBe(200);
    const bodyB = await resB.json();
    const idsB = bodyB.exams.map((e: { id: string }) => e.id);
    expect(idsB).not.toContain(cbtExamId);
  });

  it('allows student to retrieve exam overview without questions or answers', async () => {
    const res = await studentExamOverviewHandler(req('GET', studentTokenA), {
      params: Promise.resolve({ examId: cbtExamId }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.exam.id).toBe(cbtExamId);
    expect(body.exam.title).toBe('Dedicated CBT Engine Test Exam');
    expect(body.exam.durationMinutes).toBe(45);
    expect(body.exam.questionCount).toBe(2);
    // Overview must NOT leak questions or answer keys
    expect(body.exam.questions).toBeUndefined();
  });

  it('starts an attempt and strictly guarantees answer key (isCorrect) is excluded from options', async () => {
    const startRes = await studentStartAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ examId: cbtExamId }),
    });
    expect(startRes.status).toBe(200);
    const body = await startRes.json();
    const attempt = body.attempt;

    expect(attempt.id).toBeDefined();
    expect(attempt.examId).toBe(cbtExamId);
    expect(attempt.status).toBe('IN_PROGRESS');
    expect(attempt.remainingSeconds).toBeGreaterThan(0);
    expect(attempt.questions.length).toBe(2);

    // SECURITY CHECK: Neither isCorrect nor is_correct must exist in any question option
    for (const q of attempt.questions) {
      for (const opt of q.options) {
        expect(opt.isCorrect).toBeUndefined();
        expect(opt).not.toHaveProperty('is_correct');
      }
    }
  });

  it('allows student to save, update, clear answers and mark for review with persistent reload', async () => {
    // Start attempt for Student A2
    const startRes = await studentStartAttemptHandler(req('POST', studentTokenA2), {
      params: Promise.resolve({ examId: cbtExamId }),
    });
    const attempt = (await startRes.json()).attempt;
    const attemptId = attempt.id;
    const q1 = attempt.questions[0];
    const optionB = q1.options.find((o: { label: string }) => o.label === 'B');

    // 1. Save Answer (Select Option B)
    const saveRes = await saveAnswerHandler(
      req('POST', studentTokenA2, {
        questionId: q1.id,
        selectedOptionId: optionB.id,
        isFlagged: false,
      }),
      { params: Promise.resolve({ attemptId }) }
    );
    expect(saveRes.status).toBe(200);
    const saveBody = await saveRes.json();
    expect(saveBody.answer.selectedOptionId).toBe(optionB.id);
    expect(saveBody.answer.selectedLabel).toBe('B');

    // 2. Mark for review
    const flagRes = await saveAnswerHandler(
      req('POST', studentTokenA2, {
        questionId: q1.id,
        selectedOptionId: optionB.id,
        isFlagged: true,
      }),
      { params: Promise.resolve({ attemptId }) }
    );
    expect(flagRes.status).toBe(200);
    expect((await flagRes.json()).answer.isFlagged).toBe(true);

    // 3. Reload attempt state and verify persistence
    const reloadRes = await getAttemptHandler(req('GET', studentTokenA2), {
      params: Promise.resolve({ attemptId }),
    });
    expect(reloadRes.status).toBe(200);
    const reloaded = (await reloadRes.json()).attempt;
    expect(reloaded.answers[q1.id]).toBeDefined();
    expect(reloaded.answers[q1.id].selectedOptionId).toBe(optionB.id);
    expect(reloaded.answers[q1.id].selectedLabel).toBe('B');
    expect(reloaded.answers[q1.id].isFlagged).toBe(true);

    // 4. Clear answer
    const clearRes = await saveAnswerHandler(
      req('POST', studentTokenA2, {
        questionId: q1.id,
        selectedOptionId: null,
        isFlagged: true,
      }),
      { params: Promise.resolve({ attemptId }) }
    );
    expect(clearRes.status).toBe(200);
    expect((await clearRes.json()).answer.selectedOptionId).toBeNull();
  });

  it('rejects cross-tenant and cross-student attempt tampering (returns 404)', async () => {
    // Attempt belonging to Student A
    const startRes = await studentStartAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ examId: cbtExamId }),
    });
    const attemptId = (await startRes.json()).attempt.id;

    // Student B (different tenant) attempts to GET attempt A -> 404
    const crossGet = await getAttemptHandler(req('GET', studentTokenB), {
      params: Promise.resolve({ attemptId }),
    });
    expect(crossGet.status).toBe(404);

    // Student B attempts to SAVE answer to attempt A -> 404
    const crossSave = await saveAnswerHandler(
      req('POST', studentTokenB, {
        questionId: 'a0000000-0000-0000-0000-000000000202',
        selectedOptionId: 'a0000000-0000-0000-0000-000000000306',
      }),
      { params: Promise.resolve({ attemptId }) }
    );
    expect(crossSave.status).toBe(404);
  });
});
