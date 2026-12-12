export const FULL_READONLY_SCHEMA_GUIDE = `
PostgreSQL 17 + pgvector Read-Only Schema Reference (role: nlq_reader)

You have read-only access to the Oakridge Unified School District (SY2025-2026) database.
Every object listed below is SELECT-readable by nlq_reader.

=== 1. ANALYTICAL VIEWS (preferred for attendance, grade trends, equity, risk) ===
1) v_student_attendance_summary(
  student_id TEXT, student_number TEXT, given_name TEXT, family_name TEXT, student_name TEXT,
  school_id TEXT, school_name TEXT, grade_level SMALLINT, enrollment_date DATE,
  prior_year_gpa NUMERIC(3,2), incoming_band TEXT, counselor_id TEXT, as_of_date DATE,
  instructional_days_30d INT, attended_days_30d INT, missed_days_30d INT,
  unexcused_absences_30d INT, tardies_30d INT, attendance_rate_30d NUMERIC,
  sept_instructional_days INT, sept_missed_days INT, sept_unexcused_days INT,
  oct_missed_days INT, nov_missed_days INT,
  ytd_instructional_days INT, ytd_attended_days INT, ytd_missed_days INT, attendance_rate_ytd NUMERIC
)
2) v_active_enrollment_grade_trends(
  enrollment_id TEXT, student_id TEXT, section_id TEXT, section_code TEXT, school_id TEXT,
  course_id TEXT, course_code TEXT, course_title TEXT, subject TEXT,
  snapshot_count INT, latest_period_id TEXT, latest_score NUMERIC(5,2), latest_letter TEXT,
  previous_period_id TEXT, previous_score NUMERIC(5,2), score_delta NUMERIC(5,2),
  is_declining BOOLEAN, is_passing BOOLEAN, is_incomplete BOOLEAN, missing_assignments INT
)
   -- One row per active student enrollment. Join v_student_attendance_summary USING (student_id) for student_number, student_name and grade_level.
3) v_scenario1_at_risk_students(
  student_id TEXT, student_number TEXT, student_name TEXT, school_id TEXT, school_name TEXT,
  grade_level SMALLINT, attended_days_30d INT, instructional_days_30d INT, missed_days_30d INT,
  attendance_rate_30d NUMERIC, active_courses INT, declining_courses INT, failing_courses INT,
  incomplete_courses INT, mean_current_score NUMERIC, declining_course_details TEXT
)
   -- Already filtered to <85% attendance AND at least two declining courses. Never use this view for general grade, attendance or ML risk questions.
4) v_scenario2_section_grade_equity(
  course_id TEXT, course_code TEXT, course_title TEXT, section_id TEXT, section_code TEXT,
  school_id TEXT, school_name TEXT, period_number SMALLINT, teacher_name TEXT,
  graded_students INT, mean_raw_score NUMERIC, median_score NUMERIC, stddev_score NUMERIC,
  mean_incoming_gpa NUMERIC, expected_mean_score NUMERIC, adjusted_residual NUMERIC,
  pass_rate_pct NUMERIC, count_a INT, count_b INT, count_c INT, count_d INT, count_f INT
)
5) v_latest_student_risk(
  assessment_id BIGINT, run_id TEXT, as_of_date DATE, model_version TEXT,
  student_id TEXT, student_number TEXT, student_name TEXT, school_id TEXT, school_name TEXT,
  grade_level SMALLINT, counselor_id TEXT, risk_score NUMERIC(5,4), is_flagged BOOLEAN,
  flag_reason_summary TEXT, behavior_embedding vector(6)
)

=== 2. BASE TABLES (15 OneRoster/analytics tables + rag_documents) ===
1) district_config(config_key TEXT PK, config_value TEXT, description TEXT)
2) orgs(org_id TEXT PK, sourced_id UUID, name TEXT, org_type TEXT ['district'|'school'], school_level TEXT ['k8'|'high'|NULL], parent_org_id TEXT FK->orgs.org_id)
   -- Schools: 'ORG-HS-01' = Oakridge High School (grades 9-12), 'ORG-K8-01' = Oakridge K-8 Academy (grades 0-8; 0 = Kindergarten)
3) academic_sessions(session_id TEXT PK, sourced_id UUID, title TEXT, session_type TEXT ['schoolYear'|'term'|'gradingPeriod'], parent_session_id TEXT FK, start_date DATE, end_date DATE, period_order SMALLINT)
   -- Grading periods in Fall 2025: 'MP1-2025' (period_order 1), 'MP2-2025' (period_order 2), 'MP3-2025' (period_order 3)
4) school_calendar(calendar_date DATE PK, term_id TEXT FK->academic_sessions.session_id, is_instructional BOOLEAN, day_label TEXT)
5) users(user_id TEXT PK, sourced_id UUID, given_name TEXT, family_name TEXT, email TEXT, role TEXT ['student'|'teacher'|'counselor'|'administrator'], org_id TEXT FK->orgs.org_id, status TEXT ['active'|'inactive'])
6) staff_profiles(staff_id TEXT PK/FK->users.user_id, employee_number TEXT, department TEXT, hire_date DATE)
7) student_profiles(student_id TEXT PK/FK->users.user_id, student_number TEXT, grade_level SMALLINT [0..12], enrollment_date DATE, prior_year_gpa NUMERIC(3,2) [0..4], prior_attendance_rate NUMERIC(5,4) [0..1], counselor_id TEXT FK->users.user_id)
8) courses(course_id TEXT PK, sourced_id UUID, org_id TEXT FK->orgs.org_id, course_code TEXT, title TEXT, subject TEXT, grade_level_min SMALLINT, grade_level_max SMALLINT, credits NUMERIC(3,2))
9) sections(section_id TEXT PK, sourced_id UUID, course_id TEXT FK->courses.course_id, term_id TEXT FK->academic_sessions.session_id, school_id TEXT FK->orgs.org_id, section_code TEXT, period_number SMALLINT [1..8], room TEXT, max_capacity SMALLINT)
10) enrollments(enrollment_id TEXT PK, sourced_id UUID, section_id TEXT FK->sections.section_id, user_id TEXT FK->users.user_id, role TEXT ['student'|'teacher'], is_primary BOOLEAN, status TEXT ['active'|'dropped'|'completed'], begin_date DATE, end_date DATE)
11) attendance_records(attendance_id BIGINT PK, student_id TEXT FK->student_profiles.student_id, attendance_date DATE FK->school_calendar.calendar_date, status TEXT ['present'|'tardy'|'absent_excused'|'absent_unexcused'], minutes_late SMALLINT, recorded_by TEXT FK->users.user_id, notes TEXT)
12) grade_snapshots(grade_snapshot_id BIGINT PK, enrollment_id TEXT FK->enrollments.enrollment_id, grading_period_id TEXT FK->academic_sessions.session_id, numeric_score NUMERIC(5,2) [0..100], missing_assignments SMALLINT, recorded_at TIMESTAMPTZ, recorded_by TEXT FK->users.user_id)
13) risk_model_runs(run_id TEXT PK, as_of_date DATE, model_version TEXT, algorithm TEXT, cv_roc_auc NUMERIC(5,4), cv_pr_auc NUMERIC(5,4), feature_weights JSONB, created_at TIMESTAMPTZ)
14) student_risk_assessments(assessment_id BIGINT PK, run_id TEXT FK->risk_model_runs.run_id, student_id TEXT FK->student_profiles.student_id, risk_score NUMERIC(5,4) [0..1], is_flagged BOOLEAN, flag_reason_summary TEXT, behavior_embedding vector(6))
15) student_risk_factors(assessment_id BIGINT PK/FK->student_risk_assessments.assessment_id, factor_code TEXT PK, observed_value NUMERIC(8,4), contribution_score NUMERIC(8,4), explanation TEXT)
16) rag_documents(doc_id VARCHAR(64) PK, doc_type VARCHAR(32), title VARCHAR(200), source_ref VARCHAR(160), content TEXT, metadata JSONB, tsv TSVECTOR, embedding vector(64), updated_at TIMESTAMPTZ)

=== 3. SQL HELPER FUNCTIONS ===
- demo_as_of_date() RETURNS DATE  -- currently returns 2025-11-14
- score_to_letter(score NUMERIC) RETURNS TEXT  -- A>=90, B>=80, C>=70, D>=60, F<60
- gpa_to_incoming_band(gpa NUMERIC) RETURNS TEXT  -- Low <2.50, Medium <3.30, High >=3.30, Unknown if NULL

=== 4. STRICTLY RESTRICTED TABLES (NEVER QUERY) ===
NEVER reference: nl_query_logs, assistant_chats, assistant_messages, assistant_message_feedback, information_schema, pg_catalog, pg_roles, pg_shadow, pg_authid, pg_user, pg_stat_activity.

=== 5. SQL AUTHORING & OPERATIONAL RULES ===
- Write ONE valid PostgreSQL SELECT or WITH statement ONLY (NO semicolons, NO SQL comments -- or /* */).
- Always anchor dates to demo_as_of_date() (2025-11-14), NEVER CURRENT_DATE or NOW() for school analytics windows.
- Because queries are wrapped in SELECT * FROM (<your_sql>) AS _nlq_bounded LIMIT N, NEVER emit duplicate column names across JOINs; explicitly alias columns (and avoid SELECT * across joins).
- When returning student rows, include att.student_number and att.student_name (or sp.student_number and (u.given_name || ' ' || u.family_name) AS student_name) so the UI can link to Student 360 pages.
- Use ILIKE for case-insensitive matching on names, titles, subjects, departments, or notes.
- Subject values are English, Mathematics (math), Science, Social Studies, World Languages, Fine Arts, Technology and Physical Education. For current subject comparisons, average non-null latest_score per student and subject in v_active_enrollment_grade_trends, requiring scores in both subjects.
- For lists that may exceed 200 rows, include COUNT(*) OVER () AS total_matches in the final SELECT after filtering and grouping. The returned row count alone is limited and may understate the total.
- "Passing everything" (strict): >=1 active student enrollment, 0 incomplete active enrollments (COUNT(latest_score) = COUNT(*)), and MIN(latest_score) >= 60.00.
- "Declining course": active enrollment with >=2 grading snapshots where is_declining = TRUE (score_delta <= -5.00 pts).
- "Incomplete grades": use v_active_enrollment_grade_trends WHERE is_incomplete. These active enrollments have no grade_snapshots rows, so an inner join to grade_snapshots would exclude them.
- "Failing": latest_score < 60 in v_active_enrollment_grade_trends. Count distinct students when reporting student totals.
- "Counselor caseloads": one row per counselor, counting assigned students via student_profiles.counselor_id = users.user_id. Join orgs on orgs.org_id = users.org_id for the counselor's school. Never cross join schools.
- For nearest-neighbor behavioral similarity, use pgvector cosine distance (<=>) on v_latest_student_risk.behavior_embedding (order by embedding <=> anchor ASC, exclude the anchor student).
`;

