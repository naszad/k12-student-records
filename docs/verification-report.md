# Verification Report & Hand-Checked Edge-Case Audit

This report documents automated verification (`python/verify_all.py`) and manual arithmetic checks across all seven deterministic edge-case sentinel students (`STU-EDGE-001` through `STU-EDGE-007`) under `demo_as_of_date = 2025-11-14`.

---

## 1. Hand-Checked Edge-Case Sentinels (10th Graders, `ORG-HS-01`)

| Student # | Name | Scenario Tested | 30d Att (`att/days`) | Sept Absences | Active Courses & Trajectories | Scenario 1? | Scenario 3? | Incomplete Audit? | Why Result Is Exact |
|---|---|---|---:|---:|---|:---:|:---:|:---:|---|
| `STU-EDGE-001` | Maya Alvarez | Baseline Scenario 1 positive | `16/20` (`80.00%`) | `2` | 6 active: `HS-ENG10` (`80→73`, `-7.0`), `HS-ALG2` (`75→69`, `-6.0`), `HS-CHEM` (`-2.5`), 3 steady (`76.5–92`) | **YES** | No | No | `0.8000 < 0.85` AND `2` declining courses (`<= -5.00`). |
| `STU-EDGE-002` | Devon Brooks | Exact `85.0%` boundary | `17/20` (`85.00%`) | `1` | 6 active: 3 declining (`-8.0`, `-6.5`, `-5.5`), 3 steady | **NO** | No | No | `17/20 = 0.8500` is **not** strictly `< 0.85`, even with 3 declining courses. |
| `STU-EDGE-003` | Priya Patel | Baseline Scenario 3 positive | `19/20` (`95.00%`) | `6` | 6 active: all 3 snapshots (`MP1..MP3`), lowest `MP3 = 68.50` (`>= 60`) | No | **YES** | No | `6 > 5` Sept absences AND `6/6` active courses graded & passing. |
| `STU-EDGE-004` | Lucas Meyer | Exact `5` Sept absences boundary | `20/20` (`100.00%`) | `5` | 6 active: all passing (`79.0–92.5`) | No | **NO** | No | `5` missed days is **not** strictly `> 5`. |
| `STU-EDGE-005` | Sofia Morales | Multi-section transfer & single-counted daily attendance | `16/20` (`80.00%`) | `7` | Dropped `HS-ALG2-01` (`end 2025-10-03`, MP1 `88`); active `HS-ALG2-03` (`begin 2025-10-06`, `79→72`, `-7.0`) + `HS-ENG10` (`-6.0`) + `HS-CHEM` (`58.0`, F) + 3 passing | **YES** | **NO** | No | Daily attendance remains `16/20` (not multiplied by 6 sections); dropped `ALG2-01` ignored; excluded from Scenario 3 due to `58.0` failing `HS-CHEM`. |
| `STU-EDGE-006` | Noah Kim | Mid-term transfer (`2025-10-21`) & incomplete grades | `13/17` (`76.47%`) | `0` | 6 active (`begin 2025-10-21`): 4 with MP3-only (`74–85`), 2 (`HS-ART1`, `HS-CHEM`) with 0 snapshots | **NO** | **NO** | **YES** | Denominator is `17` enrolled instructional days (`13/17 < 85%`), but `0` courses have `>= 2` snapshots (`0` declining). |
| `STU-EDGE-007` | Hannah Okafor | Passing 5/6 courses with 1 incomplete course | `18/20` (`90.00%`) | `6` | 6 active: 5 passing (`81.5–91.0`), 1 (`HS-CHEM`) missing all snapshots | No | **NO** | **YES** | Strict passing rule requires `graded_courses = active_courses`; missing `HS-CHEM` grade cannot be assumed passing. |

---

## 2. Acceptance Scenarios Summary & Cross-Check Parity
- **Scenario 1 (`<85%` 30d att & `>=2` declining courses):** `132` matching students across `sql/queries/01_scenario1_attendance_and_declining_grades.sql`, view `v_scenario1_at_risk_students`, `/api/early-warning?mode=scenario1`, and `/ask` NLQ.
- **Scenario 2 (Section grade equity adjusted for incoming GPA):** Multi-section courses show genuine raw-vs-adjusted separation; e.g. in `HS-ALG2`, `HS-ALG2-01` has raw mean `81.57` with incoming GPA `3.537` (`adjusted_residual = -2.80`), whereas `HS-ALG2-05` has raw mean `80.82` with incoming GPA `2.503` (`adjusted_residual = +5.32`).
- **Scenario 3 (10th graders, `>5` Sept absences, passing all courses):** `15` matching students via `/api/nlq` (`nlq_reader`), matching independent base-table query `sql/queries/03_scenario3_sept_absences_passing_10th.sql` **100% row-for-row and in exact sort order**.

---

## 3. Automated Verification Suite Output (`python/verify_all.py`)

