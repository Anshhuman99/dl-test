import { Pool } from 'pg';
import { getDatabasePool } from './db';
import { hashPassword } from './password';

export const INSTITUTION_A_ID = 'a0000000-0000-0000-0000-000000000001';
export const INSTITUTION_B_ID = 'b0000000-0000-0000-0000-000000000002';

export const USER_ADMIN_A_ID = 'a0000000-0000-0000-0000-000000000011';
export const USER_TEACHER_A_ID = 'a0000000-0000-0000-0000-000000000012';
export const USER_STUDENT_A_ID = 'a0000000-0000-0000-0000-000000000013';
export const USER_STUDENT_A2_ID = 'a0000000-0000-0000-0000-000000000014';

export const USER_ADMIN_B_ID = 'b0000000-0000-0000-0000-000000000021';
export const USER_TEACHER_B_ID = 'b0000000-0000-0000-0000-000000000022';
export const USER_STUDENT_B_ID = 'b0000000-0000-0000-0000-000000000023';

export const DEFAULT_PASSWORD = 'Password123!';

export const DDL_SCHEMA = `
CREATE TABLE IF NOT EXISTS institutions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  slug VARCHAR(100) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

CREATE TABLE IF NOT EXISTS platform_operators (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_institution_creations (
  institution_id UUID PRIMARY KEY REFERENCES institutions(id) ON DELETE CASCADE,
  operator_id UUID NOT NULL,
  first_admin_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(128) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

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

-- 14. Departments & Batches (Phase 1)
CREATE TABLE IF NOT EXISTS departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  code VARCHAR(50) NOT NULL,
  name VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT departments_institution_code_key UNIQUE (institution_id, code),
  CONSTRAINT departments_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_departments_institution ON departments(institution_id);

CREATE TABLE IF NOT EXISTS batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  code VARCHAR(50) NOT NULL,
  name VARCHAR(255) NOT NULL,
  year INTEGER NOT NULL DEFAULT 2026,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT batches_institution_code_key UNIQUE (institution_id, code),
  CONSTRAINT batches_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_batches_institution ON batches(institution_id);
CREATE INDEX IF NOT EXISTS idx_batches_department ON batches(department_id);

-- 15. Question Banks & Taxonomies (Phase 2)
CREATE TABLE IF NOT EXISTS question_banks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL CHECK (char_length(btrim(title)) > 0),
  description TEXT DEFAULT '',
  subject VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT question_banks_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_question_banks_inst_subject ON question_banks(institution_id, subject);

CREATE TABLE IF NOT EXISTS bank_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  bank_id UUID NOT NULL REFERENCES question_banks(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (char_length(btrim(text)) > 0),
  marks NUMERIC(10,2) NOT NULL DEFAULT 1 CHECK (marks > 0),
  topic VARCHAR(120),
  difficulty VARCHAR(10) NOT NULL DEFAULT 'MEDIUM' CHECK (difficulty IN ('EASY', 'MEDIUM', 'HARD')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT bank_questions_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_bank_questions_bank ON bank_questions(bank_id);
CREATE INDEX IF NOT EXISTS idx_bank_questions_inst_diff ON bank_questions(institution_id, difficulty);
CREATE INDEX IF NOT EXISTS idx_bank_questions_inst_topic ON bank_questions(institution_id, topic);

CREATE TABLE IF NOT EXISTS bank_question_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES bank_questions(id) ON DELETE CASCADE,
  label CHAR(1) NOT NULL CHECK (label IN ('A', 'B', 'C', 'D')),
  text TEXT NOT NULL CHECK (char_length(btrim(text)) > 0),
  is_correct BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT bank_question_options_id_institution_key UNIQUE (id, institution_id),
  CONSTRAINT bank_question_options_question_label_key UNIQUE (question_id, label)
);

CREATE INDEX IF NOT EXISTS idx_bank_question_options_question ON bank_question_options(question_id);

-- 16. Exam Templates (Phase 2)
CREATE TABLE IF NOT EXISTS exam_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL CHECK (char_length(btrim(title)) > 0),
  description TEXT DEFAULT '',
  duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes BETWEEN 1 AND 1440),
  total_marks NUMERIC(10,2) NOT NULL DEFAULT 100 CHECK (total_marks > 0),
  negative_marking NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (negative_marking >= 0),
  pass_percentage NUMERIC(5,2) NOT NULL DEFAULT 40.0,
  target_department VARCHAR(100),
  target_batch VARCHAR(100),
  grading_scale JSONB DEFAULT '{"A": 85, "B": 70, "C": 55, "D": 40}'::jsonb,
  template_data JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT exam_templates_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_exam_templates_inst ON exam_templates(institution_id);

-- 17. In-Platform Notifications (Phase 5)
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  type VARCHAR(50) NOT NULL DEFAULT 'SYSTEM' CHECK (type IN ('EXAM_SCHEDULED', 'EXAM_SUBMITTED', 'SECURITY_ALERT', 'ANNOUNCEMENT', 'SYSTEM')),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT notifications_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_inst ON notifications(institution_id);

-- 18. Institutional Announcements (Phase 5)
CREATE TABLE IF NOT EXISTS announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  content TEXT NOT NULL,
  target_role VARCHAR(20) CHECK (target_role IN ('ADMIN', 'TEACHER', 'STUDENT', 'ALL')) DEFAULT 'ALL',
  target_department VARCHAR(100),
  target_batch VARCHAR(100),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT announcements_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_announcements_inst_active ON announcements(institution_id, is_active);

-- 19. Administrative Audit Logs (Phases 1 & 6)
CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action VARCHAR(100) NOT NULL,
  target_type VARCHAR(50) NOT NULL,
  target_id VARCHAR(128),
  details JSONB DEFAULT '{}'::jsonb,
  ip_address VARCHAR(45),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT admin_audit_logs_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_inst_date ON admin_audit_logs(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_actor ON admin_audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_action ON admin_audit_logs(action);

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

CREATE INDEX IF NOT EXISTS idx_webcam_jobs_pending_order
  ON webcam_jobs(attempt_id, received_at, id) WHERE status = 'pending';
DROP INDEX IF EXISTS idx_webcam_jobs_pending_attempt;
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

`;

