# DI Test

DI Test is a computer-based examination platform for colleges, coaching institutes, and computer labs. It supports multiple institutions in one deployment and keeps each institution’s exams, users, results, and proctoring records scoped to that institution.

## What it does

- **Administrators** manage their institution’s users, departments, batches, and lab workstations.
- **Teachers** build and schedule exams, manage question banks and candidate allocations, monitor live sessions, and review results.
- **Students** take timed exams, resume interrupted attempts, and recover answers queued while offline. The server enforces deadlines and scores submissions.
- **Invigilators** can use configurable identity checks, webcam observations, and evidence retention. Proctoring alerts record observations for human review.

## Run locally

You’ll need **Node.js 22**, npm, and a running **PostgreSQL 16 or later** instance. Create an empty database for local development. Redis is optional when running a single web process.

From a fresh checkout:

```sh
git clone https://github.com/Anshhuman99/dl-test.git di-test
cd di-test
npm ci --workspace=web
cp web/.env.example web/.env
```

Set `DATABASE_URL` in `web/.env` to your development database. Then create the schema and load the demo data:

```sh
npm run db:seed
npm run dev
```

Open [localhost:3000](http://localhost:3000). The demo accounts share the password `Password123!`.

| Role | Demo account |
| --- | --- |
| Administrator | `admin_a@apex.edu` |
| Teacher | `teacher_a@apex.edu` |
| Student | `student_a@apex.edu` |

The seed command updates demo accounts. Run it against a disposable local database.

### Add colleges and institutions

Apply the database migrations before opening the administrator dashboard. On a new database, load `database/schema.sql` first. Use `database/apply-migrations.sh` with the same PostgreSQL connection as the app. The demo seed is optional.

From the repository root, grant platform access to your existing active administrator:

```sh
npm --prefix web run platform:grant -- owner@example.edu
```

For a fresh database with no administrator, supply `DI_PLATFORM_INSTITUTION_NAME`, `DI_PLATFORM_INSTITUTION_SLUG`, `DI_PLATFORM_ADMIN_NAME`, and `DI_PLATFORM_ADMIN_PASSWORD` in the command environment, then run:

```sh
npm --prefix web run platform:grant -- owner@example.edu --new-institution
```

Sign in and choose **Manage colleges**. Enter the college's details and its first administrator's name, email, and initial password. Share the sign-in details securely with that administrator. They can sign in at `/login` and manage their own college's accounts. Each account email is unique across DI Test.

### Enable biometric features

Install **Python 3.11** and ensure `unzip` is available. From the repository root, install the Python dependencies and provision the InsightFace model files:

```sh
python3.11 -m venv face-service/.venv
face-service/.venv/bin/python -m pip install -r face-service/requirements.txt
./scripts/fetch-buffalo-l-models.sh
```

Set `FACE_SERVICE_URL=http://127.0.0.1:8000` in `web/.env`. Generate a stable key with `openssl rand -hex 32` and set it as `BIOMETRIC_ENCRYPTION_KEY`. Keep it outside Git.

Start the face service in a second terminal from the repository root:

```sh
FACE_SERVICE_BIND_HOST=127.0.0.1 face-service/.venv/bin/python face-service/app.py 8000
```

If you configure custom `FACE_SERVICE_SECRET` or `BIOMETRIC_SIGNING_KEY` values, provide the same values to the web app and face service. See the model provider’s terms for the separately downloaded weights. [InsightFace model terms](https://github.com/deepinsight/insightface#license)

## Architecture

The scaled deployment runs the same Next.js and TypeScript application in separate core and proctoring processes. Nginx routes biometric traffic away from the exam APIs. PostgreSQL stores exam state, proctoring records, and encrypted webcam jobs. Redis coordinates short-lived state and broadcasts committed events to live monitors over WebSockets. The Python service uses ONNX Runtime for face detection and identity verification.

```mermaid
flowchart LR
    Browser["Candidate and invigilator browsers"] --> Gateway["Nginx"]
    Gateway --> Core["Next.js exam APIs and live monitors"]
    Gateway --> Proctoring["Next.js biometric APIs and queue workers"]
    Core --> DB[("PostgreSQL")]
    Proctoring --> DB
    Proctoring --> Face["Python and ONNX Runtime"]
    Proctoring --> Redis[("Redis")]
    Redis --> Core
```

## Verified capacity

The synthetic v0.6 benchmark ran on one host with 10 logical CPUs and 16 GiB of RAM. It exercised timed attempts, answer writes, submissions, identity checks, five-second webcam sampling, required snapshots, and live monitoring.

![Latency under load. End-to-end monitoring p95 rises from 8 ms at 100 candidates to 8,516 ms at 1,000, crossing the 500 ms target between 250 and 500 candidates.](docs/assets/concurrency-latency.png)

![Workload completion. All answer, deadline, and submission checks pass at each tier. Identity matches and analyzed frames decline under load, and required snapshots fall from 5 of 5 at 100 candidates to 2 of 13 at 250 and zero at higher tiers.](docs/assets/concurrency-completion.png)

| Candidates | Critical exam checks | Required snapshots | End-to-end monitoring p95 |
| ---: | --- | ---: | ---: |
| 100 | Pass | 5/5 | 8 ms |
| 250 | Pass | 2/13 | 110 ms |
| 500 | Pass | 0/25 | 3,301 ms |
| 750 | Pass | 0/38 | 4,951 ms |
| 1,000 | Pass | 0/50 | 8,516 ms |

**The full workload passed at 100 candidates.** At 1,000, all 5,000 answers persisted, all 1,000 deadlines matched, and all 1,000 submissions scored correctly. Answer latency reached 9.5 s at p95. Physical lab and Docker runtime validation remain open. [Benchmark methodology and results](v0.6/concurrency-validation.md)

## Checks and deployment

```sh
npm run lint
npm test
npm run build
(cd face-service && .venv/bin/python -m unittest -q)
```

The web test suite uses a disposable PostgreSQL database and the Python biometric dependencies. With the model files in place, the suite can start the local face service on port 8000. Set `REDIS_TEST_URL` to an isolated Redis instance to include Redis integration tests.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health/live` | Application liveness |
| `GET /api/health/ready` | PostgreSQL connectivity and application readiness |
| `GET /api/health` | Application version, database, connection pool, and Redis diagnostics |

For a scaled or shared installation, follow the runbooks for TLS, migrations, secrets, replica sizing, and backup and restore. [Deployment runbook](v0.6/operations.md) · [Concurrency runbook](v0.6/concurrency-operations.md)

| Directory | Contents |
| --- | --- |
| `web/` | Next.js application, API routes, and Vitest suite |
| `face-service/` | Python biometric service, tests, and worker benchmark |
| `database/` | PostgreSQL schema and migrations |
| `deploy/` | Nginx configuration |
| `v0.5/`, `v0.6/` | Release specifications, runbooks, and validation reports |

[Product requirements](PRD.md) · [Roadmap](ROADMAP.md) · [Engineering guidelines](AGENT.md)
