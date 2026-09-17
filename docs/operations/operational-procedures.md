# DI Test Standard Operational Procedures (SOP) & Platform Administration

## 1. Scope & Purpose
This runbook establishes standard operating procedures for institutional administrators, educators, and technical proctors operating DI Test v0.3.0 in institutional computer-based testing environments.

---

## 2. Routine Platform Health Checks & Telemetry

### Diagnostic Endpoint
The platform exposes `/api/health` providing real-time infrastructure diagnostics:
```bash
curl -s http://localhost:3000/api/health | jq .
```

Expected Response:
```json
{
  "status": "ok",
  "application": "DI Test",
  "phase": "01-foundation",
  "version": "0.3.0",
  "database": {
    "status": "connected",
    "query": "SELECT 1 AS health_check",
    "result": 1,
    "latencyMs": 2
  },
  "pool": {
    "totalCount": 2,
    "idleCount": 2,
    "waitingCount": 0
  },
  "system": {
    "heapUsedMb": 34.2,
    "heapTotalMb": 48.5,
    "rssMb": 85.1,
    "uptimeSec": 3600
  }
}
```

### Alert Thresholds
- **Database Latency > 100ms:** Indicates database host CPU or I/O contention.
- **Waiting Clients > 0:** Indicates pool starvation. Increase `DB_MAX_CONNECTIONS`.
- **Heap Usage > 80%:** Trigger node instance recycling.

---

## 3. Routine Database Maintenance & Vacuuming

PostgreSQL dead tuples and expired cryptographic session tokens must be purged periodically (recommended: nightly or before large institutional examination sessions).

### Execution
Run the automated maintenance utility:
```bash
# Dry run to inspect stale records
./scripts/db-maintenance.sh --dry-run

# Live maintenance and vacuum
./scripts/db-maintenance.sh
```

### Actions Performed
1. Identifies and purges expired entries from the `sessions` table (`expires_at < NOW()`).
2. Runs `VACUUM ANALYZE` on all 21 system tables, re-generating optimizer histogram statistics.

---

## 4. Institutional User & Cohort Onboarding

### Bulk Candidate Import
Administrators can onboard students and faculty in mass via CSV or JSON:
- **API Endpoint:** `POST /api/admin/users/import`
- **CSV Headers:** `name,email,role,department,batch,password`

Example CSV:
```csv
name,email,role,department,batch,password
Aarav Mehta,aarav.m@apex.edu,STUDENT,CS,CS-2026,Pass12345!
Diya Patel,diya.p@apex.edu,STUDENT,CS,CS-2026,Pass12345!
Dr. Raman,raman.t@apex.edu,TEACHER,CS,,Pass12345!
```

### Duplicate Policy
- By default, existing email addresses will report row-level errors without halting the transaction if `skipDuplicates=true`.

---

## 5. Account Suspension & Re-activation Runbook

When a candidate is subject to disciplinary action or enrollment withdrawal:
1. **Suspending Candidate:**
   ```bash
   PATCH /api/admin/users/{userId}/status
   {"status": "SUSPENDED", "reason": "Academic violation under review"}
   ```
2. **Immediate Impact:**
   - All active database sessions for `{userId}` are revoked instantaneously (`revoked_at = NOW()`).
   - The user cannot log in or resume any in-progress exams.
   - Any attempt to start an exam returns `403 Forbidden: Candidate account is suspended`.
3. **Reactivating Candidate:**
   ```bash
   PATCH /api/admin/users/{userId}/status
   {"status": "ACTIVE"}
   ```

---

## 6. Invigilator Exam Operations & Proctoring

### Pre-Exam Setup
1. **Batch Workstation Allocation:**
   Allocate workstations to registered candidates across the laboratory room:
   ```bash
   POST /api/teacher/exams/{examId}/allocations
   ```
2. **Printable Sign-In Sheet:**
   Export the official attendance sign-in sheet CSV:
   ```bash
   GET /api/teacher/exams/{examId}/roster/export
   ```
   Print this sheet for physical sign-ins and identity badge checks at the lab entrance.

### In-Flight Invigilation & Incident Handling
- **Monitoring Candidates:** Access `GET /api/teacher/exams/{examId}/roster` for real-time workstation, attendance, attempt state, and biometric face match status.
- **Attendance Check:** Mark present candidates via `PATCH /api/teacher/exams/{examId}/roster` with `status: "PRESENT"`.
- **Time Extension:** For candidates experiencing hardware or medical delays, grant extra minutes:
  ```bash
  POST /api/teacher/attempts/{attemptId}/time-extension
  {"extraMinutes": 10}
  ```
- **Disqualification:** For verified physical cheating or excessive proctor incidents:
  ```bash
  POST /api/teacher/attempts/{attemptId}/disqualify
  {"reason": "Unauthorized notes observed"}
  ```
- **Force Submission:** If a candidate vacates the workstation without clicking submit:
  ```bash
  POST /api/teacher/attempts/{attemptId}/force-submit
  ```

---

## 7. Administrative Audit Trail Analysis

All administrative operations are permanently recorded in `admin_audit_logs`.

### Querying Audit Records
```bash
GET /api/admin/audit-logs?action=USER_STATUS_CHANGE&limit=50
```

Supported query parameters:
- `actorId`: User ID of the administrator
- `action`: E.g. `USER_CREATE`, `USER_STATUS_CHANGE`, `USER_BULK_IMPORT`, `DEPARTMENT_CREATE`
- `targetType`: E.g. `USER`, `DEPARTMENT`, `BATCH`
- `fromDate` / `toDate`: ISO 8601 timestamp range
- `searchQuery`: Full-text substring search across action, target, and actor details

---

## 8. Backup & Disaster Recovery

### Creating a Snapshot
```bash
./scripts/backup-db.sh
```
Creates a standalone SQL archive in `database/backups/di_test_backup_YYYYMMDD_HHMMSS.sql`.

### Restoring from Backup
```bash
./scripts/restore-db.sh database/backups/di_test_backup_YYYYMMDD_HHMMSS.sql
```
Restores database tables, constraints, and relational integrity.
