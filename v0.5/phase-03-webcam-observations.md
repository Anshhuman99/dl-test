# DI Test v0.5.3 — Webcam observations

v0.5.3 adds sampled webcam observations during active exams. Candidates enable camera access in the exam player. The camera uses video only and closes when the candidate stops it or leaves the active exam. If an identity check is requested while monitoring is active, the identity check borrows a video track from that camera.

The face service measures face count, head pose and normalized inner-lip opening from an individual JPEG frame. The app derives possible speech from changes in lip opening across consecutive samples. The server evaluates sustained conditions using the existing temporal rules and writes events through the existing proctoring event engine. Browser-reported camera availability is marked separately from server-analyzed observations. A single off-angle or missing-face sample does not produce an incident, and interrupted sampling resets the current observation window. An unavailable camera or face service does not suspend the exam.

## Configuration

- Provision the existing buffalo_l bundle with `./scripts/fetch-buffalo-l-models.sh`. Head pose and mouth movement use its `1k3d68.onnx` landmark model. When that model is absent, the face service still provides face counts.
- `ENABLE_PROCTORING` controls the monitoring UI and event processing. `PROCTORING_SAMPLE_INTERVAL_MS` defaults to 1,000 ms and accepts 500–5,000 ms.
- Browser camera access requires HTTPS or a localhost development URL.
- Each signal accepts a `PROCTORING_<EVENT_TYPE>_MIN_DURATION_MS` override. For example, `PROCTORING_FACE_ABSENT_MIN_DURATION_MS` overrides the existing face-absence duration.
- Configure `PROCTORING_MAX_YAW_DEG`, `PROCTORING_MAX_PITCH_DEG`, and `PROCTORING_MAX_ROLL_DEG` with angles from local camera calibration. Configure `PROCTORING_MOUTH_MOVEMENT_DELTA` with a normalized lip-opening change. The corresponding signals remain disabled until their thresholds are configured.

## Data and limits

Sampled frames are processed transiently. The observation endpoint stores event metadata only, without retaining input frames, recordings, or facial landmarks. The possible-speech signal describes visible mouth movement and is intended for invigilator review.

Observation windows are held in the application process. A restart or a gap of more than three sample intervals starts a new window. Accuracy under real exam conditions and capacity at 100 concurrent candidates are reserved for the later lab validation. WebSocket delivery, evidence storage, and retention policy are outside v0.5.3.

## Development verification

- 270 web tests passed. The v0.5.3 tests exercised all seven observations using simulated measurements and a controlled clock. They also checked attempt ownership, event provenance, and exam submission during a face-service failure.
- 32 Python tests passed. The webcam tests used bundled sample images with the local detector and landmark model. An authenticated local HTTP request also confirmed that the face service returned the expected measurements.
- Web lint, the production build, and the model provisioning script's shell syntax check passed.
