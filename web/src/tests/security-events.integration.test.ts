import { describe, it, expect, beforeAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool } from '@/lib/db';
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
import { POST as startAttemptHandler } from '@/app/api/student/exams/[examId]/start/route';
import { POST as submitAttemptHandler } from '@/app/api/student/attempts/[attemptId]/submit/route';
import { POST as postSecurityEventHandler } from '@/app/api/student/attempts/[attemptId]/security-events/route';
import { GET as getAttemptSecurityHandler } from '@/app/api/teacher/attempts/[attemptId]/security-events/route';
import { GET as getExamSecurityHandler } from '@/app/api/teacher/exams/[examId]/security-events/route';

describe('Phase 08 Acceptance Tests: Security & Audit Events', () => {
  let pool: Pool;
  let studentTokenA: string;
  let studentTokenB: string;
  let teacherTokenA: string;
  let teacherTokenB: string;

  let securityExamId: string;
  let attemptAId: string;

  const req = (method: string, token: string, body?: unknown, url: string = 'http://localhost:3000/api') => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return new NextRequest(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  };

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);
    studentTokenB = await createSession(USER_STUDENT_B_ID, pool);
    teacherTokenA = await createSession(USER_TEACHER_A_ID, pool);
    teacherTokenB = await createSession(USER_TEACHER_B_ID, pool);

    // Create published exam with max_violations = 3
    const exam = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'High Security Proctored Exam',
      instructions: 'Lockdown enabled.',
      durationMinutes: 45,
      totalMarks: 10,
      negativeMarking: 0,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    securityExamId = exam.id;

    // Set max_violations = 3
    await pool.query(`UPDATE exams SET max_violations = 3 WHERE id = $1`, [securityExamId]);

    await addQuestion(securityExamId, INSTITUTION_A_ID, {
      text: 'Which protocol secures HTTP?',
      marks: 10,
      options: [
        { label: 'A', text: 'FTP', isCorrect: false },
        { label: 'B', text: 'TLS/HTTPS', isCorrect: true },
        { label: 'C', text: 'SMTP', isCorrect: false },
        { label: 'D', text: 'DNS', isCorrect: false },
      ],
    });

    await publishExam(securityExamId, INSTITUTION_A_ID);

    // Candidate A starts attempt
    const startRes = await startAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ examId: securityExamId }),
    });
    const startData = await startRes.json();
    attemptAId = startData.attempt.id;
  });

  describe('1. Security Event Ingestion & Threat Scoring', () => {
    it('rejects forged administrative events and client-chosen severity', async () => {
      for (const payload of [
        { eventType: 'PROCTOR_FLAG' },
        { eventType: 'TAB_BLUR', severity: 'INFO' },
        { eventType: 'NOT_AN_EVENT' },
      ]) {
        const res = await postSecurityEventHandler(req('POST', studentTokenA, payload), {
          params: Promise.resolve({ attemptId: attemptAId }),
        });
        expect(res.status).toBe(400);
      }
    });
    it('records WARNING event (TAB_BLUR) and deducts 5 points from integrity score', async () => {
      const res = await postSecurityEventHandler(
        req('POST', studentTokenA, {
          eventType: 'TAB_BLUR',
          details: { reason: 'visibility_hidden', source: 'trusted_service' },
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.integrityScore).toBe(95); // 100 - 5
      expect(data.violationCount).toBe(1);
      const event = await pool.query('SELECT details FROM exam_audit_events WHERE id = $1', [data.eventId]);
      expect(event.rows[0].details.source).toBe('candidate_reported');
    });

    it('records CRITICAL event (FULLSCREEN_EXIT) and deducts 15 points', async () => {
      const res = await postSecurityEventHandler(
        req('POST', studentTokenA, {
          eventType: 'FULLSCREEN_EXIT',
          details: { windowSize: '1024x768' },
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.integrityScore).toBe(80); // 100 - 5 - 15
      expect(data.violationCount).toBe(2);
    });

    it('triggers disqualification flag when violations reach max_violations threshold (3)', async () => {
      const res = await postSecurityEventHandler(
        req('POST', studentTokenA, {
          eventType: 'CLIPBOARD_COPY',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.integrityScore).toBe(75); // 100 - 5 - 15 - 5
      expect(data.violationCount).toBe(3);

      // Verify in DB that attempt is marked disqualified
      const checkDb = await pool.query(
        `SELECT is_disqualified, disqualification_reason FROM exam_attempts WHERE id = $1`,
        [attemptAId]
      );
      expect(checkDb.rows[0].is_disqualified).toBe(true);
      expect(checkDb.rows[0].disqualification_reason).toContain('exceeded maximum permitted security violations');
    });

    it('Student B cannot submit security events for Student A attempt (404)', async () => {
      const res = await postSecurityEventHandler(
        req('POST', studentTokenB, {
          eventType: 'TAB_BLUR',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(404);
    });
  });

  describe('2. Teacher Audit Trail & Tenancy Isolation', () => {
    it('Teacher A can view attempt security audit trail with timeline and severity', async () => {
      const res = await getAttemptSecurityHandler(
        req('GET', teacherTokenA),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(200);

      const data = await res.json();
      const s = data.summary;
      expect(s.attemptId).toBe(attemptAId);
      expect(s.integrityScore).toBe(75);
      expect(s.isDisqualified).toBe(true);
      expect(s.totalEvents).toBe(3);
      expect(s.criticalCount).toBe(1);
      expect(s.warningCount).toBe(2);
      expect(s.events.length).toBe(3);
      expect(s.events[0].eventType).toBeDefined();
    });

    it('Teacher A can view exam-level security incident overview', async () => {
      const res = await getExamSecurityHandler(
        req('GET', teacherTokenA),
        { params: Promise.resolve({ examId: securityExamId }), }
      );
      expect(res.status).toBe(200);

      const data = await res.json();
      const o = data.overview;
      expect(o.examId).toBe(securityExamId);
      expect(o.totalEvents).toBe(3);
      expect(o.criticalCount).toBe(1);
      expect(o.attempts.length).toBe(1);
      expect(o.attempts[0].isDisqualified).toBe(true);
    });

    it('Teacher B cannot view Teacher A security audits (404)', async () => {
      const res = await getAttemptSecurityHandler(
        req('GET', teacherTokenB),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(404);

      const resOverview = await getExamSecurityHandler(
        req('GET', teacherTokenB),
        { params: Promise.resolve({ examId: securityExamId }) }
      );
      expect(resOverview.status).toBe(404);
    });
  });

  describe('3. Lockout on Submitted Attempts', () => {
    it('rejects security event logging after attempt has been submitted (400)', async () => {
      // Submit attempt
      await submitAttemptHandler(
        req('POST', studentTokenA),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      // Attempt to report security event on submitted attempt
      const res = await postSecurityEventHandler(
        req('POST', studentTokenA, {
          eventType: 'TAB_BLUR',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('only be logged for active attempts');
    });
  });
});