export async function initDatabase(poolOverride?: Pool): Promise<void> {
  const pool = poolOverride || getDatabasePool();
  await pool.query(DDL_SCHEMA);

  // Safely add any new columns to existing tables
  await pool.query(`
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS adaptive_settings JSONB;
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS adaptive_pool JSONB;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS adaptive_state JSONB;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS department VARCHAR(100);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS batch VARCHAR(100);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;

    ALTER TABLE exams ADD COLUMN IF NOT EXISTS allowed_ip_range VARCHAR(100);
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS require_fullscreen BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS require_face_verification BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS max_violations INTEGER NOT NULL DEFAULT 5;
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS pass_percentage NUMERIC(5,2) NOT NULL DEFAULT 40.0;
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS target_department VARCHAR(100);
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS target_batch VARCHAR(100);
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS grading_scale JSONB DEFAULT '{"A": 85, "B": 70, "C": 55, "D": 40}'::jsonb;

    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS client_ip VARCHAR(45);
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS workstation_id UUID;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS is_disqualified BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS disqualification_reason TEXT;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS extra_time_minutes INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS integrity_score NUMERIC(5,2) NOT NULL DEFAULT 100.0;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS attempt_number INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS is_paused BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS total_paused_seconds INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ DEFAULT NOW();
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS current_question_index INTEGER DEFAULT 0;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS is_locked_out BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS lockout_reason TEXT;

    ALTER TABLE lab_workstations ADD COLUMN IF NOT EXISTS last_diagnostic_at TIMESTAMPTZ;
    ALTER TABLE lab_workstations ADD COLUMN IF NOT EXISTS diagnostic_results JSONB DEFAULT '{}'::jsonb;

    -- Migration 006: v0.4 High-performance covering & composite indexes
    CREATE INDEX IF NOT EXISTS idx_exam_attempts_exam_student_status ON exam_attempts(exam_id, student_id, status);
    CREATE INDEX IF NOT EXISTS idx_exam_attempts_inst_status_started ON exam_attempts(institution_id, status, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_student_answers_attempt_question ON student_answers(attempt_id, question_id);
    CREATE INDEX IF NOT EXISTS idx_exam_allocations_exam_workstation ON exam_allocations(exam_id, workstation_id);
    CREATE INDEX IF NOT EXISTS idx_exam_allocations_exam_student ON exam_allocations(exam_id, student_id);
    CREATE INDEX IF NOT EXISTS idx_exam_audit_events_attempt_type_created ON exam_audit_events(attempt_id, event_type, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_inst_action_created ON admin_audit_logs(institution_id, action, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created ON notifications(recipient_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bank_questions_bank_topic_diff ON bank_questions(bank_id, topic, difficulty);
    CREATE INDEX IF NOT EXISTS idx_lab_workstations_inst_status ON lab_workstations(institution_id, status);
    CREATE INDEX IF NOT EXISTS idx_questions_exam_pos ON questions(exam_id, position);

    -- Migration 007: v0.5.1 Proctoring Foundation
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

    -- Immutability trigger for exam_audit_events (Migration 009)
    CREATE OR REPLACE FUNCTION exam_audit_events_immutable()
    RETURNS TRIGGER AS $$
    BEGIN
        RAISE EXCEPTION
            'exam_audit_events is append-only: % is not permitted on an audit record',
            TG_OP
            USING ERRCODE = 'restrict_violation';
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_exam_audit_events_immutable ON exam_audit_events;

    CREATE TRIGGER trg_exam_audit_events_immutable
        BEFORE UPDATE OR DELETE ON exam_audit_events
        FOR EACH ROW
        EXECUTE FUNCTION exam_audit_events_immutable();
  `);
}

