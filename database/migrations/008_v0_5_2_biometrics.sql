-- Migration 008: v0.5.2 Biometric Identity & Liveness
-- Expands face_verifications status constraint to support UNCERTAIN state
-- Supports manual review metadata on face_verifications

ALTER TABLE face_verifications DROP CONSTRAINT IF EXISTS face_verifications_status_check;
ALTER TABLE face_verifications ADD CONSTRAINT face_verifications_status_check
  CHECK (status IN ('VERIFIED', 'MATCH', 'MISMATCH', 'UNCERTAIN', 'NO_FACE', 'MULTIPLE_FACES', 'FAILED'));

-- Index on verification status and verified flag for audit and review queries
CREATE INDEX IF NOT EXISTS idx_face_verifications_status_review
  ON face_verifications(institution_id, status, is_verified);
