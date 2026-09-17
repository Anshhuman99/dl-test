# DI Test — Phase 09 Computer Laboratory Pilot & Live Proctoring

## Status
COMPLETED

## Objective
Support institutional on-premise computer laboratory pilots with physical workstation management, candidate seat allocations, strict LAN subnet restriction enforcement (CIDR/IP whitelist), real-time invigilator live proctor monitoring, emergency time extensions, invigilator force-submit, candidate misconduct disqualification, and administrative pilot readiness diagnostics.

---

# 1. Scope

## Build
- Database Schema & Tables:
  - `lab_workstations`: Institutional workstations with laboratory name, station code, IP address, and status.
  - `exam_allocations`: Candidate assignment to specific exams and workstations.
  - `exams` extensions: `allowed_ip_range` (CIDR blocks or comma-separated IP whitelist).
  - `exam_attempts` extensions: `client_ip`, `workstation_id`, `extra_time_minutes`, `is_disqualified`, `disqualification_reason`.
- LAN Restriction Engine in `web/src/lib/pilot-service.ts`:
  - `isIpInAllowedRange`: CIDR IPv4 bitmask calculation and IP matching.
  - `validateExamLanIp`: Throws 403 when candidate client IP falls outside authorized laboratory network.
  - Integration with `startOrResumeAttempt`: Enforces LAN subnet check and binds workstation.
- Workstation Management & Candidate Allocation:
  - `createLabWorkstation` & `listLabWorkstations`: Register and query lab workstations.
  - `allocateCandidate` & `listExamAllocations`: Assign candidates to exam seats.
- Live Invigilator Proctoring Engine:
  - `getLiveProctorData`: Real-time aggregated candidate grid with progress, remaining time, violations, face status, and integrity scores.
  - `grantTimeExtension`: Grants 1–180 minutes extra time to active candidates.
  - `invigilatorForceSubmit`: Authoritative emergency submission of candidate attempt.
  - `disqualifyCandidate`: Disqualifies candidate for misconduct, zeros score, and marks attempt submitted.
- Administrative Diagnostics:
  - `getPilotReadinessReport`: Automated multi-tier diagnostic verifying database connectivity, schema table existence, active connection pool, and subsystem integrity.
- API Endpoints:
  - `GET /api/teacher/exams/[examId]/proctor`
  - `POST /api/teacher/attempts/[attemptId]/time-extension`
  - `POST /api/teacher/attempts/[attemptId]/force-submit`
  - `POST /api/teacher/attempts/[attemptId]/disqualify`
  - `GET /api/teacher/exams/[examId]/allocations`
  - `POST /api/teacher/exams/[examId]/allocations`
  - `GET /api/teacher/workstations`
  - `POST /api/teacher/workstations`
  - `GET /api/admin/pilot-readiness`
- UI Components:
  - `ProctorMonitorClient`: Real-time invigilator surveillance dashboard with 5-second polling, time extensions, force submit, disqualification, and audit log links.
  - `/dashboard/teacher/exams/[examId]/proctor`: Dedicated invigilator monitor screen.
  - `PilotReadinessWidget`: Admin system health and phase readiness checklist widget.

## Security Rules
- Only authorized laboratory IPs can start or resume attempts when `allowed_ip_range` is configured on an exam; external IPs are rejected with HTTP 403.
- Disqualified attempts cannot submit further answers; any subsequent answer writes are rejected with HTTP 403.
- Time extensions can only be granted to `IN_PROGRESS` attempts and must be between 1 and 180 minutes.
- Only users with `TEACHER` or `ADMIN` roles can access proctoring endpoints and workstation management.
- All workstation, allocation, and proctor operations are strictly isolated by `institution_id`. Cross-tenant queries return HTTP 404 without leaking data.

---

# 2. Acceptance Criteria
- [x] Lab workstations can be created, indexed, and queried per institution.
- [x] Candidates can be allocated to specific workstations for examinations.
- [x] LAN IP restriction validates CIDR blocks and IP whitelists; non-whitelisted IPs receive 403.
- [x] Invigilator live proctoring endpoint returns live candidate states, progress, remaining time, violations, face status, and integrity scores.
- [x] Time extension adds extra time to candidate expiration and records `extra_time_minutes`.
- [x] Invigilator force-submit immediately concludes and scores in-progress candidate attempt.
- [x] Disqualification flags attempt as `is_disqualified = TRUE`, zeroes score, and prevents future answers.
- [x] Admin pilot readiness diagnostic runs connectivity, latency, schema table verification, and connection pool checks.
- [x] Cross-tenant proctoring actions return HTTP 404.
- [x] Concurrency and stress simulations demonstrate stable execution under multi-candidate parallel load.
