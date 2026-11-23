import { openBiometric, sealBiometric } from './biometric-privacy';
import { ServiceError } from './cbt-service';
import { getDatabasePool } from './db';
import { recordWebcamSample } from './webcam-observation';

export class WebcamQueueFull extends Error {}

export function webcamQueueEnabled() {
  return process.env.WEBCAM_QUEUE_ENABLED === 'true';
}

export async function enqueueWebcamFrame(
  attemptId: string, institutionId: string, studentId: string, sampleId: string, image: string,
) {
  const db = getDatabasePool();
  const { rows: [attempt] } = await db.query(
    `SELECT a.status = 'IN_PROGRESS' AND NOT a.is_disqualified AND a.expires_at > NOW() AS active,
            COALESCE(p.evidence_mode, 'metadata') AS mode
       FROM exam_attempts a LEFT JOIN proctoring_privacy_policies p ON p.institution_id = a.institution_id
      WHERE a.id = $1 AND a.institution_id = $2 AND a.student_id = $3`,
    [attemptId, institutionId, studentId],
  );
  if (!attempt) throw new ServiceError('Attempt not found.', 404);
  if (!attempt.active) return { enabled: true, active: false };
  if (attempt.mode === 'clip') return recordWebcamSample(attemptId, institutionId, studentId, { kind: 'frame', image });

  const payload = sealBiometric(Buffer.from(image.split(',')[1], 'base64'), institutionId, attemptId, 'webcam:' + sampleId);
  const capacity = Math.min(1000, Math.max(1, Number(process.env.WEBCAM_QUEUE_CAPACITY) || 512));
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Serialise admission only. Consumers never hold this lock during inference.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('di-test:webcam-admission'))");
    const { rows: [existing] } = await client.query(
      `SELECT id, status, evidence_mode FROM webcam_jobs WHERE attempt_id = $1 AND sample_id = $2`,
      [attemptId, sampleId],
    );
    if (existing) {
      await client.query('COMMIT');
      return { enabled: true, active: true, jobId: existing.id, jobStatus: existing.status, evidenceMode: existing.evidence_mode };
    }
    const { rows: [job] } = await client.query(
      `INSERT INTO webcam_jobs (attempt_id, institution_id, student_id, sample_id, evidence_mode, payload)
       SELECT a.id, a.institution_id, a.student_id, $4, $5, $6 FROM exam_attempts a
       WHERE a.id = $1 AND a.institution_id = $2 AND a.student_id = $3
         AND a.status = 'IN_PROGRESS' AND NOT a.is_disqualified AND a.expires_at > clock_timestamp()
         AND (SELECT count(*) FROM webcam_jobs
              WHERE attempt_id = $1 AND status = 'pending') < 2
         AND (SELECT count(*) FROM webcam_jobs WHERE status = 'pending') < $7
         AND (SELECT count(*) FROM webcam_jobs WHERE payload IS NOT NULL) < $7 * 5
       ON CONFLICT DO NOTHING RETURNING id`,
      [attemptId, institutionId, studentId, sampleId, attempt.mode, payload, capacity],
    );
    if (!job) {
      const { rows: [current] } = await client.query(
        "SELECT status = 'IN_PROGRESS' AND NOT is_disqualified AND expires_at > NOW() AS active FROM exam_attempts WHERE id = $1",
        [attemptId],
      );
      if (current?.active) throw new WebcamQueueFull();
    }
    await client.query('COMMIT');
    return job ? { enabled: true, active: true, jobId: job.id, jobStatus: 'pending', evidenceMode: attempt.mode }
      : { enabled: true, active: false };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function webcamJobReceipt(attemptId: string, institutionId: string, studentId: string, jobId: string) {
  const { rows: [job] } = await getDatabasePool().query(
    `SELECT id AS "jobId", status AS "jobStatus", evidence_mode AS "evidenceMode"
       FROM webcam_jobs WHERE id = $1 AND attempt_id = $2 AND institution_id = $3 AND student_id = $4`,
    [jobId, attemptId, institutionId, studentId],
  );
  if (!job) throw new ServiceError('Webcam job not found.', 404);
  return job;
}

export async function processWebcamJob() {
  const db = getDatabasePool();
  const { rows: [job] } = await db.query(
    `WITH next_job AS (
       SELECT queued.id FROM webcam_jobs queued
       WHERE queued.status = 'pending' AND queued.available_at <= statement_timestamp()
         AND NOT EXISTS (
           SELECT 1 FROM webcam_jobs older
           WHERE older.attempt_id = queued.attempt_id AND older.status = 'pending'
             AND (older.received_at, older.id) < (queued.received_at, queued.id)
         )
       ORDER BY queued.available_at, queued.received_at, queued.id
       LIMIT 1 FOR UPDATE OF queued SKIP LOCKED
     )
     UPDATE webcam_jobs j SET lease = gen_random_uuid(), tries = tries + 1,
       available_at = clock_timestamp() + interval '15 seconds',
       queue_wait_ms = COALESCE(queue_wait_ms, (extract(epoch FROM clock_timestamp() - received_at) * 1000)::integer)
     FROM next_job WHERE j.id = next_job.id RETURNING j.*`,
  );
  if (!job) return false;

  const started = performance.now();
  let status = 'done';
  let retry = false;
  try {
    if (job.tries > 4 || Date.now() - job.received_at.getTime() > 60_000) {
      throw new ServiceError('Webcam job expired.', 410);
    }
    const frame = openBiometric(job.payload, job.institution_id, job.attempt_id, 'webcam:' + job.sample_id);
    const result = await recordWebcamSample(job.attempt_id, job.institution_id, job.student_id,
      { kind: 'frame', image: 'data:image/jpeg;base64,' + frame.toString('base64') },
      { id: job.id, receivedAt: job.received_at, evidenceMode: job.evidence_mode });
    if (!result.active || result.superseded) status = job.evidence_mode === 'snapshot' ? 'failed' : 'superseded';
  } catch (error) {
    status = 'failed';
    retry = job.tries < 4 && (!(error instanceof ServiceError) || [429, 503].includes(error.status));
  }
  if (retry) {
    await db.query(
      "UPDATE webcam_jobs SET available_at = clock_timestamp() + $3 * interval '750 milliseconds', lease = NULL WHERE id = $1 AND lease = $2",
      [job.id, job.lease, job.tries],
    );
  } else {
    await db.query(
      `UPDATE webcam_jobs SET status = $3, finished_at = clock_timestamp(), processing_ms = $4, lease = NULL,
         payload = CASE WHEN $3 = 'failed' AND evidence_mode = 'snapshot' THEN payload ELSE NULL END
       WHERE id = $1 AND lease = $2`,
      [job.id, job.lease, status, Math.round(performance.now() - started)],
    );
  }
  return true;
}

export async function webcamQueueMetrics() {
  const db = getDatabasePool();
  const { rows: [stats] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'pending')::int AS depth,
       count(*) FILTER (WHERE status = 'failed')::int AS failed,
       count(*) FILTER (WHERE status = 'superseded')::int AS superseded,
       COALESCE(max(extract(epoch FROM clock_timestamp() - received_at))
         FILTER (WHERE status = 'pending'), 0)::int AS oldest_seconds,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY queue_wait_ms) AS queue_p95_ms,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY processing_ms) AS processing_p95_ms
       FROM webcam_jobs`,
  );
  return stats;
}

export async function pruneWebcamJobs() {
  await getDatabasePool().query(
    "DELETE FROM webcam_jobs WHERE id IN (SELECT id FROM webcam_jobs WHERE finished_at < NOW() - interval '15 minutes' LIMIT 2000)",
  );
}
