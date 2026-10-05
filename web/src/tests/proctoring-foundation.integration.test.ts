import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  INSTITUTION_B_ID,
  USER_STUDENT_A_ID,
  USER_STUDENT_B_ID,
  USER_TEACHER_A_ID,
  USER_TEACHER_B_ID,
} from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import { createExam, addQuestion, publishExam, startOrResumeAttempt, saveStudentAnswer, submitExamAttempt } from '@/lib/cbt-service';
import { POST as studentProctoringEventHandler } from '@/app/api/student/attempts/[attemptId]/proctoring-events/route';
import { GET as teacherProctoringEventsHandler } from '@/app/api/teacher/attempts/[attemptId]/proctoring-events/route';
import {
  createProctoringEvent,
  getAttemptProctoringEvents,
} from '@/lib/proctoring-service';
import {
  isProctoringFeatureEnabled,
  setProctoringFeatureEnabled,
} from '@/lib/proctoring-config';

describe('v0.5.1 Acceptance Tests: Central Proctoring Event Foundation', () => {
  let pool: Pool;
  let studentTokenA: string;
  let studentTokenB: string;
  let teacherTokenA: string;
  let teacherTokenB: string;

  let examIdA: string;
  let attemptAId: string;

  let examIdB: string;
  let attemptBId: string;

  const makeReq = (
    method: string,
    token?: string,
    body?: unknown,
    url: string = 'http://localhost:3000/api'
  ) => {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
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

    // 1. Create and publish Exam in Institution A
    const examA = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Proctored Physics Examination',
      instructions: 'Real-time observation active.',
      durationMinutes: 60,
      totalMarks: 20,
      negativeMarking: 0,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    examIdA = examA.id;

    await addQuestion(examIdA, INSTITUTION_A_ID, {
      text: 'What is the speed of light in vacuum?',
      marks: 20,
      options: [
        { label: 'A', text: '300,000 km/s', isCorrect: true },
        { label: 'B', text: '150,000 km/s', isCorrect: false },
        { label: 'C', text: '3,000 km/s', isCorrect: false },
        { label: 'D', text: 'Infinite', isCorrect: false },
      ],
    });
    await publishExam(examIdA, INSTITUTION_A_ID);

    // Student A starts attempt
    const attemptA = await startOrResumeAttempt(examIdA, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    attemptAId = attemptA.id;

    // 2. Create and publish Exam in Institution B (for cross-tenant tests)
    const examB = await createExam(INSTITUTION_B_ID, USER_TEACHER_B_ID, {
      title: 'Beacon Chemistry Examination',
      instructions: 'Isolated tenant examination.',
      durationMinutes: 60,
      totalMarks: 10,
      negativeMarking: 0,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    examIdB = examB.id;

    await addQuestion(examIdB, INSTITUTION_B_ID, {
      text: 'What is NaCl?',
      marks: 10,
      options: [
        { label: 'A', text: 'Sodium Chloride', isCorrect: true },
        { label: 'B', text: 'Sugar', isCorrect: false },
        { label: 'C', text: 'Water', isCorrect: false },
        { label: 'D', text: 'Acid', isCorrect: false },
      ],
    });
    await publishExam(examIdB, INSTITUTION_B_ID);

    const attemptB = await startOrResumeAttempt(examIdB, INSTITUTION_B_ID, USER_STUDENT_B_ID);
    attemptBId = attemptB.id;
  });

  afterAll(async () => {
    // Reset proctoring feature flag override
    setProctoringFeatureEnabled(null);

    // Clean up created test attempts
    try {
      await pool.query(`DELETE FROM proctoring_events WHERE attempt_id IN ($1, $2)`, [attemptAId, attemptBId]);
      await pool.query(`DELETE FROM exam_attempts WHERE id IN ($1, $2)`, [attemptAId, attemptBId]);
    } catch {
      // Ignore
    }
  });

  describe('1. Valid Event Creation and Persistence', () => {
    it('creates and persists a valid presence event (FACE_PRESENT) with metadata and duration', async () => {
      const res = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'FACE_PRESENT',
          durationMs: 3500,
          confidence: 94.5,
          metadata: { frameWidth: 640, frameHeight: 480 },
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.event).toBeDefined();
      expect(data.event.id).toBeDefined();
      expect(data.event.attemptId).toBe(attemptAId);
      expect(data.event.institutionId).toBe(INSTITUTION_A_ID);
      expect(data.event.eventType).toBe('FACE_PRESENT');
      expect(data.event.durationMs).toBe(3500);
      expect(data.event.confidence).toBe(94.5);
      expect(data.event.severity).toBe('INFO');
      expect(data.event.metadata.frameWidth).toBe(640);
      expect(data.event.serverReceivedAt).toBeDefined();
      expect(data.event.serverCreatedAt).toBeDefined();

      // Verify row in database
      const dbRes = await pool.query(`SELECT * FROM proctoring_events WHERE id = $1`, [data.event.id]);
      expect(dbRes.rows).toHaveLength(1);
      expect(dbRes.rows[0].event_type).toBe('FACE_PRESENT');
      expect(Number(dbRes.rows[0].duration_ms)).toBe(3500);
      expect(Number(dbRes.rows[0].confidence)).toBe(94.5);
    });

    it('creates and persists behavioural observation events (LOOKING_AWAY, HEAD_TILT, POSSIBLE_SPEECH)', async () => {
      const behaviouralTypes = ['LOOKING_AWAY', 'HEAD_TILT', 'POSSIBLE_SPEECH'] as const;

      for (const evType of behaviouralTypes) {
        const res = await studentProctoringEventHandler(
          makeReq('POST', studentTokenA, {
            eventType: evType,
            durationMs: 4200,
            metadata: { angle: 25 },
          }),
          { params: Promise.resolve({ attemptId: attemptAId }) }
        );
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.event.eventType).toBe(evType);
        expect(data.event.severity).toBe('LOW'); // Behavioural events default to LOW observational severity
      }
    });

    it('allows teacher or trusted server to create trusted identity events (FACE_VERIFIED)', async () => {
      const result = await createProctoringEvent(
        {
          attemptId: attemptAId,
          eventType: 'FACE_VERIFIED',
          confidence: 98.2,
          metadata: { engine: 'deepface-v1' },
        },
        {
          role: 'TEACHER',
          institutionId: INSTITUTION_A_ID,
        },
        pool
      );

      expect(result.success).toBe(true);
      expect(result.event).toBeDefined();
      expect(result.event?.eventType).toBe('FACE_VERIFIED');
      expect(result.event?.severity).toBe('INFO');
    });
  });

  describe('2. Validation & Malformed Event Prevention', () => {
    it('rejects invalid or unknown event types with 400', async () => {
      const res = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'RANDOM_UNRECOGNIZED_EVENT',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('Invalid event type');
    });

    it('strictly forbids event types containing accusatory terms like CHEATING with 400', async () => {
      const res = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'CHEATING_DETECTED',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('CHEATING');
    });

    it('rejects invalid confidence values (< 0, > 100, or non-numeric) with 400', async () => {
      const invalidConfidences = [-1, 101, 'ninety-nine', true];

      for (const conf of invalidConfidences) {
        const res = await studentProctoringEventHandler(
          makeReq('POST', studentTokenA, {
            eventType: 'FACE_PRESENT',
            confidence: conf,
          }),
          { params: Promise.resolve({ attemptId: attemptAId }) }
        );
        expect(res.status).toBe(400);
        const data = await res.json();
        expect(data.error).toContain('Invalid confidence score');
      }

      // Also verify programmatic NaN rejection
      await expect(
        createProctoringEvent(
          { attemptId: attemptAId, eventType: 'FACE_PRESENT', confidence: NaN },
          { role: 'TEACHER', institutionId: INSTITUTION_A_ID }
        )
      ).rejects.toThrow('Invalid confidence score');
    });

    it('supports null or omitted confidence without inventing numbers', async () => {
      const res = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'CAMERA_LOST',
          // confidence omitted
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.event.confidence).toBeNull();
    });

    it('rejects invalid severity strings with 400', async () => {
      const res = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'FACE_PRESENT',
          severity: 'SUPER_CRITICAL',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('Invalid severity');
    });

    it('rejects negative duration_ms with 400', async () => {
      const res = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'LOOKING_AWAY',
          durationMs: -500,
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('Invalid duration_ms');
    });

    it('rejects invalid attempt ID with 404', async () => {
      const nonExistentAttemptId = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
      const res = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'FACE_PRESENT',
        }),
        { params: Promise.resolve({ attemptId: nonExistentAttemptId }) }
      );

      expect(res.status).toBe(404);
      const data = await res.json();
      expect(data.error).toContain('Attempt not found');
    });
  });

  describe('3. Security, Tenant Isolation & Trusted Event Controls', () => {
    it('prevents candidates from submitting fake trusted identity events (FACE_VERIFIED) with 403', async () => {
      const trustedTypes = [
        'FACE_VERIFIED',
        'FACE_UNCERTAIN',
        'FACE_MISMATCH',
        'LIVENESS_FAILED',
        'LIVENESS_UNCERTAIN',
      ];

      for (const tType of trustedTypes) {
        const res = await studentProctoringEventHandler(
          makeReq('POST', studentTokenA, {
            eventType: tType,
          }),
          { params: Promise.resolve({ attemptId: attemptAId }) }
        );
        expect(res.status).toBe(403);
        const data = await res.json();
        expect(data.error).toContain('not authorized to submit trusted identity verification events');
      }
    });

    it('rejects unauthenticated requests with 401', async () => {
      const res = await studentProctoringEventHandler(
        makeReq('POST', undefined, { eventType: 'FACE_PRESENT' }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(401);
    });

    it('enforces attempt isolation: candidate cannot submit events to another candidate attempt (returns 404)', async () => {
      // Student B attempts to post to Student A's attempt
      const res = await studentProctoringEventHandler(
        makeReq('POST', studentTokenB, {
          eventType: 'FACE_PRESENT',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(404);
      const data = await res.json();
      expect(data.error).toContain('Attempt not found');
    });

    it('enforces multi-tenant isolation: Institution B teacher cannot view Institution A attempt events (returns 404)', async () => {
      const res = await teacherProctoringEventsHandler(
        makeReq('GET', teacherTokenB),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(404);
      const data = await res.json();
      expect(data.error).toContain('Attempt not found');
    });

    it('prevents student role from accessing teacher proctoring query endpoint (returns 403)', async () => {
      const res = await teacherProctoringEventsHandler(
        makeReq('GET', studentTokenA),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(403);
    });
  });

  describe('4. Server-Authoritative Time & Chronological Ordering', () => {
    it('uses server_created_at as the authoritative timeline order regardless of skewed client timestamps', async () => {
      // Post event 1 with client timestamp far in the future
      const futureClientTime = new Date(Date.now() + 10000000).toISOString();
      await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'FACE_PRESENT',
          clientObservedAt: futureClientTime,
          metadata: { testTag: 'order_test_1' },
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      // Post event 2 with client timestamp far in the past
      const pastClientTime = new Date(Date.now() - 10000000).toISOString();
      await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'CAMERA_LOST',
          clientObservedAt: pastClientTime,
          metadata: { testTag: 'order_test_2' },
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      // Fetch events via teacher route
      const res = await teacherProctoringEventsHandler(
        makeReq('GET', teacherTokenA),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      const events = data.events;

      // Filter to our order_test events
      const tagged = events.filter((e: { metadata: { testTag?: string } }) =>
        e.metadata.testTag === 'order_test_1' || e.metadata.testTag === 'order_test_2'
      );

      expect(tagged).toHaveLength(2);
      // order_test_1 was created FIRST on the server, so it MUST appear before order_test_2
      expect(tagged[0].metadata.testTag).toBe('order_test_1');
      expect(tagged[1].metadata.testTag).toBe('order_test_2');

      // Verify that server_created_at is ascending
      const t1 = new Date(tagged[0].serverCreatedAt).getTime();
      const t2 = new Date(tagged[1].serverCreatedAt).getTime();
      expect(t2).toBeGreaterThanOrEqual(t1);
    });

    it('retrieves events directly using getAttemptProctoringEvents with filtering and pagination', async () => {
      const allEvents = await getAttemptProctoringEvents(attemptAId, INSTITUTION_A_ID, {}, pool);
      expect(allEvents.length).toBeGreaterThanOrEqual(2);

      const filtered = await getAttemptProctoringEvents(attemptAId, INSTITUTION_A_ID, { eventType: 'CAMERA_LOST' }, pool);
      expect(filtered.every((e) => e.eventType === 'CAMERA_LOST')).toBe(true);

      const paginated = await getAttemptProctoringEvents(attemptAId, INSTITUTION_A_ID, { limit: 1, offset: 0 }, pool);
      expect(paginated).toHaveLength(1);
    });
  });

  describe('5. Duplicate Handling & Idempotency', () => {
    it('idempotently handles duplicate submissions using client_event_id without creating duplicate records', async () => {
      const clientEventId = 'unique-client-uuid-' + Date.now();

      // First submission
      const res1 = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'SYSTEM_WARNING',
          durationMs: 100,
          idempotencyKey: clientEventId,
          metadata: { warning: 'high_cpu' },
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res1.status).toBe(200);
      const data1 = await res1.json();
      expect(data1.isDuplicate).toBe(false);
      const firstEventId = data1.event.id;

      // Second submission (retry with same idempotency key)
      const res2 = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'SYSTEM_WARNING',
          durationMs: 100,
          idempotencyKey: clientEventId,
          metadata: { warning: 'high_cpu' },
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res2.status).toBe(200);
      const data2 = await res2.json();
      expect(data2.isDuplicate).toBe(true);
      expect(data2.event.id).toBe(firstEventId); // Returns the exact same event!

      // Confirm only 1 row exists in DB with this client_event_id
      const countRes = await pool.query(
        `SELECT COUNT(*) FROM proctoring_events WHERE attempt_id = $1 AND metadata->>'client_event_id' = $2`,
        [attemptAId, clientEventId]
      );
      expect(Number(countRes.rows[0].count)).toBe(1);
    });
  });

  describe('6. Feature Flag Controls & Examination Continuity', () => {
    it('gracefully returns enabled: false without error when proctoring feature flag is disabled', async () => {
      setProctoringFeatureEnabled(false);
      expect(isProctoringFeatureEnabled()).toBe(false);

      const res = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'FACE_PRESENT',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.enabled).toBe(false);
      expect(data.event).toBeNull();
    });

    it('resumes event logging when feature flag is re-enabled', async () => {
      setProctoringFeatureEnabled(true);
      expect(isProctoringFeatureEnabled()).toBe(true);

      const res = await studentProctoringEventHandler(
        makeReq('POST', studentTokenA, {
          eventType: 'FACE_PRESENT',
          durationMs: 500,
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.enabled).toBe(true);
      expect(data.event).toBeDefined();
    });

    it('ensures core examination flow (start, answer, evaluate, submit) functions flawlessly with proctoring disabled', async () => {
      setProctoringFeatureEnabled(false);

      // Create new candidate for full exam regression
      const regRes = await pool.query(
        `INSERT INTO users (institution_id, email, name, password_hash, role, status)
         VALUES ($1, 'regression.student@apex.edu', 'Regression Student', 'hash', 'STUDENT', 'ACTIVE')
         ON CONFLICT (email) DO UPDATE SET status = 'ACTIVE'
         RETURNING id`,
        [INSTITUTION_A_ID]
      );
      const regStudentId = regRes.rows[0].id;

      try {
        // 1. Start attempt
        const attempt = await startOrResumeAttempt(examIdA, INSTITUTION_A_ID, regStudentId);
        expect(attempt.status).toBe('IN_PROGRESS');

        // 2. Fetch first question
        const qRes = await pool.query(
          `SELECT q.id, qo.id AS option_id
           FROM questions q
           JOIN question_options qo ON qo.question_id = q.id
           WHERE q.exam_id = $1 AND qo.is_correct = TRUE LIMIT 1`,
          [examIdA]
        );
        const q = qRes.rows[0];

        // 3. Save answer
        const saveRes = await saveStudentAnswer(attempt.id, INSTITUTION_A_ID, regStudentId, {
          questionId: q.id,
          selectedOptionId: q.option_id,
        });
        expect(saveRes.questionId).toBe(q.id);

        // 4. Submit attempt
        const evalResult = await submitExamAttempt(attempt.id, INSTITUTION_A_ID, regStudentId);
        expect(evalResult.status).toBe('SUBMITTED');
        expect(evalResult.score).toBe(20);
        expect(evalResult.percentage).toBe(100);
      } finally {
        // Clean up regression student
        await pool.query(`DELETE FROM users WHERE id = $1`, [regStudentId]);
        setProctoringFeatureEnabled(true);
      }
    });
  });
});
