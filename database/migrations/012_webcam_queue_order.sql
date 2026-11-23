CREATE INDEX IF NOT EXISTS idx_webcam_jobs_pending_order
  ON webcam_jobs(attempt_id, received_at, id) WHERE status = 'pending';
DROP INDEX IF EXISTS idx_webcam_jobs_pending_attempt;
