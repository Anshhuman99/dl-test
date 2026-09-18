# DI Test v0.4 — Production Deployment Runbook

**Version:** 0.4.0  
**Target Audience:** DevOps Engineers, System Administrators, Lead Developers  
**Scope:** Production Deployment, Environment Isolation, Zero-Downtime Rollouts, Automated Backup Scheduling, and Rollback Procedures.

---

## 1. Production Architecture Overview

The production topology for DI Test comprises three decoupled tiers:

```text
[ Institutional Lab Workstations / Browsers ]
                      │ (HTTPS / WSS)
                      ▼
            [ Reverse Proxy / NGINX / Caddy ]
             (TLS Termination, Rate Limiting)
                      │
        ┌─────────────┴─────────────┐
        ▼                           ▼
[ DI Test Web (App Node 1) ]  [ DI Test Web (App Node 2) ]
(Next.js Standalone / Node 20) (Next.js Standalone / Node 20)
        │                           │
        ├───────────────────────────┤
        ▼                           ▼
[ PostgreSQL Primary ]      [ Face Verification Service ]
(Connection Pool 5–30)       (Python Microservice :8000)
        │
        ▼ (Continuous Archiving)
[ Automated Backup Volume ]
```

---

## 2. Environment Configuration & Separation

### Environment Tiers
1. **Development (`.env.development.example`):** Local developer machines, SQLite or local Postgres, full debug logging.
2. **Staging (`.env.staging.example`):** Dedicated pre-production server matching production hardware and networking rules.
3. **Production (`.env.production.example`):** Multi-node deployment, SSL enforced on database connections, structured JSON logging, strict rate limiting.

### Mandatory Production Environment Variables
| Variable | Description | Recommended Production Value |
|---|---|---|
| `NODE_ENV` | Application mode | `production` |
| `PORT` | Listening TCP port | `3000` |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://user:pass@pg-host:5432/di_test?sslmode=require` |
| `DB_POOL_MAX` | Maximum pool connections per web node | `30` |
| `DB_POOL_MIN` | Minimum pre-warmed idle connections | `5` |
| `DB_IDLE_TIMEOUT_MS` | Idle client disconnect timeout | `20000` (20s) |
| `DB_CONNECTION_TIMEOUT_MS`| Client connection timeout | `4000` (4s) |
| `FACE_SERVICE_URL` | Face verification endpoint | `http://face-service:8000` |
| `SESSION_EXPIRY_HOURS` | Server session duration | `8` |

---

## 3. Database Migration & Initialization Runbook

Before deploying a new application release, run database migrations sequentially:

```bash
# 1. Take a baseline pre-migration backup
bash scripts/backup-db.sh --verify

# 2. Apply v0.4 production hardening migration
psql "$DATABASE_URL" -f database/migrations/006_v0_4_production_hardening.sql

# 3. Optimize query statistics
bash scripts/db-maintenance.sh
```

---

## 4. Production Deployment Execution

### Method A: Docker Compose Deployment (Recommended for On-Prem / Lab Server)
```bash
# 1. Clone or pull latest release tag
git fetch --tags
git checkout tags/v0.4.0

# 2. Ensure environment secrets are configured
cp .env.production.example .env

# 3. Build and launch containers in background
docker compose up -d --build

# 4. Verify service health probes
curl -f http://localhost:3000/api/health/ready
curl -f http://localhost:3000/api/health/live
```

### Method B: Native Systemd Deployment
```bash
# 1. Build application assets
npm ci --workspace=web
npm --prefix web run build

# 2. Restart systemd service
sudo systemctl restart ditest-web
sudo systemctl status ditest-web
```

---

## 5. Health Monitoring & Observability

### Health Check Probes
- **Readiness Probe (`/api/health/ready`):** Returns HTTP 200 when database connectivity, schema, and connection pool have headroom. Reverse proxies should only route traffic when this passes.
- **Liveness Probe (`/api/health/live`):** Returns HTTP 200 while Node.js event loop responds and heap memory is under 1.5GB.

### Structured Logging
All logs are emitted as single-line JSON objects to standard output. Log collection agents (Promtail / Fluentbit / Datadog) should ingest and index:
- `level` (`INFO`, `WARN`, `ERROR`)
- `context.requestId` (Correlation ID across candidate lifecycle)
- `context.institutionId` (Tenant segregation)
- `context.action` (`EXAM_START`, `ANSWER_PERSIST`, `SUBMISSION`)

---

## 6. Maintenance & Backup Automation

Add the following cron entries on the primary database host (`crontab -e`):

```bash
# Hourly database snapshot with verification
0 * * * * cd /opt/ditest && bash scripts/backup-db.sh --verify >> /var/log/ditest-backup.log 2>&1

# Daily 02:00 AM database maintenance and vacuum
0 2 * * * cd /opt/ditest && bash scripts/db-maintenance.sh >> /var/log/ditest-maintenance.log 2>&1
```

---

## 7. Rollback Procedures

### Scenario A: Application Release Rollback (Fast)
If a software bug is detected in a new release while the database schema remains backward-compatible:
```bash
# 1. Switch back to the previous stable release tag
git checkout tags/v0.3.0

# 2. Re-build or restart previous container image
docker compose up -d --build web

# 3. Verify health probe
curl -f http://localhost:3000/api/health/ready
```

### Scenario B: Full Disaster Database Rollback
If schema corruption occurs during migration:
```bash
# 1. Stop application traffic
docker compose stop web

# 2. Restore pre-migration backup archive
bash scripts/restore-db.sh database/backups/di_test_backup_<timestamp>.sql di_test

# 3. Verify restored tables count
psql "$DATABASE_URL" -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';"

# 4. Restart web service
docker compose start web
curl -f http://localhost:3000/api/health/ready
```
