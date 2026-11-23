# DI Test v0.5.5 — Evidence and biometric privacy

Each institution starts with metadata-only evidence. An administrator can opt into snapshots or short video-only WebM clips for sustained webcam alerts. Snapshot mode uses the frame analyzed by the face service. Clip mode starts a three-second capture on the candidate workstation after an eligible alert. The server checks the event, attempt owner, tenant, capture window, policy, and clip size and timing before saving media. Continuous recording is disabled.

Teachers and administrators can open same-institution evidence from the invigilator dashboard. Administrators can delete a saved attachment directly from the observation. Policy changes, template operations, evidence capture, viewing and deletion, and scheduled expiry create privacy audit records. Administrators can inspect the recent audit in the privacy settings panel.

## Retention

- Face templates expire 60 days after the latest completed exam associated with the enrollment. An active exam and an administrative retention hold each protect the template. An enrollment awaiting its first completed exam can be deleted by an administrator.
- Proctoring events, face verification history, and linked evidence expire 90 days after the associated attempt ends. Submission time is used where available, with the attempt expiry as the fallback.
- Administrators can change both periods and place or release a hold. They can delete a template after any hold is released and active attempts finish.
- The production server starts a bounded retention pass about one minute after startup and runs it hourly. Development can opt in with `PROCTORING_RETENTION_ENABLED=true`. Deletion removes the live application records and their linked data. Database backups and export copies remain subject to the institution's storage lifecycle.

## Upgrade and operation

1. Apply [migration 010](../database/migrations/010_v0_5_5_privacy.sql) to existing databases before rolling out the web application.
2. Set `BIOMETRIC_ENCRYPTION_KEY` to a stable random 32-byte hex key in the web process environment. AES-256-GCM binds encrypted templates and evidence to the institution, subject, and purpose. Keep the key separate from the database and from `BIOMETRIC_SIGNING_KEY`.
3. Serve the browser app through an HTTPS reverse proxy that controls forwarding headers. Keep the origin application port private. Production requests carrying biometric media require HTTPS.
4. Point the production web app at an HTTPS `FACE_SERVICE_URL` with a trusted certificate. The included Compose configuration expects `FACE_SERVICE_TLS_DIR` with `cert.pem`, `key.pem`, and `ca.pem`. The service certificate needs `face-service` in its subject alternative names.
5. The retention worker encrypts legacy records in batches and clears redundant original enrollment photos. Older signed templates can also migrate when first used. Enrollment now retains the protected template instead of the source photo.

## Development verification

- 274 web tests and 32 Python tests passed. The phase tests covered defaults, role and tenant isolation, encryption, WebM validation, access auditing, manual deletion, legacy migration, and expiry with holds and active attempts.
- Web lint and the production build passed.
- Chromium produced a synthetic VP8 clip using the same recorder options as the exam player. The server validator accepted the resulting recording.
- A local face-service instance returned a successful HTTPS health response with certificate verification enabled. This used a temporary local certificate.
- Real lab capacity and 100-candidate validation remain v0.5.6 work.
