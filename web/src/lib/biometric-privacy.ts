import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ServiceError } from './cbt-service';
import { getDatabasePool } from './db';

export type EvidenceMode = 'metadata' | 'snapshot' | 'clip';

export interface PrivacyPolicy {
  templateDays: number;
  eventDays: number;
  evidenceMode: EvidenceMode;
}

export interface PrivacyAuditEntry {
  id: string;
  action: string;
  actor: string;
  subjectId: string | null;
  createdAt: string;
}

const defaults: PrivacyPolicy = { templateDays: 60, eventDays: 90, evidenceMode: 'metadata' };
const contextPrefix = 'di-test:biometric:v1';
const nonceSize = 12;
const tagSize = 16;

function encryptionKey() {
  const value = process.env.BIOMETRIC_ENCRYPTION_KEY;
  if (!value || !/^[0-9a-f]{64}$/i.test(value)) {
    throw new ServiceError('Biometric encryption is not configured.', 503);
  }
  return Buffer.from(value, 'hex');
}

export function sealBiometric(data: Buffer, institutionId: string, subjectId: string, purpose: string) {
  const nonce = randomBytes(nonceSize);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), nonce);
  cipher.setAAD(Buffer.from(`${contextPrefix}:${institutionId}:${subjectId}:${purpose}`));
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
}

export function openBiometric(data: Buffer, institutionId: string, subjectId: string, purpose: string) {
  const key = encryptionKey();
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, nonceSize));
    decipher.setAAD(Buffer.from(`${contextPrefix}:${institutionId}:${subjectId}:${purpose}`));
    decipher.setAuthTag(data.subarray(nonceSize, nonceSize + tagSize));
    return Buffer.concat([decipher.update(data.subarray(nonceSize + tagSize)), decipher.final()]);
  } catch {
    throw new ServiceError('Biometric data failed its integrity check.', 403);
  }
}

export function biometricsServiceUrl() {
  const configured = new URL(process.env.FACE_SERVICE_URL || 'http://localhost:8000');
  if (!['http:', 'https:'].includes(configured.protocol) ||
      (process.env.NODE_ENV === 'production' && configured.protocol !== 'https:')) {
    throw new ServiceError('Biometric processing requires a secure service endpoint.', 503);
  }
  return configured.href.replace(/\/$/, '');
}

export async function auditPrivacy(
  institutionId: string, actorId: string | null, action: string,
  subjectId: string | null, detail: Record<string, unknown> = {},
  db: Pool | PoolClient = getDatabasePool(),
) {
  await db.query(
    `INSERT INTO proctoring_privacy_audit (institution_id, actor_id, action, subject_id, detail)
     VALUES ($1, $2, $3, $4, $5)`,
    [institutionId, actorId, action, subjectId, JSON.stringify(detail)],
  );
}

export function enforceSecureRequest(request: Request) {
  if (process.env.NODE_ENV === 'production' && new URL(request.url).protocol !== 'https:') {
    throw new ServiceError('Biometric data requires HTTPS.', 403);
  }
}

export async function getPrivacyPolicy(institutionId: string, db: Pool | PoolClient = getDatabasePool()): Promise<PrivacyPolicy> {
  const { rows: [policy] } = await db.query(
    `SELECT template_days AS "templateDays", event_days AS "eventDays", evidence_mode AS "evidenceMode"
     FROM proctoring_privacy_policies WHERE institution_id = $1`, [institutionId],
  );
  return policy ?? { ...defaults };
}

export async function listPrivacyAudit(institutionId: string): Promise<PrivacyAuditEntry[]> {
  const { rows } = await getDatabasePool().query(
    `SELECT a.id, a.action, COALESCE(u.name, a.actor_id::text, 'Retention worker') AS actor,
            a.subject_id AS "subjectId", a.created_at AS "createdAt"
       FROM proctoring_privacy_audit a
       LEFT JOIN users u ON u.id = a.actor_id AND u.institution_id = a.institution_id
      WHERE a.institution_id = $1 ORDER BY a.created_at DESC, a.id DESC LIMIT 50`,
    [institutionId],
  );
  return rows.map(row => ({ ...row, createdAt: new Date(row.createdAt).toISOString() }));
}

