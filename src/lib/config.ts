export const DEMO_AS_OF_DATE =
  process.env.DEMO_AS_OF_DATE ?? '2025-11-14';

export const SCHOOL_YEAR_LABEL = 'SY2025-2026 (Fall Term)';

export const OPERATIONAL_DEFINITIONS = [
  {
    key: 'Reference Date',
    value: DEMO_AS_OF_DATE,
    detail:
      'All relative windows ("last 30 days", current marking period) anchor to district_config.demo_as_of_date rather than CURRENT_DATE.',
  },
  {
    key: 'Last 30 Days Window',
    value: '2025-10-16 to 2025-11-14 (20 instructional days)',
    detail:
      'Inclusive 30-calendar-day window joined against school_calendar.is_instructional = TRUE; mid-term transfers use instructional days on/after enrollment_date.',
  },
  {
    key: 'September 2025 Window',
    value: '2025-09-01 to 2025-09-30 (21 instructional days)',
    detail:
      'Excludes Labor Day (2025-09-01) and weekends; missed days include both absent_excused and absent_unexcused.',
  },
  {
    key: 'Attendance Rate',
    value: '(present + tardy) / enrolled instructional days',
    detail:
      'Recorded once per student per day (unique student_id + attendance_date) so multi-section enrollment never double-counts attendance. Scenario 1 requires strictly < 85.0%.',
  },
  {
    key: 'Passing Everything (Strict)',
    value: '>= 1 active course, 0 incomplete, all latest scores >= 60.00',
    detail:
      'Students missing a grade snapshot in any active enrollment are excluded from "passing everything" and flagged in the incomplete-grade audit.',
  },
  {
    key: 'Declining Course',
    value: 'latest_score - previous_score <= -5.00 (>= 2 snapshots)',
    detail:
      'Evaluated strictly on active enrollments across the two most recent grading periods (MP1, MP2, MP3). Dropped enrollments are excluded.',
  },
  {
    key: 'Incoming Performance Adjustment',
    value: 'Course-level OLS on prior_year_gpa (REGR_SLOPE / REGR_INTERCEPT)',
    detail:
      'Expected section score = intercept + slope * section mean prior GPA; adjusted_residual = observed raw mean - expected mean. Grade bands: Low (<2.50), Medium (2.50-3.29), High (>=3.30).',
  },
] as const;
