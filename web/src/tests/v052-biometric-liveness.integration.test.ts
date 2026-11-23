import { describe, it, expect, beforeAll, vi } from 'vitest';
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
import { createExam, addQuestion, publishExam, startOrResumeAttempt } from '@/lib/cbt-service';
import { POST as enrollFaceHandler } from '@/app/api/student/face/enroll/route';
import { GET as getProfileRouteHandler } from '@/app/api/student/face/profile/route';
import {
  GET as getReverificationPromptHandler,
  POST as verifyFaceHandler,
} from '@/app/api/student/attempts/[attemptId]/face-verify/route';
import { GET as listVerificationsHandler } from '@/app/api/teacher/attempts/[attemptId]/face-verifications/route';
import { POST as reviewVerificationHandler } from '@/app/api/teacher/attempts/[attemptId]/face-verifications/[verificationId]/review/route';
import { POST as requestReverificationHandler } from '@/app/api/teacher/attempts/[attemptId]/request-reverification/route';
import { getAttemptProctoringEvents } from '@/lib/proctoring-service';
import {
  verifyAttemptFace,
  verifyTemplateIntegrity,
  BiometricTemplate,
  CALIBRATED_THRESHOLD_MATCH,
  CALIBRATED_THRESHOLD_UNCERTAIN,
  isReverificationDue,
  requestAttemptReverification,
  DefaultTsFaceAligner,
  ModularTsFaceRecognitionProvider,
  defaultFaceRecognitionProvider,
} from '@/lib/face-service';
import { loadBiometricTestFaces } from './fixtures/biometric-test-faces';
import { decodeTemplate, encodeTemplate } from '@/lib/biometric-privacy';

