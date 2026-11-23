# DI Test v0.5.6 — Candidate load validation

## Scope

This phase has two parts. The local simulation exercises real application endpoints, PostgreSQL persistence, the biometric model, and live WebSocket subscriptions using generated sessions and bundled fixture images. The release gate requires 100 real candidates and webcams in the lab. That run is pending because the lab, hardware and participants have not been finalized.

## Simulation method

The local host was Darwin arm64 with 10 logical CPUs and 16 GiB of RAM. A dedicated PostgreSQL cluster, production Next.js application, Python face service, TLS proxy and Node.js clients shared that host. Client traffic used HTTPS and WSS. The web app sent requests to the face service over certificate-verified HTTPS. The metadata-only evidence policy was used.

Every candidate started an active attempt, submitted five answers, requested a biometric check, sent five JPEG webcam samples followed by four camera-unavailable reports, sent three marker events, and submitted the exam. Four invigilator sockets subscribed to the same exam. The full run also polled the HTTP roster every five seconds. The face image came from the existing test fixtures. Each synthetic candidate had its own protected, identity-scoped template derived from that image.

The simulation reconciled answer records and expected event types against the database, then compared every committed event ID with what each invigilator received. WebSocket latency started at the event's server creation timestamp. HTTP timings included local transport and processing. A separate client measured PostgreSQL `SELECT 1` round-trip latency under load. CPU and RSS are sampled process-tree figures. PostgreSQL RSS can include shared pages more than once. Network accounting measures application HTTP body and WebSocket bytes through the loopback proxy.

## Baselines

| Run | Results |
| --- | --- |
| 10 candidates, one-second samples, original face server | 50/50 answers persisted and 57 committed events reached all four streams. Five biometric checks and 22 webcam samples returned HTTP 503. |
| 10 candidates, one-second samples, bounded face workers | 50/50 answers persisted, 10/10 biometric checks matched, and 50/50 webcam samples succeeded. All 70 committed events reached each stream. |
| 100 candidates, one-second samples, four face workers | 500/500 answers persisted and all 100 biometric checks matched. Only 43/500 webcam samples succeeded. All 500 committed events reached each stream, with 7 ms WebSocket p95 and 34 ms maximum. The overall run failed its webcam check. |
| 100 candidates, five-second staggering, six workers, landmarks evaluated for all frames | 500/500 answers persisted and all 100 biometric checks matched. Only 104/500 webcam samples succeeded. All 638 committed events reached each stream, with 19 ms WebSocket p95 and 49 ms maximum. The overall run failed its webcam check. |
| 100 candidates, five-second staggering, six workers, 640 px presence-only detection | 500/500 answers persisted and all 100 biometric checks matched. Only 158/500 webcam samples succeeded. All 660 committed events reached each stream, with 17 ms WebSocket p95 and 69 ms maximum. The overall run failed its webcam check. |
| 100 candidates, five-second staggering, six workers, 320 px presence-only detection, 6.8-second biometric window | 500/500 answers persisted and all 100 biometric checks matched. Every candidate produced the three expected observations, but only 359/500 webcam samples succeeded. All 800 committed events reached each stream. WebSocket p95 was at most 20 ms and the maximum was 52 ms. The overall run failed its webcam check. |

The tuned face server accepts requests into a bounded worker pool, performs TLS handshakes in those workers, and limits ONNX thread use per model. Initial webcam sampling is staggered to reduce request bursts when cameras open together. The webcam path also skips landmark inference when the institution has left head-pose and mouth-movement thresholds unset. Webcam detection input size can be configured independently of identity verification.

## Passing local profile

The 100-candidate loopback run passed using five-second webcam samples staggered across the interval, 320 px presence-only detector input, six face workers with one ONNX thread per model, and biometric checks spread over 20 seconds. All 100 exam attempts were active together. The measured workload lasted 45.39 seconds.

