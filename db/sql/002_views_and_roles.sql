-- 002_views_and_roles.sql
-- Idempotent indexes, SQL helper functions, analytical views, and restricted nlq_reader role.

-- 1. Partial unique & performance indexes
CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollments_active_user_section
  ON enrollments (section_id, user_id, role)
  WHERE status = 'active';

CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollments_primary_teacher
  ON enrollments (section_id)
  WHERE role = 'teacher' AND is_primary = TRUE AND status = 'active';

CREATE INDEX IF NOT EXISTS idx_enrollments_user_role_status
  ON enrollments (user_id, role, status);

CREATE INDEX IF NOT EXISTS idx_attendance_student_date
  ON attendance_records (student_id, attendance_date);

CREATE INDEX IF NOT EXISTS idx_attendance_date_status
  ON attendance_records (attendance_date, status);

CREATE INDEX IF NOT EXISTS idx_grade_snapshots_enrollment_period
  ON grade_snapshots (enrollment_id, grading_period_id);

CREATE INDEX IF NOT EXISTS idx_student_risk_assessments_embedding
  ON student_risk_assessments USING hnsw (behavior_embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS idx_rag_documents_tsv
  ON rag_documents USING gin (tsv);

CREATE INDEX IF NOT EXISTS idx_rag_documents_embedding
  ON rag_documents USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS idx_assistant_messages_chat_created
  ON assistant_messages (chat_id, created_at);

-- 2. Operational helper functions (ensures zero derived-attribute storage in base tables)
CREATE OR REPLACE FUNCTION demo_as_of_date()
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    (SELECT config_value::date FROM district_config WHERE config_key = 'demo_as_of_date'),
    DATE '2025-11-14'
  );
$$;

CREATE OR REPLACE FUNCTION score_to_letter(score NUMERIC)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN score IS NULL THEN NULL
    WHEN score >= 90.00 THEN 'A'
    WHEN score >= 80.00 THEN 'B'
    WHEN score >= 70.00 THEN 'C'
    WHEN score >= 60.00 THEN 'D'
    ELSE 'F'
  END;
$$;

CREATE OR REPLACE FUNCTION gpa_to_incoming_band(gpa NUMERIC)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN gpa IS NULL THEN 'Unknown'
    WHEN gpa < 2.50 THEN 'Low'
    WHEN gpa < 3.30 THEN 'Medium'
    ELSE 'High'
  END;
$$;

