# Concurrency validation

The same Darwin arm64 machine ran every tier with 10 logical CPUs and 16 GiB RAM. The native stack ran Nginx, two core Node processes, two proctoring Node processes, one Python process, PostgreSQL, Redis, and the load driver. The Python process ran with six inference slots and one ONNX thread per session. The two proctoring app processes dispatched four jobs total. PostgreSQL connection limits were 12 per core process and six per proctoring process. The proctoring and Python processes ran at lower scheduler priority. The Docker Compose file and Nginx syntax were checked. Docker runtime and cgroup limits require validation on a Docker host.

## Complete workload

Each candidate started an attempt, made five answer writes, read the persisted deadline, sent three monitor events, uploaded five frames staggered across five-second windows, sent four camera-state reports, performed a full identity check, and submitted. Identity requests were distributed across 38 seconds. One in 20 candidates sent two blank frames to trigger a required snapshot. Four monitor sockets subscribed and also polled live rosters. The native load driver used separate capped connection pools for critical and biometric requests so the loopback TLS proxy stayed below macOS's 128-connection listen backlog. Critical and identity requests could retry twice with the same operation or idempotency key.

| Seats | Started | Correct answers | Correct deadlines | Correct submissions | Identity matches | Frames analyzed | Required snapshots | Full workload |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 100 | 100 | 500 / 500 | 100 | 100 | 100 | 500 / 500 | 5 / 5 | Pass |
| 250 | 250 | 1,250 / 1,250 | 250 | 250 | 250 | 737 / 1,250 | 2 / 13 | Fail |
| 500 | 500 | 2,500 / 2,500 | 500 | 500 | 281 | 273 / 2,500 | 0 / 25 | Fail |
| 750 | 750 | 3,750 / 3,750 | 750 | 750 | 216 | 267 / 3,750 | 0 / 38 | Fail |
| 1,000 | 1,000 | 5,000 / 5,000 | 1,000 | 1,000 | 232 | 101 / 5,000 | 0 / 50 | Fail |

100 seats passed the complete workload. 1,000 seats passed the critical exam checks. 250 seats passed both the critical exam checks and the monitoring checks. Critical checks reconcile answers and scores against PostgreSQL. Full acceptance also requires identity matches, required snapshots, webcam completion, and event coverage.

At 250 seats, the service completed every accepted frame and rejected 513 uploads at admission. It stored two of 13 expected snapshots. At 1,000 seats, the critical path persisted all 5,000 answers and returned 1,000 correct scores, with 9,505 ms p95 answer latency. The monitoring stream delivered every committed event, with 201 ms p95 from server creation. Candidate-to-monitor marker latency reached 8,516 ms p95. The higher tiers showed that deferred webcam work protects exam correctness while routine biometric throughput and end-to-end latency still limit the full workload.

## Latency and resource use

Latencies are in milliseconds. The WebSocket column starts at the committed event's server creation time. The marker column starts at the candidate's request, so it also captures API and transport delay. Both use the highest measured p95 across the four monitors. Missing counts reconcile persisted event IDs against each monitor. HTTP p95 uses successful operations and includes retry time when an operation needed a retry.

| Seats | Answer p95 | Submit p95 | DB probe p95 | WebSocket p95 | Marker end-to-end p95 | Committed events | Max missing per monitor |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 6.1 | 7.92 | 5.06 | 3 | 8 | 710 | 0 |
| 250 | 62.42 | 3.52 | 46.09 | 33 | 110 | 1743 | 0 |
| 500 | 3,138.31 | 106.48 | 156.16 | 256 | 3,301 | 2781 | 0 |
| 750 | 4,952.26 | 44.21 | 93.62 | 156 | 4,951 | 3894 | 0 |
| 1,000 | 9,505.47 | 81.62 | 170.99 | 201 | 8,516 | 5176 | 0 |

