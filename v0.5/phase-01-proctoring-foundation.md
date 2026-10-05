# DI Test v0.5.1 — Phase 01: Proctoring Foundation Report

## 1. Executive Summary
Phase v0.5.1 establishes the central proctoring event foundation for DI Test. This foundation creates a standardized, persistent event model (`proctoring_events`), server-authoritative chronological ordering, extensible event categorization (Identity, Presence, Behaviour, System), role-based and multi-tenant security controls, temporal debounce tracking to prevent single bad frames from triggering incidents, and a feature flag mechanism ensuring complete backward compatibility with v0.4 examination flows.

---

## 2. Deliverables & What Was Built

### 2.1 Persistent Database Model (`proctoring_events`)
- **Migration**: `database/migrations/007_v0_5_1_proctoring_foundation.sql`
- **Schema**: Updated `database/schema.sql` and `web/src/lib/db-schema.ts`
- **Fields**:
  - `id`: UUID Primary Key (`gen_random_uuid()`)
  - `institution_id`: UUID Foreign Key to `institutions(id)` (Multi-tenant isolation)
  - `attempt_id`: UUID Foreign Key to `exam_attempts(id)` (Attempt binding)
  - `event_type`: VARCHAR(64) with strict categorization
  - `occurred_at`: TIMESTAMPTZ (Client/observation timestamp)
  - `server_received_at`: TIMESTAMPTZ (Server ingestion instant)
  - `server_created_at`: TIMESTAMPTZ (Authoritative timeline ordering instant)
  - `duration_ms`: INTEGER (Condition duration in milliseconds, non-negative)
  - `confidence`: NUMERIC(5,2) nullable (0–100%, never fabricated)
  - `severity`: VARCHAR(20) (`INFO`, `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`)
  - `evidence_id`: UUID nullable (Reserved for v0.5.5)
  - `metadata`: JSONB default `'{}'` (Extensible contextual payloads)
  - `created_at`: TIMESTAMPTZ default `NOW()`
- **Indexes**:
  - `idx_proctoring_events_attempt_server_order` on `(attempt_id, server_created_at ASC, id ASC)`
  - `idx_proctoring_events_inst_attempt` on `(institution_id, attempt_id)`
  - `idx_proctoring_events_type_severity` on `(event_type, severity)`
  - `idx_proctoring_events_created` on `(created_at DESC)`

### 2.2 Extensible Event Types & Severity Model (`web/src/lib/proctoring-types.ts`)
- **Categories & Initial Types**:
  - **IDENTITY**: `FACE_VERIFIED`, `FACE_UNCERTAIN`, `FACE_MISMATCH`, `LIVENESS_FAILED`, `LIVENESS_UNCERTAIN`
  - **PRESENCE**: `FACE_PRESENT`, `FACE_ABSENT`, `MULTIPLE_FACES`, `CAMERA_LOST`
  - **BEHAVIOUR**: `LOOKING_AWAY`, `HEAD_TILT`, `POSSIBLE_SPEECH`
  - **SYSTEM**: `SYSTEM_WARNING`
- **Observation, Not Accusation**:
  - Events represent raw signals/observations. Terms like "CHEATING" are strictly prohibited at validation.
  - Behavioural signals default to `LOW`/`INFO` observational severity; the invigilator makes final judgments.
- **Trusted Events**:
  - Identity verification signals (`FACE_VERIFIED`, `LIVENESS_FAILED`, etc.) can only be emitted by server services or teachers, never submitted arbitrarily by candidate clients.

### 2.3 Temporal / Debounce Foundation (`web/src/lib/proctoring-temporal.ts`)
- **Lifecycle Support**:
  - `condition begins` -> `duration increases` -> `condition ends` -> `recovery`
- **Single Bad Frame Protection**:
  - Transient single-frame glitches (duration < `minDurationMs`) remain in `DEBOUNCING` and are never escalated to serious incidents.
- **Flap Damping**:
  - Configurable `gracePeriodMs` prevents momentary camera flicker from prematurely ending ongoing conditions.
- **Escalation**:
  - Configurable escalation tiers adjust severity as condition persists over time.

