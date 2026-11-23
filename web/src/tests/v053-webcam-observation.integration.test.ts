import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as receipt, POST as observe } from '@/app/api/student/attempts/[attemptId]/webcam-observations/route';
import { POST as report } from '@/app/api/student/attempts/[attemptId]/proctoring-events/route';
import { createSession } from '@/lib/auth';
import { addQuestion, createExam, publishExam, startOrResumeAttempt, submitExamAttempt } from '@/lib/cbt-service';
import { INSTITUTION_A_ID, USER_STUDENT_A_ID, USER_STUDENT_A2_ID, USER_TEACHER_A_ID, seedDatabase } from '@/lib/db-schema';
import { getAttemptProctoringEvents } from '@/lib/proctoring-service';
import { getDatabasePool } from '@/lib/db';
import { resetRateLimit } from '@/lib/rate-limit';
import { processWebcamJob } from '@/lib/webcam-jobs';
import { setProctoringFeatureEnabled } from '@/lib/proctoring-config';

const normalPose = { pitch: 0, yaw: 0, roll: 0 };
const frame = { kind: 'frame', image: 'data:image/jpeg;base64,YWJj' };
const unavailable = { kind: 'camera-unavailable' };
let token: string;
let otherToken: string;
let examId: string;

function request(body: object, studentToken = token) {
  return new NextRequest('http://localhost/api', {
    method: 'POST',
    headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('v0.5.3 webcam observations', () => {
  beforeAll(async () => {
    await seedDatabase();
    token = await createSession(USER_STUDENT_A_ID);
    otherToken = await createSession(USER_STUDENT_A2_ID);
  });

  beforeEach(async () => {
    const exam = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Webcam observation test',
      instructions: 'Sampled test frames',
      durationMinutes: 45, totalMarks: 1, negativeMarking: 0,
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    examId = exam.id;
    await addQuestion(examId, INSTITUTION_A_ID, {
      text: 'Which option is correct?', marks: 1,
      options: [
        { label: 'A', text: 'First', isCorrect: true },
        { label: 'B', text: 'Second', isCorrect: false },
        { label: 'C', text: 'Third', isCorrect: false },
        { label: 'D', text: 'Fourth', isCorrect: false },
      ],
    });
    await publishExam(examId, INSTITUTION_A_ID);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    setProctoringFeatureEnabled(null);
  });

  it('persists sustained face count, pose, mouth movement and camera state as metadata events', async () => {
    const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    const props = { params: Promise.resolve({ attemptId: attempt.id }) };
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    const inference = vi.spyOn(globalThis, 'fetch');
    vi.stubEnv('PROCTORING_SAMPLE_INTERVAL_MS', '1000');
    vi.stubEnv('PROCTORING_MAX_YAW_DEG', '25');
    vi.stubEnv('PROCTORING_MAX_PITCH_DEG', '25');
    vi.stubEnv('PROCTORING_MAX_ROLL_DEG', '25');
    vi.stubEnv('PROCTORING_MOUTH_MOVEMENT_DELTA', '0.04');
    for (const signal of ['FACE_PRESENT', 'FACE_ABSENT', 'MULTIPLE_FACES', 'CAMERA_LOST', 'LOOKING_AWAY', 'HEAD_TILT', 'POSSIBLE_SPEECH']) {
      vi.stubEnv(`PROCTORING_${signal}_MIN_DURATION_MS`, '2000');
    }

    let time = start;
    async function sendFrame(faceCount: number, pose = normalPose, mouthOpening = 0) {
      clock.mockReturnValue(time);
      time += 1000;
      inference.mockResolvedValueOnce(Response.json({
        faceCount, pose: faceCount === 1 ? pose : null, mouthOpening,
        confidence: faceCount > 0 ? 90 : null,
      }));
      expect((await observe(request(frame), props)).status).toBe(200);
    }
    const events = () => getAttemptProctoringEvents(attempt.id, INSTITUTION_A_ID);

    await sendFrame(0);
    await sendFrame(1);
    await sendFrame(1);
    expect(await events()).toHaveLength(0);
    await sendFrame(1);
    expect((await events()).map(event => event.eventType)).toEqual(['FACE_PRESENT']);

    for (let i = 0; i < 3; i++) await sendFrame(0);
    for (let i = 0; i < 3; i++) await sendFrame(2);
    for (let i = 0; i < 3; i++) await sendFrame(1, { pitch: 0, yaw: 36, roll: -32 });
    for (const mouth of [0.02, 0.12, 0.02, 0.12]) await sendFrame(1, normalPose, mouth);

    for (let i = 0; i < 3; i++) {
      clock.mockReturnValue(time);
      time += 1000;
      expect((await observe(request(unavailable), props)).status).toBe(200);
    }

    const observed = (await events()).filter(event => event.metadata.transition === 'THRESHOLD_CROSSED');
    expect(new Set(observed.map(event => event.eventType))).toEqual(new Set([
      'FACE_PRESENT', 'FACE_ABSENT', 'MULTIPLE_FACES', 'LOOKING_AWAY', 'HEAD_TILT', 'POSSIBLE_SPEECH', 'CAMERA_LOST',
    ]));
    expect(observed.every(event => event.durationMs >= 2000 && event.evidenceId === null)).toBe(true);
    expect(observed.find(event => event.eventType === 'LOOKING_AWAY')?.metadata.pose).toEqual({
      pitch: 0, yaw: 36, roll: -32,
    });
    expect(observed.find(event => event.eventType === 'POSSIBLE_SPEECH')?.confidence).toBeNull();
  });

  it('starts a fresh duration window after a gap in webcam samples', async () => {
    const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    const props = { params: Promise.resolve({ attemptId: attempt.id }) };
    vi.stubEnv('PROCTORING_SAMPLE_INTERVAL_MS', '1000');
    vi.stubEnv('PROCTORING_FACE_ABSENT_MIN_DURATION_MS', '2000');
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
      faceCount: 0, pose: null, mouthOpening: null, confidence: null,
    }));

    for (const elapsed of [0, 1000, 5000, 6000]) {
      clock.mockReturnValue(start + elapsed);
      expect((await observe(request(frame), props)).status).toBe(200);
      expect(await getAttemptProctoringEvents(attempt.id, INSTITUTION_A_ID)).toEqual([]);
    }

    clock.mockReturnValue(start + 7000);
    expect((await observe(request(frame), props)).status).toBe(200);
    expect(await getAttemptProctoringEvents(attempt.id, INSTITUTION_A_ID)).toEqual([
      expect.objectContaining({
        eventType: 'FACE_ABSENT', durationMs: 2000,
        metadata: expect.objectContaining({ transition: 'THRESHOLD_CROSSED' }),
      }),
    ]);
  });

  it('rejects an overlapping sample while inference is in flight and accepts the next scheduled sample', async () => {
    const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    const props = { params: Promise.resolve({ attemptId: attempt.id }) };
    vi.stubEnv('PROCTORING_SAMPLE_INTERVAL_MS', '1000');
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    const pending = Promise.withResolvers<Response>();
    const measuredFrame = () => Response.json({
      faceCount: 1, pose: normalPose, mouthOpening: null, confidence: 90,
    });
    const inference = vi.spyOn(globalThis, 'fetch')
      .mockReturnValueOnce(pending.promise)
      .mockImplementation(async () => measuredFrame());
    const first = observe(request(frame), props);

    try {
      await vi.waitFor(() => expect(inference).toHaveBeenCalledTimes(1));
      clock.mockReturnValue(start + 1000);
      expect((await observe(request(frame), props)).status).toBe(429);
      expect(inference).toHaveBeenCalledTimes(1);
    } finally {
      pending.resolve(measuredFrame());
      await first;
    }

    expect((await first).status).toBe(200);
    expect((await observe(request(frame), props)).status).toBe(200);
    expect(inference).toHaveBeenCalledTimes(2);
  });

  it('protects attempt access and reserves analysis provenance for the sampling route', async () => {
    const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    const props = { params: Promise.resolve({ attemptId: attempt.id }) };
    expect((await observe(request(unavailable, otherToken), props)).status).toBe(404);
    expect((await observe(request({ kind: 'frame', image: 'invalid' }), props)).status).toBe(400);
    const legacy = await report(request({
      eventType: 'LOOKING_AWAY', durationMs: 4000,
      metadata: { observationSource: 'webcam-analysis' },
    }), props);
    expect(legacy.status).toBe(200);
    expect((await legacy.json()).event.metadata.observationSource).toBeUndefined();
  });

  it('keeps submission available when face analysis fails and stops observing submitted attempts', async () => {
    const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    const props = { params: Promise.resolve({ attemptId: attempt.id }) };
    vi.stubEnv('PROCTORING_SAMPLE_INTERVAL_MS', '1000');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 30_000);
    const inference = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('unavailable'));
    expect((await observe(request(frame), props)).status).toBe(503);
    await submitExamAttempt(attempt.id, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    const closed = await observe(request(frame), props);
    expect(await closed.json()).toEqual({ enabled: true, active: false });
    expect(inference).toHaveBeenCalledTimes(1);
  });

  it('commits encrypted samples, deduplicates receipts and retries against a bounded queue', async () => {
    vi.stubEnv('WEBCAM_QUEUE_ENABLED', 'true');
    vi.stubEnv('WEBCAM_QUEUE_CAPACITY', '1');
    const db = getDatabasePool();
    const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    const props = { params: Promise.resolve({ attemptId: attempt.id }) };
    const sampleId = randomUUID();
    const send = (key: string) => {
      const req = request(frame);
      req.headers.set('Idempotency-Key', key);
      return observe(req, props);
    };
    const inference = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ faceCount: 1, pose: null, mouthOpening: null, confidence: 90 }));
    try {
      const accepted = await send(sampleId);
      expect(accepted.status).toBe(202);
      const { jobId } = await accepted.json();
      const { rows: [job] } = await db.query('SELECT payload, status FROM webcam_jobs WHERE id = $1', [jobId]);
      expect(job.status).toBe('pending');
      expect(job.payload.equals(Buffer.from('abc'))).toBe(false);
      expect(inference).not.toHaveBeenCalled();
      expect(await (await send(sampleId)).json()).toMatchObject({ jobId, jobStatus: 'pending' });
      const overloaded = await send(randomUUID());
      expect(overloaded.status).toBe(503);
      expect(overloaded.headers.get('Retry-After')).toBe('2');

      expect(await processWebcamJob()).toBe(true);
      // A worker disappeared after leasing the retried frame.
      await db.query("UPDATE webcam_jobs SET available_at = NOW(), lease = gen_random_uuid() WHERE id = $1", [jobId]);
      const claims = await Promise.all([processWebcamJob(), processWebcamJob()]);
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect(inference).toHaveBeenCalledTimes(2);
      const url = `http://localhost/api/webcam?job=${jobId}`;
      const get = (studentToken: string) => receipt(new NextRequest(url, {
        headers: { Authorization: `Bearer ${studentToken}` },
      }), props);
      expect(await (await get(token)).json()).toMatchObject({ jobId, jobStatus: 'done' });
      expect((await get(otherToken)).status).toBe(404);
      expect((await db.query('SELECT payload FROM webcam_jobs WHERE id = $1', [jobId])).rows[0].payload).toBeNull();
    } finally {
      await db.query('DELETE FROM webcam_jobs WHERE attempt_id = $1', [attempt.id]);
    }
  });

  it('stores the snapshot and audit before completing a job captured before submission', async () => {
    vi.stubEnv('WEBCAM_QUEUE_ENABLED', 'true');
    vi.stubEnv('PROCTORING_SAMPLE_INTERVAL_MS', '5000');
    await resetRateLimit(`webcam:${USER_STUDENT_A_ID}`);
    const db = getDatabasePool();
    const attempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    const props = { params: Promise.resolve({ attemptId: attempt.id }) };
    await resetRateLimit(`webcam:${USER_STUDENT_A2_ID}`);
    const { rows: [oldPolicy] } = await db.query(
      'SELECT evidence_mode FROM proctoring_privacy_policies WHERE institution_id = $1', [INSTITUTION_A_ID],
    );
    await db.query(`INSERT INTO proctoring_privacy_policies (institution_id, evidence_mode)
      VALUES ($1, 'snapshot') ON CONFLICT (institution_id) DO UPDATE SET evidence_mode = 'snapshot'`, [INSTITUTION_A_ID]);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ faceCount: 0, pose: null, mouthOpening: null, confidence: null }));
    try {
      const first = await observe(request(frame), props);
      expect(first.status).toBe(202);
      const { jobId } = await first.json();
      await db.query("UPDATE webcam_jobs SET received_at = NOW() - interval '5 seconds', available_at = NOW() + interval '5 seconds' WHERE id = $1", [jobId]);
      const second = await observe(request(frame), props);
      expect(second.status).toBe(202);
      const { jobId: snapshotJob } = await second.json();
      expect((await observe(request(frame), props)).status).toBe(503);

      // A delayed head frame keeps its successor in order while other
      // candidates can still use the workers.
      const otherAttempt = await startOrResumeAttempt(examId, INSTITUTION_A_ID, USER_STUDENT_A2_ID);
      const otherProps = { params: Promise.resolve({ attemptId: otherAttempt.id }) };
      const other = await observe(request(frame, otherToken), otherProps);
      expect(other.status).toBe(202);
      const { jobId: otherJob } = await other.json();
      try {
        expect(await processWebcamJob()).toBe(true);
        expect((await db.query('SELECT status FROM webcam_jobs WHERE id = $1', [otherJob])).rows[0].status).toBe('done');
        expect(await processWebcamJob()).toBe(false);
      } finally {
        await db.query('DELETE FROM webcam_jobs WHERE id = $1', [otherJob]);
      }
      await db.query("UPDATE webcam_jobs SET available_at = NOW() WHERE id = $1", [jobId]);
      expect(await processWebcamJob()).toBe(true);
      await db.query("UPDATE webcam_jobs SET received_at = NOW() - interval '500 milliseconds' WHERE id = $1", [snapshotJob]);
      expect((await observe(request(unavailable), props)).status).toBe(200);
      await submitExamAttempt(attempt.id, INSTITUTION_A_ID, USER_STUDENT_A_ID);
      expect(await processWebcamJob()).toBe(true);
      expect((await db.query('SELECT status, payload FROM webcam_jobs WHERE id = $1', [snapshotJob])).rows[0])
        .toEqual({ status: 'done', payload: null });
      const { rows: [stored] } = await db.query(
        `SELECT ev.evidence_id, evidence.kind, audit.action
         FROM proctoring_events ev JOIN proctoring_evidence evidence ON evidence.event_id = ev.id
         JOIN proctoring_privacy_audit audit ON audit.subject_id = ev.id
         WHERE ev.attempt_id = $1 AND ev.event_type = 'FACE_ABSENT'`, [attempt.id],
      );
      expect(stored).toMatchObject({ kind: 'snapshot', action: 'EVIDENCE_CAPTURED' });
    } finally {
      await db.query('DELETE FROM webcam_jobs WHERE attempt_id = $1', [attempt.id]);
      if (oldPolicy) {
        await db.query('UPDATE proctoring_privacy_policies SET evidence_mode = $2 WHERE institution_id = $1',
          [INSTITUTION_A_ID, oldPolicy.evidence_mode]);
      } else {
        await db.query('DELETE FROM proctoring_privacy_policies WHERE institution_id = $1', [INSTITUTION_A_ID]);
      }
    }
  });

});
