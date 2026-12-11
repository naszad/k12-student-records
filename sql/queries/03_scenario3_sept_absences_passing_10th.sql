-- Query 03 (Acceptance Scenario 3 Independent Reference Query):
-- "Which 10th graders missed more than five days in September but are passing everything?"
--
-- Operational definitions applied directly from base tables (independent of views/NLQ generator):
--   * Grade filter: student_profiles.grade_level = 10.
--   * September 2025 missed days: instructional calendar days in [2025-09-01, 2025-09-30]
--     where attendance_records.status IN ('absent_excused', 'absent_unexcused'); strictly > 5.
--   * Passing everything (strict): >= 1 active enrollment, ZERO incomplete active enrollments
--     (every active enrollment has at least one grade snapshot), and ALL latest scores >= 60.00.

WITH sept_attendance AS (
  SELECT
    ar.student_id,
    COUNT(*) FILTER (WHERE ar.status IN ('absent_excused', 'absent_unexcused'))::int AS sept_missed_days,
    COUNT(*) FILTER (WHERE ar.status = 'absent_unexcused')::int AS sept_unexcused_days,
    COUNT(*) FILTER (WHERE ar.status = 'absent_excused')::int AS sept_excused_days,
    COUNT(*)::int AS sept_instructional_days
  FROM attendance_records ar
  JOIN school_calendar sc
    ON sc.calendar_date = ar.attendance_date
   AND sc.is_instructional = TRUE
  WHERE ar.attendance_date BETWEEN DATE '2025-09-01' AND DATE '2025-09-30'
  GROUP BY ar.student_id
),
latest_snapshot_per_enrollment AS (
  SELECT DISTINCT ON (gs.enrollment_id)
    gs.enrollment_id,
    gs.numeric_score
  FROM grade_snapshots gs
  JOIN academic_sessions sess ON sess.session_id = gs.grading_period_id
  WHERE sess.end_date <= demo_as_of_date()
  ORDER BY gs.enrollment_id, sess.period_order DESC
),
student_passing_status AS (
  SELECT
    e.user_id AS student_id,
    COUNT(*)::int AS active_courses,
    COUNT(ls.numeric_score)::int AS graded_courses,
    MIN(ls.numeric_score) AS lowest_course_score,
    ROUND(AVG(ls.numeric_score), 2) AS mean_current_score
  FROM enrollments e
  LEFT JOIN latest_snapshot_per_enrollment ls ON ls.enrollment_id = e.enrollment_id
  WHERE e.role = 'student'
    AND e.status = 'active'
  GROUP BY e.user_id
)
SELECT
  sp.student_number,
  (u.given_name || ' ' || u.family_name) AS student_name,
  o.name AS school_name,
  sp.grade_level,
  sa.sept_missed_days,
  sa.sept_unexcused_days,
  sa.sept_excused_days,
  sps.active_courses,
  sps.lowest_course_score,
  sps.mean_current_score
FROM student_profiles sp
JOIN users u ON u.user_id = sp.student_id
JOIN orgs o ON o.org_id = u.org_id
JOIN sept_attendance sa ON sa.student_id = sp.student_id
JOIN student_passing_status sps ON sps.student_id = sp.student_id
WHERE sp.grade_level = 10
  AND sa.sept_missed_days > 5
  AND sps.active_courses >= 1
  AND sps.graded_courses = sps.active_courses
  AND sps.lowest_course_score >= 60.00
ORDER BY sa.sept_missed_days DESC, sps.lowest_course_score ASC, sp.student_number ASC;
