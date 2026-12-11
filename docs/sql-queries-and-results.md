# SQL Query Portfolio & Captured Live Results

All 12 queries below were executed directly against the deterministic seeded PostgreSQL 17 database (`--seed 333`, `demo_as_of_date = 2025-11-14`) via `python/capture_sql_evidence.py`.

## Query 01 — Acceptance Scenario 1: Low 30-Day Attendance & Declining Grades

**Question:** Which students have attendance below 85% over the last 30 days and declining grades in at least two courses?
**Source:** [`sql/queries/01_scenario1_attendance_and_declining_grades.sql`](../sql/queries/01_scenario1_attendance_and_declining_grades.sql)
**Execution:** `132 rows` returned in `154.4 ms`

```sql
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
```

### Captured Output

| student_number | student_name | school_name | grade_level | attended_days_30d | instructional_days_30d | attendance_rate_30d | declining_courses | declining_course_details |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| STU-1325 | April Brown | Oakridge High School | 12 | 8 | 20 | 0.4000 | 2 | HS-PE (63.6→54.4), HS-ENG12 (65.9→57.5) |
| STU-0713 | Kelly Taylor | Oakridge High School | 9 | 9 | 20 | 0.4500 | 4 | HS-ENG9 (80.4→69.2), HS-SPAN1 (76.2→66.8), DIST-ALG1 (62.4→53.1), HS-CS1 (68.6→60.0) |
| STU-0556 | Jason Bridges | Oakridge K-8 Academy | 7 | 10 | 20 | 0.5000 | 4 | K8-ELA68 (62.1→50.9), K8-SCI68 (55.8→47.6), K8-MATH67 (64.2→56.8), K8-SOC68 (54.5→47.8) |
| STU-0732 | Gary Brown | Oakridge High School | 9 | 10 | 20 | 0.5000 | 3 | HS-ENG9 (62.8→51.7), DIST-ALG1 (64.8→54.1), HS-PE (65.5→56.7) |
| STU-0587 | Andrew Robinson | Oakridge K-8 Academy | 7 | 11 | 20 | 0.5500 | 4 | K8-MATH67 (74.8→65.8), K8-SOC68 (75.4→66.5), K8-ELA68 (66.5→59.4), K8-SCI68 (69.3→62.7) |
| STU-1150 | Amanda Duncan | Oakridge High School | 11 | 11 | 20 | 0.5500 | 4 | HS-PRECALC (64.7→54.0), HS-PHYS (71.5→61.7), HS-USHIST (65.5→56.7), HS-CS1 (63.2→55.0) |
| STU-0795 | Wesley Johnson | Oakridge High School | 9 | 11 | 20 | 0.5500 | 3 | HS-PE (62.9→53.2), DIST-ALG1 (52.8→46.0), HS-ENG9 (63.0→56.5) |
| STU-0075 | Daniel Gillespie | Oakridge K-8 Academy | 0 | 11 | 20 | 0.5500 | 2 | K8-MATH-E (71.6→62.3), K8-SOC-E (72.1→64.7) |
| STU-0737 | Micheal Miller | Oakridge High School | 9 | 11 | 20 | 0.5500 | 2 | HS-BIO (70.6→61.3), HS-CS1 (72.0→63.6) |
| STU-1102 | Jose Hopkins | Oakridge High School | 11 | 11 | 20 | 0.5500 | 2 | HS-ENG11 (75.4→66.6), HS-USHIST (78.5→70.6) |
| STU-0242 | Christopher Jones | Oakridge K-8 Academy | 3 | 12 | 20 | 0.6000 | 4 | K8-MATH-E (87.9→76.8), K8-ELA-E (89.1→80.1), K8-SCI-E (88.0→79.3), K8-SOC-E (82.8→75.9) |
| STU-0608 | James Green | Oakridge K-8 Academy | 7 | 12 | 20 | 0.6000 | 4 | K8-ELA68 (71.0→61.0), K8-MATH67 (53.9→45.7), K8-SOC68 (69.3→62.0), K8-SCI68 (67.0→60.1) |
| STU-0886 | Daniel Donovan | Oakridge High School | 9 | 12 | 20 | 0.6000 | 4 | HS-SPAN1 (65.7→56.3), DIST-ALG1 (65.0→57.0), HS-ENG9 (62.0→55.7), HS-PE (67.6→61.2) |
| STU-1224 | Kristin Ellison | Oakridge High School | 11 | 12 | 20 | 0.6000 | 4 | HS-CS1 (61.7→50.4), HS-SPAN2 (66.6→58.8), HS-ENG11 (58.4→51.0), HS-ALG2 (56.3→49.0) |
| STU-0041 | Andrew Nunez | Oakridge K-8 Academy | 0 | 12 | 20 | 0.6000 | 3 | K8-MATH-E (68.9→60.5), K8-SOC-E (63.9→55.8), K8-SCI-E (72.4→64.6) |
| STU-0160 | Joshua Armstrong | Oakridge K-8 Academy | 2 | 12 | 20 | 0.6000 | 3 | K8-ELA-E (59.3→50.4), K8-SCI-E (55.0→46.8), K8-MATH-E (58.3→50.2) |
| STU-0188 | Stephanie Perry | Oakridge K-8 Academy | 2 | 12 | 20 | 0.6000 | 3 | K8-SOC-E (66.9→58.2), K8-SCI-E (69.8→61.8), K8-ELA-E (73.4→66.8) |
| STU-1108 | Darryl Osborne | Oakridge High School | 11 | 12 | 20 | 0.6000 | 3 | HS-PHYS (65.1→55.0), HS-ENG11 (69.3→60.3), HS-CS1 (78.6→72.3) |
| STU-0146 | Fernando Mason | Oakridge K-8 Academy | 1 | 12 | 20 | 0.6000 | 2 | K8-ELA-E (75.1→63.7), K8-SCI-E (71.7→62.0) |
| STU-0414 | Matthew Taylor | Oakridge K-8 Academy | 5 | 12 | 20 | 0.6000 | 2 | K8-ELA-E (63.7→56.6), K8-MATH-E (72.3→65.6) |

