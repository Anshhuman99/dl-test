# DI Test v0.5 — Product Requirements Document

**Release:** v0.5 — Real-Time Examination & Proctoring
**Builds on:** v0.4 (Production Hardening). v0.4 stays untouched; all work is new and forward.
**Status:** Draft

---

## 1. Overview

DI Test is a computer-based testing (CBT) platform for institutions. v0.1–v0.4 delivered the foundation, pilot reliability, institutional CBT and production hardening, plus a biometric prototype and a basic invigilation system.

v0.5 turns that prototype into a proper real-time proctoring subsystem: it verifies who the candidate is, watches for suspicious behaviour during the exam, and shows invigilators what is happening live.

**Core principle:** the system records observations. It never decides that someone cheated. A human invigilator makes the final judgement.

## 2. Problem Statement

- The biometric prototype is not reliable enough for real exams (no liveness check, no uncertain state, no audit trail).
- Live monitoring is not fast or structured enough for invigilators to react in time.
- There is no single, consistent way to record and review proctoring events.
- Biometric data needs real privacy and security controls before institutions can trust it.
- The system has not been proven at 100 concurrent candidates.

## 3. Goals

1. Verify candidate identity reliably, including during the exam.
2. Detect face presence, head pose, possible speech and spoofing attempts, without false alarms from single bad frames.
3. Record every observation in one central event model.
4. Deliver events to the teacher dashboard in under 500 ms.
5. Protect biometric data (encryption, retention, deletion, audit, isolation).
6. Pass a 100-concurrent-candidate validation test.

## 4. Non-Goals

- Automatic cheating verdicts or automatic exam termination.
- Horizontal scaling, Redis, load balancing (v0.6).
- Adversarial/tamper security programme (v0.7).
- Adaptive testing and advanced analytics are scoped in [the v0.8 specification](v0.8/spec.md).
- LMS/SSO integrations and institutional reporting (v0.9).
- Continuous full-length video recording of every candidate by default.

## 5. Users

| User | What they need |
|---|---|
| **Candidate** | A smooth enrollment and exam experience; clear feedback if the camera or face is not detected. |
| **Invigilator / Teacher** | A live dashboard showing events as they happen, with enough evidence to judge each one. |
| **Institution Admin** | Control over evidence settings, retention, access and deletion of biometric data. |
| **Platform Operator** | Metrics and audit logs to confirm the system is healthy and compliant. |

## 6. Functional Requirements

### 6.1 Biometric Identity
- **FR-1.1** Enroll a candidate: capture reference face, generate embedding, store a secure biometric template.
- **FR-1.2** Verify identity at exam start by comparing the current face's embedding to the template.
- **FR-1.3** Re-verify identity during the exam.
- **FR-1.4** Use configurable confidence thresholds producing three outcomes: **match**, **mismatch**, **uncertain**.
- **FR-1.5** Emit an identity mismatch event when verification fails.
- **FR-1.6** Write every biometric action to an audit trail.

### 6.2 Face Presence
- **FR-2.1** Detect `FACE_PRESENT`, `FACE_ABSENT`, `MULTIPLE_FACES`, `CAMERA_LOST`.
- **FR-2.2** Events fire only after a configurable duration threshold. One bad frame must never create an incident.

### 6.3 Head Pose
- **FR-3.1** Estimate yaw, pitch and roll.
- **FR-3.2** Emit events for sustained looking away and excessive head tilt.
- **FR-3.3** Events are duration-based, never single-frame.

### 6.4 Possible Speech
- **FR-4.1** Analyse facial landmarks / mouth movement.
- **FR-4.2** Emit `POSSIBLE_SPEECH`. The event name and UI must never say "cheating".

### 6.5 Liveness
- **FR-5.1** Add anti-spoofing to identity verification.
- **FR-5.2** Must be tested against: photograph, phone displaying a photograph, prerecorded video, normal live candidate.
- **FR-5.3** A failed liveness check is recorded as an event and affects the identity result.

### 6.6 Proctoring Event Engine
- **FR-6.1** All events use one `ProctoringEvent` model:

| Field | Description |
|---|---|
| `attempt_id` | Exam attempt the event belongs to |
| `type` | Event type (e.g. `FACE_ABSENT`) |
| `timestamp` | When it started |
| `duration` | How long it lasted |
| `confidence` | Detector confidence |
| `severity` | Low / medium / high |
| `evidence` | Reference to stored evidence |

