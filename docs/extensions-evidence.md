# Extensions Evidence: Early-Warning Risk Scoring & Hybrid RAG / Read-Only NL-to-SQL

Both proposed extensions are fully implemented, wired into the live web application (via the persistent Hybrid RAG AI Assistant Sidebar and Analytics views), and backed by captured execution evidence.

---

## Extension 1: Longitudinal Early-Warning Risk Scoring & `pgvector` Similarity

### Architecture & Temporal Separation (`python/run_risk_scoring.py`)
1. **Strict Zero-Leakage Feature Separation:** Reads **only** observed PostgreSQL tables (`student_profiles`, `attendance_records`, `school_calendar`, `enrollments`, `grade_snapshots`, `academic_sessions`). It never accesses `python/output/latent_eval_truth.json`, and the hidden synthetic factor $z_i$ does not exist anywhere in the database.
2. **Longitudinal Training Split (MP1/MP2 → MP3 Distress):**
   - Training features are extracted up to `MP2-2025` (`2025-10-17`): 30-day attendance rate, unexcused rate, tardy rate, latest MP2 mean score, MP2–MP1 mean delta, failing share, missing assignments, and median-imputed `prior_year_gpa`.
   - Training target is observed **future** `MP3-2025` academic distress (`>= 1` active course `< 60.0` at MP3 OR `>= 2` active courses dropping `>= 5.0` points MP2→MP3).
   - Pipeline: `SimpleImputer(strategy='median')` → `StandardScaler()` → `LogisticRegression(alpha=2.0, class_weight='balanced')` evaluated with 5-fold `StratifiedKFold` cross-validation.
3. **Current Scoring & Explainability (`demo_as_of_date = 2025-11-14`):**
   - Re-extracts the exact same 8 observed features as of `2025-11-14` and scores all 1,500 students into `student_risk_assessments` (`is_flagged = TRUE` when `risk_score >= 0.78`, Scenario 1 strict rule holds, or `>= 2` failing courses).
   - Computes exact additive standardized log-odds contributions $w_j \cdot \tilde{x}_{i,j}$ and persists the top 5 drivers per student into `student_risk_factors`.
   - Stores a 6-dimensional standardized behavioral embedding (`[att_rate_recent, unexcused_rate_recent, tardy_rate_recent, mean_latest_score, mean_grade_delta, failing_ratio]`) in `student_risk_assessments.behavior_embedding` (`vector(6)` indexed with HNSW cosine distance `vector_cosine_ops`).

### Captured Evaluation Output (`python/evaluate_risk_model.py`)

```text
=== Early-Warning Risk Model Evaluation ===
Run ID          : RUN-2025-11-14-V1
As-Of Date      : 2025-11-14
Model Version   : logreg-temporal-v1.0 (StandardScaler + LogisticRegression (L2, class_weight='balanced'))
5-Fold CV ROC   : 0.8902 (temporal split: MP1/MP2 -> MP3 distress)
5-Fold CV PR-AUC: 0.7523
Total Scored    : 1500
Flagged Students: 339 (22.6%)
Mean Risk Score : 0.4120 (median 0.2792)

Standardized Feature Weights (Log-Odds):
  failing_ratio             : +1.5129
  mean_grade_delta          : -0.9107
  mean_latest_score         : -0.6252
  intercept                 : -0.4858
  avg_missing_assignments   : +0.3118
  att_rate_recent           : -0.2124
  tardy_rate_recent         : +0.1917
  prior_year_gpa            : -0.1329
  unexcused_rate_recent     : +0.0450

=== Post-Hoc Synthetic Diagnostic (Offline Evaluation Only) ===
Pearson corr(latent_factor_z, observed_risk_score): -0.6058
Mid-semester slump cohort recall by flagged alert : 179/181 (98.9%)
```

### Captured Factor Explainability for Sentinel `STU-EDGE-001` (Maya Alvarez)
- **Risk Score:** `0.8426` (`is_flagged = TRUE`)
- **Flag Summary:** `Scenario 1 rule (80.0% 30d att & 2 declining); ML risk score 0.84`
- **Additive Factors stored in `student_risk_factors`:**
  1. `mean_grade_delta`: `Mean snapshot-to-snapshot grade change = -2.75 pts (increases risk, log-odds +2.05)`
  2. `att_rate_recent`: `Recent 30-day attendance rate = 80.0% (increases risk, log-odds +0.31)`
  3. `tardy_rate_recent`: `Recent tardy rate = 10.0% (increases risk, log-odds +0.22)`
  4. `unexcused_rate_recent`: `Recent unexcused absence rate = 10.0% (increases risk, log-odds +0.03)`
  5. `avg_missing_assignments`: `Average missing assignments per course = 0.67 (increases risk, log-odds +0.03)`