*Showing first 20 of 132 total rows returned.*

## Query 02 — Acceptance Scenario 2: Section Grade Distributions Adjusted for Incoming Performance

**Question:** How do grade distributions differ across sections of the same course after accounting for students' incoming performance?
**Source:** [`sql/queries/02_scenario2_section_grade_distributions_adjusted.sql`](../sql/queries/02_scenario2_section_grade_distributions_adjusted.sql)
**Execution:** `15 rows` returned in `19.9 ms`

```sql
-- Query 02 (Acceptance Scenario 2):
-- "How do grade distributions differ across sections of the same course after accounting for students' incoming performance?"
--
-- Methodology:
--   Evaluates multi-section High School courses (HS-ALG2 and HS-ENG10) at their latest snapshot (MP3-2025).
--   Accounts for incoming student preparation using course-level OLS regression of latest numeric_score
--   on prior_year_gpa (PostgreSQL REGR_SLOPE / REGR_INTERCEPT), comparing observed mean_raw_score to
--   expected_mean_score given that section's mean_incoming_gpa (adjusted_residual = raw - expected).

WITH latest_active_grades AS (
  SELECT
    s.section_id,
    s.section_code,
    s.period_number,
    c.course_id,
    c.course_code,
    c.title AS course_title,
    e.user_id AS student_id,
    sp.prior_year_gpa,
    gs.numeric_score,
    score_to_letter(gs.numeric_score) AS letter_grade,
    ROW_NUMBER() OVER (
      PARTITION BY e.enrollment_id ORDER BY sess.period_order DESC
    ) AS rn_desc
  FROM enrollments e
  JOIN sections s ON s.section_id = e.section_id
  JOIN courses c ON c.course_id = s.course_id
  JOIN student_profiles sp ON sp.student_id = e.user_id
  JOIN grade_snapshots gs ON gs.enrollment_id = e.enrollment_id
  JOIN academic_sessions sess ON sess.session_id = gs.grading_period_id
  WHERE e.role = 'student'
    AND e.status = 'active'
    AND c.course_code IN ('HS-ALG2', 'HS-ENG10')
    AND sess.end_date <= demo_as_of_date()
),
current_scores AS (
  SELECT *
  FROM latest_active_grades
  WHERE rn_desc = 1
),
course_ols AS (
  SELECT
    course_id,
    REGR_SLOPE(numeric_score, prior_year_gpa) AS ols_slope,
    REGR_INTERCEPT(numeric_score, prior_year_gpa) AS ols_intercept
  FROM current_scores
  WHERE prior_year_gpa IS NOT NULL
  GROUP BY course_id
),
primary_teachers AS (
  SELECT
    e.section_id,
    (u.given_name || ' ' || u.family_name) AS teacher_name
  FROM enrollments e
  JOIN users u ON u.user_id = e.user_id
  WHERE e.role = 'teacher'
    AND e.is_primary = TRUE
    AND e.status = 'active'
)
SELECT
  cs.course_code,
  cs.section_code,
  pt.teacher_name,
  COUNT(*)::int AS graded_students,
  ROUND(AVG(cs.numeric_score), 2) AS mean_raw_score,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY cs.numeric_score))::numeric, 2) AS median_score,
  ROUND(AVG(cs.prior_year_gpa), 3) AS mean_incoming_gpa,
  ROUND((co.ols_intercept + co.ols_slope * AVG(cs.prior_year_gpa))::numeric, 2) AS expected_mean_score,
  ROUND((AVG(cs.numeric_score) - (co.ols_intercept + co.ols_slope * AVG(cs.prior_year_gpa)))::numeric, 2) AS adjusted_residual,
  ROUND((COUNT(*) FILTER (WHERE cs.numeric_score >= 60.00)::numeric / COUNT(*)) * 100, 1) AS pass_rate_pct,
  COUNT(*) FILTER (WHERE cs.letter_grade = 'A')::int AS cnt_a,
  COUNT(*) FILTER (WHERE cs.letter_grade = 'B')::int AS cnt_b,
  COUNT(*) FILTER (WHERE cs.letter_grade = 'C')::int AS cnt_c,
  COUNT(*) FILTER (WHERE cs.letter_grade = 'D')::int AS cnt_d,
  COUNT(*) FILTER (WHERE cs.letter_grade = 'F')::int AS cnt_f
FROM current_scores cs
JOIN course_ols co ON co.course_id = cs.course_id
LEFT JOIN primary_teachers pt ON pt.section_id = cs.section_id
GROUP BY
  cs.course_code, cs.section_code, pt.teacher_name,
  co.ols_intercept, co.ols_slope
ORDER BY cs.course_code ASC, adjusted_residual DESC;
```