-- 3. Analytical Views (shared semantic definitions across SQL, Python, UI, and NLQ)
CREATE OR REPLACE VIEW v_student_attendance_summary AS
WITH as_of AS MATERIALIZED (
  SELECT demo_as_of_date() AS ref_date
),
att_agg AS (
  SELECT
    ar.student_id,
    -- Last 30 calendar days window: [ref_date - 29 days, ref_date] = [2025-10-16, 2025-11-14]
    COUNT(*) FILTER (
      WHERE sc.calendar_date BETWEEN (as_of.ref_date - INTERVAL '29 days')::date AND as_of.ref_date
    )::int AS instructional_days_30d,
    COUNT(*) FILTER (
      WHERE sc.calendar_date BETWEEN (as_of.ref_date - INTERVAL '29 days')::date AND as_of.ref_date
        AND ar.status IN ('present', 'tardy')
    )::int AS attended_days_30d,
    COUNT(*) FILTER (
      WHERE sc.calendar_date BETWEEN (as_of.ref_date - INTERVAL '29 days')::date AND as_of.ref_date
        AND ar.status IN ('absent_excused', 'absent_unexcused')
    )::int AS missed_days_30d,
    COUNT(*) FILTER (
      WHERE sc.calendar_date BETWEEN (as_of.ref_date - INTERVAL '29 days')::date AND as_of.ref_date
        AND ar.status = 'absent_unexcused'
    )::int AS unexcused_absences_30d,
    COUNT(*) FILTER (
      WHERE sc.calendar_date BETWEEN (as_of.ref_date - INTERVAL '29 days')::date AND as_of.ref_date
        AND ar.status = 'tardy'
    )::int AS tardies_30d,
    -- September 2025 window: [2025-09-01, 2025-09-30]
    COUNT(*) FILTER (
      WHERE sc.calendar_date BETWEEN DATE '2025-09-01' AND DATE '2025-09-30'
    )::int AS sept_instructional_days,
    COUNT(*) FILTER (
      WHERE sc.calendar_date BETWEEN DATE '2025-09-01' AND DATE '2025-09-30'
        AND ar.status IN ('absent_excused', 'absent_unexcused')
    )::int AS sept_missed_days,
    COUNT(*) FILTER (
      WHERE sc.calendar_date BETWEEN DATE '2025-09-01' AND DATE '2025-09-30'
        AND ar.status = 'absent_unexcused'
    )::int AS sept_unexcused_days,
    -- October & November windows
    COUNT(*) FILTER (
      WHERE sc.calendar_date BETWEEN DATE '2025-10-01' AND DATE '2025-10-31'
        AND ar.status IN ('absent_excused', 'absent_unexcused')
    )::int AS oct_missed_days,
    COUNT(*) FILTER (
      WHERE sc.calendar_date BETWEEN DATE '2025-11-01' AND as_of.ref_date
        AND ar.status IN ('absent_excused', 'absent_unexcused')
    )::int AS nov_missed_days,
    -- YTD Fall through as_of_date
    COUNT(*)::int AS ytd_instructional_days,
    COUNT(*) FILTER (WHERE ar.status IN ('present', 'tardy'))::int AS ytd_attended_days,
    COUNT(*) FILTER (WHERE ar.status IN ('absent_excused', 'absent_unexcused'))::int AS ytd_missed_days
  FROM attendance_records ar
  CROSS JOIN as_of
  JOIN school_calendar sc
    ON sc.calendar_date = ar.attendance_date
   AND sc.is_instructional = TRUE
  WHERE ar.attendance_date <= as_of.ref_date
  GROUP BY ar.student_id
)
SELECT
  sp.student_id,
  sp.student_number,
  u.given_name,
  u.family_name,
  (u.given_name || ' ' || u.family_name) AS student_name,
  u.org_id AS school_id,
  o.name AS school_name,
  sp.grade_level,
  sp.enrollment_date,
  sp.prior_year_gpa,
  gpa_to_incoming_band(sp.prior_year_gpa) AS incoming_band,
  sp.counselor_id,
  as_of.ref_date AS as_of_date,
  COALESCE(aa.instructional_days_30d, 0) AS instructional_days_30d,
  COALESCE(aa.attended_days_30d, 0) AS attended_days_30d,
  COALESCE(aa.missed_days_30d, 0) AS missed_days_30d,
  COALESCE(aa.unexcused_absences_30d, 0) AS unexcused_absences_30d,
  COALESCE(aa.tardies_30d, 0) AS tardies_30d,
  ROUND(
    COALESCE(aa.attended_days_30d, 0)::numeric / NULLIF(COALESCE(aa.instructional_days_30d, 0), 0),
    4
  ) AS attendance_rate_30d,
  COALESCE(aa.sept_instructional_days, 0) AS sept_instructional_days,
  COALESCE(aa.sept_missed_days, 0) AS sept_missed_days,
  COALESCE(aa.sept_unexcused_days, 0) AS sept_unexcused_days,
  COALESCE(aa.oct_missed_days, 0) AS oct_missed_days,
  COALESCE(aa.nov_missed_days, 0) AS nov_missed_days,
  COALESCE(aa.ytd_instructional_days, 0) AS ytd_instructional_days,
  COALESCE(aa.ytd_attended_days, 0) AS ytd_attended_days,
  COALESCE(aa.ytd_missed_days, 0) AS ytd_missed_days,
  ROUND(
    COALESCE(aa.ytd_attended_days, 0)::numeric / NULLIF(COALESCE(aa.ytd_instructional_days, 0), 0),
    4
  ) AS attendance_rate_ytd
FROM student_profiles sp
CROSS JOIN as_of
JOIN users u ON u.user_id = sp.student_id
JOIN orgs o ON o.org_id = u.org_id
LEFT JOIN att_agg aa ON aa.student_id = sp.student_id;

CREATE OR REPLACE VIEW v_active_enrollment_grade_trends AS
WITH as_of AS MATERIALIZED (
  SELECT demo_as_of_date() AS ref_date
),
ranked_snaps AS (
  SELECT
    gs.enrollment_id,
    gs.grading_period_id,
    sess.period_order,
    gs.numeric_score,
    gs.missing_assignments,
    LAG(gs.numeric_score) OVER (
      PARTITION BY gs.enrollment_id ORDER BY sess.period_order ASC
    ) AS previous_score,
    LAG(gs.grading_period_id) OVER (
      PARTITION BY gs.enrollment_id ORDER BY sess.period_order ASC
    ) AS previous_period_id,
    ROW_NUMBER() OVER (
      PARTITION BY gs.enrollment_id ORDER BY sess.period_order DESC
    ) AS rn_desc,
    COUNT(*) OVER (
      PARTITION BY gs.enrollment_id
    ) AS snapshot_count
  FROM grade_snapshots gs
  JOIN academic_sessions sess ON sess.session_id = gs.grading_period_id
  CROSS JOIN as_of
  WHERE sess.end_date <= as_of.ref_date
)
SELECT
  e.enrollment_id,
  e.user_id AS student_id,
  e.section_id,
  s.section_code,
  s.school_id,
  s.course_id,
  c.course_code,
  c.title AS course_title,
  c.subject,
  COALESCE(rs.snapshot_count, 0)::int AS snapshot_count,
  rs.grading_period_id AS latest_period_id,
  rs.numeric_score AS latest_score,
  score_to_letter(rs.numeric_score) AS latest_letter,
  rs.previous_period_id,
  rs.previous_score,
  CASE
    WHEN rs.snapshot_count >= 2 THEN ROUND(rs.numeric_score - rs.previous_score, 2)
    ELSE NULL
  END AS score_delta,
  COALESCE(rs.snapshot_count >= 2 AND (rs.numeric_score - rs.previous_score) <= -5.00, FALSE) AS is_declining,
  COALESCE(rs.numeric_score IS NOT NULL AND rs.numeric_score >= 60.00, FALSE) AS is_passing,
  (rs.numeric_score IS NULL) AS is_incomplete,
  COALESCE(rs.missing_assignments, 0)::int AS missing_assignments