export async function updatePrivacyPolicy(institutionId: string, adminId: string, value: unknown) {
  const { templateDays, eventDays, evidenceMode } = (value ?? {}) as Partial<PrivacyPolicy>;
  const validDays = (days: unknown) => typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= 3650;
  if (!validDays(templateDays) || !validDays(eventDays) ||
      !evidenceMode || !['metadata', 'snapshot', 'clip'].includes(evidenceMode)) {
    throw new ServiceError('Enter retention periods from 1 to 3650 days and a valid evidence level.', 400);
  }
  if (evidenceMode !== 'metadata') encryptionKey();
  const pool = getDatabasePool();
  await pool.query(
    `WITH updated AS (
       INSERT INTO proctoring_privacy_policies (institution_id, template_days, event_days, evidence_mode)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (institution_id) DO UPDATE SET template_days = EXCLUDED.template_days,
         event_days = EXCLUDED.event_days, evidence_mode = EXCLUDED.evidence_mode RETURNING institution_id
     )
     INSERT INTO proctoring_privacy_audit (institution_id, actor_id, action, detail)
     SELECT institution_id, $5, 'POLICY_UPDATED',
       jsonb_build_object('templateDays', $2::int, 'eventDays', $3::int, 'evidenceMode', $4::text)
       FROM updated`,
    [institutionId, templateDays, eventDays, evidenceMode, adminId],
  );
  return { templateDays, eventDays, evidenceMode };
}

export async function updateTemplateHold(institutionId: string, adminId: string, studentId: string, hold: boolean) {
  const { rowCount } = await getDatabasePool().query(
    `WITH updated AS (
       UPDATE student_face_profiles SET retention_hold = $4
        WHERE institution_id = $1 AND user_id = $3 RETURNING institution_id, user_id
     )
     INSERT INTO proctoring_privacy_audit (institution_id, actor_id, action, subject_id, detail)
     SELECT institution_id, $2, 'TEMPLATE_HOLD_UPDATED', user_id, jsonb_build_object('hold', $4::boolean)
       FROM updated`, [institutionId, adminId, studentId, hold],
  );
  if (!rowCount) throw new ServiceError('Face enrollment not found.', 404);
}

export async function deleteTemplate(institutionId: string, adminId: string, studentId: string) {
  const { rowCount } = await getDatabasePool().query(
    `WITH deleted AS (
       DELETE FROM student_face_profiles p
        WHERE p.institution_id = $1 AND p.user_id = $3 AND NOT p.retention_hold
          AND NOT EXISTS (
            SELECT 1 FROM exam_attempts a WHERE a.institution_id = p.institution_id
             AND a.student_id = p.user_id AND a.status = 'IN_PROGRESS' AND a.expires_at > NOW()
          ) RETURNING institution_id, user_id
     )
     INSERT INTO proctoring_privacy_audit (institution_id, actor_id, action, subject_id)
     SELECT institution_id, $2, 'TEMPLATE_DELETED', user_id FROM deleted`,
    [institutionId, adminId, studentId],
  );
  if (!rowCount) {
    const { rowCount: found } = await getDatabasePool().query(
      'SELECT 1 FROM student_face_profiles WHERE institution_id = $1 AND user_id = $2',
      [institutionId, studentId],
    );
    if (!found) throw new ServiceError('Face enrollment not found.', 404);
    throw new ServiceError('The enrollment is on hold or is being used by an active exam.', 409);
  }
}

interface TemplateEnvelope {
  version: 1;
  protectedTemplate: string;
}

export function encodeTemplate(template: unknown, institutionId: string, userId: string): TemplateEnvelope {
  return {
    version: 1,
    protectedTemplate: sealBiometric(Buffer.from(JSON.stringify(template)), institutionId, userId, 'template').toString('base64'),
  };
}

export function decodeTemplate(value: unknown, institutionId: string, userId: string): unknown {
  if (!value || typeof value !== 'object' || !('protectedTemplate' in value)) return value;
  if (!('version' in value) || value.version !== 1 || typeof value.protectedTemplate !== 'string') {
    throw new ServiceError('Unknown biometric template format.', 403);
  }
  const plain = openBiometric(Buffer.from(value.protectedTemplate, 'base64'), institutionId, userId, 'template');
  return JSON.parse(plain.toString());
}

