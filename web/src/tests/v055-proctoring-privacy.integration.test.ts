import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { getDatabasePool } from '@/lib/db';
import { initDatabase } from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import { applyPrivacyRetention, decodeTemplate, encodeTemplate, migrateLegacyBiometrics } from '@/lib/biometric-privacy';
import { createProctoringEvent } from '@/lib/proctoring-service';
import { attachEvidence } from '@/lib/proctor-evidence';
import { GET as getPolicy, PUT as changePolicy } from '@/app/api/admin/proctoring-privacy/route';
import { DELETE as deleteEvidence, GET as viewEvidence, POST as uploadClip } from '@/app/api/proctoring/evidence/[eventId]/route';

const db = getDatabasePool();
const tenant = randomUUID();
const otherTenant = randomUUID();
const admin = randomUUID();
const teacher = randomUUID();
const otherTeacher = randomUUID();
const student = randomUUID();
const heldStudent = randomUUID();
const exam = randomUUID();
const currentAttempt = randomUUID();
const oldAttempt = randomUUID();
const heldAttempt = randomUUID();
const template = { embedding: [0.13, 1.56], signature: 'fixture' };
// A one-second VP8 WebM of a synthetic blue rectangle.
const clip = Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggEl7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjIuMTIuMTAxV0GNTGF2ZjYyLjEyLjEwMUSJiECPQAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYggq0f/uN2Vw5yBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhA7msoDgkLCBELqBEJqBAlWwhFW5gQESVMNn2HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjIuMTIuMTAxc3OyY8CLY8WIIKtH/7jdlcNnyKFFo4dFTkNPREVSRIeUTGF2YzYyLjI4LjEwMSBsaWJ2cHgfQ7Z1QIbngQCjvIEAAICwAgCdASoQABAAAEcIhYWIhYSIAgICdaoD+AIM/SgA/v9NEv/8WFfxYV/FhX/xYV/8/M7txfzmAKOVgQD6ALEBAAUQrAAYABhYL/QACAAAo5WBAfQAsQEABRCsABgAGFgv9AAIAACjlYEC7gCxAQAFEKwAGAAYWC/0AAgAAA==', 'base64');
const image = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
let adminToken: string;
let teacherToken: string;
let otherToken: string;
let studentToken: string;

function request(token: string, method: string, body?: object) {
  return new Request('http://localhost:3000/api', {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
}

const mode = (evidenceMode: string) => changePolicy(request(adminToken, 'PUT', {
  action: 'policy', policy: { templateDays: 60, eventDays: 90, evidenceMode },
}));

function upload(eventId: string, data = clip, token = studentToken) {
  const context = { params: Promise.resolve({ eventId }) };
  return uploadClip(new Request('http://localhost:3000/api', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'video/webm' },
    body: new Uint8Array(data),
  }), context);
}

async function newObservation(attemptId = currentAttempt, candidate = student) {
  const { event } = await createProctoringEvent({
    attemptId, eventType: 'MULTIPLE_FACES', durationMs: 3000,
    idempotencyKey: randomUUID(),
    metadata: { observationSource: 'webcam-analysis', transition: 'THRESHOLD_CROSSED' },
  }, { institutionId: tenant, userId: candidate, role: 'SYSTEM', isTrustedService: true });
  if (!event) throw new Error('Observation was not recorded');
  return event.id;
}

