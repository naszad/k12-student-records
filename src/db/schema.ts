import { type SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigserial,
  bigint,
  boolean,
  check,
  customType,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
  vector,
} from 'drizzle-orm/pg-core';

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

// 1. district_config
export const districtConfig = pgTable('district_config', {
  configKey: text('config_key').primaryKey(),
  configValue: text('config_value').notNull(),
  description: text('description').notNull(),
});

// 2. orgs (OneRoster Orgs: District + 2 Schools)
export const orgs = pgTable(
  'orgs',
  {
    orgId: text('org_id').primaryKey(),
    sourcedId: uuid('sourced_id').notNull().unique(),
    name: text('name').notNull(),
    orgType: text('org_type').notNull(),
    schoolLevel: text('school_level'),
    parentOrgId: text('parent_org_id').references((): AnyPgColumn => orgs.orgId, {
      onDelete: 'restrict',
    }),
  },
  (t) => [
    check('chk_orgs_type', sql`${t.orgType} IN ('district', 'school')`),
    check(
      'chk_orgs_school_level',
      sql`(${t.orgType} = 'district' AND ${t.schoolLevel} IS NULL) OR (${t.orgType} = 'school' AND ${t.schoolLevel} IN ('k8', 'high'))`,
    ),
  ],
);

// 3. academic_sessions (OneRoster AcademicSessions: schoolYear -> term -> gradingPeriod)
export const academicSessions = pgTable(
  'academic_sessions',
  {
    sessionId: text('session_id').primaryKey(),
    sourcedId: uuid('sourced_id').notNull().unique(),
    title: text('title').notNull(),
    sessionType: text('session_type').notNull(),
    parentSessionId: text('parent_session_id').references(
      (): AnyPgColumn => academicSessions.sessionId,
      { onDelete: 'restrict' },
    ),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    periodOrder: smallint('period_order'),
  },
  (t) => [
    check(
      'chk_academic_sessions_type',
      sql`${t.sessionType} IN ('schoolYear', 'term', 'gradingPeriod')`,
    ),
    check('chk_academic_sessions_dates', sql`${t.endDate} >= ${t.startDate}`),
  ],
);

// 4. school_calendar (District instructional calendar)
export const schoolCalendar = pgTable('school_calendar', {
  calendarDate: date('calendar_date').primaryKey(),
  termId: text('term_id')
    .notNull()
    .references(() => academicSessions.sessionId, { onDelete: 'restrict' }),
  isInstructional: boolean('is_instructional').notNull(),
  dayLabel: text('day_label').notNull(),
});

// 5. users (OneRoster Users supertype)
export const users = pgTable(
  'users',
  {
    userId: text('user_id').primaryKey(),
    sourcedId: uuid('sourced_id').notNull().unique(),
    givenName: text('given_name').notNull(),
    familyName: text('family_name').notNull(),
    email: text('email').notNull().unique(),
    role: text('role').notNull(),
    orgId: text('org_id')
      .notNull()
      .references(() => orgs.orgId, { onDelete: 'restrict' }),
    status: text('status').notNull(),
  },
  (t) => [
    check(
      'chk_users_role',
      sql`${t.role} IN ('student', 'teacher', 'counselor', 'administrator')`,
    ),
    check('chk_users_status', sql`${t.status} IN ('active', 'inactive')`),
  ],
);

// 6. staff_profiles (1:1 subtype for teachers, counselors, administrators)
export const staffProfiles = pgTable('staff_profiles', {
  staffId: text('staff_id')
    .primaryKey()
    .references(() => users.userId, { onDelete: 'cascade' }),
  employeeNumber: text('employee_number').notNull().unique(),
  department: text('department').notNull(),
  hireDate: date('hire_date').notNull(),
});

