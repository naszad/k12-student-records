# Project Overview & Data-Source Specification

## 1. Domain & System Purpose
`k12-student-records` is a K–12 Student Information System (SIS) and early-warning analytics platform built for **Oakridge Unified School District** (synthetic district, `SY2025-2026`). It serves three core user personas:
- **Counselors** monitoring chronic absenteeism, mid-semester grade drops, and natural-language caseload queries.
- **School & District Administrators** auditing section-level grading equity after controlling for incoming student preparation.
- **Teachers** inspecting active section rosters, longitudinal marking-period grades, and 30-day attendance rates.

## 2. Technology Stack & OneRoster 1.2 Alignment
| Layer | Technology | Role in Architecture |
|---|---|---|
| Relational Database | **PostgreSQL 17 + `pgvector`** (`pgvector/pgvector:pg17`) | Core 3NF storage, constraint enforcement, window/OLS analytics, HNSW vector indexes (6-D behavioral + 64-D RAG), weighted `tsvector` GIN full-text index, and restricted `nlq_reader` role |
| Schema & Migrations | **Drizzle ORM + `drizzle-kit`** (`src/db/schema.ts`, `drizzle/`) | Type-safe schema definition (16 core 3NF tables + 4 RAG/assistant tables), SQL migration generation, and Next.js integration |
| Web Application | **Next.js 15 App Router + TypeScript + Tailwind CSS + Recharts** | EntryPoint-inspired 3-column light UI (`Geist` typography), counselor/admin/teacher dashboards, and persistent RAG AI Assistant sidebar (`Cmd/Ctrl+J`) |
| Data Synthesis, ML & RAG | **Python 3.12 (`Faker`, `NumPy`, `scikit-learn`, `psycopg`)** | Deterministic synthetic data seeding, temporal logistic regression risk scoring, deterministic 64-D TF-IDF+SVD RAG indexing (`python/build_rag_index.py`), and automated verification |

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

## 7. Hybrid RAG + Guarded Read-Only SQL Assistant Architecture
To unify district policy/definition grounding with live relational querying, the platform embeds a **zero-key Hybrid RAG + Guarded Read-Only SQL Assistant** directly inside the persistent **AI Assistant Sidebar**:
- **PostgreSQL 17 `rag_documents` Corpus & Dual Indexes (`drizzle/0001_rag_and_assistant.sql`, `db/sql/002_views_and_roles.sql`):**
  - Stores **59 deterministic documents** across 6 `doc_type`s (`schema_view`: 10, `operational_definition`: 7, `district_policy`: 5, `school_summary`: 3, `course_summary`: 28, `counselor_summary`: 6).
  - Indexed by both a **64-D `pgvector` HNSW cosine index** (`idx_rag_documents_embedding` using `vector_cosine_ops`) and a **PostgreSQL `GENERATED ALWAYS` weighted `tsvector` GIN index** (`idx_rag_documents_tsv`, title weight `A`, content weight `B`).
- **Deterministic Local TF-IDF + SVD Embedder (`python/build_rag_index.py` → `python/output/rag_embedding_model.json`):**
  - Fits `TfidfVectorizer(max_features=512, ngram_range=(1,2), stop_words="english", sublinear_tf=True, token_pattern="[a-z0-9]{2,}", norm="l2")` + `TruncatedSVD(random_state=333)`, zero-pads to 64 dimensions, L2-normalizes each vector, upserts into `rag_documents`, and exports the vocabulary, IDF weights, and SVD projection matrix to `python/output/rag_embedding_model.json`.
  - Runs strictly on observed PostgreSQL records (never reads `python/output/latent_eval_truth.json`).
  - At runtime, `src/lib/rag/embedder.ts` projects user queries identically in Node.js (with graceful lexical fallback if the model artifact is absent), and `src/lib/rag/retriever.ts` fuses top-25 `pgvector` cosine hits and top-25 `ts_rank_cd` full-text hits using **Reciprocal Rank Fusion** (`1 / (60 + rank_vec) + 1 / (60 + rank_lex)`) inside a `BEGIN TRANSACTION READ ONLY` block as `nlq_reader`.