FROM enrollments e
JOIN sections s ON s.section_id = e.section_id
JOIN courses c ON c.course_id = s.course_id
LEFT JOIN ranked_snaps rs
  ON rs.enrollment_id = e.enrollment_id
  AND rs.rn_desc = 1
WHERE e.role = 'student'
  AND e.status = 'active';

CREATE OR REPLACE VIEW v_scenario1_at_risk_students AS
WITH student_course_agg AS (
  SELECT
    student_id,
    COUNT(*)::int AS active_courses,
    COUNT(*) FILTER (WHERE is_declining)::int AS declining_courses,
    COUNT(*) FILTER (WHERE latest_score IS NOT NULL AND latest_score < 60.00)::int AS failing_courses,
    COUNT(*) FILTER (WHERE is_incomplete)::int AS incomplete_courses,
    ROUND(AVG(latest_score), 2) AS mean_current_score,
    STRING_AGG(
      course_code || ' (' || ROUND(previous_score, 1) || '→' || ROUND(latest_score, 1) || ')',
      ', ' ORDER BY score_delta ASC
    ) FILTER (WHERE is_declining) AS declining_course_details
  FROM v_active_enrollment_grade_trends
  GROUP BY student_id
)
SELECT
  att.student_id,
  att.student_number,
  att.student_name,
  att.school_id,
  att.school_name,
  att.grade_level,
  att.attended_days_30d,
  att.instructional_days_30d,
  att.missed_days_30d,
  att.attendance_rate_30d,
  sca.active_courses,
  sca.declining_courses,
  sca.failing_courses,
  sca.incomplete_courses,
  sca.mean_current_score,
  sca.declining_course_details
FROM v_student_attendance_summary att
JOIN student_course_agg sca ON sca.student_id = att.student_id
WHERE att.attendance_rate_30d < 0.85
  AND sca.declining_courses >= 2
ORDER BY att.attendance_rate_30d ASC, sca.declining_courses DESC, att.student_number ASC;

CREATE OR REPLACE VIEW v_scenario2_section_grade_equity AS
WITH section_student_scores AS (
  SELECT
    gt.section_id,
    gt.section_code,
    gt.course_id,
    gt.course_code,
    gt.course_title,
    gt.school_id,
    o.name AS school_name,
    gt.student_id,
    gt.latest_score,
    gt.latest_letter,
    gt.is_passing,
    sp.prior_year_gpa,
    gpa_to_incoming_band(sp.prior_year_gpa) AS incoming_band
  FROM v_active_enrollment_grade_trends gt
  JOIN student_profiles sp ON sp.student_id = gt.student_id
  JOIN orgs o ON o.org_id = gt.school_id
  WHERE gt.latest_score IS NOT NULL
),
course_ols AS (
  SELECT
    course_id,
    REGR_SLOPE(latest_score, prior_year_gpa) AS ols_slope,
    REGR_INTERCEPT(latest_score, prior_year_gpa) AS ols_intercept,
    AVG(latest_score) AS course_mean_score,
    AVG(prior_year_gpa) AS course_mean_gpa
  FROM section_student_scores
  WHERE prior_year_gpa IS NOT NULL
  GROUP BY course_id
),
primary_teachers AS (
  SELECT
    e.section_id,
    (u.given_name || ' ' || u.family_name) AS teacher_name
  FROM enrollments e
  JOIN users u ON u.user_id = e.user_id
  WHERE e.role = 'teacher'
    AND e.is_primary = TRUE
    AND e.status = 'active'
)
SELECT
  sss.course_id,
  sss.course_code,
  sss.course_title,
  sss.section_id,
  sss.section_code,
  sss.school_id,
  sss.school_name,
  sec.period_number,
  pt.teacher_name,
  COUNT(*)::int AS graded_students,
  ROUND(AVG(sss.latest_score), 2) AS mean_raw_score,
  ROUND(
    (PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY sss.latest_score))::numeric,
    2
  ) AS median_score,
  ROUND(STDDEV_SAMP(sss.latest_score), 2) AS stddev_score,
  ROUND(AVG(sss.prior_year_gpa), 3) AS mean_incoming_gpa,
  ROUND(
    (co.ols_intercept + co.ols_slope * AVG(sss.prior_year_gpa))::numeric,
    2
  ) AS expected_mean_score,
  ROUND(
    (AVG(sss.latest_score) - (co.ols_intercept + co.ols_slope * AVG(sss.prior_year_gpa)))::numeric,
    2
  ) AS adjusted_residual,
  ROUND(
    (COUNT(*) FILTER (WHERE sss.is_passing)::numeric / NULLIF(COUNT(*), 0)) * 100,
    1
  ) AS pass_rate_pct,
  COUNT(*) FILTER (WHERE sss.latest_letter = 'A')::int AS count_a,
  COUNT(*) FILTER (WHERE sss.latest_letter = 'B')::int AS count_b,
  COUNT(*) FILTER (WHERE sss.latest_letter = 'C')::int AS count_c,
  COUNT(*) FILTER (WHERE sss.latest_letter = 'D')::int AS count_d,
  COUNT(*) FILTER (WHERE sss.latest_letter = 'F')::int AS count_f
