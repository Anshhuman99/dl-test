# DI Test — Phase 07 Candidate Face Verification

## Status
COMPLETED

## Objective
Deliver a candidate identity verification system combining a Python face verification microservice
with server-authoritative TypeScript orchestration and PostgreSQL persistence, preventing candidate
impersonation during examinations through baseline enrollment and snapshot verification audits.

---

# 1. Scope

## Build
- Python Face Verification microservice (`face-service/app.py`):
  - Endpoints: `GET /health`, `POST /detect`, `POST /verify`.
  - Feature extraction and cosine similarity verification with entropy/luminance telemetry.
  - Portable execution without external package requirement (using Python standard library `http.server`).
- TypeScript orchestration service (`web/src/lib/face-service.ts`):
  - Baseline candidate enrollment in `student_face_profiles`.
  - Verification snapshot logging in `face_verifications`.
  - Resilient hybrid execution (remote service client + deterministic embedded evaluator).
- API Routes:
  - `POST /api/student/face/enroll`
  - `GET /api/student/face/profile`
  - `POST /api/student/attempts/[attemptId]/face-verify`
  - `GET /api/teacher/attempts/[attemptId]/face-verifications`
- Student CBT Biometric Pre-Exam Gate (`web/src/components/cbt/FaceVerificationGate.tsx`).

## Security Rules
- Only `STUDENT` role can enroll face or submit face verification for their own attempt.
- Candidates cannot verify attempts belonging to other students or other institutions (returns 404).
- Only `TEACHER` and `ADMIN` roles can audit face verifications for attempts within their institution.
- Cross-tenant requests return 404 without leaking candidate biometric records.

---

# 2. Acceptance Criteria
- [x] Candidate can enroll baseline facial profile photo.
- [x] Face verification compares candidate snapshot against enrolled baseline.
- [x] Matching face returns `MATCH` with confidence $\ge 70\%$.
- [x] Flat/blank or non-human image returns `NO_FACE` status.
- [x] Dissimilar face returns `MISMATCH` status.
- [x] Teacher/Admin can review biometric audit trail per attempt.
- [x] Python microservice passes automated unit tests via `python3 test_face_service.py`.
- [x] Multi-tenant isolation returns 404 on cross-institution biometric requests.
- [x] All automated integration tests pass cleanly via `npm test`.
