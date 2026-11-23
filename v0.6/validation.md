# v0.6 validation

## Progressive load

The test used one Darwin arm64 host with 10 logical CPUs and 16 GiB RAM. Two production Next.js processes, two TLS-enabled Python face processes, Nginx 1.28, Redis 7.4, PostgreSQL 17, and the load generator shared the host. Nginx access logs showed candidate requests and monitor upgrades reaching both app nodes. The native stack used loopback upstream addresses for the Compose service names.

All seats started an active attempt together. Each candidate sent five answers, three marker events, five webcam frames at five-second intervals, four camera-state reports, one fixture-based identity verification, and a submission. Identity requests were staggered across 38 seconds. The two biometric processes used six workers each, one ONNX thread per model, and 320 px presence detection. Four monitoring clients subscribed and periodically polled roster snapshots. Test failures include unsuccessful API calls, missing answers or events, incorrect scores, and deliveries or candidate-to-monitor marker timings of 500 ms or more.

| Seats active | Answers correct in PostgreSQL | Correct submission responses | Frames analyzed | Identity matches | Events delivered to each monitor | Full workload |
| ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 100 | 500 / 500 | 100 / 100 | 500 / 500 | 100 / 100 | 800 / 800 | Pass |
| 250 | 1,250 / 1,250 | 135 / 250 | 591 / 1,250 | 122 / 250 | 1,781 / 1,781 | Fail |
| 500 | 2,393 / 2,500 | 151 / 500 | 291 / 2,500 | 114 / 500 | 2,497 / 2,497 | Fail |
| 750 | 3,580 / 3,750 | 358 / 750 | 431 / 3,750 | 151 / 750 | 3,902 / 3,902 | Fail |
| 1,000 | 4,721 / 5,000 | 193 / 1,000 | 320 / 5,000 | 133 / 1,000 | 5,144 / 5,144 | Fail |

| Seats | Answer p95 | PostgreSQL probe p95 | Identity p95 | Webcam p95 | WebSocket p95 | Candidate-to-monitor marker p95 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 5.37 ms | 4.79 ms | 209.81 ms | 43.32 ms | 2 ms | 5 ms |
| 250 | 511.91 ms | 37.95 ms | 2,192.08 ms | 1,342.64 ms | 121 ms | 733 ms |
| 500 | 2,902.82 ms | 99.44 ms | 4,419.24 ms | 2,748.51 ms | 237 ms | 3,024 ms |
| 750 | 2,706.62 ms | 94.48 ms | 2,998.91 ms | 2,407.93 ms | 124 ms | 2,680 ms |
| 1,000 | 4,115.73 ms | 68.15 ms | 5,088.31 ms | 4,246.80 ms | 153 ms | 4,089 ms |

HTTP percentiles use successful calls. WebSocket and marker figures use the highest p95 across the four monitors. At 100 seats, the maximum server-to-monitor latency was 31 ms and the maximum candidate-to-monitor marker latency was 10 ms. The 45.41-second workload sent 13,925,600 bytes of HTTP request bodies, 2,251,104 bytes of HTTP response bodies, and 878,160 outbound WebSocket bytes. Sampled peak CPU and RSS were 87.9% and 315.83 MiB for web, 146.7% and 1,347.14 MiB for biometrics, 29.8% and 976.05 MiB for PostgreSQL, 3% and 4.2 MiB for Redis, and 6.2% and 7.8 MiB for Nginx. PostgreSQL process RSS can count shared pages more than once.

At 250 seats, the face processes used up to 744.3% CPU and the gateway logged upstream TLS handshake timeouts during biometric traffic. The higher tiers also produced client transport errors and answer or submission shortfalls. The load generator sent one request per action. Browser recovery was exercised separately. The only passing full-workload capacity measured on this hardware was 100 fixture candidates.

## Recovery drills

- A monitor connected directly to app node A received an event submitted to app node B. Alternating login requests between nodes shared a single quota. A verification retried on the other node returned the same recorded verification.
- After a forced app process exit, the surviving node accepted the existing session, returned the saved selection, and accepted another answer. The restarted node became healthy again.
- While Redis was down, the candidate could save answers and PostgreSQL retained an outage event. Login returned HTTP 503 and monitor sockets closed. The outage event appeared in HTTP history, and a new event arrived live after Redis recovered.
- With both biometric processes stopped, verification returned HTTP 503 and an answer still saved. Verification worked again after the processes recovered.
- Terminating four idle PostgreSQL connections interrupted an answer request. A retry saved the answer, the attempt kept the same deadline, and repeated submission returned the same 5/5 result. A later write to that submitted attempt returned HTTP 403.
- Chrome queued an answer offline and replayed it after network recovery. In a separate drill it saved the latest of two offline selections to IndexedDB, then the browser process was force-killed. A fresh profile recovered the acknowledged selection from PostgreSQL. Reopening the original profile replayed the additional selection. PostgreSQL confirmed all three expected selections after a final offline and online cycle. A physical workstation power-loss drill remains pending.

## PostgreSQL restore

An isolated logical dump and restore took five seconds. Counts and ordered row digests matched for 12 exams, 5,204 attempts, 18,230 answers, 5,216 sessions, 23,390 proctoring events, and 1,256 verification records. An app pointed at the restored database resumed the active attempt with the same deadline and three saved selections. The submitted attempt still returned the 5/5 result and rejected changes.

## Automated verification

The web suite passed 282 tests with Redis and PostgreSQL in isolated local instances. The Python suite passed 33 tests. ESLint, TypeScript, and a production Next.js build passed. A fresh database accepted the base schema and every ordered migration. Nginx validated its configuration and served both replicas in the native stack. The Docker Compose file was parsed locally. Running the containers and verifying Compose DNS on a Docker host remain pending.

The v0.5 acceptance gate still requires 100 physical candidates with their actual browsers, webcams, network and selected proctoring policy. Multi-host failover and higher-tier validation also remain open.
