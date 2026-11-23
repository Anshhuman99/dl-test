import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_TEACHER_A_ID,
  DEFAULT_PASSWORD,
} from '@/lib/db-schema';
import { createExam, addQuestion, publishExam } from '@/lib/cbt-service';

import { POST as loginHandler } from '@/app/api/auth/login/route';
import { POST as logoutHandler } from '@/app/api/auth/logout/route';
import { GET as meHandler } from '@/app/api/auth/me/route';
import { GET as teacherExamsHandler } from '@/app/api/teacher/exams/route';
import { GET as teacherExamDetailHandler, PUT as teacherUpdateExamHandler, DELETE as teacherDeleteExamHandler } from '@/app/api/teacher/exams/[examId]/route';
import { GET as adminOverviewHandler } from '@/app/api/admin/overview/route';
import { POST as studentStartAttemptHandler } from '@/app/api/student/exams/[examId]/start/route';
import { GET as studentAttemptHandler } from '@/app/api/student/attempts/[attemptId]/route';
import { POST as studentAnswerHandler } from '@/app/api/student/attempts/[attemptId]/answers/route';
import { POST as studentSubmitHandler } from '@/app/api/student/attempts/[attemptId]/submit/route';
import { POST as studentSecurityEventHandler } from '@/app/api/student/attempts/[attemptId]/security-events/route';

interface QuestionOptionDto {
  id: string;
  label: string;
  text: string;
}

interface QuestionDto {
  id: string;
  position: number;
  text: string;
  marks: number;
  options: QuestionOptionDto[];
}