### Captured `pgvector` Cosine-Similarity Query (`sql/queries/10_pgvector_similar_at_risk_students.sql`)
Top 5 nearest behavioral neighbors to `STU-EDGE-001` using HNSW `<=>` cosine distance (`222.4 ms`):

| student_number | student_name | school_name | grade_level | cosine_distance | cosine_similarity | att_30d_pct | declining_courses | mean_current_score | risk_score |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| STU-1139 | Daniel Keller | Oakridge High School | 11 | 0.0137 | 0.9863 | 75.0 | 3 | 75.21 | 0.9838 |
| STU-0242 | Christopher Jones | Oakridge K-8 Academy | 3 | 0.0156 | 0.9844 | 60.0 | 4 | 78.01 | 0.9990 |
| STU-1207 | Emily White | Oakridge High School | 11 | 0.0218 | 0.9782 | 70.0 | 4 | 72.40 | 0.9972 |
| STU-1070 | Pamela Wright | Oakridge High School | 10 | 0.0222 | 0.9778 | 80.0 | 3 | 80.71 | 0.9311 |
| STU-0528 | Joseph Owen | Oakridge K-8 Academy | 6 | 0.0288 | 0.9712 | 70.0 | 3 | 74.10 | 0.9913 |

### Honest Interpretation of Synthetic Evaluation
- **What the score & evaluation DO establish:**
  1. The temporal ML pipeline cleanly separates historical predictors (`<= 2025-10-17`) from future observable distress (`MP3-2025`) without feature leakage or hidden ground-truth access.
  2. Standardized logistic regression learns domain-consistent signs (higher failing ratio, falling grades, lower scores, and lower attendance raise predicted risk) and recovers 98.9% (179/181) of the injected mid-semester slump cohort while correlating meaningfully ($r = -0.6058$) with the hidden latent factor $z_i$.
  3. Every risk score decomposes transparently into exact student-level factors and maps cleanly into `pgvector` similarity search.
- **What synthetic evaluation does NOT establish:**
  1. It does **not** prove external predictive accuracy on real school district populations, where absenteeism and grade dynamics follow non-Gaussian, socioeconomic, and seasonal shocks outside our generator.
  2. It does **not** establish algorithmic fairness across demographic subgroups (not simulated here) or causal efficacy of counselor interventions.

---

## Extension 2: Hybrid RAG AI Assistant Sidebar & Read-Only Plain-English NL-to-SQL (`nlq_reader`)

Extension 2 pairs a **deterministic, guarded Plain-English NL-to-SQL engine** (`/api/nlq`) with a **persistent, page-context-aware Hybrid RAG AI Assistant Sidebar** (`/api/assistant/*`, accessible globally via `Cmd/Ctrl+J`) powered by PostgreSQL 17 `pgvector` HNSW cosine retrieval and weighted `tsvector` full-text search fused via Reciprocal Rank Fusion (RRF).

### 2.1 Hybrid RAG Knowledge Corpus (`rag_documents` via `python/build_rag_index.py`)
Running `make rag-index` / `npm run rag:index` (automatically invoked during `make setup` and `make reset`) builds a **59-document** deterministic knowledge corpus across **6 `doc_type` categories** strictly from observed PostgreSQL tables and locked operational rules (never touching `python/output/latent_eval_truth.json`):

