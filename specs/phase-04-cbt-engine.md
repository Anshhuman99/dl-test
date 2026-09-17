# DI Test — Phase 04 Computer-Based Testing (CBT) Engine

## Status
COMPLETED

## Objective
Deliver the real-time student Computer-Based Testing (CBT) interface and server engine
enabling candidates to view active tests, initiate attempts, answer questions, navigate with
a question palette, and persist responses reliably with server-authoritative timer enforcement.

---

# 1. Scope

## Build
- Relational schema for `exam_attempts` and `student_answers`.
- Student exam discovery listing published tests within their tenant.
- Attempt lifecycle initiation and resumption (`IN_PROGRESS`).
- Server-authoritative timer: `expires_at = LEAST(started_at + duration, ends_at)`.
- Real-time client countdown synchronized with server remaining time.
- Question palette (Answered, Unanswered, Flagged for Review, Current Question).
- Answer persistence: Save option, change option, clear option, toggle review flag.
- Answer key isolation: Student endpoints NEVER return `is_correct` field.
- Clean CBT test-taking player UI at `/dashboard/student/cbt/[attemptId]`.

## Security Rules
- Only `STUDENT` role can start attempts and submit answers.
- Strict multi-tenant isolation: Students cannot see or take other institutions' exams.
- Cross-student attempt tampering is blocked (404).
- Automatic lock and auto-submit upon timer expiration.

---

# 2. Acceptance Criteria
- [x] Student can view available published exams for their institution.
- [x] Student can view exam overview without leaking questions or answers prior to start.
- [x] Student can start attempt with server-calculated expiration time.
- [x] Student CBT questions contain options with text and labels but NO `is_correct` indicator.
- [x] Student can select, change, and clear answers with immediate database persistence.
- [x] Student can mark questions for review and navigate questions via question palette.
- [x] Reloading or resuming an in-progress attempt restores all previously saved answers.
- [x] Expired attempts reject further modifications and transition to locked state.
- [x] Cross-tenant access and cross-student attempt tampering return 404.
- [x] Automated integration tests pass via `npm test`.
