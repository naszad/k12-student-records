-- Query 05: Counselor Caseload & Risk Distribution
-- Joins staff profiles, counselor assignments, ML risk assessments, and Scenario 1 counts.

WITH lr AS MATERIALIZED (
  SELECT student_id, is_flagged, risk_score
  FROM v_latest_student_risk
),
s1 AS MATERIALIZED (
  SELECT student_id
  FROM v_scenario1_at_risk_students
),
att AS MATERIALIZED (
  SELECT student_id, attendance_rate_30d
  FROM v_student_attendance_summary
)
SELECT
  u.user_id AS counselor_id,
  (u.given_name || ' ' || u.family_name) AS counselor_name,
  o.name AS school_name,
  sf.employee_number,
  COUNT(sp.student_id)::int AS caseload_size,
  COUNT(*) FILTER (WHERE lr.is_flagged)::int AS ml_flagged_students,
  COUNT(s1.student_id)::int AS scenario1_strict_students,
  ROUND(AVG(lr.risk_score), 4) AS mean_risk_score,
  ROUND(AVG(att.attendance_rate_30d) * 100, 2) AS mean_30d_att_pct
FROM users u
JOIN staff_profiles sf ON sf.staff_id = u.user_id
JOIN orgs o ON o.org_id = u.org_id
JOIN student_profiles sp ON sp.counselor_id = u.user_id
JOIN att ON att.student_id = sp.student_id
LEFT JOIN lr ON lr.student_id = sp.student_id
LEFT JOIN s1 ON s1.student_id = sp.student_id
WHERE u.role = 'counselor'
GROUP BY u.user_id, u.given_name, u.family_name, o.name, sf.employee_number
ORDER BY o.name ASC, ml_flagged_students DESC, caseload_size DESC;
