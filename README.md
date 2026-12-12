# K–12 Student Records & Early-Warning Analytics (`k12-student-records`)

**CS333 Database Systems Project** — A reproducible K–12 Student Information System (SIS) for **Oakridge Unified School District** (`SY2025-2026`, 2 schools, 1,500 synthetic students) modeled on **OneRoster 1.2** relational concepts and built with **PostgreSQL 17 (`pgvector`)**, **Drizzle ORM**, **Next.js 15 App Router**, and **Python 3.12 (`Faker`, `NumPy`, `scikit-learn`)**.

> **OneRoster 1.2 Disclaimer:** OneRoster 1.2 is used strictly as a conceptual schema reference (`orgs`, `academic_sessions`, `users`, `courses`, `sections`, `enrollments`, `grade_snapshots`). This repository makes no claim of official 1EdTech OneRoster API certification.

---

## Quick Start (Clean Checkout)

Use this setup for the local synthetic course demo. See the [deployment guide](docs/deployment.md) for the production login, restricted database roles, existing checkout migration and release checks.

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
2. Installs locked Node.js dependencies (`npm ci`) and pinned Python dependencies into `.venv` (`python/requirements.txt`).
3. Boots PostgreSQL 17 + `pgvector` on port `5432` via `docker compose up -d db`.
4. Applies `db/sql/001_bootstrap.sql`, Drizzle migrations (`drizzle/0000_busy_quasar.sql` and `drizzle/0001_rag_and_assistant.sql`), and `db/sql/002_views_and_roles.sql` (views, helper functions, partial unique indexes, 6-D behavioral & 64-D RAG HNSW vector indexes, `tsvector` GIN index, and restricted `nlq_reader` role).
5. Seeds an empty database with 1,500 students, 243 sections, 7,852 enrollments, 83,961 attendance records, and 22,774 grade snapshots (seed 333). Existing users cause the seed step to skip. Setup still refreshes the risk model and search index.
6. Runs the longitudinal early-warning scoring job (`python/run_risk_scoring.py`) and writes 6-D `pgvector` behavioral embeddings and additive factor explanations.
7. Builds the deterministic Hybrid RAG knowledge index (`python/build_rag_index.py`), upserting 59 documents across 6 categories into `rag_documents` (`pgvector(64)` HNSW + weighted `tsvector` GIN) and exporting `python/output/rag_embedding_model.json`.

### Launch the Web Application
```bash
npm run dev
# Visit http://localhost:3000
```

### Reset, RAG Index, Verify & Capture Evidence
```bash
# Destructive local reset. Replaces demo records, chats and audit logs. Keeps the Docker volume.
make reset

# Rebuild only the deterministic Hybrid RAG index & embedding model (or: npm run rag:index)
make rag-index

# Use a disposable demo database. Verification adds chat and audit rows and refreshes scores.
npm run lint
npm run typecheck
npm test

# Run end-to-end verification (64 checks; automatically launches & cleans up a local Next.js server if port 3000 is idle)
# (or: npm run verify)
make verify

# Optional: run database, RAG index & nlq_reader security checks only (38 checks; or: npm run verify:db)
make verify-db

# Re-generate docs/sql-queries-and-results.md from live DB execution (or: npm run capture-sql)
make capture-sql

# Evaluate the early-warning model & post-hoc synthetic diagnostics (or: npm run eval)
make eval
```

---

## UI & Persistent Hybrid RAG Assistant Architecture
The web application uses a clean light-mode **EntryPoint-inspired 3-column push layout** (`Geist` + `Geist_Mono` typography, Tailwind CSS, Recharts):
- **Fixed Left Navigation Rail (`240px`, `AppSidebar`):** Oakridge USD header, counselor profile card (`Elena Vance`), locked `As-Of: 2025-11-14` pill, Analytics views (`/` District Overview, `/early-warning` Early Warning, `/sections` Section Equity, `/rosters` Teacher Rosters), Counselor Tools (`AI Assistant` sidebar toggle), and PostgreSQL/`pgvector`/`nlq_reader` status footer.
- **Collapsible Persistent Right-Rail RAG AI Assistant (`420px`, `AssistantSidebar`, shortcut `Cmd/Ctrl+J`):** Toggled from the left sidebar, floating top-right `AI Assistant` trigger, or `Cmd/Ctrl+J` on any page with live page-context awareness (`Student 360`, `Section Equity`, `Early Warning`, `Teacher Rosters`), SSE streaming (`/api/assistant/chat`), multi-turn PostgreSQL thread persistence & per-message feedback (`assistant_chats`, `assistant_messages`, `assistant_message_feedback`), live LLM provider indicator (`Local RAG` vs. `OpenAI · gpt-4o-mini`), and inspectable **Result Preview**, **Similar Behavioral Peers (`pgvector`)**, **Retrieved RAG Sources** (`pgvector` HNSW cosine + `tsvector` GIN RRF), and **Executed SQL (`nlq_reader`)** drawers.

---

## Acceptance Scenarios Implemented

