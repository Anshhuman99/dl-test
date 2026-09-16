# DI Test — Phase 01 Foundation

## Status

IN PROGRESS

## Objective

Establish the DI Test development foundation.

This phase creates the application skeleton, development tooling,
environment configuration, database connectivity, and basic automated
test infrastructure.

No product features should be implemented in this phase.

---

# 1. Scope

## Build

- Next.js application
- TypeScript
- ESLint
- Git repository configuration
- Environment variable handling
- PostgreSQL connection
- Database health check
- Basic test framework
- Basic CI validation
- Minimal application shell

## Do NOT build

- Authentication
- User registration
- Roles
- Institutions
- Exams
- Questions
- Student dashboard
- Teacher dashboard
- Face recognition
- Analytics
- Payment
- Notifications
- Microservices
- Production infrastructure

---

# 2. Technical Requirements

## Application

Use:

- Next.js
- TypeScript
- App Router

The application must start successfully with:

    npm run dev

The production build must succeed with:

    npm run build

---

## Environment Configuration

Create:

    .env.example

Document required variables without committing real secrets.

No secret values may be committed to Git.

---

## Database

Use PostgreSQL.

Create a minimal database connectivity layer.

The application must be able to execute a trivial health query such as:

    SELECT 1

Database credentials must come only from environment variables.

---

## Testing

Set up automated tests.

At minimum:

- one unit test
- one application/integration health test

The test command must be documented.

---

# 3. Acceptance Tests

## AT-01 Application starts

Given a correctly configured development environment:

    npm install
    npm run dev

Expected:

- application starts without errors
- homepage loads successfully

---

## AT-02 Production build

Run:

    npm run build

Expected:

- build completes successfully
- no TypeScript errors
- no build-blocking lint errors

---

## AT-03 Database connectivity

Given valid PostgreSQL credentials:

- application starts
- database health check succeeds
- SELECT 1 returns successfully

Given invalid credentials:

- application reports a controlled database error
- application does not expose credentials or stack traces to users

---

## AT-04 Secrets

Verify:

- `.env` is ignored by Git
- no passwords/API keys/secrets exist in tracked files
- `.env.example` contains names but not real credentials

---

## AT-05 Tests

Run the test suite.

Expected:

- all tests pass
- exit code is 0

---

# 4. Verification Commands

The implementation is not complete until the following succeed:

    npm install
    npm run lint
    npm test
    npm run build

Also verify:

    git status

No secret/configuration files should be unintentionally tracked.

---

# 5. Definition of Done

Phase 01 is DONE only when:

- [ ] application runs locally
- [ ] production build succeeds
- [ ] PostgreSQL connectivity works
- [ ] environment configuration exists
- [ ] test framework works
- [ ] at least two automated tests pass
- [ ] no secrets are committed
- [ ] documentation explains how to run the project

---

# 6. Scope Boundary

The agent MUST NOT implement Phase 02 or any later phase.

Do not add:

- authentication
- users
- institutions
- exams
- questions
- student functionality
- teacher functionality
- face verification

Even if implementation would be convenient during this phase.

---

# 7. Completion Behaviour

STOP after Phase 01.

Do not continue to Phase 02.

Report:

1. files created/changed
2. commands used
3. tests executed
4. test results
5. known issues
6. architectural decisions made

Wait for explicit confirmation before implementing the next phase.