### Captured Output

| course_code | section_code | teacher_name | graded_students | mean_raw_score | median_score | mean_incoming_gpa | expected_mean_score | adjusted_residual | pass_rate_pct | cnt_a | cnt_b | cnt_c | cnt_d | cnt_f |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| HS-ALG2 | HS-ALG2-05 | James Davis | 54 | 80.82 | 80.49 | 2.503 | 75.50 | 5.32 | 94.4 | 7 | 23 | 17 | 4 | 3 |
| HS-ALG2 | HS-ALG2-02 | Heather Wells | 26 | 84.94 | 86.28 | 3.280 | 82.17 | 2.77 | 96.2 | 8 | 9 | 8 | 0 | 1 |
| HS-ALG2 | HS-ALG2-07 | Olivia Haas | 25 | 72.90 | 69.47 | 1.994 | 71.14 | 1.76 | 92.0 | 2 | 5 | 5 | 11 | 2 |
| HS-ALG2 | HS-ALG2-03 | Justin Branch | 62 | 80.85 | 80.16 | 3.025 | 79.98 | 0.86 | 100.0 | 12 | 19 | 23 | 8 | 0 |
| HS-ALG2 | HS-ALG2-01 | Evan Mckenzie | 31 | 81.57 | 82.36 | 3.537 | 84.37 | -2.80 | 96.8 | 7 | 13 | 6 | 4 | 1 |
| HS-ALG2 | HS-ALG2-04 | Deborah Rios | 55 | 74.34 | 73.21 | 2.718 | 77.35 | -3.00 | 98.2 | 5 | 6 | 27 | 16 | 1 |
| HS-ALG2 | HS-ALG2-06 | Alexis Garrison | 31 | 66.00 | 67.10 | 2.163 | 72.59 | -6.60 | 77.4 | 0 | 1 | 10 | 13 | 7 |
| HS-ENG10 | HS-ENG10-05 | Nathaniel Dunn | 32 | 85.59 | 84.50 | 2.868 | 78.75 | 6.84 | 100.0 | 9 | 16 | 6 | 1 | 0 |
| HS-ENG10 | HS-ENG10-02 | Thomas Hunter | 15 | 75.67 | 75.11 | 2.185 | 72.55 | 3.12 | 100.0 | 1 | 4 | 6 | 4 | 0 |
| HS-ENG10 | HS-ENG10-04 | Kelsey May | 34 | 80.16 | 79.61 | 2.710 | 77.32 | 2.84 | 100.0 | 6 | 10 | 13 | 5 | 0 |
| HS-ENG10 | HS-ENG10-08 | John Edwards | 20 | 86.38 | 86.93 | 3.629 | 85.66 | 0.72 | 100.0 | 8 | 6 | 5 | 1 | 0 |
| HS-ENG10 | HS-ENG10-03 | Steven Stanton | 19 | 73.30 | 74.07 | 2.477 | 75.20 | -1.90 | 89.5 | 0 | 5 | 8 | 4 | 2 |
| HS-ENG10 | HS-ENG10-07 | Roger Morris | 28 | 81.86 | 85.93 | 3.460 | 84.13 | -2.27 | 96.4 | 8 | 9 | 5 | 5 | 1 |
| HS-ENG10 | HS-ENG10-06 | Helen Patton | 32 | 77.32 | 76.45 | 3.229 | 82.03 | -4.71 | 93.8 | 5 | 7 | 11 | 7 | 2 |
| HS-ENG10 | HS-ENG10-01 | Julie Graves | 20 | 67.45 | 67.38 | 2.318 | 73.76 | -6.31 | 75.0 | 0 | 2 | 7 | 6 | 5 |

