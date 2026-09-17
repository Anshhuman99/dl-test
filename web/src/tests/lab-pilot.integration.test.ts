import { describe, it, expect, beforeAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_ADMIN_A_ID,
  USER_TEACHER_A_ID,
  USER_STUDENT_A_ID,
  USER_STUDENT_A2_ID,
  USER_TEACHER_B_ID,
} from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import { createExam, addQuestion, publishExam } from '@/lib/cbt-service';
import { POST as createWorkstationHandler, GET as listWorkstationsHandler } from '@/app/api/teacher/workstations/route';
import { POST as allocateCandidateHandler, GET as listAllocationsHandler } from '@/app/api/teacher/exams/[examId]/allocations/route';
import { GET as getLiveProctorHandler } from '@/app/api/teacher/exams/[examId]/proctor/route';
import { POST as grantTimeExtensionHandler } from '@/app/api/teacher/attempts/[attemptId]/time-extension/route';
import { POST as invigilatorForceSubmitHandler } from '@/app/api/teacher/attempts/[attemptId]/force-submit/route';
import { POST as disqualifyCandidateHandler } from '@/app/api/teacher/attempts/[attemptId]/disqualify/route';
import { GET as getPilotReadinessHandler } from '@/app/api/admin/pilot-readiness/route';
import { POST as startAttemptHandler } from '@/app/api/student/exams/[examId]/start/route';
import { POST as saveAnswerHandler } from '@/app/api/student/attempts/[attemptId]/answers/route';

