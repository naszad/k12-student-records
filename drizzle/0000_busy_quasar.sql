CREATE TABLE "academic_sessions" (
	"session_id" text PRIMARY KEY NOT NULL,
	"sourced_id" uuid NOT NULL,
	"title" text NOT NULL,
	"session_type" text NOT NULL,
	"parent_session_id" text,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"period_order" smallint,
	CONSTRAINT "academic_sessions_sourced_id_unique" UNIQUE("sourced_id"),
	CONSTRAINT "chk_academic_sessions_type" CHECK ("academic_sessions"."session_type" IN ('schoolYear', 'term', 'gradingPeriod')),
	CONSTRAINT "chk_academic_sessions_dates" CHECK ("academic_sessions"."end_date" >= "academic_sessions"."start_date")
);
--> statement-breakpoint
CREATE TABLE "attendance_records" (
	"attendance_id" bigserial PRIMARY KEY NOT NULL,
	"student_id" text NOT NULL,
	"attendance_date" date NOT NULL,
	"status" text NOT NULL,
	"minutes_late" smallint DEFAULT 0 NOT NULL,
	"recorded_by" text NOT NULL,
	"notes" text,
	CONSTRAINT "uq_attendance_student_date" UNIQUE("student_id","attendance_date"),
	CONSTRAINT "chk_attendance_status" CHECK ("attendance_records"."status" IN ('present', 'tardy', 'absent_excused', 'absent_unexcused')),
	CONSTRAINT "chk_attendance_minutes_late" CHECK (("attendance_records"."status" = 'tardy' AND "attendance_records"."minutes_late" > 0) OR ("attendance_records"."status" <> 'tardy' AND "attendance_records"."minutes_late" = 0))
);
--> statement-breakpoint
CREATE TABLE "courses" (
	"course_id" text PRIMARY KEY NOT NULL,
	"sourced_id" uuid NOT NULL,
	"org_id" text NOT NULL,
	"course_code" text NOT NULL,
	"title" text NOT NULL,
	"subject" text NOT NULL,
	"grade_level_min" smallint NOT NULL,
	"grade_level_max" smallint NOT NULL,
	"credits" numeric(3, 2) NOT NULL,
	CONSTRAINT "courses_sourced_id_unique" UNIQUE("sourced_id"),
	CONSTRAINT "uq_courses_org_code" UNIQUE("org_id","course_code"),
	CONSTRAINT "chk_courses_grade_range" CHECK ("courses"."grade_level_min" >= 0 AND "courses"."grade_level_max" <= 12 AND "courses"."grade_level_max" >= "courses"."grade_level_min"),
	CONSTRAINT "chk_courses_credits" CHECK ("courses"."credits" > 0)
);
--> statement-breakpoint
CREATE TABLE "district_config" (
	"config_key" text PRIMARY KEY NOT NULL,
	"config_value" text NOT NULL,
	"description" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "enrollments" (
	"enrollment_id" text PRIMARY KEY NOT NULL,
	"sourced_id" uuid NOT NULL,
	"section_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"status" text NOT NULL,
	"begin_date" date NOT NULL,
	"end_date" date,
	CONSTRAINT "enrollments_sourced_id_unique" UNIQUE("sourced_id"),
	CONSTRAINT "uq_enrollments_section_user_role_begin" UNIQUE("section_id","user_id","role","begin_date"),
	CONSTRAINT "chk_enrollments_role" CHECK ("enrollments"."role" IN ('student', 'teacher')),
	CONSTRAINT "chk_enrollments_status" CHECK ("enrollments"."status" IN ('active', 'dropped', 'completed')),
	CONSTRAINT "chk_enrollments_dates" CHECK ("enrollments"."end_date" IS NULL OR "enrollments"."end_date" >= "enrollments"."begin_date")
);
--> statement-breakpoint
CREATE TABLE "grade_snapshots" (
	"grade_snapshot_id" bigserial PRIMARY KEY NOT NULL,
	"enrollment_id" text NOT NULL,
	"grading_period_id" text NOT NULL,
	"numeric_score" numeric(5, 2) NOT NULL,
	"missing_assignments" smallint DEFAULT 0 NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_by" text NOT NULL,
	CONSTRAINT "uq_grade_snapshots_enrollment_period" UNIQUE("enrollment_id","grading_period_id"),
	CONSTRAINT "chk_grade_numeric_score" CHECK ("grade_snapshots"."numeric_score" >= 0.00 AND "grade_snapshots"."numeric_score" <= 100.00),
	CONSTRAINT "chk_grade_missing_assignments" CHECK ("grade_snapshots"."missing_assignments" >= 0)
);
--> statement-breakpoint
CREATE TABLE "nl_query_logs" (
	"query_log_id" bigserial PRIMARY KEY NOT NULL,
	"asked_by" text,
	"natural_question" text NOT NULL,
	"interpreted_intent" jsonb,
	"generated_sql" text,
	"translator_mode" text NOT NULL,
	"execution_ms" integer,
	"row_count" integer,
	"status" text NOT NULL,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_nl_query_status" CHECK ("nl_query_logs"."status" IN ('success', 'rejected', 'error'))
);
--> statement-breakpoint
CREATE TABLE "orgs" (
	"org_id" text PRIMARY KEY NOT NULL,
	"sourced_id" uuid NOT NULL,
	"name" text NOT NULL,
	"org_type" text NOT NULL,
	"school_level" text,
	"parent_org_id" text,
	CONSTRAINT "orgs_sourced_id_unique" UNIQUE("sourced_id"),
	CONSTRAINT "chk_orgs_type" CHECK ("orgs"."org_type" IN ('district', 'school')),
	CONSTRAINT "chk_orgs_school_level" CHECK (("orgs"."org_type" = 'district' AND "orgs"."school_level" IS NULL) OR ("orgs"."org_type" = 'school' AND "orgs"."school_level" IN ('k8', 'high')))
);
--> statement-breakpoint
CREATE TABLE "risk_model_runs" (
	"run_id" text PRIMARY KEY NOT NULL,
	"as_of_date" date NOT NULL,
	"model_version" text NOT NULL,
	"algorithm" text NOT NULL,
	"cv_roc_auc" numeric(5, 4) NOT NULL,
	"cv_pr_auc" numeric(5, 4) NOT NULL,
	"feature_weights" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "school_calendar" (
	"calendar_date" date PRIMARY KEY NOT NULL,
	"term_id" text NOT NULL,
	"is_instructional" boolean NOT NULL,
	"day_label" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sections" (
	"section_id" text PRIMARY KEY NOT NULL,
	"sourced_id" uuid NOT NULL,
	"course_id" text NOT NULL,
	"term_id" text NOT NULL,
	"school_id" text NOT NULL,
	"section_code" text NOT NULL,
	"period_number" smallint NOT NULL,
	"room" text NOT NULL,
	"max_capacity" smallint NOT NULL,
	CONSTRAINT "sections_sourced_id_unique" UNIQUE("sourced_id"),
	CONSTRAINT "uq_sections_school_term_code" UNIQUE("school_id","term_id","section_code"),
	CONSTRAINT "chk_sections_period" CHECK ("sections"."period_number" >= 1 AND "sections"."period_number" <= 8),
	CONSTRAINT "chk_sections_capacity" CHECK ("sections"."max_capacity" > 0)
);
--> statement-breakpoint
CREATE TABLE "staff_profiles" (
	"staff_id" text PRIMARY KEY NOT NULL,
	"employee_number" text NOT NULL,
	"department" text NOT NULL,
	"hire_date" date NOT NULL,
	CONSTRAINT "staff_profiles_employee_number_unique" UNIQUE("employee_number")
);
--> statement-breakpoint
CREATE TABLE "student_profiles" (
	"student_id" text PRIMARY KEY NOT NULL,
	"student_number" text NOT NULL,
	"grade_level" smallint NOT NULL,
	"enrollment_date" date NOT NULL,
	"prior_year_gpa" numeric(3, 2),
	"prior_attendance_rate" numeric(5, 4),
	"counselor_id" text NOT NULL,
	CONSTRAINT "student_profiles_student_number_unique" UNIQUE("student_number"),
	CONSTRAINT "chk_student_grade_level" CHECK ("student_profiles"."grade_level" >= 0 AND "student_profiles"."grade_level" <= 12),
	CONSTRAINT "chk_student_prior_gpa" CHECK ("student_profiles"."prior_year_gpa" IS NULL OR ("student_profiles"."prior_year_gpa" >= 0.00 AND "student_profiles"."prior_year_gpa" <= 4.00)),
	CONSTRAINT "chk_student_prior_att" CHECK ("student_profiles"."prior_attendance_rate" IS NULL OR ("student_profiles"."prior_attendance_rate" >= 0.0000 AND "student_profiles"."prior_attendance_rate" <= 1.0000))
);
--> statement-breakpoint
CREATE TABLE "student_risk_assessments" (
	"assessment_id" bigserial PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"student_id" text NOT NULL,
	"risk_score" numeric(5, 4) NOT NULL,
	"is_flagged" boolean NOT NULL,
	"flag_reason_summary" text NOT NULL,
	"behavior_embedding" vector(6) NOT NULL,
	CONSTRAINT "uq_risk_assessment_run_student" UNIQUE("run_id","student_id"),
	CONSTRAINT "chk_risk_score_range" CHECK ("student_risk_assessments"."risk_score" >= 0.0000 AND "student_risk_assessments"."risk_score" <= 1.0000)
);
--> statement-breakpoint
CREATE TABLE "student_risk_factors" (
	"assessment_id" bigint NOT NULL,
	"factor_code" text NOT NULL,
	"observed_value" numeric(8, 4) NOT NULL,
	"contribution_score" numeric(8, 4) NOT NULL,
	"explanation" text NOT NULL,
	CONSTRAINT "pk_student_risk_factors" PRIMARY KEY("assessment_id","factor_code")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"user_id" text PRIMARY KEY NOT NULL,
	"sourced_id" uuid NOT NULL,
	"given_name" text NOT NULL,
	"family_name" text NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"org_id" text NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "users_sourced_id_unique" UNIQUE("sourced_id"),
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "chk_users_role" CHECK ("users"."role" IN ('student', 'teacher', 'counselor', 'administrator')),
	CONSTRAINT "chk_users_status" CHECK ("users"."status" IN ('active', 'inactive'))
);
--> statement-breakpoint
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_sessions_parent_session_id_academic_sessions_session_id_fk" FOREIGN KEY ("parent_session_id") REFERENCES "public"."academic_sessions"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_student_id_student_profiles_student_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."student_profiles"("student_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_attendance_date_school_calendar_calendar_date_fk" FOREIGN KEY ("attendance_date") REFERENCES "public"."school_calendar"("calendar_date") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_recorded_by_users_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_org_id_orgs_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_section_id_sections_section_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."sections"("section_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_user_id_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_snapshots" ADD CONSTRAINT "grade_snapshots_enrollment_id_enrollments_enrollment_id_fk" FOREIGN KEY ("enrollment_id") REFERENCES "public"."enrollments"("enrollment_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_snapshots" ADD CONSTRAINT "grade_snapshots_grading_period_id_academic_sessions_session_id_fk" FOREIGN KEY ("grading_period_id") REFERENCES "public"."academic_sessions"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_snapshots" ADD CONSTRAINT "grade_snapshots_recorded_by_users_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nl_query_logs" ADD CONSTRAINT "nl_query_logs_asked_by_users_user_id_fk" FOREIGN KEY ("asked_by") REFERENCES "public"."users"("user_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orgs" ADD CONSTRAINT "orgs_parent_org_id_orgs_org_id_fk" FOREIGN KEY ("parent_org_id") REFERENCES "public"."orgs"("org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_calendar" ADD CONSTRAINT "school_calendar_term_id_academic_sessions_session_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."academic_sessions"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_course_id_courses_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("course_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_term_id_academic_sessions_session_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."academic_sessions"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_school_id_orgs_org_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."orgs"("org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_staff_id_users_user_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_student_id_users_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_counselor_id_users_user_id_fk" FOREIGN KEY ("counselor_id") REFERENCES "public"."users"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_risk_assessments" ADD CONSTRAINT "student_risk_assessments_run_id_risk_model_runs_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."risk_model_runs"("run_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_risk_assessments" ADD CONSTRAINT "student_risk_assessments_student_id_student_profiles_student_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."student_profiles"("student_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_risk_factors" ADD CONSTRAINT "student_risk_factors_assessment_id_student_risk_assessments_assessment_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."student_risk_assessments"("assessment_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_org_id_orgs_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("org_id") ON DELETE restrict ON UPDATE no action;