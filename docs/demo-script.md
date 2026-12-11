# Reproducible 5–10 Minute Presentation Demo Script

This script walks through the live `k12-student-records` system in **7–9 minutes**, covering clean setup/reset, the 3NF schema, all three acceptance scenarios, and one technically interesting design decision.

---

## 0. Clean Startup & Reset Commands (Pre-Demo or Live Check)
Run from the repository root (`/path/to/k12-student-records`):

```bash
# Clean wipe & deterministic rebuild from scratch (Docker Postgres 17 + pgvector, Drizzle migrations, 1,500-student seed, scikit-learn scoring)
make reset

# Verify all 7 edge-case sentinels, Scenario 1-3 parity, and nlq_reader security
# (builds if needed and starts/stops a temporary local Next.js server when port 3000 is idle)
make verify
```

To leave the Next.js server running interactively for the screen recording:
```bash
npm run dev
# Open http://localhost:3000
```

---

## 1. District Overview & Locked Operational Definitions (0:00 – 1:30)
- **Screen:** `http://localhost:3000`
- **Talking Points:**
  - Oakridge Unified School District (`SY2025-2026`) models **2 schools** (`Oakridge K-8 Academy` = 700 students, `Oakridge High School` = 800 students; **1,500 students total**, 200 10th graders) using OneRoster 1.2 concepts (`orgs`, `academic_sessions`, `users`, `courses`, `sections`, `enrollments`).
  - Point out the top-right badge: **`As-Of Date: 2025-11-14`**, stored in `district_config` and read via `demo_as_of_date()`, ensuring both September (`2025-09-01`..`30`, 21 days) and "last 30 days" (`2025-10-16`..`2025-11-14`, 20 days) remain reproducible forever.
  - Briefly highlight the Operational Definitions panel at the bottom of `/`: how attendance is counted once per day, what counts as a 5-point decline, and what "passing everything" requires.

---

## 2. Schema, ERD & 3NF Design Tour (1:30 – 3:00)
- **Visuals:** [`docs/erd.md`](./erd.md) and [`docs/normalization.md`](./normalization.md) (or `src/db/schema.ts`).
- **Talking Points:**
  - Show how `enrollments` resolves the M:N relationship between `users` (both `teacher` and `student` roles) and `sections`, enforced by partial unique indexes (`uq_enrollments_active_user_section` and `uq_enrollments_primary_teacher`).
  - Point out two 3NF discipline choices:
    1. `grade_snapshots` stores only `numeric_score` (`letter_grade` is derived via `score_to_letter()`).
    2. `attendance_records` is keyed on `(student_id, attendance_date)` referencing `school_calendar` with **no `school_id` column**, preventing partial dependencies and multi-section attendance double-counting.

---

## 3. Acceptance Scenario 1 & Explainable Early-Warning Analytics (3:00 – 4:45)
- **Screen:** `http://localhost:3000/early-warning`
- **Talking Points:**
  - View the **Scenario 1 Strict Rule** tab: students with `< 85.0%` 30-day attendance AND `>= 2` active declining courses (`<= -5.00` pts).
  - Click **"Why flagged?"** on **Maya Alvarez (`STU-EDGE-001`)** to show exact numerator/denominator (`16/20 = 80.0%`), her 2 declining courses (`HS-ENG10 80.0→73.0`, `HS-ALG2 75.0→69.0`), and the additive log-odds factor explanations from `student_risk_factors`.
  - Click into **`/students/STU-EDGE-001`** to show her full profile plus **Top 5 Behaviorally Similar Students** retrieved via `pgvector` HNSW cosine distance (`<=>`) over 6-D standardized behavioral embeddings.
  - Mention the boundary check: **`STU-EDGE-002` (Devon Brooks)** has `17/20 = 85.0%` exact attendance and 3 declining courses, and is **correctly excluded** by strict `< 0.85`.
  - Switch briefly to **Sofia Morales (`STU-EDGE-005`)** (`/students/STU-EDGE-005`) to show her dropped `HS-ALG2-01` enrollment (`end_date = 2025-10-03`) vs. active `HS-ALG2-03` enrollment (`begin_date = 2025-10-06`) and single-counted `16/20` daily attendance.

---

## 4. Acceptance Scenario 2: Section Equity Adjusted for Incoming Performance (4:45 – 6:15)
- **Screen:** `http://localhost:3000/sections?courseCode=HS-ALG2`
- **Talking Points:**
  - Compare `HS-ALG2-01` vs. `HS-ALG2-05`:
    - `HS-ALG2-01` has a **higher raw mean** (`81.57`), yet its students entered with a `3.537` average prior GPA (expected `84.37`) → **adjusted residual `-2.80`**.
    - `HS-ALG2-05` has a slightly lower raw mean (`80.82`), yet its students entered with a `2.503` average prior GPA (expected `75.50`) → **adjusted residual `+5.32`**!
  - Scroll down to the **Stratified Incoming Performance Bands (`Low`, `Medium`, `High`)** table confirming the pattern holds within comparable GPA tiers.

---

## 5. Acceptance Scenario 3: Plain-English Counselor Query Trace (6:15 – 8:00)
- **Screen:** `http://localhost:3000/ask`
- **Action:** Click or submit the exact Scenario 3 question:
  > *"Which 10th graders missed more than five days in September but are passing everything?"*
- **Walk Through All Three Panels:**
  1. **Interpreted Question & Applied Definitions:** Shows how the compositional parser mapped `"10th graders"` → `grade_level = 10`, `"more than five days in September"` → `sept_missed_days > 5`, and `"passing everything"` → `>= 1` active course, `0` incomplete courses, `MIN(latest_score) >= 60.00`.
  2. **Generated Read-Only SQL:** Point out the exact query, bounded by `LIMIT 200`, running inside `BEGIN TRANSACTION READ ONLY` with `statement_timeout = 5000ms` under PostgreSQL role **`nlq_reader`**.
  3. **Verified Results:** Shows the 15 matching 10th graders (including `STU-EDGE-003` Priya Patel with 6 absences, while excluding `STU-EDGE-004` Lucas Meyer with 5 absences and `STU-EDGE-007` Hannah Okafor who has 1 incomplete grade).
- **Security Demonstration (optional live click):** Type `"DROP TABLE users;"` and click Run → show it is immediately rejected before touching the database and logged in `nl_query_logs`.

---

## 6. Technically Interesting Decision & Verification Wrap-Up (8:00 – 9:30)
- **Topic:** **Temporal Separation of Early-Warning Training + Read-Only NLQ Defense-in-Depth.**
  - Explain why `python/run_risk_scoring.py` trains strictly on early-semester features (`<= 2025-10-17` / MP1–MP2) predicting MP3 academic distress (`CV ROC-AUC = 0.8902`), never reads the hidden synthetic latent factor `z_i`, and separates ML scoring from SQL rule queries.
  - Explain why NL-to-SQL uses **defense in depth**: compositional parsing + `sql-guard.ts` allowlisting/wrapping (`LIMIT 200`) + PostgreSQL role `nlq_reader` with `default_transaction_read_only = on`, zero write/DDL grants, and no access to `nl_query_logs`.
- **Closing:** Point to [`docs/verification-report.md`](./verification-report.md) and [`docs/sql-queries-and-results.md`](./sql-queries-and-results.md) showing full automated verification and captured query evidence.