| Scenario | Question | Operational Rule | Where to Inspect |
|---|---|---|---|
| **Scenario 1** | Which students have attendance below 85% over the last 30 days and declining grades in at least two courses? | Last 30 calendar days (`2025-10-16`..`2025-11-14`, 20 instructional days), `attendance_rate_30d < 0.85`, and `>= 2` active courses with `(latest - previous) <= -5.00` pts. | `/early-warning` · [`01_scenario1...sql`](sql/queries/01_scenario1_attendance_and_declining_grades.sql) |
| **Scenario 2** | How do grade distributions differ across sections of the same course after accounting for students' incoming performance? | Course-level OLS (`REGR_SLOPE`/`REGR_INTERCEPT` of latest `numeric_score` on `prior_year_gpa`) + adjusted residual (`raw - expected`) + Low/Medium/High GPA stratification. | `/sections?courseCode=HS-ALG2` · [`02_scenario2...sql`](sql/queries/02_scenario2_section_grade_distributions_adjusted.sql) |
| **Scenario 3** | Which 10th graders missed more than five days in September but are passing everything? | `grade_level = 10`, `sept_missed_days > 5` (`2025-09-01`..`30`), `>= 1` active course, **0 incomplete courses**, and all latest scores `>= 60.00`. Executed as read-only `nlq_reader`. | **AI Assistant Sidebar (`Cmd/Ctrl+J`)** · [`03_scenario3...sql`](sql/queries/03_scenario3_sept_absences_passing_10th.sql) |

---

## Connecting OpenAI (`OPENAI_API_KEY` / GitHub Secret)
By default, the **Hybrid RAG AI Assistant Sidebar** (`/api/assistant/chat`) and `/api/nlq` run **100% locally with zero external API keys**, combining deterministic 64-D TF-IDF+SVD `pgvector` HNSW + `tsvector` GIN RRF retrieval with the built-in compositional NL-to-SQL compiler (`src/lib/nlq/interpreter.ts` + `src/lib/nlq/sql-generator.ts`).

Whenever **`OPENAI_API_KEY`** is present in the runtime environment, OpenAI (`gpt-4o-mini` by default; override via `OPENAI_MODEL` or `OPENAI_BASE_URL`) is **automatically enabled** for conversational synthesis, ad-hoc SQL translation, and smart thread naming while preserving `sql-guard.ts` validation, `LIMIT 200` bounding, and PostgreSQL `nlq_reader` read-only enforcement (set `LLM_PROVIDER=local` to force offline mode):

1. **GitHub Actions CI (`.github/workflows/ci.yml`):** Add `OPENAI_API_KEY` under **Repository Settings → Secrets and variables → Actions → New repository secret**. CI runs deterministic offline `verify_all.py` checks cleanly and verifies `/api/health` activates OpenAI automatically when the secret is present.
2. **GitHub Codespaces (`.devcontainer/devcontainer.json`):** Add `OPENAI_API_KEY` under **Settings → Secrets and variables → Codespaces** (or your personal GitHub **Settings → Codespaces → Secrets** scoped to `naszad/k12-student-records`) so Codespaces injects it into `process.env` automatically.
3. **Local Machine (`.env`):** Copy `.env.example` to `.env`, uncomment `OPENAI_API_KEY=sk-...`, and restart `npm run dev` (or export `$env:OPENAI_API_KEY="sk-..."` in PowerShell). Notice that in production K–12 deployments, sending real student records externally would require district DPA/FERPA compliance.

---

## Verifying AI-generated queries

Open **AI Assistant** and ask “List students with higher grades in English than in math.” Follow up with “Of those, how many are in grade 10 with a prior-year GPA under 3.2?” Expand **Executed SQL** to see the statement, its source and the database role. Select a query to see its own preview when the assistant runs several.

The provider badge shows configuration. The SQL panel shows which translator actually ran. Look for `openai` and `nlq_reader` on a custom OpenAI query. The built-in compiler appears as `local-semantic` for offline queries, fallback and the exact Scenario 1 and 3 prompts. Each SQL result is capped at 200 rows, with up to 25 in the preview. Use an aggregate count for a full total.

Run `npm run test:assistant` after database setup to check tool calling, SQL correction and read-only execution against PostgreSQL. These tests simulate OpenAI responses and need no API key.

---

## Project Deliverables & Documentation Index
- **[`docs/overview.md`](docs/overview.md)** — Project overview, OneRoster 1.2 design rationale, synthetic latent-factor data model, school calendar, locked operational definitions, Hybrid RAG architecture, and 3-column UI layout.
- **[`docs/erd.md`](docs/erd.md)** — Full Mermaid Entity-Relationship Diagram (20 tables: 16 core 3NF + 4 RAG/assistant tables), cardinality/M:N resolution explanation, table dictionary, and `nlq_reader` privilege matrix.
- **[`docs/normalization.md`](docs/normalization.md)** — Mermaid Functional Dependency diagrams and formal 3NF/BCNF verification for 6 implemented tables plus anti-anomaly design notes.
- **[`docs/sql-queries-and-results.md`](docs/sql-queries-and-results.md)** — 12 varied SQL queries (`sql/queries/01..12.sql`) with questions, exact SQL, execution times, and live captured results.
- **[`docs/extensions-evidence.md`](docs/extensions-evidence.md)** — Technical documentation and captured output for both implemented extensions: (1) Longitudinal Early-Warning Risk Scoring + `pgvector` similarity and (2) Hybrid RAG AI Assistant Sidebar + Read-Only Plain-English NL-to-SQL (`nlq_reader`).
- **[`docs/verification-report.md`](docs/verification-report.md)** — Automated test evidence (`verify_all.py`) and hand-checked boundary tables for all 7 edge-case sentinel students (`STU-EDGE-001`..`007`).
- **[`docs/demo-script.md`](docs/demo-script.md)** — Reproducible 5–10 minute presentation walkthrough featuring the 3-column workspace, AI Assistant Sidebar, and Student 360 contextual RAG follow-up.
