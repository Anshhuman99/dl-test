# DI Test — AI Coding Agent Instructions

## 1. Project Identity

DI Test is a computer-based testing (CBT) platform for:

- Colleges
- Coaching institutes
- Institutional computer laboratories

It is NOT a government-scale examination platform and NOT a custom operating system.

v0.1–v0.4 proved that DI Test can run a real computer-based examination from candidate assignment through submission, evaluation and reporting. **v0.1–v0.4 are complete. Do not rewrite, rename or restructure them.**

**Current work: v0.6 — Scale & High Availability** (see `ROADMAP.md` and `v0.6/operations.md`).

---

## 2. Primary Engineering Principle

Build for correctness before feature quantity.

A feature is NOT complete merely because a UI exists, a happy-path demo works, one user used it once, or the browser appears to behave correctly.

Every significant feature must have:

1. Explicit requirements.
2. Server-side correctness.
3. Appropriate error handling.
4. Automated tests where practical.
5. Acceptance criteria that cover realistic failure cases.

---

## 3. Source of Truth

Use project documents in this priority order:

1. `PRD.md` — product requirements and scope.
2. `ROADMAP.md` — phase order and project milestones.
3. Phase specifications for the active phase (for v0.6: `v0.6/operations.md` and `v0.6/validation.md`).
4. `AGENT.md` — permanent engineering rules (this file).

When these documents conflict:

- Do NOT silently choose one.
- Stop implementation.
- Report the conflict and which documents disagree.
- Wait for clarification.

A phase-specific specification may impose stricter rules than this file.

---

## 4. Phase Discipline

The project is developed one phase at a time. The active phase is identified by the user or by the phase specification.

The agent MUST:

- Implement only the active phase.
- Avoid implementing future phases or versions (v0.7+).
- Avoid speculative features.
- Avoid unrelated refactoring unless required for the active phase.
- Run the active phase's tests.
- Report completion and stop.

The agent MUST NOT automatically proceed to the next phase.

A phase is complete only after:

- implementation is complete,
- acceptance tests pass,
- known limitations are documented,
- the user explicitly approves moving forward.

Do not copy the application into a `v0.5/` folder. Application code stays where it is. `v0.5/` holds specs, plans, phase reports and acceptance evidence only.

---

## 5. Technology Principles

Use the stack defined by the current project configuration and PRD:

- Next.js
- TypeScript
- PostgreSQL
- React
- Python (biometric / face-verification service)
- Git/GitHub

Do not introduce additional frameworks or services without a concrete requirement.

Avoid premature microservices, message queues, Kubernetes, event-driven architecture, distributed databases and infrastructure-heavy tooling.

Start with a modular monolith where practical. The Python biometric service is the one deliberate separate service. Redis, load balancing and horizontal scaling belong to v0.6 and are not to be added in v0.5.

---

## 6. Architecture Principles

Separate responsibilities:

- UI components handle presentation and interaction.
- Server-side code handles business rules and security-sensitive logic.
- Database code handles persistence.
- Exam logic stays separate from UI logic.
- Scoring logic stays deterministic and independently testable.
- Face-verification / biometric logic stays isolated from core examination logic.

Do not place database queries throughout arbitrary UI components.
Do not duplicate business rules in multiple locations.
Create reusable domain functions when a rule is needed in more than one place.

---

## 7. Security Rules

Security-sensitive decisions MUST be performed server-side.

Never trust client-provided: role, institution ID, user ID, exam ownership, attempt ownership, score, remaining examination time, correct answer, submission status, authorisation state, or biometric/proctoring results.

The client may display state. The server determines authoritative state.

---

## 8. Authentication

Use secure server-side sessions or an established secure authentication mechanism.

Passwords must NEVER be stored in plaintext. Use an appropriate password hashing algorithm.

Never log passwords, password hashes, authentication secrets, session secrets or private tokens.

Logout must invalidate the authenticated session.

---

## 9. Authorisation

Role-based UI is NOT authorisation.

Every protected server action/API route must independently check:

1. authentication,
2. role,
3. resource access,
4. institution ownership where applicable.

A hidden button is not a security control. Assume a malicious user can call the API directly. Testing must include direct HTTP/API requests where applicable.

---

## 10. Multi-Institution Isolation

DI Test is a multi-institution platform. Institution-owned data must be scoped correctly.

- Students, teachers and exams belong to an institution.
- Attempts belong to an institution through their associated entities.
- Proctoring events, biometric templates and evidence belong to an institution.

Users from Institution A must never read or modify Institution B's data. Test cross-institution access explicitly. Do not rely solely on frontend filtering.

