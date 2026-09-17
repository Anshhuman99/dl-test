import { describe, it, expect, beforeAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_STUDENT_A_ID,
  USER_STUDENT_A2_ID,
  USER_STUDENT_B_ID,
  USER_TEACHER_A_ID,
  USER_TEACHER_B_ID,
} from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import { createExam, addQuestion, publishExam } from '@/lib/cbt-service';
import { POST as studentStartAttemptHandler } from '@/app/api/student/exams/[examId]/start/route';
import { POST as saveAnswerHandler } from '@/app/api/student/attempts/[attemptId]/answers/route';
import { POST as submitAttemptHandler } from '@/app/api/student/attempts/[attemptId]/submit/route';
import { GET as getAnalyticsHandler } from '@/app/api/teacher/exams/[examId]/analytics/route';
import { GET as exportCsvHandler } from '@/app/api/teacher/exams/[examId]/export/route';
import { GET as listStudentResultsHandler } from '@/app/api/student/results/route';
import { GET as getStudentReviewHandler } from '@/app/api/student/attempts/[attemptId]/review/route';

describe('Phase 06 Acceptance Tests: Results, Psychometrics & Analytics', () => {
  let pool: Pool;
  let studentTokenA: string;
  let studentTokenA2: string;
  let studentTokenB: string;
  let teacherTokenA: string;
  let teacherTokenB: string;

  let analyticsExamId: string;
  let q1Id: string;
  let q2Id: string;
  let attemptAId: string;
  let attemptA2Id: string;

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);
    studentTokenA2 = await createSession(USER_STUDENT_A2_ID, pool);
    studentTokenB = await createSession(USER_STUDENT_B_ID, pool);
    teacherTokenA = await createSession(USER_TEACHER_A_ID, pool);
    teacherTokenB = await createSession(USER_TEACHER_B_ID, pool);

    // Create and publish a multi-question exam for analytics testing
    const created = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Analytics & Psychometrics Exam',
      instructions: 'Answer all questions.',
      durationMinutes: 60,
      totalMarks: 20,
      negativeMarking: 2,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    analyticsExamId = created.id;

    const q1 = await addQuestion(analyticsExamId, INSTITUTION_A_ID, {
      text: 'Q1: What is the primary language of Next.js?',
      marks: 10,
      subject: 'Computer Science',
      topic: 'Web Development',
      difficulty: 'EASY',
      options: [
        { label: 'A', text: 'Python', isCorrect: false },
        { label: 'B', text: 'TypeScript', isCorrect: true },
        { label: 'C', text: 'C++', isCorrect: false },
        { label: 'D', text: 'Java', isCorrect: false },
      ],
    });
    q1Id = q1.id;

    const q2 = await addQuestion(analyticsExamId, INSTITUTION_A_ID, {
      text: 'Q2: Which SQL constraint enforces uniqueness across columns?',
      marks: 10,
      subject: 'Database Systems',
      topic: 'RDBMS',
      difficulty: 'MEDIUM',
      options: [
        { label: 'A', text: 'CHECK', isCorrect: false },
        { label: 'B', text: 'FOREIGN KEY', isCorrect: false },
        { label: 'C', text: 'UNIQUE', isCorrect: true },
        { label: 'D', text: 'DEFAULT', isCorrect: false },
      ],
    });
    q2Id = q2.id;

    await publishExam(analyticsExamId, INSTITUTION_A_ID);

    // Student A takes the exam and scores 20/20 (both correct)
    const req = (method: string, token: string, body?: unknown, url: string = 'http://localhost:3000/api') => {
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      return new NextRequest(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    };

    const startResA = await studentStartAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ examId: analyticsExamId }),
    });
    const startDataA = await startResA.json();
    attemptAId = startDataA.attempt.id;

    const [candQ1, candQ2] = startDataA.attempt.questions;
    q1Id = candQ1.id;
    q2Id = candQ2.id;

    const optQ1B = candQ1.options.find((o: { label: string; id: string }) => o.label === 'B')!.id;
    const optQ2C = candQ2.options.find((o: { label: string; id: string }) => o.label === 'C')!.id;

    await saveAnswerHandler(
      req('POST', studentTokenA, { questionId: q1Id, selectedOptionId: optQ1B, selectedLabel: 'B' }),
      { params: Promise.resolve({ attemptId: attemptAId }) }
    );

    await saveAnswerHandler(
      req('POST', studentTokenA, { questionId: q2Id, selectedOptionId: optQ2C, selectedLabel: 'C' }),
      { params: Promise.resolve({ attemptId: attemptAId }) }
    );

    // Student A submits
    await submitAttemptHandler(
      req('POST', studentTokenA),
      { params: Promise.resolve({ attemptId: attemptAId }) }
    );

    // Student A2 takes the exam and scores -2 (Q1 incorrect A, Q2 unanswered)
    const startResA2 = await studentStartAttemptHandler(req('POST', studentTokenA2), {
      params: Promise.resolve({ examId: analyticsExamId }),
    });
    const startDataA2 = await startResA2.json();
    attemptA2Id = startDataA2.attempt.id;

    const [candA2Q1] = startDataA2.attempt.questions;
    const optQ1A = candA2Q1.options.find((o: { label: string; id: string }) => o.label === 'A')!.id;
    await saveAnswerHandler(
      req('POST', studentTokenA2, { questionId: q1Id, selectedOptionId: optQ1A, selectedLabel: 'A' }),
      { params: Promise.resolve({ attemptId: attemptA2Id }) }
    );

    // Student A2 submits
    await submitAttemptHandler(
      req('POST', studentTokenA2),
      { params: Promise.resolve({ attemptId: attemptA2Id }) }
    );
  });

  const authReq = (method: string, token: string, body?: unknown, url: string = 'http://localhost:3000/api') => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return new NextRequest(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  };

  describe('1. Exam-Level Aggregate Analytics & Item Analysis', () => {
    it('Teacher A gets comprehensive psychometrics and score distributions', async () => {
      const r = authReq('GET', teacherTokenA, undefined, `http://localhost:3000/api/teacher/exams/${analyticsExamId}/analytics`);
      const res = await getAnalyticsHandler(r, {
        params: Promise.resolve({ examId: analyticsExamId }),
      });
      expect(res.status).toBe(200);

      const data = await res.json();
      const a = data.analytics;

      expect(a.totalAttempts).toBe(2);
      expect(a.submittedAttempts).toBe(2);
      expect(a.completionRate).toBe(100);
      expect(a.highestScore).toBe(20);
      expect(a.lowestScore).toBe(0);
      expect(a.averageScore).toBe(10); // (20 + 0)/2 = 10
      expect(a.passCount).toBe(1); // Student A >= 40% (8 marks)
      expect(a.failCount).toBe(1); // Student A2 < 8 marks
      expect(a.passRate).toBe(50);

      // Score distribution bins
      expect(a.scoreDistribution.length).toBe(5);

      // Question item psychometrics
      expect(a.questionItemAnalysis.length).toBe(2);
      const q1Analysis = a.questionItemAnalysis.find((q: { questionId: string }) => q.questionId === q1Id);
      expect(q1Analysis).toBeDefined();
      expect(q1Analysis.correctCount).toBe(1);
      expect(q1Analysis.incorrectCount).toBe(1);
      expect(q1Analysis.difficultyIndex).toBe(0.5); // 1 out of 2 = 0.5
      expect(q1Analysis.optionDistribution.A).toBe(1);
      expect(q1Analysis.optionDistribution.B).toBe(1);
      expect(q1Analysis.optionDistribution.C).toBe(0);

      // Subject breakdown
      expect(a.subjectPerformance.length).toBe(2);
      const csSubj = a.subjectPerformance.find((s: { subject: string }) => s.subject === 'Computer Science');
      expect(csSubj).toBeDefined();
      expect(csSubj.questionCount).toBe(1);
    });

    it('Teacher B requesting Teacher A analytics returns 404 (multi-tenant isolation)', async () => {
      const r = authReq('GET', teacherTokenB, undefined, `http://localhost:3000/api/teacher/exams/${analyticsExamId}/analytics`);
      const res = await getAnalyticsHandler(r, {
        params: Promise.resolve({ examId: analyticsExamId }),
      });
      expect(res.status).toBe(404);
    });

    it('Student requesting teacher analytics returns 403 Forbidden', async () => {
      const r = authReq('GET', studentTokenA, undefined, `http://localhost:3000/api/teacher/exams/${analyticsExamId}/analytics`);
      const res = await getAnalyticsHandler(r, {
        params: Promise.resolve({ examId: analyticsExamId }),
      });
      expect(res.status).toBe(403);
    });
  });

  describe('2. CSV Roster Export', () => {
    it('Teacher A can download structured CSV results', async () => {
      const r = authReq('GET', teacherTokenA, undefined, `http://localhost:3000/api/teacher/exams/${analyticsExamId}/export`);
      const res = await exportCsvHandler(r, {
        params: Promise.resolve({ examId: analyticsExamId }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toContain('text/csv');
      expect(res.headers.get('Content-Disposition')).toContain('attachment');

      const csvText = await res.text();
      expect(csvText).toContain('Rank,Student Name,Email,Status');
      expect(csvText).toContain('student_a@apex.edu');
      expect(csvText).toContain('student_a2@apex.edu');
      expect(csvText).toContain('20'); // Student A score
    });

    it('Teacher B cannot export Teacher A exam CSV (returns 404)', async () => {
      const r = authReq('GET', teacherTokenB, undefined, `http://localhost:3000/api/teacher/exams/${analyticsExamId}/export`);
      const res = await exportCsvHandler(r, {
        params: Promise.resolve({ examId: analyticsExamId }),
      });
      expect(res.status).toBe(404);
    });
  });

  describe('3. Student Examination History & Scorecard Review', () => {
    it('Student A can list their examination history with rank and status', async () => {
      const r = authReq('GET', studentTokenA, undefined, 'http://localhost:3000/api/student/results');
      const res = await listStudentResultsHandler(r);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.results.length).toBeGreaterThan(0);
      const item = data.results.find((it: { attemptId: string }) => it.attemptId === attemptAId);
      expect(item).toBeDefined();
      expect(item.score).toBe(20);
      expect(item.totalMarks).toBe(20);
      expect(item.percentage).toBe(100);
      expect(item.rank).toBe(1);
      expect(item.passed).toBe(true);
    });

    it('Student A can review their submitted attempt question-by-question', async () => {
      const r = authReq('GET', studentTokenA, undefined, `http://localhost:3000/api/student/attempts/${attemptAId}/review`);
      const res = await getStudentReviewHandler(r, {
        params: Promise.resolve({ attemptId: attemptAId }),
      });
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.review.attemptId).toBe(attemptAId);
      expect(data.review.score).toBe(20);
      expect(data.review.rank).toBe(1);
      expect(data.review.questions.length).toBe(2);

      const reviewQ1 = data.review.questions.find((q: { questionId: string }) => q.questionId === q1Id);
      expect(reviewQ1.isCorrect).toBe(true);
      expect(reviewQ1.selectedLabel).toBe('B');
      expect(reviewQ1.marksAwarded).toBe(10);
      expect(reviewQ1.options.find((o: { label: string; isCorrect: boolean }) => o.label === 'B').isCorrect).toBe(true);
    });

    it('Student B cannot review Student A attempt (returns 404)', async () => {
      const r = authReq('GET', studentTokenB, undefined, `http://localhost:3000/api/student/attempts/${attemptAId}/review`);
      const res = await getStudentReviewHandler(r, {
        params: Promise.resolve({ attemptId: attemptAId }),
      });
      expect(res.status).toBe(404);
    });
  });
});