| `doc_type` | Docs | Grounding Content Indexed |
|---|---:|---|
| `schema_view` | 10 | All 5 analytical views (`v_student_attendance_summary`, `v_active_enrollment_grade_trends`, `v_scenario1_at_risk_students`, `v_scenario2_section_grade_equity`, `v_latest_student_risk`) and 5 core/ML/RAG table groups with exact join keys and 3NF hygiene rules |
| `operational_definition` | 7 | Locked Oakridge USD rules: `demo_as_of_date = 2025-11-14`, last-30-days (`20` days, `< 85%`), September 2025 (`21` days, `> 5`), declining course (`<= -5.00` pts), strict passing everything (`>= 60.00` & 0 incomplete) + letter scale, course OLS incoming GPA adjustment, and early-warning ML + 6-D behavioral embeddings |
| `district_policy` | 5 | MTSS Tier 1/2/3 attendance & academic intervention playbook, chronic absenteeism & resilient high-absentee outreach, incomplete grade audit workflow, section transfers & daily attendance single-counting, and `nlq_reader` database security & privacy guardrails |
| `school_summary` | 3 | Live district (`ORG-DIST-01`) and school profiles (`ORG-K8-01`, `ORG-HS-01`) with active counts, 30d/YTD attendance, ML flagged counts, and Scenario 1 totals |
| `course_summary` | 28 | Live summaries for all 28 district courses, including full section-by-section OLS residual breakdown for `HS-ALG2` Algebra II |
| `counselor_summary` | 6 | Live caseload summaries for all 6 counselors across both schools (active caseload, grade span, 30d attendance, ML flagged & Scenario 1 counts) |
| **Total** | **59** | Stored in `rag_documents` with `embedding vector(64)` (HNSW `idx_rag_documents_embedding`) + generated weighted `tsv tsvector` (GIN `idx_rag_documents_tsv`) |

- **Zero-Key Deterministic Embedding Pipeline:** `python/build_rag_index.py` fits `TfidfVectorizer(max_features=512, ngram_range=(1,2), stop_words="english", sublinear_tf=True, token_pattern="[a-z0-9]{2,}", norm="l2")` + `TruncatedSVD(n_components=min(64, n_docs-1, n_features-1), random_state=333)`, zero-pads to 64 dimensions, L2-normalizes each vector, upserts into `rag_documents`, and exports `python/output/rag_embedding_model.json`.
- **Exact Node.js Projection & Hybrid RRF (`src/lib/rag/embedder.ts`, `src/lib/rag/retriever.ts`):** At query time, `embedQueryToPgVector()` projects the counselor's question (enriched with active route context) using the exported TF-IDF+SVD weights and runs a single read-only SQL query under **`nlq_reader`** (`BEGIN TRANSACTION READ ONLY`, `5000ms` timeout) fusing:
  - **Semantic branch:** top-25 nearest vectors by `pgvector` HNSW cosine distance `embedding <=> $1::vector` (`vector_score = GREATEST(0, 1 - distance)`).
  - **Lexical branch:** top-25 matches via PostgreSQL `ts_rank_cd(tsv, plainto_tsquery / to_tsquery, 32)` on the GIN-indexed `tsv` column (weight `A` on `title`, weight `B` on `content`).
  - **Reciprocal Rank Fusion (RRF):** `rrf_score = COALESCE(1 / (60 + rank_vec), 0) + COALESCE(1 / (60 + rank_lex), 0)`. If `rag_embedding_model.json` is absent, retrieval gracefully falls back to lexical FTS.

### 2.2 Persistent Page-Context-Aware Assistant Sidebar (`AssistantSidebar.tsx` & `/api/assistant/*`)
- **Global Persistent Rail (`Cmd/Ctrl+J`):** Collapsible `420px` right rail inside the 3-column push shell (`AppShell.tsx`) with live page-context detection (`usePathname()` + `useSearchParams()`). Navigating to `/students/STU-EDGE-001` or `/sections?courseCode=HS-ALG2` updates the live `Context:` strip and sends `pageContext: { pathname, studentNumber?, courseCode?, schoolId? }` to `POST /api/assistant/chat`, allowing contextual follow-ups such as *"Why is this student flagged and who are their most similar peers?"* without re-typing student IDs.
- **Inspectable Transparency Drawers & SSE Streaming:** `POST /api/assistant/chat` streams typed Server-Sent Events (`chat`, `status`, `rag_sources`, `sql_result`, `similar_students`, `action_links`, `text_delta`, `done`, `error`) and also supports non-streaming JSON (`stream: false`). Every assistant bubble surfaces:
  1. Grounded Markdown prose (`ReactMarkdown` + `remarkGfm`) with clickable internal `/students/<studentNumber>` links.
  2. Expandable **Result Preview** table (`InlineResultTable`) with clickable `student_number` links and row counts.
  3. **Similar Behavioral Peers (`pgvector`)** cards (`SimilarPeersCard`) with cosine similarity % and `RiskBadge` when analyzing a student.
  4. Collapsible **Retrieved RAG Sources** drawer (`RagSourcesDrawer`) showing `S1..Sn` tags, `doc_type`, `source_ref`, `vec %`, `RRF` score, and snippet.
  5. Collapsible **Executed SQL** disclosure (`SqlDisclosureDrawer`) showing `nlq_reader`, row count, execution ms, interpreted query, applied definitions, and one-click SQL copy.
  6. Explicit clickable **Action Links** (`/early-warning`, `/sections?courseCode=...`, `/rosters`, `/students/...`) — no forced surprise navigation.