## Query 03 — Acceptance Scenario 3 Reference Query: 10th Graders Missing >5 September Days While Passing All Courses

**Question:** Which 10th graders missed more than five days in September but are passing everything?
**Source:** [`sql/queries/03_scenario3_sept_absences_passing_10th.sql`](../sql/queries/03_scenario3_sept_absences_passing_10th.sql)
**Execution:** `15 rows` returned in `337.6 ms`

```sql
-- Query 03 (Acceptance Scenario 3 Independent Reference Query):
-- "Which 10th graders missed more than five days in September but are passing everything?"
--
-- Operational definitions applied directly from base tables (independent of views/NLQ generator):
--   * Grade filter: student_profiles.grade_level = 10.
--   * September 2025 missed days: instructional calendar days in [2025-09-01, 2025-09-30]
--     where attendance_records.status IN ('absent_excused', 'absent_unexcused'); strictly > 5.
--   * Passing everything (strict): >= 1 active enrollment, ZERO incomplete active enrollments
--     (every active enrollment has at least one grade snapshot), and ALL latest scores >= 60.00.

WITH sept_attendance AS (
  SELECT
    ar.student_id,
    COUNT(*) FILTER (WHERE ar.status IN ('absent_excused', 'absent_unexcused'))::int AS sept_missed_days,
    COUNT(*) FILTER (WHERE ar.status = 'absent_unexcused')::int AS sept_unexcused_days,
    COUNT(*) FILTER (WHERE ar.status = 'absent_excused')::int AS sept_excused_days,
    COUNT(*)::int AS sept_instructional_days
  FROM attendance_records ar
  JOIN school_calendar sc
    ON sc.calendar_date = ar.attendance_date
   AND sc.is_instructional = TRUE
  WHERE ar.attendance_date BETWEEN DATE '2025-09-01' AND DATE '2025-09-30'
  GROUP BY ar.student_id
),
latest_snapshot_per_enrollment AS (
  SELECT DISTINCT ON (gs.enrollment_id)
    gs.enrollment_id,
    gs.numeric_score
  FROM grade_snapshots gs
  JOIN academic_sessions sess ON sess.session_id = gs.grading_period_id
  WHERE sess.end_date <= demo_as_of_date()
  ORDER BY gs.enrollment_id, sess.period_order DESC
),
student_passing_status AS (
  SELECT
    e.user_id AS student_id,
    COUNT(*)::int AS active_courses,
    COUNT(ls.numeric_score)::int AS graded_courses,
    MIN(ls.numeric_score) AS lowest_course_score,
    ROUND(AVG(ls.numeric_score), 2) AS mean_current_score
  FROM enrollments e
  LEFT JOIN latest_snapshot_per_enrollment ls ON ls.enrollment_id = e.enrollment_id
  WHERE e.role = 'student'
    AND e.status = 'active'
  GROUP BY e.user_id
)
SELECT
  sp.student_number,
  (u.given_name || ' ' || u.family_name) AS student_name,
  o.name AS school_name,
  sp.grade_level,
  sa.sept_missed_days,
  sa.sept_unexcused_days,
  sa.sept_excused_days,
  sps.active_courses,
  sps.lowest_course_score,
  sps.mean_current_score
FROM student_profiles sp
JOIN users u ON u.user_id = sp.student_id
JOIN orgs o ON o.org_id = u.org_id
JOIN sept_attendance sa ON sa.student_id = sp.student_id
JOIN student_passing_status sps ON sps.student_id = sp.student_id
WHERE sp.grade_level = 10
  AND sa.sept_missed_days > 5
  AND sps.active_courses >= 1
  AND sps.graded_courses = sps.active_courses
  AND sps.lowest_course_score >= 60.00
ORDER BY sa.sept_missed_days DESC, sps.lowest_course_score ASC, sp.student_number ASC;
```

### Captured Output

