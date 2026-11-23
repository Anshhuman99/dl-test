# DI Test — Phase 01 Foundation

DI Test is a computer-based testing (CBT) platform designed for colleges, coaching institutes, and institutional computer laboratories.

This repository represents **Phase 01 Foundation**: the initial application skeleton, development tooling, environment variable handling, PostgreSQL connectivity layer, minimal application shell, and automated test infrastructure.

---

## Technical Stack

- **Framework**: Next.js 16 (App Router)
- **Language**: TypeScript (Strict mode)
- **Styling**: Tailwind CSS
- **Database**: PostgreSQL (Driver: `pg`)
- **Testing**: Vitest
- **Linting**: ESLint
- **CI/CD**: GitHub Actions

---

## Project Structure

```text
di-test/
├── .github/
│   └── workflows/
│       └── ci.yml               # GitHub Actions CI pipeline
├── database/                    # Database migrations & schemas
├── face-service/                # Face verification service (Reserved for Phase 07)
├── specs/                       # Phase specifications
│   └── phase-01-foundation.md   # Active phase spec
├── tests/                       # Global & E2E tests
├── web/                         # Next.js web application
│   ├── src/
│   │   ├── app/                 # Next.js App Router (homepage & /api/health)
│   │   └── lib/
│   │       ├── db.ts            # PostgreSQL pool & health check connectivity layer
│   │       ├── db.unit.test.ts  # Error sanitization unit tests
│   │       └── db.integration.test.ts # SELECT 1 connectivity integration tests
│   ├── .env.example             # Template for environment variables
│   ├── package.json             # Web package configuration
│   └── vitest.config.mts        # Test runner configuration
├── .env.example                 # Root environment template
├── .gitignore                   # Git ignore rules (strictly ignores secrets/.env)
├── package.json                 # Workspace root package configuration
├── AGENT.md                     # Permanent AI coding agent instructions
├── PRD.md                       # Product requirements document
├── ROADMAP.md                   # Development roadmap
└── README.md                    # Project documentation
```

---

## Prerequisites

- **Node.js**: v20.0.0 or newer (v22 recommended)
- **PostgreSQL**: v15 or newer running locally or accessible via network

---

## Environment Configuration

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Configure database credentials in `.env`:
   ```env
   # Provide either DATABASE_URL:
   DATABASE_URL="postgresql://username:password@localhost:5432/di_test"

   # Or individual parameters:
   DB_HOST="localhost"
   DB_PORT="5432"
   DB_NAME="di_test"
   DB_USER="postgres"
   DB_PASSWORD="your_password"
   DB_SSL="false"

   NODE_ENV="development"
   PORT="3000"
   ```

> **Security Note**: `.env` is explicitly ignored by Git (`.gitignore`). Never commit real credentials or secrets to version control.

---

## Installation & Verification Commands

Run the following commands from the `di-test` directory:

### 1. Install Dependencies
```bash
npm install
```

### 2. Run Linter
```bash
npm run lint
```

### 3. Run Automated Tests
```bash
npm test
```
The test suite executes:
- **Unit Tests**: Verifies that database errors are properly sanitized, sensitive credentials/passwords/hosts are never leaked to clients, and config fallbacks work correctly.
- **Integration Tests**: Verifies that `checkDatabaseHealth()` connects to PostgreSQL, executes `SELECT 1 AS health_check`, and measures latency.
- **Failure Tests**: Verifies that when credentials are bad or connection is refused, a controlled error is returned without exposing secrets or stack traces.
- **API Tests**: Verifies that `GET /api/health` returns HTTP 200 on success and HTTP 503 on failure.

### 4. Build for Production
```bash
npm run build
```

### 5. Start Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) to view the minimal application shell.

---

## Health Check Endpoint

- **Route**: `GET /api/health`
- **Success Response** (`HTTP 200`):
  ```json
  {
    "status": "ok",
    "timestamp": "2026-09-16T18:07:59.775Z",
    "application": "DI Test",
    "phase": "scale-and-availability",
    "version": "0.6.0",
    "redis": "connected",
    "database": {
      "status": "connected",
      "query": "SELECT 1 AS health_check",
      "result": 1,
      "latencyMs": 5
    }
  }
  ```
- **Degraded Response** (`HTTP 503`):
  ```json
  {
    "status": "error",
    "timestamp": "2026-09-16T18:08:00.000Z",
    "application": "DI Test",
    "phase": "scale-and-availability",
    "version": "0.6.0",
    "redis": "connected",
    "database": {
      "status": "disconnected",
      "query": "SELECT 1 AS health_check",
      "error": "Database connection refused: server is unreachable."
    }
  }
  ```

---

## v0.6 scale and availability

See the [scaled deployment runbook](v0.6/operations.md) and [measured validation results](v0.6/validation.md).

See the [concurrency runbook](v0.6/concurrency-operations.md) for isolated proctoring and webcam queue configuration, and the [concurrency validation report](v0.6/concurrency-validation.md) for the five-tier benchmark results.
