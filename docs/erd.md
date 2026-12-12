# Entity-Relationship Diagram (ERD) & Schema Dictionary

The implemented PostgreSQL 17 schema comprises **20 tables total**: **16 core 3NF tables** across OneRoster 1.2 domains, attendance/grade telemetry, early-warning ML risk analytics (`pgvector`), and NLQ auditing, plus **4 Hybrid RAG & persistent AI assistant tables** (`rag_documents`, `assistant_chats`, `assistant_messages`, `assistant_message_feedback`).

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    DISTRICT_CONFIG {
        text config_key PK
        text config_value
        text description
    }

    ORGS {
        text org_id PK
        uuid sourced_id UK
        text name
        text org_type
        text school_level
        text parent_org_id FK
    }

    ACADEMIC_SESSIONS {
        text session_id PK
        uuid sourced_id UK
        text title
        text session_type
        text parent_session_id FK
        date start_date
        date end_date
        smallint period_order
    }

    SCHOOL_CALENDAR {
        date calendar_date PK
        text term_id FK
        boolean is_instructional
        text day_label
    }

    USERS {
        text user_id PK
        uuid sourced_id UK
        text given_name
        text family_name
        text email UK
        text role
        text org_id FK
        text status
    }

    STAFF_PROFILES {
        text staff_id PK_FK
        text employee_number UK
        text department
        date hire_date
    }

    STUDENT_PROFILES {
        text student_id PK_FK
        text student_number UK
        smallint grade_level
        date enrollment_date
        numeric prior_year_gpa
        numeric prior_attendance_rate
        text counselor_id FK
    }

    COURSES {
        text course_id PK
        uuid sourced_id UK
        text org_id FK
        text course_code
        text title
        text subject
        smallint grade_level_min
        smallint grade_level_max
        numeric credits
    }

    SECTIONS {
        text section_id PK
        uuid sourced_id UK
        text course_id FK
        text term_id FK
        text school_id FK
        text section_code
        smallint period_number
        text room
        smallint max_capacity
    }

    ENROLLMENTS {
        text enrollment_id PK
        uuid sourced_id UK
        text section_id FK
        text user_id FK
        text role
        boolean is_primary
        text status
        date begin_date
        date end_date
    }

    ATTENDANCE_RECORDS {
        bigserial attendance_id PK
        text student_id FK
        date attendance_date FK
        text status
        smallint minutes_late
        text recorded_by FK
        text notes
    }

    GRADE_SNAPSHOTS {
        bigserial grade_snapshot_id PK
        text enrollment_id FK
        text grading_period_id FK
        numeric numeric_score
        smallint missing_assignments
        timestamptz recorded_at
        text recorded_by FK
    }

    RISK_MODEL_RUNS {
        text run_id PK
        date as_of_date
        text model_version
        text algorithm
        numeric cv_roc_auc
        numeric cv_pr_auc
        jsonb feature_weights
        timestamptz created_at
    }

    STUDENT_RISK_ASSESSMENTS {
        bigserial assessment_id PK
        text run_id FK
        text student_id FK
        numeric risk_score
        boolean is_flagged
        text flag_reason_summary
        vector behavior_embedding
    }

    STUDENT_RISK_FACTORS {
        bigint assessment_id PK_FK
        text factor_code PK
        numeric observed_value
        numeric contribution_score
        text explanation
    }

    NL_QUERY_LOGS {
        bigserial query_log_id PK
        text asked_by FK
        text natural_question
        jsonb interpreted_intent
        text generated_sql
        text translator_mode
        integer execution_ms
        integer row_count
        text status
        text error_message
        timestamptz created_at
    }

    RAG_DOCUMENTS {
        varchar doc_id PK
        varchar doc_type
        varchar title
        varchar source_ref
        text content
        jsonb metadata
        tsvector tsv
        vector embedding
        timestamptz updated_at
    }

    ASSISTANT_CHATS {
        varchar chat_id PK
        varchar title
        varchar user_id FK
        jsonb page_context
        timestamptz created_at
        timestamptz updated_at
        timestamptz deleted_at
    }

    ASSISTANT_MESSAGES {
        varchar message_id PK
        varchar chat_id FK
        varchar role
        text content
        jsonb parts
        jsonb metadata
        timestamptz created_at
    }

    ASSISTANT_MESSAGE_FEEDBACK {
        varchar feedback_id PK
        varchar message_id FK "UNIQUE"
        varchar user_id FK
        varchar sentiment
        text comment
        timestamptz updated_at
    }

    ORGS ||--o{ ORGS : "parent_org_id (district -> schools)"
    ORGS ||--o{ USERS : "org_id (primary affiliation)"
    ORGS ||--o{ COURSES : "org_id (district catalog)"
    ORGS ||--o{ SECTIONS : "school_id (host school)"

    ACADEMIC_SESSIONS ||--o{ ACADEMIC_SESSIONS : "parent_session_id (year -> term -> period)"
    ACADEMIC_SESSIONS ||--o{ SCHOOL_CALENDAR : "term_id"
    ACADEMIC_SESSIONS ||--o{ SECTIONS : "term_id"
    ACADEMIC_SESSIONS ||--o{ GRADE_SNAPSHOTS : "grading_period_id"

    USERS ||--o| STAFF_PROFILES : "staff_id (1:1 staff subtype)"
    USERS ||--o| STUDENT_PROFILES : "student_id (1:1 student subtype)"
    USERS ||--o{ STUDENT_PROFILES : "counselor_id (advises)"
    USERS ||--o{ ENROLLMENTS : "user_id (student or teacher)"
    USERS ||--o{ ATTENDANCE_RECORDS : "recorded_by"
    USERS ||--o{ GRADE_SNAPSHOTS : "recorded_by"
    USERS ||--o{ NL_QUERY_LOGS : "asked_by"
    USERS ||--o{ ASSISTANT_CHATS : "user_id (owns thread)"
    USERS ||--o{ ASSISTANT_MESSAGE_FEEDBACK : "user_id (submitted by)"

    COURSES ||--o{ SECTIONS : "course_id (offered as)"
    SECTIONS ||--o{ ENROLLMENTS : "section_id (resolves M:N)"

    STUDENT_PROFILES ||--o{ ATTENDANCE_RECORDS : "student_id"
    SCHOOL_CALENDAR ||--o{ ATTENDANCE_RECORDS : "attendance_date"

    ENROLLMENTS ||--o{ GRADE_SNAPSHOTS : "enrollment_id"

    RISK_MODEL_RUNS ||--o{ STUDENT_RISK_ASSESSMENTS : "run_id"
    STUDENT_PROFILES ||--o{ STUDENT_RISK_ASSESSMENTS : "student_id"
    STUDENT_RISK_ASSESSMENTS ||--o{ STUDENT_RISK_FACTORS : "assessment_id"

    ASSISTANT_CHATS ||--o{ ASSISTANT_MESSAGES : "chat_id (ON DELETE CASCADE)"
    ASSISTANT_MESSAGES ||--o| ASSISTANT_MESSAGE_FEEDBACK : "message_id (1:1 feedback, ON DELETE CASCADE)"
```

## 2. How Many-to-Many Relationships & Hierarchies Are Resolved
- **`users` $\leftrightarrow$ `sections` (Many-to-Many) resolved by `enrollments`:** Both students taking multiple courses and teachers leading multiple sections participate through `enrollments`. A composite unique key `(section_id, user_id, role, begin_date)` allows historical drops and re-enrollments, while two partial unique indexes (`uq_enrollments_active_user_section` and `uq_enrollments_primary_teacher`) enforce that a user has at most one active enrollment per `(section_id, role)` and each section has at most one active primary teacher.
- **District Catalog vs. School Offerings (`courses` $\to$ `sections`):** Courses are registered once at the district level (`ORG-DIST-01`) so shared curricula (such as `DIST-ALG1` Algebra I) can be instantiated into school-specific `sections` at both Oakridge K-8 Academy and Oakridge High School without duplicating course metadata.
- **Role Specialization (`users` $\to$ `staff_profiles` / `student_profiles`):** Shared identity attributes (`given_name`, `family_name`, `email`, `org_id`, `role`) reside once in `users`, while student-only fields (`grade_level`, `prior_year_gpa`, `counselor_id`) and staff-only fields (`employee_number`, `department`, `hire_date`) live in separate 1:1 subtype tables to eliminate NULL sprawl.
- **Daily Attendance Grain (`student_profiles` $\times$ `school_calendar` $\to$ `attendance_records`):** Daily attendance is keyed by `(student_id, attendance_date)` referencing `school_calendar`, guaranteeing attendance is recorded at most once per student per instructional day and never inflated by multi-section schedules.
- **Hybrid RAG & Persistent Assistant Separation (`rag_documents`, `assistant_*`):** `rag_documents` is a standalone materialized knowledge-retrieval corpus (rebuilt deterministically from live PostgreSQL views/catalogs and operational definitions by `python/build_rag_index.py`) so heterogeneous document types (`schema_view`, `operational_definition`, `district_policy`, `school_summary`, `course_summary`, `counselor_summary`) share a single `pgvector(64)` HNSW + weighted `tsvector` GIN index without altering any of the 16 core 3NF tables. Multi-turn conversations normalize thread metadata (`assistant_chats`), ordered turns with structured `parts` JSONB (`assistant_messages`, `ON DELETE CASCADE`), and 1:1 per-message sentiment (`assistant_message_feedback`, `UNIQUE(message_id)` + `ON DELETE CASCADE`).

## 3. Implemented Table Dictionary (`src/db/schema.ts`)

### Core 3NF OneRoster, Telemetry, Risk Analytics & NLQ Audit Tables (16)

| Table | Primary Key | Key Unique, Index & Check Constraints | `nlq_reader` |
|---|---|---|---|
| `district_config` | `config_key` | Holds `demo_as_of_date = '2025-11-14'` and documented thresholds | `SELECT` |
| `orgs` | `org_id` | `UNIQUE(sourced_id)`, `org_type IN ('district','school')`, valid `school_level` | `SELECT` |
| `academic_sessions` | `session_id` | `UNIQUE(sourced_id)`, `session_type IN ('schoolYear','term','gradingPeriod')`, `end_date >= start_date` | `SELECT` |
| `school_calendar` | `calendar_date` | `FK term_id -> academic_sessions` | `SELECT` |
| `users` | `user_id` | `UNIQUE(sourced_id)`, `UNIQUE(email)`, `role IN ('student','teacher','counselor','administrator')` | `SELECT` |
| `staff_profiles` | `staff_id` | `FK staff_id -> users`, `UNIQUE(employee_number)` | `SELECT` |
| `student_profiles` | `student_id` | `FK student_id -> users`, `FK counselor_id -> users`, `UNIQUE(student_number)`, `grade_level BETWEEN 0 AND 12`, `prior_year_gpa BETWEEN 0 AND 4` | `SELECT` |
| `courses` | `course_id` | `UNIQUE(sourced_id)`, `UNIQUE(org_id, course_code)`, `grade_level_min..max`, `credits > 0` | `SELECT` |
| `sections` | `section_id` | `UNIQUE(sourced_id)`, `UNIQUE(school_id, term_id, section_code)`, `period_number BETWEEN 1 AND 8`, `max_capacity > 0` | `SELECT` |
| `enrollments` | `enrollment_id` | `UNIQUE(sourced_id)`, `UNIQUE(section_id, user_id, role, begin_date)`, partial unique active indexes, `end_date >= begin_date` | `SELECT` |
| `attendance_records` | `attendance_id` | `UNIQUE(student_id, attendance_date)`, status check, tardy `minutes_late > 0` consistency check | `SELECT` |
| `grade_snapshots` | `grade_snapshot_id` | `UNIQUE(enrollment_id, grading_period_id)`, `numeric_score BETWEEN 0 AND 100`, `missing_assignments >= 0` | `SELECT` |
| `risk_model_runs` | `run_id` | Stores model version, CV ROC-AUC, CV PR-AUC, JSONB feature weights | `SELECT` |
| `student_risk_assessments` | `assessment_id` | `UNIQUE(run_id, student_id)`, `risk_score BETWEEN 0 AND 1`, `behavior_embedding vector(6) NOT NULL` + HNSW cosine index (`idx_student_risk_assessments_embedding`) | `SELECT` |
| `student_risk_factors` | `(assessment_id, factor_code)` | Composite PK + `FK assessment_id -> student_risk_assessments` | `SELECT` |
| `nl_query_logs` | `query_log_id` | Audit trail for NLQ translations, SQL, latency, row count, and status (`success`/`rejected`/`error`) | **REVOKED** |

### Hybrid RAG & Persistent AI Assistant Tables (4 — `drizzle/0001_rag_and_assistant.sql`)

| Table | Primary Key | Key Unique, Index & Check Constraints | `nlq_reader` |
|---|---|---|---|
| `rag_documents` | `doc_id` | `tsv tsvector GENERATED ALWAYS` (weighted `A` title + `B` content) + GIN (`idx_rag_documents_tsv`), `embedding vector(64) NOT NULL` + HNSW cosine (`idx_rag_documents_embedding`) | `SELECT` |
| `assistant_chats` | `chat_id` | `FK user_id -> users(user_id)` (`DEFAULT 'USR-COUN-004'`), `page_context jsonb`, soft-delete `deleted_at` | **REVOKED** |
| `assistant_messages` | `message_id` | `FK chat_id -> assistant_chats(chat_id) ON DELETE CASCADE`, `role IN ('user','assistant')`, structured `parts jsonb`, btree index `idx_assistant_messages_chat_created (chat_id, created_at)` | **REVOKED** |
| `assistant_message_feedback` | `feedback_id` | `UNIQUE(message_id)` + `FK message_id -> assistant_messages ON DELETE CASCADE`, `FK user_id -> users`, `sentiment IN ('positive','neutral','negative')` | **REVOKED** |

## 4. `nlq_reader` Role Privilege Boundary (`db/sql/002_views_and_roles.sql`)
All plain-English assistant queries and `/api/nlq` executions run under the restricted PostgreSQL role **`nlq_reader`** (`default_transaction_read_only = on`, `statement_timeout = '5000ms'`, `lock_timeout = '1000ms'`):
- **Allowed (`GRANT SELECT` / `GRANT EXECUTE`):**
  - **16 tables:** `rag_documents` + 15 core educational/analytics tables (`district_config`, `orgs`, `academic_sessions`, `school_calendar`, `users`, `staff_profiles`, `student_profiles`, `courses`, `sections`, `enrollments`, `attendance_records`, `grade_snapshots`, `risk_model_runs`, `student_risk_assessments`, `student_risk_factors`).
  - **5 analytical views:** `v_student_attendance_summary`, `v_active_enrollment_grade_trends`, `v_scenario1_at_risk_students`, `v_scenario2_section_grade_equity`, `v_latest_student_risk`.
  - **3 SQL helper functions:** `demo_as_of_date()`, `score_to_letter(NUMERIC)`, `gpa_to_incoming_band(NUMERIC)`.
- **Isolated from `nlq_reader`**. The separate `k12_app` login persists chats and feedback and has insert-only access to the audit table.
  - **4 audit & conversation tables:** `nl_query_logs`, `assistant_chats`, `assistant_messages`, and `assistant_message_feedback` (also denylisted at the application layer in `src/lib/nlq/sql-guard.ts` and `src/lib/rag/orchestrator.ts`).
