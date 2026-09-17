# Phase 3: Scheduling & Exam Operations Audit

## 1. Overview
Phase 3 operationalizes examination delivery for institutional proctoring: strict time window scheduling, configurable attempt limits (`max_attempts`), candidate eligibility verification (account state, department, batch cohort), batch automated workstation allocation, and invigilator roster and attendance tools.

## 2. Implemented Features
1. **Schedule Windows & Attempt Policies:**
   - Teachers and administrators can configure `starts_at`, `ends_at`, `max_attempts` (1–10), `target_department`, and `target_batch`.
   - Schedule validation ensures window end strictly follows window start.
2. **Candidate Eligibility Verification Service (`scheduling-service.ts`):**
   - Endpoints: `GET /api/student/exams/[examId]/eligibility`.
   - Multi-factor eligibility check:
     - Candidate account status: must be `ACTIVE` (rejects `SUSPENDED` or `PENDING`).
     - Schedule window: rejects attempts prior to `starts_at` or following `ends_at`.
     - Department & Batch cohort restriction: rejects candidate if cohort does not match target.
     - Attempt ceiling: rejects candidates who have reached or exceeded `max_attempts`.
   - Authoritative integration: `startAttempt` in `cbt-service.ts` enforces these checks server-side.
3. **Automated Batch Workstation Allocation:**
   - Endpoint: `POST /api/teacher/exams/[examId]/allocations`.
   - Distributes active laboratory workstations 1-to-1 among eligible candidates in a single batch transaction.
   - Updates `exam_allocations` records idempotently.
4. **Invigilator Preparation Tools:**
   - Endpoint: `GET /api/teacher/exams/[examId]/roster`.
   - Real-time candidate roster displaying assigned workstation code, lab room, attendance status (`ALLOCATED`, `PRESENT`, `ABSENT`), live exam attempt progress (`IN_PROGRESS`, `SUBMITTED`, etc.), score, integrity score, and face verification confirmation.
   - Dynamic attendance update (`PATCH /api/teacher/exams/[examId]/roster`).
   - Official downloadable attendance sign-in sheet CSV (`GET /api/teacher/exams/[examId]/roster/export`) complete with signature lines for proctor verification.

## 3. Security & Multi-Tenant Boundaries
- All candidate allocations, invigilator rosters, and scheduling mutations are strictly scoped to `institution_id`.
- Candidates from other institutions or mismatched departments cannot access or start exams.

## 4. Test Verification
- Test file: `web/src/tests/v03-scheduling-operations.test.ts`
- 8 comprehensive automated test cases covering Schedule Window Validation, Department/Batch Eligibility, Account Suspension Blocking, Automated Workstation Batch Allocation, Live Invigilator Roster, and CSV Sign-In Sheet Export.
- Result: 8 / 8 tests passed.
