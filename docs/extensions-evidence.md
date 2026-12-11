# Extensions Evidence: Early-Warning Risk Scoring & Read-Only NL-to-SQL

Both proposed extensions are fully implemented, wired into the live web application, and backed by captured execution evidence.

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

## Extension 2: Plain-English Counselor NL-to-SQL (`nlq_reader`)

### Five-Stage Defense-in-Depth Pipeline (`src/lib/nlq/`)
1. **Compositional Intent Parser (`interpreter.ts`):** Parses grade levels, school names, numeric/word absence counts, time windows (`September`, `October`, `November`, `last 30 days`, `YTD`), attendance rate comparisons, academic status (`passing everything`, `failing N courses`, `incomplete grades`), declining courses, risk flags, and section comparisons. Rejects mutations/injections immediately.
2. **SQL Compiler (`sql-generator.ts`) or Optional External LLM (`llm-translator.ts`):** Generates readable PostgreSQL SQL enforcing locked operational definitions (or optionally delegates to OpenAI/Gemini when configured, falling back cleanly to `local-semantic`).
3. **Strict SQL Guard (`sql-guard.ts`):** Blocks SQL comments (`--`, `/*`), multiple statements (`;`), non-`SELECT`/`WITH` statements, write/DDL/system keywords (`INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `INTO`, `pg_sleep`, `information_schema`, `nl_query_logs`), and wraps every query in `SELECT * FROM (<sql>) AS _nlq_bounded LIMIT 200`.
4. **Restricted Read-Only Execution (`executor.ts` + `src/db/readonly.ts`):** Connects as PostgreSQL role **`nlq_reader`** (`default_transaction_read_only = on`, `statement_timeout = 5000ms`, `lock_timeout = 1000ms`, zero write/DDL grants, no access to `nl_query_logs`) inside `BEGIN TRANSACTION READ ONLY`.
5. **Audit Logging:** Records question, intent JSON, generated SQL, translator mode, latency, row count, and status into `nl_query_logs` via the separate admin pool.

### Captured Scenario 3 Execution (`POST /api/nlq`)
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
- Executed as **`nlq_reader`** (`READ ONLY` transaction, `LIMIT 200`, `local-semantic`).
- Returned **15 rows** in exact `student_number` order matching independent reference query [`sql/queries/03_scenario3_sept_absences_passing_10th.sql`](../sql/queries/03_scenario3_sept_absences_passing_10th.sql) **100% row-for-row**:
  `STU-1054, STU-0967, STU-0929, STU-0903, STU-0982, STU-0956, STU-1004, STU-1053, STU-0951, STU-1037, STU-1089, STU-0922, STU-0989, STU-EDGE-003, STU-0930`.

### Security & Rejection Evidence
- **Application Layer (`interpreter.ts` + `sql-guard.ts`):** Refuses `"DROP TABLE users;"`, `"Delete all students from the database"`, and `"SELECT * FROM users; UPDATE grade_snapshots SET numeric_score = 100;"` before hitting the DB (`status = 'rejected'`).
- **Database Layer (`nlq_reader` direct tests in `verify_all.py`):** Direct connections using `NLQ_DATABASE_URL` fail with PostgreSQL errors on `DELETE`, `UPDATE`, `INSERT`, `DROP`, `SELECT ... FROM nl_query_logs`, and `SELECT pg_sleep(6)` (`statement_timeout = 5000ms`).

### External Service Documentation
- **Zero required external services:** The default `local-semantic` translator requires no API keys or outbound network access.
- **Optional LLM mode:** Set `LLM_PROVIDER=openai` (`OPENAI_API_KEY`, `OPENAI_MODEL`) or `LLM_PROVIDER=gemini` (`GEMINI_API_KEY`, `GEMINI_MODEL`) in `.env`. Only the schema prompt and counselor question leave the server; all LLM SQL still passes through `sql-guard.ts` and `nlq_reader`. In real K–12 production systems, an institutional Data Processing Agreement (FERPA/SOPIPA) would be required before enabling any external LLM endpoint.
