#!/usr/bin/env python3
"""
Deterministic PostgreSQL 17 + pgvector Hybrid RAG Indexer.

Builds a curated + live-queried K-12 knowledge corpus covering:
- schema_view: All 5 analytical views and core OneRoster 1.2 + ML tables (with join keys & 3NF notes)
- operational_definition: Locked Oakridge USD operational definitions (as-of date, windows, thresholds, OLS, ML)
- district_policy: MTSS tiered intervention playbook, chronic absenteeism, incomplete grades, transfers, nlq_reader security
- school_summary: Live summaries for the district and each school from PostgreSQL
- course_summary: Live summaries for every course (including Algebra II OLS section grade equity context)
- counselor_summary: Live caseload summaries for every counselor

Fits a deterministic TfidfVectorizer + TruncatedSVD pipeline (64-D L2-normalized embeddings, random_state=333),
upserts all documents into rag_documents (with PostgreSQL GENERATED ALWAYS tsvector + pgvector(64)),
removes stale doc_ids, and exports python/output/rag_embedding_model.json for exact query projection in Node.js.

Strict data hygiene:
- Reads ONLY observed records from PostgreSQL.
- NEVER accesses python/output/latent_eval_truth.json or any hidden latent factor.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

import numpy as np
import psycopg
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer

ROOT_DIR = Path(__file__).resolve().parent.parent
OUTPUT_MODEL_PATH = ROOT_DIR / "python" / "output" / "rag_embedding_model.json"
DEFAULT_DB_URL = "postgresql://k12_admin:k12_admin_pass@localhost:5432/k12_records"
EMBEDDING_DIM = 64
TOKEN_PATTERN = "[a-z0-9]{2,}"
RANDOM_STATE = 333


def load_env_file() -> None:
    env_path = ROOT_DIR / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip())


def format_grade_span(min_grade: int | None, max_grade: int | None) -> str:
    if min_grade is None or max_grade is None:
        return "N/A"
    lo = "K" if min_grade == 0 else str(min_grade)
    hi = "K" if max_grade == 0 else str(max_grade)
    return lo if lo == hi else f"{lo}-{hi}"


def build_schema_view_docs() -> list[dict[str, Any]]:
    return [
        {
            "doc_id": "schema-view-student-attendance-summary",
            "doc_type": "schema_view",
            "title": "Analytical View: v_student_attendance_summary",
            "source_ref": "db/sql/002_views_and_roles.sql#v_student_attendance_summary",
            "content": (
                "PostgreSQL view v_student_attendance_summary provides one row per student with pre-aggregated "
                "instructional attendance windows anchored to demo_as_of_date() (2025-11-14). "
                "Primary key / join key: student_id (joins to student_profiles.student_id, users.user_id, "
                "v_active_enrollment_grade_trends.student_id, v_latest_student_risk.student_id) and student_number "
                "(unique human-readable ID such as STU-EDGE-001). "
                "Columns include student_id, student_number, given_name, family_name, student_name, school_id, "
                "school_name, grade_level, enrollment_date, prior_year_gpa, incoming_band (derived via "
                "gpa_to_incoming_band(prior_year_gpa)), counselor_id, as_of_date, instructional_days_30d, "
                "attended_days_30d, missed_days_30d, unexcused_absences_30d, tardies_30d, attendance_rate_30d, "
                "sept_instructional_days, sept_missed_days, sept_unexcused_days, oct_missed_days, nov_missed_days, "
                "ytd_instructional_days, ytd_attended_days, ytd_missed_days, and attendance_rate_ytd. "
                "3NF note: attendance_records is keyed by (student_id, attendance_date) and joined to "
                "school_calendar.is_instructional = TRUE so multi-section enrollment never double-counts daily attendance."
            ),
            "metadata": {
                "object_type": "view",
                "object_name": "v_student_attendance_summary",
                "join_keys": ["student_id", "student_number", "school_id", "counselor_id"],
            },
        },
        {
            "doc_id": "schema-view-active-enrollment-grade-trends",
            "doc_type": "schema_view",
            "title": "Analytical View: v_active_enrollment_grade_trends",
            "source_ref": "db/sql/002_views_and_roles.sql#v_active_enrollment_grade_trends",
            "content": (
                "PostgreSQL view v_active_enrollment_grade_trends returns one row per active student enrollment "
                "(enrollments.role = 'student' AND enrollments.status = 'active') with longitudinal grade snapshots "
                "up to demo_as_of_date() (MP1-2025, MP2-2025, MP3-2025). Dropped enrollments are excluded. "
                "Join keys: enrollment_id, student_id, section_id, school_id, course_id, course_code. "
                "Columns include section_code, course_title, subject, snapshot_count, latest_period_id, "
                "latest_score, latest_letter (derived via score_to_letter(latest_score) — never stored on base tables), "
                "previous_period_id, previous_score, score_delta (latest_score - previous_score when snapshot_count >= 2), "
                "is_declining (snapshot_count >= 2 AND score_delta <= -5.00), is_passing (latest_score >= 60.00), "
                "is_incomplete (latest_score IS NULL), and missing_assignments."
            ),
            "metadata": {
                "object_type": "view",
                "object_name": "v_active_enrollment_grade_trends",
                "join_keys": ["enrollment_id", "student_id", "section_id", "course_id", "course_code"],
            },
        },
        {
            "doc_id": "schema-view-scenario1-at-risk",
            "doc_type": "schema_view",
            "title": "Analytical View: v_scenario1_at_risk_students",
            "source_ref": "db/sql/002_views_and_roles.sql#v_scenario1_at_risk_students",
            "content": (
                "PostgreSQL view v_scenario1_at_risk_students implements Acceptance Scenario 1: students with "
                "strictly below 85% attendance over the last 30 days (attendance_rate_30d < 0.85) AND declining "
                "grades in at least two active courses (declining_courses >= 2, where each declining course dropped "
                "by at least 5.00 points from previous to latest grading period). "
                "Combines v_student_attendance_summary and v_active_enrollment_grade_trends by student_id. "
                "Columns: student_id, student_number, student_name, school_id, school_name, grade_level, "
                "attended_days_30d, instructional_days_30d, missed_days_30d, attendance_rate_30d, active_courses, "
                "declining_courses, failing_courses, incomplete_courses, mean_current_score, and "
                "declining_course_details. Ordered by attendance_rate_30d ASC, declining_courses DESC, student_number ASC."
            ),
            "metadata": {
                "object_type": "view",
                "object_name": "v_scenario1_at_risk_students",
                "scenario": "scenario1",
                "join_keys": ["student_id", "student_number", "school_id"],
            },
        },
        {
            "doc_id": "schema-view-scenario2-section-equity",
            "doc_type": "schema_view",
            "title": "Analytical View: v_scenario2_section_grade_equity",
            "source_ref": "db/sql/002_views_and_roles.sql#v_scenario2_section_grade_equity",
            "content": (
                "PostgreSQL view v_scenario2_section_grade_equity implements Acceptance Scenario 2: section-level "
                "grade distributions and incoming-performance-adjusted equity metrics across all courses. "
                "Uses PostgreSQL aggregate OLS functions REGR_SLOPE(latest_score, prior_year_gpa) and "
                "REGR_INTERCEPT(latest_score, prior_year_gpa) per course_id on active graded enrollments. "
                "Columns: course_id, course_code, course_title, section_id, section_code, school_id, school_name, "
                "period_number, teacher_name (primary active teacher), graded_students, mean_raw_score, median_score, "
                "stddev_score, mean_incoming_gpa, expected_mean_score, adjusted_residual "
                "(mean_raw_score - expected_mean_score), pass_rate_pct, count_a, count_b, count_c, count_d, count_f. "
                "Positive adjusted_residual indicates a section outperforms incoming GPA expectations."
            ),
            "metadata": {
                "object_type": "view",
                "object_name": "v_scenario2_section_grade_equity",
                "scenario": "scenario2",
                "join_keys": ["course_id", "course_code", "section_id", "section_code", "school_id"],
            },
        },
        {
            "doc_id": "schema-view-latest-student-risk",
            "doc_type": "schema_view",
            "title": "Analytical View: v_latest_student_risk",
            "source_ref": "db/sql/002_views_and_roles.sql#v_latest_student_risk",
            "content": (
                "PostgreSQL view v_latest_student_risk exposes the most recent scikit-learn early-warning scoring "
                "run from risk_model_runs joined with student_risk_assessments, student_profiles, users, and orgs. "
                "Columns: assessment_id, run_id, as_of_date, model_version, student_id, student_number, student_name, "
                "school_id, school_name, grade_level, counselor_id, risk_score (0.0000 to 1.0000), is_flagged, "
                "flag_reason_summary, and behavior_embedding (pgvector vector(6) HNSW cosine-indexed embedding). "
                "Join assessment_id to student_risk_factors.assessment_id for per-factor additive log-odds explanations, "
                "or order by behavior_embedding <=> target_embedding for nearest behavioral peers."
            ),
            "metadata": {
                "object_type": "view",
                "object_name": "v_latest_student_risk",
                "join_keys": ["assessment_id", "student_id", "student_number", "run_id", "counselor_id"],
            },
        },
        {
            "doc_id": "schema-table-orgs-calendar",
            "doc_type": "schema_view",
            "title": "Core Tables: orgs, academic_sessions, school_calendar, district_config",
            "source_ref": "src/db/schema.ts#orgs-academic-sessions-school-calendar",
            "content": (
                "OneRoster 1.2 organizational and temporal foundation tables in strict 3NF: "
                "orgs (PK org_id, sourced_id UUID, name, org_type IN ('district','school'), school_level IN ('k8','high') "
                "or NULL for district, parent_org_id FK self-reference); "
                "academic_sessions (PK session_id, title, session_type IN ('schoolYear','term','gradingPeriod'), "
                "parent_session_id, start_date, end_date, period_order: MP1-2025=1, MP2-2025=2, MP3-2025=3); "
                "school_calendar (PK calendar_date, term_id FK academic_sessions, is_instructional boolean, day_label); "
                "district_config (PK config_key, config_value, description — stores demo_as_of_date=2025-11-14 and "
                "threshold parameters read by SQL helper function demo_as_of_date())."
            ),
            "metadata": {
                "object_type": "tables",
                "tables": ["orgs", "academic_sessions", "school_calendar", "district_config"],
                "join_keys": ["org_id", "session_id", "calendar_date", "term_id"],
            },
        },
        {
            "doc_id": "schema-table-users-profiles",
            "doc_type": "schema_view",
            "title": "Core Tables: users, staff_profiles, student_profiles (Subtype 3NF)",
            "source_ref": "src/db/schema.ts#users-staff-student-profiles",
            "content": (
                "OneRoster 1.2 user supertype and 1:1 subtype tables: "
                "users (PK user_id, sourced_id UUID, given_name, family_name, email UNIQUE, role IN "
                "('student','teacher','counselor','administrator'), org_id FK orgs.org_id, status IN ('active','inactive')); "
                "staff_profiles (PK/FK staff_id -> users.user_id, employee_number UNIQUE, department, hire_date); "
                "student_profiles (PK/FK student_id -> users.user_id, student_number UNIQUE, grade_level 0..12, "
                "enrollment_date, prior_year_gpa numeric(3,2), prior_attendance_rate numeric(5,4), counselor_id FK users.user_id). "
                "Strict 3NF hygiene: student_profiles NEVER stores derived incoming_band (computed via "
                "gpa_to_incoming_band(prior_year_gpa)) and NEVER stores hidden latent columns (no latent_factor or z_i)."
            ),
            "metadata": {
                "object_type": "tables",
                "tables": ["users", "staff_profiles", "student_profiles"],
                "join_keys": ["user_id", "staff_id", "student_id", "student_number", "counselor_id", "org_id"],
            },
        },
        {
            "doc_id": "schema-table-courses-sections-enrollments",
            "doc_type": "schema_view",
            "title": "Core Tables: courses, sections, enrollments (OneRoster Classes & Rosters)",
            "source_ref": "src/db/schema.ts#courses-sections-enrollments",
            "content": (
                "Academic catalog and scheduling tables in 3NF: "
                "courses (PK course_id, org_id FK orgs, course_code, title, subject, grade_level_min, grade_level_max, credits; "
                "UNIQUE(org_id, course_code)); "
                "sections (PK section_id, course_id FK courses, term_id FK academic_sessions, school_id FK orgs, "
                "section_code, period_number 1..8, room, max_capacity; UNIQUE(school_id, term_id, section_code)); "
                "enrollments (PK enrollment_id, section_id FK sections, user_id FK users, role IN ('student','teacher'), "
                "is_primary boolean, status IN ('active','dropped','completed'), begin_date, end_date). "
                "Partial unique indexes guarantee one active enrollment per (section_id, user_id, role) and one primary active "
                "teacher per section_id. Section transfers keep the prior row as status='dropped' with end_date and add a new "
                "status='active' row with begin_date."
            ),
            "metadata": {
                "object_type": "tables",
                "tables": ["courses", "sections", "enrollments"],
                "join_keys": ["course_id", "course_code", "section_id", "section_code", "enrollment_id", "user_id"],
            },
        },
        {
            "doc_id": "schema-table-attendance-grades",
            "doc_type": "schema_view",
            "title": "Core Tables: attendance_records and grade_snapshots (3NF Rules)",
            "source_ref": "src/db/schema.ts#attendance-records-grade-snapshots",
            "content": (
                "Longitudinal student activity tables in strict 3NF: "
                "attendance_records (PK attendance_id, student_id FK student_profiles, attendance_date FK school_calendar, "
                "status IN ('present','tardy','absent_excused','absent_unexcused'), minutes_late, recorded_by FK users, notes; "
                "UNIQUE(student_id, attendance_date)). 3NF note: attendance_records does NOT store school_id (obtain via "
                "users.org_id) and enforces minutes_late > 0 iff status = 'tardy'. "
                "grade_snapshots (PK grade_snapshot_id, enrollment_id FK enrollments, grading_period_id FK academic_sessions, "
                "numeric_score 0.00..100.00, missing_assignments >= 0, recorded_at, recorded_by; "
                "UNIQUE(enrollment_id, grading_period_id)). 3NF note: grade_snapshots NEVER stores letter_grade; "
                "letter grades are always derived at query time via score_to_letter(numeric_score)."
            ),
            "metadata": {
                "object_type": "tables",
                "tables": ["attendance_records", "grade_snapshots"],
                "join_keys": ["attendance_id", "student_id", "attendance_date", "grade_snapshot_id", "enrollment_id", "grading_period_id"],
            },
        },
        {
            "doc_id": "schema-table-risk-assessments",
            "doc_type": "schema_view",
            "title": "ML & Vector Tables: risk_model_runs, student_risk_assessments, student_risk_factors, rag_documents",
            "source_ref": "src/db/schema.ts#risk-and-rag-tables",
            "content": (
                "Early-warning analytics and Hybrid RAG storage tables: "
                "risk_model_runs (PK run_id, as_of_date, model_version, algorithm, cv_roc_auc, cv_pr_auc, feature_weights jsonb, created_at); "
                "student_risk_assessments (PK assessment_id, run_id FK risk_model_runs, student_id FK student_profiles, "
                "risk_score numeric(5,4), is_flagged boolean, flag_reason_summary, behavior_embedding vector(6) with HNSW cosine index); "
                "student_risk_factors (composite PK (assessment_id, factor_code), observed_value, contribution_score, explanation); "
                "rag_documents (PK doc_id, doc_type, title, source_ref, content, metadata jsonb, tsv generated tsvector with GIN index, "
                "embedding vector(64) with HNSW cosine index, updated_at). "
                "Audit and conversation tables (nl_query_logs, assistant_chats, assistant_messages, assistant_message_feedback) "
                "are strictly excluded from the nlq_reader role."
            ),
            "metadata": {
                "object_type": "tables",
                "tables": ["risk_model_runs", "student_risk_assessments", "student_risk_factors", "rag_documents"],
                "join_keys": ["run_id", "assessment_id", "student_id", "doc_id"],
            },
        },
    ]


def build_operational_definition_docs(
    as_of_date: str,
    risk_run: dict[str, Any] | None,
) -> list[dict[str, Any]]:
    risk_metrics_text = (
        f"Latest run {risk_run['run_id']} ({risk_run['model_version']}, {risk_run['algorithm']}) "
        f"achieved 5-fold cross-validated ROC-AUC = {risk_run['cv_roc_auc']} and PR-AUC = {risk_run['cv_pr_auc']}, "
        f"scoring {risk_run['scored_count']} students with {risk_run['flagged_count']} flagged."
        if risk_run
        else "Model metrics are stored per run in risk_model_runs."
    )

    return [
        {
            "doc_id": "def-reference-date-school-year",
            "doc_type": "operational_definition",
            "title": "Operational Definition: Reference Date (demo_as_of_date) & Academic Calendar SY2025-2026",
            "source_ref": "src/lib/config.ts#DEMO_AS_OF_DATE",
            "content": (
                f"Oakridge Unified School District locks its reproducible analytics reference date to "
                f"demo_as_of_date() = {as_of_date} stored in district_config (config_key = 'demo_as_of_date') "
                "rather than CURRENT_DATE. Active academic year is SY2025-2026 (2025-08-25 through 2026-06-05), "
                "Fall Term TERM-2025-FALL (2025-08-25 through 2025-12-19). Three completed Fall grading periods exist "
                "through the reference date: MP1-2025 (2025-08-25 to 2025-09-19, period_order=1), MP2-2025 "
                "(2025-09-22 to 2025-10-17, period_order=2), and MP3-2025 (2025-10-20 to 2025-11-14, period_order=3). "
                "All relative date windows ('last 30 days', 'current marking period', 'YTD') anchor strictly to demo_as_of_date()."
            ),
            "metadata": {
                "definition_key": "demo_as_of_date",
                "value": as_of_date,
                "school_year": "SY2025-2026",
            },
        },
        {
            "doc_id": "def-last-30d-attendance",
            "doc_type": "operational_definition",
            "title": "Operational Definition: Last 30 Days Attendance Window & Strict < 85% Threshold",
            "source_ref": "src/lib/config.ts#last_30_days_window",
            "content": (
                "The 'last 30 days' window spans the inclusive 30-calendar-day range [demo_as_of_date() - 29 days, demo_as_of_date()] "
                "= 2025-10-16 through 2025-11-14, containing exactly 20 instructional days in school_calendar "
                "(is_instructional = TRUE). Attendance rate is computed as (present + tardy) / enrolled_instructional_days. "
                "Tardies count as attended days for daily attendance rate (tracked separately in tardies_30d). "
                "Mid-term transfers use only instructional days on or after student_profiles.enrollment_date (for example, "
                "a student enrolled mid-window may have 17 instructional days instead of 20). "
                "Scenario 1 requires strictly below 85% (attendance_rate_30d < 0.85): 16/20 = 0.8000 (80.0%) qualifies, "
                "whereas exact 17/20 = 0.8500 (85.0%) is strictly excluded."
            ),
            "metadata": {
                "definition_key": "last_30d_attendance",
                "window_start": "2025-10-16",
                "window_end": "2025-11-14",
                "instructional_days": 20,
                "threshold": "< 0.85",
            },
        },
        {
            "doc_id": "def-september-2025-window",
            "doc_type": "operational_definition",
            "title": "Operational Definition: September 2025 Attendance Window & Strict > 5 Missed Days",
            "source_ref": "src/lib/config.ts#september_2025_window",
            "content": (
                "The September 2025 attendance window spans 2025-09-01 through 2025-09-30 and contains exactly 21 "
                "instructional days in school_calendar (excluding Labor Day 2025-09-01 and weekends). "
                "Missed days (sept_missed_days) count both absent_excused and absent_unexcused statuses; unexcused-only "
                "absences are tracked separately in sept_unexcused_days. "
                "Acceptance Scenario 3 ('missed more than five days in September') uses a strict greater-than comparison "
                "(sept_missed_days > 5): 6 or more missed days qualifies, while exactly 5 missed days is excluded."
            ),
            "metadata": {
                "definition_key": "september_2025_window",
                "window_start": "2025-09-01",
                "window_end": "2025-09-30",
                "instructional_days": 21,
                "threshold": "> 5",
            },
        },
        {
            "doc_id": "def-declining-course",
            "doc_type": "operational_definition",
            "title": "Operational Definition: Declining Course (<= -5.00 pts on Active Enrollments)",
            "source_ref": "src/lib/config.ts#declining_course",
            "content": (
                "An active student course enrollment is classified as declining (is_declining = TRUE in "
                "v_active_enrollment_grade_trends) when it has at least 2 grade snapshots on or before demo_as_of_date() "
                "(snapshot_count >= 2) AND (latest_score - previous_score) <= -5.00 percentage points across the two "
                "most recent grading periods (typically MP2-2025 to MP3-2025). "
                "Evaluated strictly on active enrollments (enrollments.status = 'active'); dropped enrollments are excluded. "
                "Students with only 1 snapshot (such as mid-term transfers with 0 multi-period trends) have score_delta = NULL "
                "and is_declining = FALSE. Scenario 1 requires declining_courses >= 2 alongside attendance_rate_30d < 0.85."
            ),
            "metadata": {
                "definition_key": "declining_course",
                "delta_threshold": -5.0,
                "min_snapshots": 2,
                "scenario1_min_courses": 2,
            },
        },
        {
            "doc_id": "def-passing-everything",
            "doc_type": "operational_definition",
            "title": "Operational Definition: Passing Everything (Strict) & SQL Letter Grade Scale",
            "source_ref": "src/lib/config.ts#passing_everything",
            "content": (
                "A student satisfies 'passing everything' (used in Acceptance Scenario 3) if and only if ALL three "
                "conditions hold on their active enrollments in v_active_enrollment_grade_trends: "
                "(1) active_courses >= 1, (2) incomplete_courses = 0 (every active enrollment has a non-NULL latest_score), "
                "and (3) every active enrollment has latest_score >= 60.00 (failing_courses = 0). "
                "Students missing a grade snapshot in any active course (is_incomplete = TRUE) are strictly excluded from "
                "'passing everything' and surfaced in the incomplete-grade audit. "
                "Numeric scores map to letter grades solely via SQL function score_to_letter(numeric_score): "
                "A >= 90.00, B 80.00-89.99, C 70.00-79.99, D 60.00-69.99, F < 60.00."
            ),
            "metadata": {
                "definition_key": "passing_everything",
                "passing_min_score": 60.0,
                "requires_zero_incomplete": True,
                "letter_scale": {"A": ">=90", "B": "80-89.99", "C": "70-79.99", "D": "60-69.99", "F": "<60"},
            },
        },
        {
            "doc_id": "def-incoming-performance-adjustment",
            "doc_type": "operational_definition",
            "title": "Operational Definition: Incoming Performance Adjustment (Course OLS & GPA Bands)",
            "source_ref": "src/lib/config.ts#incoming_performance_adjustment",
            "content": (
                "To compare grading equity fairly across sections of the same course (Acceptance Scenario 2), "
                "v_scenario2_section_grade_equity fits a course-level Ordinary Least Squares (OLS) regression of "
                "latest_score on prior_year_gpa using PostgreSQL built-in aggregates REGR_SLOPE(latest_score, prior_year_gpa) "
                "and REGR_INTERCEPT(latest_score, prior_year_gpa). "
                "For each section: expected_mean_score = ols_intercept + ols_slope * mean_incoming_gpa, and "
                "adjusted_residual = mean_raw_score - expected_mean_score. Positive residuals indicate stronger outcomes "
                "relative to incoming student preparation; negative residuals indicate lower outcomes than expected. "
                "Stratified comparisons also group students via gpa_to_incoming_band(prior_year_gpa): "
                "Low (< 2.50), Medium (2.50 to 3.29), High (>= 3.30), Unknown (NULL)."
            ),
            "metadata": {
                "definition_key": "incoming_performance_adjustment",
                "method": "course_level_ols",
                "bands": {"Low": "<2.50", "Medium": "2.50-3.29", "High": ">=3.30"},
            },
        },
        {
            "doc_id": "def-early-warning-model",
            "doc_type": "operational_definition",
            "title": "Operational Definition: Early-Warning ML Risk Model & 6-D pgvector Behavioral Embeddings",
            "source_ref": "python/run_risk_scoring.py",
            "content": (
                "Oakridge USD runs a repeatable scikit-learn temporal early-warning pipeline (StandardScaler + L2 "
                "LogisticRegression with class_weight='balanced', random_state=333) trained strictly on observed features "
                "through MP2 (2025-10-17) to predict MP3 academic distress (>=1 failing course at MP3 OR >=2 courses "
                "dropping >=5 pts MP2->MP3), then scores all students as of demo_as_of_date() = 2025-11-14. "
                "The 8 observed features are att_rate_recent, unexcused_rate_recent, tardy_rate_recent, mean_latest_score, "
                "mean_grade_delta, failing_ratio, avg_missing_assignments, and prior_year_gpa. "
                f"{risk_metrics_text} "
                "A student is flagged (is_flagged = TRUE) when risk_score >= 0.78 OR Scenario 1 rule holds OR failing_count >= 2. "
                "Top 5 additive log-odds factor contributions are stored in student_risk_factors. "
                "Six standardized indicators (att_rate_recent, unexcused_rate_recent, tardy_rate_recent, mean_latest_score, "
                "mean_grade_delta, failing_ratio) are stored in student_risk_assessments.behavior_embedding (vector(6)) with an "
                "HNSW vector_cosine_ops index to find behaviorally similar peer students via cosine distance (<=>)."
            ),
            "metadata": {
                "definition_key": "early_warning_ml_model",
                "flag_threshold": 0.78,
                "embedding_dim": 6,
                "risk_run": risk_run or {},
            },
        },
    ]


def build_district_policy_docs() -> list[dict[str, Any]]:
    return [
        {
            "doc_id": "policy-mtss-intervention-playbook",
            "doc_type": "district_policy",
            "title": "District Policy: MTSS Tier 1 / Tier 2 / Tier 3 Attendance & Academic Intervention Playbook",
            "source_ref": "docs/overview.md#mtss-intervention-tiers",
            "content": (
                "Oakridge Unified School District organizes student support under a Multi-Tiered System of Supports (MTSS): "
                "Tier 1 (Universal Support): students with >= 95% 30-day attendance, passing all active courses (>= 60.00), "
                "and low ML risk score receive standard classroom instruction and periodic counselor check-ins. "
                "Tier 2 (Targeted Intervention): students with 85.0%-94.9% 30-day attendance, 1 declining or failing course, "
                "4-5 monthly absences, or moderate ML risk (0.50-0.77) receive a bi-weekly counselor check-in, missing-assignment "
                "recovery coaching, parent communication, and targeted tutoring or Check-In/Check-Out (CICO). "
                "Tier 3 (Intensive Case Management): students meeting Scenario 1 (< 85% 30-day attendance AND >= 2 declining "
                "courses), flagged by the ML early-warning model (risk_score >= 0.78), or failing >= 2 courses receive an "
                "immediate counselor-led family conference, written Attendance & Academic Recovery Plan, weekly progress "
                "monitoring, and review of behaviorally similar peers to match proven support strategies."
            ),
            "metadata": {
                "policy_area": "mtss",
                "tiers": ["Tier 1", "Tier 2", "Tier 3"],
            },
        },
        {
            "doc_id": "policy-chronic-absenteeism",
            "doc_type": "district_policy",
            "title": "District Policy: Chronic Absenteeism Guidance & Resilient High-Absentee Monitoring",
            "source_ref": "docs/overview.md#chronic-absenteeism-policy",
            "content": (
                "Chronic absenteeism is defined as missing 10% or more of enrolled instructional days (< 90% YTD attendance) "
                "or missing more than 5 instructional days within a single calendar month (such as September 2025's 21 "
                "instructional days). Both excused (absent_excused) and unexcused (absent_unexcused) absences count toward "
                "chronic absenteeism because lost instructional time impacts learning regardless of reason; however, "
                "unexcused absences (> 3 in a month) trigger accelerated outreach for engagement or transportation barriers. "
                "Scenario 3 highlights 'resilient high-absentee' students (e.g., 10th graders with > 5 September absences who "
                "are currently passing every course): counselors proactively conduct a non-punitive wellness and barrier check "
                "to prevent delayed academic decline in MP3 and final exams."
            ),
            "metadata": {
                "policy_area": "attendance",
                "chronic_ytd_threshold": 0.90,
                "monthly_alert_days": 5,
            },
        },
        {
            "doc_id": "policy-incomplete-grade-resolution",
            "doc_type": "district_policy",
            "title": "District Policy: Incomplete Grade Resolution & Academic Audit Workflow",
            "source_ref": "sql/queries/07_incomplete_grade_history_audit.sql",
            "content": (
                "An active enrollment with no recorded numeric_score in grade_snapshots up to demo_as_of_date() is flagged "
                "as is_incomplete = TRUE in v_active_enrollment_grade_trends. Under Oakridge USD policy, incomplete grades "
                "cannot be treated as passing: any student with incomplete_courses >= 1 is excluded from 'passing everything' "
                "cohorts (Scenario 3) until the teacher posts a valid numeric score (0.00-100.00). "
                "Common causes include mid-term transfer onboarding (for example, recent enrollees awaiting transfer grade "
                "equivalency) or ungraded makeup assessments. Counselors review the incomplete-grade audit weekly with "
                "primary section teachers to resolve missing marks within 10 instructional days."
            ),
            "metadata": {
                "policy_area": "grading",
                "resolution_window_days": 10,
            },
        },
        {
            "doc_id": "policy-transfer-attendance-single-counting",
            "doc_type": "district_policy",
            "title": "District Policy: Section Transfers, Mid-Term Enrollment & Daily Attendance Single-Counting",
            "source_ref": "docs/overview.md#transfer-single-counting",
            "content": (
                "Oakridge USD enforces strict attendance and enrollment accounting rules for mobile and multi-section students: "
                "(1) Single-Counting Daily Attendance: attendance_records enforces UNIQUE(student_id, attendance_date), so a "
                "high school student enrolled in 6-7 concurrent sections or transferring sections mid-term is counted exactly "
                "once per instructional day. (2) Section Transfers: when a student switches sections (e.g., HS-ALG2-01 to "
                "HS-ALG2-05), the prior enrollment is preserved as status='dropped' with end_date and the new enrollment is "
                "created as status='active' with begin_date; grade trends and current passing checks evaluate active "
                "enrollments only. (3) Mid-Term Enrollees: attendance denominators include only instructional days on or after "
                "student_profiles.enrollment_date so recent transfers are never penalized for days before arrival."
            ),
            "metadata": {
                "policy_area": "enrollment_and_transfers",
                "single_counting_constraint": "uq_attendance_student_date",
            },
        },
        {
            "doc_id": "policy-nlq-security-privacy",
            "doc_type": "district_policy",
            "title": "District Policy: Read-Only nlq_reader Database Security & Privacy Guardrails",
            "source_ref": "db/sql/002_views_and_roles.sql#nlq_reader",
            "content": (
                "All plain-English assistant and Natural-Language-to-SQL queries execute strictly through the restricted "
                "PostgreSQL role nlq_reader, hardened at both application and database layers: "
                "(1) PostgreSQL role settings enforce default_transaction_read_only = on, statement_timeout = '5000ms', and "
                "lock_timeout = '1000ms'. (2) Application SQL guard permits only SELECT or WITH read-only statements, rejects "
                "DDL/DML keywords (INSERT, UPDATE, DELETE, DROP, ALTER, TRUNCATE, GRANT, COPY), blocks semicolons, SQL "
                "comments, and system catalogs, and wraps every query in LIMIT 200. (3) nlq_reader holds SELECT privileges "
                "only on approved educational tables, the 5 analytical views, and rag_documents; it is explicitly revoked "
                "(REVOKE ALL) from audit and conversation tables: nl_query_logs, assistant_chats, assistant_messages, and "
                "assistant_message_feedback."
            ),
            "metadata": {
                "policy_area": "security_and_privacy",
                "db_role": "nlq_reader",
                "statement_timeout_ms": 5000,
                "row_limit": 200,
            },
        },
    ]


def fetch_live_entity_docs(cur: psycopg.Cursor) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    docs: list[dict[str, Any]] = []

    # 1. Latest risk run metadata (also used in operational_definition card)
    cur.execute(
        """
        SELECT
          r.run_id,
          r.as_of_date::text,
          r.model_version,
          r.algorithm,
          r.cv_roc_auc::text,
          r.cv_pr_auc::text,
          COUNT(a.assessment_id)::int AS scored_count,
          COUNT(*) FILTER (WHERE a.is_flagged)::int AS flagged_count
        FROM risk_model_runs r
        LEFT JOIN student_risk_assessments a ON a.run_id = r.run_id
        GROUP BY r.run_id, r.as_of_date, r.model_version, r.algorithm, r.cv_roc_auc, r.cv_pr_auc, r.created_at
        ORDER BY r.created_at DESC
        LIMIT 1
        """
    )
    rr = cur.fetchone()
    risk_run = (
        {
            "run_id": rr[0],
            "as_of_date": rr[1],
            "model_version": rr[2],
            "algorithm": rr[3],
            "cv_roc_auc": rr[4],
            "cv_pr_auc": rr[5],
            "scored_count": rr[6],
            "flagged_count": rr[7],
        }
        if rr
        else None
    )

    # 2. School & District Summaries (school_summary)
    cur.execute(
        """
        SELECT
          o.org_id,
          o.name,
          o.org_type,
          o.school_level,
          COUNT(att.student_id)::int AS student_count,
          MIN(att.grade_level) AS min_grade,
          MAX(att.grade_level) AS max_grade,
          ROUND(AVG(att.attendance_rate_30d) * 100, 2) AS avg_att_30d_pct,
          ROUND(AVG(att.attendance_rate_ytd) * 100, 2) AS avg_att_ytd_pct,
          COUNT(*) FILTER (WHERE r.is_flagged)::int AS flagged_count,
          COUNT(s1.student_id)::int AS scenario1_count
        FROM orgs o
        LEFT JOIN v_student_attendance_summary att
          ON (o.org_type = 'school' AND att.school_id = o.org_id)
          OR (o.org_type = 'district')
        LEFT JOIN v_latest_student_risk r ON r.student_id = att.student_id
        LEFT JOIN v_scenario1_at_risk_students s1 ON s1.student_id = att.student_id
        GROUP BY o.org_id, o.name, o.org_type, o.school_level
        ORDER BY o.org_id ASC
        """
    )
    for (
        org_id,
        name,
        org_type,
        school_level,
        student_count,
        min_grade,
        max_grade,
        avg_att_30d_pct,
        avg_att_ytd_pct,
        flagged_count,
        scenario1_count,
    ) in cur.fetchall():
        grade_span = format_grade_span(min_grade, max_grade)
        level_label = (
            "Unified K-12 District"
            if org_type == "district"
            else ("High School (Grades 9-12)" if school_level == "high" else "K-8 Academy (Grades K-8)")
        )
        att_30d_str = f"{float(avg_att_30d_pct):.2f}%" if avg_att_30d_pct is not None else "N/A"
        att_ytd_str = f"{float(avg_att_ytd_pct):.2f}%" if avg_att_ytd_pct is not None else "N/A"
        doc_id = f"school-{org_id.lower()}"
        docs.append(
            {
                "doc_id": doc_id,
                "doc_type": "school_summary",
                "title": f"School Profile: {name} ({org_id})",
                "source_ref": f"orgs/{org_id}",
                "content": (
                    f"{name} (org_id={org_id}, type={org_type}, level={level_label}) serves {student_count} "
                    f"active students across grades {grade_span} in SY2025-2026 as of 2025-11-14. "
                    f"Average last-30-day attendance rate is {att_30d_str} (YTD average {att_ytd_str}). "
                    f"Early-warning analytics flag {flagged_count} students for ML/multi-factor review and "
                    f"{scenario1_count} students meeting strict Scenario 1 criteria (< 85% 30-day attendance and "
                    f">= 2 declining active courses)."
                ),
                "metadata": {
                    "org_id": org_id,
                    "org_name": name,
                    "org_type": org_type,
                    "school_level": school_level,
                    "student_count": student_count,
                    "grade_span": grade_span,
                    "avg_attendance_30d_pct": float(avg_att_30d_pct) if avg_att_30d_pct is not None else None,
                    "flagged_count": flagged_count,
                    "scenario1_count": scenario1_count,
                },
            }
        )

    # 3. Course Summaries (course_summary) + Section Equity details
    cur.execute(
        """
        SELECT
          course_id,
          section_code,
          teacher_name,
          period_number,
          graded_students,
          mean_raw_score,
          mean_incoming_gpa,
          expected_mean_score,
          adjusted_residual,
          pass_rate_pct
        FROM v_scenario2_section_grade_equity
        ORDER BY course_id ASC, section_code ASC
        """
    )
    sections_by_course: dict[str, list[dict[str, Any]]] = {}
    for row in cur.fetchall():
        sections_by_course.setdefault(row[0], []).append(
            {
                "section_code": row[1],
                "teacher_name": row[2],
                "period_number": row[3],
                "graded_students": row[4],
                "mean_raw_score": float(row[5]) if row[5] is not None else None,
                "mean_incoming_gpa": float(row[6]) if row[6] is not None else None,
                "expected_mean_score": float(row[7]) if row[7] is not None else None,
                "adjusted_residual": float(row[8]) if row[8] is not None else None,
                "pass_rate_pct": float(row[9]) if row[9] is not None else None,
            }
        )

    cur.execute(
        """
        SELECT
          c.course_id,
          c.course_code,
          c.title,
          c.subject,
          c.grade_level_min,
          c.grade_level_max,
          c.credits,
          o.name AS org_name,
          COUNT(DISTINCT s.section_id)::int AS section_count,
          COUNT(gt.enrollment_id)::int AS active_enrollments,
          COUNT(gt.latest_score)::int AS graded_students,
          ROUND(AVG(gt.latest_score), 2) AS mean_score,
          ROUND(
            (COUNT(*) FILTER (WHERE gt.is_passing)::numeric / NULLIF(COUNT(gt.latest_score), 0)) * 100,
            1
          ) AS pass_rate_pct
        FROM courses c
        JOIN orgs o ON o.org_id = c.org_id
        LEFT JOIN sections s ON s.course_id = c.course_id
        LEFT JOIN v_active_enrollment_grade_trends gt ON gt.course_id = c.course_id
        GROUP BY c.course_id, c.course_code, c.title, c.subject, c.grade_level_min, c.grade_level_max, c.credits, o.name
        ORDER BY c.course_code ASC
        """
    )
    for (
        course_id,
        course_code,
        title,
        subject,
        gmin,
        gmax,
        credits,
        org_name,
        section_count,
        active_enrollments,
        graded_students,
        mean_score,
        pass_rate_pct,
    ) in cur.fetchall():
        grade_span = format_grade_span(gmin, gmax)
        mean_str = f"{float(mean_score):.2f}" if mean_score is not None else "N/A"
        pass_str = f"{float(pass_rate_pct):.1f}%" if pass_rate_pct is not None else "N/A"
        sec_list = sections_by_course.get(course_id, [])

        equity_note = ""
        if course_code == "HS-ALG2" and sec_list:
            sec_details = "; ".join(
                f"{s['section_code']} ({s['teacher_name']}, P{s['period_number']}, n={s['graded_students']}, "
                f"raw={s['mean_raw_score']:.2f}, priorGPA={s['mean_incoming_gpa']:.3f}, "
                f"expected={s['expected_mean_score']:.2f}, residual={s['adjusted_residual']:+.2f}, "
                f"pass={s['pass_rate_pct']:.1f}%)"
                for s in sec_list
                if s["mean_raw_score"] is not None and s["adjusted_residual"] is not None
            )
            equity_note = (
                " Algebra II (HS-ALG2) is the flagship Scenario 2 Section Grade Equity course demonstrating "
                "Simpson's-style incoming-GPA adjustment reversal: raw scores alone misrank sections because "
                "incoming prior_year_gpa varies widely across sections. Section breakdown: "
                f"{sec_details}. Inspect full OLS & stratified GPA bands at /sections?courseCode=HS-ALG2."
            )
        elif sec_list:
            valid_res = [s for s in sec_list if s["adjusted_residual"] is not None]
            if valid_res:
                best = max(valid_res, key=lambda x: x["adjusted_residual"])
                worst = min(valid_res, key=lambda x: x["adjusted_residual"])
                equity_note = (
                    f" Section OLS residuals range from {worst['section_code']} ({worst['adjusted_residual']:+.2f} pts, "
                    f"teacher {worst['teacher_name']}) to {best['section_code']} ({best['adjusted_residual']:+.2f} pts, "
                    f"teacher {best['teacher_name']}). View at /sections?courseCode={course_code}."
                )

        doc_id = f"course-{course_code.lower()}"
        docs.append(
            {
                "doc_id": doc_id,
                "doc_type": "course_summary",
                "title": f"Course Summary: {course_code} — {title} ({subject})",
                "source_ref": f"courses/{course_code}",
                "content": (
                    f"Course {course_code} ({title}, course_id={course_id}) in the {subject} department "
                    f"is cataloged under {org_name} for grades {grade_span} ({float(credits):.2f} credits). "
                    f"Fall 2025 runs {section_count} active section(s) with {active_enrollments} active student "
                    f"enrollments ({graded_students} graded), mean latest score {mean_str}, and pass rate {pass_str}."
                    f"{equity_note}"
                ),
                "metadata": {
                    "course_id": course_id,
                    "course_code": course_code,
                    "title": title,
                    "subject": subject,
                    "grade_span": grade_span,
                    "section_count": section_count,
                    "active_enrollments": active_enrollments,
                    "mean_score": float(mean_score) if mean_score is not None else None,
                    "pass_rate_pct": float(pass_rate_pct) if pass_rate_pct is not None else None,
                },
            }
        )

    # 4. Counselor Summaries (counselor_summary)
    cur.execute(
        """
        SELECT
          u.user_id,
          (u.given_name || ' ' || u.family_name) AS counselor_name,
          u.email,
          o.org_id,
          o.name AS school_name,
          COALESCE(sp_staff.department, 'Student Counseling') AS department,
          COUNT(att.student_id)::int AS caseload_size,
          MIN(att.grade_level) AS min_grade,
          MAX(att.grade_level) AS max_grade,
          ROUND(AVG(att.attendance_rate_30d) * 100, 2) AS avg_att_30d_pct,
          COUNT(*) FILTER (WHERE r.is_flagged)::int AS flagged_count,
          COUNT(s1.student_id)::int AS scenario1_count
        FROM users u
        JOIN orgs o ON o.org_id = u.org_id
        LEFT JOIN staff_profiles sp_staff ON sp_staff.staff_id = u.user_id
        LEFT JOIN v_student_attendance_summary att ON att.counselor_id = u.user_id
        LEFT JOIN v_latest_student_risk r ON r.student_id = att.student_id
        LEFT JOIN v_scenario1_at_risk_students s1 ON s1.student_id = att.student_id
        WHERE u.role = 'counselor'
        GROUP BY u.user_id, u.given_name, u.family_name, u.email, o.org_id, o.name, sp_staff.department
        ORDER BY u.user_id ASC
        """
    )
    for (
        user_id,
        counselor_name,
        email,
        org_id,
        school_name,
        department,
        caseload_size,
        min_grade,
        max_grade,
        avg_att_30d_pct,
        flagged_count,
        scenario1_count,
    ) in cur.fetchall():
        grade_span = format_grade_span(min_grade, max_grade)
        att_str = f"{float(avg_att_30d_pct):.2f}%" if avg_att_30d_pct is not None else "N/A"
        doc_id = f"counselor-{user_id.lower()}"
        docs.append(
            {
                "doc_id": doc_id,
                "doc_type": "counselor_summary",
                "title": f"Counselor Caseload: {counselor_name} ({user_id}, {school_name})",
                "source_ref": f"users/{user_id}",
                "content": (
                    f"Counselor {counselor_name} (user_id={user_id}, email={email}, department={department}) "
                    f"is assigned to {school_name} ({org_id}). Active caseload: {caseload_size} students across "
                    f"grades {grade_span}, with mean last-30-day attendance of {att_str}. "
                    f"Current intervention load includes {flagged_count} ML-flagged early-warning students and "
                    f"{scenario1_count} strict Scenario 1 at-risk students (< 85% 30-day attendance and >= 2 declining courses)."
                ),
                "metadata": {
                    "user_id": user_id,
                    "counselor_name": counselor_name,
                    "email": email,
                    "school_id": org_id,
                    "school_name": school_name,
                    "caseload_size": caseload_size,
                    "grade_span": grade_span,
                    "avg_attendance_30d_pct": float(avg_att_30d_pct) if avg_att_30d_pct is not None else None,
                    "flagged_count": flagged_count,
                    "scenario1_count": scenario1_count,
                },
            }
        )

    return docs, risk_run


def l2_normalize_rows(matrix: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    normalized = np.zeros_like(matrix, dtype=np.float64)
    for i in range(matrix.shape[0]):
        n = float(norms[i, 0])
        if n > 1e-12:
            normalized[i] = matrix[i] / n
        else:
            # Guard zero-norm vector so pgvector cosine distance (<=>) never returns NaN
            normalized[i, 0] = 1.0
    return normalized


def fit_embeddings(
    docs: list[dict[str, Any]],
) -> tuple[np.ndarray, dict[str, Any]]:
    corpus_texts = [f"{d['title']}\n{d['content']}" for d in docs]

    vectorizer = TfidfVectorizer(
        max_features=512,
        ngram_range=(1, 2),
        stop_words="english",
        sublinear_tf=True,
        token_pattern=TOKEN_PATTERN,
        lowercase=True,
        norm="l2",
    )
    tfidf_matrix = vectorizer.fit_transform(corpus_texts)
    n_docs, n_features = tfidf_matrix.shape

    n_components = min(EMBEDDING_DIM, n_docs - 1, n_features - 1)
    if n_components < 1:
        raise RuntimeError(
            f"Insufficient corpus size ({n_docs} docs, {n_features} features) for TruncatedSVD."
        )

    svd = TruncatedSVD(n_components=n_components, random_state=RANDOM_STATE)
    reduced = svd.fit_transform(tfidf_matrix)

    # Pad cleanly to exact EMBEDDING_DIM (64) dimensions if n_components < 64
    padded_embeddings = np.zeros((n_docs, EMBEDDING_DIM), dtype=np.float64)
    padded_embeddings[:, :n_components] = reduced
    doc_embeddings = l2_normalize_rows(padded_embeddings)

    padded_components = np.zeros((EMBEDDING_DIM, n_features), dtype=np.float64)
    padded_components[:n_components, :] = svd.components_

    ordered_vocab = {
        term: int(idx)
        for term, idx in sorted(vectorizer.vocabulary_.items(), key=lambda kv: kv[1])
    }

    model_payload = {
        "dim": EMBEDDING_DIM,
        "token_pattern": TOKEN_PATTERN,
        "stop_words": sorted(vectorizer.get_stop_words() or []),
        "vocabulary": ordered_vocab,
        "idf": [round(float(val), 8) for val in vectorizer.idf_],
        "components": [
            [round(float(val), 8) for val in row] for row in padded_components
        ],
    }

    return doc_embeddings, model_payload


def main() -> int:
    load_env_file()
    db_url = os.environ.get("DATABASE_URL", DEFAULT_DB_URL)

    with psycopg.connect(db_url) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT demo_as_of_date()::text")
            as_of_date = cur.fetchone()[0]

            live_docs, risk_run = fetch_live_entity_docs(cur)

            docs: list[dict[str, Any]] = []
            docs.extend(build_schema_view_docs())
            docs.extend(build_operational_definition_docs(as_of_date, risk_run))
            docs.extend(build_district_policy_docs())
            docs.extend(live_docs)

            # Sort deterministically by doc_id before vectorization
            docs.sort(key=lambda d: d["doc_id"])

            # Validate schema column length bounds
            for d in docs:
                assert len(d["doc_id"]) <= 64, f"doc_id too long: {d['doc_id']}"
                assert len(d["doc_type"]) <= 32, f"doc_type too long: {d['doc_type']}"
                assert len(d["title"]) <= 200, f"title too long: {d['title']}"
                assert len(d["source_ref"]) <= 160, f"source_ref too long: {d['source_ref']}"

            embeddings, model_payload = fit_embeddings(docs)

            upsert_rows = []
            for idx, doc in enumerate(docs):
                vec_str = "[" + ",".join(f"{float(v):.6f}" for v in embeddings[idx]) + "]"
                upsert_rows.append(
                    (
                        doc["doc_id"],
                        doc["doc_type"],
                        doc["title"],
                        doc["source_ref"],
                        doc["content"],
                        json.dumps(doc["metadata"], ensure_ascii=False),
                        vec_str,
                    )
                )

            cur.executemany(
                """
                INSERT INTO rag_documents (
                  doc_id, doc_type, title, source_ref, content, metadata, embedding, updated_at
                ) VALUES (
                  %s, %s, %s, %s, %s, %s::jsonb, %s::vector, NOW()
                )
                ON CONFLICT (doc_id) DO UPDATE SET
                  doc_type = EXCLUDED.doc_type,
                  title = EXCLUDED.title,
                  source_ref = EXCLUDED.source_ref,
                  content = EXCLUDED.content,
                  metadata = EXCLUDED.metadata,
                  embedding = EXCLUDED.embedding,
                  updated_at = NOW()
                """,
                upsert_rows,
            )

            current_ids = [d["doc_id"] for d in docs]
            cur.execute(
                "DELETE FROM rag_documents WHERE NOT (doc_id = ANY(%s))",
                (current_ids,),
            )
            deleted_stale = cur.rowcount

            cur.execute("ANALYZE rag_documents;")
        conn.commit()

    # Publish a complete model only after the corresponding documents commit.
    OUTPUT_MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    staged = OUTPUT_MODEL_PATH.with_suffix(f".{os.getpid()}.tmp")
    try:
        staged.write_text(json.dumps(model_payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        staged.replace(OUTPUT_MODEL_PATH)
    finally:
        staged.unlink(missing_ok=True)

    by_type: dict[str, int] = {}
    for d in docs:
        by_type[d["doc_type"]] = by_type.get(d["doc_type"], 0) + 1

    print(
        f"RAG index built successfully: {len(docs)} documents upserted "
        f"(stale removed={deleted_stale}, vocab={len(model_payload['vocabulary'])}, "
        f"dim={model_payload['dim']}, types={by_type}). "
        f"Exported embedding model to {OUTPUT_MODEL_PATH.relative_to(ROOT_DIR)}."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
