# DI Test v0.4 — Phase 3: Security Hardening & Abuse Prevention Report

**Date:** 2026-09-18  
**Scope:** Rate Limiting Architecture, Authentication Brute-Force Prevention, Biometric Snapshot Protection, Defensive Input Sanitization, Multi-Tenant Isolation, and Session Hardening.  
**Deliverable:** Security Hardening Report.

---

## 1. Executive Summary

Phase 3 established enterprise defensive security and abuse prevention across DI Test. Prior versions verified role-based access control and tenant scoping; Phase 3 extends this with active network-layer throttling (rate limiting), biometric payload sanitization, input bounds validation, and credential security.

Automated verification suite `web/src/tests/v04-security-hardening.test.ts` (12 automated specifications) verified rate limiting enforcement (HTTP 429), memory denial-of-service prevention for biometric photos, anti-IDOR isolation, and immediate session revocation.

---

## 2. Sliding-Window Rate Limiting & Abuse Prevention

An in-memory sliding-window rate limiter (`web/src/lib/rate-limit.ts`) was deployed to protect authentication and high-frequency endpoints:

| Endpoint / Context | Rate Limit Window | Max Requests | Action on Limit Exceeded |
|---|---|---|---|
| **`/api/auth/login`** | 60 seconds | 10 per IP/client | `HTTP 429 Too Many Requests` with `Retry-After` header |
| **Exam Start / Resumption** | 60 seconds | 10 per user | `HTTP 429 Too Many Requests` |
| **Attempt Submission** | 60 seconds | 5 per attempt | `HTTP 429 Too Many Requests` |
| **Workstation Telemetry** | 60 seconds | 60 per workstation | Throttled with `resetMs` backoff |

- **Memory Leak Prevention:** Active entries are swept on a 60-second background cycle to purge expired timestamp buckets.
- **Successful Auth Reset:** Upon successful credentials verification, IP counters are reset to avoid penalizing legitimate users.

---

## 3. Biometric Data Handling & Defense-in-Depth

The CBT platform captures candidate facial snapshots during registration and examination proctoring. Phase 3 hardened biometric ingestion:

- **Size Ceiling (2MB):** Payloads exceeding 2MB are rejected before decoding, eliminating memory exhaustion attacks.
- **Minimum Resolution Threshold (64 bytes):** Rejects empty, corrupt, or placeholder data URIs.
- **Prohibited Token Scrubbing:** Any payload containing HTML tags, null bytes (`\0`), or control sequences is immediately blocked (`prohibited control characters or script tokens`).
- **Answer Key & Biometric Separation:** Biometric vectors are evaluated strictly server-side and never returned in candidate exam payloads.

---

## 4. Input Sanitization & Anti-Injection Bounds

A centralized validation utility (`web/src/lib/validation.ts`) enforces strict boundary checking:

- **UUID Verification (`isValidUuid`):** Enforces RFC 4122 / PostgreSQL UUID pattern matching, blocking SQL injection attempts disguised as entity identifiers (e.g. `1' OR '1'='1`).
- **Text Cleaning (`sanitizeText`):** Strips null bytes (`\x00`), backspace, and non-printable control characters from question text, candidate inputs, and instructions.
- **Integer Clamping (`parseBoundedInt`):** Enforces safe minimum and maximum bounds for duration, marks, and pagination offsets, returning deterministic defaults on NaN or out-of-range inputs.

---

## 5. Multi-Tenant Isolation & Anti-IDOR Review

- **Zero Cross-Tenant Leakage:** Queries accessing exams, banks, questions, or user rosters strictly enforce `WHERE id = $1 AND institution_id = $2`.
- **Anti-IDOR Semantics:** Cross-tenant resource queries return `null` / `HTTP 404 Not Found` rather than `403 Forbidden`, preventing attackers from verifying the existence of internal IDs across institutional boundaries.

---

## 6. Session Security & Cookie Hardening

- **Server-Side Session Invalidation:** Session revocation (`/api/auth/logout` or administrative revocation) executes transactional database updates (`revoked_at = NOW()`). Subsequent requests are rejected with `HTTP 401`.
- **Account Status Enforced at Login:** Inactive or suspended accounts are rejected with `HTTP 403 Forbidden` prior to session issuance.
- **Safe Cookies:** Session tokens are delivered with `HttpOnly`, `SameSite=Lax`, and `Path=/`.

---

## 7. Conclusion
Phase 3 security hardening requirements are verified and meet production standards.
