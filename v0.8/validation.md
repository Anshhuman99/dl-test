# v0.8 validation

Run the [adaptive integration suite](../web/src/tests/v08-adaptive.integration.test.ts) against an isolated PostgreSQL database with `npm --prefix web test -- --reporter=verbose src/tests/v08-adaptive.integration.test.ts`. The suite covers published question snapshots, tenant isolation, deadlines, response retries, concurrent starts, response/submission races, exposure reporting and seeded psychometrics.

## Local pilot rehearsal

On November 27, 2026, a local production build processed 100 concurrent synthetic candidate starts. All 100 first responses committed, all 100 identical retries succeeded, and all 100 state reads returned the same next item with exactly one committed answer per attempt. First-response latency was 163 ms at p95 over loopback HTTP. Peak opening exposure was 13%. A separate service-only burst measured 26 ms adaptive p95 and 10 ms fixed p95. These timings describe local synthetic runs.

The production build passed, and the full suite finished with 295 tests passed and 2 skipped. Migration 014 applied and reapplied against isolated PostgreSQL. The browser smoke test covered teacher publishing, candidate refresh and completion, and viewing the ability result and teacher analytics.

## Exposure and measurement tradeoff

The two simulations used a 101-item synthetic bank and the same pre-generated responses for 500 candidates at five ability levels. Minimum length was 8, maximum length 25, and the precision target was a posterior standard deviation of 0.45.

| Measure | Single most informative item | Draw from the top 10 |
|---|---:|---:|
| Peak opening exposure | 100% | 11.4% |
| Peak overall exposure | 100% | 57% |
| Highest RMSE across ability groups | 0.596 | 0.616 |
| Highest absolute bias across ability groups | 0.401 | 0.416 |
| Mean test length | 11.83 | 14.12 |

The top-10 run met the local regression checks of at most 20% peak opening exposure and 80% peak overall exposure, with RMSE below 0.75 and absolute bias below 0.55 in each simulated ability group. Drawing among the highest-information items reduces concentration, while measured exposure still depends on the bank and cohort.

## Institutional pilot gate

The local rehearsal is complete. Institutional validation requires an approved item bank on one calibration scale, an authorized representative cohort, and the institution's acceptance thresholds. Use the institution's reference measure on the same scale to evaluate bias and error. Record peak opening and overall exposure, p95 response latency across the actual candidate network, and the count of candidates who resume successfully after an interrupted response. Approve a cut score separately if the institution needs pass/fail classification.