export async function seedDatabase(poolOverride?: Pool): Promise<void> {
  const pool = poolOverride || getDatabasePool();
  await initDatabase(pool);

  // 1. Seed Institutions
  await pool.query(`
    INSERT INTO institutions (id, name, slug)
    VALUES 
      ($1, 'Apex Institute of Technology', 'apex-institute'),
      ($2, 'Beacon Coaching Academy', 'beacon-academy')
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      slug = EXCLUDED.slug,
      updated_at = NOW();
  `, [INSTITUTION_A_ID, INSTITUTION_B_ID]);

  // 2. Hash default password
  const defaultHash = await hashPassword(DEFAULT_PASSWORD);

  // 3. Seed Users for Institution A and Institution B
  const seedUsers = [
    {
      id: USER_ADMIN_A_ID,
      institution_id: INSTITUTION_A_ID,
      email: 'admin_a@apex.edu',
      name: 'Apex Administrator',
      role: 'ADMIN',
      password_hash: defaultHash,
    },
    {
      id: USER_TEACHER_A_ID,
      institution_id: INSTITUTION_A_ID,
      email: 'teacher_a@apex.edu',
      name: 'Apex Teacher',
      role: 'TEACHER',
      password_hash: defaultHash,
    },
    {
      id: USER_STUDENT_A_ID,
      institution_id: INSTITUTION_A_ID,
      email: 'student_a@apex.edu',
      name: 'Alice Student (Apex)',
      role: 'STUDENT',
      password_hash: defaultHash,
    },
    {
      id: USER_STUDENT_A2_ID,
      institution_id: INSTITUTION_A_ID,
      email: 'student_a2@apex.edu',
      name: 'Alan Student (Apex)',
      role: 'STUDENT',
      password_hash: defaultHash,
    },
    {
      id: USER_ADMIN_B_ID,
      institution_id: INSTITUTION_B_ID,
      email: 'admin_b@beacon.edu',
      name: 'Beacon Administrator',
      role: 'ADMIN',
      password_hash: defaultHash,
    },
    {
      id: USER_TEACHER_B_ID,
      institution_id: INSTITUTION_B_ID,
      email: 'teacher_b@beacon.edu',
      name: 'Beacon Teacher',
      role: 'TEACHER',
      password_hash: defaultHash,
    },
    {
      id: USER_STUDENT_B_ID,
      institution_id: INSTITUTION_B_ID,
      email: 'student_b@beacon.edu',
      name: 'Bob Student (Beacon)',
      role: 'STUDENT',
      password_hash: defaultHash,
    },
  ];

  for (const u of seedUsers) {
    await pool.query(`
      INSERT INTO users (id, institution_id, email, name, password_hash, role)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (id) DO UPDATE SET
        institution_id = EXCLUDED.institution_id,
        email = EXCLUDED.email,
        name = EXCLUDED.name,
        password_hash = EXCLUDED.password_hash,
        role = EXCLUDED.role,
        updated_at = NOW();
    `, [u.id, u.institution_id, u.email, u.name, u.password_hash, u.role]);
  }

  // 4. Seed Seed Exams (Drafts & Published) for tests
  const seedExams = [
    {
      id: 'a0000000-0000-0000-0000-000000000101',
      institutionId: INSTITUTION_A_ID,
      teacherId: USER_TEACHER_A_ID,
      title: 'Apex Mathematics Practice (Draft)',
      status: 'DRAFT',
      durationMinutes: 30,
      totalMarks: 5,
      negativeMarking: 1,
      instructions: 'Choose exactly one answer for each question.',
      startsAt: null,
      endsAt: null,
      publishedAt: null,
      questionId: 'a0000000-0000-0000-0000-000000000201',
      text: 'What is the value of 6 multiplied by 7?',
      subject: 'Mathematics',
      topic: 'Arithmetic',
      options: [
        { id: 'a0000000-0000-0000-0000-000000000301', label: 'A', text: '36', isCorrect: false },
        { id: 'a0000000-0000-0000-0000-000000000302', label: 'B', text: '42', isCorrect: true },
        { id: 'a0000000-0000-0000-0000-000000000303', label: 'C', text: '48', isCorrect: false },
        { id: 'a0000000-0000-0000-0000-000000000304', label: 'D', text: '49', isCorrect: false },
      ],
    },
    {
      id: 'a0000000-0000-0000-0000-000000000102',
      institutionId: INSTITUTION_A_ID,
      teacherId: USER_TEACHER_A_ID,
      title: 'Apex General Science Exam (Published)',
      status: 'PUBLISHED',
      durationMinutes: 60,
      totalMarks: 10,
      negativeMarking: 2,
      instructions: 'Standard CBT Exam. Read each question carefully before answering.',
      startsAt: new Date(Date.now() - 3600000).toISOString(), // 1 hour ago
      endsAt: new Date(Date.now() + 86400000).toISOString(),   // 24 hours from now
      publishedAt: new Date(Date.now() - 3600000).toISOString(),
      questions: [
        {
          id: 'a0000000-0000-0000-0000-000000000202',
          text: 'What is the chemical symbol for Water?',
          position: 1,
          marks: 5,
          subject: 'Chemistry',
          topic: 'Compounds',
          difficulty: 'EASY',
          options: [
            { id: 'a0000000-0000-0000-0000-000000000305', label: 'A', text: 'CO2', isCorrect: false },
            { id: 'a0000000-0000-0000-0000-000000000306', label: 'B', text: 'H2O', isCorrect: true },
            { id: 'a0000000-0000-0000-0000-000000000307', label: 'C', text: 'NaCl', isCorrect: false },
            { id: 'a0000000-0000-0000-0000-000000000308', label: 'D', text: 'O2', isCorrect: false },
          ],
        },
        {
          id: 'a0000000-0000-0000-0000-000000000203',
          text: 'What planet is known as the Red Planet?',
          position: 2,
          marks: 5,
          subject: 'Astronomy',
          topic: 'Planets',
          difficulty: 'EASY',
          options: [
            { id: 'a0000000-0000-0000-0000-000000000309', label: 'A', text: 'Venus', isCorrect: false },
            { id: 'a0000000-0000-0000-0000-000000000310', label: 'B', text: 'Mars', isCorrect: true },
            { id: 'a0000000-0000-0000-0000-000000000311', label: 'C', text: 'Jupiter', isCorrect: false },
            { id: 'a0000000-0000-0000-0000-000000000312', label: 'D', text: 'Saturn', isCorrect: false },
          ],
        },
      ],
    },
    {
      id: 'b0000000-0000-0000-0000-000000000103',
      institutionId: INSTITUTION_B_ID,
      teacherId: USER_TEACHER_B_ID,
      title: 'Beacon Physics Diagnostic (Draft)',
      status: 'DRAFT',
      durationMinutes: 30,
      totalMarks: 5,
      negativeMarking: 0,
      instructions: 'Choose exactly one answer.',
      startsAt: null,
      endsAt: null,
      publishedAt: null,
      questionId: 'b0000000-0000-0000-0000-000000000204',
      text: 'What is the acceleration due to gravity on Earth?',
      subject: 'Physics',
      topic: 'Mechanics',
      options: [
        { id: 'b0000000-0000-0000-0000-000000000313', label: 'A', text: '9.8 m/s²', isCorrect: true },
        { id: 'b0000000-0000-0000-0000-000000000314', label: 'B', text: '8.9 m/s²', isCorrect: false },
        { id: 'b0000000-0000-0000-0000-000000000315', label: 'C', text: '10.5 m/s²', isCorrect: false },
        { id: 'b0000000-0000-0000-0000-000000000316', label: 'D', text: '7.2 m/s²', isCorrect: false },
      ],
    },
  ];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const exam of seedExams) {
      const inserted = await client.query(`
        INSERT INTO exams (
          id, institution_id, created_by, title, instructions,
          duration_minutes, total_marks, negative_marking, starts_at, ends_at, status, published_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        ON CONFLICT (id) DO UPDATE SET
          starts_at = EXCLUDED.starts_at,
          ends_at = EXCLUDED.ends_at,
          published_at = EXCLUDED.published_at,
          updated_at = NOW()
        RETURNING id;
      `, [
        exam.id,
        exam.institutionId,
        exam.teacherId,
        exam.title,
        exam.instructions,
        exam.durationMinutes,
        exam.totalMarks,
        exam.negativeMarking,
        exam.startsAt,
        exam.endsAt,
        exam.status,
        exam.publishedAt,
      ]);

      if (inserted.rowCount === 0) continue;

      if ('questions' in exam && exam.questions) {
        for (const q of exam.questions) {
          await client.query(`
            INSERT INTO questions (
              id, institution_id, exam_id, text, position, marks, subject, topic, difficulty
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (id) DO NOTHING;
          `, [q.id, exam.institutionId, exam.id, q.text, q.position, q.marks, q.subject, q.topic, q.difficulty]);

          for (const opt of q.options) {
            await client.query(`
              INSERT INTO question_options (id, institution_id, question_id, label, text, is_correct)
              VALUES ($1, $2, $3, $4, $5, $6)
              ON CONFLICT (id) DO NOTHING;
            `, [opt.id, exam.institutionId, q.id, opt.label, opt.text, opt.isCorrect]);
          }
        }
      } else if ('options' in exam && exam.options) {
        await client.query(`
          INSERT INTO questions (
            id, institution_id, exam_id, text, position, marks, subject, topic, difficulty
          ) VALUES ($1, $2, $3, $4, 1, 5, $5, $6, 'EASY')
          ON CONFLICT (id) DO NOTHING;
        `, [exam.questionId, exam.institutionId, exam.id, exam.text, exam.subject, exam.topic]);

        for (const opt of exam.options) {
          await client.query(`
            INSERT INTO question_options (id, institution_id, question_id, label, text, is_correct)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (id) DO NOTHING;
          `, [opt.id, exam.institutionId, exam.questionId, opt.label, opt.text, opt.isCorrect]);
        }
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
