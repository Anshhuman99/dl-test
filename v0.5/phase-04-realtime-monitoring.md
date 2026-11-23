# DI Test v0.5.4 — Live proctoring observations

The invigilator dashboard receives live observation summaries over a read-only WebSocket. A PostgreSQL notification is queued in the same statement that writes each new event, so a live summary is available only after the event is committed. The existing Next.js custom server subscribes to those notifications and forwards each summary to the matching institution and exam.

The socket checks the request origin and uses the existing teacher/admin authentication and exam access checks at connection time and every 15 seconds. Summaries contain event ID, attempt ID, type, severity, duration, timestamp, and recovery state. The dashboard resolves candidate names from its roster.

The dashboard merges the latest 100 stored observations with live messages and removes duplicates by event ID. It refreshes this history after reconnecting and during an interruption. The existing per-attempt history retains the full event log. Exam roster and answer progress continue to refresh over HTTP.

Run the app with the repository's `npm run dev` or `npm run start` to include the socket endpoint. A reverse proxy must pass WebSocket upgrades and preserve the public Host header on `/live-proctor/`.

## Development verification

- The 30-file web suite passed all 271 tests. Its live-stream integration test used PostgreSQL, a real WebSocket, and the application's authorization and history handlers.
- Lint, the production build, and the workspace lockfile installation dry run passed.
- The locally built production server delivered all 20 sequential test events. Time from the start of the candidate's event submission request to WebSocket receipt was 3.9 ms at p50, 8.5 ms at p95, and 13.8 ms maximum. The same check rejected a student, a cross-institution teacher, and a different origin. The history endpoint included an event submitted while the receiver was disconnected.
- Chromium displayed a newly submitted head-tilt observation on the open dashboard without a page reload.
- These timings are from one local receiver using generated events. The real 100-candidate lab acceptance run remains scheduled for v0.5.6.
