import { InterpretedIntent, TimeWindow } from './types';

export interface GeneratedSqlPlan {
  sql: string;
  interpretedQuestion: string;
  appliedDefinitions: string[];
}

function windowColumn(window: TimeWindow, unexcusedOnly = false): {
  col: string;
  label: string;
  def: string;
} {
  switch (window) {
    case 'september_2025':
      return {
        col: unexcusedOnly ? 'att.sept_unexcused_days' : 'att.sept_missed_days',
        label: unexcusedOnly
          ? 'September 2025 unexcused absences'
          : 'September 2025 missed instructional days',
        def: unexcusedOnly
          ? 'September 2025 unexcused absences: instructional calendar days in [2025-09-01, 2025-09-30] with status = absent_unexcused (21 instructional days).'
          : 'September 2025 missed days: instructional calendar days in [2025-09-01, 2025-09-30] with status IN (absent_excused, absent_unexcused) out of 21 instructional days.',
      };
    case 'october_2025':
      return {
        col: 'att.oct_missed_days',
        label: 'October 2025 missed instructional days',
        def: 'October 2025 missed days: instructional days in [2025-10-01, 2025-10-31] with status IN (absent_excused, absent_unexcused).',
      };
    case 'november_2025':
      return {
        col: 'att.nov_missed_days',
        label: 'November 2025 missed instructional days (through 2025-11-14)',
        def: 'November 2025 missed days: instructional days in [2025-11-01, 2025-11-14] with status IN (absent_excused, absent_unexcused).',
      };
    case 'ytd':
      return {
        col: 'att.ytd_missed_days',
        label: 'Fall YTD missed instructional days (through 2025-11-14)',
        def: 'Fall YTD missed days: instructional days from term start (2025-08-25) through demo_as_of_date (2025-11-14).',
      };
    case 'last_30_days':
    default:
      return {
        col: unexcusedOnly ? 'att.unexcused_absences_30d' : 'att.missed_days_30d',
        label: unexcusedOnly
          ? 'last 30 days unexcused absences'
          : 'last 30 days missed instructional days',
        def: 'Last 30 days window: inclusive [2025-10-16, 2025-11-14] anchored to demo_as_of_date = 2025-11-14 (20 instructional days for full-term students).',
      };
  }
}