| Check | Result |
| --- | --- |
| Exam attempts | 100 started and 100 submitted with the expected scores |
| Answers | 500/500 persisted with the expected selections and zero missing |
| Webcam requests | 500/500 frames analyzed and 400/400 camera-state reports accepted |
| Biometric checks | 100/100 matched the fixture enrollment |
| Events | 800 committed and 800 received by each of four invigilator streams, with zero missing |
| Observation coverage | All 100 attempts produced face-present, face-verified and camera-loss events |
| Proctoring latency from server creation | 3 ms p95 and 7 ms maximum |
| Marker latency from candidate HTTP request | Up to 5 ms p95 across four receivers and 6 ms maximum |
| Answer writes | 4.39 ms p95 and 9.39 ms maximum |
| Database probe | 6.17 ms p95 and 38.92 ms maximum |
| Biometric check | 165.22 ms p95 and 214.61 ms maximum |
| Webcam frame analysis | 41.77 ms p95 and 87.97 ms maximum |
| Sampled peak CPU and RSS | Web 54.9% and 175.64 MiB. Face service 136.1% and 672.17 MiB. PostgreSQL 17.6% and 480.34 MiB. |
| Measured network payloads | 13,925,600 HTTP request bytes, 2,244,884 HTTP response bytes, and 878,104 outbound WebSocket bytes |

The passing profile used a single fixture identity and exercised face presence and camera loss. The lab test still needs to measure multiple real subjects, head-pose and mouth-movement workloads when configured, and the accuracy and performance impact of the selected webcam input size.

After the load runs, all 274 web tests and 33 Python tests passed. Web lint and the production build passed as well.

The November 23 follow-up added five integration cases. They cover duration resets after a webcam sampling gap, overlapping samples, clip ownership, expired capture windows, and duplicate clip uploads. The expanded stream test checks access at the WebSocket handshake and confirms that the server closes a client that sends a message. The full web suite passed all 279 tests against an isolated PostgreSQL database.

## Resume the lab validation

Run the application with the lab's actual browser fleet, camera placements, network, policy, and calibrated thresholds. Record the configuration and the number of active sessions. Check actual webcam coverage and biometric results alongside answer durability and event delivery. Compare every acknowledged answer and committed event with the saved records and each subscribed monitoring client. Record application, database, biometric and WebSocket timings plus CPU, RAM and network measurements. The release requires zero dropped answers and events and WebSocket delivery under 500 ms during this run.

## Repeat the isolated simulation

Use an isolated loopback PostgreSQL database named `di_v056_*` with a separate cluster. Build and start the production web application on a local port, and run the TLS-enabled face service with the same signing key as the application. Set a simulation-only encryption key. Set `PROCTORING_RETENTION_ENABLED=false` for the isolated application and the runner. Export `DATABASE_URL`, `FACE_SERVICE_URL`, the face and biometric secrets, and `NODE_EXTRA_CA_CERTS` for its temporary test certificate.

Point `SIMULATION_RUN_DIR` to a temporary directory containing `cert.pem`, `key.pem`, `web.pid`, `face.pid`, and the cluster's `pg/postmaster.pid`. Generate `reference.b64` and `match.b64` with `create_synthetic_face_image()` and `create_synthetic_face_image(brightness=133)` from `face-service/test_face_service.py`. Save the first bundled subject crop from `_subject_crops()` as `webcam.jpg`. The certificate needs a subject alternative name for `127.0.0.1`. Set `SIMULATION_WEB_PORT` if it differs from 3231. Use the same `PROCTORING_SAMPLE_INTERVAL_MS` in the application and runner.

From `web/`, run `./node_modules/.bin/tsx src/scripts/run-v056-simulation.ts 100`. Set `SIMULATION_BIOMETRIC_WINDOW_MS` to adjust when the candidate checks are initiated. It defaults to 6800 ms. To reproduce the passing local profile, use `PROCTORING_SAMPLE_INTERVAL_MS=5000`, `SIMULATION_BIOMETRIC_WINDOW_MS=20000`, `FACE_SERVICE_WORKERS=6`, `FACE_SERVICE_ORT_THREADS=1`, and `PROCTORING_DETECTOR_INPUT_SIZE=320`, with head-pose and mouth-movement thresholds unset. The runner writes `simulation-100.json` in the temporary directory and returns a failing status when a workload check misses its target.
