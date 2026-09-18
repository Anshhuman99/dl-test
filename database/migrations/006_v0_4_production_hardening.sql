-- Migration 006: v0.4 Production Hardening & Scale Readiness

-- 1. High-Performance Covering & Composite Indexes
CREATE INDEX IF NOT EXISTS idx_exam_attempts_exam_student_status 
  ON exam_attempts(exam_id, student_id, status);

CREATE INDEX IF NOT EXISTS idx_exam_attempts_inst_status_started 
  ON exam_attempts(institution_id, status, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_student_answers_attempt_question 
  ON student_answers(attempt_id, question_id);

CREATE INDEX IF NOT EXISTS idx_exam_allocations_exam_workstation 
  ON exam_allocations(exam_id, workstation_id);

CREATE INDEX IF NOT EXISTS idx_exam_allocations_exam_student 
  ON exam_allocations(exam_id, student_id);

CREATE INDEX IF NOT EXISTS idx_exam_audit_events_attempt_type_created 
  ON exam_audit_events(attempt_id, event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_inst_action_created 
  ON admin_audit_logs(institution_id, action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created 
  ON notifications(recipient_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bank_questions_bank_topic_diff 
  ON bank_questions(bank_id, topic, difficulty);

CREATE INDEX IF NOT EXISTS idx_lab_workstations_inst_status 
  ON lab_workstations(institution_id, status);

CREATE INDEX IF NOT EXISTS idx_questions_exam_pos 
  ON questions(exam_id, position);

-- 2. Examination Operations & Live Proctoring Fields (Phases 1, 2, 5)
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS is_paused BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS total_paused_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS extra_time_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS current_question_index INTEGER DEFAULT 0;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS is_locked_out BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS lockout_reason TEXT;

-- 3. Workstation Health & Diagnostic Telemetry Fields (Phase 5)
ALTER TABLE lab_workstations ADD COLUMN IF NOT EXISTS last_diagnostic_at TIMESTAMPTZ;
ALTER TABLE lab_workstations ADD COLUMN IF NOT EXISTS diagnostic_results JSONB DEFAULT '{}'::jsonb;
