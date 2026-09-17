# DI Test v0.2 — Phase 2: CBT Reliability Audit Report

**Date:** 2026-09-18  
**Scope:** Examination Attempt Lifecycle, Server-Authoritative Timing, Answer Persistence, Offline Queueing & Network Interruption Recovery, Duplicate Submission Prevention, and Face Verification Resilience.  
**Deliverable:** Reliable Examination Workflow.

---

## 1. Executive Summary

Phase 2 verified and hardened the core Computer-Based Testing (CBT) engine against institutional failure modes: unexpected browser refresh, student workstation network disconnects, timer manipulation, double-submission race conditions, and face verification service drops.

All scenarios were validated via automated integration testing (`web/src/tests/v02-cbt-reliability.test.ts`) and user interface hardening (`web/src/components/cbt/CbtExamPlayer.tsx`).

---

## 2. CBT Reliability Architecture & Verification

### 2.1 Attempt Lifecycle (Start, Resume & Refresh)
- **Deterministic Attempt Initialization:** When candidate starts an exam, the server creates an `exam_attempts` record with an authoritative `expires_at = LEAST(now + duration_minutes, exam.ends_at)`.
- **Idempotent Resume:** Calling start/resume on an active attempt returns the existing active record without duplicating records in the database (`UNIQUE (exam_id, student_id)` constraint).
- **Refresh Resilience:** Browser refresh re-fetches attempt state from the server, immediately hydrating previously selected options and flagged states. The timer countdown is dynamically initialized from `(expires_at - now)`, preventing timer reset via page reloads.

### 2.2 Server-Authoritative Timer & Expiration Enforcement
- **Tamper-Proof State:** The examination countdown displayed in the browser is non-authoritative. The server inspects `expires_at` on every state transition and response submission.
- **Auto-Submission on Expiry:**
  - If a student sends an answer update after `expires_at`, the server automatically marks the attempt as `SUBMITTED`, evaluates all saved answers up to that point, and rejects the late update with `HTTP 403 Forbidden`.
  - Resuming or polling an attempt whose timer has expired triggers automatic server evaluation.

### 2.3 Answer Persistence & Local Resilience
- **Atomic Persistence:** Each answer selection executes an upsert (`INSERT ... ON CONFLICT (attempt_id, question_id) DO UPDATE`).
- **Immediate State Consistency:** Changing options (e.g. from Option A to Option B) or clearing a response (`selectedOptionId = null`) updates PostgreSQL synchronously.

### 2.4 Network Interruption & Recovery
- **Offline Detection:** `CbtExamPlayer` continuously monitors connection state via `navigator.onLine` and `online`/`offline` window events.
- **Client-Side Action Queue:** When the workstation loses network connectivity:
  - Candidates can continue answering, changing, or flagging questions without interruption.
  - Pending answer actions are queued in memory and backed by browser `localStorage` (`di_pending_<attemptId>`).
  - An informative banner alerts the candidate: *"Network disconnected. Your answers are safely stored locally and will sync automatically once reconnected."*
- **Automatic Reconnection Sync:** Upon network recovery (or periodic 8-second sync poll), the queue is flushed sequentially to `/api/student/attempts/[attemptId]/answers`.
- **Pre-Submission Sync Guard:** Submitting the examination requires flushing any pending queue items first to ensure zero responses are lost.

### 2.5 Duplicate Submission Prevention (Idempotency)
- **Transactional Row Locking:** `submitExamAttempt` acquires a row lock via `SELECT ... FOR UPDATE` on `exam_attempts`.
- **Concurrent Request Safety:** Tested under 5 concurrent parallel submission requests using `Promise.all`. The first request completes evaluation and marks `status = 'SUBMITTED'`. Subsequent parallel or repeated requests immediately detect `status = 'SUBMITTED'` and return the identical evaluation result idempotently without re-running scoring or corrupting counts.

### 2.6 Face Verification Resilience
- **Dual-Engine Architecture:** The platform utilizes an in-process TypeScript feature comparator mirroring the Python microservice algorithms, providing zero-downtime fallback when the external microservice is offline.
- **Graceful Error Handling:** If a candidate's webcam snapshot exhibits a mismatch (`MISMATCH`) or poor lighting/no face (`NO_FACE`), the failure is logged to `face_verifications` and an audit incident is recorded without crashing the server or terminating the candidate's examination prematurely.

---

## 3. Test Suite Verification

| Test Suite | Tests | Result | Execution Time |
|---|---|---|---|
| `v02-cbt-reliability.test.ts` | 7 | Passed | 257 ms |
| `cbt-engine.integration.test.ts` | 6 | Passed | 241 ms |
| `evaluation-submission.integration.test.ts` | 5 | Passed | 241 ms |

---

## Conclusion
Phase 2 reliability criteria are fully met. The examination workflow is robust against network interruptions, browser restarts, and race conditions.