// 7. student_profiles (1:1 subtype for students)
export const studentProfiles = pgTable(
  'student_profiles',
  {
    studentId: text('student_id')
      .primaryKey()
      .references(() => users.userId, { onDelete: 'cascade' }),
    studentNumber: text('student_number').notNull().unique(),
    gradeLevel: smallint('grade_level').notNull(),
    enrollmentDate: date('enrollment_date').notNull(),
    priorYearGpa: numeric('prior_year_gpa', { precision: 3, scale: 2 }),
    priorAttendanceRate: numeric('prior_attendance_rate', {
      precision: 5,
      scale: 4,
    }),
    counselorId: text('counselor_id')
      .notNull()
      .references(() => users.userId, { onDelete: 'restrict' }),
  },
  (t) => [
    check(
      'chk_student_grade_level',
      sql`${t.gradeLevel} >= 0 AND ${t.gradeLevel} <= 12`,
    ),
    check(
      'chk_student_prior_gpa',
      sql`${t.priorYearGpa} IS NULL OR (${t.priorYearGpa} >= 0.00 AND ${t.priorYearGpa} <= 4.00)`,
    ),
    check(
      'chk_student_prior_att',
      sql`${t.priorAttendanceRate} IS NULL OR (${t.priorAttendanceRate} >= 0.0000 AND ${t.priorAttendanceRate} <= 1.0000)`,
    ),
  ],
);

// 8. courses (OneRoster District Course Catalog)
export const courses = pgTable(
  'courses',
  {
    courseId: text('course_id').primaryKey(),
    sourcedId: uuid('sourced_id').notNull().unique(),
    orgId: text('org_id')
      .notNull()
      .references(() => orgs.orgId, { onDelete: 'restrict' }),
    courseCode: text('course_code').notNull(),
    title: text('title').notNull(),
    subject: text('subject').notNull(),
    gradeLevelMin: smallint('grade_level_min').notNull(),
    gradeLevelMax: smallint('grade_level_max').notNull(),
    credits: numeric('credits', { precision: 3, scale: 2 }).notNull(),
  },
  (t) => [
    unique('uq_courses_org_code').on(t.orgId, t.courseCode),
    check(
      'chk_courses_grade_range',
      sql`${t.gradeLevelMin} >= 0 AND ${t.gradeLevelMax} <= 12 AND ${t.gradeLevelMax} >= ${t.gradeLevelMin}`,
    ),
    check('chk_courses_credits', sql`${t.credits} > 0`),
  ],
);

// 9. sections (OneRoster Classes: school-specific section offerings of courses)
export const sections = pgTable(
  'sections',
  {
    sectionId: text('section_id').primaryKey(),
    sourcedId: uuid('sourced_id').notNull().unique(),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.courseId, { onDelete: 'restrict' }),
    termId: text('term_id')
      .notNull()
      .references(() => academicSessions.sessionId, { onDelete: 'restrict' }),
    schoolId: text('school_id')
      .notNull()
      .references(() => orgs.orgId, { onDelete: 'restrict' }),
    sectionCode: text('section_code').notNull(),
    periodNumber: smallint('period_number').notNull(),
    room: text('room').notNull(),
    maxCapacity: smallint('max_capacity').notNull(),
  },
  (t) => [
    unique('uq_sections_school_term_code').on(t.schoolId, t.termId, t.sectionCode),
    check(
      'chk_sections_period',
      sql`${t.periodNumber} >= 1 AND ${t.periodNumber} <= 8`,
    ),
    check('chk_sections_capacity', sql`${t.maxCapacity} > 0`),
  ],
);

