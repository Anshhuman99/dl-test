# DI Test v0.2 — Phase 1: Security & Data Integrity Audit Report

**Date:** 2026-09-18  
**Scope:** Authentication, Role-Based Access Controls (RBAC), Multi-Tenant Isolation, Answer Key Protection, Scoring Integrity, and Audit Logging.  
**Deliverable:** Security and Integrity Audit.

---

## 1. Executive Summary

Phase 1 evaluated and verified the security architecture of the DI Test platform under strict adversarial conditions. All core security invariants were tested against unauthorized privilege escalation, cross-tenant resource enumeration, answer key leakage, and client-side scoring tampering.

A dedicated automated test suite (`web/src/tests/v02-security-integrity.test.ts`) comprising 16 automated security specifications was executed, passing with 100% success.

---

## 2. Security Audit Findings & Verification

### 2.1 Authentication & Session Security
- **Server-Side Session Storage:** Sessions are stored exclusively in the PostgreSQL database with cryptographically random 32-byte hexadecimal identifiers generated via `crypto.randomBytes(32)`.
- **Validation Constraints:** Every authenticated request verifies `expires_at > NOW()` and `revoked_at IS NULL`.
- **Immediate Revocation on Logout:** Calling `/api/auth/logout` immediately updates `revoked_at = NOW()`. Subsequent requests utilizing the revoked token are immediately rejected with `HTTP 401 Unauthorized`.
- **Password Protection:** Password hashes are generated with strong one-way cryptographic hashing (PBKDF2/scrypt). Password hashes are never exposed in JSON responses, session cookies, or user inspection endpoints.

### 2.2 Role-Based Access Control (RBAC)
- **Privilege Separation:**
  - `STUDENT`: Permitted only to list assigned exams, start/resume their own attempts, save answers, report security telemetry, and view their own submitted results. Any attempt to invoke `/api/teacher/*` or `/api/admin/*` is rejected with `HTTP 403 Forbidden`.
  - `TEACHER`: Permitted to author, configure, reorder questions, publish exams, view allocations, and examine proctoring/analytics. Any attempt to access `/api/admin/*` is rejected with `HTTP 403 Forbidden`.
  - `ADMIN`: Permitted to manage users, inspect institution-wide statistics, and review pilot readiness.
- **Fail-Closed Architecture:** Any endpoint without a valid Bearer token or session cookie returns `HTTP 401 Unauthorized`.

### 2.3 Multi-Tenant Isolation
- **Strict Institution Scoping:** All relational tables (`institutions`, `users`, `exams`, `questions`, `question_options`, `exam_attempts`, `student_answers`, `face_verifications`, `exam_audit_events`, `lab_workstations`, `exam_allocations`) maintain `institution_id UUID NOT NULL` with foreign key constraints.
- **Enumeration Prevention (Anti-IDOR):** Direct manipulation of UUIDs across institutions (e.g., Institution B teacher requesting an Institution A exam ID) returns `HTTP 404 Not Found` rather than 403, preventing attackers from confirming the existence of cross-tenant resource IDs.
- **Attempt Separation:** A student from Institution B cannot start an attempt on an Institution A exam, nor can they view or modify attempts belonging to Institution A.

### 2.4 Answer Key Confidentiality & Scoring Integrity
- **Answer Key Exemption:** Server queries for student CBT attempt retrieval (`getAttemptState`) explicitly omit `is_correct` from the `SELECT` projection (`SELECT qo.id, qo.question_id, qo.label, qo.text FROM question_options qo...`).
- **Inspection Verification:** Verification confirmed that student-facing payloads do not contain `is_correct` or `isCorrect` attributes on any question or option object.
- **Server-Authoritative Scoring:** Scoring is executed entirely on the server using transactional row locks (`SELECT ... FOR UPDATE`). Client-submitted payload properties attempting to inject scores or marks are ignored.
- **Negative Marking Compliance:** Positive marks and negative penalty deductions are computed against server truth. Final total scores are clamped to a lower bound of `0.00` to prevent negative final percentages.

### 2.5 Audit Logging & Anti-Tamper Security Events
- **Event Persistence:** Suspicious actions (such as window blur, fullscreen departure, restricted key navigation, face verification failure) are captured in `exam_audit_events` with client IP address, user agent, and timestamp.
- **Integrity Score Degradation:** Each recorded incident systematically reduces the candidate's attempt integrity score from 100%, providing invigilators with real-time indicators of suspicious behaviour.

---

## 3. Test Suite Verification

| Test Suite | Tests | Result | Execution Time |
|---|---|---|---|
| `v02-security-integrity.test.ts` | 16 | Passed | 422 ms |
| `auth-isolation.integration.test.ts` | 19 | Passed | 1,257 ms |
| `security-events.integration.test.ts` | 8 | Passed | 240 ms |

---

## Conclusion
Phase 1 security requirements are verified and hardened.
