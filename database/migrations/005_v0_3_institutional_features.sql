-- Migration 005: v0.3 Institutional Features & Operational Improvements

-- 1. Departments & Batches (Phase 1)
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

-- 2. User Additions (Phase 1)
ALTER TABLE users ADD COLUMN IF NOT EXISTS department VARCHAR(100);
ALTER TABLE users ADD COLUMN IF NOT EXISTS batch VARCHAR(100);
ALTER TABLE users ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'PENDING'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_users_institution_status ON users(institution_id, status);
CREATE INDEX IF NOT EXISTS idx_users_institution_dept ON users(institution_id, department);
CREATE INDEX IF NOT EXISTS idx_users_institution_batch ON users(institution_id, batch);

-- 3. Exam Additions (Phases 3 & 4)
ALTER TABLE exams ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 1 CHECK (max_attempts >= 1 AND max_attempts <= 10);
ALTER TABLE exams ADD COLUMN IF NOT EXISTS target_department VARCHAR(100);
ALTER TABLE exams ADD COLUMN IF NOT EXISTS target_batch VARCHAR(100);
ALTER TABLE exams ADD COLUMN IF NOT EXISTS grading_scale JSONB DEFAULT '{"A": 85, "B": 70, "C": 55, "D": 40}'::jsonb;

-- 4. Exam Attempts Additions (Phase 3)
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS attempt_number INTEGER NOT NULL DEFAULT 1;

-- 5. Question Banks & Taxonomies (Phase 2)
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

-- 6. Exam Templates (Phase 2)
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

-- 7. In-Platform Notifications (Phase 5)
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

-- 8. Institutional Announcements (Phase 5)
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

-- 9. Administrative Audit Logs (Phases 1 & 6)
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
