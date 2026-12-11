#!/usr/bin/env python3
"""
Executes all 12 SQL queries in sql/queries/01..12.sql against the live seeded PostgreSQL
database and writes docs/sql-queries-and-results.md with questions, exact SQL, execution
timings, row counts, and actual captured output tables.
"""

from __future__ import annotations

import os
import sys
import time
from pathlib import Path

import psycopg

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_URL = "postgresql://k12_admin:k12_admin_pass@localhost:5432/k12_records"

QUERY_TITLES = {
    "01_scenario1_attendance_and_declining_grades.sql": (
        "Query 01 — Acceptance Scenario 1: Low 30-Day Attendance & Declining Grades",
        "Which students have attendance below 85% over the last 30 days and declining grades in at least two courses?",
    ),
    "02_scenario2_section_grade_distributions_adjusted.sql": (
        "Query 02 — Acceptance Scenario 2: Section Grade Distributions Adjusted for Incoming Performance",
        "How do grade distributions differ across sections of the same course after accounting for students' incoming performance?",
    ),
    "03_scenario3_sept_absences_passing_10th.sql": (
        "Query 03 — Acceptance Scenario 3 Reference Query: 10th Graders Missing >5 September Days While Passing All Courses",
        "Which 10th graders missed more than five days in September but are passing everything?",
    ),
    "04_school_grade_level_enrollment_and_attendance.sql": (
        "Query 04 — District & School Grade-Level Rollups (GROUPING SETS)",
        "How do student counts, prior GPA, 30-day attendance, and YTD attendance vary by school and grade level?",
    ),
    "05_counselor_caseload_and_risk_distribution.sql": (
        "Query 05 — Counselor Caseloads & Risk Distribution",
        "What is each counselor's caseload size, ML-flagged alert volume, and Scenario 1 student count?",
    ),
    "06_teacher_section_rosters_and_pass_rates.sql": (
        "Query 06 — Teacher Section Rosters & Pass Rates (OneRoster M:N Enrollments)",
        "Which 20 sections have the lowest pass rates across active student enrollments, and who is the primary teacher?",
    ),
    "07_incomplete_grade_history_audit.sql": (
        "Query 07 — Incomplete Grade History Audit",
        "Which active student enrollments are missing grade snapshots or lack at least two snapshots for longitudinal trend calculation?",
    ),
    "08_section_transfer_and_multi_section_audit.sql": (
        "Query 08 — Section Transfer & Multi-Section Daily Attendance Audit",
        "Which students dropped one section of a course and enrolled in another section, and is their daily attendance single-counted?",
    ),
    "09_attendance_grade_correlation_by_school.sql": (
        "Query 09 — Attendance-to-Grade Correlation by School and Grade Band",
        "What is the empirical Pearson correlation between student attendance rates and average current grades across schools and grade bands?",
    ),
    "10_pgvector_similar_at_risk_students.sql": (
        "Query 10 — pgvector Cosine-Similarity Nearest Behavioral Neighbors",
        "Which 5 students exhibit the closest behavioral profile (via 6-D pgvector cosine distance) to STU-EDGE-001 (Maya Alvarez)?",
    ),
    "11_top_risk_factors_aggregation.sql": (
        "Query 11 — Top Early-Warning Risk Drivers Across Flagged Students",
        "Which observed indicators contribute most strongly to positive risk scores among flagged students?",
    ),
    "12_monthly_attendance_trend_window_analysis.sql": (
        "Query 12 — Monthly School Attendance Trends with Window LAG()",
        "How have monthly instructional attendance rates changed month-over-month across August–November 2025 at both schools?",
    ),
}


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


def md_escape(val: object) -> str:
    if val is None:
        return "NULL"
    return str(val).replace("|", "\\|").replace("\n", " ")


def format_markdown_table(cols: list[str], rows: list[tuple], max_rows: int = 20) -> str:
    header = "| " + " | ".join(cols) + " |"
    sep = "| " + " | ".join(["---"] * len(cols)) + " |"
    lines = [header, sep]
    for r in rows[:max_rows]:
        lines.append("| " + " | ".join(md_escape(v) for v in r) + " |")
    if len(rows) > max_rows:
        lines.append(
            f"\n*Showing first {max_rows} of {len(rows)} total rows returned.*"
        )
    return "\n".join(lines)


def main() -> int:
    load_env_file()
    db_url = os.environ.get("DATABASE_URL", DEFAULT_DB_URL)

    sections_md: list[str] = [
        "# SQL Query Portfolio & Captured Live Results",
        "",
        "All 12 queries below were executed directly against the deterministic seeded PostgreSQL 17 database (`--seed 333`, `demo_as_of_date = 2025-11-14`) via `python/capture_sql_evidence.py`.",
        "",
    ]

    with psycopg.connect(db_url) as conn:
        with conn.cursor() as cur:
            for sql_path in sorted((ROOT_DIR / "sql" / "queries").glob("*.sql")):
                sql_text = sql_path.read_text(encoding="utf-8").strip()
                t0 = time.time()
                cur.execute(sql_text)
                rows = cur.fetchall()
                cols = [d.name for d in cur.description]
                ms = (time.time() - t0) * 1000.0

                title, question = QUERY_TITLES.get(
                    sql_path.name, (sql_path.name, "Analytical SQL query")
                )
                sections_md.append(f"## {title}")
                sections_md.append("")
                sections_md.append(f"**Question:** {question}")
                sections_md.append(f"**Source:** [`sql/queries/{sql_path.name}`](../sql/queries/{sql_path.name})")
                sections_md.append(
                    f"**Execution:** `{len(rows)} rows` returned in `{ms:.1f} ms`"
                )
                sections_md.append("")
                sections_md.append("```sql")
                sections_md.append(sql_text)
                sections_md.append("```")
                sections_md.append("")
                sections_md.append("### Captured Output")
                sections_md.append("")
                sections_md.append(format_markdown_table(cols, rows, max_rows=20))
                sections_md.append("")

    out_path = ROOT_DIR / "docs" / "sql-queries-and-results.md"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(sections_md), encoding="utf-8")
    print(f"Captured all 12 SQL query results into {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