- **Hybrid Orchestration & Optional External LLM Synthesis (`src/lib/rag/orchestrator.ts`, `src/lib/nlq/llm-translator.ts`):**
  - Combines Hybrid RAG grounding, guarded read-only SQL execution (`src/lib/nlq/sql-guard.ts` + `nlq_reader` with `LIMIT 200` and `5000ms` timeout), Student 360 lookups, and 6-D `pgvector` behavioral peer matching (`student_risk_assessments.behavior_embedding <=> ...`).
  - Operates 100% deterministically with **zero external API keys** by default (`local-rag+semantic`), and automatically enables **OpenAI (`gpt-4o-mini`)** (or Gemini when configured) whenever `OPENAI_API_KEY` is present in the environment (including via GitHub Actions/Codespaces Secrets) for RAG-grounded SQL translation, conversational synthesis, and thread titling (falling back cleanly to local mode on error or `LLM_PROVIDER=local`).
- **Strict `nlq_reader` Isolation (`db/sql/002_views_and_roles.sql`, `src/lib/nlq/sql-guard.ts`):**
  - `nlq_reader` holds `GRANT SELECT` on `rag_documents`, 15 core educational/analytics tables, and 5 analytical views (plus `GRANT EXECUTE` on 3 SQL helper functions), with `default_transaction_read_only = on`, `statement_timeout = '5000ms'`, and `lock_timeout = '1000ms'`.
  - Conversation and audit tables (`nl_query_logs`, `assistant_chats`, `assistant_messages`, `assistant_message_feedback`) are explicitly `REVOKE ALL`'d from `nlq_reader` and denylisted in `sql-guard.ts` / `orchestrator.ts`; the `k12_app` role persists multi-turn chats, message feedback, and NLQ audit logs.

## 8. EntryPoint-Inspired 3-Column UI Architecture
The Next.js 15 App Router frontend (`src/components/AppShell.tsx`, `AppSidebar.tsx`, `AssistantSidebar.tsx`, `src/context/AssistantSidebarContext.tsx`) adopts a clean light-mode (`#f3f4f6` canvas, `#ffffff` cards, `#fafafa` left sidebar, `#3b82f6` primary blue accent, `Geist` + `Geist_Mono` typography) **3-column push layout**:
- **Fixed Left Navigation Rail (`240px` desktop + mobile drawer):** Oakridge USD brand header, counselor profile card (`Elena Vance`), locked `As-Of: 2025-11-14` pill, Analytics navigation (`/` District Overview, `/early-warning` Early Warning, `/sections` Section Equity, `/rosters` Teacher Rosters), Counselor Tools (live `AI Assistant` rail toggle), and `PostgreSQL 17 · pgvector · nlq_reader` status indicator.
- **Main Content Push Canvas:** Smoothly transitions padding (`lg:pl-[240px]` + `xl:pr-[420px]` when the assistant rail is open) across all 5 core screens, featuring EntryPoint-style white bordered DataTables, filter-pill toolbars, initials avatars (`StudentAvatar`), `GradeLetter` / `RiskBadge` pills, and SSR-safe Recharts visualizations (grouped actual-vs-expected section bar chart on `/sections`, longitudinal MP1→MP3 line chart on `/students/[id]`).
- **Persistent Collapsible Right-Rail AI Assistant (`420px`, `Cmd/Ctrl+J`):** Slides open solely via the sidebar toggles (`AppSidebar` button, floating top-right `AI Assistant` trigger when collapsed, or `Cmd/Ctrl+J`). Streams SSE turns from `/api/assistant/chat`, tracks live route/entity `pageContext` (`pathname`, `studentNumber`, `courseCode`, `schoolId`), shows live LLM provider status (`Local RAG` or `OpenAI · gpt-4o-mini`), persists multi-turn threads in PostgreSQL (`assistant_chats` / `assistant_messages` / `assistant_message_feedback`), and exposes inspectable **Result Preview**, **Similar Behavioral Peers (`pgvector`)**, **Retrieved RAG Sources**, and **Executed SQL (`nlq_reader`)** drawers.
