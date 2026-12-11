-- Query 08: Section Transfer & Multi-Section Enrollment Audit
-- Finds students who dropped one section of a course and transferred into another section of the same course,
-- and verifies that daily attendance remains single-counted per student per instructional day.
-- Explicitly surfaces STU-EDGE-005 (Sofia Morales).

WITH transfer_events AS (
  SELECT
    ed.user_id AS student_id,
    sd.course_id,
    c.course_code,
    sd.section_code AS dropped_section,
    ed.end_date AS dropped_date,
    ea.section_id AS active_section_id,
    sa.section_code AS active_section,
    ea.begin_date AS active_begin_date
  FROM enrollments ed
  JOIN sections sd ON sd.section_id = ed.section_id
  JOIN courses c ON c.course_id = sd.course_id
  JOIN enrollments ea
    ON ea.user_id = ed.user_id
   AND ea.role = 'student'
   AND ea.status = 'active'
  JOIN sections sa
    ON sa.section_id = ea.section_id
   AND sa.course_id = sd.course_id
   AND sa.section_id <> sd.section_id
  WHERE ed.role = 'student'
    AND ed.status = 'dropped'
)
SELECT
  sp.student_number,
  (u.given_name || ' ' || u.family_name) AS student_name,
  te.course_code,
  te.dropped_section,
  te.dropped_date,
  te.active_section,
  te.active_begin_date,
  att.attended_days_30d,
  att.instructional_days_30d,
  att.attendance_rate_30d,
  (
    SELECT COUNT(*)
    FROM enrollments e2
    WHERE e2.user_id = sp.student_id
      AND e2.role = 'student'
      AND e2.status = 'active'
  )::int AS active_section_count
FROM transfer_events te
JOIN student_profiles sp ON sp.student_id = te.student_id
JOIN users u ON u.user_id = sp.student_id
JOIN v_student_attendance_summary att ON att.student_id = sp.student_id
ORDER BY (sp.student_number LIKE 'STU-EDGE%') DESC, sp.student_number ASC;