### 2.4 Feature Flag & Configuration (`web/src/lib/proctoring-config.ts` & `web/src/lib/env.ts`)
- Configured via environment variable (`ENABLE_PROCTORING` / `PROCTORING_ENABLED`) and programmatic helper `isProctoringFeatureEnabled()`.
- When disabled:
  - Normal examination execution (attempt start, answer saving, timer, evaluation, submission) continues without disruption.
  - Proctoring API returns `{ success: true, enabled: false }` gracefully.

### 2.5 Central Proctoring Service (`web/src/lib/proctoring-service.ts`)
- `createProctoringEvent()`: Validates attempt existence, institution isolation, candidate ownership, attempt status, event types, confidence values, severity, duration, and duplicate submissions.
- `getAttemptProctoringEvents()`: Authoritative chronological query strictly ordered by `server_created_at ASC, id ASC`.

### 2.6 REST APIs
- `POST /api/student/attempts/[attemptId]/proctoring-events`: Authenticated candidate endpoint for reporting client observation events (e.g. `CAMERA_LOST`, `SYSTEM_WARNING`). Rejects trusted identity event forging with 403.
- `GET /api/teacher/attempts/[attemptId]/proctoring-events`: Authenticated teacher/admin endpoint for reviewing chronological proctoring timelines within their institution.

---

## 3. Automated Verification & Test Results

### 3.1 New Test Suites
1. **`web/src/tests/proctoring-temporal.unit.test.ts`** (6 tests)
   - Glitch rejection & single-frame debouncing
   - Full condition lifecycle (begins -> persists -> escalates -> recovers)
   - Flap damping and grace periods
   - Configurable thresholds
   - Multi-condition concurrent tracking
2. **`web/src/tests/proctoring-foundation.integration.test.ts`** (21 tests)
   - Valid event creation and persistence
   - Extensible behavioural and presence observation ingestion
   - Rejection of invalid/unknown event types and accusatory terms ("CHEATING")
   - Confidence bounds validation (0–100) and null confidence support
   - Severity validation and defaults
   - Negative duration rejection
   - Attempt isolation and non-existent attempt rejection (404)
   - Candidate restriction on trusted events (`FACE_VERIFIED` -> 403)
   - Multi-tenant cross-institution access rejection (404)
   - Server-authoritative timeline ordering independent of client clock skew
   - Idempotent duplicate handling via `client_event_id` and content deduplication
   - Feature flag disabled/enabled behavior
   - Full exam regression test with proctoring disabled

### 3.2 Regression Verification
- Complete Vitest test suite: **27 test files, 231 tests passing (100%)**.
- Python face microservice: **`test_face_service.py` 4/4 passing (100%)**.
- Next.js production build (`next build`): **Compiled successfully, zero errors**.
- ESLint: **Zero errors, zero warnings**.

---

## 4. Architectural Decisions
1. **Multi-Tenant Schema Consistency**: `institution_id` is maintained on `proctoring_events` with composite foreign key referencing `exam_attempts(id, institution_id)` to preserve the multi-tenant isolation model established in v0.1–v0.4.
2. **Server-Authoritative Ordering**: Rather than sorting events by `occurred_at` (which is vulnerable to candidate clock drift or client manipulation), event streams are authoritatively ordered by `server_created_at ASC, id ASC`.
3. **Observation Principle**: The database and API treat all proctoring events strictly as signals/telemetry. No event is ever labeled "cheating" or treated as an automated determination of guilt.
4. **Non-Blocking Feature Flag**: If proctoring is toggled off globally or per environment, exam APIs continue normal operation so proctoring maintenance cannot take down CBT examination delivery.

---

## 5. Known Limitations & Deferred Work
1. **WebSockets (Deferred to v0.5.4)**: Real-time dashboard streaming currently uses REST querying. WebSocket live event push is scheduled for v0.5.4.
2. **Biometric Face Inference (Deferred to v0.5.2)**: Python face service integration with real-time frame streaming and landmark evaluation begins in v0.5.2.
3. **Evidence Storage (Deferred to v0.5.5)**: `evidence_id` is nullable in this schema; actual snapshot and clip object storage integration is scheduled for v0.5.5.
