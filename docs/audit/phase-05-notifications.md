# Phase 5: Notifications & Communication Audit

## 1. Overview
Phase 5 introduces in-platform communication to DI Test v0.3, enabling transactional user notifications, automated examination schedule alerts, and institutional announcement boards with academic cohort targeting.

## 2. Implemented Features
1. **In-Platform Notifications Architecture (`notification-service.ts`):**
   - Tables: `notifications` (`id`, `institution_id`, `recipient_id`, `title`, `message`, `type`, `is_read`, `metadata`, `created_at`).
   - Types supported: `EXAM_SCHEDULED`, `EXAM_SUBMITTED`, `SECURITY_ALERT`, `ANNOUNCEMENT`, `SYSTEM`.
   - APIs:
     - `GET /api/notifications`: retrieves user notifications with unread count and `unreadOnly` filter.
     - `PATCH /api/notifications/[id]`: marks individual notification as read.
     - `POST /api/notifications`: marks all user notifications as read in bulk.
2. **Automated Exam Schedule Dispatcher:**
   - Endpoint: `POST /api/teacher/exams/[examId]/notify`.
   - Identifies all eligible candidates (matching department and batch cohort) for a published exam and dispatches personalized schedule notifications with start window and exam duration.
3. **Institutional Announcements Board:**
   - Table: `announcements` (`id`, `institution_id`, `created_by`, `title`, `content`, `target_role`, `target_department`, `target_batch`, `is_active`).
   - Endpoints:
     - `GET /api/announcements`: retrieves active announcements filtered dynamically by user role, department, and batch.
     - `POST /api/announcements`: allows administrators and educators to publish institution-wide or cohort-targeted notices.
4. **Security & Anti-Leakage Invariants:**
   - Strips answer key tokens (`is_correct`, `correct_option`, `password`, `token`) from all notification and announcement metadata.
   - Verified that exam questions and answer keys are never leaked to students via notifications.

## 3. Multi-Tenant Verification
- Notifications and announcements are strictly scoped to the user's authenticated `institution_id`.
- Verified in automated tests that students in Institution B cannot see or query announcements or notifications from Institution A.

## 4. Test Verification
- Test file: `web/src/tests/v03-notifications.test.ts`
- 7 automated tests covering Notification Creation, Unread Counter, Read Status Transitions, Automated Schedule Alert Dispatch, Targeted Announcements by Department, and Multi-Tenant Isolation.
- Result: 7 / 7 tests passed.
