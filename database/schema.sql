-- ==============================================================================
-- DI Test — Database Schema (Phases 01–05: Auth, Tenancy, CBT Authoring & Evaluation)
-- ==============================================================================

-- 1. Institutions (Tenants)
CREATE TABLE IF NOT EXISTS institutions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  slug VARCHAR(100) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users (Scoped to an Institution)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('ADMIN', 'TEACHER', 'STUDENT')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_institution_id ON users(institution_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_id_institution_id ON users(id, institution_id);

-- 3. Sessions (Server-controlled authentication sessions)
CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(128) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- 4. Exams (Phase 03: Exam Authoring)
CREATE TABLE IF NOT EXISTS exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  created_by UUID NOT NULL,
  title VARCHAR(255) NOT NULL CHECK (char_length(btrim(title)) > 0),
  instructions TEXT NOT NULL DEFAULT '' CHECK (char_length(instructions) <= 10000),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 1 AND 1440),
  total_marks NUMERIC(10,2) NOT NULL CHECK (total_marks > 0 AND total_marks <= 100000),
  negative_marking NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (negative_marking >= 0 AND negative_marking <= 100000),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED')),
  allowed_ip_range VARCHAR(100),
  require_fullscreen BOOLEAN NOT NULL DEFAULT FALSE,
  require_face_verification BOOLEAN NOT NULL DEFAULT FALSE,
  max_violations INTEGER NOT NULL DEFAULT 5,
  pass_percentage NUMERIC(5,2) NOT NULL DEFAULT 40.0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  CONSTRAINT exams_id_institution_key UNIQUE (id, institution_id),
  CONSTRAINT exams_creator_institution_fk FOREIGN KEY (created_by, institution_id)
    REFERENCES users(id, institution_id) ON DELETE NO ACTION,
  CONSTRAINT exams_schedule_check CHECK (
    (starts_at IS NULL AND ends_at IS NULL) OR
    (starts_at IS NOT NULL AND ends_at IS NOT NULL AND isfinite(starts_at) AND isfinite(ends_at)
      AND ends_at > starts_at AND ends_at - starts_at >= duration_minutes * INTERVAL '1 minute')
  ),
  CONSTRAINT exams_publication_check CHECK (
    (status = 'DRAFT' AND published_at IS NULL) OR
    (status = 'PUBLISHED' AND published_at IS NOT NULL AND isfinite(published_at)
      AND starts_at IS NOT NULL AND ends_at IS NOT NULL AND char_length(btrim(instructions)) > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_exams_institution_status ON exams(institution_id, status);
CREATE INDEX IF NOT EXISTS idx_exams_creator_institution ON exams(created_by, institution_id);

-- 5. Questions (Phase 03: Exam Authoring)
CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL,
  text TEXT NOT NULL CHECK (char_length(btrim(text)) > 0 AND char_length(text) <= 10000),
  position INTEGER NOT NULL CHECK (position > 0),
  marks NUMERIC(10,2) NOT NULL CHECK (marks > 0 AND marks <= 100000),
  subject VARCHAR(120),
  topic VARCHAR(120),
  difficulty VARCHAR(10) CHECK (difficulty IN ('EASY', 'MEDIUM', 'HARD')),
  CONSTRAINT questions_id_institution_key UNIQUE (id, institution_id),
  CONSTRAINT questions_exam_institution_fk FOREIGN KEY (exam_id, institution_id)
    REFERENCES exams(id, institution_id) ON DELETE CASCADE,
  CONSTRAINT questions_exam_position_key UNIQUE (exam_id, position) DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX IF NOT EXISTS idx_questions_institution_id ON questions(institution_id);

-- 6. Question Options (Phase 03: Exam Authoring)
CREATE TABLE IF NOT EXISTS question_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  question_id UUID NOT NULL,
  label CHAR(1) NOT NULL CHECK (label IN ('A', 'B', 'C', 'D')),
  text TEXT NOT NULL CHECK (char_length(btrim(text)) > 0 AND char_length(text) <= 2000),
  is_correct BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT question_options_id_institution_key UNIQUE (id, institution_id),
  CONSTRAINT question_options_question_institution_fk FOREIGN KEY (question_id, institution_id)
    REFERENCES questions(id, institution_id) ON DELETE CASCADE,
  CONSTRAINT question_options_question_label_key UNIQUE (question_id, label)
);

CREATE INDEX IF NOT EXISTS idx_question_options_institution_id ON question_options(institution_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_question_options_one_correct
  ON question_options(question_id) WHERE is_correct;

-- 7. Exam Attempts (Phase 04: CBT Engine & Phase 05: Evaluation)
CREATE TABLE IF NOT EXISTS exam_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL,
  student_id UUID NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS', 'SUBMITTED', 'EXPIRED')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  submitted_at TIMESTAMPTZ,
  score NUMERIC(10,2),
  total_marks NUMERIC(10,2),
  correct_count INTEGER NOT NULL DEFAULT 0,
  incorrect_count INTEGER NOT NULL DEFAULT 0,
  unanswered_count INTEGER NOT NULL DEFAULT 0,
  client_ip VARCHAR(45),
  workstation_id UUID,
  is_disqualified BOOLEAN NOT NULL DEFAULT FALSE,
  disqualification_reason TEXT,
  extra_time_minutes INTEGER NOT NULL DEFAULT 0,
  integrity_score NUMERIC(5,2) NOT NULL DEFAULT 100.0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT exam_attempts_id_institution_key UNIQUE (id, institution_id),
  CONSTRAINT exam_attempts_exam_institution_fk FOREIGN KEY (exam_id, institution_id)
    REFERENCES exams(id, institution_id) ON DELETE CASCADE,
  CONSTRAINT exam_attempts_student_institution_fk FOREIGN KEY (student_id, institution_id)
    REFERENCES users(id, institution_id) ON DELETE CASCADE,
  CONSTRAINT exam_attempts_student_exam_key UNIQUE (exam_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_exam_attempts_student ON exam_attempts(student_id, status);
CREATE INDEX IF NOT EXISTS idx_exam_attempts_exam ON exam_attempts(exam_id, status);

-- 8. Student Answers (Phase 04: Persistence & Phase 05: Evaluation)
CREATE TABLE IF NOT EXISTS student_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL,
  question_id UUID NOT NULL,
  selected_option_id UUID,
  selected_label CHAR(1) CHECK (selected_label IN ('A', 'B', 'C', 'D')),
  is_flagged BOOLEAN NOT NULL DEFAULT FALSE,
  answered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT student_answers_id_institution_key UNIQUE (id, institution_id),
  CONSTRAINT student_answers_attempt_institution_fk FOREIGN KEY (attempt_id, institution_id)
    REFERENCES exam_attempts(id, institution_id) ON DELETE CASCADE,
  CONSTRAINT student_answers_question_institution_fk FOREIGN KEY (question_id, institution_id)
    REFERENCES questions(id, institution_id) ON DELETE CASCADE,
  CONSTRAINT student_answers_attempt_question_key UNIQUE (attempt_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_student_answers_attempt ON student_answers(attempt_id);

-- 9. Student Face Profiles (Phase 07: Face Verification)
CREATE TABLE IF NOT EXISTS student_face_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  photo_data TEXT NOT NULL,
  face_features JSONB DEFAULT '{}'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PENDING', 'SUSPENDED')),
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT student_face_profiles_user_key UNIQUE (user_id),
  CONSTRAINT student_face_profiles_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_student_face_profiles_inst ON student_face_profiles(institution_id);

-- 10. Face Verifications (Phase 07: Face Verification)
CREATE TABLE IF NOT EXISTS face_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verification_type VARCHAR(20) NOT NULL DEFAULT 'PRE_EXAM' CHECK (verification_type IN ('PRE_EXAM', 'PERIODIC', 'POST_EXAM')),
  snapshot_data TEXT,
  confidence_score NUMERIC(5,2) NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(20) NOT NULL DEFAULT 'MATCH' CHECK (status IN ('VERIFIED', 'MATCH', 'MISMATCH', 'UNCERTAIN', 'NO_FACE', 'MULTIPLE_FACES', 'FAILED')),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB DEFAULT '{}'::jsonb,
  CONSTRAINT face_verifications_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_face_verifications_attempt ON face_verifications(attempt_id);
CREATE INDEX IF NOT EXISTS idx_face_verifications_user ON face_verifications(user_id);

-- 11. Exam Audit Events (Phase 08: Security & Anti-Cheat Events)
CREATE TABLE IF NOT EXISTS exam_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type VARCHAR(50) NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'WARNING' CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  details JSONB DEFAULT '{}'::jsonb,
  ip_address VARCHAR(45),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT exam_audit_events_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_exam_audit_events_attempt ON exam_audit_events(attempt_id, created_at);
CREATE INDEX IF NOT EXISTS idx_exam_audit_events_exam_severity ON exam_audit_events(exam_id, severity);

-- 12. Lab Workstations (Phase 09: Lab Pilot & Workstation Tracking)
CREATE TABLE IF NOT EXISTS lab_workstations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  lab_name VARCHAR(100) NOT NULL,
  station_code VARCHAR(50) NOT NULL,
  ip_address VARCHAR(45),
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'MAINTENANCE', 'OFFLINE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lab_workstations_code_key UNIQUE (institution_id, lab_name, station_code),
  CONSTRAINT lab_workstations_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_lab_workstations_institution ON lab_workstations(institution_id);

-- 13. Exam Allocations (Phase 09: Candidate Roster & Seat Assignment)
CREATE TABLE IF NOT EXISTS exam_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workstation_id UUID REFERENCES lab_workstations(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ALLOCATED' CHECK (status IN ('ALLOCATED', 'PRESENT', 'ABSENT', 'DISQUALIFIED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT exam_allocations_student_key UNIQUE (exam_id, student_id),
  CONSTRAINT exam_allocations_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_exam_allocations_exam ON exam_allocations(exam_id);
CREATE INDEX IF NOT EXISTS idx_exam_allocations_student ON exam_allocations(student_id);

-- 14. Proctoring Events (v0.5.1: Proctoring Foundation)
CREATE TABLE IF NOT EXISTS proctoring_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  event_type VARCHAR(64) NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  server_received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  server_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  confidence NUMERIC(5,2) NULL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 100)),
  severity VARCHAR(20) NOT NULL CHECK (severity IN ('INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  evidence_id UUID NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT proctoring_events_id_institution_key UNIQUE (id, institution_id),
  CONSTRAINT proctoring_events_attempt_institution_fk FOREIGN KEY (attempt_id, institution_id)
    REFERENCES exam_attempts(id, institution_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_proctoring_events_attempt_server_order 
  ON proctoring_events(attempt_id, server_created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_proctoring_events_inst_attempt 
  ON proctoring_events(institution_id, attempt_id);
CREATE INDEX IF NOT EXISTS idx_proctoring_events_type_severity 
  ON proctoring_events(event_type, severity);
CREATE INDEX IF NOT EXISTS idx_proctoring_events_created 
  ON proctoring_events(created_at DESC);

-- v0.5.5 proctoring privacy and evidence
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
