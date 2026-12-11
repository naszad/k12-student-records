# Reproducible 5–10 Minute Presentation Demo Script

This script walks through the live `k12-student-records` system in **7–9 minutes**, covering clean setup/reset, the 3-column EntryPoint-inspired UI, the 3NF schema + RAG corpus, all three acceptance scenarios (including the persistent Hybrid RAG AI Assistant Sidebar), and technically interesting design decisions.

---

## 0. Clean Startup & Reset Commands (Pre-Demo or Live Check)
Run from the repository root (`/path/to/k12-student-records`):

```bash
# Clean wipe & deterministic rebuild from scratch:
# Docker Postgres 17 + pgvector, Drizzle migrations (0000 + 0001), 1,500-student seed,
# scikit-learn risk scoring, and 59-doc Hybrid RAG index (python/build_rag_index.py)
make reset

# Verify all 7 edge-case sentinels, Scenario 1-3 parity, nlq_reader isolation, and RAG/Assistant APIs
# (builds if needed and starts/stops a temporary local Next.js server when port 3000 is idle)
make verify
```

To leave the Next.js server running interactively for the screen recording:
```bash
npm run dev
# Open http://localhost:3000
```

---

## 1. 3-Column Workspace Overview & Locked Operational Definitions (0:00 – 1:30)
- **Screen:** `http://localhost:3000`
- **Talking Points:**
  - Introduce the **EntryPoint-inspired 3-column push layout**:
    - **Left fixed navigation rail (`240px`):** Oakridge USD branding, counselor profile card (`Elena Vance`, High School Counselor), locked **`As-Of: 2025-11-14`** pill (stored in `district_config` and read via `demo_as_of_date()`), Analytics routes (`District Overview`, `Early Warning`, `Section Equity`, `Teacher Rosters`), Counselor Tools (`SQL Workbench` `/ask` + `AI Assistant` toggle), and the live `PostgreSQL 17 · pgvector · nlq_reader` status footer.
    - **Center canvas:** Clean light-mode cards with `Geist` typography — 5 district KPIs (Oakridge K-8 Academy = 700 students, Oakridge High School = 800 students; **1,500 students total**, 200 10th graders), Acceptance Scenario 1–3 launcher cards, Schools Summary table, and the **Locked Operational Definitions** panel.
    - **Right collapsible AI Assistant rail (`420px`, `Cmd/Ctrl+J`):** Persistent across every page so counselors can query data and district policies without leaving the current screen.

---

## 2. Schema, ERD & 3NF Design Tour (1:30 – 2:45)
- **Visuals:** [`docs/erd.md`](./erd.md) and [`docs/normalization.md`](./normalization.md) (or `src/db/schema.ts`).
- **Talking Points:**
  - Highlight the **20-table PostgreSQL 17 + `pgvector` schema**: **16 core 3NF OneRoster/analytics tables** + **4 RAG & persistent assistant tables** (`rag_documents`, `assistant_chats`, `assistant_messages`, `assistant_message_feedback`).
  - Show how `enrollments` resolves the M:N relationship between `users` (both `teacher` and `student` roles) and `sections`, enforced by partial unique indexes (`uq_enrollments_active_user_section` and `uq_enrollments_primary_teacher`).
  - Point out two 3NF discipline choices:
    1. `grade_snapshots` stores only `numeric_score` (`letter_grade` is derived via `score_to_letter()`).
    2. `attendance_records` is keyed on `(student_id, attendance_date)` referencing `school_calendar` with **no `school_id` column**, preventing partial dependencies and multi-section attendance double-counting.
  - Note the security boundary: `nlq_reader` can read `rag_documents` (64-D `pgvector` HNSW + weighted `tsvector` GIN) + 15 core tables + 5 views, while `nl_query_logs` and all 3 `assistant_*` tables are strictly revoked.

---

## 3. Acceptance Scenario 1 & Explainable Early-Warning Analytics (2:45 – 4:15)
- **Screen:** `http://localhost:3000/early-warning`
- **Talking Points:**
  - View the **Scenario 1 Strict Rule** tab: students with `< 85.0%` 30-day attendance AND `>= 2` active declining courses (`<= -5.00` pts), with filter-pill toolbar, attendance progress bars, and `RiskBadge` indicators.
  - Expand **"Why flagged?"** on **Maya Alvarez (`STU-EDGE-001`)** to show exact numerator/denominator (`16/20 = 80.0%`), her 2 declining courses (`HS-ENG10 80.0→73.0`, `HS-ALG2 75.0→69.0`), and additive log-odds factor explanations from `student_risk_factors`.
  - Mention the boundary sentinels: **`STU-EDGE-002` (Devon Brooks)** (`17/20 = 85.0%` exact attendance, 3 declining courses) is **correctly excluded** by strict `< 0.85`; **`STU-EDGE-005` (Sofia Morales)** demonstrates a mid-term section transfer (`HS-ALG2-01` dropped → `HS-ALG2-03` active) with single-counted `16/20` daily attendance.

---

