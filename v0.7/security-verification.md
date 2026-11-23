# DI Test v0.7 security verification — partial, not release-ready

Date: 2026-11-23. Base commit: `248772359f95c20cae4420438b179c02fc44db6e`. An existing, separately modified `web/src/lib/cbt-service.ts` was present before this work and has been preserved in this commit.

## Changes made

- Authentication JSON responses no longer expose the session bearer token. New session IDs are stored as SHA-256 digests, and successful reauthentication revokes the credential supplied by that client. The login cookie remains HTTP-only. Existing API clients that read the login JSON `token` must use the cookie instead. Migration 013 hashes existing raw session IDs while preserving cookies; drain old application processes before migration, as those processes cannot use the new IDs. A compatibility lookup accepts old raw rows until migration is applied.
- Unsafe requests through the common authentication guard, login, and logout reject cross-origin browser requests using Origin and Fetch Metadata. Origin-less clients are still accepted; this is not a complete CSRF-token implementation and assumes the deployment validates its Host and proxy headers.
- The candidate security-event endpoint rejects administrative event types, unknown types, candidate-chosen severity, and malformed or oversized details. Records are labeled candidate-reported; this does not make candidate telemetry trustworthy.
- New biometric templates use a versioned HMAC covering every embedding value, and the Python provider respects caller-supplied expected identity. Existing legacy signatures remain accepted for compatibility and retain their original limitation. Deploy the web and face-service changes together: older versions cannot verify v2 signatures.
- Authentication and security-event tests were updated, and origin and forgery regressions added.

Changed files: `database/migrations/013_hash_session_tokens.sql`; `face-service/{security.py,buffalo_provider.py,test_face_service.py}`; `web/src/lib/{auth.ts,face-service.ts}`; `web/src/app/api/auth/{login,logout,me}/route.ts`; `web/src/app/api/student/attempts/[attemptId]/security-events/route.ts`; `web/src/tests/{auth-isolation.integration.test.ts,security-events.integration.test.ts,v02-cbt-reliability.test.ts,v02-security-integrity.test.ts,v07-request-security.test.ts}`; and this report.

## Verification

- Baseline web suite: 282 passed, 2 skipped.
- Web suite: 289 passed, 2 skipped after the session and signature changes. After the final candidate-event labeling and expected-identity change, 45 focused web tests passed; the Python identity-binding regression passed separately.
- Python biometric suite: 33 passed with the new signature format; the later expected-identity regression also passed separately.
- ESLint: passed. Production build: passed after correcting an initial TypeScript error in a new test.
- Existing automated presentation-attack tests use transformed still photographs, not physical printouts, phone displays, or recorded video played to a camera. Their simulated banded print and video fixtures yielded SPOOF; the simulated screen fixture yielded SPOOF or UNCERTAIN. The existing suite also documents a halftone limitation. These results do not validate production liveness or measure real attack success or demographic performance.
- A v0.6 load test was not repeated. The load script requires dedicated infrastructure, a specially named isolated database and running services. Redis, nginx, and Docker executables were unavailable in this environment; no benchmark results or performance claims are inferred. Origin checks add constant-time header parsing to authenticated writes and do not introduce biometric processing on answer saves, but impact remains unmeasured.

## Outstanding security and validation work

- Active session tokens remain bearer credentials: there is no periodic token rotation, device binding, or replay detection. Reauthentication replaces the presented token, but a stolen valid token remains usable until expiry or revocation. Apply migration 013 to eliminate raw legacy session IDs; until then the compatibility lookup accepts them.
- Legacy biometric signatures cover only the first and last four embedding values at four-decimal precision. New v2 signatures cover the full embedding, but legacy signatures are still accepted to preserve enrollments. AES-GCM protection reduces database tampering exposure for encrypted legacy templates; unencrypted legacy records retain the incomplete-signature risk. A safe migration and re-enrollment/recovery plan remains necessary.
- Browser telemetry can be fabricated or omitted. Candidate observations can affect the legacy integrity score and automatic disqualification; these records must not be treated as trusted proof.
- Origin-less unsafe requests remain accepted for API compatibility; full CSRF design and deployment-specific proxy/Host validation are still required.
- Complete endpoint-by-endpoint authorization, deadline/race, replay, service failure, monitoring, evidence lifecycle, offline recovery and adversarial request validation have not been established by this work. Existing passing tests do not prove their absence.
- Real presentation-attack trials for genuine candidates, prints, screens, prerecorded video, other individuals, occlusion, lighting, glasses, and head rotation have not been run. Preserve UNCERTAIN and manual review.
- Isolated, representative load testing and final security review remain necessary. Do not label this work a completed v0.7 release.