// 10. enrollments (OneRoster Enrollments: M:N associative table resolving users <-> sections)
export const enrollments = pgTable(
  'enrollments',
  {
    enrollmentId: text('enrollment_id').primaryKey(),
    sourcedId: uuid('sourced_id').notNull().unique(),
    sectionId: text('section_id')
      .notNull()
      .references(() => sections.sectionId, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.userId, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    isPrimary: boolean('is_primary').notNull().default(false),
    status: text('status').notNull(),
    beginDate: date('begin_date').notNull(),
    endDate: date('end_date'),
  },
  (t) => [
    unique('uq_enrollments_section_user_role_begin').on(
      t.sectionId,
      t.userId,
      t.role,
      t.beginDate,
    ),
    check('chk_enrollments_role', sql`${t.role} IN ('student', 'teacher')`),
    check(
      'chk_enrollments_status',
      sql`${t.status} IN ('active', 'dropped', 'completed')`,
    ),
    check(
      'chk_enrollments_dates',
      sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.beginDate}`,
    ),
  ],
);

// 11. attendance_records (Daily student attendance; unique per student & date)
export const attendanceRecords = pgTable(
  'attendance_records',
  {
    attendanceId: bigserial('attendance_id', { mode: 'number' }).primaryKey(),
    studentId: text('student_id')
      .notNull()
      .references(() => studentProfiles.studentId, { onDelete: 'cascade' }),
    attendanceDate: date('attendance_date')
      .notNull()
      .references(() => schoolCalendar.calendarDate, { onDelete: 'restrict' }),
    status: text('status').notNull(),
    minutesLate: smallint('minutes_late').notNull().default(0),
    recordedBy: text('recorded_by')
      .notNull()
      .references(() => users.userId, { onDelete: 'restrict' }),
    notes: text('notes'),
  },
  (t) => [
    unique('uq_attendance_student_date').on(t.studentId, t.attendanceDate),
    check(
      'chk_attendance_status',
      sql`${t.status} IN ('present', 'tardy', 'absent_excused', 'absent_unexcused')`,
    ),
    check(
      'chk_attendance_minutes_late',
      sql`(${t.status} = 'tardy' AND ${t.minutesLate} > 0) OR (${t.status} <> 'tardy' AND ${t.minutesLate} = 0)`,
    ),
  ],
);

// 12. grade_snapshots (Longitudinal numeric scores per enrollment & grading period; letter derived in SQL)
export const gradeSnapshots = pgTable(
  'grade_snapshots',
  {
    gradeSnapshotId: bigserial('grade_snapshot_id', {
      mode: 'number',
    }).primaryKey(),
    enrollmentId: text('enrollment_id')
      .notNull()
      .references(() => enrollments.enrollmentId, { onDelete: 'cascade' }),
    gradingPeriodId: text('grading_period_id')
      .notNull()
      .references(() => academicSessions.sessionId, { onDelete: 'restrict' }),
    numericScore: numeric('numeric_score', {
      precision: 5,
      scale: 2,
    }).notNull(),
    missingAssignments: smallint('missing_assignments').notNull().default(0),
    recordedAt: timestamp('recorded_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    recordedBy: text('recorded_by')
      .notNull()
      .references(() => users.userId, { onDelete: 'restrict' }),
  },
  (t) => [
    unique('uq_grade_snapshots_enrollment_period').on(
      t.enrollmentId,
      t.gradingPeriodId,
    ),
    check(
      'chk_grade_numeric_score',
      sql`${t.numericScore} >= 0.00 AND ${t.numericScore} <= 100.00`,
    ),
    check('chk_grade_missing_assignments', sql`${t.missingAssignments} >= 0`),
  ],
);

// 13. risk_model_runs (Metadata & CV metrics for each scikit-learn scoring job)
export const riskModelRuns = pgTable('risk_model_runs', {
  runId: text('run_id').primaryKey(),
  asOfDate: date('as_of_date').notNull(),
  modelVersion: text('model_version').notNull(),
  algorithm: text('algorithm').notNull(),
  cvRocAuc: numeric('cv_roc_auc', { precision: 5, scale: 4 }).notNull(),
  cvPrAuc: numeric('cv_pr_auc', { precision: 5, scale: 4 }).notNull(),
  featureWeights: jsonb('feature_weights').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// 14. student_risk_assessments (Per-student score, flag, and pgvector 6-D behavioral embedding)
export const studentRiskAssessments = pgTable(
  'student_risk_assessments',
  {
    assessmentId: bigserial('assessment_id', { mode: 'number' }).primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => riskModelRuns.runId, { onDelete: 'cascade' }),
    studentId: text('student_id')
      .notNull()
      .references(() => studentProfiles.studentId, { onDelete: 'cascade' }),
    riskScore: numeric('risk_score', { precision: 5, scale: 4 }).notNull(),
    isFlagged: boolean('is_flagged').notNull(),
    flagReasonSummary: text('flag_reason_summary').notNull(),
    behaviorEmbedding: vector('behavior_embedding', {
      dimensions: 6,
    }).notNull(),
  },
  (t) => [
    unique('uq_risk_assessment_run_student').on(t.runId, t.studentId),
    check(
      'chk_risk_score_range',
      sql`${t.riskScore} >= 0.0000 AND ${t.riskScore} <= 1.0000`,
    ),
  ],
);

// 15. student_risk_factors (Explainability breakdown per student assessment)
export const studentRiskFactors = pgTable(
  'student_risk_factors',
  {
    assessmentId: bigint('assessment_id', { mode: 'number' })
      .notNull()
      .references(() => studentRiskAssessments.assessmentId, {
        onDelete: 'cascade',
      }),
    factorCode: text('factor_code').notNull(),
    observedValue: numeric('observed_value', {
      precision: 8,
      scale: 4,
    }).notNull(),
    contributionScore: numeric('contribution_score', {
      precision: 8,
      scale: 4,
    }).notNull(),
    explanation: text('explanation').notNull(),
  },
  (t) => [
    primaryKey({
      name: 'pk_student_risk_factors',
      columns: [t.assessmentId, t.factorCode],
    }),
  ],
);

// 16. nl_query_logs (Audit trail for Natural Language Queries)
export const nlQueryLogs = pgTable(
  'nl_query_logs',
  {
    queryLogId: bigserial('query_log_id', { mode: 'number' }).primaryKey(),
    askedBy: text('asked_by').references(() => users.userId, {
      onDelete: 'set null',
    }),
    naturalQuestion: text('natural_question').notNull(),
    interpretedIntent: jsonb('interpreted_intent'),
    generatedSql: text('generated_sql'),
    translatorMode: text('translator_mode').notNull(),
    executionMs: integer('execution_ms'),
    rowCount: integer('row_count'),
    status: text('status').notNull(),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      'chk_nl_query_status',
      sql`${t.status} IN ('success', 'rejected', 'error')`,
    ),
  ],
);

// 17. rag_documents (Hybrid RAG knowledge corpus: tsvector FTS + pgvector 64-D embeddings)
export const ragDocuments = pgTable('rag_documents', {
  docId: varchar('doc_id', { length: 64 }).primaryKey(),
  docType: varchar('doc_type', { length: 32 }).notNull(),
  title: varchar('title', { length: 200 }).notNull(),
  sourceRef: varchar('source_ref', { length: 160 }).notNull(),
  content: text('content').notNull(),
  metadata: jsonb('metadata')
    .$type<Record<string, unknown>>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  tsv: tsvector('tsv').generatedAlwaysAs(
    (): SQL =>
      sql`setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(content, '')), 'B')`,
  ),
  embedding: vector('embedding', { dimensions: 64 }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// 18. assistant_chats (Persistent AI assistant conversation threads; isolated from nlq_reader)
export const assistantChats = pgTable('assistant_chats', {
  chatId: varchar('chat_id', { length: 64 }).primaryKey(),
  title: varchar('title', { length: 120 }).notNull().default('New conversation'),
  userId: varchar('user_id', { length: 64 })
    .notNull()
    .default('USR-COUN-004')
    .references(() => users.userId, { onDelete: 'restrict' }),
  pageContext: jsonb('page_context')
    .$type<Record<string, unknown>>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// 19. assistant_messages (Persistent assistant turns with structured RAG/SQL/action parts; isolated from nlq_reader)
export const assistantMessages = pgTable(
  'assistant_messages',
  {
    messageId: varchar('message_id', { length: 64 }).primaryKey(),
    chatId: varchar('chat_id', { length: 64 })
      .notNull()
      .references(() => assistantChats.chatId, { onDelete: 'cascade' }),
    role: varchar('role', { length: 16 }).notNull(),
    content: text('content').notNull(),
    parts: jsonb('parts')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      'chk_assistant_messages_role',
      sql`${t.role} IN ('user', 'assistant')`,
    ),
  ],
);

// 20. assistant_message_feedback (Per-message user feedback; isolated from nlq_reader)
export const assistantMessageFeedback = pgTable(
  'assistant_message_feedback',
  {
    feedbackId: varchar('feedback_id', { length: 64 }).primaryKey(),
    messageId: varchar('message_id', { length: 64 })
      .notNull()
      .unique()
      .references(() => assistantMessages.messageId, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 64 })
      .notNull()
      .default('USR-COUN-004')
      .references(() => users.userId, { onDelete: 'restrict' }),
    sentiment: varchar('sentiment', { length: 16 }).notNull(),
    comment: text('comment'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      'chk_assistant_feedback_sentiment',
      sql`${t.sentiment} IN ('positive', 'neutral', 'negative')`,
    ),
  ],
);
