-- Query 11: Top Early-Warning Risk Factor Drivers Among Flagged Students
-- Aggregates additive log-odds factor explanations from student_risk_factors across flagged students.

SELECT
  srf.factor_code,
  COUNT(*)::int AS flagged_appearances,
  COUNT(*) FILTER (WHERE srf.contribution_score > 0)::int AS risk_increasing_count,
  ROUND(AVG(srf.observed_value), 4) AS mean_observed_value,
  ROUND(AVG(srf.contribution_score), 4) AS mean_log_odds_contribution,
  ROUND(MAX(srf.contribution_score), 4) AS max_log_odds_contribution
FROM v_latest_student_risk lr
JOIN student_risk_factors srf ON srf.assessment_id = lr.assessment_id
WHERE lr.is_flagged = TRUE
GROUP BY srf.factor_code
ORDER BY mean_log_odds_contribution DESC, risk_increasing_count DESC;
