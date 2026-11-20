-- DI Test v0.5.2 — Exam audit event immutability (Hermes finding M3)
--
-- exam_audit_events is an append-only ledger. "Immutable" must be enforced by the
-- database, not by application convention, otherwise any process holding a
-- connection (or a future migration) can rewrite history.
--
-- Enforced here with a BEFORE UPDATE OR DELETE trigger that raises an exception.
-- This is the correct choice over RLS for a shared service-role connection: the
-- web app and the face-service both write through one role, so RLS would not
-- distinguish them and would have to be bypassed anyway.

-- 1. Immutability trigger function
CREATE OR REPLACE FUNCTION exam_audit_events_immutable()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        'exam_audit_events is append-only: % is not permitted on an audit record',
        TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

-- 2. Apply to existing table (idempotent: drop first so this can be re-run)
DROP TRIGGER IF EXISTS trg_exam_audit_events_immutable ON exam_audit_events;

CREATE TRIGGER trg_exam_audit_events_immutable
    BEFORE UPDATE OR DELETE ON exam_audit_events
    FOR EACH ROW
    EXECUTE FUNCTION exam_audit_events_immutable();

-- 3. Comment documenting the guarantee
COMMENT ON TABLE exam_audit_events IS
    'Append-only proctoring/audit ledger. UPDATE and DELETE are rejected by trigger '
    'trg_exam_audit_events_immutable; rows are retained for institutional retention periods.';