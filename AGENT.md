# DI Test — AI Coding Agent Instructions

## 1. Project Identity

DI Test is a computer-based testing (CBT) platform initially intended for:

- Colleges
- Coaching institutes
- Institutional computer laboratories

The initial product is NOT a government-scale examination platform and NOT
a custom operating system.

The first prototype must prove that DI Test can reliably conduct a real
computer-based examination from candidate assignment through submission,
evaluation, and reporting.

---

# 2. Primary Engineering Principle

Build for correctness before feature quantity.

A feature is NOT considered complete merely because:

- a UI exists,
- a happy-path demo works,
- one user can use it once,
- the browser appears to behave correctly.

Every significant feature must have:

1. Explicit requirements.
2. Server-side correctness.
3. Appropriate error handling.
4. Automated tests where practical.
5. Acceptance criteria that cover realistic failure cases.

---

# 3. Source of Truth

Use project documents in this priority order:

1. `PRD.md` — product requirements and scope.
2. `ROADMAP.md` — phase order and project milestones.
3. `specs/phase-XX-*.md` — detailed requirements for the active phase.
4. `AGENT.md` — permanent engineering rules.

When these documents conflict:

- Do NOT silently choose one.
- Stop implementation.
- Report the conflict.
- Identify which documents disagree.
- Wait for clarification.

A phase-specific specification may impose stricter rules than this file.

---

# 4. Phase Discipline

The project is developed one phase at a time.

The active phase is explicitly identified by the user or by the relevant
phase specification.

The agent MUST:

- Implement only the active phase.
- Avoid implementing future phases.
- Avoid speculative features.
- Avoid unrelated refactoring unless required for the active phase.
- Run the active phase's tests.
- Report completion and stop.

The agent MUST NOT automatically proceed to the next phase.

A phase is completed only after:

- implementation is complete,
- acceptance tests pass,
- known limitations are documented,
- the user explicitly approves moving forward.

---

# 5. Technology Principles

Use the technology stack defined by the current project configuration and PRD.

The planned initial stack is:

- Next.js
- TypeScript
- PostgreSQL
- React
- Python for the future face-verification service
- Git/GitHub

Do not introduce additional frameworks or services without a concrete
requirement.

Avoid premature:

- microservices,
- message queues,
- Kubernetes,
- event-driven architecture,
- distributed databases,
- infrastructure-heavy tooling.

Start with a modular monolith where practical.

---

# 6. Architecture Principles

Separate responsibilities.

Examples:

- UI components handle presentation and user interaction.
- Server-side code handles business rules and security-sensitive logic.
- Database code handles persistence.
- Exam logic remains separate from UI logic.
- Scoring logic remains deterministic and independently testable.
- Face-verification logic will remain isolated from core examination logic.

Do not place database queries throughout arbitrary UI components.

Do not duplicate business rules in multiple locations.

Create reusable domain functions when the same rule is required in more
than one place.

---

# 7. Security Rules

Security-sensitive decisions MUST be performed server-side.

Never trust client-provided:

- role,
- institution ID,
- user ID,
- exam ownership,
- attempt ownership,
- score,
- remaining examination time,
- correct answer,
- submission status,
- authorisation state.

The client may display state.

The server determines authoritative state.

---

# 8. Authentication

Authentication must use secure server-side sessions or an established
secure authentication mechanism.

Passwords must NEVER be stored in plaintext.

Use an appropriate password hashing algorithm.

Never log:

- passwords,
- password hashes,
- authentication secrets,
- session secrets,
- private tokens.

Logout must invalidate the authenticated session according to the chosen
authentication implementation.

---

# 9. Authorisation

Role-based UI is NOT authorisation.

Every protected server action/API route must independently check:

1. authentication,
2. role,
3. resource access,
4. institution ownership where applicable.

A hidden button does not count as a security control.

Always assume a malicious user can call the API directly.

Testing must include direct HTTP/API requests where applicable.

---

# 10. Multi-Institution Isolation

DI Test is designed as a multi-institution platform.

Institution-owned data must be scoped correctly.

Examples:

- Students belong to an institution.
- Teachers belong to an institution.
- Exams belong to an institution.
- Attempts belong to an institution through their associated entities.

Users from Institution A must not be able to read or modify Institution B's
data.

Test cross-institution access explicitly.

Do not rely solely on frontend filtering.

---

# 11. Examination Integrity

The examination server is authoritative.

The following must NOT depend exclusively on browser state:

- exam start time,
- exam expiration,
- attempt status,
- score,
- correct answers,
- submission state.

The server must reject invalid or expired operations.

---

# 12. Examination Attempt Rules

An examination attempt has a lifecycle.

The exact states are defined by the PRD/specification.

At minimum, the implementation must distinguish between:

- not started,
- active,
- submitted/locked.

Once an attempt becomes submitted/locked:

- the student must not be able to modify answers,
- the student must not be able to change the score,
- repeated submission requests must not create another attempt.

Where appropriate, submission operations should be idempotent.

---

# 13. Concurrency

Assume multiple students will use the system simultaneously.

Code must not rely on:

- single-user behaviour,
- one browser,
- one request at a time.

Database writes and state transitions must be designed to avoid:

- duplicate attempts,
- corrupted attempts,
- lost updates,
- incorrect scores,
- cross-user data leakage.

Concurrency testing must be performed before the real pilot.

---

# 14. Answer Persistence

Answers must be persisted reliably.

The implementation must consider:

- navigation,
- browser refresh,
- repeated requests,
- temporary network failure,
- duplicate requests,
- concurrent requests.

Never assume that local React state is sufficient persistence.

---

# 15. Timer Rules

The browser may display the countdown.

The server remains authoritative.

The server must determine whether:

- an attempt may start,
- an attempt may continue,
- an answer may be submitted,
- an attempt has expired.

Never implement security-critical exam timing solely through JavaScript
countdown state.

---

# 16. Scoring Rules

Scoring must happen server-side.

Students must never be able to submit:

```text
score = 50