-- Query 02 (Acceptance Scenario 2):
-- "How do grade distributions differ across sections of the same course after accounting for students' incoming performance?"
--
-- Methodology:
--   Evaluates multi-section High School courses (HS-ALG2 and HS-ENG10) at their latest snapshot (MP3-2025).
--   Accounts for incoming student preparation using course-level OLS regression of latest numeric_score
--   on prior_year_gpa (PostgreSQL REGR_SLOPE / REGR_INTERCEPT), comparing observed mean_raw_score to
--   expected_mean_score given that section's mean_incoming_gpa (adjusted_residual = raw - expected).

WITH latest_active_grades AS (
  SELECT
    s.section_id,
    s.section_code,
    s.period_number,
    c.course_id,
    c.course_code,
    c.title AS course_title,
    e.user_id AS student_id,
    sp.prior_year_gpa,
    gs.numeric_score,
    score_to_letter(gs.numeric_score) AS letter_grade,
    ROW_NUMBER() OVER (
      PARTITION BY e.enrollment_id ORDER BY sess.period_order DESC
    ) AS rn_desc
  FROM enrollments e
  JOIN sections s ON s.section_id = e.section_id
  JOIN courses c ON c.course_id = s.course_id
  JOIN student_profiles sp ON sp.student_id = e.user_id
  JOIN grade_snapshots gs ON gs.enrollment_id = e.enrollment_id
  JOIN academic_sessions sess ON sess.session_id = gs.grading_period_id
  WHERE e.role = 'student'
    AND e.status = 'active'
    AND c.course_code IN ('HS-ALG2', 'HS-ENG10')
    AND sess.end_date <= demo_as_of_date()
),
current_scores AS (
  SELECT *
  FROM latest_active_grades
  WHERE rn_desc = 1
),
course_ols AS (
  SELECT
    course_id,
    REGR_SLOPE(numeric_score, prior_year_gpa) AS ols_slope,
    REGR_INTERCEPT(numeric_score, prior_year_gpa) AS ols_intercept
  FROM current_scores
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
  cs.course_code,
  cs.section_code,
  pt.teacher_name,
  COUNT(*)::int AS graded_students,
  ROUND(AVG(cs.numeric_score), 2) AS mean_raw_score,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY cs.numeric_score))::numeric, 2) AS median_score,
  ROUND(AVG(cs.prior_year_gpa), 3) AS mean_incoming_gpa,
  ROUND((co.ols_intercept + co.ols_slope * AVG(cs.prior_year_gpa))::numeric, 2) AS expected_mean_score,
  ROUND((AVG(cs.numeric_score) - (co.ols_intercept + co.ols_slope * AVG(cs.prior_year_gpa)))::numeric, 2) AS adjusted_residual,
  ROUND((COUNT(*) FILTER (WHERE cs.numeric_score >= 60.00)::numeric / COUNT(*)) * 100, 1) AS pass_rate_pct,
  COUNT(*) FILTER (WHERE cs.letter_grade = 'A')::int AS cnt_a,
  COUNT(*) FILTER (WHERE cs.letter_grade = 'B')::int AS cnt_b,
  COUNT(*) FILTER (WHERE cs.letter_grade = 'C')::int AS cnt_c,
  COUNT(*) FILTER (WHERE cs.letter_grade = 'D')::int AS cnt_d,
  COUNT(*) FILTER (WHERE cs.letter_grade = 'F')::int AS cnt_f
FROM current_scores cs
JOIN course_ols co ON co.course_id = cs.course_id
LEFT JOIN primary_teachers pt ON pt.section_id = cs.section_id
GROUP BY
  cs.course_code, cs.section_code, pt.teacher_name,
  co.ols_intercept, co.ols_slope
ORDER BY cs.course_code ASC, adjusted_residual DESC;
