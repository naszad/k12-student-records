-- Query 01 (Acceptance Scenario 1):
-- "Which students have attendance below 85% over the last 30 days and declining grades in at least two courses?"
--
-- Operational definitions applied:
--   * Reference date: demo_as_of_date() = 2025-11-14 (from district_config).
--   * Last 30 days window: inclusive [2025-10-16, 2025-11-14] on instructional calendar days (20 days full-term).
--   * Attendance rate: (present + tardy) / instructional days enrolled in window; strictly < 0.85.
--   * Declining course: active student enrollment with >= 2 recorded snapshots where (latest_score - previous_score) <= -5.00.

WITH as_of AS (
  SELECT demo_as_of_date() AS ref_date
),
attendance_30d AS (
  SELECT
    ar.student_id,
    COUNT(*) AS instructional_days_30d,
    COUNT(*) FILTER (WHERE ar.status IN ('present', 'tardy')) AS attended_days_30d,
    COUNT(*) FILTER (WHERE ar.status IN ('absent_excused', 'absent_unexcused')) AS missed_days_30d,
    ROUND(
      COUNT(*) FILTER (WHERE ar.status IN ('present', 'tardy'))::numeric
      / NULLIF(COUNT(*), 0),
      4
    ) AS attendance_rate_30d
  FROM attendance_records ar
  CROSS JOIN as_of
  JOIN school_calendar sc
    ON sc.calendar_date = ar.attendance_date
   AND sc.is_instructional = TRUE
  WHERE ar.attendance_date BETWEEN (as_of.ref_date - INTERVAL '29 days')::date AND as_of.ref_date
  GROUP BY ar.student_id
),
ranked_snapshots AS (
  SELECT
    gs.enrollment_id,
    sess.period_order,
    gs.numeric_score,
    LAG(gs.numeric_score) OVER (
      PARTITION BY gs.enrollment_id ORDER BY sess.period_order ASC
    ) AS previous_score,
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
),
active_course_trends AS (
  SELECT
    e.user_id AS student_id,
    c.course_code,
    rs.previous_score,
    rs.numeric_score AS latest_score,
    ROUND(rs.numeric_score - rs.previous_score, 2) AS score_delta
  FROM enrollments e
  JOIN sections s ON s.section_id = e.section_id
  JOIN courses c ON c.course_id = s.course_id
  JOIN ranked_snapshots rs
    ON rs.enrollment_id = e.enrollment_id
   AND rs.rn_desc = 1
  WHERE e.role = 'student'
    AND e.status = 'active'
    AND rs.snapshot_count >= 2
    AND (rs.numeric_score - rs.previous_score) <= -5.00
),
declining_summary AS (
  SELECT
    student_id,
    COUNT(*)::int AS declining_courses,
    STRING_AGG(
      course_code || ' (' || ROUND(previous_score, 1) || '→' || ROUND(latest_score, 1) || ')',
      ', ' ORDER BY score_delta ASC
    ) AS declining_course_details
  FROM active_course_trends
  GROUP BY student_id
)
SELECT
  sp.student_number,
  (u.given_name || ' ' || u.family_name) AS student_name,
  o.name AS school_name,
  sp.grade_level,
  a.attended_days_30d,
  a.instructional_days_30d,
  a.attendance_rate_30d,
  d.declining_courses,
  d.declining_course_details
FROM student_profiles sp
JOIN users u ON u.user_id = sp.student_id
JOIN orgs o ON o.org_id = u.org_id
JOIN attendance_30d a ON a.student_id = sp.student_id
JOIN declining_summary d ON d.student_id = sp.student_id
WHERE a.attendance_rate_30d < 0.85
  AND d.declining_courses >= 2
ORDER BY a.attendance_rate_30d ASC, d.declining_courses DESC, sp.student_number ASC;
