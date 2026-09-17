import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_TEACHER_A_ID,
  USER_TEACHER_B_ID,
  USER_STUDENT_A_ID,
  USER_ADMIN_A_ID,
} from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import { GET as listExamsHandler, POST as createExamHandler } from '@/app/api/teacher/exams/route';
import {
  GET as getExamHandler,
  PUT as updateExamHandler,
  DELETE as deleteExamHandler,
} from '@/app/api/teacher/exams/[examId]/route';
import { POST as addQuestionHandler } from '@/app/api/teacher/exams/[examId]/questions/route';
import {
  PUT as updateQuestionHandler,
  DELETE as deleteQuestionHandler,
} from '@/app/api/teacher/exams/[examId]/questions/[questionId]/route';
import { POST as reorderQuestionsHandler } from '@/app/api/teacher/exams/[examId]/questions/reorder/route';
import { POST as publishExamHandler } from '@/app/api/teacher/exams/[examId]/publish/route';

describe('Phase 03 Acceptance Tests: Examination Authoring & Security', () => {
  let pool: Pool;
  let teacherTokenA: string;
  let teacherTokenB: string;
  let studentTokenA: string;
  let adminTokenA: string;

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    teacherTokenA = await createSession(USER_TEACHER_A_ID, pool);
    teacherTokenB = await createSession(USER_TEACHER_B_ID, pool);
    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);
    adminTokenA = await createSession(USER_ADMIN_A_ID, pool);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  function req(
    method: string,
    token?: string,
    body?: unknown,
    url: string = 'http://localhost:3000/api/teacher/exams'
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

  function sampleExamInput(overrides: Record<string, unknown> = {}) {
    return {
      title: 'Mathematics Term Examination',
      instructions: 'Answer all multiple choice questions carefully.',
      durationMinutes: 60,
      totalMarks: 20,
      negativeMarking: 1,
      startsAt: new Date(Date.now() + 3600000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
      ...overrides,
    };
  }

  function sampleQuestionInput(overrides: Record<string, unknown> = {}) {
    return {
      text: 'What is 15 multiplied by 4?',
      marks: 10,
      subject: 'Mathematics',
      topic: 'Multiplication',
      difficulty: 'MEDIUM',
      options: [
        { label: 'A', text: '50', isCorrect: false },
        { label: 'B', text: '60', isCorrect: true },
        { label: 'C', text: '55', isCorrect: false },
        { label: 'D', text: '65', isCorrect: false },
      ],
      ...overrides,
    };
  }

  it('R2/AC: allows authorized teacher to create a draft exam', async () => {
    const res = await createExamHandler(req('POST', teacherTokenA, sampleExamInput()));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.exam).toBeDefined();
    expect(body.exam.title).toBe('Mathematics Term Examination');
    expect(body.exam.status).toBe('DRAFT');
    expect(body.exam.institutionId).toBe(INSTITUTION_A_ID);
    expect(body.exam.durationMinutes).toBe(60);
    expect(body.exam.totalMarks).toBe(20);
  });

  it('R2/AC: rejects invalid draft configurations (negative duration or invalid schedule)', async () => {
    const invalidRes1 = await createExamHandler(
      req('POST', teacherTokenA, sampleExamInput({ durationMinutes: 0 }))
    );
    expect(invalidRes1.status).toBe(400);

    const invalidRes2 = await createExamHandler(
      req(
        'POST',
        teacherTokenA,
        sampleExamInput({
          startsAt: new Date(Date.now() + 86400000).toISOString(),
          endsAt: new Date(Date.now() + 3600000).toISOString(),
        })
      )
    );
    expect(invalidRes2.status).toBe(400);
  });

  it('R2/AC: allows teacher to view institution exams and retrieve single exam', async () => {
    const listRes = await listExamsHandler(req('GET', teacherTokenA));
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(Array.isArray(listBody.exams)).toBe(true);
    expect(listBody.exams.length).toBeGreaterThan(0);

    const firstId = listBody.exams[0].id;
    const getRes = await getExamHandler(req('GET', teacherTokenA), {
      params: Promise.resolve({ examId: firstId }),
    });
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.exam.id).toBe(firstId);
    expect(getBody.exam.institutionId).toBe(INSTITUTION_A_ID);
  });

  it('R2/AC: allows teacher to edit draft exam configuration', async () => {
    const createRes = await createExamHandler(req('POST', teacherTokenA, sampleExamInput()));
    const examId = (await createRes.json()).exam.id;

    const updateRes = await updateExamHandler(
      req('PUT', teacherTokenA, sampleExamInput({ title: 'Updated Exam Title', durationMinutes: 90 })),
      { params: Promise.resolve({ examId }) }
    );
    expect(updateRes.status).toBe(200);
    const updated = (await updateRes.json()).exam;
    expect(updated.title).toBe('Updated Exam Title');
    expect(updated.durationMinutes).toBe(90);
  });

  it('R2/AC: allows teacher to add, edit, and remove multiple-choice questions', async () => {
    const createRes = await createExamHandler(
      req('POST', teacherTokenA, sampleExamInput({ totalMarks: 20 }))
    );
    const examId = (await createRes.json()).exam.id;

    // 1. Add question
    const addRes = await addQuestionHandler(req('POST', teacherTokenA, sampleQuestionInput({ marks: 10 })), {
      params: Promise.resolve({ examId }),
    });
    expect(addRes.status).toBe(201);
    const examWithQ = (await addRes.json()).exam;
    expect(examWithQ.questions.length).toBe(1);
    const q1 = examWithQ.questions[0];
    expect(q1.position).toBe(1);
    expect(q1.marks).toBe(10);
    expect(q1.options.length).toBe(4);
    expect(q1.options.find((o: { label: string; isCorrect?: boolean }) => o.label === 'B')?.isCorrect).toBe(true);

    // 2. Edit question
    const editRes = await updateQuestionHandler(
      req(
        'PUT',
        teacherTokenA,
        sampleQuestionInput({
          text: 'Updated question prompt?',
          marks: 10,
          options: [
            { label: 'A', text: '100', isCorrect: true },
            { label: 'B', text: '200', isCorrect: false },
            { label: 'C', text: '300', isCorrect: false },
            { label: 'D', text: '400', isCorrect: false },
          ],
        })
      ),
      { params: Promise.resolve({ examId, questionId: q1.id }) }
    );
    expect(editRes.status).toBe(200);
    const updatedExam = (await editRes.json()).exam;
    expect(updatedExam.questions[0].text).toBe('Updated question prompt?');
    expect(updatedExam.questions[0].options.find((o: { label: string; isCorrect?: boolean }) => o.label === 'A')?.isCorrect).toBe(true);

    // 3. Remove question
    const removeRes = await deleteQuestionHandler(req('DELETE', teacherTokenA), {
      params: Promise.resolve({ examId, questionId: q1.id }),
    });
    expect(removeRes.status).toBe(200);
    const afterRemove = (await removeRes.json()).exam;
    expect(afterRemove.questions.length).toBe(0);
  });

  it('R2/AC: allows teacher to reorder questions with deterministic sequence persistence', async () => {
    const createRes = await createExamHandler(
      req('POST', teacherTokenA, sampleExamInput({ totalMarks: 30 }))
    );
    const examId = (await createRes.json()).exam.id;

    // Add Question 1
    await addQuestionHandler(req('POST', teacherTokenA, sampleQuestionInput({ text: 'Question 1', marks: 10 })), {
      params: Promise.resolve({ examId }),
    });
    // Add Question 2
    await addQuestionHandler(req('POST', teacherTokenA, sampleQuestionInput({ text: 'Question 2', marks: 10 })), {
      params: Promise.resolve({ examId }),
    });
    // Add Question 3
    const res3 = await addQuestionHandler(req('POST', teacherTokenA, sampleQuestionInput({ text: 'Question 3', marks: 10 })), {
      params: Promise.resolve({ examId }),
    });

    const exam = (await res3.json()).exam;
    const [q1, q2, q3] = exam.questions;
    expect(q1.position).toBe(1);
    expect(q2.position).toBe(2);
    expect(q3.position).toBe(3);

    // Reorder: 3, 1, 2
    const reorderRes = await reorderQuestionsHandler(
      req('POST', teacherTokenA, { questionIds: [q3.id, q1.id, q2.id] }),
      { params: Promise.resolve({ examId }) }
    );
    expect(reorderRes.status).toBe(200);

    const reorderedExam = (await reorderRes.json()).exam;
    expect(reorderedExam.questions[0].id).toBe(q3.id);
    expect(reorderedExam.questions[0].position).toBe(1);
    expect(reorderedExam.questions[1].id).toBe(q1.id);
    expect(reorderedExam.questions[1].position).toBe(2);
    expect(reorderedExam.questions[2].id).toBe(q2.id);
    expect(reorderedExam.questions[2].position).toBe(3);
  });

  it('R2/AC: publishing validation rejects exams with mark mismatches or missing fields', async () => {
    const createRes = await createExamHandler(
      req('POST', teacherTokenA, sampleExamInput({ totalMarks: 50, instructions: '' }))
    );
    const examId = (await createRes.json()).exam.id;

    // 1. Missing instructions & questions
    const pubRes1 = await publishExamHandler(req('POST', teacherTokenA), {
      params: Promise.resolve({ examId }),
    });
    expect(pubRes1.status).toBe(400);

    // 2. Add question with only 10 marks when exam requires 50
    await updateExamHandler(req('PUT', teacherTokenA, sampleExamInput({ totalMarks: 50 })), {
      params: Promise.resolve({ examId }),
    });
    await addQuestionHandler(req('POST', teacherTokenA, sampleQuestionInput({ marks: 10 })), {
      params: Promise.resolve({ examId }),
    });

    const pubRes2 = await publishExamHandler(req('POST', teacherTokenA), {
      params: Promise.resolve({ examId }),
    });
    expect(pubRes2.status).toBe(400);
    const pubErr = await pubRes2.json();
    expect(pubErr.error).toContain('does not match');
  });

  it('R2/AC: valid exam transitions cleanly from DRAFT to PUBLISHED and is locked from edits', async () => {
    const createRes = await createExamHandler(
      req('POST', teacherTokenA, sampleExamInput({ totalMarks: 10, negativeMarking: 2 }))
    );
    const examId = (await createRes.json()).exam.id;

    await addQuestionHandler(req('POST', teacherTokenA, sampleQuestionInput({ marks: 10 })), {
      params: Promise.resolve({ examId }),
    });

    const pubRes = await publishExamHandler(req('POST', teacherTokenA), {
      params: Promise.resolve({ examId }),
    });
    expect(pubRes.status).toBe(200);
    const published = (await pubRes.json()).exam;
    expect(published.status).toBe('PUBLISHED');
    expect(published.publishedAt).toBeDefined();

    // Now verify mutations are locked!
    const editRes = await updateExamHandler(
      req('PUT', teacherTokenA, sampleExamInput({ title: 'Modified after publish' })),
      { params: Promise.resolve({ examId }) }
    );
    expect(editRes.status).toBe(400);

    const deleteRes = await deleteExamHandler(req('DELETE', teacherTokenA), {
      params: Promise.resolve({ examId }),
    });
    expect(deleteRes.status).toBe(400);
  });

  it('R4/AC: Institution A teacher cannot view, edit, or publish Institution B exams (404)', async () => {
    // Create exam in Institution B
    const createRes = await createExamHandler(
      req('POST', teacherTokenB, sampleExamInput({ title: 'Beacon Institution Secret Exam' }))
    );
    expect(createRes.status).toBe(201);
    const examBId = (await createRes.json()).exam.id;

    // Teacher A tries to GET Institution B's exam -> 404
    const crossGet = await getExamHandler(req('GET', teacherTokenA), {
      params: Promise.resolve({ examId: examBId }),
    });
    expect(crossGet.status).toBe(404);

    // Teacher A tries to UPDATE Institution B's exam -> 404
    const crossPut = await updateExamHandler(
      req('PUT', teacherTokenA, sampleExamInput({ title: 'Hacked Title' })),
      { params: Promise.resolve({ examId: examBId }) }
    );
    expect(crossPut.status).toBe(404);

    // Teacher A tries to PUBLISH Institution B's exam -> 404
    const crossPub = await publishExamHandler(req('POST', teacherTokenA), {
      params: Promise.resolve({ examId: examBId }),
    });
    expect(crossPub.status).toBe(404);
  });

  it('R4/AC: unauthenticated requests return 401; student accounts return 403', async () => {
    // Unauthenticated
    const unauthRes = await listExamsHandler(req('GET', undefined));
    expect(unauthRes.status).toBe(401);

    // Student attempting authoring route
    const studentRes = await listExamsHandler(req('GET', studentTokenA));
    expect(studentRes.status).toBe(403);

    // Admin can also view exams
    const adminRes = await listExamsHandler(req('GET', adminTokenA));
    expect(adminRes.status).toBe(200);
  });
});
