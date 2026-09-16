# DI Test — Phase 02 Authentication and Institution Isolation

## Status

NOT STARTED

## Objective

Implement secure authentication and institution-scoped authorisation
for the three initial roles:

- ADMIN
- TEACHER
- STUDENT

The goal is not merely to hide UI routes.

Authorisation MUST be enforced on the server/API layer.

---

# 1. Scope

## Build

- User model
- Institution model
- Authentication
- Session management
- Password hashing
- Roles
- Institution membership
- Protected server routes
- Authorisation middleware/helpers
- Login
- Logout
- Basic role dashboards

## Do NOT build

- Exams
- Questions
- Exam attempts
- Face verification
- Analytics
- Proctoring
- Student test interface

---

# 2. Multi-Tenant Model

The prototype MUST support multiple institutions.

Example:

Institution A

- teacher_a
- student_a

Institution B

- teacher_b
- student_b

An authenticated user must only access data belonging to their
institution unless explicitly operating as a platform-level administrator.

---

# 3. Authentication Requirements

Passwords MUST be stored as secure password hashes.

Never store plaintext passwords.

Sessions must be server-controlled.

The client must not be trusted to declare:

    role=ADMIN

or:

    institution_id=another-institution

---

# 4. Authorisation Requirements

Every protected server endpoint MUST verify:

1. authenticated identity
2. required role
3. institution ownership/access

Do not rely solely on:

- hidden UI buttons
- client-side redirects
- route naming
- frontend state

---

# 5. Acceptance Tests

## AT-01 Login

Valid credentials:

Expected:

- authenticated session created
- user reaches correct dashboard

Invalid credentials:

Expected:

- login rejected
- no session created

---

## AT-02 Student cannot access teacher API

Authenticate as STUDENT.

Call the teacher endpoint directly using curl or an equivalent
HTTP client.

Expected:

    403 Forbidden

The test MUST be performed against the API directly, not only through
the browser UI.

---

## AT-03 Student cannot access admin API

Same procedure.

Expected:

    403 Forbidden

---

## AT-04 Cross-institution access

Create:

Institution A
Teacher A
Student A

Institution B
Teacher B
Student B

Authenticate as Teacher A.

Attempt to request Student B's data directly.

Expected:

    403 Forbidden

or:

    404 Not Found

Do not leak whether unauthorised resources exist unless required by
the API contract.

---

## AT-05 Direct ID manipulation

If an endpoint uses:

    /students/:id

attempt to replace the ID with another institution's student ID.

Expected:

- request denied
- no data returned
- no modification occurs

---

## AT-06 Session invalidation

Login.

Logout.

Attempt to reuse the authenticated session.

Expected:

- protected endpoint is rejected

---

## AT-07 Role manipulation

Attempt to change role through:

- browser developer tools
- modified request body
- modified client state

Expected:

- server continues using the authenticated role
- privilege cannot be escalated

---

# 6. Security Verification

Tests MUST include direct API requests.

The phrase:

"the button isn't visible"

is NOT sufficient evidence of authorisation.

---

# 7. Definition of Done

- [ ] authentication works
- [ ] logout works
- [ ] password hashing works
- [ ] roles work server-side
- [ ] institution isolation works server-side
- [ ] direct API access tests pass
- [ ] cross-institution access tests pass
- [ ] session invalidation works
- [ ] automated security tests exist

---

# 8. Scope Boundary

Do NOT implement:

- exam creation
- question management
- student examinations
- face recognition
- analytics

---

# 9. Completion Behaviour

STOP after Phase 02.

Report:

1. files changed
2. database changes
3. authentication design
4. authorisation design
5. security tests
6. commands used
7. known limitations

Wait for explicit confirmation before continuing.