export function generateSqlFromIntent(intent: InterpretedIntent): GeneratedSqlPlan {
  if (intent.type === 'section_comparison') {
    const courseCode = intent.courseCode ?? 'HS-ALG2';
    const sql = `SELECT
  course_code,
  course_title,
  section_code,
  teacher_name,
  period_number,
  graded_students,
  mean_raw_score,
  median_score,
  mean_incoming_gpa,
  expected_mean_score,
  adjusted_residual,
  pass_rate_pct,
  count_a,
  count_b,
  count_c,
  count_d,
  count_f
FROM v_scenario2_section_grade_equity
WHERE course_code = '${courseCode}'
ORDER BY adjusted_residual DESC, section_code ASC`;

    return {
      sql,
      interpretedQuestion: `Compare grade distributions and incoming-GPA-adjusted residuals across all sections of ${courseCode} as of 2025-11-14.`,
      appliedDefinitions: [
        'Grade baseline: latest recorded numeric_score (MP3-2025) on active enrollments.',
        'Incoming performance adjustment: course-level OLS regression (REGR_SLOPE / REGR_INTERCEPT) of latest score on student_profiles.prior_year_gpa.',
        'Adjusted residual = section mean_raw_score - expected_mean_score.',
      ],
    };
  }

  if (intent.type === 'counselor_caseload') {
    const sql = `SELECT
  (u.given_name || ' ' || u.family_name) AS counselor_name,
  o.name AS school_name,
  COUNT(sp.student_id)::int AS caseload_size,
  COUNT(*) FILTER (WHERE lr.is_flagged)::int AS flagged_at_risk_students,
  ROUND(AVG(lr.risk_score), 4) AS mean_risk_score,
  ROUND(AVG(att.attendance_rate_30d) * 100, 2) AS mean_30d_att_pct
FROM users u
JOIN orgs o ON o.org_id = u.org_id
JOIN student_profiles sp ON sp.counselor_id = u.user_id
JOIN v_student_attendance_summary att ON att.student_id = sp.student_id
LEFT JOIN v_latest_student_risk lr ON lr.student_id = sp.student_id
WHERE u.role = 'counselor'
GROUP BY u.user_id, u.given_name, u.family_name, o.name
ORDER BY o.name ASC, flagged_at_risk_students DESC`;

    return {
      sql,
      interpretedQuestion: 'Summarize counselor caseload sizes, ML at-risk flags, and 30-day attendance across both schools.',
      appliedDefinitions: [
        'Caseload: active students assigned via student_profiles.counselor_id.',
        'Flagged at-risk: latest risk_model_runs assessment where is_flagged = TRUE.',
      ],
    };
  }

  if (intent.type === 'school_summary') {
    const sql = `SELECT
  att.school_name,
  CASE WHEN att.grade_level = 0 THEN 'K' ELSE att.grade_level::text END AS grade,
  COUNT(*)::int AS student_count,
  ROUND(AVG(att.prior_year_gpa), 2) AS mean_prior_gpa,
  ROUND(AVG(att.attendance_rate_30d) * 100, 2) AS avg_30d_att_pct,
  ROUND(AVG(att.attendance_rate_ytd) * 100, 2) AS avg_ytd_att_pct
FROM v_student_attendance_summary att
GROUP BY att.school_name, att.grade_level
ORDER BY att.school_name ASC, att.grade_level ASC`;

    return {
      sql,
      interpretedQuestion: 'Summarize student counts, prior-year GPA, and attendance rates by school and grade level.',
      appliedDefinitions: [
        'Reference date: demo_as_of_date = 2025-11-14.',
        'Attendance rate = (present + tardy) / enrolled instructional days.',
      ],
    };
  }

  if (intent.type === 'risk_model_summary') {
    const sql = `WITH latest_run AS (
  SELECT run_id, as_of_date, model_version, algorithm, cv_roc_auc, cv_pr_auc, created_at
  FROM risk_model_runs
  ORDER BY created_at DESC
  LIMIT 1
),
factor_stats AS (
  SELECT
    srf.factor_code,
    COUNT(*)::int AS students_affected,
    ROUND(AVG(srf.contribution_score), 4) AS mean_log_odds_contribution,
    ROUND(AVG(ABS(srf.contribution_score)), 4) AS mean_abs_contribution,
    ROUND(MIN(srf.observed_value), 3) AS min_observed,
    ROUND(MAX(srf.observed_value), 3) AS max_observed
  FROM student_risk_factors srf
  JOIN student_risk_assessments sra ON sra.assessment_id = srf.assessment_id
  JOIN latest_run lr ON lr.run_id = sra.run_id
  GROUP BY srf.factor_code
)
SELECT
  lr.run_id,
  lr.model_version,
  lr.algorithm,
  lr.as_of_date::text AS as_of_date,
  lr.cv_roc_auc,
  lr.cv_pr_auc,
  fs.factor_code,
  fs.students_affected,
  fs.mean_log_odds_contribution,
  fs.mean_abs_contribution,
  fs.min_observed,
  fs.max_observed
FROM latest_run lr
JOIN factor_stats fs ON TRUE
ORDER BY fs.mean_abs_contribution DESC, fs.factor_code ASC`;

    return {
      sql,
      interpretedQuestion:
        'Retrieve the latest early-warning risk model cross-validation metrics (ROC-AUC, PR-AUC) and per-factor log-odds contributions.',
      appliedDefinitions: [
        'Source tables: risk_model_runs, student_risk_assessments, and student_risk_factors.',
        'Hidden data-generation latent factor z_i is never included in schema or model features.',
      ],
    };
  }

  if (intent.type === 'dropped_enrollments') {
    const schoolCond = intent.schoolId ? `\n  AND u.org_id = '${intent.schoolId}'` : '';
    const sql = `SELECT
  sp.student_number,
  (u.given_name || ' ' || u.family_name) AS student_name,
  sp.grade_level,
  o.name AS school_name,
  c.course_code,
  c.title AS course_title,
  s.section_code,
  e.begin_date::text AS begin_date,
  e.end_date::text AS end_date
FROM enrollments e
JOIN sections s ON s.section_id = e.section_id
JOIN courses c ON c.course_id = s.course_id
JOIN users u ON u.user_id = e.user_id
JOIN student_profiles sp ON sp.student_id = u.user_id
JOIN orgs o ON o.org_id = u.org_id
WHERE e.role = 'student'
  AND e.status = 'dropped'${schoolCond}
ORDER BY e.end_date DESC NULLS LAST, sp.student_number ASC`;

    return {
      sql,
      interpretedQuestion:
        'List dropped student section enrollments (transfers/schedule changes) with start and end dates.',
      appliedDefinitions: [
        "Filter: enrollments.role = 'student' AND enrollments.status = 'dropped'.",
      ],
    };
  }

  if (intent.type === 'calendar_days') {
    if (intent.calendarMode === 'monthly_counts') {
      const sql = `SELECT
  TO_CHAR(sc.calendar_date, 'YYYY-MM') AS month,
  TRIM(TO_CHAR(sc.calendar_date, 'Month YYYY')) AS month_label,
  COUNT(*) FILTER (WHERE sc.is_instructional)::int AS instructional_days,
  COUNT(*) FILTER (WHERE NOT sc.is_instructional)::int AS non_instructional_days,
  COUNT(*)::int AS total_calendar_days
FROM school_calendar sc
GROUP BY TO_CHAR(sc.calendar_date, 'YYYY-MM'), TRIM(TO_CHAR(sc.calendar_date, 'Month YYYY'))
ORDER BY month ASC`;
      return {
        sql,
        interpretedQuestion:
          'Summarize instructional and non-instructional calendar day counts by month in school_calendar.',
        appliedDefinitions: ['Source: school_calendar for Fall 2025 instructional term.'],
      };
    }

    const sql = `SELECT
  sc.calendar_date::text AS calendar_date,
  TRIM(TO_CHAR(sc.calendar_date, 'Day')) AS weekday,
  sc.day_label,
  sc.term_id
FROM school_calendar sc
WHERE sc.is_instructional = FALSE
  AND EXTRACT(DOW FROM sc.calendar_date) NOT IN (0, 6)
ORDER BY sc.calendar_date ASC`;
    return {
      sql,
      interpretedQuestion:
        'List weekday holidays, teacher workdays, and breaks marked non-instructional in school_calendar.',
      appliedDefinitions: [
        'Excludes Saturdays and Sundays so district holidays and breaks are highlighted clearly.',
      ],
    };
  }

  if (intent.type === 'teacher_sections') {
    const conditions = ["u.role = 'teacher'"];
    if (intent.schoolId) conditions.push(`u.org_id = '${intent.schoolId}'`);
    if (intent.departmentFilter) {
      const safeDept = intent.departmentFilter.replace(/[^a-zA-Z0-9 ]/g, '');
      conditions.push(`sp.department ILIKE '%${safeDept}%'`);
    }
    const dir = intent.sortDirection === 'asc' ? 'ASC' : 'DESC';
    const sql = `SELECT
  (u.given_name || ' ' || u.family_name) AS teacher_name,
  sp.department,
  o.name AS school_name,
  COUNT(DISTINCT e.section_id)::int AS sections_taught,
  COALESCE(COUNT(DISTINCT CASE WHEN stu_e.status = 'active' THEN stu_e.user_id END), 0)::int AS active_students,
  STRING_AGG(DISTINCT c.course_code, ', ' ORDER BY c.course_code) AS courses_taught
FROM users u
JOIN staff_profiles sp ON sp.staff_id = u.user_id
JOIN orgs o ON o.org_id = u.org_id
LEFT JOIN enrollments e ON e.user_id = u.user_id AND e.role = 'teacher' AND e.status = 'active'
LEFT JOIN sections s ON s.section_id = e.section_id
LEFT JOIN courses c ON c.course_id = s.course_id
LEFT JOIN enrollments stu_e ON stu_e.section_id = s.section_id AND stu_e.role = 'student'
WHERE ${conditions.join('\n  AND ')}
GROUP BY u.user_id, u.given_name, u.family_name, sp.department, o.name
ORDER BY sections_taught ${dir}, active_students DESC, teacher_name ASC`;

    return {
      sql,
      interpretedQuestion:
        'Summarize teachers, their departments, active sections taught, total active students, and course codes.',
      appliedDefinitions: [
        "Joins users (role = 'teacher') -> staff_profiles -> enrollments -> sections -> courses.",
      ],
    };
  }

  if (intent.type === 'tardy_leaders') {
    const conds: string[] = ['ar.attendance_date <= ref.ref_date'];
    if (intent.schoolId) conds.push(`att.school_id = '${intent.schoolId}'`);
    if (intent.gradeLevels?.length) conds.push(`att.grade_level IN (${intent.gradeLevels.join(', ')})`);
    const dir = intent.sortDirection === 'asc' ? 'ASC' : 'DESC';
    const sql = `SELECT
  att.student_number,
  att.student_name,
  att.school_name,
  att.grade_level,
  COUNT(*) FILTER (WHERE ar.status = 'tardy')::int AS ytd_tardies,
  COALESCE(SUM(ar.minutes_late) FILTER (WHERE ar.status = 'tardy'), 0)::int AS total_minutes_late,
  att.tardies_30d,
  att.attendance_rate_30d
FROM v_student_attendance_summary att
JOIN attendance_records ar ON ar.student_id = att.student_id
CROSS JOIN (SELECT demo_as_of_date() AS ref_date) ref
WHERE ${conds.join('\n  AND ')}
GROUP BY
  att.student_number, att.student_name, att.school_name, att.grade_level,
  att.tardies_30d, att.attendance_rate_30d
HAVING COUNT(*) FILTER (WHERE ar.status = 'tardy') > 0
ORDER BY ytd_tardies ${dir}, total_minutes_late ${dir}, att.student_number ASC`;

    return {
      sql,
      interpretedQuestion:
        'Rank students by YTD tardy count and cumulative minutes late through 2025-11-14.',
      appliedDefinitions: [
        "Filter: attendance_records.status = 'tardy' up to demo_as_of_date() = 2025-11-14.",
      ],
    };
  }

  if (intent.type === 'gpa_ranking') {
    const conds: string[] = ['att.prior_year_gpa IS NOT NULL'];
    if (intent.schoolId) conds.push(`att.school_id = '${intent.schoolId}'`);
    if (intent.gradeLevels?.length) conds.push(`att.grade_level IN (${intent.gradeLevels.join(', ')})`);
    const dir = intent.sortDirection === 'asc' ? 'ASC' : 'DESC';
    const sql = `SELECT
  att.student_number,
  att.student_name,
  att.school_name,
  att.grade_level,
  att.prior_year_gpa,
  att.incoming_band,
  att.attendance_rate_30d,
  ROUND(AVG(gt.latest_score), 2) AS current_mean_score
FROM v_student_attendance_summary att
LEFT JOIN v_active_enrollment_grade_trends gt ON gt.student_id = att.student_id
WHERE ${conds.join('\n  AND ')}
GROUP BY
  att.student_number, att.student_name, att.school_name, att.grade_level,
  att.prior_year_gpa, att.incoming_band, att.attendance_rate_30d
ORDER BY att.prior_year_gpa ${dir}, current_mean_score DESC NULLS LAST, att.student_number ASC`;

    return {
      sql,
      interpretedQuestion:
        'Rank students with recorded prior_year_gpa alongside their incoming performance band and current mean score.',
      appliedDefinitions: [
        'Uses gpa_to_incoming_band(prior_year_gpa) and latest active numeric_score averages.',
      ],
    };
  }

  if (intent.type === 'section_schedule') {
    const conds: string[] = [];
    if (intent.periodNumber) conds.push(`s.period_number = ${intent.periodNumber}`);
    if (intent.schoolId) conds.push(`s.school_id = '${intent.schoolId}'`);
    const whereBlock = conds.length > 0 ? `\nWHERE ${conds.join('\n  AND ')}` : '';
    const sql = `SELECT
  s.section_code,
  c.course_code,
  c.title AS course_title,
  c.subject,
  o.name AS school_name,
  s.period_number,
  s.room,
  s.max_capacity,
  COUNT(e.enrollment_id) FILTER (WHERE e.role = 'student' AND e.status = 'active')::int AS enrolled_students,
  (s.max_capacity - COUNT(e.enrollment_id) FILTER (WHERE e.role = 'student' AND e.status = 'active'))::int AS open_seats,
  MAX(CASE WHEN e.role = 'teacher' AND e.is_primary AND e.status = 'active' THEN (u.given_name || ' ' || u.family_name) END) AS primary_teacher
FROM sections s
JOIN courses c ON c.course_id = s.course_id
JOIN orgs o ON o.org_id = s.school_id
LEFT JOIN enrollments e ON e.section_id = s.section_id
LEFT JOIN users u ON u.user_id = e.user_id${whereBlock}
GROUP BY s.section_id, s.section_code, c.course_code, c.title, c.subject, o.name, s.period_number, s.room, s.max_capacity
ORDER BY s.period_number ASC, s.section_code ASC`;

    return {
      sql,
      interpretedQuestion:
        'List active section schedules with period number, room, capacity, current enrollment count, open seats, and primary teacher.',
      appliedDefinitions: [
        "Enrolled students count active enrollments with role = 'student'.",
      ],
    };
  }

  if (intent.type === 'course_catalog') {
    const conds: string[] = [];
    if (intent.subjectFilter) {
      const safeSubj = intent.subjectFilter.replace(/[^a-zA-Z ]/g, '');
      conds.push(`c.subject = '${safeSubj}'`);
    }
    if (intent.schoolId) {
      conds.push(
        `(c.org_id = '${intent.schoolId}' OR EXISTS (SELECT 1 FROM sections sec WHERE sec.course_id = c.course_id AND sec.school_id = '${intent.schoolId}'))`,
      );
    }
    const whereBlock = conds.length > 0 ? `\nWHERE ${conds.join('\n  AND ')}` : '';
    const dir = intent.sortDirection === 'desc' ? 'DESC' : 'ASC';
    const orderExpr =
      intent.courseRankBy === 'pass_rate'
        ? `ga.avg_pass_rate_pct ${dir} NULLS LAST, c.course_code ASC`
        : intent.courseRankBy === 'mean_score'
          ? `ga.avg_score ${dir} NULLS LAST, c.course_code ASC`
          : intent.courseRankBy === 'enrollment'
            ? `enrolled_students ${dir}, c.course_code ASC`
            : 'c.subject ASC, c.grade_level_min ASC, c.course_code ASC';

    const sql = `WITH section_agg AS (
  SELECT
    s.course_id,
    COUNT(DISTINCT s.section_id)::int AS section_count,
    COUNT(e.enrollment_id) FILTER (WHERE e.role = 'student' AND e.status = 'active')::int AS enrolled_students
  FROM sections s
  LEFT JOIN enrollments e ON e.section_id = s.section_id
  GROUP BY s.course_id
),
grade_agg AS (
  SELECT
    course_id,
    ROUND(AVG(mean_raw_score), 2) AS avg_score,
    ROUND(AVG(pass_rate_pct), 1) AS avg_pass_rate_pct
  FROM v_scenario2_section_grade_equity
  GROUP BY course_id
)
SELECT
  c.course_code,
  c.title AS course_title,
  c.subject,
  o.name AS offering_org,
  c.grade_level_min,
  c.grade_level_max,
  c.credits,
  COALESCE(sa.section_count, 0)::int AS sections,
  COALESCE(sa.enrolled_students, 0)::int AS enrolled_students,
  ga.avg_score,
  ga.avg_pass_rate_pct
FROM courses c
JOIN orgs o ON o.org_id = c.org_id
LEFT JOIN section_agg sa ON sa.course_id = c.course_id
LEFT JOIN grade_agg ga ON ga.course_id = c.course_id${whereBlock}
ORDER BY ${orderExpr}`;

    return {
      sql,
      interpretedQuestion:
        'List Oakridge USD courses with subject, grade range, credits, section count, active enrollment, mean score, and pass rate.',
      appliedDefinitions: [
        'Performance metrics aggregate v_scenario2_section_grade_equity across active graded sections as of 2025-11-14.',
      ],
    };
  }

  if (intent.type === 'subject_comparison' && intent.subjectComparison) {
    const safeSubjA = intent.subjectComparison.subjectA.replace(/[^a-zA-Z ]/g, '');
    const safeSubjB = intent.subjectComparison.subjectB.replace(/[^a-zA-Z ]/g, '');
    const slugA = safeSubjA.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const slugB = safeSubjB.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const colA = slugA === 'mathematics' ? 'math_avg' : `${slugA}_avg`;
    const colB = slugB === 'mathematics' ? 'math_avg' : `${slugB}_avg`;
    const op = intent.subjectComparison.op;

    const conds: string[] = [
      `s.${colA} IS NOT NULL`,
      `s.${colB} IS NOT NULL`,
      `s.${colA} ${op} s.${colB}`,
    ];
    if (intent.schoolId) conds.push(`att.school_id = '${intent.schoolId}'`);
    if (intent.gradeLevels?.length) conds.push(`att.grade_level IN (${intent.gradeLevels.join(', ')})`);

    const sql = `WITH subj_scores AS (
  SELECT
    student_id,
    ROUND(AVG(latest_score) FILTER (WHERE subject = '${safeSubjA}'), 2) AS ${colA},
    ROUND(AVG(latest_score) FILTER (WHERE subject = '${safeSubjB}'), 2) AS ${colB}
  FROM v_active_enrollment_grade_trends
  WHERE latest_score IS NOT NULL
  GROUP BY student_id
)
SELECT
  att.student_number,
  att.student_name,
  att.school_name,
  att.grade_level,
  s.${colA},
  s.${colB},
  ROUND(s.${colA} - s.${colB}, 2) AS score_diff
FROM subj_scores s
JOIN v_student_attendance_summary att ON att.student_id = s.student_id
WHERE ${conds.join('\n  AND ')}
ORDER BY ABS(s.${colA} - s.${colB}) DESC, att.student_number ASC`;

    return {
      sql,
      interpretedQuestion: `Find active students whose mean latest score in ${safeSubjA} is ${op} ${safeSubjB} as of 2025-11-14.`,
      appliedDefinitions: [
        `Compares per-student mean latest numeric_score across active graded courses in ${safeSubjA} vs. ${safeSubjB} (score_diff = ${colA} - ${colB}).`,
      ],
    };
  }

  if (intent.type === 'subject_score_filter' && intent.subjectScoreFilter) {
    const safeSubj = intent.subjectScoreFilter.subject.replace(/[^a-zA-Z ]/g, '');
    const op = intent.subjectScoreFilter.op;
    const scoreVal = Number(intent.subjectScoreFilter.score);
    const sortDir = op === '<' || op === '<=' ? 'ASC' : 'DESC';

    const conds: string[] = [`sa.subject_avg_score ${op} ${scoreVal}`];
    if (intent.schoolId) conds.push(`att.school_id = '${intent.schoolId}'`);
    if (intent.gradeLevels?.length) conds.push(`att.grade_level IN (${intent.gradeLevels.join(', ')})`);

    const sql = `WITH subj_agg AS (
  SELECT
    student_id,
    COUNT(*)::int AS courses_in_subject,
    ROUND(AVG(latest_score), 2) AS subject_avg_score
  FROM v_active_enrollment_grade_trends
  WHERE subject = '${safeSubj}'
    AND latest_score IS NOT NULL
  GROUP BY student_id
)
SELECT
  att.student_number,
  att.student_name,
  att.school_name,
  att.grade_level,
  '${safeSubj}'::text AS subject_name,
  sa.courses_in_subject,
  sa.subject_avg_score,
  att.attendance_rate_30d
FROM subj_agg sa
JOIN v_student_attendance_summary att ON att.student_id = sa.student_id
WHERE ${conds.join('\n  AND ')}
ORDER BY sa.subject_avg_score ${sortDir}, att.student_number ASC`;

    return {
      sql,
      interpretedQuestion: `Find active students with average ${safeSubj} score ${op} ${scoreVal} as of 2025-11-14.`,
      appliedDefinitions: [
        `Aggregates latest active numeric_score in courses with subject = '${safeSubj}'.`,
      ],
    };
  }

  // Compositional student_filter query
  const selectCols: string[] = [
    'att.student_number',
    'att.student_name',
    'att.school_name',
    'att.grade_level',
  ];
  const whereClauses: string[] = [];
  const orderClauses: string[] = [];
  const descParts: string[] = [];
  const defs: string[] = [];

  let needGrades = Boolean(intent.academicFilter || intent.decliningCoursesFilter);
  let needRisk = Boolean(intent.riskFilter);

  if (intent.gradeLevels?.length) {
    const list = intent.gradeLevels.join(', ');
    whereClauses.push(`att.grade_level IN (${list})`);
    const label = intent.gradeLevels.map((g) => (g === 0 ? 'K' : `${g}th`)).join(', ');
    descParts.push(`in grade ${label}`);
  }

  if (intent.schoolId) {
    whereClauses.push(`att.school_id = '${intent.schoolId}'`);
    descParts.push(
      intent.schoolId === 'ORG-HS-01' ? 'at Oakridge High School' : 'at Oakridge K-8 Academy',
    );
  }

  if (intent.absenceFilter) {
    const { window, op, days, unexcusedOnly } = intent.absenceFilter;
    const wc = windowColumn(window, Boolean(unexcusedOnly));
    if (window === 'september_2025') {
      selectCols.push('att.sept_missed_days', 'att.sept_unexcused_days');
    } else if (window === 'last_30_days') {
      selectCols.push('att.missed_days_30d', 'att.unexcused_absences_30d', 'att.attendance_rate_30d');
    } else {
      selectCols.push(wc.col);
    }
    whereClauses.push(`${wc.col} ${op} ${days}`);
    orderClauses.push(`${wc.col} DESC`);
    descParts.push(`with ${wc.label} ${op} ${days}`);
    defs.push(wc.def);
  }

  if (intent.attendanceRateFilter) {
    const { window, op, rate } = intent.attendanceRateFilter;
    const col = window === 'ytd' ? 'att.attendance_rate_ytd' : 'att.attendance_rate_30d';
    if (!selectCols.includes('att.attended_days_30d') && window === 'last_30_days') {
      selectCols.push('att.attended_days_30d', 'att.instructional_days_30d', 'att.attendance_rate_30d');
    } else if (window === 'ytd') {
      selectCols.push('att.ytd_attended_days', 'att.ytd_instructional_days', 'att.attendance_rate_ytd');
    }
    whereClauses.push(`${col} ${op} ${rate.toFixed(4)}`);
    orderClauses.push(`${col} ASC`);
    descParts.push(
      `with ${window === 'ytd' ? 'YTD' : '30-day'} attendance rate ${op} ${(rate * 100).toFixed(1)}%`,
    );
    defs.push(
      'Attendance rate = (present + tardy) / instructional days enrolled in window (2025-10-16 to 2025-11-14 for 30-day window).',
    );
  }

  if (intent.decliningCoursesFilter) {
    const { op, count } = intent.decliningCoursesFilter;
    selectCols.push('gs.declining_courses', 'gs.declining_course_details');
    whereClauses.push(`gs.declining_courses ${op} ${count}`);
    orderClauses.push('gs.declining_courses DESC');
    descParts.push(`with declining grades in ${op} ${count} active courses`);
    defs.push(
      'Declining course: active student enrollment with >= 2 snapshots where (latest_score - previous_score) <= -5.00 percentage points.',
    );
  }

  if (intent.academicFilter) {
    if (intent.academicFilter.mode === 'passing_all') {
      selectCols.push('gs.active_courses', 'gs.lowest_course_score', 'gs.mean_current_score');
      whereClauses.push(
        'gs.active_courses >= 1',
        'gs.graded_courses = gs.active_courses',
        'gs.lowest_course_score >= 60.00',
      );
      orderClauses.push('gs.lowest_course_score ASC');
      descParts.push('passing all active courses with zero incomplete grades');
      defs.push(
        'Passing everything (strict): >= 1 active enrollment, zero incomplete active enrollments, and every active latest numeric_score >= 60.00.',
      );
    } else if (intent.academicFilter.mode === 'incomplete_only') {
      selectCols.push('gs.active_courses', 'gs.incomplete_courses');
      whereClauses.push('gs.incomplete_courses >= 1');
      orderClauses.push('gs.incomplete_courses DESC');
      descParts.push('with at least 1 active course missing grade snapshots');
      defs.push('Incomplete course: active enrollment with 0 recorded grade_snapshots through 2025-11-14.');
    } else {
      const op = intent.academicFilter.op ?? '>=';
      const cnt = intent.academicFilter.count ?? 1;
      selectCols.push('gs.active_courses', 'gs.failing_courses', 'gs.lowest_course_score');
      whereClauses.push(`gs.failing_courses ${op} ${cnt}`);
      orderClauses.push('gs.failing_courses DESC', 'gs.lowest_course_score ASC');
      descParts.push(`failing ${op} ${cnt} active course(s) (< 60.00)`);
      defs.push('Failing course: active enrollment whose latest numeric_score < 60.00.');
    }
  }

  if (intent.riskFilter) {
    selectCols.push('lr.risk_score', 'lr.is_flagged', 'lr.flag_reason_summary');
    if (intent.riskFilter.minScore !== undefined) {
      whereClauses.push(`lr.risk_score >= ${intent.riskFilter.minScore.toFixed(4)}`);
      descParts.push(`with ML risk score >= ${intent.riskFilter.minScore.toFixed(2)}`);
    } else {
      whereClauses.push('lr.is_flagged = TRUE');
      descParts.push('flagged by the early-warning model');
    }
    orderClauses.push('lr.risk_score DESC');
    defs.push(
      'Early-warning flag: longitudinal logistic regression score >= 0.78, Scenario 1 strict rule, or >= 2 failing courses.',
    );
  }

  // Ensure default attendance summary columns appear if no attendance filter was given
  if (!intent.absenceFilter && !intent.attendanceRateFilter) {
    selectCols.push('att.attendance_rate_30d');
  }

  orderClauses.push('att.student_number ASC');

  const cteBlocks: string[] = [];
  if (needGrades) {
    cteBlocks.push(`grade_summary AS (
  SELECT
    student_id,
    COUNT(*)::int AS active_courses,
    COUNT(latest_score)::int AS graded_courses,
    COUNT(*) FILTER (WHERE is_incomplete)::int AS incomplete_courses,
    COUNT(*) FILTER (WHERE is_declining)::int AS declining_courses,
    COUNT(*) FILTER (WHERE latest_score IS NOT NULL AND latest_score < 60.00)::int AS failing_courses,
    MIN(latest_score) AS lowest_course_score,
    ROUND(AVG(latest_score), 2) AS mean_current_score,
    STRING_AGG(
      course_code || ' (' || ROUND(previous_score, 1) || '→' || ROUND(latest_score, 1) || ')',
      ', ' ORDER BY score_delta ASC
    ) FILTER (WHERE is_declining) AS declining_course_details
  FROM v_active_enrollment_grade_trends
  GROUP BY student_id
)`);
  }

  const withPrefix = cteBlocks.length > 0 ? `WITH ${cteBlocks.join(',\n')}\n` : '';
  const joins = [
    needGrades ? 'JOIN grade_summary gs ON gs.student_id = att.student_id' : '',
    needRisk ? 'JOIN v_latest_student_risk lr ON lr.student_id = att.student_id' : '',
  ]
    .filter(Boolean)
    .join('\n');

  const sql = `${withPrefix}SELECT
  ${selectCols.join(',\n  ')}
FROM v_student_attendance_summary att${joins ? `\n${joins}` : ''}
WHERE ${whereClauses.join('\n  AND ')}
ORDER BY ${orderClauses.join(', ')}`;

  return {
    sql,
    interpretedQuestion: `Find students ${descParts.join(', ')} as of 2025-11-14.`,
    appliedDefinitions: defs.length
      ? defs
      : ['Reference date: demo_as_of_date = 2025-11-14 from district_config.'],
  };
}
