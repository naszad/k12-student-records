-- Query 07: Incomplete Grade History Audit
-- Identifies active student enrollments lacking a latest score or lacking >=2 snapshots for trend analysis.
-- Explicitly surfaces edge-case sentinels STU-EDGE-006 (Noah Kim) and STU-EDGE-007 (Hannah Okafor).

SELECT
  sp.student_number,
  (u.given_name || ' ' || u.family_name) AS student_name,
  sp.grade_level,
  gt.course_code,
  gt.section_code,
  gt.snapshot_count,
  gt.latest_period_id,
  gt.latest_score,
  CASE
    WHEN gt.snapshot_count = 0 THEN 'Missing all grade snapshots (incomplete)'
    WHEN gt.snapshot_count = 1 THEN 'Single snapshot only (cannot compute trend)'
    ELSE 'OK'
  END AS audit_status
FROM v_active_enrollment_grade_trends gt
JOIN student_profiles sp ON sp.student_id = gt.student_id
JOIN users u ON u.user_id = sp.student_id
WHERE gt.snapshot_count < 2
ORDER BY
  (sp.student_number LIKE 'STU-EDGE%') DESC,
  gt.snapshot_count ASC,
  sp.student_number ASC,
  gt.course_code ASC;
