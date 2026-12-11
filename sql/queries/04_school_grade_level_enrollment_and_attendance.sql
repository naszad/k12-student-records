-- Query 04: School & Grade-Level Enrollment, Incoming GPA, and Attendance Rollup
-- Uses GROUPING SETS to report per-grade totals, school subtotals, and the district grand total.

SELECT
  COALESCE(att.school_name, 'ALL SCHOOLS (District Total)') AS school_name,
  CASE
    WHEN GROUPING(att.grade_level) = 1 THEN 'ALL GRADES'
    WHEN att.grade_level = 0 THEN 'Grade K'
    ELSE 'Grade ' || att.grade_level::text
  END AS grade_band,
  COUNT(*)::int AS student_count,
  ROUND(AVG(att.prior_year_gpa), 2) AS mean_prior_gpa,
  ROUND(AVG(att.attendance_rate_30d) * 100, 2) AS avg_30d_att_pct,
  ROUND(AVG(att.attendance_rate_ytd) * 100, 2) AS avg_ytd_att_pct,
  COUNT(*) FILTER (WHERE att.attendance_rate_30d < 0.85)::int AS students_below_85pct_30d
FROM v_student_attendance_summary att
GROUP BY GROUPING SETS (
  (att.school_name, att.grade_level),
  (att.school_name),
  ()
)
ORDER BY
  GROUPING(att.school_name) ASC,
  att.school_name ASC,
  GROUPING(att.grade_level) ASC,
  att.grade_level ASC;