describe('v0.5.5 evidence and privacy', () => {
  beforeAll(async () => {
    await initDatabase(db);
    await db.query("INSERT INTO institutions (id, name, slug) VALUES ($1, 'Evidence Fixture', $1::uuid::text), ($2, 'Another Fixture', $2::uuid::text)", [tenant, otherTenant]);
    for (const user of [
      { id: admin, role: 'ADMIN', institutionId: tenant },
      { id: teacher, role: 'TEACHER', institutionId: tenant },
      { id: otherTeacher, role: 'TEACHER', institutionId: otherTenant },
      { id: student, role: 'STUDENT', institutionId: tenant },
      { id: heldStudent, role: 'STUDENT', institutionId: tenant },
    ]) {
      await db.query(`INSERT INTO users (id, institution_id, email, name, password_hash, role)
        VALUES ($1, $2, $1::uuid::text || '@example.test', 'Privacy Fixture', 'unused', $3)`,
      [user.id, user.institutionId, user.role]);
    }
    await db.query(`INSERT INTO exams (id, institution_id, created_by, title, duration_minutes, total_marks, status)
      VALUES ($1, $2, $3, 'Evidence fixture exam', 30, 1, 'DRAFT')`, [exam, tenant, teacher]);
    await db.query(`INSERT INTO exam_attempts (id, institution_id, exam_id, student_id, status, started_at, expires_at)
      VALUES ($1, $2, $3, $4, 'IN_PROGRESS', NOW(), NOW() + interval '30 minutes')`, [currentAttempt, tenant, exam, student]);
    [adminToken, teacherToken, otherToken, studentToken] = await Promise.all(
      [admin, teacher, otherTeacher, student].map(id => createSession(id)),
    );
  });

  it('defaults to metadata and limits policy changes and evidence access by role and institution', async () => {
    const defaults = await getPolicy(request(adminToken, 'GET'));
    expect(await defaults.json()).toEqual({ templateDays: 60, eventDays: 90, evidenceMode: 'metadata' });

    const eventId = await newObservation();
    const context = { params: Promise.resolve({ eventId }) };
    expect(await attachEvidence(tenant, student, eventId, 'snapshot', image)).toBe(false);
    const denied = await changePolicy(request(teacherToken, 'PUT', {
      action: 'policy', policy: { evidenceMode: 'snapshot', templateDays: 60, eventDays: 90 },
    }));
    expect(denied.status).toBe(403);

    expect((await mode('snapshot')).status).toBe(200);
    expect(await attachEvidence(tenant, student, eventId, 'snapshot', image)).toBe(true);
    const { rows: [stored] } = await db.query('SELECT payload FROM proctoring_evidence WHERE event_id = $1', [eventId]);
    expect(stored.payload.equals(image)).toBe(false);
    expect((await viewEvidence(request(studentToken, 'GET'), context)).status).toBe(403);
    expect((await viewEvidence(request(otherToken, 'GET'), context)).status).toBe(404);

    const reviewed = await viewEvidence(request(teacherToken, 'GET'), context);
    expect(reviewed.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await reviewed.arrayBuffer())).toEqual(image);
    expect((await deleteEvidence(request(teacherToken, 'DELETE'), context)).status).toBe(403);
    expect((await deleteEvidence(request(adminToken, 'DELETE'), context)).status).toBe(204);
    expect((await viewEvidence(request(teacherToken, 'GET'), context)).status).toBe(404);
    const { rows } = await db.query('SELECT actor_id, action FROM proctoring_privacy_audit WHERE institution_id = $1 AND subject_id = $2', [tenant, eventId]);
    expect(rows).toEqual(expect.arrayContaining([
      { actor_id: student, action: 'EVIDENCE_CAPTURED' },
      { actor_id: teacher, action: 'EVIDENCE_VIEWED' },
      { actor_id: admin, action: 'EVIDENCE_DELETED' },
    ]));
  });

  it('accepts only bounded video clips for recent eligible events in clip mode', async () => {
    expect((await mode('clip')).status).toBe(200);
    const eventId = await newObservation();
    const context = { params: Promise.resolve({ eventId }) };
    expect((await upload(eventId, Buffer.from('not video'))).status).toBe(400);
    expect((await upload(eventId, Buffer.alloc(2_000_001))).status).toBe(413);
    expect((await upload(eventId)).status).toBe(204);
    const reviewed = await viewEvidence(request(teacherToken, 'GET'), context);
    expect(reviewed.headers.get('content-type')).toBe('video/webm');
    expect(Buffer.from(await reviewed.arrayBuffer())).toEqual(clip);
    await mode('metadata');
    expect((await upload(await newObservation())).status).toBe(404);
  });

  it('rejects another candidate’s upload for a recent observation', async () => {
    expect((await mode('clip')).status).toBe(200);
    const eventId = await newObservation();
    const otherStudentToken = await createSession(heldStudent);
    expect((await upload(eventId, clip, otherStudentToken)).status).toBe(404);
    expect((await upload(eventId)).status).toBe(204);
  });

  it('rejects an upload after the capture window and leaves the event without evidence', async () => {
    expect((await mode('clip')).status).toBe(200);
    const eventId = await newObservation();
    await db.query("UPDATE proctoring_events SET server_created_at = NOW() - interval '31 seconds' WHERE id = $1", [eventId]);

    expect((await upload(eventId)).status).toBe(404);
    const { rows } = await db.query('SELECT evidence_id FROM proctoring_events WHERE id = $1', [eventId]);
    expect(rows).toEqual([{ evidence_id: null }]);
    expect((await db.query('SELECT 1 FROM proctoring_evidence WHERE event_id = $1', [eventId])).rowCount).toBe(0);
  });

  it('stores and audits exactly one clip when concurrent uploads target the same event', async () => {
    expect((await mode('clip')).status).toBe(200);
    const eventId = await newObservation();
    const responses = await Promise.all([upload(eventId), upload(eventId)]);
    expect(responses.map(response => response.status).sort()).toEqual([204, 404]);

    const captures = await db.query(
      "SELECT actor_id FROM proctoring_privacy_audit WHERE institution_id = $1 AND subject_id = $2 AND action = 'EVIDENCE_CAPTURED'",
      [tenant, eventId],
    );
    expect(captures.rows).toEqual([{ actor_id: student }]);
    const context = { params: Promise.resolve({ eventId }) };
    const reviewed = await viewEvidence(request(teacherToken, 'GET'), context);
    expect(reviewed.status).toBe(200);
    expect(Buffer.from(await reviewed.arrayBuffer())).toEqual(clip);
  });

  it('migrates legacy templates and expires evidence and templates separately, honoring a hold', async () => {
    const secondExam = randomUUID();
    await db.query(`INSERT INTO exams (id, institution_id, created_by, title, duration_minutes, total_marks, status)
      VALUES ($1, $2, $3, 'Expired fixture exam', 30, 1, 'DRAFT')`, [secondExam, tenant, teacher]);
    for (const [id, candidate] of [[oldAttempt, student], [heldAttempt, heldStudent]]) {
      await db.query(`INSERT INTO exam_attempts (id, institution_id, exam_id, student_id, status, started_at, expires_at)
        VALUES ($1, $2, $3, $4, 'IN_PROGRESS', NOW(), NOW() + interval '30 minutes')`, [id, tenant, secondExam, candidate]);
      await db.query(`INSERT INTO student_face_profiles (institution_id, user_id, photo_data, face_features, enrolled_at)
        VALUES ($1, $2, 'legacy sensitive photo', $3, NOW() - interval '100 days')`, [tenant, candidate, template]);
    }
    expect(await migrateLegacyBiometrics(tenant)).toBe(2);
    const { rows: [migrated] } = await db.query('SELECT photo_data, face_features FROM student_face_profiles WHERE user_id = $1', [student]);
    expect(migrated.photo_data).toBe('');
    expect(migrated.face_features.embedding).toBeUndefined();
    expect(decodeTemplate(migrated.face_features, tenant, student)).toEqual(template);
    expect(() => decodeTemplate(migrated.face_features, otherTenant, student)).toThrow(/integrity/i);

    await mode('snapshot');
    const savedEvidence = await newObservation(oldAttempt);
    expect(await attachEvidence(tenant, student, savedEvidence, 'snapshot', image)).toBe(true);
    await db.query(`UPDATE exam_attempts SET status = 'SUBMITTED', started_at = NOW() - interval '96 days',
      expires_at = NOW() - interval '95 days', submitted_at = NOW() - interval '95 days' WHERE id IN ($1, $2)`,
    [oldAttempt, heldAttempt]);

    expect((await changePolicy(request(adminToken, 'PUT', { action: 'hold', studentId: heldStudent, hold: true }))).status).toBe(204);
    expect((await changePolicy(request(adminToken, 'PUT', { action: 'delete', studentId: heldStudent }))).status).toBe(409);
    expect((await applyPrivacyRetention(tenant)).events).toBe(1);
    expect((await db.query('SELECT 1 FROM proctoring_evidence WHERE event_id = $1', [savedEvidence])).rowCount).toBe(0);
    expect((await db.query('SELECT 1 FROM student_face_profiles WHERE user_id IN ($1, $2)', [student, heldStudent])).rowCount).toBe(2);

    await db.query("UPDATE exam_attempts SET status = 'SUBMITTED', started_at = NOW() - interval '62 days', expires_at = NOW() - interval '61 days', submitted_at = NOW() - interval '61 days' WHERE id = $1", [currentAttempt]);
    expect((await applyPrivacyRetention(tenant)).templates).toBe(1);
    expect((await db.query('SELECT 1 FROM student_face_profiles WHERE user_id = $1', [heldStudent])).rowCount).toBe(1);
    const protectedRecord = encodeTemplate(template, tenant, heldStudent);
    expect(protectedRecord.protectedTemplate).not.toContain('embedding');
  });
});