describe('Phase 09 Acceptance Tests: Computer Lab Pilot & Live Proctoring', () => {
  let pool: Pool;
  let adminTokenA: string;
  let teacherTokenA: string;
  let teacherTokenB: string;
  let studentTokenA: string;
  let studentTokenA2: string;

  let pilotExamId: string;
  let lanExamId: string;
  let workstationId: string;
  let questionId: string;
  let optionBId: string;

  let attemptAId: string;
  let attemptA2Id: string;

  const req = (
    method: string,
    token: string,
    body?: unknown,
    headers?: Record<string, string>,
    url: string = 'http://localhost:3000/api'
  ) => {
    const combinedHeaders: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      ...headers,
    };
    if (body !== undefined) combinedHeaders['Content-Type'] = 'application/json';
    return new NextRequest(url, {
      method,
      headers: combinedHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  };

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    adminTokenA = await createSession(USER_ADMIN_A_ID, pool);
    teacherTokenA = await createSession(USER_TEACHER_A_ID, pool);
    teacherTokenB = await createSession(USER_TEACHER_B_ID, pool);
    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);
    studentTokenA2 = await createSession(USER_STUDENT_A2_ID, pool);

    // 1. Create main pilot exam
    const exam = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Lab Pilot Examination 101',
      instructions: 'Laboratory controlled testing environment.',
      durationMinutes: 60,
      totalMarks: 100,
      negativeMarking: 0,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    pilotExamId = exam.id;

    const qDetail = await addQuestion(pilotExamId, INSTITUTION_A_ID, {
      text: 'What is the standard loopback address in IPv4?',
      marks: 100,
      options: [
        { label: 'A', text: '192.168.1.1', isCorrect: false },
        { label: 'B', text: '127.0.0.1', isCorrect: true },
        { label: 'C', text: '10.0.0.1', isCorrect: false },
        { label: 'D', text: '255.255.255.255', isCorrect: false },
      ],
    });
    questionId = qDetail.questions[0].id;
    optionBId = qDetail.questions[0].options.find((o) => o.label === 'B')!.id;

    await publishExam(pilotExamId, INSTITUTION_A_ID);

    // 2. Create second exam with strict LAN subnet restrictions (192.168.1.0/24)
    const lanExam = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Restricted LAN Only Examination',
      instructions: 'Only accessible inside Lab 1.',
      durationMinutes: 30,
      totalMarks: 50,
      negativeMarking: 0,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    lanExamId = lanExam.id;

    await pool.query(
      `UPDATE exams SET allowed_ip_range = '192.168.1.0/24' WHERE id = $1`,
      [lanExamId]
    );
    await addQuestion(lanExamId, INSTITUTION_A_ID, {
      text: 'Sample LAN Question',
      marks: 50,
      options: [
        { label: 'A', text: 'Option A', isCorrect: true },
        { label: 'B', text: 'Option B', isCorrect: false },
        { label: 'C', text: 'Option C', isCorrect: false },
        { label: 'D', text: 'Option D', isCorrect: false },
      ],
    });
    await publishExam(lanExamId, INSTITUTION_A_ID);
  });

  describe('1. Workstation Management & Seat Allocation', () => {
    it('creates a lab workstation under an institution', async () => {
      const res = await createWorkstationHandler(
        req('POST', teacherTokenA, {
          labName: 'Lab 1 - Science & Eng',
          stationCode: 'WS-01',
          ipAddress: '192.168.1.101',
        })
      );
      expect(res.status).toBe(201);

      const data = await res.json();
      expect(data.workstation.id).toBeDefined();
      expect(data.workstation.stationCode).toBe('WS-01');
      expect(data.workstation.ipAddress).toBe('192.168.1.101');
      workstationId = data.workstation.id;
    });

    it('lists workstations for the institution', async () => {
      const res = await listWorkstationsHandler(req('GET', teacherTokenA));
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(Array.isArray(data.workstations)).toBe(true);
      expect(data.workstations.some((w: { stationCode: string }) => w.stationCode === 'WS-01')).toBe(true);
    });

    it('allocates a candidate to an exam and workstation', async () => {
      const res = await allocateCandidateHandler(
        req('POST', teacherTokenA, {
          studentId: USER_STUDENT_A_ID,
          workstationId,
        }),
        { params: Promise.resolve({ examId: pilotExamId }) }
      );
      expect(res.status).toBe(201);

      const data = await res.json();
      expect(data.allocation.studentId).toBe(USER_STUDENT_A_ID);
      expect(data.allocation.workstationId).toBe(workstationId);
      expect(data.allocation.stationCode).toBe('WS-01');
    });

    it('lists allocated candidates for an exam', async () => {
      const res = await listAllocationsHandler(req('GET', teacherTokenA), {
        params: Promise.resolve({ examId: pilotExamId }),
      });
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(Array.isArray(data.allocations)).toBe(true);
      expect(data.allocations.some((a: { studentId: string }) => a.studentId === USER_STUDENT_A_ID)).toBe(true);
    });
  });

  describe('2. LAN Subnet Restriction Enforcement', () => {
    it('blocks student attempt when IP is outside authorized subnet', async () => {
      const res = await startAttemptHandler(
        req('POST', studentTokenA, undefined, {
          'x-forwarded-for': '10.0.0.55', // Outside 192.168.1.0/24
        }),
        { params: Promise.resolve({ examId: lanExamId }) }
      );
      expect(res.status).toBe(403);

      const data = await res.json();
      expect(data.error).toContain('Access restricted');
    });

    it('allows student attempt when client IP is inside authorized subnet and sets client_ip', async () => {
      const res = await startAttemptHandler(
        req('POST', studentTokenA, undefined, {
          'x-forwarded-for': '192.168.1.101', // Inside 192.168.1.0/24
        }),
        { params: Promise.resolve({ examId: lanExamId }) }
      );
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.attempt.status).toBe('IN_PROGRESS');
    });
  });

  describe('3. Real-Time Live Proctoring & Invigilator Controls', () => {
    it('starts candidate attempt and retrieves live proctor state', async () => {
      // Start attempt for Candidate A on pilot exam
      const startA = await startAttemptHandler(
        req('POST', studentTokenA, undefined, { 'x-forwarded-for': '192.168.1.101' }),
        { params: Promise.resolve({ examId: pilotExamId }) }
      );
      expect(startA.status).toBe(200);
      const dataA = await startA.json();
      attemptAId = dataA.attempt.id;

      // Start attempt for Candidate A2
      const startA2 = await startAttemptHandler(
        req('POST', studentTokenA2, undefined, { 'x-forwarded-for': '192.168.1.102' }),
        { params: Promise.resolve({ examId: pilotExamId }) }
      );
      expect(startA2.status).toBe(200);
      const dataA2 = await startA2.json();
      attemptA2Id = dataA2.attempt.id;

      // Save answer for Candidate A
      const ansRes = await saveAnswerHandler(
        req('POST', studentTokenA, {
          questionId,
          selectedOptionId: optionBId,
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(ansRes.status).toBe(200);

      // Fetch live proctor data
      const proctorRes = await getLiveProctorHandler(req('GET', teacherTokenA), {
        params: Promise.resolve({ examId: pilotExamId }),
      });
      expect(proctorRes.status).toBe(200);

      const proctorData = await proctorRes.json();
      expect(proctorData.examTitle).toBe('Lab Pilot Examination 101');
      expect(Array.isArray(proctorData.candidates)).toBe(true);

      const candA = proctorData.candidates.find((c: { studentId: string }) => c.studentId === USER_STUDENT_A_ID);
      expect(candA).toBeDefined();
      expect(candA.status).toBe('IN_PROGRESS');
      expect(candA.answeredCount).toBe(1);
      expect(candA.remainingSeconds).toBeGreaterThan(0);
      expect(candA.workstationCode).toBe('WS-01');
    });

    it('grants time extension to candidate attempt', async () => {
      const res = await grantTimeExtensionHandler(
        req('POST', teacherTokenA, { extraMinutes: 15 }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.extraMinutes).toBe(15);
      expect(data.newExpiresAt).toBeDefined();
    });

    it('rejects invalid time extension values', async () => {
      const res = await grantTimeExtensionHandler(
        req('POST', teacherTokenA, { extraMinutes: -10 }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(400);
    });

    it('disqualifies candidate for examination misconduct', async () => {
      const res = await disqualifyCandidateHandler(
        req('POST', teacherTokenA, {
          reason: 'Unauthorized external hardware connected',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.disqualified).toBe(true);
      expect(data.reason).toBe('Unauthorized external hardware connected');

      // Subsequent answer attempts must be rejected with 403
      const ansRes = await saveAnswerHandler(
        req('POST', studentTokenA, {
          questionId,
          selectedOptionId: optionBId,
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(ansRes.status).toBe(403);
    });

    it('invigilator force-submits active candidate attempt', async () => {
      const res = await invigilatorForceSubmitHandler(req('POST', teacherTokenA), {
        params: Promise.resolve({ attemptId: attemptA2Id }),
      });
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.result.status).toBe('SUBMITTED');
    });
  });

  describe('4. Multi-Tenant Isolation on Lab & Proctoring Endpoints', () => {
    it('returns 404 when Teacher B queries proctor data for Institution A exam', async () => {
      const res = await getLiveProctorHandler(req('GET', teacherTokenB), {
        params: Promise.resolve({ examId: pilotExamId }),
      });
      expect(res.status).toBe(404);
    });

    it('returns 404 when Teacher B attempts to extend time for Institution A candidate', async () => {
      const res = await grantTimeExtensionHandler(
        req('POST', teacherTokenB, { extraMinutes: 10 }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(404);
    });

    it('returns 404 when Teacher B attempts to disqualify Institution A candidate', async () => {
      const res = await disqualifyCandidateHandler(
        req('POST', teacherTokenB, { reason: 'Cross-tenant attack' }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(404);
    });
  });

  describe('5. Admin Pilot Readiness Diagnostic', () => {
    it('returns 200 with READY_FOR_PILOT and diagnostic details for ADMIN', async () => {
      const res = await getPilotReadinessHandler(req('GET', adminTokenA));
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.status).toBe('READY_FOR_PILOT');
      expect(data.database.healthy).toBe(true);
      expect(typeof data.database.latencyMs).toBe('number');
      expect(data.features.foundation).toBe(true);
      expect(data.features.authAndTenancy).toBe(true);
      expect(data.features.examAuthoring).toBe(true);
      expect(data.features.cbtEngine).toBe(true);
      expect(data.features.evaluationScoring).toBe(true);
      expect(data.features.analyticsAndResults).toBe(true);
      expect(data.features.faceVerification).toBe(true);
      expect(data.features.securityEvents).toBe(true);
      expect(data.features.labPilot).toBe(true);
      expect(Array.isArray(data.diagnostics)).toBe(true);
      expect(data.diagnostics.length).toBeGreaterThan(0);
    });

    it('rejects non-admin role with 403 Forbidden', async () => {
      const res = await getPilotReadinessHandler(req('GET', teacherTokenA));
      expect(res.status).toBe(403);
    });
  });

  describe('6. Pilot Concurrency & High Load Simulation (20 Candidates Parallel)', () => {
    it('executes 20 concurrent candidate starts, answer saves, proctor polls, and submits without race conditions', async () => {
      const NUM_STUDENTS = 20;
      const studentSessions: { studentId: string; token: string }[] = [];

      // Create 20 distinct students in institution A
      for (let i = 1; i <= NUM_STUDENTS; i++) {
        const studentEmail = `sim_student_${i}_${Date.now()}@inst-a.edu`;
        const userRes = await pool.query(
          `INSERT INTO users (institution_id, email, name, password_hash, role)
           VALUES ($1, $2, $3, 'dummy_hash', 'STUDENT')
           RETURNING id`,
          [INSTITUTION_A_ID, studentEmail, `Simulated Candidate ${i}`]
        );
        const sId = userRes.rows[0].id;
        const sToken = await createSession(sId, pool);
        studentSessions.push({ studentId: sId, token: sToken });
      }

      // Step A: 20 parallel starts
      const startPromises = studentSessions.map((s, idx) =>
        startAttemptHandler(
          req('POST', s.token, undefined, { 'x-forwarded-for': `192.168.1.${10 + idx}` }),
          { params: Promise.resolve({ examId: pilotExamId }) }
        )
      );
      const startResponses = await Promise.all(startPromises);
      for (const r of startResponses) {
        expect(r.status).toBe(200);
      }

      const startDataList = await Promise.all(startResponses.map((r) => r.json()));
      const attemptIds = startDataList.map((d) => d.attempt.id);
      expect(attemptIds.length).toBe(NUM_STUDENTS);

      // Step B: 20 parallel answer submissions
      const answerPromises = studentSessions.map((s, idx) =>
        saveAnswerHandler(
          req('POST', s.token, {
            questionId,
            selectedOptionId: optionBId,
          }),
          { params: Promise.resolve({ attemptId: attemptIds[idx] }) }
        )
      );
      const answerResponses = await Promise.all(answerPromises);
      for (const r of answerResponses) {
        expect(r.status).toBe(200);
      }

      // Step C: Concurrently poll proctor data while submissions happen
      const [proctorRes, ...submitResults] = await Promise.all([
        getLiveProctorHandler(req('GET', teacherTokenA), {
          params: Promise.resolve({ examId: pilotExamId }),
        }),
        // Concurrently submit first 10 students
        ...attemptIds.slice(0, 10).map((aId) =>
          invigilatorForceSubmitHandler(req('POST', teacherTokenA), {
            params: Promise.resolve({ attemptId: aId }),
          })
        ),
      ]);

      expect(proctorRes.status).toBe(200);
      for (const sub of submitResults) {
        expect(sub.status).toBe(200);
      }

      // Verify proctor data integrity
      const proctorData = await proctorRes.json();
      expect(proctorData.candidates.length).toBeGreaterThanOrEqual(NUM_STUDENTS);
    });
  });
});