| Seats | Frames accepted | Accepted jobs failed | Still pending | Successful queue wait p95, ms | Peak core CPU | Peak proctoring CPU | Peak Python CPU |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 500 | 0 | 0 | 78.05 | 43.7% | 38.9% | 134.1% |
| 250 | 737 | 0 | 0 | 11,510 | 94.5% | 60% | 585.7% |
| 500 | 273 | 0 | 0 | 43,963.6 | 126% | 108.6% | 560.5% |
| 750 | 267 | 0 | 0 | 47,569.9 | 156.8% | 122.5% | 449.6% |
| 1,000 | 279 | 178 | 0 | 53,270 | 101.7% | 140.1% | 410.8% |

CPU is the sampled process-tree total, with 100% corresponding to one logical CPU. The raw reports also include RSS, database failures, per-route HTTP errors, measured network payloads, and latency distributions. Required snapshots were counted from persisted evidence associated with the absence event for each sentinel candidate.

## ONNX worker sweep

The sweep used the same host and one model-loaded Python process. Each eight-second run used seven presence clients and two identity clients. These were closed-loop clients, so completed requests and time waiting affect the offered request rate. Six slots completed the most routine analyses in this sweep. All profiles returned successful identity matches for every completed identity request, and the sweep recorded zero rejected identity requests.

| Slots | Routine completed | Routine rejected | Routine p95, ms | Identity completed | Identity rejected | Identity p95, ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 261 | 426 | 218.65 | 39 | 0 | 583.92 |
| 3 | 313 | 246 | 255.86 | 32 | 0 | 483.21 |
| 4 | 370 | 52 | 320.74 | 28 | 0 | 914.61 |
| 5 | 454 | 0 | 219.11 | 26 | 0 | 587.26 |
| 6 | 496 | 0 | 209.93 | 28 | 0 | 761.05 |
| 7 | 287 | 0 | 340.76 | 14 | 0 | 1,412.43 |
| 8 | 405 | 0 | 289.78 | 20 | 0 | 1,038.2 |

## Backup and recovery

A logical backup restored and matched row counts and ordered digests in four seconds. It included 2,600 attempts, 13,000 answers, 14,304 committed events, seven stored evidence objects, 5,482 privacy audit records and 2,056 queue receipts. The regression cases cover encrypted intake, bounded overload, idempotent receipt lookup, expired-lease recovery, and snapshot persistence when a camera alert arrives before a pending frame is analyzed after submission. Physical lab validation remains open.

The web suite passed 284 tests and the Python suite passed 33 tests. ESLint, TypeScript, the production Next.js build, and the fresh-schema migration also passed.

## v0.6.1 performance validation

The v0.6.1 run used a Darwin arm64 host with 10 logical CPUs and 16 GiB of RAM. The isolated stack used two core replicas with 12 database connections each, two proctoring replicas with six connections and two webcam dispatchers each, and one Python process with six inference slots and one ONNX thread per session. The gateway, PostgreSQL, Redis, and load driver shared the host. The proctoring and Python processes used lower scheduler priorities. Background desktop applications were active, and native results do not validate the Compose resource caps.

All attempts were active together. The full test retained five answers and webcam frames per candidate, five-second webcam sampling, periodic identity checks staggered over 38 seconds, camera reports, submissions, deadline reconciliation, four live monitors, and roster polling. One in 20 candidates triggered a required absence snapshot. The updated runner checks each candidate's five completed webcam receipts and verifies that each expected snapshot has linked evidence and a capture audit. It continues measuring resources and polling rosters while the queue drains.

### Profiling

A 30-call cProfile run of v0.6 attributed 504 ms of 539 ms for webcam presence and 4,223 ms of 4,550 ms for full identity verification to ONNX Runtime calls. Each identity verification decoded the candidate image three times and encoded and decoded an intermediate PNG. v0.6.1 reduced this to one candidate decode and an in-memory aligned crop. The same detector, recognition model, quality checks, liveness checks, and thresholds were used. Profiled elapsed times varied with host load, so the profiles establish where the time went and which work was removed.

The mixed-load worker sweep used seven webcam clients and two identity clients for eight seconds per setting. At six slots, 382 webcam calls and 24 identity calls completed with zero rejected requests. At eight slots, 412 webcam calls and 18 identity calls completed with zero rejections. At three slots, 381 webcam calls and 36 identity calls completed, with 230 webcam requests rejected. Six slots retained more identity throughput than eight and avoided the webcam rejections seen with three. The sweep is closed-loop and measures this fixture mix on this host.

