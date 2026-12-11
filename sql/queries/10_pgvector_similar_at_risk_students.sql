-- Query 10: pgvector Cosine-Similarity Nearest Neighbors for At-Risk Behavior
-- Finds the 5 students most behaviorally similar to STU-EDGE-001 (Maya Alvarez) using
-- the 6-dimensional standardized behavior_embedding vector and HNSW cosine distance (<=>).

WITH anchor AS (
  SELECT
    lr.student_id,
    lr.behavior_embedding
  FROM v_latest_student_risk lr
  WHERE lr.student_number = 'STU-EDGE-001'
),
student_declines AS (
  SELECT
    student_id,
    COUNT(*) FILTER (WHERE is_declining)::int AS declining_courses,
    ROUND(AVG(latest_score), 2) AS mean_current_score
  FROM v_active_enrollment_grade_trends
  GROUP BY student_id
)
SELECT
  lr.student_number,
  lr.student_name,
  lr.school_name,
  lr.grade_level,
  ROUND((lr.behavior_embedding <=> anchor.behavior_embedding)::numeric, 4) AS cosine_distance,
  ROUND((1 - (lr.behavior_embedding <=> anchor.behavior_embedding))::numeric, 4) AS cosine_similarity,
  ROUND(att.attendance_rate_30d * 100, 1) AS att_30d_pct,
  COALESCE(sd.declining_courses, 0) AS declining_courses,
  sd.mean_current_score,
  lr.risk_score,
  lr.is_flagged
FROM v_latest_student_risk lr
CROSS JOIN anchor
JOIN v_student_attendance_summary att ON att.student_id = lr.student_id
LEFT JOIN student_declines sd ON sd.student_id = lr.student_id
WHERE lr.student_id <> anchor.student_id
ORDER BY lr.behavior_embedding <=> anchor.behavior_embedding ASC
LIMIT 5;
