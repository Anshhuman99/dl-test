import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_TEACHER_A_ID,
  USER_STUDENT_A_ID,
  USER_STUDENT_A2_ID,
} from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import { createExam, addQuestion, publishExam } from '@/lib/cbt-service';
import { GET as getHistoryHandler } from '@/app/api/student/history/route';
import { GET as getReportHandler } from '@/app/api/teacher/exams/[examId]/report/route';
import { GET as exportDetailedHandler } from '@/app/api/teacher/exams/[examId]/detailed-export/route';
import { computeLetterGrade } from '@/lib/reporting-service';

describe('v0.3 Phase 4: Results & Reporting', () => {
  let pool: Pool;
  let teacherTokenA: string;
  let studentTokenA: string;
  let publishedExamId: string;

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    teacherTokenA = await createSession(USER_TEACHER_A_ID, pool);
    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);

    // Setup student cohorts
    await pool.query(
      `UPDATE users SET department = 'PHYSICS', batch = 'BATCH-2026' WHERE id = $1`,
      [USER_STUDENT_A_ID]
    );
    await pool.query(
      `UPDATE users SET department = 'CHEMISTRY', batch = 'BATCH-2026' WHERE id = $1`,
      [USER_STUDENT_A2_ID]
    );

    // Create an isolated exam for this test suite
    const createdExam = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Reporting Analytics Isolated Exam',
      instructions: 'For results and reporting analytics evaluation',
      durationMinutes: 30,
      totalMarks: 10,
      negativeMarking: 0,
      startsAt: new Date(Date.now() - 3600000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    publishedExamId = createdExam.id;

    await addQuestion(publishedExamId, INSTITUTION_A_ID, {
      text: 'Question 1',
      marks: 5,
      options: [
        { label: 'A', text: 'Correct', isCorrect: true },
        { label: 'B', text: 'Wrong', isCorrect: false },
        { label: 'C', text: 'Wrong', isCorrect: false },
        { label: 'D', text: 'Wrong', isCorrect: false },
      ],
    });
    await addQuestion(publishedExamId, INSTITUTION_A_ID, {
      text: 'Question 2',
      marks: 5,
      options: [
        { label: 'A', text: 'Correct', isCorrect: true },
        { label: 'B', text: 'Wrong', isCorrect: false },
        { label: 'C', text: 'Wrong', isCorrect: false },
        { label: 'D', text: 'Wrong', isCorrect: false },
      ],
    });
    await publishExam(publishedExamId, INSTITUTION_A_ID);

    // Seed completed exam attempts for both students to evaluate reports
    // Student A: 10/10 (100%) -> Grade A
    await pool.query(
      `INSERT INTO exam_attempts (
         institution_id, exam_id, student_id, status, started_at, expires_at, submitted_at,
         score, total_marks, correct_count, incorrect_count, unanswered_count, integrity_score
       ) VALUES ($1, $2, $3, 'SUBMITTED', NOW() - INTERVAL '1 hour', NOW(), NOW(), 10, 10, 2, 0, 0, 100.0)
       ON CONFLICT (exam_id, student_id) DO UPDATE SET score = 10, status = 'SUBMITTED', correct_count = 2`,
      [INSTITUTION_A_ID, publishedExamId, USER_STUDENT_A_ID]
    );

    // Student A2: 5/10 (50%) -> Grade D
    await pool.query(
      `INSERT INTO exam_attempts (
         institution_id, exam_id, student_id, status, started_at, expires_at, submitted_at,
         score, total_marks, correct_count, incorrect_count, unanswered_count, integrity_score
       ) VALUES ($1, $2, $3, 'SUBMITTED', NOW() - INTERVAL '1 hour', NOW(), NOW(), 5, 10, 1, 1, 0, 95.0)
       ON CONFLICT (exam_id, student_id) DO UPDATE SET score = 5, status = 'SUBMITTED', correct_count = 1`,
      [INSTITUTION_A_ID, publishedExamId, USER_STUDENT_A2_ID]
    );
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  function makeReq(
    method: string,
    url: string,
    token?: string
  ): NextRequest {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    return new NextRequest(url, { method, headers });
  }

  describe('Configurable Letter Grading Rules', () => {
    it('accurately evaluates letter grades across score thresholds', () => {
      const scale = { A: 85, B: 70, C: 55, D: 40 };

      expect(computeLetterGrade(95, scale)).toBe('A');
      expect(computeLetterGrade(85, scale)).toBe('A');
      expect(computeLetterGrade(84.9, scale)).toBe('B');
      expect(computeLetterGrade(70, scale)).toBe('B');
      expect(computeLetterGrade(65, scale)).toBe('C');
      expect(computeLetterGrade(55, scale)).toBe('C');
      expect(computeLetterGrade(42, scale)).toBe('D');
      expect(computeLetterGrade(39.9, scale)).toBe('F');
      expect(computeLetterGrade(0, scale)).toBe('F');
    });
  });

  describe('Student Examination History', () => {
    it('returns candidate complete examination history with grades and statistics', async () => {
      const req = makeReq('GET', 'http://localhost:3000/api/student/history', studentTokenA);
      const res = await getHistoryHandler(req);

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.history.length).toBeGreaterThanOrEqual(1);

      const pastExam = data.history.find((h: { examId: string }) => h.examId === publishedExamId);
      expect(pastExam).toBeDefined();
      expect(pastExam.status).toBe('SUBMITTED');
      expect(pastExam.score).toBe(10);
      expect(pastExam.percentage).toBe(100);
      expect(pastExam.grade).toBe('A');
      expect(pastExam.correctCount).toBe(2);
    });
  });

  describe('Institutional Department & Batch Analytics', () => {
    it('generates institutional comparative report with department breakdown', async () => {
      const req = makeReq(
        'GET',
        `http://localhost:3000/api/teacher/exams/${publishedExamId}/report`,
        teacherTokenA
      );

      const res = await getReportHandler(req, {
        params: Promise.resolve({ examId: publishedExamId }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      const report = data.report;

      expect(report.overall.submittedCount).toBe(2);
      expect(report.overall.averageScore).toBe(7.5); // (10 + 5) / 2
      expect(report.overall.highestScore).toBe(10);
      expect(report.overall.lowestScore).toBe(5);
      expect(report.overall.gradeDistribution.A).toBe(1);
      expect(report.overall.gradeDistribution.D).toBe(1);

      // Department comparison
      expect(report.byDepartment.length).toBeGreaterThanOrEqual(2);
      const physicsDept = report.byDepartment.find((d: { department: string }) => d.department === 'PHYSICS');
      expect(physicsDept).toBeDefined();
      expect(physicsDept.averageScore).toBe(10);

      const chemDept = report.byDepartment.find((d: { department: string }) => d.department === 'CHEMISTRY');
      expect(chemDept).toBeDefined();
      expect(chemDept.averageScore).toBe(5);
    });
  });

  describe('Detailed CSV Submission Export', () => {
    it('exports complete candidate submission breakdown including cohort and per-question marks', async () => {
      const req = makeReq(
        'GET',
        `http://localhost:3000/api/teacher/exams/${publishedExamId}/detailed-export`,
        teacherTokenA
      );

      const res = await exportDetailedHandler(req, {
        params: Promise.resolve({ examId: publishedExamId }),
      });
      expect(res.status).toBe(200);
      const csv = await res.text();

      expect(csv).toContain('Rank,Student Name,Email,Department,Batch,Workstation,Status,Score,Total Marks,Percentage,Grade,Integrity Score');
      expect(csv).toContain('PHYSICS');
      expect(csv).toContain('CHEMISTRY');
      expect(csv).toContain('BATCH-2026');
      expect(csv).toContain('Q1_Answer');
      expect(csv).toContain('Q2_Answer');
    });
  });
});
