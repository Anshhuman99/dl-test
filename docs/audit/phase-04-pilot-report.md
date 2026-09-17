# DI Test v0.2 — Phase 4: Controlled Pilot Test Report

**Date:** 2026-09-18  
**Scope:** Institutional Laboratory Simulation, Candidate Roster, Seating Allocations, Failure Injections (Network Failure, Timer Expiration), Invigilator Interventions, and Psychometrics.  
**Deliverable:** Pilot Test Report.

---

## 1. Executive Summary

A full-scale controlled pilot simulation was executed to test the DI Test v0.2 platform within a simulated computer laboratory environment (`Pinnacle Engineering College - Pilot Lab`, Computer Lab 1). 

Five synthetic student candidates were provisioned, assigned to specific workstations (`WS-01` through `WS-05`), enrolled with biometric baseline face profiles, and subjected to a 10-question Systems Engineering examination (50 total marks, 40% pass threshold, negative marking enabled).

The pilot evaluated 5 distinct examination operational scenarios:
1. Standard top-tier performance (100% score).
2. Standard average performance with incorrect options and negative penalty deductions.
3. Mid-exam laboratory network interruption with offline client buffering and automatic recovery flush upon reconnection.
4. Candidate abandoning workstation resulting in server-authoritative timer expiry and automatic partial-attempt submission.
5. Candidate triggering security alerts (`TAB_BLUR`), receiving invigilator review, biometric verification, and a +10 minute time extension.

---

## 2. Pilot Institution Configuration

- **Institution:** Pinnacle Engineering College (Pilot Lab)
- **Computer Lab:** Computer Lab 1 (5 Dedicated Workstations)
  - `WS-01` (`192.168.1.101`)
  - `WS-02` (`192.168.1.102`)
  - `WS-03` (`192.168.1.103`)
  - `WS-04` (`192.168.1.104`)
  - `WS-05` (`192.168.1.105`)
- **Examination:** Pinnacle Systems Engineering Pilot Diagnostic
  - Questions: 10 MCQs (Operating Systems, Databases, Algorithms, Networking, Security)
  - Duration: 45 Minutes
  - Total Marks: 50
  - Negative Marking: -1 per incorrect option
  - Passing Standard: 40% (20 marks)

---

## 3. Simulation Results & Candidate Breakdown

| Station | Candidate | Scenario | Score | Result | Integrity | Status & Findings |
|---|---|---|---|---|---|---|
| **WS-01** | Aarav Mehta | Top Performer | **50 / 50** (100%) | **PASS** | 100% | Flawless completion; zero violations. |
| **WS-02** | Diya Patel | Standard Candidate | **26 / 50** (52%) | **PASS** | 100% | 6 correct (30 marks) - 4 incorrect (-4 penalty) = 26 marks. Scoring math verified. |
| **WS-03** | Rohan Verma | Network Failure & Reconnection | **44 / 50** (88%) | **PASS** | 100% | 4 answers buffered in local queue during offline state; 100% restored upon reconnection. Zero data loss. |
| **WS-04** | Ananya Iyer | Incomplete Attempt & Timer Expiry | **15 / 50** (30%) | **FAIL** | 100% | Candidate answered Q1-Q3 and ceased. Server authoritative timer expired and executed automatic submission. Score preserved. |
| **WS-05** | Vikram Singh | Invigilator Controls & Extensions | **32 / 50** (64%) | **PASS** | 95% | `TAB_BLUR` incident recorded. Biometric snapshot verified (100% MATCH). Invigilator granted +10m time extension; candidate finished and submitted. |

---

## 4. Aggregate Psychometrics & Examination Diagnostics

```text
===============================================================
Total Candidates Enrolled:     5
Submissions Received:          5 / 5 (100% Completion Rate)
Pass Rate:                     80.0% (4 / 5 candidates passed)
Average Score:                 33.4 / 50 (66.8%)
Median Score:                  32.0 / 50
Standard Deviation:            12.52
Highest Score:                 50 / 50
Lowest Score:                  15 / 50
Security Incidents Logged:     1 (TAB_BLUR)
Workstation Coverage:          100% (5/5 seated in Lab 1)
Biometric Verifications:       100% Match
===============================================================
```

---

## 5. Incidents and Defect Observations

1. **Network Drop Recovery:** Workstation `WS-03` successfully verified that client-side queuing retained all answers during offline conditions without user interruption.
2. **Server-Authoritative Auto-Submit:** Workstation `WS-04` confirmed that candidates abandoning workstations cannot leave attempts permanently stranded in `IN_PROGRESS`.
3. **Invigilator Control Responsiveness:** Workstation `WS-05` confirmed that time extension immediately reflected on the server `expires_at` without resetting attempt progress.

---

## Conclusion
Phase 4 Controlled Pilot succeeded across all test parameters. The system is verified for pilot deployment in institutional computer laboratories.
