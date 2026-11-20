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
import { hashPassword } from '@/lib/password';
import { createSession } from '@/lib/auth';
import {
  createExam,
  addQuestion,
  publishExam,
  startOrResumeAttempt,
  saveStudentAnswer,
  submitExamAttempt,
} from '@/lib/cbt-service';
import { POST as diagnosticsHandler } from '@/app/api/workstations/diagnostics/route';
import { GET as liveMonitorHandler } from '@/app/api/teacher/exams/[examId]/live-monitor/route';
import { POST as interventionsHandler } from '@/app/api/teacher/exams/[examId]/interventions/route';

describe('v0.4 Phase 5: Examination Operations & Scaled Lab Simulation', () => {
  let pool: Pool;
  let teacherToken: string;
  let examId: string;
  const CANDIDATE_COUNT = 25;
  const studentIds: string[] = [];
  const attemptIds: string[] = [];

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    teacherToken = await createSession(USER_TEACHER_A_ID, pool);

    // Create an isolated exam for scaled operations test suite
    const createdExam = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Scaled Lab Simulation Isolated Exam',
      instructions: 'For 25-candidate scaled lab operations simulation',
      durationMinutes: 60,
      totalMarks: 10,
      negativeMarking: 0,
      startsAt: new Date(Date.now() - 3600000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    examId = createdExam.id;

    await addQuestion(examId, INSTITUTION_A_ID, {
      text: 'What is the primary function of an operating system scheduler?',
      marks: 10,
      options: [
        { label: 'A', text: 'Process scheduling', isCorrect: true },
        { label: 'B', text: 'Disk formatting', isCorrect: false },
        { label: 'C', text: 'Network routing', isCorrect: false },
        { label: 'D', text: 'Compiling code', isCorrect: false },
      ],
    });
    await publishExam(examId, INSTITUTION_A_ID);

    // 1. Create 25 lab workstations (WS-01 to WS-25)
    for (let i = 1; i <= CANDIDATE_COUNT; i++) {
      const code = `WS-${String(i).padStart(2, '0')}`;
      await pool.query(
        `INSERT INTO lab_workstations (institution_id, lab_name, station_code, status, ip_address)
         VALUES ($1, 'Lab 201', $2, 'ACTIVE', $3)
         ON CONFLICT (institution_id, lab_name, station_code) DO NOTHING`,
        [INSTITUTION_A_ID, code, `192.168.10.${100 + i}`]
      );
    }

    // 2. Create 25 synthetic candidates and allocate seats
    const pwdHash = await hashPassword(DEFAULT_PASSWORD);
    for (let i = 1; i <= CANDIDATE_COUNT; i++) {
      const email = `lab.candidate.${i}@apex.edu`;
      const userRes = await pool.query(
        `INSERT INTO users (institution_id, email, name, password_hash, role, department, batch, status)
         VALUES ($1, $2, $3, $4, 'STUDENT', 'SCIENCE', 'BATCH-2026', 'ACTIVE')
         ON CONFLICT (email) DO UPDATE SET department = 'SCIENCE', batch = 'BATCH-2026', status = 'ACTIVE'
         RETURNING id`,
        [INSTITUTION_A_ID, email, `Lab Candidate ${i}`, pwdHash]
      );
      const studentId = userRes.rows[0].id;
      studentIds.push(studentId);

      // Map to workstation
      const code = `WS-${String(i).padStart(2, '0')}`;
      const wsRes = await pool.query(
        `SELECT id FROM lab_workstations WHERE institution_id = $1 AND station_code = $2`,
        [INSTITUTION_A_ID, code]
      );
      const wsId = wsRes.rows[0].id;

      await pool.query(
        `INSERT INTO exam_allocations (institution_id, exam_id, student_id, workstation_id, status)
         VALUES ($1, $2, $3, $4, 'ALLOCATED')
         ON CONFLICT (exam_id, student_id) DO UPDATE SET workstation_id = $4, status = 'ALLOCATED'`,
        [INSTITUTION_A_ID, examId, studentId, wsId]
      );
    }
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  describe('Workstation Pre-Flight Diagnostics', () => {
    it('evaluates workstation hardware and network latency requirements', async () => {
      const payload = {
        stationCode: 'WS-01',
        clientTimestamp: new Date().toISOString(),
        screenWidth: 1920,
        screenHeight: 1080,
        hasCamera: true,
        supportsFullscreen: true,
        supportsLocalStorage: true,
      };

      const req = new NextRequest('http://localhost:3000/api/workstations/diagnostics', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const res = await diagnosticsHandler(req);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.status).toBe('PASS');
      expect(data.checks).toHaveLength(5);
      expect(data.checks.every((c: { passed: boolean }) => c.passed)).toBe(true);

      // Verify workstation record in DB was updated with diagnostic results
      const wsRes = await pool.query(
        `SELECT diagnostic_results FROM lab_workstations WHERE station_code = 'WS-01' AND institution_id = $1`,
        [INSTITUTION_A_ID]
      );
      expect(wsRes.rows[0].diagnostic_results).toBeDefined();
      expect(wsRes.rows[0].diagnostic_results.status).toBe('PASS');
    });
  });

  describe('Invigilator Live Telemetry & Monitoring', () => {
    it('provides real-time exam telemetry and candidate roster metrics', async () => {
      const req = new NextRequest(`http://localhost:3000/api/teacher/exams/${examId}/live-monitor`, {
        method: 'GET',
        headers: { authorization: `Bearer ${teacherToken}` },
      });

      const res = await liveMonitorHandler(req, { params: Promise.resolve({ examId }) });
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.exam.title).toBeDefined();
      expect(body.exam.totalCandidates).toBe(CANDIDATE_COUNT);
      expect(body.candidates).toHaveLength(CANDIDATE_COUNT);
      expect(body.candidates[0].stationCode).toBe('WS-01');
    });
  });

  describe('Invigilator Operational Interventions', () => {
    it('executes pause and resume interventions for an active candidate attempt', async () => {
      const studentId = studentIds[0];
      const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, studentId);
      attemptIds.push(attempt.id);

      // 1. Invigilator pauses attempt (e.g. candidate machine restart)
      const pauseReq = new NextRequest(`http://localhost:3000/api/teacher/exams/${examId}/interventions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${teacherToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'PAUSE_ATTEMPT',
          studentId,
          reason: 'Workstation power supply replacement',
        }),
      });

      const pauseRes = await interventionsHandler(pauseReq, { params: Promise.resolve({ examId }) });
      expect(pauseRes.status).toBe(200);

      // Verify attempt is paused
      const checkPause = await pool.query(`SELECT is_paused, paused_at FROM exam_attempts WHERE id = $1`, [attempt.id]);
      expect(checkPause.rows[0].is_paused).toBe(true);
      expect(checkPause.rows[0].paused_at).toBeDefined();

      // 2. Invigilator resumes attempt
      const resumeReq = new NextRequest(`http://localhost:3000/api/teacher/exams/${examId}/interventions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${teacherToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'RESUME_ATTEMPT',
          studentId,
        }),
      });

      const resumeRes = await interventionsHandler(resumeReq, { params: Promise.resolve({ examId }) });
      expect(resumeRes.status).toBe(200);

      const checkResume = await pool.query(`SELECT is_paused, paused_at FROM exam_attempts WHERE id = $1`, [attempt.id]);
      expect(checkResume.rows[0].is_paused).toBe(false);
      expect(checkResume.rows[0].paused_at).toBeNull();
    });

    it('grants a time extension and logs administrative audit events', async () => {
      const studentId = studentIds[1];
      const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, studentId);
      attemptIds.push(attempt.id);

      const extendReq = new NextRequest(`http://localhost:3000/api/teacher/exams/${examId}/interventions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${teacherToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'EXTEND_TIME',
          studentId,
          minutes: 15,
          reason: 'Compensatory time for verified network lag',
        }),
      });

      const extendRes = await interventionsHandler(extendReq, { params: Promise.resolve({ examId }) });
      expect(extendRes.status).toBe(200);

      const checkExt = await pool.query(`SELECT extra_time_minutes FROM exam_attempts WHERE id = $1`, [attempt.id]);
      expect(Number(checkExt.rows[0].extra_time_minutes)).toBe(15);

      // Verify audit log
      const auditRes = await pool.query(
        `SELECT action, details FROM admin_audit_logs WHERE target_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [attempt.id]
      );
      expect(auditRes.rows[0].action).toBe('INVIGILATOR_EXTEND_TIME');
      expect(auditRes.rows[0].details.minutes).toBe(15);
    });

    it('forces submission on a non-compliant candidate attempt', async () => {
      const studentId = studentIds[2];
      const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, studentId);
      attemptIds.push(attempt.id);

      const forceReq = new NextRequest(`http://localhost:3000/api/teacher/exams/${examId}/interventions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${teacherToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'FORCE_SUBMIT',
          studentId,
          reason: 'Candidate departed examination room early',
        }),
      });

      const forceRes = await interventionsHandler(forceReq, { params: Promise.resolve({ examId }) });
      expect(forceRes.status).toBe(200);

      const checkSub = await pool.query(`SELECT status, score FROM exam_attempts WHERE id = $1`, [attempt.id]);
      expect(checkSub.rows[0].status).toBe('SUBMITTED');
      expect(checkSub.rows[0].score).toBeDefined();
    });
  });

  describe('Scaled 25-Candidate Multi-Scenario Lab Simulation', () => {
    it('simulates 25 concurrent candidates with diverse operational lifecycles', async () => {
      // 1. Get first question for answers
      const qRes = await pool.query(
        `SELECT q.id, qo.id AS option_id 
         FROM questions q 
         JOIN question_options qo ON qo.question_id = q.id 
         WHERE q.exam_id = $1 LIMIT 1`,
        [examId]
      );
      const q = qRes.rows[0];

      // 2. Start attempts for candidates 4 to 25 concurrently
      const remainingStudents = studentIds.slice(3);
      const startPromises = remainingStudents.map((sId) =>
        startOrResumeAttempt(examId, INSTITUTION_A_ID, sId, '192.168.10.50')
      );

      const startedAttempts = await Promise.all(startPromises);
      expect(startedAttempts).toHaveLength(remainingStudents.length);

      // 3. Concurrently save answers
      const savePromises = startedAttempts.map((att, idx) =>
        saveStudentAnswer(att.id, INSTITUTION_A_ID, remainingStudents[idx], {
          questionId: q.id,
          selectedOptionId: q.option_id,
        })
      );
      await Promise.all(savePromises);

      // 4. Update heartbeats and current question indexes
      for (const att of startedAttempts) {
        await pool.query(
          `UPDATE exam_attempts 
           SET last_heartbeat_at = NOW(), current_question_index = 2 
           WHERE id = $1`,
          [att.id]
        );
      }

      // 5. Submit all remaining attempts
      const submitPromises = startedAttempts.map((att, idx) =>
        submitExamAttempt(att.id, INSTITUTION_A_ID, remainingStudents[idx])
      );
      const evals = await Promise.all(submitPromises);
      expect(evals).toHaveLength(remainingStudents.length);
      evals.forEach((ev) => {
        expect(ev.status).toBe('SUBMITTED');
      });

      // 6. Check final live monitor telemetry
      const monitorReq = new NextRequest(`http://localhost:3000/api/teacher/exams/${examId}/live-monitor`, {
        method: 'GET',
        headers: { authorization: `Bearer ${teacherToken}` },
      });

      const monitorRes = await liveMonitorHandler(monitorReq, { params: Promise.resolve({ examId }) });
      const monitorData = await monitorRes.json();

      expect(monitorData.telemetry.submittedCount).toBeGreaterThanOrEqual(remainingStudents.length);
    });
  });
});
