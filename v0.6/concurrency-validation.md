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
