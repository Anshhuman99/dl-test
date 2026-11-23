-- Run with the v0.7 application rollout. Existing browser cookies remain valid.
-- Drain older application processes first: they cannot look up hashed session IDs.
UPDATE sessions
SET id = 'sha256:' || encode(sha256(convert_to(id, 'UTF8')), 'hex')
WHERE id ~ '^[0-9a-f]{64}$';