FROM section_student_scores sss
JOIN sections sec ON sec.section_id = sss.section_id
LEFT JOIN course_ols co ON co.course_id = sss.course_id
LEFT JOIN primary_teachers pt ON pt.section_id = sss.section_id
GROUP BY
  sss.course_id, sss.course_code, sss.course_title,
  sss.section_id, sss.section_code, sss.school_id, sss.school_name,
  sec.period_number, pt.teacher_name, co.ols_intercept, co.ols_slope;

CREATE OR REPLACE VIEW v_latest_student_risk AS
WITH latest_run AS (
  SELECT run_id, as_of_date, model_version, algorithm, cv_roc_auc, cv_pr_auc, created_at
  FROM risk_model_runs
  ORDER BY created_at DESC
  LIMIT 1
)
SELECT
  sra.assessment_id,
  sra.run_id,
  lr.as_of_date,
  lr.model_version,
  sra.student_id,
  sp.student_number,
  (u.given_name || ' ' || u.family_name) AS student_name,
  u.org_id AS school_id,
  o.name AS school_name,
  sp.grade_level,
  sp.counselor_id,
  sra.risk_score,
  sra.is_flagged,
  sra.flag_reason_summary,
  sra.behavior_embedding
FROM latest_run lr
JOIN student_risk_assessments sra ON sra.run_id = lr.run_id
JOIN student_profiles sp ON sp.student_id = sra.student_id
JOIN users u ON u.user_id = sp.student_id
JOIN orgs o ON o.org_id = u.org_id;

-- 4. Login roles are provisioned once by setup-db.mjs, before these grants.
CREATE INDEX IF NOT EXISTS idx_assistant_chats_recent
  ON assistant_chats (user_id, updated_at DESC, created_at DESC) WHERE deleted_at IS NULL;

-- The application writer can persist conversations and append audit records only.
GRANT USAGE ON SCHEMA public TO k12_app;
GRANT SELECT, INSERT, UPDATE ON assistant_chats, assistant_message_feedback TO k12_app;
GRANT SELECT, INSERT ON assistant_messages TO k12_app;
GRANT INSERT ON nl_query_logs TO k12_app;
GRANT USAGE ON SEQUENCE nl_query_logs_query_log_id_seq TO k12_app;

ALTER ROLE nlq_reader SET default_transaction_read_only = on;
ALTER ROLE nlq_reader SET statement_timeout = '5000ms';
ALTER ROLE nlq_reader SET lock_timeout = '1000ms';

REVOKE ALL ON SCHEMA public FROM nlq_reader;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM nlq_reader;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM nlq_reader;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM nlq_reader;

GRANT USAGE ON SCHEMA public TO nlq_reader;
GRANT SELECT ON
  district_config,
  orgs,
  academic_sessions,
  school_calendar,
  users,
  staff_profiles,
  student_profiles,
  courses,
  sections,
  enrollments,
  attendance_records,
  grade_snapshots,
  risk_model_runs,
  student_risk_assessments,
  student_risk_factors,
  v_student_attendance_summary,
  v_active_enrollment_grade_trends,
  v_scenario1_at_risk_students,
  v_scenario2_section_grade_equity,
  v_latest_student_risk
TO nlq_reader;

GRANT SELECT ON rag_documents TO nlq_reader;

REVOKE ALL ON assistant_chats, assistant_messages, assistant_message_feedback FROM nlq_reader;

GRANT EXECUTE ON FUNCTION
  demo_as_of_date(),
  score_to_letter(NUMERIC),
  gpa_to_incoming_band(NUMERIC)
TO nlq_reader;
