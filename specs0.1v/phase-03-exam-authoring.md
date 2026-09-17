# DI Test — Phase 03 Exam Authoring

## Status
COMPLETED

## Objective
Build the teacher-side exam authoring system for creating, configuring,
editing, and publishing multiple-choice exams for students in the same institution.

---

# 1. Scope

## Build
- Relational schema for `exams`, `questions`, and `question_options`.
- Draft exam creation and configuration (title, instructions, duration, marks, negative marking, schedule).
- MCQ question authoring with options A–D and a marked correct answer.
- Question ordering, updating, removal, and sequential compaction.
- Server-side publication validation (mark totals, instructions, schedule window).
- Atomic state transition to `PUBLISHED` (locking authoring mutations).
- Institution-isolated APIs under `/api/teacher/exams`.
- Responsive teacher authoring UI under `/dashboard/teacher/exams`.

## Security Rules
- Only `TEACHER` and `ADMIN` roles can author or publish exams.
- Cross-tenant access is strictly rejected with 404.
- Answer key indicator (`is_correct`) is restricted to authoring contexts and never exposed to student-facing channels.

---

# 2. Acceptance Criteria
- [x] Authorised teacher can create a draft exam with title, duration, schedule, and instructions.
- [x] Authorised teacher can retrieve and view their institution's exams.
- [x] Authorised teacher can edit draft exam configurations (title, duration, marks, instructions).
- [x] Authorised teacher can add, edit, and remove MCQ questions with options A–D and a marked correct option.
- [x] Authorised teacher can reorder questions, and the new sequence is deterministically persisted.
- [x] Server validates that exams missing required fields, questions, or correct options cannot be published.
- [x] Valid exams transition cleanly from `DRAFT` to `PUBLISHED` state via an atomic transaction.
- [x] Institution A teacher cannot view, edit, reorder, or publish Institution B exams (returns 404).
- [x] Direct resource ID manipulation across tenants or unauthorized roles is rejected.
- [x] Unauthenticated requests return 401; student accounts attempting authoring APIs return 403.
- [x] Automated unit and integration tests covering authoring, validation, reordering, and publishing pass via `npm test`.
