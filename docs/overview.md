# Project Overview & Data-Source Specification

## 1. Domain & System Purpose
`k12-student-records` is a K–12 Student Information System (SIS) and early-warning analytics platform built for **Oakridge Unified School District** (synthetic district, `SY2025-2026`). It serves three core user personas:
- **Counselors** monitoring chronic absenteeism, mid-semester grade drops, and natural-language caseload queries.
- **School & District Administrators** auditing section-level grading equity after controlling for incoming student preparation.
- **Teachers** inspecting active section rosters, longitudinal marking-period grades, and 30-day attendance rates.

## 2. Technology Stack & OneRoster 1.2 Alignment
| Layer | Technology | Role in Architecture |
|---|---|---|
| Relational Database | **PostgreSQL 17 + `pgvector`** (`pgvector/pgvector:pg17`) | Core 3NF storage, constraint enforcement, window/OLS analytics, HNSW vector index, and read-only `nlq_reader` role |
| Schema & Migrations | **Drizzle ORM + `drizzle-kit`** (`src/db/schema.ts`, `drizzle/`) | Type-safe schema definition, SQL migration generation, and Next.js integration |
| Web Application | **Next.js 15 App Router + TypeScript + Tailwind CSS** | Counselor, administrator, and teacher screens plus read-only NL-to-SQL API |
| Data Synthesis & ML | **Python 3.12 (`Faker`, `NumPy`, `scikit-learn`, `psycopg`)** | Deterministic synthetic data seeding, temporal logistic regression risk scoring, and automated verification |

**OneRoster 1.2 Reference Note:** The core entity structure is modeled after **1EdTech / IMS Global OneRoster 1.2** core concepts (`orgs`, `academic_sessions`, `users`, `courses`, `sections` [OneRoster Classes], `enrollments`, and `grade_snapshots` [OneRoster Results]). OneRoster 1.2 serves purely as a relational design reference; this project makes **no claim of full OneRoster API/REST certification**.

## 3. Synthetic Data Source & Generation Model
All data in the database is **100% synthetic** and deterministically reproducible via `python/seed.py --reset --seed 333`.

### District Population (1,575 Users)
- **Schools (2)** under `ORG-DIST-01` (Oakridge Unified School District):
  - `ORG-K8-01` (**Oakridge K-8 Academy**): **700 students** across Grades K–8 (`0..8`: 76 Kindergarteners, 78 per grade in Grades 1–8), 2 counselors, 28 teachers.
  - `ORG-HS-01` (**Oakridge High School**): **800 students** across Grades 9–12 (200 per grade, including **200 10th graders**), 4 counselors, 38 teachers.
  - **3 administrators** (`ORG-DIST-01`, `ORG-K8-01`, `ORG-HS-01`).
- **Courses & Sections:** 28 district-catalog courses (`courses.org_id = 'ORG-DIST-01'`), including cross-school `DIST-ALG1` (Algebra I offered at both K-8 Grade 8 and HS Grade 9), instantiated into **243 active Fall sections** (`sections`), **7,852 enrollments**, **83,961 daily attendance records**, and **22,774 marking-period grade snapshots**.

### Hidden Student-Level Latent Factor + Independent Noise
For the 1,493 generated synthetic students (plus 7 hand-crafted edge-case sentinels = 1,500 total), `python/seed.py` samples a student-level latent engagement factor $z_i \sim \mathcal{N}(0, 1)$ and combines it with independent Gaussian noise and behavioral shocks:
- `prior_year_gpa` (for Grades 1–12; `NULL` for Kindergarten) correlates noisily with $z_i$ ($\sigma = 0.35$).
- Daily attendance probabilities depend on $z_i$ plus student-level attendance noise ($\sigma = 0.55$ in log-odds), plus two realistic behavioral sub-cohorts:
  1. **Mid-semester slump cohort** (~12% overall, higher probability when $z_i < -0.5$): relatively normal early fall followed by increased absences after Oct 16 and 6.2–11.5 point drops across 2–4 courses at MP3.
  2. **September-only absence dip** (~11% of 10th graders): temporary September attendance disruption (6+ absences) while maintaining passing grades ($\ge 60.0$) across all courses.
- Course numeric scores depend on $z_i$, independent academic noise ($\sigma = 5.2$), per-period assessment noise ($\sigma = 2.6\text{--}4.2$), and section-level grading offsets $\tau_s \in [-5.0, +5.2]$ paired with mild incoming-GPA section clustering on multi-section courses (`HS-ALG2`, `HS-ENG10`, `HS-CHEM`, `K8-MATH8`).
- Because of independent noise, observed attendance and average current grades exhibit an **imperfect empirical correlation** ($r \approx 0.52\text{--}0.59$ across grade bands).

> **Strict Separation of Hidden Truth:** The latent factor $z_i$ is **never persisted in PostgreSQL**. It is written solely to the gitignored local file `python/output/latent_eval_truth.json` for optional post-hoc diagnostic evaluation (`python/evaluate_risk_model.py`) and is strictly inaccessible to `run_risk_scoring.py`, SQL views, and the web application.

