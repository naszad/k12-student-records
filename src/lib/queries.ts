import { adminPool } from '@/db';

export interface DashboardSummary {
  asOfDate: string;
  schoolCount: number;
  studentCount: number;
  teacherCount: number;
  counselorCount: number;
  activeSectionCount: number;
  attendanceRate30dPct: number;
  scenario1Count: number;
  scenario3Count: number;
  mlFlaggedCount: number;
  latestRiskRun: {
    runId: string;
    modelVersion: string;
    cvRocAuc: number;
    cvPrAuc: number;
  } | null;
  schools: Array<{
    orgId: string;
    name: string;
    schoolLevel: string;
    studentCount: number;
    sectionCount: number;
    attendance30dPct: number;
    attendanceYtdPct: number;
    scenario1Count: number;
    mlFlaggedCount: number;
  }>;
}

export async function getDashboardSummary(): Promise<DashboardSummary> {
  const [kpiRes, schoolRes, runRes, s3Res] = await Promise.all([
    adminPool.query(`
      WITH att AS MATERIALIZED (
        SELECT student_id, school_id, attendance_rate_30d, attendance_rate_ytd, sept_missed_days
        FROM v_student_attendance_summary
      ),
      s1 AS MATERIALIZED (
        SELECT student_id FROM v_scenario1_at_risk_students
      ),
      lr AS MATERIALIZED (
        SELECT student_id, is_flagged FROM v_latest_student_risk
      )
      SELECT
        demo_as_of_date()::text AS as_of_date,
        (SELECT COUNT(*)::int FROM orgs WHERE org_type = 'school') AS school_count,
        (SELECT COUNT(*)::int FROM student_profiles) AS student_count,
        (SELECT COUNT(*)::int FROM users WHERE role = 'teacher') AS teacher_count,
        (SELECT COUNT(*)::int FROM users WHERE role = 'counselor') AS counselor_count,
        (SELECT COUNT(*)::int FROM sections) AS section_count,
        (SELECT ROUND(AVG(attendance_rate_30d) * 100, 2)::float FROM att) AS att_30d_pct,
        (SELECT COUNT(*)::int FROM s1) AS s1_count,
        (SELECT COUNT(*)::int FROM lr WHERE is_flagged = TRUE) AS ml_flagged_count
    `),
    adminPool.query(`
      WITH att AS MATERIALIZED (
        SELECT student_id, school_id, attendance_rate_30d, attendance_rate_ytd
        FROM v_student_attendance_summary
      ),
      s1 AS MATERIALIZED (
        SELECT student_id FROM v_scenario1_at_risk_students
      ),
      lr AS MATERIALIZED (
        SELECT student_id, is_flagged FROM v_latest_student_risk
      )
      SELECT
        o.org_id,
        o.name,
        o.school_level,
        COUNT(att.student_id)::int AS student_count,
        (SELECT COUNT(*)::int FROM sections sec WHERE sec.school_id = o.org_id) AS section_count,
        ROUND(AVG(att.attendance_rate_30d) * 100, 2)::float AS att_30d_pct,
        ROUND(AVG(att.attendance_rate_ytd) * 100, 2)::float AS att_ytd_pct,
        COUNT(s1.student_id)::int AS s1_count,
        COUNT(*) FILTER (WHERE lr.is_flagged = TRUE)::int AS ml_flagged_count
      FROM orgs o
      JOIN att ON att.school_id = o.org_id
      LEFT JOIN s1 ON s1.student_id = att.student_id
      LEFT JOIN lr ON lr.student_id = att.student_id
      WHERE o.org_type = 'school'
      GROUP BY o.org_id, o.name, o.school_level
      ORDER BY o.school_level DESC
    `),
    adminPool.query(`
      SELECT run_id, model_version, cv_roc_auc::float, cv_pr_auc::float
      FROM risk_model_runs
      ORDER BY created_at DESC
      LIMIT 1
    `),
    adminPool.query(`
      WITH gs AS (
        SELECT
          student_id,
          COUNT(*)::int AS active_courses,
          COUNT(latest_score)::int AS graded_courses,
          MIN(latest_score) AS min_score
        FROM v_active_enrollment_grade_trends
        GROUP BY student_id
      )
      SELECT COUNT(*)::int AS s3_count
      FROM v_student_attendance_summary att
      JOIN gs ON gs.student_id = att.student_id
      WHERE att.grade_level = 10
        AND att.sept_missed_days > 5
        AND gs.active_courses >= 1
        AND gs.graded_courses = gs.active_courses
        AND gs.min_score >= 60.00
    `),
  ]);

  const k = kpiRes.rows[0];
  const run = runRes.rows[0];
  return {
    asOfDate: k.as_of_date,
    schoolCount: k.school_count,
    studentCount: k.student_count,
    teacherCount: k.teacher_count,
    counselorCount: k.counselor_count,
    activeSectionCount: k.section_count,
    attendanceRate30dPct: Number(k.att_30d_pct ?? 0),
    scenario1Count: k.s1_count,
    scenario3Count: s3Res.rows[0]?.s3_count ?? 0,
    mlFlaggedCount: k.ml_flagged_count,
    latestRiskRun: run
      ? {
          runId: run.run_id,
          modelVersion: run.model_version,
          cvRocAuc: Number(run.cv_roc_auc),
          cvPrAuc: Number(run.cv_pr_auc),
        }
      : null,
    schools: schoolRes.rows.map((r) => ({
      orgId: r.org_id,
      name: r.name,
      schoolLevel: r.school_level,
      studentCount: r.student_count,
      sectionCount: r.section_count,
      attendance30dPct: Number(r.att_30d_pct),
      attendanceYtdPct: Number(r.att_ytd_pct),
      scenario1Count: r.s1_count,
      mlFlaggedCount: r.ml_flagged_count,
    })),
  };
}

