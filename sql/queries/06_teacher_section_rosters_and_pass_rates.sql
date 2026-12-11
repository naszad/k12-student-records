-- Query 06: Teacher Section Rosters & Pass Rates (OneRoster M:N Enrollments)
-- Demonstrates joining teacher and student rows through the shared enrollments associative table.

SELECT
  (tu.given_name || ' ' || tu.family_name) AS teacher_name,
  o.name AS school_name,
  c.course_code,
  s.section_code,
  s.period_number,
  COUNT(gt.student_id)::int AS enrolled_students,
  COUNT(gt.latest_score)::int AS graded_students,
  ROUND(AVG(gt.latest_score), 2) AS mean_score,
  ROUND((COUNT(*) FILTER (WHERE gt.is_passing)::numeric / NULLIF(COUNT(gt.latest_score), 0)) * 100, 1) AS pass_rate_pct,
  COUNT(*) FILTER (WHERE gt.is_declining)::int AS declining_students
FROM enrollments te
JOIN users tu ON tu.user_id = te.user_id
JOIN sections s ON s.section_id = te.section_id
JOIN courses c ON c.course_id = s.course_id
JOIN orgs o ON o.org_id = s.school_id
LEFT JOIN v_active_enrollment_grade_trends gt ON gt.section_id = s.section_id
WHERE te.role = 'teacher'
  AND te.is_primary = TRUE
  AND te.status = 'active'
GROUP BY
  tu.given_name, tu.family_name, o.name, c.course_code, s.section_code, s.period_number
ORDER BY pass_rate_pct ASC NULLS LAST, declining_students DESC, s.section_code ASC
LIMIT 20;
