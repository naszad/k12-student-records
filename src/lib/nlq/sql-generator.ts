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