export interface EarlyWarningRow {
  studentId: string;
  studentNumber: string;
  studentName: string;
  schoolId: string;
  schoolName: string;
  gradeLevel: number;
  attendedDays30d: number;
  instructionalDays30d: number;
  attendanceRate30d: number;
  activeCourses: number;
  decliningCourses: number;
  failingCourses: number;
  incompleteCourses: number;
  meanCurrentScore: number | null;
  decliningCourseDetails: string | null;
  riskScore: number | null;
  isFlagged: boolean;
  flagReasonSummary: string | null;
  topFactors: Array<{
    factorCode: string;
    observedValue: number;
    contributionScore: number;
    explanation: string;
  }>;
}

export async function getEarlyWarningData(params: {
  mode: 'scenario1' | 'ml';
  schoolId?: string;
  gradeLevel?: number;
}): Promise<{ rows: EarlyWarningRow[]; counts: { scenario1: number; mlFlagged: number } }> {
  const filters: string[] = [];
  const vals: unknown[] = [];

  if (params.mode === 'scenario1') {
    filters.push('att.attendance_rate_30d < 0.85 AND COALESCE(gs.declining_courses, 0) >= 2');
  } else {
    filters.push('lr.is_flagged = TRUE');
  }

  if (params.schoolId && params.schoolId !== 'all') {
    vals.push(params.schoolId);
    filters.push(`att.school_id = $${vals.length}`);
  }
  if (params.gradeLevel !== undefined && !Number.isNaN(params.gradeLevel)) {
    vals.push(params.gradeLevel);
    filters.push(`att.grade_level = $${vals.length}`);
  }

  const orderSql =
    params.mode === 'scenario1'
      ? 'att.attendance_rate_30d ASC, gs.declining_courses DESC, att.student_number ASC'
      : 'lr.risk_score DESC, att.attendance_rate_30d ASC, att.student_number ASC';

  const [rowsRes, countRes] = await Promise.all([
    adminPool.query(
      `
      WITH att AS MATERIALIZED (
        SELECT
          student_id, student_number, student_name, school_id, school_name,
          grade_level, attended_days_30d, instructional_days_30d, attendance_rate_30d
        FROM v_student_attendance_summary
      ),
      gs AS MATERIALIZED (
        SELECT
          student_id,
          COUNT(*)::int AS active_courses,
          COUNT(*) FILTER (WHERE is_declining)::int AS declining_courses,
          COUNT(*) FILTER (WHERE latest_score IS NOT NULL AND latest_score < 60.00)::int AS failing_courses,
          COUNT(*) FILTER (WHERE is_incomplete)::int AS incomplete_courses,
          ROUND(AVG(latest_score), 2)::float AS mean_current_score,
          STRING_AGG(
            course_code || ' (' || ROUND(previous_score, 1) || '→' || ROUND(latest_score, 1) || ')',
            ', ' ORDER BY score_delta ASC
          ) FILTER (WHERE is_declining) AS declining_course_details
        FROM v_active_enrollment_grade_trends
        GROUP BY student_id
      ),
      lr AS MATERIALIZED (
        SELECT assessment_id, student_id, risk_score::float, is_flagged, flag_reason_summary
        FROM v_latest_student_risk
      ),
      factors AS (
        SELECT
          assessment_id,
          JSON_AGG(
            JSON_BUILD_OBJECT(
              'factorCode', factor_code,
              'observedValue', observed_value::float,
              'contributionScore', contribution_score::float,
              'explanation', explanation
            )
            ORDER BY (contribution_score > 0) DESC, ABS(contribution_score) DESC
          ) AS top_factors
        FROM student_risk_factors
        GROUP BY assessment_id
      )
      SELECT
        att.student_id,
        att.student_number,
        att.student_name,
        att.school_id,
        att.school_name,
        att.grade_level,
        att.attended_days_30d,
        att.instructional_days_30d,
        att.attendance_rate_30d::float,
        COALESCE(gs.active_courses, 0) AS active_courses,
        COALESCE(gs.declining_courses, 0) AS declining_courses,
        COALESCE(gs.failing_courses, 0) AS failing_courses,
        COALESCE(gs.incomplete_courses, 0) AS incomplete_courses,
        gs.mean_current_score,
        gs.declining_course_details,
        lr.risk_score,
        COALESCE(lr.is_flagged, FALSE) AS is_flagged,
        lr.flag_reason_summary,
        COALESCE(f.top_factors, '[]'::json) AS top_factors
      FROM att
      LEFT JOIN gs ON gs.student_id = att.student_id
      LEFT JOIN lr ON lr.student_id = att.student_id
      LEFT JOIN factors f ON f.assessment_id = lr.assessment_id
      WHERE ${filters.join(' AND ')}
      ORDER BY ${orderSql}
      LIMIT 250
      `,
      vals,
    ),
    adminPool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM v_scenario1_at_risk_students) AS scenario1,
        (SELECT COUNT(*)::int FROM v_latest_student_risk WHERE is_flagged = TRUE) AS ml_flagged
    `),
  ]);

  return {
    rows: rowsRes.rows.map((r) => ({
      studentId: r.student_id,
      studentNumber: r.student_number,
      studentName: r.student_name,
      schoolId: r.school_id,
      schoolName: r.school_name,
      gradeLevel: r.grade_level,
      attendedDays30d: r.attended_days_30d,
      instructionalDays30d: r.instructional_days_30d,
      attendanceRate30d: Number(r.attendance_rate_30d),
      activeCourses: r.active_courses,
      decliningCourses: r.declining_courses,
      failingCourses: r.failing_courses,
      incompleteCourses: r.incomplete_courses,
      meanCurrentScore: r.mean_current_score !== null ? Number(r.mean_current_score) : null,
      decliningCourseDetails: r.declining_course_details,
      riskScore: r.risk_score !== null ? Number(r.risk_score) : null,
      isFlagged: Boolean(r.is_flagged),
      flagReasonSummary: r.flag_reason_summary,
      topFactors: Array.isArray(r.top_factors) ? r.top_factors : [],
    })),
    counts: {
      scenario1: countRes.rows[0]?.scenario1 ?? 0,
      mlFlagged: countRes.rows[0]?.ml_flagged ?? 0,
    },
  };
}

export async function getMultiSectionCourses(): Promise<
  Array<{ courseCode: string; title: string; sectionCount: number }>
> {
  const res = await adminPool.query(`
    SELECT c.course_code, c.title, COUNT(s.section_id)::int AS section_count
    FROM courses c
    JOIN sections s ON s.course_id = c.course_id
    GROUP BY c.course_code, c.title
    HAVING COUNT(s.section_id) >= 2
    ORDER BY (c.course_code IN ('HS-ALG2', 'HS-ENG10', 'HS-CHEM', 'HS-GEOM', 'HS-WHIST', 'K8-MATH8')) DESC, c.course_code ASC
  `);
  return res.rows.map((r) => ({
    courseCode: r.course_code,
    title: r.title,
    sectionCount: r.section_count,
  }));
}

export interface SectionEquityRow {
  courseCode: string;
  courseTitle: string;
  sectionId: string;
  sectionCode: string;
  schoolName: string;
  periodNumber: number;
  teacherName: string;
  gradedStudents: number;
  meanRawScore: number;
  medianScore: number;
  stddevScore: number;
  meanIncomingGpa: number | null;
  expectedMeanScore: number | null;
  adjustedResidual: number | null;
  passRatePct: number;
  countA: number;
  countB: number;
  countC: number;
  countD: number;
  countF: number;
}

export interface SectionStratifiedRow {
  sectionCode: string;
  incomingBand: string;
  studentCount: number;
  meanScore: number;
  passRatePct: number;
}

export async function getSectionEquityData(courseCode: string): Promise<{
  courseCode: string;
  sections: SectionEquityRow[];
  stratified: SectionStratifiedRow[];
}> {
  const [secRes, stratRes] = await Promise.all([
    adminPool.query(
      `
      SELECT
        course_code,
        course_title,
        section_id,
        section_code,
        school_name,
        period_number,
        COALESCE(teacher_name, 'Unassigned') AS teacher_name,
        graded_students,
        mean_raw_score::float,
        median_score::float,
        COALESCE(stddev_score, 0)::float AS stddev_score,
        mean_incoming_gpa::float,
        expected_mean_score::float,
        adjusted_residual::float,
        pass_rate_pct::float,
        count_a, count_b, count_c, count_d, count_f
      FROM v_scenario2_section_grade_equity
      WHERE course_code = $1
      ORDER BY adjusted_residual DESC NULLS LAST, section_code ASC
      `,
      [courseCode],
    ),
    adminPool.query(
      `
      SELECT
        gt.section_code,
        gpa_to_incoming_band(sp.prior_year_gpa) AS incoming_band,
        COUNT(*)::int AS student_count,
        ROUND(AVG(gt.latest_score), 2)::float AS mean_score,
        ROUND((COUNT(*) FILTER (WHERE gt.is_passing)::numeric / NULLIF(COUNT(*), 0)) * 100, 1)::float AS pass_rate_pct
      FROM v_active_enrollment_grade_trends gt
      JOIN student_profiles sp ON sp.student_id = gt.student_id
      WHERE gt.course_code = $1
        AND gt.latest_score IS NOT NULL
      GROUP BY gt.section_code, gpa_to_incoming_band(sp.prior_year_gpa)
      ORDER BY
        gt.section_code ASC,
        CASE gpa_to_incoming_band(sp.prior_year_gpa)
          WHEN 'Low' THEN 1
          WHEN 'Medium' THEN 2
          WHEN 'High' THEN 3
          ELSE 4
        END
      `,
      [courseCode],
    ),
  ]);

  return {
    courseCode,
    sections: secRes.rows.map((r) => ({
      courseCode: r.course_code,
      courseTitle: r.course_title,
      sectionId: r.section_id,
      sectionCode: r.section_code,
      schoolName: r.school_name,
      periodNumber: r.period_number,
      teacherName: r.teacher_name,
      gradedStudents: r.graded_students,
      meanRawScore: Number(r.mean_raw_score),
      medianScore: Number(r.median_score),
      stddevScore: Number(r.stddev_score),
      meanIncomingGpa: r.mean_incoming_gpa !== null ? Number(r.mean_incoming_gpa) : null,
      expectedMeanScore: r.expected_mean_score !== null ? Number(r.expected_mean_score) : null,
      adjustedResidual: r.adjusted_residual !== null ? Number(r.adjusted_residual) : null,
      passRatePct: Number(r.pass_rate_pct),
      countA: r.count_a,
      countB: r.count_b,
      countC: r.count_c,
      countD: r.count_d,
      countF: r.count_f,
    })),
    stratified: stratRes.rows.map((r) => ({
      sectionCode: r.section_code,
      incomingBand: r.incoming_band,
      studentCount: r.student_count,
      meanScore: Number(r.mean_score),
      passRatePct: Number(r.pass_rate_pct),
    })),
  };
}

export async function getTeachersList(): Promise<
  Array<{
    userId: string;
    name: string;
    schoolName: string;
    department: string;
    sectionCount: number;
  }>
> {
  const res = await adminPool.query(`
    SELECT
      u.user_id,
      (u.given_name || ' ' || u.family_name) AS teacher_name,
      o.name AS school_name,
      sf.department,
      COUNT(DISTINCT e.section_id)::int AS section_count
    FROM users u
    JOIN staff_profiles sf ON sf.staff_id = u.user_id
    JOIN orgs o ON o.org_id = u.org_id
    JOIN enrollments e ON e.user_id = u.user_id AND e.role = 'teacher' AND e.status = 'active'
    WHERE u.role = 'teacher'
    GROUP BY u.user_id, u.given_name, u.family_name, o.org_id, o.name, sf.department
    ORDER BY (o.org_id = 'ORG-HS-01') DESC, teacher_name ASC
  `);
  return res.rows.map((r) => ({
    userId: r.user_id,
    name: r.teacher_name,
    schoolName: r.school_name,
    department: r.department,
    sectionCount: r.section_count,
  }));
}

export interface TeacherSectionRoster {
  sectionId: string;
  sectionCode: string;
  courseCode: string;
  courseTitle: string;
  schoolName: string;
  periodNumber: number;
  room: string;
  students: Array<{
    studentId: string;
    studentNumber: string;
    studentName: string;
    gradeLevel: number;
    mp1Score: number | null;
    mp2Score: number | null;
    mp3Score: number | null;
    latestScore: number | null;
    latestLetter: string | null;
    scoreDelta: number | null;
    isDeclining: boolean;
    attendanceRate30d: number | null;
  }>;
}

export async function getTeacherRosterData(teacherId: string): Promise<TeacherSectionRoster[]> {
  const secRes = await adminPool.query(
    `
    SELECT
      s.section_id,
      s.section_code,
      c.course_code,
      c.title AS course_title,
      o.name AS school_name,
      s.period_number,
      s.room
    FROM enrollments te
    JOIN sections s ON s.section_id = te.section_id
    JOIN courses c ON c.course_id = s.course_id
    JOIN orgs o ON o.org_id = s.school_id
    WHERE te.user_id = $1
      AND te.role = 'teacher'
      AND te.status = 'active'
    ORDER BY s.period_number ASC, s.section_code ASC
    `,
    [teacherId],
  );

  if (secRes.rows.length === 0) return [];

  const sectionIds = secRes.rows.map((r) => r.section_id);
  const stuRes = await adminPool.query(
    `
    WITH snap_pivot AS (
      SELECT
        gs.enrollment_id,
        MAX(CASE WHEN gs.grading_period_id = 'MP1-2025' THEN gs.numeric_score::float END) AS mp1_score,
        MAX(CASE WHEN gs.grading_period_id = 'MP2-2025' THEN gs.numeric_score::float END) AS mp2_score,
        MAX(CASE WHEN gs.grading_period_id = 'MP3-2025' THEN gs.numeric_score::float END) AS mp3_score
      FROM grade_snapshots gs
      GROUP BY gs.enrollment_id
    )
    SELECT
      gt.section_id,
      gt.student_id,
      att.student_number,
      att.student_name,
      att.grade_level,
      spv.mp1_score,
      spv.mp2_score,
      spv.mp3_score,
      gt.latest_score::float,
      gt.latest_letter,
      gt.score_delta::float,
      gt.is_declining,
      att.attendance_rate_30d::float
    FROM v_active_enrollment_grade_trends gt
    JOIN v_student_attendance_summary att ON att.student_id = gt.student_id
    LEFT JOIN snap_pivot spv ON spv.enrollment_id = gt.enrollment_id
    WHERE gt.section_id = ANY($1::text[])
    ORDER BY gt.section_id ASC, att.student_name ASC
    `,
    [sectionIds],
  );

  const bySec = new Map<string, TeacherSectionRoster['students']>();
  for (const r of stuRes.rows) {
    const arr = bySec.get(r.section_id) ?? [];
    arr.push({
      studentId: r.student_id,
      studentNumber: r.student_number,
      studentName: r.student_name,
      gradeLevel: r.grade_level,
      mp1Score: r.mp1_score !== null ? Number(r.mp1_score) : null,
      mp2Score: r.mp2_score !== null ? Number(r.mp2_score) : null,
      mp3Score: r.mp3_score !== null ? Number(r.mp3_score) : null,
      latestScore: r.latest_score !== null ? Number(r.latest_score) : null,
      latestLetter: r.latest_letter,
      scoreDelta: r.score_delta !== null ? Number(r.score_delta) : null,
      isDeclining: Boolean(r.is_declining),
      attendanceRate30d: r.attendance_rate_30d !== null ? Number(r.attendance_rate_30d) : null,
    });
    bySec.set(r.section_id, arr);
  }

  return secRes.rows.map((s) => ({
    sectionId: s.section_id,
    sectionCode: s.section_code,
    courseCode: s.course_code,
    courseTitle: s.course_title,
    schoolName: s.school_name,
    periodNumber: s.period_number,
    room: s.room,
    students: bySec.get(s.section_id) ?? [],
  }));
}

export async function getStudentProfileData(idOrNumber: string) {
  const baseRes = await adminPool.query(
    `
    SELECT
      att.*,
      sp.prior_attendance_rate::float,
      (cu.given_name || ' ' || cu.family_name) AS counselor_name,
      u.email
    FROM v_student_attendance_summary att
    JOIN student_profiles sp ON sp.student_id = att.student_id
    JOIN users u ON u.user_id = att.student_id
    JOIN users cu ON cu.user_id = sp.counselor_id
    WHERE att.student_id = $1 OR att.student_number = $1
    LIMIT 1
    `,
    [idOrNumber],
  );
  if (baseRes.rows.length === 0) return null;
  const student = baseRes.rows[0];
  const studentId: string = student.student_id;

  const [enrRes, riskRes, peersRes] = await Promise.all([
    adminPool.query(
      `
      WITH snap_pivot AS (
        SELECT
          gs.enrollment_id,
          MAX(CASE WHEN gs.grading_period_id = 'MP1-2025' THEN gs.numeric_score::float END) AS mp1_score,
          MAX(CASE WHEN gs.grading_period_id = 'MP2-2025' THEN gs.numeric_score::float END) AS mp2_score,
          MAX(CASE WHEN gs.grading_period_id = 'MP3-2025' THEN gs.numeric_score::float END) AS mp3_score,
          MAX(CASE WHEN gs.grading_period_id = 'MP3-2025' THEN gs.missing_assignments END) AS missing_assignments
        FROM grade_snapshots gs
        GROUP BY gs.enrollment_id
      ),
      primary_teachers AS (
        SELECT e.section_id, (u.given_name || ' ' || u.family_name) AS teacher_name
        FROM enrollments e
        JOIN users u ON u.user_id = e.user_id
        WHERE e.role = 'teacher' AND e.is_primary = TRUE AND e.status = 'active'
      )
      SELECT
        e.enrollment_id,
        e.status,
        e.begin_date::text,
        e.end_date::text,
        s.section_code,
        s.period_number,
        c.course_code,
        c.title AS course_title,
        pt.teacher_name,
        spv.mp1_score,
        spv.mp2_score,
        spv.mp3_score,
        gt.latest_score::float,
        gt.latest_letter,
        gt.score_delta::float,
        COALESCE(gt.is_declining, FALSE) AS is_declining,
        COALESCE(gt.is_incomplete, FALSE) AS is_incomplete,
        spv.missing_assignments
      FROM enrollments e
      JOIN sections s ON s.section_id = e.section_id
      JOIN courses c ON c.course_id = s.course_id
      LEFT JOIN primary_teachers pt ON pt.section_id = s.section_id
      LEFT JOIN snap_pivot spv ON spv.enrollment_id = e.enrollment_id
      LEFT JOIN v_active_enrollment_grade_trends gt ON gt.enrollment_id = e.enrollment_id
      WHERE e.user_id = $1 AND e.role = 'student'
      ORDER BY (e.status = 'active') DESC, s.period_number ASC, e.begin_date ASC
      `,
      [studentId],
    ),
    adminPool.query(
      `
      SELECT
        lr.assessment_id,
        lr.run_id,
        lr.risk_score::float,
        lr.is_flagged,
        lr.flag_reason_summary,
        COALESCE(
          JSON_AGG(
            JSON_BUILD_OBJECT(
              'factorCode', srf.factor_code,
              'observedValue', srf.observed_value::float,
              'contributionScore', srf.contribution_score::float,
              'explanation', srf.explanation
            )
            ORDER BY (srf.contribution_score > 0) DESC, ABS(srf.contribution_score) DESC
          ) FILTER (WHERE srf.factor_code IS NOT NULL),
          '[]'::json
        ) AS factors
      FROM v_latest_student_risk lr
      LEFT JOIN student_risk_factors srf ON srf.assessment_id = lr.assessment_id
      WHERE lr.student_id = $1
      GROUP BY lr.assessment_id, lr.run_id, lr.risk_score, lr.is_flagged, lr.flag_reason_summary
      `,
      [studentId],
    ),
    adminPool.query(
      `
      WITH anchor AS (
        SELECT student_id, behavior_embedding
        FROM v_latest_student_risk
        WHERE student_id = $1
      )
      SELECT
        lr.student_id,
        lr.student_number,
        lr.student_name,
        lr.school_name,
        lr.grade_level,
        lr.risk_score::float,
        lr.is_flagged,
        ROUND((lr.behavior_embedding <=> anchor.behavior_embedding)::numeric, 4)::float AS cosine_distance,
        ROUND((1 - (lr.behavior_embedding <=> anchor.behavior_embedding))::numeric, 4)::float AS cosine_similarity,
        att.attendance_rate_30d::float
      FROM v_latest_student_risk lr
      CROSS JOIN anchor
      JOIN v_student_attendance_summary att ON att.student_id = lr.student_id
      WHERE lr.student_id <> anchor.student_id
      ORDER BY lr.behavior_embedding <=> anchor.behavior_embedding ASC
      LIMIT 5
      `,
      [studentId],
    ),
  ]);

  return {
    student: {
      studentId: student.student_id,
      studentNumber: student.student_number,
      studentName: student.student_name,
      email: student.email,
      schoolName: student.school_name,
      gradeLevel: student.grade_level,
      enrollmentDate: String(student.enrollment_date).slice(0, 10),
      priorYearGpa: student.prior_year_gpa !== null ? Number(student.prior_year_gpa) : null,
      incomingBand: student.incoming_band,
      priorAttendanceRate:
        student.prior_attendance_rate !== null ? Number(student.prior_attendance_rate) : null,
      counselorName: student.counselor_name,
      attendedDays30d: student.attended_days_30d,
      instructionalDays30d: student.instructional_days_30d,
      missedDays30d: student.missed_days_30d,
      unexcusedAbsences30d: student.unexcused_absences_30d,
      tardies30d: student.tardies_30d,
      attendanceRate30d: Number(student.attendance_rate_30d ?? 0),
      septMissedDays: student.sept_missed_days,
      septInstructionalDays: student.sept_instructional_days,
      ytdAttendedDays: student.ytd_attended_days,
      ytdInstructionalDays: student.ytd_instructional_days,
      attendanceRateYtd: Number(student.attendance_rate_ytd ?? 0),
    },
    enrollments: enrRes.rows,
    risk: riskRes.rows[0] ?? null,
    similarPeers: peersRes.rows,
  };
}

export async function getRecentNlQueryLogs(limit = 10) {
  const res = await adminPool.query(
    `
    SELECT
      query_log_id,
      natural_question,
      translator_mode,
      execution_ms,
      row_count,
      status,
      error_message,
      created_at::text
    FROM nl_query_logs
    ORDER BY created_at DESC
    LIMIT $1
    `,
    [limit],
  );
  return res.rows;
}