The PostgreSQL claim plan used the partial availability index and the new per-attempt order index. The queue allows two pending frames per candidate and processes them in order. Other candidates can advance while an earlier frame is leased or waiting for retry. Nginx routing and Redis/WebSocket delivery continued on the v0.6 paths.

### Complete workload results

| Candidates | Answers persisted and correct | Deadlines correct | Correct submissions | Identity matches | Webcam frames completed | Audited snapshots | Marker p95 | Full workload |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 100 | 500 / 500 | 100 | 100 | 100 | 500 / 500 | 5 / 5 | 92 ms | Pass |
| 250 | 1,250 / 1,250 | 250 | 250 | 243 | 652 / 1,250 | 13 / 13 | 109 ms | Fail |
| 500 | 2,500 / 2,500 | 500 | 500 | 209 | 565 / 2,500 | 2 / 25 | 3,699 ms | Fail |
| 750 | 3,750 / 3,750 | 750 | 750 | 231 | 576 / 3,750 | 0 / 38 | 6,796 ms | Fail |
| 1,000 | 5,000 / 5,000 | 1,000 | 1,000 | 251 | 572 / 5,000 | 0 / 50 | 3,726 ms | Fail |

| Candidates | Answer p95 | DB probe p95 | WebSocket p95 | Webcam queue wait p95 | Webcam processing p95 | Alert to snapshot persistence p95 | Peak Python CPU | Peak Python RSS |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 58 ms | 47 ms | 18 ms | 142 ms | 193 ms | 23 ms | 357% | 785 MiB |
| 250 | 92 ms | 127 ms | 31 ms | 35,173 ms | 1,341 ms | 4 ms | 514% | 1,444 MiB |
| 500 | 3,493 ms | 160 ms | 211 ms | 51,681 ms | 1,488 ms | 22 ms | 537% | 1,533 MiB |
| 750 | 6,744 ms | 140 ms | 184 ms | 53,529 ms | 1,533 ms | No captures | 514% | 1,253 MiB |
| 1,000 | 3,697 ms | 117 ms | 105 ms | 46,089 ms | 1,477 ms | No captures | 515% | 1,653 MiB |

Queue wait measures time to the first claim. Webcam processing measures the final worker pass. Each admitted frame completed in this matrix. Rejected webcam uploads at the five tiers were 0, 598, 1,935, 3,174 and 4,428. The 750-candidate run also returned 429 for 447 camera reports. Python reached about five logical cores at every tier from 250 seats upward. Inference and bounded admission limited webcam coverage. Once an absence alert was generated, audited evidence persisted in 4–23 ms at p95 in the tiers with captures. At 250 candidates, required snapshot coverage rose from 2/13 in the recorded v0.6 run to 13/13. Frame and identity completion at 250 declined in this run, and the benchmark showed no increase in full-workload capacity.

Every monitor received every committed event. WebSocket timings begin at event creation and marker timings begin when the benchmark attempts to send the candidate request. At 1,000 candidates, Nginx measured 178 ms p95 for successful marker requests and 122 ms p95 for successful answer requests. The benchmark measured several seconds for the same paths, which includes time waiting outside the gateway. The load driver and its bounded connection pools shared the test host. These figures do not establish equivalent performance on an external network. PostgreSQL probe p95 reached 160 ms, and peak Nginx and Redis CPU stayed below 28% and 20% of one core respectively. Together with the WebSocket delivery results, these timings did not identify gateway or Redis tuning as a way to meet the full-workload gate.

**Measured complete capacity was 100 simulated candidates.** Core exam correctness passed through 1,000, while answer latency exceeded three seconds at p95 on tiers of 500 and higher. The 250 tier passed monitoring and snapshot persistence, with webcam and identity shortfalls. Physical lab, Docker runtime and multi-host validation remain open.

All 284 web tests and 33 Python tests passed. ESLint, TypeScript, and the production Next.js build passed. A fresh database accepted the migration sequence, and replaying the webcam migrations with two pending frames for one attempt preserved both rows.
