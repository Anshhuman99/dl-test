# DI Test — Roadmap

## Completed (do not modify)

- **v0.1** Foundation
- **v0.2** Pilot Reliability
- **v0.3** Institutional CBT
- **v0.4** Production Hardening

v0.4 stays exactly as it is. Work continues forward from v0.5.

---

## v0.5 — Real-Time Examination & Proctoring

The existing biometric prototype and invigilation system become a proper real-time examination subsystem.

1. **Biometric identity:** Candidates are enrolled with a reference face, which becomes an embedding and then a secure biometric template. During the exam, the current face is embedded and compared for similarity. The system supports verification, re-verification, confidence thresholds, an "uncertain" state, identity mismatch events and a biometric audit trail.
2. **Face presence:** The system detects `FACE_PRESENT`, `FACE_ABSENT`, `MULTIPLE_FACES` and `CAMERA_LOST`. Temporal thresholds ensure a single bad frame never creates an incident.
3. **Head pose:** The system measures yaw, pitch and roll, and flags sustained looking away and excessive head tilt. Events are duration-based, never single-frame.
4. **Possible speech:** Facial landmark and mouth-movement analysis emits `POSSIBLE_SPEECH`, never "cheating". The system records observations and the invigilator makes the final judgement.
5. **Liveness:** Anti-spoofing becomes part of identity verification. It is tested against a photograph, a phone showing a photograph, a prerecorded video and a normal live candidate.
6. **Proctoring event engine:** All events are centralised in one `ProctoringEvent` model with attempt_id, type, timestamp, duration, confidence, severity and evidence.
7. **Real-time monitoring:** Live monitoring moves to WebSockets (Candidate → Proctoring engine → WebSocket → Teacher dashboard), targeting under 500 ms event propagation.
8. **Evidence:** Evidence is configurable between event metadata, snapshots and short clips. Hours of video are not stored for every candidate unless a deployment requires it.
9. **Privacy and biometric security:** Adds encryption, template protection, retention policy, deletion workflow, access auditing, strict teacher/admin permissions, biometric data masking and tenant isolation.
10. **100-seat validation (acceptance gate):** A real test with 100 concurrent candidates, webcams, exam sessions, biometric sessions, answer streams and monitoring sessions. It measures CPU, RAM, network, database latency, biometric latency, WebSocket latency, dropped events and dropped answers. v0.5 is not complete until this passes.

---

## v0.6 — Scale & High Availability

The architecture is proven to grow beyond the 25-seat simulation.

1. **Load testing:** Progressive tests at 100, 250, 500, 750 and 1000 candidates. Capacity claims come from measurement, not documents.
2. **Redis:** Introduced only where it solves a real distributed problem: distributed rate limiting, WebSocket pub/sub, ephemeral session state and coordination.
3. **Horizontal application scaling:** A load balancer in front of multiple app nodes, all sharing Redis and PostgreSQL.
4. **Biometric scaling:** The Python biometric service becomes independently scalable behind an API with multiple workers. Workers are added only when measurements show a need.
5. **PostgreSQL scaling:** Connection management, query optimisation, partitioning where justified, read replicas where useful, backup strategy and recovery testing.
6. **Failure testing:** Deliberately kill an application node, Redis, the biometric service, a database connection, the network, a browser and a candidate machine, then verify exam state stays correct.

---

## v0.7 — Advanced Security & Exam Integrity

The system is hardened on the assumption that the candidate is actively trying to break it.

1. **Client tampering tests:** Modified timer, answers, attempt ID and API requests, plus replay attacks, DevTools manipulation, injected JavaScript and forged biometric results.
2. **Session security:** Short-lived tokens, rotation, replay protection, device/session binding, secure cookies, CSRF protection where applicable and strict API authorisation.
3. **Exam integrity tests:** Each of these must fail: Candidate A accessing Candidate B's attempt or answers, accessing another institution, accessing an expired exam, accessing a future exam.
4. **Biometric attack testing:** Real face, photo, video, different person, partial face, poor lighting, glasses, head rotation and camera obstruction.

---

## v0.8 — Advanced Assessment Engine

The platform moves beyond basic CBT.

1. **Computer Adaptive Testing:** An item bank with IRT parameters. The candidate's ability is estimated, the next question is selected, the response updates the ability estimate, and the cycle repeats. Supports difficulty, discrimination, guessing parameter, ability estimation, information function and stopping criteria.
2. **Advanced analytics:** Question difficulty, discrimination statistics, candidate performance, cohort performance, item quality, distractor analysis and exam reliability.

---

## v0.9 — Institutional Ecosystem

DI Test becomes more than an examination engine.

1. **Institution management:** An institution contains departments, courses, batches, faculty, students, exams and results.
2. **Integrations:** LMS integration, SSO, institutional identity providers, email, notifications, CSV/API integrations and academic information systems.
3. **Institutional reporting:** Examination, department and cohort reports, attendance, candidate history, audit reports and invigilation reports.

---

## v1.0 — Production Release

v1.0 means the platform has passed defined acceptance criteria, not that enough features were added.

1. **Functional:** Exam creation, candidate management, exam delivery, scoring, reporting, invigilation, biometrics and recovery all verified.
2. **Security:** Tenant isolation, authentication, authorisation, API security, exam integrity, biometric protection and audit logging all verified.
3. **Performance:** 100, 250 and 500 seats verified, with defined p95 latency and defined failure behaviour.
4. **Reliability:** Backup, restore, crash recovery, network recovery, database recovery and deployment rollback all verified.
5. **Operational:** Monitoring, alerting, logs, runbooks, incident procedures and deployment procedures in place.