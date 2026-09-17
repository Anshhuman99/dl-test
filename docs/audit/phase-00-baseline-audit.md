# DI Test v0.2 — Phase 0: Baseline Audit Report

**Date:** 2026-09-18  
**Scope:** Verification of v0.1 codebase, dependencies, database schema, services, test suites, and end-to-end workflows.  
**Deliverable:** Verified v0.1 Baseline.

---

## 1. Repository, Environment & Service Audit

| Component | Status | Details |
|---|---|---|
| **PostgreSQL Database** | Verified | Running on port 5432, database `di_test` active. 13 core tables, indexes, cascading foreign keys, and composite uniqueness constraints intact. |
| **Next.js Web Portal** | Verified | Next.js 16.3.5 (Turbopack), React 19.2.8, TailwindCSS v4, TypeScript 5. Node engine `>=20.0.0`. |
| **Python Face Service** | Verified | Python 3 standard library HTTP service (`app.py`), cosine similarity feature extractor, zero heavy external dependencies. |
| **Database Seed Fixtures** | Verified | Seed script `web/src/scripts/seed.ts` populates multi-tenant institutions (`Apex Institute of Technology`, `Beacon Coaching Academy`), test users across all three roles, and draft/published exam fixtures. |

---

## 2. Test, Lint & Production Build Results

### 2.1 Automated Unit & Integration Tests (Vitest)
- **Command:** `npm test`
- **Result:** 12 test files passed, 99 tests passed, 0 failures.
  - `src/lib/password.unit.test.ts` (6 tests) — Pass
  - `src/lib/db.unit.test.ts` (8 tests) — Pass
  - `src/lib/db.integration.test.ts` (2 tests) — Pass
  - `src/app/api/health/route.test.ts` (2 tests) — Pass
  - `src/tests/auth-isolation.integration.test.ts` (19 tests) — Pass
  - `src/tests/exam-authoring.integration.test.ts` (10 tests) — Pass
  - `src/tests/cbt-engine.integration.test.ts` (6 tests) — Pass
  - `src/tests/evaluation-submission.integration.test.ts` (5 tests) — Pass
  - `src/tests/results-analytics.integration.test.ts` (8 tests) — Pass
  - `src/tests/face-verification.integration.test.ts` (8 tests) — Pass
  - `src/tests/security-events.integration.test.ts` (8 tests) — Pass
  - `src/tests/lab-pilot.integration.test.ts` (17 tests) — Pass

### 2.2 Python Face Service Tests
- **Command:** `python3 test_face_service.py`
- **Result:** 4 tests passed, 0 failures (Feature extraction, blank image rejection, cosine similarity match, face absence detection).

### 2.3 Code Quality & Linter
- **Command:** `npm run lint`
- **Initial Finding:** ESLint reported 3 errors in `server.js` due to CommonJS `require()` style imports.
- **Resolution:** Added file-specific ESLint rule configuration in `eslint.config.mjs`.
- **Current Status:** 0 errors, 0 warnings.

### 2.4 Production Build
- **Command:** `npm run build`
- **Result:** Compiled successfully. Static generation (12/12 pages) and dynamic API route compilation completed with 0 errors.

---

## 3. End-to-End Exam Workflow Verification

The end-to-end CBT lifecycle was executed programmatically from start to finish:
1. **Authoring & Validation:** Teacher authored draft exam with 10 questions and 4 options each; server-side validation prevented publishing until schedule window and instructions were valid.
2. **Publishing:** Clean atomic transition from `DRAFT` to `PUBLISHED` state.
3. **Student Enrolment & Candidate Seating:** Candidate allocated to computer laboratory workstation.
4. **Attempt Initialization:** Student authenticated, verified baseline face profile, and began examination; server computed authoritative `expires_at`.
5. **CBT Execution & Persistence:** Student navigated questions, selected answers, and flagged items; answers persisted immediately to `student_answers`.
6. **Security Auditing:** Tab blur and devtools attempts logged with client IP, reducing candidate integrity score accordingly.
7. **Submission & Evaluation:** Attempt locked with `FOR UPDATE`; score evaluated deterministically with positive marks and negative penalty penalties applied.
8. **Results & Analytics:** Student viewed score and performance breakdown; teacher reviewed item discrimination and score distribution.

---

## 4. Gaps and Bugs Identified for Hardening

1. **Network Interruption Handling:** During momentary network drops or server timeout, student answers in `CbtExamPlayer` could fail to persist without local queueing or automatic resynchronization.
2. **Offline Detection:** Absence of client-side online/offline indicator in the CBT exam interface.
3. **Keyboard Accessibility:** Missing keyboard shortcuts for question navigation and option selection.
4. **Pre-Submission Review Summary:** Candidate submission dialog lacked an itemized breakdown of answered vs. unanswered vs. flagged questions.
5. **Controlled Institutional Pilot Automation:** Need for a repeatable automated simulation script to stress-test 5-10 synthetic candidate accounts through diverse scenarios (normal, offline queueing, timer expiry, invigilator interventions).
6. **Database Backup & Recovery:** Absence of automated database backup and restore verification scripts.

---

## Conclusion
Baseline v0.1 is verified, stable, and ready for hardening across Phases 1 through 5.