## 4. Acceptance Scenario 2: Section Equity Adjusted for Incoming Performance (4:15 – 5:30)
- **Screen:** `http://localhost:3000/sections?courseCode=HS-ALG2`
- **Talking Points:**
  - Point to the grouped **Actual Mean vs. Expected Mean** chart (Recharts) and OLS residual outlier callouts, then compare `HS-ALG2-01` vs. `HS-ALG2-05`:
    - `HS-ALG2-01` has a **higher raw mean** (`81.57`), yet its students entered with a `3.537` average prior GPA (expected `84.37`) → **adjusted residual `-2.80`**.
    - `HS-ALG2-05` has a slightly lower raw mean (`80.82`), yet its students entered with a `2.503` average prior GPA (expected `75.50`) → **adjusted residual `+5.32`**!
  - Scroll down to the **Stratified Incoming Performance Bands (`Low`, `Medium`, `High`)** table confirming the pattern holds within comparable GPA tiers.

---

## 5. Acceptance Scenario 3 & Page-Contextual Hybrid RAG AI Assistant (5:30 – 8:00)
- **Step A — Launch Scenario 3 Directly in the Persistent AI Assistant Sidebar:**
  - Press **`Cmd/Ctrl+J`** (or click **"Ask in AI Sidebar"** on District Overview / the top-right **AI Assistant** trigger) to slide open the right rail.
  - Click the **Scenario 3** starter prompt (or type):
    > *"Which 10th graders missed more than five days in September but are passing everything?"*
  - Walk through the streamed, inspectable response inside the sidebar:
    1. **Grounded Answer & Result Preview:** Returns the exact **15 matching 10th graders** matching [`sql/queries/03_scenario3_sept_absences_passing_10th.sql`](../sql/queries/03_scenario3_sept_absences_passing_10th.sql) row-for-row (including `STU-EDGE-003` Priya Patel with 6 absences, while excluding `STU-EDGE-004` Lucas Meyer with 5 absences and `STU-EDGE-007` Hannah Okafor who has 1 incomplete grade).
    2. **Expand `Retrieved RAG Sources`:** Show the top retrieved chunks from `rag_documents` with their `doc_type`, `source_ref`, **`pgvector` HNSW cosine % (`vec`)**, and **`tsvector` GIN + vector Reciprocal Rank Fusion (`RRF`)** scores (citing the locked September 2025 and strict "passing everything" operational definitions).
    3. **Expand `Executed SQL · nlq_reader`:** Show the interpreted query, applied definition pills, exact read-only SQL wrapped in `LIMIT 200`, latency in ms, and one-click Copy button.
- **Step B — Click Into Student 360 & Ask a Page-Contextual Follow-Up:**
  - Navigate to **Maya Alvarez (`/students/STU-EDGE-001`)** (via a clickable student link or clicking **"Ask AI about Maya"** on her Student 360 profile, where you can also show her MP1→MP3 Recharts trajectory and 6-D `pgvector` behavioral peers).
  - Point out the live context strip above the composer automatically updating to **`Context: Student 360 · STU-EDGE-001`**.
  - Submit the contextual follow-up prompt (no need to repeat her name or ID):
    > *"Why is this student flagged and who are their most similar peers?"*
  - Show how the assistant combines **Maya Alvarez's** live attendance (`16/20 = 80.0%`), declining courses, additive log-odds risk factors, **MTSS Tier 3 policy guidance** from `Retrieved RAG Sources`, and clickable **Similar Behavioral Peers (`pgvector`)** cards with cosine similarity percentages.
- **Step C — Security & Audit Check (Optional Live Click):**
  - Type `"DROP TABLE users;"` in the AI Assistant Sidebar (or in the dedicated **SQL Workbench** at `/ask`) → show it is immediately blocked with the red **Blocked by Read-Only SQL Guard** banner before touching PostgreSQL, while `/ask` displays the `nl_query_logs` audit trail.

---

## 6. Technically Interesting Decisions & Verification Wrap-Up (8:00 – 9:30)
- **Topic 1 — Zero-Key Deterministic Hybrid RAG + `nlq_reader` Isolation:**
  - `python/build_rag_index.py` builds a deterministic 59-document corpus with 64-D L2-normalized TF-IDF+SVD embeddings (`python/output/rag_embedding_model.json`) indexed in PostgreSQL 17 with `pgvector` HNSW (`idx_rag_documents_embedding`) + weighted `tsvector` GIN (`idx_rag_documents_tsv`) and fused via RRF inside `BEGIN TRANSACTION READ ONLY` as `nlq_reader` — requiring **zero external API keys** while seamlessly supporting optional OpenAI/Gemini translation & synthesis.
  - Defense-in-depth at both application (`sql-guard.ts` + `orchestrator.ts`) and PostgreSQL layers (`nlq_reader` has `default_transaction_read_only = on`, `5000ms` timeout, `LIMIT 200`, `GRANT SELECT` on `rag_documents` + 15 core tables + 5 views, and `REVOKE ALL` on `nl_query_logs` and `assistant_*`).
- **Topic 2 — Temporal Separation of Early-Warning ML Training:**
  - `python/run_risk_scoring.py` trains strictly on early-semester features (`<= 2025-10-17` / MP1–MP2) predicting MP3 academic distress (`CV ROC-AUC = 0.8902`), never reads the hidden synthetic latent factor `z_i`, and separates ML scoring from SQL rule queries.
- **Closing:** Point to [`docs/verification-report.md`](./verification-report.md), [`docs/extensions-evidence.md`](./extensions-evidence.md), and [`docs/sql-queries-and-results.md`](./sql-queries-and-results.md) showing full automated verification and captured query evidence.
