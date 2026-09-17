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