- **Multi-Turn PostgreSQL Thread Persistence & Feedback:**
  - `GET / POST / PATCH / DELETE /api/assistant/chats` — list active threads, create thread, inline rename title, soft-delete (`deleted_at`).
  - `GET /api/assistant/chats/[chatId]` — load ordered message history (`assistant_messages`) and saved per-message feedback.
  - `POST /api/assistant/chats/[chatId]/messages/[messageId]/feedback` — upsert `positive` / `neutral` / `negative` sentiment into `assistant_message_feedback`.

### 2.3 Five-Stage Defense-in-Depth SQL Pipeline (`src/lib/nlq/` & `src/lib/rag/orchestrator.ts`)
1. **Prompt & Compositional Intent Guard (`orchestrator.ts` + `interpreter.ts`):** Rejects DDL/DML/injection attempts and unauthorized table probes before hitting the database; parses grade levels, school names, numeric/word absence counts, time windows (`September`, `October`, `November`, `last 30 days`, `YTD`), attendance rate comparisons, academic status (`passing everything`, `failing N courses`, `incomplete grades`), declining courses, risk flags, counselor caseloads, and section comparisons.
2. **SQL Compiler (`sql-generator.ts`) or Auto-Detected OpenAI/Gemini (`llm-translator.ts`):** Generates readable PostgreSQL SQL enforcing locked operational definitions offline by default (`local-rag+semantic`), and automatically enables **OpenAI (`gpt-4o-mini`)** whenever `OPENAI_API_KEY` is configured (including via GitHub Actions/Codespaces Secrets) for RAG-grounded ad-hoc SQL translation, multi-turn narrative synthesis, and chat titling—falling back cleanly to local mode on error or `LLM_PROVIDER=local`.
3. **Strict SQL Guard (`sql-guard.ts`):** Blocks SQL comments (`--`, `/*`), multiple statements (`;`), non-`SELECT`/`WITH` statements, write/DDL/system keywords (`INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `INTO`, `pg_sleep`, `information_schema`), and restricted tables (`nl_query_logs`, `assistant_chats`, `assistant_messages`, `assistant_message_feedback`), wrapping every query in `SELECT * FROM (<sql>) AS _nlq_bounded LIMIT 200`.
4. **Restricted Read-Only Execution (`executor.ts` + `retriever.ts` + `src/db/readonly.ts`):** Connects strictly as PostgreSQL role **`nlq_reader`** (`default_transaction_read_only = on`, `statement_timeout = 5000ms`, `lock_timeout = 1000ms`, `GRANT SELECT` on `rag_documents` + 15 core tables + 5 views, and `REVOKE ALL` on `nl_query_logs`, `assistant_chats`, `assistant_messages`, and `assistant_message_feedback`) inside `BEGIN TRANSACTION READ ONLY`.
5. **Audit Logging:** Records NLQ queries, intent JSON, generated SQL, translator mode, latency, row count, and status into `nl_query_logs` via the restricted `appPool` using the `k12_app` role.

### 2.4 Captured Scenario 3 Execution (`POST /api/nlq` & `POST /api/assistant/chat`)
**Question:** `"Which 10th graders missed more than five days in September but are passing everything?"`

**Interpreted Question:** `Find students in grade 10th, with September 2025 missed instructional days > 5, passing all active courses with zero incomplete grades as of 2025-11-14.`

**Generated Inspectable SQL:**
```sql
WITH grade_summary AS (
  SELECT
    student_id,
    COUNT(*)::int AS active_courses,
    COUNT(latest_score)::int AS graded_courses,
    COUNT(*) FILTER (WHERE is_incomplete)::int AS incomplete_courses,
    COUNT(*) FILTER (WHERE is_declining)::int AS declining_courses,
    COUNT(*) FILTER (WHERE latest_score IS NOT NULL AND latest_score < 60.00)::int AS failing_courses,
    MIN(latest_score) AS lowest_course_score,
    ROUND(AVG(latest_score), 2) AS mean_current_score,
    STRING_AGG(
      course_code || ' (' || ROUND(previous_score, 1) || '→' || ROUND(latest_score, 1) || ')',
      ', ' ORDER BY score_delta ASC
    ) FILTER (WHERE is_declining) AS declining_course_details
  FROM v_active_enrollment_grade_trends
  GROUP BY student_id
)
SELECT
  att.student_number,
  att.student_name,
  att.school_name,
  att.grade_level,
  att.sept_missed_days,
  att.sept_unexcused_days,
  gs.active_courses,
  gs.lowest_course_score,
  gs.mean_current_score
FROM v_student_attendance_summary att
JOIN grade_summary gs ON gs.student_id = att.student_id
WHERE att.grade_level IN (10)
  AND att.sept_missed_days > 5
  AND gs.active_courses >= 1
  AND gs.graded_courses = gs.active_courses
  AND gs.lowest_course_score >= 60.00
ORDER BY att.sept_missed_days DESC, gs.lowest_course_score ASC, att.student_number ASC
```

**Execution & Reference-Query Parity:**
- Executed as **`nlq_reader`** (`READ ONLY` transaction, `LIMIT 200`, `local-semantic`) across both `POST /api/nlq` and `POST /api/assistant/chat`.
- Returned **15 rows** in exact `student_number` order matching independent reference query [`sql/queries/03_scenario3_sept_absences_passing_10th.sql`](../sql/queries/03_scenario3_sept_absences_passing_10th.sql) **100% row-for-row**:
  `STU-1054, STU-0967, STU-0929, STU-0903, STU-0982, STU-0956, STU-1004, STU-1053, STU-0951, STU-1037, STU-1089, STU-0922, STU-0989, STU-EDGE-003, STU-0930`.

### 2.5 Security & Rejection Evidence
- **Application Layer (`orchestrator.ts`, `interpreter.ts`, `sql-guard.ts`):** Refuses `"DROP TABLE users;"`, `"Delete all students from the database"`, and `"SELECT * FROM users; UPDATE grade_snapshots SET numeric_score = 100;"` before hitting the DB (`status = 'rejected'` in `/api/nlq` and `parts.rejected = true` in `/api/assistant/chat`, surfacing a red **Blocked by Read-Only SQL Guard** banner in the sidebar).
- **Database Layer (`nlq_reader` direct tests in `verify_all.py`):** Direct connections using `NLQ_DATABASE_URL` allow `SELECT count(*) FROM rag_documents` while failing with PostgreSQL permission/read-only/timeout errors on `DELETE`, `UPDATE`, `INSERT`, `DROP`, `SELECT ... FROM nl_query_logs`, `SELECT ... FROM assistant_chats`, `SELECT ... FROM assistant_messages`, `SELECT ... FROM assistant_message_feedback`, and `SELECT pg_sleep(6)` (`statement_timeout = 5000ms`).

### 2.6 External Service Documentation
- **Zero required external services:** Both Hybrid RAG retrieval (local 64-D TF-IDF+SVD + `pgvector` HNSW + `tsvector` GIN) and deterministic `local-semantic` SQL/answer generation require no API keys or outbound network access.
- **Optional LLM mode:** Set `LLM_PROVIDER=openai` (`OPENAI_API_KEY`, `OPENAI_MODEL=gpt-4o-mini`) or `LLM_PROVIDER=gemini` (`GEMINI_API_KEY`, `GEMINI_MODEL=gemini-2.5-flash`) in `.env` to enable RAG-grounded external SQL translation and narrative synthesis (`src/lib/nlq/llm-translator.ts`). Every LLM-generated SQL statement still passes through `sql-guard.ts` and executes strictly as `nlq_reader`, falling back seamlessly to deterministic local mode on any provider error. In real K–12 production systems, an institutional Data Processing Agreement (FERPA/SOPIPA) would be required before enabling any external LLM endpoint.
