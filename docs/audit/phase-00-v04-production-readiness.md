# DI Test v0.4 — Phase 0: Production Readiness Audit & Scale Strategy

**Date:** 2026-09-18  
**Scope:** Architecture Review, Technical Debt Assessment, Performance Bottlenecks, Security & Data Protection, Target Production Topology.  
**Deliverable:** Production Readiness Plan.

---

## 1. Executive Summary

DI Test has progressed from a single-lab prototype (v0.1) and a controlled multi-candidate pilot (v0.2) to a multi-department institutional CBT platform (v0.3) supporting question banking, cohort management, scheduling windows, letter grading, and admin audit logging.

To support larger institutional deployments (colleges, state universities, and high-concurrency assessment centers targeting 500+ concurrent workstations per cluster node), v0.4 hardens the core system for production scale, high reliability, zero data loss, defensive security, and streamlined operational management.

---

## 2. Technical Debt & Architectural Audit

A comprehensive review of the v0.3 codebase identified several areas requiring immediate hardening before large-scale production rollouts:

### 2.1 Database Connection Lifecycle & Pooling
- **Connection Leak in Production (`lib/db.ts`):** In `lib/db.ts`, the connection getter checked `if (process.env.NODE_ENV === 'production') return new Pool(...)`. In long-running Node.js processes or serverless environments, repeatedly instantiating `new Pool()` on requests risks exhausting PostgreSQL `max_connections` (53300 error). A robust singleton pattern with connection reuse, graceful drain, and configurable bounds (`DB_POOL_MAX`, `DB_POOL_MIN`, `DB_IDLE_TIMEOUT_MS`, `DB_CONNECTION_TIMEOUT_MS`) is required.
- **Connection Pool Monitoring:** Connection pool health metrics (`totalCount`, `idleCount`, `waitingCount`) must be exposed via active diagnostics and automated health alerts to prevent silent thread starvation.

### 2.2 Relational Indexing & Query Efficiency
- **Missing Hot-Path Composite Indexes:**
  - Examination attempt queries frequently filter by `(exam_id, student_id, status)` or `(institution_id, status, started_at)`. Current indexes only cover individual columns, triggering sequential index scans on large datasets.
  - Student answer lookup and batch upserts filter by `(attempt_id, question_id)`.
  - Invigilator roster queries repeatedly join `exam_allocations` on `(exam_id, workstation_id)` and check `lab_workstations(institution_id, status)`.
  - Audit logging tables (`admin_audit_logs`, `exam_audit_events`) append rapidly during exams. Without composite indexes on `(institution_id, action, created_at)` and `(attempt_id, event_type, created_at)`, admin search latency degrades logarithmically.
- **Query Optimization Target:** Index additions via migration `006_v0_4_production_hardening.sql` must ensure hot-path lookups remain sub-millisecond even with 100,000+ attempts.

### 2.3 Concurrency & Retry Resilience
- **Simultaneous Exam Start Spikes:** When 500 candidates simultaneously click "Start Exam" at 09:00:00, database row insertion and token generation can experience transient connection contention.
- **Transient Error Retries:** A resilient server-side retry wrapper with exponential backoff and jitter (`lib/retry.ts`) must wrap transient connection timeouts and retryable database locks without failing the candidate attempt.

### 2.4 Rate Limiting & Abuse Prevention
- **Unthrottled Sensitive Endpoints:** In v0.3, authentication endpoints (`/api/auth/login`) and exam attempt submission endpoints had no rate limiting. A high-speed script could execute brute-force password guessing or flood the submission pipeline.
- **Sliding-Window Rate Limiter:** An in-memory sliding-window token limiter must protect login, exam start, answer saving, and submission endpoints.

### 2.5 Biometric & Sensitive Data Storage
- **Biometric Photo Payloads:** Student face snapshots uploaded during registration or verification are base64-encoded. Strict validation (MIME-type check, maximum payload size of 2MB, entropy verification) is necessary to avoid memory denial-of-service.
- **Credential Masking:** Structured logger must systematically mask password fields, authorization tokens, and personal biometric data from all operational logs.

---

## 3. Production Deployment Targets

| Dimension | Pilot / v0.3 Baseline | v0.4 Production Target |
|---|---|---|
| **Concurrent Candidates per Node** | 5 – 25 candidates | 500+ active candidates |
| **Exam Start Request Latency** | < 300 ms | < 100 ms (p95) |
| **Answer Persistence Latency** | < 150 ms | < 50 ms (p95) |
| **Final Evaluation & Submission** | < 500 ms | < 150 ms (p95) |
| **Database Pool Utilization** | Fixed 10 connections | Dynamic 5–30 (configurable) |
| **System Uptime Target** | Best effort | 99.9% availability during exam window |
| **Recovery Point Objective (RPO)** | 1 hour | < 5 minutes (via automated WAL / dumps) |
| **Recovery Time Objective (RTO)** | 30 minutes | < 5 minutes (automated cold start) |

---

## 4. Phase-by-Phase Hardening Strategy

1. **Phase 1 (Performance & Scalability):** Execute database schema migration `006_v0_4_production_hardening.sql`, tune connection pooling, run automated concurrency and query benchmarks under synthetic 500-user loads.
2. **Phase 2 (Reliability & Recovery):** Formalize backup and restore verification scripts, build retry helpers, implement graceful shutdown handlers, and expand `/api/health` with dedicated `/ready` and `/live` probes.
3. **Phase 3 (Security Hardening):** Implement IP and user-based sliding-window rate limiting, input sanitization routines, session cookie hardening, and biometric payload constraints.
4. **Phase 4 (Deployment & Operations):** Provide environment-specific templates (`.env.production.example`), Docker containerization manifests, structured JSON logging, and a deployment runbook.
5. **Phase 5 (Examination Operations):** Implement workstation pre-flight diagnostics, real-time invigilator live monitoring telemetry, and operational intervention controls.
6. **Phase 6 (Quality Assurance):** Execute end-to-end regression across all legacy test suites and new v0.4 test suites, verifying 0 defects and full accessibility compliance.
7. **Phase 7 (Release):** Document known operational bounds, update `ROADMAP.md`, update versions, and tag `v0.4.0`.