| student_number | student_name | school_name | grade_level | sept_missed_days | sept_unexcused_days | sept_excused_days | active_courses | lowest_course_score | mean_current_score |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| STU-1054 | Joseph Baker | Oakridge High School | 10 | 13 | 10 | 3 | 6 | 75.91 | 83.63 |
| STU-0967 | Katelyn Barnett | Oakridge High School | 10 | 11 | 3 | 8 | 6 | 91.62 | 96.41 |
| STU-0929 | Mary Patton | Oakridge High School | 10 | 9 | 3 | 6 | 6 | 76.15 | 83.94 |
| STU-0903 | Richard Lopez | Oakridge High School | 10 | 9 | 2 | 7 | 6 | 85.59 | 91.60 |
| STU-0982 | Peter Ritter | Oakridge High School | 10 | 9 | 2 | 7 | 6 | 90.40 | 97.14 |
| STU-0956 | Natasha Williams | Oakridge High School | 10 | 8 | 0 | 8 | 6 | 86.14 | 92.75 |
| STU-1004 | Heather Shepherd | Oakridge High School | 10 | 7 | 3 | 4 | 6 | 66.22 | 77.40 |
| STU-1053 | Nicholas Rodriguez | Oakridge High School | 10 | 7 | 6 | 1 | 6 | 70.26 | 77.24 |
| STU-0951 | Joy Olson | Oakridge High School | 10 | 7 | 4 | 3 | 6 | 80.62 | 87.51 |
| STU-1037 | Adam Day | Oakridge High School | 10 | 6 | 4 | 2 | 6 | 62.91 | 75.29 |
| STU-1089 | Deborah Stuart | Oakridge High School | 10 | 6 | 6 | 0 | 6 | 65.87 | 74.96 |
| STU-0922 | Morgan Carlson | Oakridge High School | 10 | 6 | 2 | 4 | 6 | 67.77 | 81.64 |
| STU-0989 | David Clark | Oakridge High School | 10 | 6 | 3 | 3 | 6 | 68.00 | 77.05 |
| STU-EDGE-003 | Priya Patel | Oakridge High School | 10 | 6 | 0 | 6 | 6 | 68.50 | 80.00 |
| STU-0930 | Lauren Cannon | Oakridge High School | 10 | 6 | 1 | 5 | 6 | 74.80 | 79.95 |

## Query 04 — District & School Grade-Level Rollups (GROUPING SETS)

**Question:** How do student counts, prior GPA, 30-day attendance, and YTD attendance vary by school and grade level?
**Source:** [`sql/queries/04_school_grade_level_enrollment_and_attendance.sql`](../sql/queries/04_school_grade_level_enrollment_and_attendance.sql)
**Execution:** `16 rows` returned in `92.5 ms`

```sql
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
```

### Captured Output

| school_name | grade_band | student_count | mean_prior_gpa | avg_30d_att_pct | avg_ytd_att_pct | students_below_85pct_30d |
| --- | --- | --- | --- | --- | --- | --- |
| Oakridge High School | Grade 9 | 200 | 2.92 | 91.70 | 92.96 | 28 |
| Oakridge High School | Grade 10 | 200 | 2.91 | 92.06 | 92.02 | 30 |
| Oakridge High School | Grade 11 | 200 | 2.84 | 90.40 | 91.87 | 35 |
| Oakridge High School | Grade 12 | 200 | 2.82 | 91.30 | 92.35 | 32 |
| Oakridge High School | ALL GRADES | 800 | 2.88 | 91.36 | 92.30 | 125 |
| Oakridge K-8 Academy | Grade K | 76 | NULL | 90.92 | 91.35 | 14 |
| Oakridge K-8 Academy | Grade 1 | 78 | 2.82 | 90.38 | 91.78 | 15 |
| Oakridge K-8 Academy | Grade 2 | 78 | 2.77 | 90.51 | 91.83 | 14 |
| Oakridge K-8 Academy | Grade 3 | 78 | 2.84 | 91.86 | 92.86 | 11 |
| Oakridge K-8 Academy | Grade 4 | 78 | 2.77 | 91.28 | 92.19 | 16 |
| Oakridge K-8 Academy | Grade 5 | 78 | 2.86 | 91.92 | 92.72 | 15 |
| Oakridge K-8 Academy | Grade 6 | 78 | 2.90 | 92.12 | 93.59 | 10 |
| Oakridge K-8 Academy | Grade 7 | 78 | 2.85 | 90.90 | 92.12 | 15 |
| Oakridge K-8 Academy | Grade 8 | 78 | 2.86 | 90.77 | 92.33 | 15 |
| Oakridge K-8 Academy | ALL GRADES | 700 | 2.83 | 91.19 | 92.31 | 125 |
| ALL SCHOOLS (District Total) | ALL GRADES | 1500 | 2.86 | 91.28 | 92.31 | 250 |

## Query 05 — Counselor Caseloads & Risk Distribution

**Question:** What is each counselor's caseload size, ML-flagged alert volume, and Scenario 1 student count?
**Source:** [`sql/queries/05_counselor_caseload_and_risk_distribution.sql`](../sql/queries/05_counselor_caseload_and_risk_distribution.sql)
**Execution:** `6 rows` returned in `320.6 ms`

```sql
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
```

### Captured Output

