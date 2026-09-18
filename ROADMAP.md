# DI Test — Development Roadmap

**Version:** 0.4.0  
**Status:** Production Hardening & Scale Readiness Achieved  
**Purpose:** Scalable, enterprise-hardened CBT platform with high concurrency, zero connection leaks, defensive security, fault tolerance, and real-time operational invigilation

---

# 1. Product Direction

DI Test is a Computer-Based Testing (CBT) platform designed for:

- Colleges & State Universities
- Coaching institutes
- Institutional computer laboratories & testing centers

The development path is:

```text
Project Foundation (v0.1)
        ↓
Pilot Readiness & Reliability (v0.2)
        ↓
Institutional Features & Operational Improvements (v0.3)
        ↓
Production Hardening & Scale Readiness (v0.4) [ACHIEVED]
        ↓
Distributed High-Availability & Adaptive Testing (v0.5) [PLANNED]
```

---

# 2. Version Milestones Summary

### v0.1: Foundation MVP
- Authentication, institution multi-tenancy, exam authoring, CBT exam delivery, server evaluation, basic analytics, face verification prototype.

### v0.2: Pilot Readiness & Reliability
- Strict anti-IDOR security, offline answer queue replay, authoritative timer expiration auto-submit, 5-candidate controlled pilot simulation.

### v0.3: Institutional Features & Operational Improvements
- Academic hierarchy (departments & batches), bulk user import, reusable question banks & taxonomies, scheduling windows & attempt limits, batch workstation allocation, letter grading (A–F), in-platform notifications, db-maintenance tools.

### v0.4: Production Hardening & Scale Readiness [CURRENT]
- High-performance composite indexes (Migration 006).
- Singleton connection pooling with zero connection leakage and dynamic metrics.
- Concurrency benchmarking (<150ms starts, <50ms answer saves).
- Cryptographic backup verification with SHA256 checksums (`backup-db.sh --verify`).
- Transient fault retry with exponential backoff & full jitter (`lib/retry.ts`).
- Service restart resilience and crash recovery drill.
- Kubernetes / Docker liveness and readiness health probes (`/api/health/ready`, `/api/health/live`).
- Sliding-window rate limiter with brute-force protection (HTTP 429).
- Biometric payload defensive bounds & input sanitization.
- Multi-environment templates & production Docker orchestration.
- Structured JSON logging with credential & biometric masking.
- Pre-flight workstation diagnostics & real-time live invigilator telemetry.
- In-exam operational interventions (pause/resume, time extension, force submit, clear lockout).
- 25-seat institutional lab simulation verified.
- 204/204 automated regression tests passing across 25 suites.

---

# 3. v0.5 Planned Direction (Distributed Scale & Adaptive Testing)

- **Distributed Redis Cache:** Global rate limiting across multi-node clusters and real-time WebSocket pub/sub.
- **WebSocket Live Proctoring:** Sub-second invigilator telemetry streaming and instant candidate broadcast messages.
- **Offline PWA Engine:** Service-worker cached exam runtime for resilient zero-network local testing.
- **Computer Adaptive Testing (CAT):** Dynamic item selection and difficulty calibration using Item Response Theory (IRT).