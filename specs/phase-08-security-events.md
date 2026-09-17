# DI Test — Phase 08 Security, Anti-Cheat & Audit Events

## Status
COMPLETED

## Objective
Capture, persist, and analyze real-time examination security events (tab blur/switching, fullscreen
exits, copy/paste attempts, context menu interception, restricted keystrokes, network status), compute
dynamic candidate integrity scores ($0–100\%$), trigger automated warnings, and provide teacher audit trails.

---

# 1. Scope

## Build
- Database schema: `exam_audit_events` with indexed event queries.
- Client-side monitoring engine in `web/src/components/cbt/CbtExamPlayer.tsx`:
  - Tab switch / window focus loss detection (`visibilitychange`, `blur`).
  - Fullscreen lockdown monitoring (`fullscreenchange`).
  - Clipboard copy & paste prevention (`copy`, `paste`).
  - Context menu prevention (`contextmenu`).
  - Developer tools & restricted shortcut interception (`keydown` for F12, Ctrl+Shift+I).
  - Background presence heartbeat (`HEARTBEAT` pings).
  - Real-time warning alert banner and candidate integrity score badge.
- Server-side security engine in `web/src/lib/security-service.ts`:
  - Event ingestion and severity weighting (`CRITICAL`, `WARNING`, `INFO`).
  - Authoritative integrity score calculation ($100 - \text{crit} \times 15 - \text{warn} \times 5$).
  - Automated threshold checking against exam `max_violations` for candidate disqualification.
- API Routes:
  - `POST /api/student/attempts/[attemptId]/security-events`
  - `GET /api/teacher/attempts/[attemptId]/security-events`
  - `GET /api/teacher/exams/[examId]/security-events`

## Security Rules
- Only the candidate who owns an active `IN_PROGRESS` attempt can submit security audit events.
- Security events cannot be posted to `SUBMITTED` or `EXPIRED` attempts (returns 400).
- Cross-student attempt tampering is rejected with 404.
- Only `TEACHER` and `ADMIN` can retrieve attempt security audit logs and exam-level incident summaries.
- Cross-tenant requests to security logs return 404 without leaking candidate attempt information.

---

# 2. Acceptance Criteria
- [x] Client detects tab blur, fullscreen exits, clipboard attempts, and right-click actions.
- [x] Server persists events in `exam_audit_events` with IP, user agent, details, and severity.
- [x] Candidate integrity score dynamically updates and reflects incident severity weights.
- [x] Disqualification flag triggers when violations exceed `max_violations`.
- [x] Submitting security events to locked/submitted attempts is rejected with 400.
- [x] Teacher/Admin can retrieve complete audit timeline with event details per attempt.
- [x] Teacher/Admin can retrieve exam-wide security overview identifying high-risk candidates.
- [x] Multi-tenant isolation returns 404 on cross-institution security queries.
- [x] Automated integration tests pass cleanly via `npm test`.
