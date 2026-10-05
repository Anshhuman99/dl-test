-- Migration 007: v0.5.1 Proctoring Foundation & Event Model
-- Creates the persistent proctoring_events table with server-authoritative timestamps,
-- multi-tenant isolation, extensible event types, and duration tracking.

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

-- Chronological server-authoritative event ordering index
CREATE INDEX IF NOT EXISTS idx_proctoring_events_attempt_server_order 
  ON proctoring_events(attempt_id, server_created_at ASC, id ASC);

-- Multi-tenant lookup index
CREATE INDEX IF NOT EXISTS idx_proctoring_events_inst_attempt 
  ON proctoring_events(institution_id, attempt_id);

-- Event type & severity index for analytics and filtering
CREATE INDEX IF NOT EXISTS idx_proctoring_events_type_severity 
  ON proctoring_events(event_type, severity);

-- Recency index
CREATE INDEX IF NOT EXISTS idx_proctoring_events_created 
  ON proctoring_events(created_at DESC);
