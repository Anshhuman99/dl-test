# v0.6 scale and availability

The current deployment adds dedicated biometric app replicas and a persistent webcam queue. See [concurrency operations](concurrency-operations.md) for its sizing, admission and evidence behavior.

## Topology

The Compose stack runs two Next.js replicas behind Nginx. Requests and WebSocket upgrades use the same gateway and can reach either replica. PostgreSQL owns sessions, attempts, answers, results, and proctoring history. Redis shares rate limits, provides short-lived proctoring state and request coordination, and broadcasts live events to every web replica. Webcam state and verification replay responses are encrypted before entering Redis. All web replicas need the same biometric keys, Redis namespace, and proctoring settings.

Nginx also exposes a private biometric endpoint at `https://face-service:8000`. It verifies the TLS certificate of each Python worker on the upstream hop. Set `FACE_REPLICAS` and `FACE_SERVICE_WORKERS` independently. Tune both using CPU, memory, response latency, and the proportion of successful webcam samples. Each replica loads its own model, so adding replicas increases memory use.

## Start and scale

1. Provision the licensed model files using the existing model setup procedure. Supply the face-service TLS files in `FACE_SERVICE_TLS_DIR`. The certificate must cover `face-service` and the directory must contain `cert.pem`, `key.pem`, and `ca.pem`.
2. Set the shared secrets described in `.env.production.example`. For existing volumes, take a tested backup and run `database/apply-migrations.sh` against the primary before updating the app. Fresh Compose databases apply the base schema and ordered migrations at first boot.
3. Run `docker compose up -d --build`. The gateway binds `127.0.0.1:${GATEWAY_PORT:-3000}`. Configure the institutional TLS proxy to pass WebSocket upgrades and preserve the requested host. The proxy must replace `X-Forwarded-Proto` with `https` and `X-Real-IP` with the trusted client address, including when clients supply their own forwarding headers. Keep the gateway's published port private to the host.
4. Check `/api/health/live`, `/api/health/ready`, and the Redis status in `/api/health`. Open a monitor WebSocket and create a proctoring event. The gateway access log identifies the web and face upstreams. An event submitted via one node must appear on a monitor attached to the other.
5. Change replica counts with `docker compose up -d --scale web=3 --scale face-worker=2` after checking the database connection budget and biometric worker resources. Compose DNS refreshes the Nginx upstreams. Use the same build on every web replica.

The standalone Compose profile contains one gateway, PostgreSQL primary, and Redis instance. To tolerate host loss, use redundant gateways and a database endpoint with PostgreSQL failover. An external Redis endpoint can use private TLS via `REDIS_URL`. A Redis outage disables rate-limited endpoints temporarily and pauses live delivery. Existing authenticated candidates can still save and submit. Committed proctoring history remains available over HTTP, and the monitor refreshes the latest 100 events after reconnecting. Temporary observation tracking and cached verification responses expire or reset if Redis loses its contents.

## PostgreSQL

Set `DB_POOL_MAX` per process. With two default replicas, allow up to 40 application connections, plus capacity for monitoring, migrations, backup, and other consumers. Keep spare database slots and monitor the pool wait count and p95 query latency during each load tier. Point `COMPOSE_DATABASE_URL` at the primary or a transaction-pooling PgBouncer endpoint when connection pressure warrants it. The Redis configuration uses no session-affine PostgreSQL listener. If running without Redis, the legacy WebSocket feed uses PostgreSQL LISTEN and needs a direct or session-pooled connection.

Answer validation and the write now run in one PostgreSQL statement. The statement holds a shared lock on the attempt through the upsert. Submission locks the attempt exclusively and takes a compatible shared lock on the exam, so submissions from different candidates can proceed concurrently. Measure slow plans and table growth before adding partitions. A physical standby can support failover, with replication lag and replay visibility measured before routing any reads to it. Keep attempt, authentication, and scoring queries on the primary.

## Backup and restore drill

Use provider-managed encrypted snapshots and WAL archiving for production point-in-time recovery. Store logical backups in access-controlled off-host storage. Keep the biometric encryption and signing keys available through the secret recovery procedure. Confirm the institution's recovery point and recovery time objectives before it starts examinations.

For a logical restore drill, set `SOURCE_DATABASE_URL` and `RESTORE_DATABASE_URL` to an isolated source and a newly created, empty restore database. Restrict access to the dump.

```sh
umask 077
pg_dump --format=custom --no-owner --no-acl \
  --dbname="$SOURCE_DATABASE_URL" --file=di-test.dump
pg_restore --exit-on-error --single-transaction --no-owner --no-acl \
  --dbname="$RESTORE_DATABASE_URL" di-test.dump
```

Compare the source snapshot and restored database for exact attempt, answer, scoring, session, and proctoring records. Test that a candidate can resume a restored active attempt and read the same acknowledged selections and deadline. For a previously submitted attempt, confirm the same score and that further writes are rejected. Record restore time and the last committed transaction recovered before switching application traffic.

## Load and failure drills

Use the fixture and TLS preparation in [v0.5.6 validation](../v0.5/phase-06-validation.md). For v0.6 the simulator requires a dedicated loopback database named `di_v060_*`. Point `SIMULATION_WEB_PORT` at the loopback gateway and set `SIMULATION_WEB_PID_FILES` and `SIMULATION_FACE_PID_FILES` to the comma-separated PID filenames in `SIMULATION_RUN_DIR`. Set `SIMULATION_REDIS_PID_FILES` and `SIMULATION_GATEWAY_PID_FILES` to include those processes in resource sampling. Run these tiers in order from the repository root.

```sh
for seats in 100 250 500 750 1000; do
  npm --prefix web run test:scale -- "$seats" || echo "Tier $seats missed an acceptance check"
done
```

Each tier writes `scale-<seats>.json` under `SIMULATION_RUN_DIR`. Review response counts and latency as well as database reconciliation. The fixture test exercises metadata-only evidence and one face identity. The real-camera lab gate uses the institution's configured biometric features and physical workstations.

On an isolated stack, save a selection and record the attempt ID and deadline. Stop a web replica, Redis, and biometric workers in separate drills. Repeat saves and check that evaluation and proctoring history remain consistent. Recover each dependency before starting the next drill. Terminate an idle app database connection and verify the pool reconnects. Reconnect an invigilator and confirm a persisted outage event appears in history and new events arrive live. Take a candidate browser offline, select an answer, and restore the network. Close or interrupt the browser after it has queued an offline selection to disk and reopen the same profile to verify replay. The supported browser path writes the queue to IndexedDB with strict durability before sending it. On a replacement machine, verify acknowledged selections, deadline, and attempt identity. Run repeated submission and verify that both responses describe the same result.