- **FR-6.2** Every detector (identity, presence, pose, speech, liveness) writes through this engine.

### 6.7 Real-Time Monitoring
- **FR-7.1** Replace the current live-monitoring mechanism with WebSockets: Candidate → Proctoring engine → WebSocket → Teacher dashboard.
- **FR-7.2** Event propagation target: **under 500 ms**.
- **FR-7.3** Dashboard shows live events per candidate and updates without page refresh.

### 6.8 Evidence
- **FR-8.1** Evidence level is configurable per deployment: event metadata only, metadata + snapshot, or metadata + short clip.
- **FR-8.2** Default must not store hours of video per candidate.

### 6.9 Privacy & Biometric Security
- **FR-9.1** Encrypt biometric data at rest and in transit.
- **FR-9.2** Protect biometric templates (no raw reversible storage).
- **FR-9.3** Configurable retention policy with automatic expiry.
- **FR-9.4** Deletion workflow for biometric data and evidence.
- **FR-9.5** Access auditing: who viewed what, and when.
- **FR-9.6** Strict teacher/admin permissions on biometric data and evidence.
- **FR-9.7** Biometric data masking where full data is not needed.
- **FR-9.8** Tenant isolation: one institution can never access another's biometric data or events.

### 6.10 100-Seat Validation
- **FR-10.1** Run a real test with 100 concurrent candidates, webcams, exam sessions, biometric sessions, answer streams and monitoring sessions.
- **FR-10.2** Measure CPU, RAM, network, database latency, biometric latency, WebSocket latency, dropped events, dropped answers.

## 7. Non-Functional Requirements

| Area | Requirement |
|---|---|
| Latency | Event propagation < 500 ms |
| Reliability | No dropped answers; no dropped events under the 100-seat test |
| False alarms | Duration thresholds required for all presence/pose/speech events |
| Security | Encryption, auditing and tenant isolation as in 6.9 |
| Compatibility | Existing v0.4 exam flows continue to work unchanged |
| Configurability | Thresholds, durations and evidence level are configurable, not hard-coded |

## 8. Acceptance Criteria (v0.5 is done when all pass)

- [ ] Enrollment, verification and re-verification work, with match / mismatch / uncertain outcomes.
- [ ] Liveness correctly handles photo, phone photo, prerecorded video and live candidate.
- [ ] Presence, head pose and possible-speech events fire only after duration thresholds.
- [ ] All events are stored through the single `ProctoringEvent` model.
- [ ] WebSocket events reach the dashboard in < 500 ms.
- [ ] Evidence levels are configurable and default to non-continuous storage.
- [ ] Encryption, retention, deletion, access auditing, permissions and tenant isolation are implemented and verified.
- [ ] **100-concurrent-candidate test passes** with zero dropped answers and zero dropped events, and results recorded.
- [ ] v0.4 behaviour is unchanged.

## 9. Delivery Phases

| Phase | Scope |
|---|---|
| 00 | Biometric architecture |
| 01 | Face monitoring (presence, head pose, possible speech) |
| 02 | Liveness |
| 03 | Proctoring event engine |
| 04 | Real-time monitoring (WebSockets) |
| 05 | Evidence |
| 06 | Privacy & security |
| 07 | 100-seat validation |

Each phase ends with a short report and its acceptance evidence before the next begins.

## 10. Risks

| Risk | Mitigation |
|---|---|
| False positives annoy candidates and invigilators | Duration thresholds, configurable sensitivity, observation-only language |
| Biometric latency under load | Measure early; keep the biometric service separable |
| Liveness is bypassed by good spoofs | Test against defined spoof types; treat as an ongoing improvement area |
| Biometric data breach or misuse | Encryption, auditing, retention limits, tenant isolation |
| 100-seat test exposes bottlenecks | Run smaller trial runs during development, not only at the end |

## 11. Open Questions

1. What are the current v0.4 live-monitoring mechanism and biometric service interfaces?
2. What default thresholds should be used for confidence and durations?
3. Which evidence level should be the default deployment setting?
4. What retention period should apply to biometric templates and evidence?
5. What hardware will be used for the 100-seat test?