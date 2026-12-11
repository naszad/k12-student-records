-- Query 09: Attendance-to-Grade Correlation by School and Grade Band
-- Computes empirical Pearson correlation (CORR) between attendance and average course grades,
-- confirming that the synthetic latent factor + independent noise yields realistic imperfect correlation.

WITH student_grade_avg AS (
  SELECT
    student_id,
    COUNT(*)::int AS active_courses,
    AVG(latest_score) AS mean_current_score
  FROM v_active_enrollment_grade_trends
  WHERE latest_score IS NOT NULL
  GROUP BY student_id
)
SELECT
  att.school_name,
  CASE
    WHEN att.grade_level <= 5 THEN 'Elementary (K-5)'
    WHEN att.grade_level <= 8 THEN 'Middle (6-8)'
    ELSE 'High School (9-12)'
  END AS grade_band,
  COUNT(*)::int AS student_count,
  ROUND(AVG(att.attendance_rate_ytd) * 100, 2) AS mean_ytd_att_pct,
  ROUND(AVG(sga.mean_current_score), 2) AS mean_course_score,
  ROUND(CORR(att.attendance_rate_ytd::float, sga.mean_current_score::float)::numeric, 4) AS corr_ytd_att_score,
  ROUND(CORR(att.attendance_rate_30d::float, sga.mean_current_score::float)::numeric, 4) AS corr_30d_att_score
FROM v_student_attendance_summary att
JOIN student_grade_avg sga ON sga.student_id = att.student_id
GROUP BY
  att.school_name,
  CASE
    WHEN att.grade_level <= 5 THEN 'Elementary (K-5)'
    WHEN att.grade_level <= 8 THEN 'Middle (6-8)'
    ELSE 'High School (9-12)'
  END
ORDER BY att.school_name ASC, grade_band ASC;