| counselor_id | counselor_name | school_name | employee_number | caseload_size | ml_flagged_students | scenario1_strict_students | mean_risk_score | mean_30d_att_pct |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| USR-COUN-004 | Kevin Patel | Oakridge High School | EMP-C004 | 201 | 47 | 19 | 0.4181 | 90.50 |
| USR-COUN-003 | Sandra Holloway | Oakridge High School | EMP-C003 | 200 | 45 | 18 | 0.4215 | 90.88 |
| USR-COUN-006 | Trevor Williams | Oakridge High School | EMP-C006 | 199 | 43 | 14 | 0.3864 | 91.63 |
| USR-COUN-005 | Nadia Kowalski | Oakridge High School | EMP-C005 | 200 | 33 | 12 | 0.3713 | 92.46 |
| USR-COUN-001 | Teresa Gomez | Oakridge K-8 Academy | EMP-C001 | 350 | 91 | 39 | 0.4346 | 91.03 |
| USR-COUN-002 | David Park | Oakridge K-8 Academy | EMP-C002 | 350 | 80 | 30 | 0.4184 | 91.34 |

## Query 06 — Teacher Section Rosters & Pass Rates (OneRoster M:N Enrollments)

**Question:** Which 20 sections have the lowest pass rates across active student enrollments, and who is the primary teacher?
**Source:** [`sql/queries/06_teacher_section_rosters_and_pass_rates.sql`](../sql/queries/06_teacher_section_rosters_and_pass_rates.sql)
**Execution:** `20 rows` returned in `157.6 ms`

```sql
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
```

### Captured Output

| teacher_name | school_name | course_code | section_code | period_number | enrolled_students | graded_students | mean_score | pass_rate_pct | declining_students |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Nicole Davis | Oakridge K-8 Academy | K8-MATH8 | K8-MATH8-03 | 3 | 20 | 20 | 68.22 | 70.0 | 7 |
| Julie Graves | Oakridge High School | HS-ENG10 | HS-ENG10-01 | 1 | 20 | 20 | 67.45 | 75.0 | 4 |
| Alexis Garrison | Oakridge High School | HS-ALG2 | HS-ALG2-06 | 6 | 31 | 31 | 66.00 | 77.4 | 5 |
| David Wilson | Oakridge High School | HS-CHEM | HS-CHEM-06 | 6 | 15 | 15 | 72.82 | 80.0 | 1 |
| Julie Graves | Oakridge High School | HS-USHIST | HS-USHIST-06 | 6 | 29 | 29 | 72.93 | 82.8 | 4 |
| Natalie Miller | Oakridge High School | HS-GEOM | HS-GEOM-01 | 1 | 12 | 12 | 75.29 | 83.3 | 0 |
| April Hughes | Oakridge High School | HS-GEOM | HS-GEOM-05 | 5 | 6 | 6 | 80.79 | 83.3 | 0 |
| Micheal Stephens | Oakridge K-8 Academy | K8-ELA68 | K8-ELA68-05 | 5 | 26 | 26 | 74.98 | 84.6 | 7 |
| Tiffany Smith | Oakridge K-8 Academy | K8-SCI68 | K8-SCI68-07 | 1 | 26 | 26 | 76.72 | 84.6 | 5 |
| Rachel Maddox | Oakridge K-8 Academy | K8-SCI-E | K8-SCI-E-01 | 1 | 26 | 26 | 75.10 | 84.6 | 5 |
| Johnny Chung | Oakridge K-8 Academy | K8-SOC-E | K8-SOC-E-06 | 6 | 26 | 26 | 75.27 | 84.6 | 5 |
| Jonathan Bryant | Oakridge K-8 Academy | K8-ELA-E | K8-ELA-E-10 | 4 | 26 | 26 | 77.54 | 84.6 | 4 |
| Paul Olson | Oakridge K-8 Academy | K8-SCI68 | K8-SCI68-01 | 1 | 26 | 26 | 77.70 | 84.6 | 4 |
| Nicole Davis | Oakridge K-8 Academy | K8-MATH-E | K8-MATH-E-16 | 4 | 26 | 26 | 76.31 | 84.6 | 2 |
| Kenneth Adams | Oakridge High School | DIST-ALG1 | DIST-ALG1-03 | 3 | 27 | 27 | 77.10 | 85.2 | 2 |
| Kyle Mccullough | Oakridge High School | HS-CHEM | HS-CHEM-07 | 1 | 14 | 14 | 73.42 | 85.7 | 1 |
| Olivia Haas | Oakridge High School | HS-ENG9 | HS-ENG9-05 | 5 | 29 | 29 | 75.71 | 86.2 | 4 |
| John Edwards | Oakridge High School | HS-BIO | HS-BIO-04 | 4 | 29 | 29 | 74.46 | 86.2 | 3 |
| Gerald Montes | Oakridge High School | HS-BIO | HS-BIO-07 | 1 | 29 | 29 | 73.65 | 86.2 | 3 |
| Carrie Bray | Oakridge High School | HS-WHIST | HS-WHIST-01 | 1 | 32 | 32 | 77.68 | 87.5 | 2 |

## Query 07 — Incomplete Grade History Audit

**Question:** Which active student enrollments are missing grade snapshots or lack at least two snapshots for longitudinal trend calculation?
**Source:** [`sql/queries/07_incomplete_grade_history_audit.sql`](../sql/queries/07_incomplete_grade_history_audit.sql)
**Execution:** `7 rows` returned in `95.7 ms`

