# Phase 0: v0.3 Scope & Architecture Review

## 1. Overview
Following the successful completion and verification of the DI Test v0.2 pilot (verified with 5 diverse candidate scenarios, 100% submission reliability, and biometric proctoring), this document formalizes the scope review, backlog prioritization, and architectural validation for DI Test v0.3: **Institutional Features & Operational Improvements**.

## 2. Review of v0.2 Pilot Findings & Operational Insights
1. **Pilot Success Metrics:**
   - 5 candidate pilot executed across distinct operational profiles (Normal, Flawed, Network Drops with Queue Replay, Auto-Submit on Timeout, Invigilator Intervention).
   - Real-time offline answer queuing and idempotent server re-sync verified zero lost answers.
   - Authoritative server timer auto-submitted partial answers accurately upon expiration.
2. **Operational Challenges Identified for Institutional Scaling:**
   - **User Onboarding Bottleneck:** Adding students and teachers one-by-one is infeasible for institutions with hundreds or thousands of students. Bulk CSV/JSON imports are mandatory.
   - **Cohort Management:** Exams must target specific academic departments (e.g., Computer Science, Mechanical) and cohorts/batches (e.g., Batch 2026-A).
   - **Question Bank Reuse:** In v0.2, questions were coupled directly to specific exams. Teachers require persistent question banks grouped by subject and topic, with search/filter and import/export capabilities, and exam templating/cloning.
   - **Scheduling Windows & Attempt Policies:** Institutions need strict time windows (`starts_at` to `ends_at`) and configurable attempt limits per student (`max_attempts`).
   - **Automated Workstation Allocation:** Manual allocation per student slows exam room setup. Mass allocation by batch is required.
   - **Institutional Analytics & Grading:** Academic boards require letter grading standards (A, B, C, D, F) and batch/department comparative summaries.
   - **Auditing & Notification:** Administrative operations (imports, account status changes) must be auditable, and students need in-platform alerts when exams are scheduled.

## 3. Architectural Validation & Capacity Analysis
1. **Relational Schema Evolution:**
   - PostgreSQL schema can cleanly incorporate `departments`, `batches`, `question_banks`, `bank_questions`, `bank_question_options`, `exam_templates`, `notifications`, `announcements`, and `admin_audit_logs`.
   - Existing tables (`users`, `exams`, `exam_attempts`) are non-destructively augmented with `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.
2. **Multi-Tenant Invariants:**
   - All new entities reference `institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE`.
   - Composite unique constraints and foreign keys (`id, institution_id`) prevent cross-tenant information leakage and IDOR attacks.
   - Notifications and audit logs are strictly scoped by `institution_id`.
3. **Sensitive Data Protection:**
   - Question bank and notification queries will never leak answer keys (`is_correct`) to student-facing APIs.
   - Bulk import safely hashes passwords server-side using argon2/scrypt before persistence.

## 4. Prioritized v0.3 Backlog

| Backlog Item | Priority | Component | Target Phase |
|---|---|---|---|
| **Bulk User Import & Department/Batch Grouping** | P0 (Critical) | `institution-service.ts`, Admin APIs | Phase 1 |
| **Account Activation & Administrative Audit Logs** | P0 (Critical) | `institution-service.ts`, `admin_audit_logs` | Phase 1 |
| **Reusable Question Banks & Subject Taxonomy** | P0 (Critical) | `question-bank-service.ts`, Teacher APIs | Phase 2 |
| **Question Bank Search, Filter, Import & Export** | P1 (High) | `question-bank-service.ts`, CSV utils | Phase 2 |
| **Exam Templates & Exam Cloning** | P1 (High) | `question-bank-service.ts`, Exam APIs | Phase 2 |
| **Scheduling Windows & Configurable Attempt Limits**| P0 (Critical) | `scheduling-service.ts`, Exam Engine | Phase 3 |
| **Batch Workstation Allocation & Roster Tools** | P1 (High) | `scheduling-service.ts`, Invigilator APIs | Phase 3 |
| **Candidate History & Institutional Department Reports**| P0 (Critical) | `reporting-service.ts`, Student/Admin APIs | Phase 4 |
| **Configurable Letter Grading (A–F)** | P1 (High) | `reporting-service.ts`, Evaluation Engine | Phase 4 |
| **In-Platform Notifications & Announcements** | P1 (High) | `notification-service.ts`, Comm APIs | Phase 5 |
| **Service Health Diagnostics & DB Maintenance Script**| P1 (High) | `/api/health`, `scripts/db-maintenance.sh`| Phase 6 |
| **Full Regression & v0.3.0 Release Tagging** | P0 (Critical) | CI/Test runner, docs | Phase 7 |

## 5. Architectural Approval
The proposed schema migrations, modular services, and endpoint designs maintain 100% backward compatibility with all v0.2 functionality while satisfying all requirements outlined in `0.3v_specs.md`.