describe('DI Test v0.2 Phase 1: Security & Data Integrity Audit Tests', () => {
  let pool: Pool;
  let teacherAToken: string;
  let teacherBToken: string;
  let studentAToken: string;
  let studentBToken: string;
  let adminAToken: string;
  let securityExamAId: string;

  async function login(email: string, pass: string = DEFAULT_PASSWORD): Promise<string> {
    const req = new Request('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: pass }),
    });
    const res = await loginHandler(req as unknown as NextRequest);
    return res.headers.get('set-cookie')?.match(/di_session=([^;]+)/)?.[1] || '';
  }

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    teacherAToken = await login('teacher_a@apex.edu');
    teacherBToken = await login('teacher_b@beacon.edu');
    studentAToken = await login('student_a@apex.edu');
    studentBToken = await login('student_b@beacon.edu');
    adminAToken = await login('admin_a@apex.edu');

    // Create a dedicated exam in Institution A for clean security testing
    const created = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Security Audit Verification Exam',
      instructions: 'Answer all questions carefully.',
      durationMinutes: 60,
      totalMarks: 10,
      negativeMarking: 2,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    securityExamAId = created.id;

    await addQuestion(securityExamAId, INSTITUTION_A_ID, {
      text: 'Question 1: What is the primary function of an operating system kernel?',
      marks: 5,
      options: [
        { label: 'A', text: 'Hardware abstraction & resource management', isCorrect: true },
        { label: 'B', text: 'Web browsing', isCorrect: false },
        { label: 'C', text: 'Displaying adverts', isCorrect: false },
        { label: 'D', text: 'Compiling JavaScript', isCorrect: false },
      ],
    });

    await addQuestion(securityExamAId, INSTITUTION_A_ID, {
      text: 'Question 2: Which algorithm is asymmetric encryption?',
      marks: 5,
      options: [
        { label: 'A', text: 'AES-256', isCorrect: false },
        { label: 'B', text: 'RSA', isCorrect: true },
        { label: 'C', text: 'DES', isCorrect: false },
        { label: 'D', text: 'RC4', isCorrect: false },
      ],
    });

    await publishExam(securityExamAId, INSTITUTION_A_ID);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  describe('1. Authentication & Session Validation', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const req = new Request('http://localhost:3000/api/auth/me');
      const res = await meHandler(req as unknown as NextRequest);
      expect(res.status).toBe(401);
    });

    it('rejects invalid or forged tokens with 401', async () => {
      const req = new Request('http://localhost:3000/api/auth/me', {
        headers: { Authorization: 'Bearer forged_token_12345' },
      });
      const res = await meHandler(req as unknown as NextRequest);
      expect(res.status).toBe(401);
    });

    it('invalidates sessions immediately upon logout', async () => {
      const tempToken = await login('student_a@apex.edu');
      const logoutReq = new Request('http://localhost:3000/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tempToken}` },
      });
      const logoutRes = await logoutHandler(logoutReq as unknown as NextRequest);
      expect(logoutRes.status).toBe(200);

      const meReq = new Request('http://localhost:3000/api/auth/me', {
        headers: { Authorization: `Bearer ${tempToken}` },
      });
      const meRes = await meHandler(meReq as unknown as NextRequest);
      expect(meRes.status).toBe(401);
    });

    it('never exposes password hashes in session or user endpoints', async () => {
      const req = new Request('http://localhost:3000/api/auth/me', {
        headers: { Authorization: `Bearer ${teacherAToken}` },
      });
      const res = await meHandler(req as unknown as NextRequest);
      const data = await res.json();
      expect(data.user).toBeDefined();
      expect(data.user.password_hash).toBeUndefined();
      expect(data.user.passwordHash).toBeUndefined();
    });
  });

  describe('2. Role-Based Permissions & Privilege Boundaries', () => {
    it('prevents students from accessing teacher exam management routes with 403', async () => {
      const req = new Request('http://localhost:3000/api/teacher/exams', {
        headers: { Authorization: `Bearer ${studentAToken}` },
      });
      const res = await teacherExamsHandler(req as unknown as NextRequest);
      expect(res.status).toBe(403);
    });

    it('prevents students from accessing admin overview routes with 403', async () => {
      const req = new Request('http://localhost:3000/api/admin/overview', {
        headers: { Authorization: `Bearer ${studentAToken}` },
      });
      const res = await adminOverviewHandler(req as unknown as NextRequest);
      expect(res.status).toBe(403);
    });

    it('prevents teachers from accessing admin overview routes with 403', async () => {
      const req = new Request('http://localhost:3000/api/admin/overview', {
        headers: { Authorization: `Bearer ${teacherAToken}` },
      });
      const res = await adminOverviewHandler(req as unknown as NextRequest);
      expect(res.status).toBe(403);
    });

    it('allows admin to access admin overview', async () => {
      const req = new Request('http://localhost:3000/api/admin/overview', {
        headers: { Authorization: `Bearer ${adminAToken}` },
      });
      const res = await adminOverviewHandler(req as unknown as NextRequest);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.institution.id).toBe(INSTITUTION_A_ID);
      expect(data.stats).toBeDefined();
    });
  });

  describe('3. Multi-Tenant Isolation (Institution Scoping)', () => {
    it('prevents Institution B teacher from viewing Institution A exam (returns 404)', async () => {
      const req = new Request(`http://localhost:3000/api/teacher/exams/${securityExamAId}`, {
        headers: { Authorization: `Bearer ${teacherBToken}` },
      });
      const res = await teacherExamDetailHandler(req as unknown as NextRequest, {
        params: Promise.resolve({ examId: securityExamAId }),
      });
      expect(res.status).toBe(404);
    });

    it('prevents Institution B teacher from updating Institution A exam (returns 404)', async () => {
      const req = new Request(`http://localhost:3000/api/teacher/exams/${securityExamAId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${teacherBToken}`,
        },
        body: JSON.stringify({
          title: 'Hacked Title',
          instructions: 'Should fail',
          durationMinutes: 45,
          totalMarks: 10,
          negativeMarking: 0,
        }),
      });
      const res = await teacherUpdateExamHandler(req as unknown as NextRequest, {
        params: Promise.resolve({ examId: securityExamAId }),
      });
      expect(res.status).toBe(404);
    });

    it('prevents Institution B teacher from deleting Institution A exam (returns 404)', async () => {
      const req = new Request(`http://localhost:3000/api/teacher/exams/${securityExamAId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${teacherBToken}` },
      });
      const res = await teacherDeleteExamHandler(req as unknown as NextRequest, {
        params: Promise.resolve({ examId: securityExamAId }),
      });
      expect(res.status).toBe(404);
    });

    it('prevents Institution B student from starting an attempt on Institution A exam (returns 404)', async () => {
      const req = new Request(`http://localhost:3000/api/student/exams/${securityExamAId}/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentBToken}` },
      });
      const res = await studentStartAttemptHandler(req as unknown as NextRequest, {
        params: Promise.resolve({ examId: securityExamAId }),
      });
      expect(res.status).toBe(404);
    });
  });

  describe('4. Answer Key Confidentiality & Authoritative Scoring', () => {
    let attemptId: string;
    let questionsList: QuestionDto[] = [];

    it('does NOT expose is_correct or correct option flags in student attempt payload', async () => {
      const startReq = new Request(`http://localhost:3000/api/student/exams/${securityExamAId}/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentAToken}` },
      });
      const startRes = await studentStartAttemptHandler(startReq as unknown as NextRequest, {
        params: Promise.resolve({ examId: securityExamAId }),
      });
      expect(startRes.status).toBe(200);
      const startData = await startRes.json();
      expect(startData.attempt).toBeDefined();
      attemptId = startData.attempt.id;
      questionsList = startData.attempt.questions as QuestionDto[];
      expect(questionsList.length).toBe(2);

      // Verify questions and options do NOT leak isCorrect or is_correct
      for (const q of questionsList) {
        expect(q.options.length).toBe(4);
        for (const opt of q.options) {
          expect('isCorrect' in opt).toBe(false);
          expect('is_correct' in opt).toBe(false);
        }
      }

      // Verify via GET attempt endpoint
      const getReq = new Request(`http://localhost:3000/api/student/attempts/${attemptId}`, {
        headers: { Authorization: `Bearer ${studentAToken}` },
      });
      const getRes = await studentAttemptHandler(getReq as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(getRes.status).toBe(200);
      const getData = await getRes.json();
      const getQuestions = getData.attempt.questions as QuestionDto[];
      for (const q of getQuestions) {
        for (const opt of q.options) {
          expect('isCorrect' in opt).toBe(false);
          expect('is_correct' in opt).toBe(false);
        }
      }
    });

    it('rejects cross-student attempt viewing (returns 404)', async () => {
      const req = new Request(`http://localhost:3000/api/student/attempts/${attemptId}`, {
        headers: { Authorization: `Bearer ${studentBToken}` },
      });
      const res = await studentAttemptHandler(req as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(res.status).toBe(404);
    });

    it('logs audit security incidents during active attempt', async () => {
      const eventReq = new Request(`http://localhost:3000/api/student/attempts/${attemptId}/security-events`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentAToken}`,
        },
        body: JSON.stringify({
          eventType: 'TAB_BLUR',
          details: { reason: 'user_switched_window' },
        }),
      });
      const eventRes = await studentSecurityEventHandler(eventReq as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(eventRes.status).toBe(200);
      const eventData = await eventRes.json();
      expect(eventData.integrityScore).toBeLessThan(100);

      const dbEvent = await pool.query(
        'SELECT * FROM exam_audit_events WHERE attempt_id = $1 AND event_type = $2',
        [attemptId, 'TAB_BLUR']
      );
      expect(dbEvent.rows.length).toBe(1);
      expect(dbEvent.rows[0].institution_id).toBe(INSTITUTION_A_ID);
    });

    it('calculates score strictly server-side with negative marking and clamps at zero', async () => {
      const q1 = questionsList[0];
      const q2 = questionsList[1];

      // Option B for Q1 is incorrect (Web browsing)
      const q1OptB = q1.options.find((o) => o.label === 'B');
      // Option C for Q2 is incorrect (DES)
      const q2OptC = q2.options.find((o) => o.label === 'C');
      expect(q1OptB).toBeDefined();
      expect(q2OptC).toBeDefined();

      const ansReq1 = new Request(`http://localhost:3000/api/student/attempts/${attemptId}/answers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentAToken}`,
        },
        body: JSON.stringify({ questionId: q1.id, selectedOptionId: q1OptB?.id }),
      });
      const ansRes1 = await studentAnswerHandler(ansReq1 as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(ansRes1.status).toBe(200);

      const ansReq2 = new Request(`http://localhost:3000/api/student/attempts/${attemptId}/answers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentAToken}`,
        },
        body: JSON.stringify({ questionId: q2.id, selectedOptionId: q2OptC?.id }),
      });
      const ansRes2 = await studentAnswerHandler(ansReq2 as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(ansRes2.status).toBe(200);

      // Student attempts to inject client score
      const subReq = new Request(`http://localhost:3000/api/student/attempts/${attemptId}/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentAToken}`,
        },
        body: JSON.stringify({ score: 10, totalMarks: 10, pass: true }),
      });
      const subRes = await studentSubmitHandler(subReq as unknown as NextRequest, {
        params: Promise.resolve({ attemptId }),
      });
      expect(subRes.status).toBe(200);
      const subData = await subRes.json();

      // Negative marks: 0 correct, 2 incorrect (-2 each) = -4, clamped to 0
      expect(subData.result.score).toBe(0);
      expect(subData.result.correctCount).toBe(0);
      expect(subData.result.incorrectCount).toBe(2);
      expect(subData.result.unansweredCount).toBe(0);
    });
  });
});
