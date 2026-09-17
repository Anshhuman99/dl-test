# DI Test — Phase 06 Results, Psychometrics & Analytics

## Status
COMPLETED

## Objective
Deliver institutional exam analytics, score distribution histograms, question-level psychometrics
(difficulty index and discrimination index, distractor frequency analysis), candidate results export (CSV),
longitudinal candidate examination history, and detailed question-by-question candidate scorecard reviews.

---

# 1. Scope

## Build
- Server-side psychometrics and analytics calculations in `web/src/lib/cbt-service.ts`:
  - Exam aggregate metrics: Total attempts, submitted attempts, completion rate, average score, median score, highest score, lowest score, standard deviation, pass count, pass rate.
  - Score distribution histogram bins (`0–20%`, `21–40%`, `41–60%`, `61–80%`, `81–100%`).
  - Question item analysis: Facility value / difficulty index ($P$), discrimination index ($D$ comparing top 27% vs bottom 27%), distractor choice frequencies (A, B, C, D, unselected).
  - Subject and topic aggregate accuracy breakdowns.
- CSV results export engine streaming full candidate rosters with rank, email, score, percentage, correct/incorrect counts, and duration taken.
- Candidate results history service and post-submission question review with correct answers and explanations.
- API Endpoints:
  - `GET /api/teacher/exams/[examId]/analytics`
  - `GET /api/teacher/exams/[examId]/export`
  - `GET /api/student/results`
  - `GET /api/student/attempts/[attemptId]/review`
- Teacher Analytics Dashboard at `/dashboard/teacher/exams/[examId]/analytics`.
- Student Results History Dashboard at `/dashboard/student/results`.
- Student Question Review Section at `/dashboard/student/cbt/[attemptId]/result`.

## Security Rules
- Only `TEACHER` and `ADMIN` can view exam analytics and export candidate rosters.
- Cross-tenant requests to analytics or export return 404 without leaking exam data.
- Student accounts requesting teacher analytics APIs return 403.
- Students can only view their own past results and reviews (cross-student attempt review returns 404).
- Attempt question review is strictly rejected with 400 if the examination attempt is still `IN_PROGRESS`.

---

# 2. Acceptance Criteria
- [x] Teacher/Admin can retrieve comprehensive aggregate analytics for an exam.
- [x] Question item analysis correctly computes difficulty ($P$) and discrimination ($D$) indices.
- [x] Distractor distribution counts student option selections accurately.
- [x] Teacher can download a structured CSV report of all candidate submissions.
- [x] Student can view history of all their past exams with scores, percentages, and institutional rank.
- [x] Student can review submitted attempts question-by-question with selected options vs correct keys.
- [x] Active `IN_PROGRESS` attempts cannot access question reviews before submission.
- [x] Cross-institution access to exam analytics or results returns 404.
- [x] Automated integration tests cover analytics calculations, CSV export, student reviews, and security isolation.
