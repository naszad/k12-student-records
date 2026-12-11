-- Query 12: Monthly School Attendance Trends with Window LAG() Comparison
-- Tracks monthly instructional attendance rates across Aug-Nov 2025 with month-over-month deltas.

WITH monthly_att AS (
  SELECT
    o.name AS school_name,
    DATE_TRUNC('month', sc.calendar_date)::date AS month_start,
    TO_CHAR(sc.calendar_date, 'YYYY-MM') AS month_label,
    COUNT(*)::int AS student_day_records,
    COUNT(*) FILTER (WHERE ar.status IN ('present', 'tardy'))::int AS attended_days,
    COUNT(*) FILTER (WHERE ar.status IN ('absent_excused', 'absent_unexcused'))::int AS absent_days,
    ROUND(
      (COUNT(*) FILTER (WHERE ar.status IN ('present', 'tardy'))::numeric / NULLIF(COUNT(*), 0)) * 100,
      2
    ) AS attendance_pct
  FROM attendance_records ar
  JOIN school_calendar sc
    ON sc.calendar_date = ar.attendance_date
   AND sc.is_instructional = TRUE
  JOIN users u ON u.user_id = ar.student_id
  JOIN orgs o ON o.org_id = u.org_id
  WHERE ar.attendance_date <= demo_as_of_date()
  GROUP BY o.name, DATE_TRUNC('month', sc.calendar_date)::date, TO_CHAR(sc.calendar_date, 'YYYY-MM')
)
SELECT
  school_name,
  month_label,
  student_day_records,
  attended_days,
  absent_days,
  attendance_pct,
  ROUND(
    attendance_pct - LAG(attendance_pct) OVER (PARTITION BY school_name ORDER BY month_start ASC),
    2
  ) AS mom_delta_pct_pts
FROM monthly_att
ORDER BY school_name ASC, month_start ASC;
