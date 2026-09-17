# DI Test — Phase 05 Evaluation, Scoring & Submission

## Status
COMPLETED

## Objective
Implement server-authoritative submission, deterministic objective scoring (supporting
positive marks and negative marking deductions), candidate scorecard generation, and teacher
submission review dashboards.

---

# 1. Scope

## Build
- Atomic submission transaction with row-level locking (`SELECT ... FOR UPDATE`).
- State transition: `IN_PROGRESS` -> `SUBMITTED`.
- Server-side deterministic evaluation algorithm:
  - Correct answer: `+question.marks`
  - Incorrect answer: `-exam.negative_marking`
  - Unanswered question: `0`
  - Accurately computes `score`, `total_marks`, `percentage`, `correct_count`, `incorrect_count`, `unanswered_count`.
- Idempotent submission: Repeated submission calls return the consistent evaluated result.
- Locking: Once submitted, answer modification attempts return 403.
- Student scorecard result view at `/dashboard/student/cbt/[attemptId]/result`.
- Teacher submission management table at `/dashboard/teacher/exams/[examId]/submissions`.

## Security Rules
- Scoring is exclusively computed on the server against authoritative `question_options`.
- Clients cannot submit scores, question counts, or status directly.
- Cross-tenant attempt evaluation or result retrieval is rejected with 404.
- Unauthenticated requests return 401.

---

# 2. Acceptance Criteria
- [x] Student can submit completed examination attempt manually.
- [x] Expired examinations automatically lock and submit on the server.
- [x] Evaluation computes marks with correct positive scoring and negative deductions.
- [x] Once submitted, attempt is permanently locked from answer modifications.
- [x] Submission operations are idempotent.
- [x] Student can view their evaluation summary scorecard with percentage and counts.
- [x] Teacher and Admin can view student submissions, scores, and timestamps for their institution.
- [x] All 58 test suite tests pass cleanly without regression.
- [x] Linting and Next.js production build pass with 0 errors.
