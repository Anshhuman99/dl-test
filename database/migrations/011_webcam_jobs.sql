CREATE TABLE IF NOT EXISTS webcam_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL,
  institution_id UUID NOT NULL,
  student_id UUID NOT NULL,
  sample_id UUID NOT NULL,
  evidence_mode TEXT NOT NULL CHECK (evidence_mode IN ('metadata', 'snapshot')),
  received_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  available_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  finished_at TIMESTAMPTZ,
  lease UUID,
  tries INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed', 'superseded')),
  payload BYTEA,
  queue_wait_ms INTEGER,
  processing_ms INTEGER,
  UNIQUE (attempt_id, sample_id),
  FOREIGN KEY (attempt_id, institution_id) REFERENCES exam_attempts(id, institution_id) ON DELETE CASCADE
);

DO $$
BEGIN
  IF to_regclass('idx_webcam_jobs_pending_order') IS NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_webcam_jobs_pending_attempt
      ON webcam_jobs(attempt_id) WHERE status = 'pending';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_webcam_jobs_available
  ON webcam_jobs(available_at, received_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_webcam_jobs_payload
  ON webcam_jobs (id) WHERE payload IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_webcam_jobs_finished
  ON webcam_jobs(finished_at) WHERE status <> 'pending';
CREATE INDEX IF NOT EXISTS idx_proctoring_events_client_id
  ON proctoring_events(attempt_id, (metadata->>'client_event_id'))
  WHERE (metadata->>'client_event_id') IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_face_verifications_latest_attempt
  ON face_verifications (attempt_id, verified_at DESC) INCLUDE (status);
CREATE INDEX IF NOT EXISTS idx_exam_audit_events_attempt_violation
  ON exam_audit_events (attempt_id) WHERE severity IN ('WARNING', 'CRITICAL');