describe('DI Test v0.5.2 Acceptance Tests: Biometric Identity & Liveness Subsystem', () => {
  let pool: Pool;
  let studentTokenA: string;
  let studentTokenB: string;
  let teacherTokenA: string;
  let teacherTokenB: string;

  let examIdA: string;
  let attemptAId: string;

  // Real photographic biometric test payloads from InsightFace reference imagery
  const biometricFixtures = loadBiometricTestFaces();
  const candidateAPhoto = biometricFixtures.candidateAPhoto;
  const candidateAMatchSnapshot = biometricFixtures.candidateAMatchSnapshot;
  const impostorSnapshot = biometricFixtures.impostorSnapshot;
  const printAttackSnapshot = biometricFixtures.printAttackSnapshot;
  const videoAttackSnapshot = biometricFixtures.videoAttackSnapshot;
  const noisePhoto = biometricFixtures.noisePhoto;
  const darkPhoto = biometricFixtures.darkPhoto;
  const blankPhoto = biometricFixtures.blankPhoto;

  const makeReq = (
    method: string,
    token: string,
    body?: unknown,
    url: string = 'http://localhost:3000/api',
    headers: Record<string, string> = {}
  ) => {
    const allHeaders: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      ...headers,
    };
    if (body !== undefined) allHeaders['Content-Type'] = 'application/json';
    return new NextRequest(url, {
      method,
      headers: allHeaders,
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

    // Create and publish an exam
    const examA = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'v0.5.2 Biometric Exam',
      instructions: '1:1 Biometric Verification & Liveness Active',
      durationMinutes: 45,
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
    const attempt = await startOrResumeAttempt(examIdA, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    attemptAId = attempt.id;
  }, 30000);

  describe('1. Candidate Enrolment & Template Protection', () => {
    it('rejects blank/no-face image enrolment with 400', async () => {
      const res = await enrollFaceHandler(
        makeReq('POST', studentTokenA, { photoData: blankPhoto })
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toMatch(/no clear face/i);
    });

    it('rejects extremely dark / unusable quality image with 400', async () => {
      const res = await enrollFaceHandler(
        makeReq('POST', studentTokenA, { photoData: darkPhoto })
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error.toLowerCase()).toMatch(/no clear face|quality/);
    });

    it('Hermes Finding 2: rejects random noise image enrolment with 400', async () => {
      const res = await enrollFaceHandler(
        makeReq('POST', studentTokenA, { photoData: noisePhoto })
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toMatch(/no clear face/i);
    });

    it('successfully enrols candidate face and creates protected biometric template in DB', async () => {
      const res = await enrollFaceHandler(
        makeReq('POST', studentTokenA, { photoData: candidateAPhoto })
      );
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.profile).toBeDefined();
      expect(data.profile.status).toBe('ACTIVE');
      expect(data.profile.userId).toBe(USER_STUDENT_A_ID);

      // Verify that database has stored biometric template in face_features
      const dbRow = await pool.query(
        'SELECT face_features FROM student_face_profiles WHERE user_id = $1',
        [USER_STUDENT_A_ID]
      );
      expect(dbRow.rows[0].face_features).toBeDefined();
      expect(dbRow.rows[0].face_features.embedding).toBeUndefined();
      const template = decodeTemplate(dbRow.rows[0].face_features, INSTITUTION_A_ID, USER_STUDENT_A_ID) as BiometricTemplate;
      expect(template.dimension).toBe(512);
      expect(template.modelName).toBe('InsightFace-buffalo_l-w600k_r50');
      expect(template.signature).toBeDefined();

      // Verify template cryptographic integrity signature
      const isValid = verifyTemplateIntegrity(template, USER_STUDENT_A_ID, INSTITUTION_A_ID);
      expect(isValid).toBe(true);
    });

    it('profile endpoint NEVER returns raw embedding vectors or template payloads', async () => {
      const res = await getProfileRouteHandler(makeReq('GET', studentTokenA));
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.enrolled).toBe(true);
      expect(data.profile.status).toBe('ACTIVE');
      expect(data.profile.embedding).toBeUndefined();
      expect(data.profile.face_features).toBeUndefined();
      expect(data.profile.photo_data).toBeUndefined();
    });
  });

  describe('2. 1:1 Examination Verification Gate & Decision States', () => {
    it('verifies snapshot matching candidate enrolled face (MATCH)', async () => {
      const res = await verifyFaceHandler(
        makeReq('POST', studentTokenA, {
          snapshotData: candidateAMatchSnapshot,
          verificationType: 'PRE_EXAM',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.verification.isVerified).toBe(true);
      expect(data.verification.status).toBe('MATCH');
      expect(data.verification.confidenceScore).toBeGreaterThanOrEqual(70);
    });

    it('flags impostor snapshot with MISMATCH status and isVerified: false', async () => {
      const res = await verifyFaceHandler(
        makeReq('POST', studentTokenA, {
          snapshotData: impostorSnapshot,
          verificationType: 'PERIODIC',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.verification.isVerified).toBe(false);
      expect(data.verification.status).toBe('MISMATCH');
    });

    it('Hermes Finding 2: rejects random noise on verification with NO_FACE and isVerified: false', async () => {
      const res = await verifyFaceHandler(
        makeReq('POST', studentTokenA, {
          snapshotData: noisePhoto,
          verificationType: 'PERIODIC',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.verification.isVerified).toBe(false);
      expect(data.verification.status).toBe('NO_FACE');
    });

    it('Hermes Finding 5: fails closed (403) when stored biometric template signature is tampered', async () => {
      // Modify stored embedding in database
      const originalRow = await pool.query(
        'SELECT face_features FROM student_face_profiles WHERE user_id = $1',
        [USER_STUDENT_A_ID]
      );
      const tamperedTemplate = decodeTemplate(originalRow.rows[0].face_features, INSTITUTION_A_ID, USER_STUDENT_A_ID) as BiometricTemplate;
      tamperedTemplate.embedding = [...tamperedTemplate.embedding];
      tamperedTemplate.embedding[0] = (tamperedTemplate.embedding[0] + 0.5) % 1.0;

      await pool.query(
        'UPDATE student_face_profiles SET face_features = $1 WHERE user_id = $2',
        [JSON.stringify(encodeTemplate(tamperedTemplate, INSTITUTION_A_ID, USER_STUDENT_A_ID)), USER_STUDENT_A_ID]
      );

      try {
        const res = await verifyFaceHandler(
          makeReq('POST', studentTokenA, {
            snapshotData: candidateAMatchSnapshot,
            verificationType: 'PERIODIC',
          }),
          { params: Promise.resolve({ attemptId: attemptAId }) }
        );
        expect(res.status).toBe(403);
        const data = await res.json();
        expect(data.error).toMatch(/template signature.*failed|integrity violation/i);
      } finally {
        // Restore valid template
        await pool.query(
          'UPDATE student_face_profiles SET face_features = $1 WHERE user_id = $2',
          [JSON.stringify(originalRow.rows[0].face_features), USER_STUDENT_A_ID]
        );
      }
    });

    it('Hermes Finding 14: ensures raw snapshot_data in face_verifications remains NULL', async () => {
      const res = await pool.query(
        'SELECT snapshot_data FROM face_verifications WHERE attempt_id = $1 ORDER BY verified_at DESC LIMIT 1',
        [attemptAId]
      );
      expect(res.rows.length).toBeGreaterThan(0);
      expect(res.rows[0].snapshot_data).toBeNull();
    });

    it('Hermes Finding 16: validates verificationType before insertion (rejects invalid type with 400)', async () => {
      const res = await verifyFaceHandler(
        makeReq('POST', studentTokenA, {
          snapshotData: candidateAMatchSnapshot,
          verificationType: 'UNAUTHORIZED_TYPE',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toMatch(/invalid verificationtype/i);
    });

    it('evaluates calibrated thresholds consistency', () => {
      expect(CALIBRATED_THRESHOLD_MATCH).toBe(0.50);
      expect(CALIBRATED_THRESHOLD_UNCERTAIN).toBe(0.35);
      expect(CALIBRATED_THRESHOLD_UNCERTAIN).toBeLessThan(CALIBRATED_THRESHOLD_MATCH);
    });

    it('NON-LOCKOUT GUARANTEE: candidate attempt remains IN_PROGRESS after MISMATCH', async () => {
      const attemptCheck = await pool.query(
        'SELECT status FROM exam_attempts WHERE id = $1',
        [attemptAId]
      );
      expect(attemptCheck.rows[0].status).toBe('IN_PROGRESS');
    });
  });

  describe('3. ProctoringEvent Integration (v0.5.1 Event Bus)', () => {
    it('server-authoritatively generates FACE_VERIFIED and FACE_MISMATCH proctoring events', async () => {
      const events = await getAttemptProctoringEvents(attemptAId, INSTITUTION_A_ID, {}, pool);

      const verifiedEvent = events.find((e) => e.eventType === 'FACE_VERIFIED');
      expect(verifiedEvent).toBeDefined();
      expect(verifiedEvent?.severity).toBe('INFO');
      expect(verifiedEvent?.confidence).toBeGreaterThanOrEqual(70);
      expect(verifiedEvent?.metadata.provider).toBe('buffalo_l');

      const mismatchEvent = events.find((e) => e.eventType === 'FACE_MISMATCH');
      expect(mismatchEvent).toBeDefined();
      expect(mismatchEvent?.severity).toBe('MEDIUM');
      expect(mismatchEvent?.metadata.reviewRequired).toBe(true);

      // Verify that NO event contains raw biometric embedding vectors
      for (const ev of events) {
        expect(ev.metadata.embedding).toBeUndefined();
        expect(ev.metadata.template).toBeUndefined();
      }
    });
  });

  describe('4. Presentation Attack Detection (Liveness)', () => {
    it('Hermes Finding 8: detects printed photograph attack, reports SPOOF, and emits LIVENESS_FAILED event', async () => {
      const rec = await verifyAttemptFace(
        attemptAId,
        INSTITUTION_A_ID,
        USER_STUDENT_A_ID,
        printAttackSnapshot,
        'PERIODIC'
      );

      expect(rec.isVerified).toBe(false);
      expect(rec.status).toBe('FAILED');

      // Verify LIVENESS_FAILED event was generated
      const events = await getAttemptProctoringEvents(attemptAId, INSTITUTION_A_ID, { eventType: 'LIVENESS_FAILED' }, pool);
      expect(events.length).toBeGreaterThanOrEqual(1);
      expect(events[0].severity).toBe('MEDIUM');
      expect(events[0].metadata.reasons).toBeDefined();
    });

    it('Hermes Finding 8: client context cannot declare liveness (ignores client attackType flag)', async () => {
      // Client falsely claims LIVE on print attack
      const rec = await verifyAttemptFace(
        attemptAId,
        INSTITUTION_A_ID,
        USER_STUDENT_A_ID,
        printAttackSnapshot,
        'PERIODIC',
        { attackType: 'LIVE', bypass_liveness: true }
      );

      // Must still be detected as spoof / failed, client declaration ignored
      expect(rec.isVerified).toBe(false);
      expect(rec.status).toBe('FAILED');
    });

    it('detects prerecorded video replay attack, reports SPOOF', async () => {
      const rec = await verifyAttemptFace(
        attemptAId,
        INSTITUTION_A_ID,
        USER_STUDENT_A_ID,
        videoAttackSnapshot,
        'PERIODIC'
      );

      expect(rec.isVerified).toBe(false);
      expect(rec.status).toBe('FAILED');
    });
  });

  describe('5. Teacher Manual Review & Resolution', () => {
    let flaggedVerificationId: string;

    beforeAll(async () => {
      const verifications = await pool.query(
        'SELECT id FROM face_verifications WHERE attempt_id = $1 AND status = $2 ORDER BY verified_at DESC LIMIT 1',
        [attemptAId, 'MISMATCH']
      );
      flaggedVerificationId = verifications.rows[0].id;
    });

    it('Teacher reviews MISMATCH incident, approves legitimate candidate, and audits decision', async () => {
      const res = await reviewVerificationHandler(
        makeReq('POST', teacherTokenA, {
          decision: 'APPROVED',
          notes: 'Invigilator visually confirmed student identity in laboratory station.',
        }),
        { params: Promise.resolve({ attemptId: attemptAId, verificationId: flaggedVerificationId }) }
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.verification.isVerified).toBe(true);
      expect(data.reviewAudit.decision).toBe('APPROVED');
      expect(data.reviewAudit.reviewedBy).toBe(USER_TEACHER_A_ID);

      // Verify audit record was created in exam_audit_events
      const auditRes = await pool.query(
        'SELECT * FROM exam_audit_events WHERE attempt_id = $1 AND event_type = $2',
        [attemptAId, 'BIOMETRIC_MANUAL_REVIEW']
      );
      expect(auditRes.rows.length).toBeGreaterThanOrEqual(1);
      expect(auditRes.rows[0].details.decision).toBe('APPROVED');
    });

    it('Hermes Finding 12: manual review records are immutable (subsequent review returns 409 Conflict)', async () => {
      const secondReview = await reviewVerificationHandler(
        makeReq('POST', teacherTokenA, {
          decision: 'REJECTED',
          notes: 'Attempting to change prior decision.',
        }),
        { params: Promise.resolve({ attemptId: attemptAId, verificationId: flaggedVerificationId }) }
      );
      expect(secondReview.status).toBe(409);
      const body = await secondReview.json();
      expect(body.error).toMatch(/immutable/i);
    });

    it('Hermes Finding 12: exam_audit_events database trigger enforces append-only immutability', async () => {
      // Direct SQL UPDATE or DELETE on audit table must fail via trigger
      const auditRow = await pool.query(
        'SELECT id FROM exam_audit_events WHERE attempt_id = $1 LIMIT 1',
        [attemptAId]
      );
      const auditId = auditRow.rows[0].id;

      await expect(
        pool.query('UPDATE exam_audit_events SET severity = $1 WHERE id = $2', ['CRITICAL', auditId])
      ).rejects.toThrow(/restrict_violation|append-only/i);

      await expect(
        pool.query('DELETE FROM exam_audit_events WHERE id = $1', [auditId])
      ).rejects.toThrow(/restrict_violation|append-only/i);
    });

    it('rejects invalid review decision with 400', async () => {
      const res = await reviewVerificationHandler(
        makeReq('POST', teacherTokenA, {
          decision: 'INVALID_STATUS',
        }),
        { params: Promise.resolve({ attemptId: attemptAId, verificationId: flaggedVerificationId }) }
      );
      expect(res.status).toBe(400);
    });

    it('prevents students from accessing teacher manual review endpoint (403)', async () => {
      const res = await reviewVerificationHandler(
        makeReq('POST', studentTokenA, {
          decision: 'APPROVED',
        }),
        { params: Promise.resolve({ attemptId: attemptAId, verificationId: flaggedVerificationId }) }
      );
      expect(res.status).toBe(403);
    });
  });

  describe('6. Security, Multi-Tenant & Attempt Isolation', () => {
    it('Student B cannot verify for Student A attempt (404)', async () => {
      const res = await verifyFaceHandler(
        makeReq('POST', studentTokenB, {
          snapshotData: candidateAMatchSnapshot,
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(404);
    });

    it('Institution B teacher cannot view or review Institution A verifications (404)', async () => {
      const res = await listVerificationsHandler(
        makeReq('GET', teacherTokenB),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(404);

      const reviewRes = await reviewVerificationHandler(
        makeReq('POST', teacherTokenB, { decision: 'APPROVED' }),
        { params: Promise.resolve({ attemptId: attemptAId, verificationId: 'some-id' }) }
      );
      expect(reviewRes.status).toBe(404);
    });

    it('non-existent attempt returns 404', async () => {
      const res = await verifyFaceHandler(
        makeReq('POST', studentTokenA, {
          snapshotData: candidateAMatchSnapshot,
        }),
        { params: Promise.resolve({ attemptId: '00000000-0000-0000-0000-000000000000' }) }
      );
      expect(res.status).toBe(404);
    });

    it('rejects unauthorised requests without valid session token (401)', async () => {
      const unauthReq = new NextRequest('http://localhost:3000/api/student/face/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoData: candidateAPhoto }),
      });
      const res = await enrollFaceHandler(unauthReq);
      expect(res.status).toBe(401);

      const invalidTokenReq = new NextRequest('http://localhost:3000/api/student/face/enroll', {
        method: 'POST',
        headers: { Authorization: 'Bearer invalid-token-xyz', 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoData: candidateAPhoto }),
      });
      const invalidRes = await enrollFaceHandler(invalidTokenReq);
      expect(invalidRes.status).toBe(401);
    });

    it('Hermes Finding 13: rate limiting and idempotency protection on verification requests', async () => {
      const idempotencyKey = 'test-idemp-' + Date.now();
      const firstRes = await verifyFaceHandler(
        makeReq('POST', studentTokenA, {
          snapshotData: candidateAMatchSnapshot,
          verificationType: 'PERIODIC',
        }, 'http://localhost:3000/api', { 'Idempotency-Key': idempotencyKey }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(firstRes.status).toBe(200);
      const firstData = await firstRes.json();

      // Second identical request with same Idempotency-Key returns cached result
      const secondRes = await verifyFaceHandler(
        makeReq('POST', studentTokenA, {
          snapshotData: candidateAMatchSnapshot,
          verificationType: 'PERIODIC',
        }, 'http://localhost:3000/api', { 'Idempotency-Key': idempotencyKey }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(secondRes.status).toBe(200);
      const secondData = await secondRes.json();
      expect(secondData.idempotentReplay).toBe(true);
      expect(secondData.verification.id).toBe(firstData.verification.id);
    });
  });

  describe('7. Section 8: Re-verification Policy & Invigilator Request', () => {
    it('evaluates reverification policy: due when elapsed time exceeds policy interval', async () => {
      const statusCheck = await isReverificationDue(attemptAId, INSTITUTION_A_ID, {
        enabled: true,
        intervalMinutes: 0, // Immediately due
      });
      expect(statusCheck.due).toBe(true);
      expect(statusCheck.reason).toContain('interval reached');
    });

    it('teacher can explicitly request re-verification for an active attempt', async () => {
      const res = await requestReverificationHandler(
        makeReq('POST', teacherTokenA, {
          reason: 'Invigilator detected unusual webcam posture during section 2',
        }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.attemptId).toBe(attemptAId);
      expect(data.reason).toContain('unusual webcam posture');

      // Verify audit record was created
      const auditRes = await pool.query(
        'SELECT * FROM exam_audit_events WHERE attempt_id = $1 AND event_type = $2 ORDER BY created_at DESC LIMIT 1',
        [attemptAId, 'REVERIFICATION_REQUESTED']
      );
      expect(auditRes.rows.length).toBe(1);
    });

    it('delivers the invigilator prompt only to the attempt owner and clears it after a recorded check', async () => {
      const props = { params: Promise.resolve({ attemptId: attemptAId }) };
      const otherStudent = await getReverificationPromptHandler(makeReq('GET', studentTokenB), props);
      expect(otherStudent.status).toBe(404);

      const requested = await getReverificationPromptHandler(makeReq('GET', studentTokenA), props);
      expect(requested.status).toBe(200);
      expect(requested.headers.get('cache-control')).toBe('no-store');
      expect(await requested.json()).toEqual({ prompt: 'INVIGILATOR' });

      const completed = await verifyFaceHandler(makeReq('POST', studentTokenA, {
        snapshotData: candidateAMatchSnapshot,
        verificationType: 'PERIODIC',
      }), props);
      expect(completed.status).toBe(200);
      expect((await completed.json()).verification.isVerified).toBe(true);

      const cleared = await getReverificationPromptHandler(makeReq('GET', studentTokenA), props);
      expect(await cleared.json()).toEqual({ prompt: null });
    });

    it('returns a periodic prompt when an active candidate is due', async () => {
      const props = { params: Promise.resolve({ attemptId: attemptAId }) };
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60 * 1000);
      try {
        const due = await getReverificationPromptHandler(makeReq('GET', studentTokenA), props);
        expect(await due.json()).toEqual({ prompt: 'PERIODIC' });
      } finally {
        clock.mockRestore();
      }
    });

    it('stops prompting and rejects new requests and captures after the attempt expires', async () => {
      const props = { params: Promise.resolve({ attemptId: attemptAId }) };
      const { rows: [attempt] } = await pool.query(
        'SELECT expires_at FROM exam_attempts WHERE id = $1',
        [attemptAId]
      );
      await pool.query("UPDATE exam_attempts SET expires_at = NOW() - interval '1 minute' WHERE id = $1", [attemptAId]);
      try {
        const inactive = await getReverificationPromptHandler(makeReq('GET', studentTokenA), props);
        expect(await inactive.json()).toEqual({ prompt: null });
        const request = await requestReverificationHandler(makeReq('POST', teacherTokenA), props);
        expect(request.status).toBe(409);
        const capture = await verifyFaceHandler(makeReq('POST', studentTokenA, {
          snapshotData: candidateAMatchSnapshot,
          verificationType: 'PERIODIC',
        }), props);
        expect(capture.status).toBe(409);
      } finally {
        await pool.query('UPDATE exam_attempts SET expires_at = $2 WHERE id = $1', [attemptAId, attempt.expires_at]);
      }
    });

    it('prevents students from requesting teacher reverification (403)', async () => {
      const res = await requestReverificationHandler(
        makeReq('POST', studentTokenA, { reason: 'Unauthorized student request' }),
        { params: Promise.resolve({ attemptId: attemptAId }) }
      );
      expect(res.status).toBe(403);
    });
  });

  describe('8. Section 15: Service Unavailable Safe Failure', () => {
    it('Hermes Finding 6: fails safely with 503 rather than silently degrading to a weaker fallback', async () => {
      const originalUrl = process.env.FACE_SERVICE_URL;
      // Point to an unavailable endpoint
      process.env.FACE_SERVICE_URL = 'http://127.0.0.1:59999';

      try {
        await expect(
          verifyAttemptFace(
            attemptAId,
            INSTITUTION_A_ID,
            USER_STUDENT_A_ID,
            candidateAMatchSnapshot,
            'PERIODIC'
          )
        ).rejects.toThrow(/unavailable/i);
      } finally {
        process.env.FACE_SERVICE_URL = originalUrl;
      }
    });
  });

  describe('9. Section 2 & 4: Provider Architecture Parity & Canonical Alignment', () => {
    it('ModularTsFaceRecognitionProvider and DefaultTsFaceAligner perform canonical 112x112 processing', () => {
      const aligner = new DefaultTsFaceAligner();
      expect(aligner.targetSize).toBe(112);

      const detectedFace = {
        bbox: { x: 10, y: 10, width: 92, height: 92 },
        landmarks: {
          leftEye: [39, 43] as [number, number],
          rightEye: [73, 43] as [number, number],
          noseTip: [56, 62] as [number, number],
          mouthLeft: [42, 84] as [number, number],
          mouthRight: [70, 84] as [number, number],
        },
        confidence: 90,
        quality: { sharpness: 30, luminance: 120, contrast: 40, resolution: [112, 112] as [number, number], usable: true, reasons: [] },
      };

      const rawBuf = Buffer.from(Array.from({ length: 256 * 4 }, (_, i) => i % 256));
      const aligned = aligner.align(rawBuf, detectedFace);
      expect(aligned.width).toBe(112);
      expect(aligned.height).toBe(112);
      expect(aligned.landmarks).toBeDefined();

      expect(defaultFaceRecognitionProvider).toBeDefined();
      expect(defaultFaceRecognitionProvider.detector).toBeDefined();
      expect(defaultFaceRecognitionProvider.aligner).toBeDefined();
      expect(defaultFaceRecognitionProvider.embedder).toBeDefined();
      expect(defaultFaceRecognitionProvider.verifier).toBeDefined();
      expect(defaultFaceRecognitionProvider.liveness).toBeDefined();

      const customProvider = new ModularTsFaceRecognitionProvider(
        defaultFaceRecognitionProvider.detector,
        aligner,
        defaultFaceRecognitionProvider.embedder,
        defaultFaceRecognitionProvider.verifier,
        defaultFaceRecognitionProvider.liveness
      );
      expect(customProvider.detectFaces(rawBuf)).toBeDefined();
    });

    it('direct service requestAttemptReverification creates audit entry', async () => {
      const res = await requestAttemptReverification(
        attemptAId,
        INSTITUTION_A_ID,
        USER_TEACHER_A_ID,
        'Direct service reverification request'
      );
      expect(res.success).toBe(true);
      expect(res.attemptId).toBe(attemptAId);
    });
  });
});
