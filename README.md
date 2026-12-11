# K–12 Student Records & Early-Warning Analytics (`k12-student-records`)

**CS333 Database Systems Project** — A reproducible K–12 Student Information System (SIS) for **Oakridge Unified School District** (`SY2025-2026`, 2 schools, 1,500 synthetic students) modeled on **OneRoster 1.2** relational concepts and built with **PostgreSQL 17 (`pgvector`)**, **Drizzle ORM**, **Next.js 15 App Router**, and **Python 3.12 (`Faker`, `NumPy`, `scikit-learn`)**.

> **OneRoster 1.2 Disclaimer:** OneRoster 1.2 is used strictly as a conceptual schema reference (`orgs`, `academic_sessions`, `users`, `courses`, `sections`, `enrollments`, `grade_snapshots`). This repository makes no claim of official 1EdTech OneRoster API certification.

---

## Quick Start (Clean Checkout)

### Prerequisites
- Docker & Docker Compose (`pgvector/pgvector:pg17`)
- Node.js 22+ & npm
- Python 3.12+ (`venv`)

### One-Command Setup & Seed (Windows, macOS & Linux)
Both `make` and `npm run` execute the cross-platform runner (`scripts/cli.mjs`), so Windows users can use either PowerShell / Command Prompt (`npm run setup` or `make setup`) without needing Bash:

```bash
make setup
# or without GNU Make:
npm run setup
```
This automatically:
1. Copies `.env.example` to `.env` (if absent).
2. Installs Node.js dependencies (`npm install`) and Python dependencies into `.venv` (`python/requirements.txt`).
3. Boots PostgreSQL 17 + `pgvector` on port `5432` via `docker compose up -d db`.
4. Applies `db/sql/001_bootstrap.sql`, Drizzle migrations (`drizzle/0000_busy_quasar.sql`), and `db/sql/002_views_and_roles.sql` (views, helper functions, partial unique indexes, HNSW vector index, and restricted `nlq_reader` role).
5. Deterministically seeds 1,500 students, 243 sections, 7,852 enrollments, 83,961 attendance records, and 22,774 grade snapshots (`python/seed.py --reset --seed 333`).
6. Runs the longitudinal early-warning scoring job (`python/run_risk_scoring.py`) and writes `pgvector` behavioral embeddings and additive factor explanations.

### Launch the Web Application
```bash
npm run dev
# Visit http://localhost:3000
```

### Reset, Verify & Capture Evidence
```bash
# Full clean wipe + re-seed + re-score (or: npm run reset)
make reset

# Run end-to-end verification (51 checks; automatically launches & cleans up a local Next.js server if port 3000 is idle)
# (or: npm run verify)
make verify

# Optional: run database & nlq_reader security checks only (or: npm run verify:db)
make verify-db

# Re-generate docs/sql-queries-and-results.md from live DB execution (or: npm run capture-sql)
make capture-sql

# Evaluate the early-warning model & post-hoc synthetic diagnostics (or: npm run eval)
make eval
```

---

## Acceptance Scenarios Implemented

| Scenario | Question | Operational Rule | Where to Inspect |
|---|---|---|---|
| **Scenario 1** | Which students have attendance below 85% over the last 30 days and declining grades in at least two courses? | Last 30 calendar days (`2025-10-16`..`2025-11-14`, 20 instructional days), `attendance_rate_30d < 0.85`, and `>= 2` active courses with `(latest - previous) <= -5.00` pts. | `/early-warning` · [`01_scenario1...sql`](sql/queries/01_scenario1_attendance_and_declining_grades.sql) |
| **Scenario 2** | How do grade distributions differ across sections of the same course after accounting for students' incoming performance? | Course-level OLS (`REGR_SLOPE`/`REGR_INTERCEPT` of latest `numeric_score` on `prior_year_gpa`) + adjusted residual (`raw - expected`) + Low/Medium/High GPA stratification. | `/sections?courseCode=HS-ALG2` · [`02_scenario2...sql`](sql/queries/02_scenario2_section_grade_distributions_adjusted.sql) |
| **Scenario 3** | Which 10th graders missed more than five days in September but are passing everything? | `grade_level = 10`, `sept_missed_days > 5` (`2025-09-01`..`30`), `>= 1` active course, **0 incomplete courses**, and all latest scores `>= 60.00`. Executed as read-only `nlq_reader`. | `/ask` · [`03_scenario3...sql`](sql/queries/03_scenario3_sept_absences_passing_10th.sql) |

---

## Optional External LLM Service for NL-to-SQL
By default, `/ask` uses a **built-in deterministic compositional NL-to-SQL compiler** (`src/lib/nlq/interpreter.ts` + `src/lib/nlq/sql-generator.ts`) requiring **zero external API keys**. To enable optional external LLM SQL translation (while preserving identical `sql-guard.ts` validation, `LIMIT 200` bounding, and PostgreSQL `nlq_reader` read-only enforcement), configure `.env`:

```env
LLM_PROVIDER=openai          # or: gemini
OPENAI_API_KEY=sk-...        # or GEMINI_API_KEY=...
OPENAI_MODEL=gpt-4o-mini     # or GEMINI_MODEL=gemini-2.5-flash
```
If the external provider is unconfigured or errors, the translator falls back cleanly to `local-semantic`. Notice that in production K–12 deployments, sending real student records externally would require district DPA/FERPA compliance; here only database schema metadata and the natural-language question are transmitted.

---

## Project Deliverables & Documentation Index
- **[`docs/overview.md`](docs/overview.md)** — Project overview, OneRoster 1.2 design rationale, synthetic latent-factor data model, school calendar, and locked operational definitions.
- **[`docs/erd.md`](docs/erd.md)** — Full Mermaid Entity-Relationship Diagram (16 tables), cardinality/M:N resolution explanation, and table dictionary.
- **[`docs/normalization.md`](docs/normalization.md)** — Mermaid Functional Dependency diagrams and formal 3NF/BCNF verification for 6 implemented tables plus anti-anomaly design notes.
- **[`docs/sql-queries-and-results.md`](docs/sql-queries-and-results.md)** — 12 varied SQL queries (`sql/queries/01..12.sql`) with questions, exact SQL, execution times, and live captured results.
- **[`docs/extensions-evidence.md`](docs/extensions-evidence.md)** — Technical documentation and captured output for both implemented extensions: (1) Longitudinal Early-Warning Risk Scoring + `pgvector` similarity and (2) Read-Only Plain-English NL-to-SQL.
- **[`docs/verification-report.md`](docs/verification-report.md)** — Automated test evidence (`verify_all.py`) and hand-checked boundary tables for all 7 edge-case sentinel students (`STU-EDGE-001`..`007`).
- **[`docs/demo-script.md`](docs/demo-script.md)** — Reproducible 5–10 minute presentation walkthrough.