```sql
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
```

### Captured Output

| student_number | student_name | grade_level | course_code | section_code | snapshot_count | latest_period_id | latest_score | audit_status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| STU-EDGE-006 | Noah Kim | 10 | HS-ART1 | HS-ART1-01 | 0 | NULL | NULL | Missing all grade snapshots (incomplete) |
| STU-EDGE-006 | Noah Kim | 10 | HS-CHEM | HS-CHEM-01 | 0 | NULL | NULL | Missing all grade snapshots (incomplete) |
| STU-EDGE-007 | Hannah Okafor | 10 | HS-CHEM | HS-CHEM-01 | 0 | NULL | NULL | Missing all grade snapshots (incomplete) |
| STU-EDGE-006 | Noah Kim | 10 | HS-ALG2 | HS-ALG2-01 | 1 | MP3-2025 | 82.00 | Single snapshot only (cannot compute trend) |
| STU-EDGE-006 | Noah Kim | 10 | HS-ENG10 | HS-ENG10-01 | 1 | MP3-2025 | 78.00 | Single snapshot only (cannot compute trend) |
| STU-EDGE-006 | Noah Kim | 10 | HS-SPAN2 | HS-SPAN2-01 | 1 | MP3-2025 | 85.00 | Single snapshot only (cannot compute trend) |
| STU-EDGE-006 | Noah Kim | 10 | HS-WHIST | HS-WHIST-01 | 1 | MP3-2025 | 74.00 | Single snapshot only (cannot compute trend) |

## Query 08 — Section Transfer & Multi-Section Daily Attendance Audit

**Question:** Which students dropped one section of a course and enrolled in another section, and is their daily attendance single-counted?
**Source:** [`sql/queries/08_section_transfer_and_multi_section_audit.sql`](../sql/queries/08_section_transfer_and_multi_section_audit.sql)
**Execution:** `9 rows` returned in `101.2 ms`

```sql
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
```

### Captured Output

| student_number | student_name | course_code | dropped_section | dropped_date | active_section | active_begin_date | attended_days_30d | instructional_days_30d | attendance_rate_30d | active_section_count |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| STU-EDGE-005 | Sofia Morales | HS-ALG2 | HS-ALG2-01 | 2025-10-03 | HS-ALG2-03 | 2025-10-06 | 16 | 20 | 0.8000 | 6 |
| STU-0776 | Julie Meadows | HS-ENG9 | HS-ENG9-07 | 2025-10-03 | HS-ENG9-01 | 2025-10-06 | 19 | 20 | 0.9500 | 6 |
| STU-0873 | Charles Harris | HS-ENG9 | HS-ENG9-06 | 2025-10-03 | HS-ENG9-07 | 2025-10-06 | 19 | 20 | 0.9500 | 6 |
| STU-0970 | Christina Gillespie | HS-ENG10 | HS-ENG10-07 | 2025-10-03 | HS-ENG10-08 | 2025-10-06 | 20 | 20 | 1.0000 | 6 |
| STU-1067 | Kristen Schmidt | HS-ENG10 | HS-ENG10-06 | 2025-10-03 | HS-ENG10-07 | 2025-10-06 | 20 | 20 | 1.0000 | 6 |
| STU-1164 | Tammy Henry | HS-ENG11 | HS-ENG11-03 | 2025-10-03 | HS-ENG11-04 | 2025-10-06 | 20 | 20 | 1.0000 | 6 |
| STU-1261 | Julia Wong | HS-ENG11 | HS-ENG11-02 | 2025-10-03 | HS-ENG11-03 | 2025-10-06 | 12 | 20 | 0.6000 | 6 |
| STU-1358 | Whitney Nelson | HS-ENG12 | HS-ENG12-01 | 2025-10-03 | HS-ENG12-02 | 2025-10-06 | 19 | 20 | 0.9500 | 6 |
| STU-1455 | Carol Harmon | HS-ENG12 | HS-ENG12-07 | 2025-10-03 | HS-ENG12-01 | 2025-10-06 | 19 | 20 | 0.9500 | 6 |

## Query 09 — Attendance-to-Grade Correlation by School and Grade Band

**Question:** What is the empirical Pearson correlation between student attendance rates and average current grades across schools and grade bands?
**Source:** [`sql/queries/09_attendance_grade_correlation_by_school.sql`](../sql/queries/09_attendance_grade_correlation_by_school.sql)
**Execution:** `3 rows` returned in `191.1 ms`

```sql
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
```

### Captured Output