export async function migrateLegacyBiometrics(institutionId: string) {
  const db = getDatabasePool();
  const { rows: profiles } = await db.query(
    `SELECT id, user_id, face_features FROM student_face_profiles
       WHERE institution_id = $1 AND (photo_data <> '' OR NOT COALESCE(face_features ? 'protectedTemplate', false))
       ORDER BY id LIMIT 100`, [institutionId],
  );
  for (const profile of profiles) {
    // Raw enrollment photos are redundant once a signed template exists.
    // Preserve the old template data in encrypted form for normal verification.
    const stored = profile.face_features;
    const envelope = stored?.protectedTemplate ? stored : encodeTemplate(stored, institutionId, profile.user_id);
    await db.query(
      `UPDATE student_face_profiles SET photo_data = '', face_features = $3
        WHERE institution_id = $1 AND id = $2 AND face_features IS NOT DISTINCT FROM $4::jsonb`,
      [institutionId, profile.id, JSON.stringify(envelope), JSON.stringify(stored)],
    );
  }
  const { rows: snapshots } = await db.query(
    `SELECT id, snapshot_data FROM face_verifications WHERE institution_id = $1 AND snapshot_data IS NOT NULL
       AND left(snapshot_data, 4) <> 'enc:' ORDER BY id LIMIT 100`, [institutionId],
  );
  for (const snapshot of snapshots) {
    const protectedSnapshot = sealBiometric(Buffer.from(snapshot.snapshot_data), institutionId, snapshot.id, 'legacy-snapshot');
    await db.query(
      'UPDATE face_verifications SET snapshot_data = $3 WHERE institution_id = $1 AND id = $2 AND snapshot_data = $4',
      [institutionId, snapshot.id, 'enc:' + protectedSnapshot.toString('base64'), snapshot.snapshot_data],
    );
  }
  return profiles.length + snapshots.length;
}

export async function applyPrivacyRetention(institutionId: string) {
  const db = getDatabasePool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows: [lease] } = await client.query(
      "SELECT pg_try_advisory_xact_lock(hashtextextended('proctoring-retention:' || $1::text, 0)) AS acquired",
      [institutionId],
    );
    if (!lease.acquired) {
      await client.query('ROLLBACK');
      return { templates: 0, events: 0, verifications: 0 };
    }
    const policy = await getPrivacyPolicy(institutionId, client);
    const expiredAttempts = `
      SELECT id FROM exam_attempts WHERE institution_id = $1
        AND (status <> 'IN_PROGRESS' OR expires_at <= NOW())
        AND COALESCE(submitted_at, expires_at) <= NOW() - make_interval(days => $2::int)
    `;
    const events = await client.query(
      `DELETE FROM proctoring_events WHERE institution_id = $1 AND id IN (
         SELECT id FROM proctoring_events WHERE institution_id = $1 AND attempt_id IN (${expiredAttempts})
         LIMIT 500
       )`, [institutionId, policy.eventDays],
    );
    const verifications = await client.query(
      `DELETE FROM face_verifications WHERE institution_id = $1 AND id IN (
         SELECT id FROM face_verifications WHERE institution_id = $1 AND attempt_id IN (${expiredAttempts})
         LIMIT 500
       )`, [institutionId, policy.eventDays],
    );
    const templates = await client.query(
      `WITH deleted AS (
         DELETE FROM student_face_profiles p
          WHERE p.institution_id = $1 AND NOT p.retention_hold AND p.id IN (
            SELECT s.id FROM student_face_profiles s
             WHERE s.institution_id = $1 AND NOT s.retention_hold
               AND NOT EXISTS (
                 SELECT 1 FROM exam_attempts active
                  WHERE active.institution_id = s.institution_id AND active.student_id = s.user_id
                    AND active.status = 'IN_PROGRESS' AND active.expires_at > NOW()
               )
               AND (SELECT MAX(COALESCE(a.submitted_at, a.expires_at)) FROM exam_attempts a
                     WHERE a.institution_id = s.institution_id AND a.student_id = s.user_id
                       AND COALESCE(a.submitted_at, a.expires_at) >= s.enrolled_at)
                    <= NOW() - make_interval(days => $2::int)
             LIMIT 500
          ) RETURNING user_id
       )
       INSERT INTO proctoring_privacy_audit (institution_id, action, subject_id)
       SELECT $1, 'TEMPLATE_EXPIRED', user_id FROM deleted`, [institutionId, policy.templateDays],
    );
    const counts = {
      templates: templates.rowCount ?? 0, events: events.rowCount ?? 0, verifications: verifications.rowCount ?? 0,
    };
    if (counts.events || counts.verifications) {
      await auditPrivacy(institutionId, null, 'PROCTORING_DATA_EXPIRED', null, counts, client);
    }
    await client.query('COMMIT');
    return counts;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
