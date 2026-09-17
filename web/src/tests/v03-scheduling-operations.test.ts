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
import { PATCH as updateScheduleHandler } from '@/app/api/teacher/exams/[examId]/schedule/route';
import { POST as allocateWorkstationsHandler } from '@/app/api/teacher/exams/[examId]/allocations/route';
import {
  GET as getRosterHandler,
  PATCH as updateAttendanceHandler,
} from '@/app/api/teacher/exams/[examId]/roster/route';
import { GET as exportRosterHandler } from '@/app/api/teacher/exams/[examId]/roster/export/route';
import { GET as checkEligibilityHandler } from '@/app/api/student/exams/[examId]/eligibility/route';
import { checkCandidateEligibility } from '@/lib/scheduling-service';

describe('v0.3 Phase 3: Scheduling & Exam Operations', () => {
  let pool: Pool;
  let teacherTokenA: string;
  let studentTokenA: string;
  const publishedExamId = 'a0000000-0000-0000-0000-000000000102'; // Apex General Science Exam

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    teacherTokenA = await createSession(USER_TEACHER_A_ID, pool);
    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);

    // Setup candidate cohorts for test
    await pool.query(
      `UPDATE users SET department = 'SCIENCE', batch = 'BATCH-2026', status = 'ACTIVE' WHERE id = $1`,
      [USER_STUDENT_A_ID]
    );
    await pool.query(
      `UPDATE users SET department = 'ARTS', batch = 'BATCH-2026', status = 'ACTIVE' WHERE id = $1`,
      [USER_STUDENT_A2_ID]
    );

    // Ensure lab workstations exist for Institution A
    await pool.query(
      `INSERT INTO lab_workstations (institution_id, lab_name, station_code, status)
       VALUES 
         ($1, 'Lab 101', 'WS-01', 'ACTIVE'),
         ($1, 'Lab 101', 'WS-02', 'ACTIVE'),
         ($1, 'Lab 101', 'WS-03', 'ACTIVE')
       ON CONFLICT DO NOTHING`,
      [INSTITUTION_A_ID]
    );
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  function makeReq(
    method: string,
    url: string,
    token?: string,
    body?: unknown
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

  describe('Exam Scheduling Windows & Attempt Limits', () => {
    it('configures schedule window, department target, and attempt limits', async () => {
      const now = Date.now();
      const startsAt = new Date(now - 3600000).toISOString(); // 1 hour ago
      const endsAt = new Date(now + 86400000).toISOString();   // 24 hours later

      const req = makeReq(
        'PATCH',
        `http://localhost:3000/api/teacher/exams/${publishedExamId}/schedule`,
        teacherTokenA,
        {
          startsAt,
          endsAt,
          maxAttempts: 2,
          targetDepartment: 'SCIENCE',
          targetBatch: 'BATCH-2026',
        }
      );

      const res = await updateScheduleHandler(req, {
        params: Promise.resolve({ examId: publishedExamId }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
    });

    it('rejects invalid schedule windows where end time is before start time', async () => {
      const startsAt = new Date(Date.now() + 100000).toISOString();
      const endsAt = new Date(Date.now()).toISOString();

      const req = makeReq(
        'PATCH',
        `http://localhost:3000/api/teacher/exams/${publishedExamId}/schedule`,
        teacherTokenA,
        { startsAt, endsAt }
      );

      const res = await updateScheduleHandler(req, {
        params: Promise.resolve({ examId: publishedExamId }),
      });
      expect(res.status).toBe(400);
    });
  });

  describe('Candidate Eligibility Verification', () => {
    it('verifies eligible candidate with matching department and batch', async () => {
      const req = makeReq(
        'GET',
        `http://localhost:3000/api/student/exams/${publishedExamId}/eligibility`,
        studentTokenA
      );

      const res = await checkEligibilityHandler(req, {
        params: Promise.resolve({ examId: publishedExamId }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.eligibility.eligible).toBe(true);
      expect(data.eligibility.candidate.department).toBe('SCIENCE');
      expect(data.eligibility.candidate.status).toBe('ACTIVE');
    });

    it('identifies ineligibility when candidate department does not match', async () => {
      const result = await checkCandidateEligibility(
        publishedExamId,
        USER_STUDENT_A2_ID, // Department 'ARTS'
        INSTITUTION_A_ID,
        pool
      );

      expect(result.eligible).toBe(false);
      expect(result.reason).toContain('Department mismatch');
    });

    it('identifies ineligibility when candidate account is suspended', async () => {
      // Suspend student A temporarily
      await pool.query(`UPDATE users SET status = 'SUSPENDED' WHERE id = $1`, [USER_STUDENT_A_ID]);

      const result = await checkCandidateEligibility(
        publishedExamId,
        USER_STUDENT_A_ID,
        INSTITUTION_A_ID,
        pool
      );

      expect(result.eligible).toBe(false);
      expect(result.reason).toContain('suspended');

      // Restore active
      await pool.query(`UPDATE users SET status = 'ACTIVE' WHERE id = $1`, [USER_STUDENT_A_ID]);
    });
  });

  describe('Automated Workstation Allocation & Roster Tools', () => {
    it('automatically allocates workstations in batch to eligible candidates', async () => {
      const req = makeReq(
        'POST',
        `http://localhost:3000/api/teacher/exams/${publishedExamId}/allocations`,
        teacherTokenA,
        {
          studentIds: [USER_STUDENT_A_ID],
        }
      );

      const res = await allocateWorkstationsHandler(req, {
        params: Promise.resolve({ examId: publishedExamId }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.count).toBe(1);
      expect(data.allocations[0].workstationCode).toBeDefined();
    });

    it('provides invigilator live roster and updates candidate attendance', async () => {
      // 1. Get live roster
      const reqGet = makeReq(
        'GET',
        `http://localhost:3000/api/teacher/exams/${publishedExamId}/roster`,
        teacherTokenA
      );
      const resGet = await getRosterHandler(reqGet, {
        params: Promise.resolve({ examId: publishedExamId }),
      });
      expect(resGet.status).toBe(200);
      const dataGet = await resGet.json();
      expect(dataGet.roster.length).toBeGreaterThanOrEqual(1);

      // 2. Mark candidate attendance as PRESENT
      const reqPatch = makeReq(
        'PATCH',
        `http://localhost:3000/api/teacher/exams/${publishedExamId}/roster`,
        teacherTokenA,
        {
          studentId: USER_STUDENT_A_ID,
          status: 'PRESENT',
        }
      );
      const resPatch = await updateAttendanceHandler(reqPatch, {
        params: Promise.resolve({ examId: publishedExamId }),
      });
      expect(resPatch.status).toBe(200);
      const dataPatch = await resPatch.json();
      expect(dataPatch.result.status).toBe('PRESENT');
    });

    it('exports downloadable attendance sheet CSV for invigilator sign-in', async () => {
      const req = makeReq(
        'GET',
        `http://localhost:3000/api/teacher/exams/${publishedExamId}/roster/export`,
        teacherTokenA
      );

      const res = await exportRosterHandler(req, {
        params: Promise.resolve({ examId: publishedExamId }),
      });
      expect(res.status).toBe(200);
      const csv = await res.text();
      expect(csv).toContain('Candidate Name,Email,Department,Batch,Lab Room,Workstation Code,Attendance Status,Candidate Signature');
      expect(csv).toContain('PRESENT');
    });
  });
});