---

## 11. Examination Integrity

The examination server is authoritative. The following must NOT depend exclusively on browser state:

- exam start time,
- exam expiration,
- attempt status,
- score,
- correct answers,
- submission state.

The server must reject invalid or expired operations.

---

## 12. Examination Attempt Rules

An attempt has a lifecycle defined by the PRD/spec. At minimum the implementation distinguishes: not started, active, submitted/locked.

Once an attempt is submitted/locked:

- the student must not be able to modify answers,
- the student must not be able to change the score,
- repeated submission requests must not create another attempt.

Submission operations should be idempotent where appropriate.

---

## 13. Concurrency

Assume many students use the system simultaneously. Code must not rely on single-user behaviour, one browser, or one request at a time.

Database writes and state transitions must avoid duplicate attempts, corrupted attempts, lost updates, incorrect scores and cross-user data leakage.

---

## 14. Answer Persistence

Answers must be persisted reliably. Consider navigation, browser refresh, repeated requests, temporary network failure, duplicate requests and concurrent requests.

Never assume local React state is sufficient persistence.

**Proctoring load must never cause answers to be lost or delayed.** Answer saving takes priority over monitoring traffic.

---

## 15. Timer Rules

The browser may display the countdown. The server remains authoritative for whether an attempt may start, continue, accept an answer, or has expired.

Never implement security-critical exam timing solely through JavaScript countdown state.

---

## 16. Scoring Rules

Scoring happens server-side, deterministically, and is independently testable.

Students must never be able to submit or influence a score, correct answer set or result (for example, sending `score = 50`). The server computes the score from stored answers and the stored answer key only.

---

## 17. v0.5 Rules — Real-Time Examination & Proctoring

v0.5 phases in order. The measured lab acceptance gate remains in effect.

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

### 17.1 Rules that must never be broken

1. **v0.4 must keep working.** Existing exam flows, scoring and answer saving must not regress. Run existing tests after every change.
2. **Observation, not accusation.** Record events like `POSSIBLE_SPEECH`. Never name events, variables, UI text or logs "cheating" or imply guilt. The invigilator decides.
3. **No single-frame decisions.** Face presence, head pose and speech events use configurable duration thresholds.
4. **Thresholds and durations are configurable**, never hard-coded.
5. **All proctoring events go through the single `ProctoringEvent` model** (attempt_id, type, timestamp, duration, confidence, severity, evidence).
6. **Biometric data is sensitive.** Never log raw face images, embeddings or templates. Never store them unencrypted. Never commit real biometric data or secrets.
7. **Identity results have three outcomes:** match, mismatch, uncertain. Do not collapse "uncertain" into pass or fail.
8. **Do not store continuous video by default.** Evidence level is configurable: metadata, snapshot, or short clip.
9. **Biometric access is audited.** Record who viewed or changed biometric data and evidence.
10. **Do not make claims without measuring.** Latency, capacity and accuracy statements need real test results.

### 17.2 Testing expectations

- Liveness tested against: photograph, phone displaying a photograph, prerecorded video, and a live candidate.
- Event timing tested to confirm brief glitches do not create incidents.
- Real-time target: event propagation to the dashboard in **under 500 ms**, measured.
- Cross-institution access to biometric data, events and evidence tested explicitly.
- Final gate: the **100-concurrent-candidate test** passes with no dropped answers and no dropped events. Record CPU, RAM, network, database latency, biometric latency and WebSocket latency.

### 17.3 Phase reports

At the end of each phase, write `v0.5/phase-XX-name.md`: what was built, how it was tested, measured results, known limitations.

---

## 18. Working Style

Before writing code:

1. Read `PRD.md`, `ROADMAP.md` and the active phase specification.
2. Read the existing code related to the task.
3. Summarise your understanding and plan in a few lines.
4. Ask about anything unclear or listed under the PRD's Open Questions. Do not guess thresholds, retention periods or hardware.

While working:

- Keep changes small and reviewable. Prefer extending existing code over replacing it.
- Be brief in reports: what you did, what you tested, what is next.
- Say plainly when something failed or you are unsure. Never mark unfinished work as done.
- Ask before deleting files, making destructive schema changes, adding major dependencies, or changing public APIs.

### Definition of Done (per task)

- [ ] Matches the PRD and phase spec
- [ ] Tests written and passing
- [ ] Existing v0.4 tests still pass
- [ ] Server-side checks in place (auth, role, resource, institution)
- [ ] No sensitive data logged or leaked
- [ ] Phase report updated
- [ ] User told what changed and what to review