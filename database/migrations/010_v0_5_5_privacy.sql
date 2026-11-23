ALTER TABLE student_face_profiles
  ADD COLUMN IF NOT EXISTS retention_hold BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS proctoring_privacy_policies (
  institution_id UUID PRIMARY KEY REFERENCES institutions(id) ON DELETE CASCADE,
  template_days INTEGER NOT NULL DEFAULT 60 CHECK (template_days BETWEEN 1 AND 3650),
  event_days INTEGER NOT NULL DEFAULT 90 CHECK (event_days BETWEEN 1 AND 3650),
  evidence_mode TEXT NOT NULL DEFAULT 'metadata' CHECK (evidence_mode IN ('metadata', 'snapshot', 'clip'))
);

CREATE TABLE IF NOT EXISTS proctoring_evidence (
  event_id UUID NOT NULL,
  institution_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('snapshot', 'clip')),
  payload BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (event_id, institution_id),
  FOREIGN KEY (event_id, institution_id) REFERENCES proctoring_events(id, institution_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS proctoring_privacy_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  actor_id UUID,
  action TEXT NOT NULL,
  subject_id UUID,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_proctoring_privacy_audit_institution
  ON proctoring_privacy_audit(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_exam_attempts_privacy_retention
  ON exam_attempts(institution_id, student_id, (COALESCE(submitted_at, expires_at)));

CREATE OR REPLACE FUNCTION proctoring_privacy_audit_immutable()
RETURNS TRIGGER AS $$
BEGIN
  -- Institution deletion may cascade into its own audit history.
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Privacy audit entries are append-only' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_proctoring_privacy_audit_immutable ON proctoring_privacy_audit;
CREATE TRIGGER trg_proctoring_privacy_audit_immutable
  BEFORE UPDATE OR DELETE ON proctoring_privacy_audit
  FOR EACH ROW EXECUTE FUNCTION proctoring_privacy_audit_immutable();
