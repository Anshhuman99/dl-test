-- Migration 004: Phases 06, 07, 08, 09 (Analytics, Face Verification, Security Audit Events, Lab Pilot)

-- 1. Exams additions (Phases 6 & 9)
ALTER TABLE exams ADD COLUMN IF NOT EXISTS allowed_ip_range VARCHAR(100);
ALTER TABLE exams ADD COLUMN IF NOT EXISTS require_fullscreen BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS require_face_verification BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS max_violations INTEGER NOT NULL DEFAULT 5;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS pass_percentage NUMERIC(5,2) NOT NULL DEFAULT 40.0;

-- 2. Exam Attempts additions (Phases 7, 8, 9)
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS client_ip VARCHAR(45);
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS workstation_id UUID;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS is_disqualified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS disqualification_reason TEXT;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS extra_time_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS integrity_score NUMERIC(5,2) NOT NULL DEFAULT 100.0;

-- 3. Student Face Profiles (Phase 07: Face Verification)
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

-- 4. Face Verifications (Phase 07: Face Verification)
CREATE TABLE IF NOT EXISTS face_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verification_type VARCHAR(20) NOT NULL DEFAULT 'PRE_EXAM' CHECK (verification_type IN ('PRE_EXAM', 'PERIODIC', 'POST_EXAM')),
  snapshot_data TEXT,
  confidence_score NUMERIC(5,2) NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(20) NOT NULL DEFAULT 'MATCH' CHECK (status IN ('MATCH', 'MISMATCH', 'NO_FACE', 'MULTIPLE_FACES', 'FAILED')),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB DEFAULT '{}'::jsonb,
  CONSTRAINT face_verifications_id_institution_key UNIQUE (id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_face_verifications_attempt ON face_verifications(attempt_id);
CREATE INDEX IF NOT EXISTS idx_face_verifications_user ON face_verifications(user_id);

-- 5. Exam Audit Events (Phase 08: Security & Anti-Cheat Events)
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

-- 6. Lab Workstations (Phase 09: Lab Pilot & Workstation Tracking)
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

-- 7. Exam Allocations (Phase 09: Candidate Roster & Seat Assignment)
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