## 4. Documented School Year & Demo Reference Date
To guarantee that both **"September"** and **"last 30 days"** queries remain deterministic and meaningful whenever the repository is graded or demoed:
- **School Year & Fall Term:** `SY2025-2026`, `TERM-2025-FALL` (`2025-08-25` to `2025-12-19`).
- **Documented Reference Date (`demo_as_of_date`):** **`2025-11-14`**, stored in `district_config` and read via SQL function `demo_as_of_date()` (never `CURRENT_DATE`).
- **Non-Instructional Weekdays (Fall through Nov 14):** `2025-09-01` (Labor Day), `2025-10-13` (Indigenous Peoples' Day), `2025-10-24` (Q1 Teacher Workday), `2025-11-11` (Veterans Day), plus Thanksgiving Break (`2025-11-26`–`2025-11-28`).
- **Marking Periods (3 checkpoints by `2025-11-14`):**
  - `MP1-2025` (`period_order = 1`): `2025-08-25` – `2025-09-19`
  - `MP2-2025` (`period_order = 2`): `2025-09-22` – `2025-10-17`
  - `MP3-2025` (`period_order = 3`): `2025-10-20` – `2025-11-14`

## 5. Locked Operational Definitions
These exact definitions are shared identically across `db/sql/002_views_and_roles.sql`, `sql/queries/*.sql`, `python/run_risk_scoring.py`, `src/lib/nlq/`, and the Next.js UI:

| Metric / Rule | Exact Definition |
|---|---|
| **Last 30 Days Window** | Inclusive 30 calendar days `[demo_as_of_date - 29 days, demo_as_of_date]` = **`2025-10-16` through `2025-11-14`**, intersecting `school_calendar.is_instructional = TRUE` (**20 instructional days** for full-term students; fewer for mid-term transfers). |
| **September 2025 Window** | Instructional days in `[2025-09-01, 2025-09-30]` = **21 instructional days** (Labor Day `2025-09-01` excluded). |
| **Daily Attendance & Rate** | One record per `(student_id, attendance_date)` — avoids multi-section double-counting. Attended = `status IN ('present', 'tardy')`. Missed = `status IN ('absent_excused', 'absent_unexcused')`. Rate = `attended_days / NULLIF(recorded_instructional_days_in_window, 0)`. |
| **Scenario 1 Qualification** | `attendance_rate_30d < 0.85` (strictly `< 85.0%`) **AND** `declining_courses >= 2`. |
| **Course Grade & Passing** | `numeric_score` (`0.00..100.00`). Letter derived via `score_to_letter()`: `A >= 90`, `B >= 80`, `C >= 70`, `D >= 60`, `F < 60`. Passing a course = latest recorded `numeric_score >= 60.00`. |
| **Passing Everything (Scenario 3)** | Student has `>= 1` `active` enrollment, **every** active enrollment has a recorded grade snapshot (zero incomplete courses), and **every** active enrollment's latest `numeric_score >= 60.00`. |
| **Declining Course** | On an `active` enrollment with `>= 2` snapshots (`MP1..MP3`), `(latest_score - previous_score) <= -5.00`. Dropped enrollments and courses with `< 2` snapshots are excluded (`NULL` delta). |
| **Scenario 2 Incoming Adjustment** | Course-level OLS via `REGR_SLOPE(numeric_score, prior_year_gpa)` and `REGR_INTERCEPT(...)`: `expected_mean_score = intercept + slope * section_mean_gpa`, `adjusted_residual = mean_raw_score - expected_mean_score`. Incoming bands via `gpa_to_incoming_band()`: `Low` (`< 2.50`), `Medium` (`2.50–3.29`), `High` (`>= 3.30`). |
| **Scenario 3 September Absences** | `sept_missed_days > 5` (strictly more than 5 missed instructional days in September 2025; excused + unexcused). |

## 6. Deterministic Edge-Case Sentinels (10th Graders, `ORG-HS-01`)
Seven sentinel students are deterministically seeded for exact manual verification of boundaries, denominators, joins, and incomplete records:
- **`STU-EDGE-001` (Maya Alvarez):** `16/20 = 80.0%` 30d attendance, `2` declining courses (`-7.0`, `-6.0`) → **IN Scenario 1**.
- **`STU-EDGE-002` (Devon Brooks):** `17/20 = 85.0%` exact boundary attendance, `3` declining courses → **EXCLUDED from Scenario 1** (`< 0.85` check).
- **`STU-EDGE-003` (Priya Patel):** `6` September absences (`> 5`), all 6 active courses passing (`>= 68.50`) → **IN Scenario 3**.
- **`STU-EDGE-004` (Lucas Meyer):** `5` September absences (not `> 5`), all 6 active courses passing → **EXCLUDED from Scenario 3**.
- **`STU-EDGE-005` (Sofia Morales):** Dropped `HS-ALG2-01` on `2025-10-03`, enrolled in `HS-ALG2-03` on `2025-10-06`; single-counted `16/20 = 80.0%` attendance; `2` active declining courses; failing `HS-CHEM` (`58.00`); `7` Sept absences → **IN Scenario 1**, **EXCLUDED from Scenario 3**.
- **`STU-EDGE-006` (Noah Kim):** Mid-term transfer enrolled `2025-10-21` (`13/17 = 76.47%` attendance); MP3-only grades in 4 courses and 0 snapshots in 2 courses → **EXCLUDED from Scenario 1** (`< 2` snapshots), **EXCLUDED from Scenario 3**, surfaced in Incomplete Audit.
- **`STU-EDGE-007` (Hannah Okafor):** `6` September absences, 5 active courses passing, 1 active course (`HS-CHEM`) with 0 snapshots → **EXCLUDED from Scenario 3** under strict passing rule, surfaced in Incomplete Audit.