| school_name | grade_band | student_count | mean_ytd_att_pct | mean_course_score | corr_ytd_att_score | corr_30d_att_score |
| --- | --- | --- | --- | --- | --- | --- |
| Oakridge High School | High School (9-12) | 800 | 92.30 | 79.11 | 0.5382 | 0.5253 |
| Oakridge K-8 Academy | Elementary (K-5) | 466 | 92.12 | 77.82 | 0.5841 | 0.5593 |
| Oakridge K-8 Academy | Middle (6-8) | 234 | 92.68 | 78.73 | 0.5905 | 0.5945 |

## Query 10 — pgvector Cosine-Similarity Nearest Behavioral Neighbors

**Question:** Which 5 students exhibit the closest behavioral profile (via 6-D pgvector cosine distance) to STU-EDGE-001 (Maya Alvarez)?
**Source:** [`sql/queries/10_pgvector_similar_at_risk_students.sql`](../sql/queries/10_pgvector_similar_at_risk_students.sql)
**Execution:** `5 rows` returned in `199.3 ms`

```sql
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
```

### Captured Output

| student_number | student_name | school_name | grade_level | cosine_distance | cosine_similarity | att_30d_pct | declining_courses | mean_current_score | risk_score | is_flagged |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| STU-1139 | Daniel Keller | Oakridge High School | 11 | 0.0137 | 0.9863 | 75.0 | 3 | 75.21 | 0.9838 | True |
| STU-0242 | Christopher Jones | Oakridge K-8 Academy | 3 | 0.0156 | 0.9844 | 60.0 | 4 | 78.01 | 0.9990 | True |
| STU-1207 | Emily White | Oakridge High School | 11 | 0.0218 | 0.9782 | 70.0 | 4 | 72.40 | 0.9972 | True |
| STU-1070 | Pamela Wright | Oakridge High School | 10 | 0.0222 | 0.9778 | 80.0 | 3 | 80.71 | 0.9311 | True |
| STU-0528 | Joseph Owen | Oakridge K-8 Academy | 6 | 0.0288 | 0.9712 | 70.0 | 3 | 74.10 | 0.9913 | True |

## Query 11 — Top Early-Warning Risk Drivers Across Flagged Students

**Question:** Which observed indicators contribute most strongly to positive risk scores among flagged students?
**Source:** [`sql/queries/11_top_risk_factors_aggregation.sql`](../sql/queries/11_top_risk_factors_aggregation.sql)
**Execution:** `8 rows` returned in `6.9 ms`

```sql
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
```

### Captured Output

| factor_code | flagged_appearances | risk_increasing_count | mean_observed_value | mean_log_odds_contribution | max_log_odds_contribution |
| --- | --- | --- | --- | --- | --- |
| failing_ratio | 210 | 196 | 0.3663 | 4.1822 | 12.0906 |
| mean_grade_delta | 275 | 271 | -4.0367 | 2.9875 | 7.4644 |
| mean_latest_score | 328 | 325 | 66.3606 | 0.8854 | 2.2268 |
| avg_missing_assignments | 315 | 313 | 1.8079 | 0.5439 | 1.4257 |
| att_rate_recent | 244 | 243 | 0.7473 | 0.4366 | 1.5168 |
| tardy_rate_recent | 126 | 121 | 0.1048 | 0.2366 | 0.8147 |
| prior_year_gpa | 134 | 133 | 2.1324 | 0.1599 | 0.4227 |
| unexcused_rate_recent | 63 | 63 | 0.1524 | 0.0634 | 0.2128 |

## Query 12 — Monthly School Attendance Trends with Window LAG()

**Question:** How have monthly instructional attendance rates changed month-over-month across August–November 2025 at both schools?
**Source:** [`sql/queries/12_monthly_attendance_trend_window_analysis.sql`](../sql/queries/12_monthly_attendance_trend_window_analysis.sql)
**Execution:** `8 rows` returned in `171.7 ms`

```sql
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
```

### Captured Output

| school_name | month_label | student_day_records | attended_days | absent_days | attendance_pct | mom_delta_pct_pts |
| --- | --- | --- | --- | --- | --- | --- |
| Oakridge High School | 2025-08 | 3995 | 3742 | 253 | 93.67 | NULL |
| Oakridge High School | 2025-09 | 16779 | 15495 | 1284 | 92.35 | -1.32 |
| Oakridge High School | 2025-10 | 16787 | 15521 | 1266 | 92.46 | 0.11 |
| Oakridge High School | 2025-11 | 7200 | 6564 | 636 | 91.17 | -1.29 |
| Oakridge K-8 Academy | 2025-08 | 3500 | 3257 | 243 | 93.06 | NULL |
| Oakridge K-8 Academy | 2025-09 | 14700 | 13656 | 1044 | 92.90 | -0.16 |
| Oakridge K-8 Academy | 2025-10 | 14700 | 13530 | 1170 | 92.04 | -0.86 |
| Oakridge K-8 Academy | 2025-11 | 6300 | 5743 | 557 | 91.16 | -0.88 |
