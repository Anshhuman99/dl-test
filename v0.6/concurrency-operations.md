# Concurrency operations

## Traffic and capacity

Nginx routes answer writes, submission, exam deadlines, and live monitor sockets to the core Next.js replicas. Webcam intake, enrollment, verification, and media evidence uploads go to the separate proctoring replicas. Both use the same application build, tenant checks, signing keys, and PostgreSQL primary. They have separate connection pools. PostgreSQL still owns the attempt, deadline, answer, result, event, and audit records. Redis delivers committed events to the monitor replicas and coordinates observation state. The existing monitor reconnection reads committed history over HTTP.

The default Compose topology runs two core replicas, two proctoring replicas, and one Python process. Each proctoring replica dispatches two queue jobs. The Python process uses six inference slots and one ONNX thread per session. It reuses the loaded SCRFD, landmark and ArcFace sessions. Routine presence checks skip recognition and face-quality measurement. When the institution enables posture or mouth thresholds, the same routine route also runs landmark analysis. Mandatory enrollment and verification retain full recognition and the existing liveness policy. Python reserves a slot for identity and serves each class in arrival order. When both classes are eligible, up to three identity requests can start before a waiting routine check gets a turn. Both queues have bounded waiting populations and timeouts. The detector warms its configured webcam and identity resolutions before accepting requests. Identity enrollment and verification reuse one decoded RGB image and pass the aligned pixels directly to the embedder. [ONNX Runtime threading guidance](https://onnxruntime.ai/docs/performance/tune-performance/threading.html)

Compose sets CPU and memory caps for the app, PostgreSQL and inference processes. The PostgreSQL and core web processes get higher CPU shares than biometrics and webcam analysis. The default app pools permit 24 core and 12 proctoring connections across the four replicas. Leave database slots for backups, migrations and operational work. Keep total replicas, pool sizes, CPU caps and ONNX threads within the same host budget. The native macOS benchmark used lower scheduler priority for the proctoring and Python processes. Docker CPU quotas require confirmation on a Docker host.

Nginx reuses HTTP/1.1 connections on both application lanes and reuses TLS sessions and verified TLS connections to Python. Idle upstream sockets time out before the application or Python can close them. The public proxy must continue to preserve the host and forward WebSocket upgrades. [Nginx upstream documentation](https://nginx.org/en/docs/http/ngx_http_upstream_module.html)

## Webcam queue and evidence

Browsers choose a stable phase from the attempt ID and upload at that phase every five seconds. A slow request can skip a cycle instead of sending a catch-up burst. Camera availability reports and ordinary proctoring events have a direct path. Clip mode keeps the immediate analysis response so the browser receives capture instructions within the existing evidence window. Clip uploads receive their successful receipt after PostgreSQL stores the clip and audit entry.

Metadata and snapshot tenants use the background queue. The intake authenticates the candidate, checks attempt ownership and activity, and commits the encrypted frame before replying with HTTP 202 and a job ID. The client can supply a UUID in `Idempotency-Key` to recover the same receipt. The same student can request `GET /api/student/attempts/<attempt>/webcam-observations?job=<id>` to read its status. A completed snapshot job has already stored any snapshot required by a generated incident, along with its evidence audit record. A failed receipt indicates an analysis or policy failure. A metadata frame overtaken by a newer observation can return `superseded`.

Admission allows two open frames per attempt, with a default deployment-wide cap of 512 pending frames. A separate cap of 2,560 encrypted payloads includes failed snapshots kept for diagnosis. Intake returns HTTP 503 with `Retry-After` when it reaches either global cap or both of the attempt's slots are in use. Workers claim the oldest eligible frame across attempts. An earlier pending frame blocks only its own follow-up, including while it is leased or awaiting retry. This preserves the order of frames used for timed incidents and gives other candidates a turn. The worker uses a 15-second PostgreSQL lease and `SKIP LOCKED` claims. Transient failures can retry within a four-attempt, 60-second limit. The next worker can reclaim an expired lease. Completed jobs discard the temporary frame immediately. Failed snapshot payloads and terminal receipts expire after 15 minutes. Captures accepted while an attempt was open can finish after submission without reopening the attempt. [PostgreSQL locking clauses](https://www.postgresql.org/docs/current/sql-select.html)

A frame that was rejected or reached a terminal failure has an explicit observable outcome. Review the queue metrics and required evidence coverage during an exam. A complete workload requires generated evidence to be present in its evidence and audit tables.

## Deploy and observe

Stop the v0.6 webcam workers and apply `database/apply-migrations.sh` to the primary in a maintenance window before starting the v0.6.1 workers. Migration 012 replaces the single-pending-frame index with an index for ordered claims. Upgrade the proctoring replicas together so every worker uses the ordered claim. Fresh Compose databases apply it during initialization. Take and verify a backup as described in the [operations runbook](operations.md).

Nginx denies inbound access to `/api/internal/`. Each worker process calls its own loopback endpoint with a generated token. Its structured `[webcam-queue]` logs include queue depth, oldest queued age, failed and superseded counts, worker queue and processing p95, cumulative CPU usage, and RSS. The private Python `/health` response includes inference slots, active work, waiters, rejected calls and cumulative process CPU seconds. Gateway logs identify upstream and request duration. Track these measurements with PostgreSQL pool waiters, application CPU, identity error counts, and end-to-end monitor latency.

The queue needs PostgreSQL for durable admissions. Redis still supports distributed state and monitor delivery. Standard answer and submission routes stay available during inference overload and while webcam workers are stopped. Keep at least two proctoring replicas for app process failover. A single-node Python process remains an independently restartable dependency on the same machine.

## Repeat the benchmarks

Use the isolated fixture setup in [v0.5.6 validation](../v0.5/phase-06-validation.md) and the [scaled deployment runbook](operations.md). Use a loopback database named `di_v060_*`, a separate Redis namespace, and the same host for each tier. Save a blank 320 × 240 JPEG as `empty.jpg` alongside the positive webcam fixture. Set `SIMULATION_PROCTOR_PID_FILES` as well as the web, face, Redis and gateway PID files. The optimized runner uses the snapshot policy and introduces an absence in one of every 20 candidates. It checks each expected snapshot against the linked evidence and capture audit in PostgreSQL, records time from alert creation to evidence persistence, and verifies each candidate's five webcam receipts. It also reads each active deadline and checks the score and persisted result. Sampling and roster polls continue while the queue drains.

```sh
face-service/.venv/bin/python face-service/benchmark_workers.py "$SIMULATION_RUN_DIR"
for seats in 100 250 500 750 1000; do
  npm --prefix web run test:scale -- "$seats" --optimized || echo "Tier $seats missed acceptance"
done
```

The worker sweep launches a fixture-only local server on port 8248 and reads the existing face service credentials from environment variables. Each load tier writes `optimized-<seats>.json` under `SIMULATION_RUN_DIR`.