export const RUN_READONLY_SQL_OPENAI_TOOL = {
  type: 'function' as const,
  function: {
    name: 'run_readonly_sql',
    description:
      'Execute a single read-only PostgreSQL 17 SELECT or WITH query under the restricted nlq_reader role against Oakridge USD database tables and analytical views. Automatically bounded to at most 200 rows and 5000ms timeout.',
    parameters: {
      type: 'object',
      properties: {
        sql: {
          type: 'string',
          description:
            'A single valid PostgreSQL SELECT or WITH statement. Must contain NO semicolons, NO SQL comments (-- or /* */), NO write/DDL keywords, and NO duplicate output column names when joining tables.',
        },
        interpretedQuestion: {
          type: 'string',
          description:
            'A concise plain-English description of what this SQL query retrieves or checks.',
        },
        appliedDefinitions: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Operational definitions or filters applied by this query (e.g., demo_as_of_date = 2025-11-14, declining = delta <= -5.00).',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description:
            'Optional maximum number of rows to return (between 1 and 200; default 200).',
        },
      },
      required: ['sql', 'interpretedQuestion', 'appliedDefinitions'],
    },
  },
};

export const RUN_READONLY_SQL_GEMINI_DECLARATION = {
  name: 'run_readonly_sql',
  description:
    'Execute a single read-only PostgreSQL 17 SELECT or WITH query under the restricted nlq_reader role against Oakridge USD database tables and analytical views. Automatically bounded to at most 200 rows and 5000ms timeout.',
  parameters: {
    type: 'OBJECT',
    properties: {
      sql: {
        type: 'STRING',
        description:
          'A single valid PostgreSQL SELECT or WITH statement with NO semicolons, NO SQL comments, and unique output column aliases.',
      },
      interpretedQuestion: {
        type: 'STRING',
        description: 'Plain-English summary of what this SQL query computes.',
      },
      appliedDefinitions: {
        type: 'ARRAY',
        items: { type: 'STRING' },
        description: 'Operational definitions or filters applied by the SQL query.',
      },
      limit: {
        type: 'INTEGER',
        description: 'Optional row limit from 1 to 200.',
      },
    },
    required: ['sql', 'interpretedQuestion', 'appliedDefinitions'],
  },
};