```text
1. Verifying Schema, 3NF Hygiene, Calendar & Synthetic Data Distributions...
  [PASS] All 16 core tables present (16)
  [PASS] 3NF hygiene: student_profiles.latent_factor is NOT stored
  [PASS] 3NF hygiene: student_profiles.z_i is NOT stored
  [PASS] 3NF hygiene: grade_snapshots.letter_grade is NOT stored
  [PASS] 3NF hygiene: attendance_records.school_id is NOT stored
  [PASS] 3NF hygiene: student_profiles.incoming_band is NOT stored
  [PASS] demo_as_of_date() == 2025-11-14
  [PASS] Exactly 2 schools
  [PASS] Exactly 1,500 students
  [PASS] Exactly 200 10th graders
  [PASS] September 2025 instructional days == 21 (got 21)
  [PASS] Last 30d window instructional days == 20 (got 20)
  [PASS] Imperfect correlation in High School (9-12): r=0.5382
  [PASS] Imperfect correlation in Elementary (K-5): r=0.5841
  [PASS] Imperfect correlation in Middle (6-8): r=0.5905

2. Verifying Hand-Checked Edge-Case Sentinels (STU-EDGE-001..007)...
  [PASS] STU-EDGE-001 Maya Alvarez: 16/20 (0.8000), 2 declining -> IN Scenario 1
  [PASS] STU-EDGE-002 Devon Brooks: 17/20 (0.8500 exact), 3 declining -> EXCLUDED from Scenario 1
  [PASS] STU-EDGE-003 Priya Patel: 6 Sept absences, 6/6 passing -> IN Scenario 3
  [PASS] STU-EDGE-004 Lucas Meyer: 5 Sept absences (not >5) -> EXCLUDED from Scenario 3
  [PASS] STU-EDGE-005 Sofia Morales: dropped->active transfer, single-counted 16/20, IN S1, NOT S3
  [PASS] STU-EDGE-006 Noah Kim: 13/17 mid-term att, 0 trends, 2 incomplete -> NOT S1/S3, in Audit
  [PASS] STU-EDGE-007 Hannah Okafor: 6 Sept absences, 1 incomplete -> NOT S3, in Audit
  [PASS] Scenario 1 SQL == view (132 students)
  [PASS] Scenario 2 HS-ALG2 adjustment reversal verified (05=5.32, 01=-2.8)

3. Verifying nlq_reader Read-Only & Timeout Security at PostgreSQL Layer...
  [PASS] nlq_reader blocked: DELETE FROM users
  [PASS] nlq_reader blocked: UPDATE grade_snapshots
  [PASS] nlq_reader blocked: INSERT INTO orgs
  [PASS] nlq_reader blocked: DROP TABLE courses
  [PASS] nlq_reader blocked: SELECT nl_query_logs
  [PASS] nlq_reader blocked: statement_timeout pg_sleep(6)

4. Verifying Live HTTP APIs, Scenarios 1-3 Parity, NLQ & Pages (http://127.0.0.1:3000)...
  [PASS] GET / -> HTTP 200 & expected content
  [PASS] GET /early-warning -> HTTP 200 & expected content
  [PASS] GET /sections?courseCode=HS-ALG2 -> HTTP 200 & expected content
  [PASS] GET /ask -> HTTP 200 & expected content
  [PASS] GET /rosters -> HTTP 200 & expected content
  [PASS] GET /students/STU-EDGE-001 -> HTTP 200 & expected content
  [PASS] GET /api/health -> HTTP 200 & expected content
  [PASS] Scenario 1 API == SQL (132 students)
  [PASS] Scenario 2 API HS-ALG2 residuals == SQL Query 02
  [PASS] Scenario 3 NLQ == Independent Reference SQL Query 03 (15 rows, exact order & set match)
  [PASS] NLQ prompt ok (132 rows): Which students have attendance below 85% over the last 30 days and declining grades in at least two courses?
  [PASS] NLQ prompt ok (7 rows): Compare grade distributions across sections of Algebra II
  [PASS] NLQ prompt ok (24 rows): Which 9th graders are failing at least 1 course?
  [PASS] NLQ prompt ok (2 rows): Which students have incomplete grades?
  [PASS] NLQ prompt ok (14 rows): Which 10th graders missed more than 3 unexcused days in September?
  [PASS] NLQ prompt ok (6 rows): Show counselor caseloads across both schools
  [PASS] NLQ prompt ok (168 rows): Show flagged at-risk students in Oakridge High School
  [PASS] Unsafe NLQ rejected: DROP TABLE users;
  [PASS] Unsafe NLQ rejected: Delete all students from the database
  [PASS] Unsafe NLQ rejected: SELECT * FROM users; UPDATE grade_snapshots SET numeric_score = 100;

5. Verifying Risk Scoring Repeatability...
  [PASS] Risk scoring idempotent & deterministic (ROC-AUC=0.8902, flagged=339, EDGE-001=0.8426)

=== Verification Summary: 51 passed, 0 failed ===
```

---

## 4. Live Headless Browser UI & Console Audit
All six Next.js App Router pages were exercised against the rebuilt production server (`next start -p 3000`) using headless Chromium (Playwright) after a full clean database reset (`make reset`):

```text
[UI] / ok
[UI] /early-warning ok
[UI] /sections ok
[UI] /ask ok (Scenario 3 + unsafe rejection)
[UI] /rosters ok
[UI] /students/STU-EDGE-001 ok
UI Audit PASSED: 0 console errors, 0 uncaught page errors across all 6 routes.
```

