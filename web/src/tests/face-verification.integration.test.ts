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
import { POST as enrollFaceHandler } from '@/app/api/student/face/enroll/route';
import { GET as getProfileRouteHandler } from '@/app/api/student/face/profile/route';
import { POST as verifyFaceHandler } from '@/app/api/student/attempts/[attemptId]/face-verify/route';
import { GET as listVerificationsHandler } from '@/app/api/teacher/attempts/[attemptId]/face-verifications/route';
import { POST as startAttemptHandler } from '@/app/api/student/exams/[examId]/start/route';

describe('Phase 07 Acceptance Tests: Candidate Face Verification', () => {
  let pool: Pool;
  let studentTokenA: string;
  let studentTokenB: string;
  let teacherTokenA: string;
  let teacherTokenB: string;

  let examId: string;
  let attemptId: string;

  // Generate deterministic synthetic image base64
  const validPhotoA = Buffer.from(
    Array.from({ length: 256 * 4 }, (_, i) => i % 256)
  ).toString('base64');

  const validPhotoAMatch = Buffer.from(
    Array.from({ length: 256 * 4 }, (_, i) => i % 256)
  ).toString('base64');

  const blankPhoto = Buffer.from(new Uint8Array(100)).toString('base64');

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

    // Create published exam
    const exam = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Biometric Verified Exam',
      instructions: 'Face verification required.',
      durationMinutes: 30,
      totalMarks: 10,
      negativeMarking: 0,
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    });
    examId = exam.id;

    await addQuestion(examId, INSTITUTION_A_ID, {
      text: 'What is 2 + 2?',
      marks: 10,
      options: [
        { label: 'A', text: '3', isCorrect: false },
        { label: 'B', text: '4', isCorrect: true },
        { label: 'C', text: '5', isCorrect: false },
        { label: 'D', text: '6', isCorrect: false },
      ],
    });

    await publishExam(examId, INSTITUTION_A_ID);

    // Student A starts attempt
    const startRes = await startAttemptHandler(req('POST', studentTokenA), {
      params: Promise.resolve({ examId }),
    });
    const startData = await startRes.json();
    attemptId = startData.attempt.id;
  });

  describe('1. Candidate Face Enrollment', () => {
    it('rejects flat/blank image enrollment with 400', async () => {
      const res = await enrollFaceHandler(
        req('POST', studentTokenA, { photoData: blankPhoto })
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('No clear face detected');
    });

    it('successfully enrolls valid candidate facial photo', async () => {
      const res = await enrollFaceHandler(
        req('POST', studentTokenA, { photoData: validPhotoA })
      );
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.profile).toBeDefined();
      expect(data.profile.status).toBe('ACTIVE');
      expect(data.profile.userId).toBe(USER_STUDENT_A_ID);
    });

    it('profile endpoint reports enrollment status', async () => {
      const res = await getProfileRouteHandler(req('GET', studentTokenA));
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.enrolled).toBe(true);
      expect(data.profile.status).toBe('ACTIVE');
    });
  });

  describe('2. Examination Attempt Face Verification Gate', () => {
    it('verifies snapshot matching candidate enrolled face (MATCH)', async () => {
      const res = await verifyFaceHandler(
        req('POST', studentTokenA, {
          snapshotData: validPhotoAMatch,
          verificationType: 'PRE_EXAM',
        }),
        { params: Promise.resolve({ attemptId }) }
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.verification.isVerified).toBe(true);
      expect(data.verification.status).toBe('MATCH');
      expect(data.verification.confidenceScore).toBeGreaterThanOrEqual(70);
    });

    it('flags blank/no-face snapshot with NO_FACE status and isVerified: false', async () => {
      const res = await verifyFaceHandler(
        req('POST', studentTokenA, {
          snapshotData: blankPhoto,
          verificationType: 'PERIODIC',
        }),
        { params: Promise.resolve({ attemptId }) }
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.verification.isVerified).toBe(false);
      expect(data.verification.status).toBe('NO_FACE');
    });

    it('Student B cannot submit verification for Student A attempt (404)', async () => {
      const res = await verifyFaceHandler(
        req('POST', studentTokenB, {
          snapshotData: validPhotoAMatch,
        }),
        { params: Promise.resolve({ attemptId }) }
      );
      expect(res.status).toBe(404);
    });
  });

  describe('3. Teacher Biometric Audit & Tenancy', () => {
    it('Teacher A can audit all face verification captures for attempt', async () => {
      const res = await listVerificationsHandler(
        req('GET', teacherTokenA),
        { params: Promise.resolve({ attemptId }) }
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.verifications.length).toBe(2);
      expect(data.verifications[0].status).toBeDefined();
    });

    it('Teacher B cannot audit Teacher A attempt verifications (404)', async () => {
      const res = await listVerificationsHandler(
        req('GET', teacherTokenB),
        { params: Promise.resolve({ attemptId }) }
      );
      expect(res.status).toBe(404);
    });
  });
});
