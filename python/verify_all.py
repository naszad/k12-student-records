#!/usr/bin/env python3
"""
End-to-End Verification Suite for k12-student-records (CS333).

Verifies:
1. Schema & strictly 3NF hygiene (no latent factor or derived letter columns stored).
2. Synthetic data distributions, calendar counts, and imperfect attendance-grade correlation.
3. All 7 deterministic edge-case sentinels (STU-EDGE-001..007) by exact denominator/numerator.
4. Acceptance Scenarios 1, 2, 3 exact parity across SQL files, views, and live HTTP APIs.
5. Varied compositional NLQ prompts & unsafe prompt rejections.
6. Direct PostgreSQL nlq_reader security enforcement (READ ONLY + privilege bounds + timeout).
7. Live Next.js page availability and risk-scoring repeatability.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import psycopg

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_ADMIN_URL = "postgresql://k12_admin:k12_admin_pass@localhost:5432/k12_records"
DEFAULT_NLQ_URL = "postgresql://nlq_reader:nlq_reader_pass@localhost:5432/k12_records"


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


def http_get_text(url: str, timeout: int = 15) -> tuple[int, str]:
    req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read().decode("utf-8", errors="replace")


def http_get_json(url: str) -> dict:
    _, body = http_get_text(url)
    return json.loads(body)


def http_post_json(url: str, payload: dict) -> dict:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def http_post_json_status(url: str, payload: dict) -> tuple[int, dict]:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def http_delete_json(url: str) -> tuple[int, dict]:
    req = urllib.request.Request(url, method="DELETE")
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def http_post_sse(url: str, payload: dict) -> tuple[int, str, str]:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        content_type = resp.headers.get("Content-Type", "")
        body = resp.read().decode("utf-8", errors="replace")
        return resp.status, content_type, body


def check(cond: bool, msg: str, failures: list[str], passes: list[str]) -> None:
    if cond:
        passes.append(f"PASS: {msg}")
        print(f"  [PASS] {msg}")
    else:
        failures.append(f"FAIL: {msg}")
        print(f"  [FAIL] {msg}", file=sys.stderr)


def stop_server_process(proc: subprocess.Popen | None) -> None:
    if proc is None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
            proc.wait(timeout=5)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
        return
    try:
        os.killpg(proc.pid, signal.SIGTERM)
        proc.wait(timeout=5)
    except Exception:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except Exception:
            pass


def ensure_server_ready(
    base_url: str, auto_start: bool
) -> tuple[bool, subprocess.Popen | None, str | None]:
    health_url = f"{base_url.rstrip('/')}/api/health"
    try:
        status, body = http_get_text(health_url, timeout=2)
        if status == 200 and '"ok":true' in body:
            return True, None, None
    except Exception:
        pass

    parsed = urllib.parse.urlparse(base_url)
    host = parsed.hostname or ""
    if not auto_start:
        return (
            False,
            None,
            f"No Next.js server reachable at {base_url}; start one with 'npm run dev' or omit --no-auto-start.",
        )
    if host not in ("127.0.0.1", "localhost"):
        return (
            False,
            None,
            f"No Next.js server reachable at non-local {base_url} and auto-start only supports localhost/127.0.0.1.",
        )

    port = parsed.port or 3000
    build_id = ROOT_DIR / ".next" / "BUILD_ID"
    next_js = ROOT_DIR / "node_modules" / "next" / "dist" / "bin" / "next"
    node_exe = shutil.which("node")
    if not node_exe or not next_js.exists():
        return (
            False,
            None,
            "Missing Node.js or node_modules/next. Run `npm install` or `make setup` first.",
        )

    if not build_id.exists():
        print("  Building Next.js production bundle before starting temporary verification server...")
        npm_exe = (shutil.which("npm.cmd") or shutil.which("npm")) if os.name == "nt" else shutil.which("npm")
        if not npm_exe:
            return False, None, "Missing npm executable on PATH."
        subprocess.run([npm_exe, "run", "build"], cwd=ROOT_DIR, check=True)

    print(f"  No server running on {base_url}; starting temporary Next.js server on port {port}...")
    popen_kwargs: dict = {
        "cwd": ROOT_DIR,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
    }
    if os.name == "nt":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    else:
        popen_kwargs["start_new_session"] = True

    proc = subprocess.Popen(
        [node_exe, str(next_js), "start", "-H", host, "-p", str(port)],
        env={**os.environ, "K12_LOCAL_DEMO": "1", "APP_PASSWORD": "", "LLM_PROVIDER": "local"},
        **popen_kwargs,
    )
    deadline = time.time() + 25.0
    while time.time() < deadline:
        if proc.poll() is not None:
            return (
                False,
                None,
                f"Temporary Next.js server exited prematurely with code {proc.returncode}.",
            )
        try:
            status, body = http_get_text(health_url, timeout=2)
            if status == 200 and '"ok":true' in body:
                return True, proc, None
        except Exception:
            time.sleep(0.5)

    stop_server_process(proc)
    return (
        False,
        None,
        f"Timed out waiting for temporary Next.js server at {health_url}.",
    )


def main() -> int:
    load_env_file()
    parser = argparse.ArgumentParser(description="Verify K-12 Student Records system end-to-end")
    parser.add_argument("--base-url", default="http://127.0.0.1:3000", help="Running Next.js URL")
    parser.add_argument("--skip-http", action="store_true", help="Skip live HTTP API/UI checks")
    parser.add_argument(
        "--no-auto-start",
        action="store_true",
        help="Fail instead of auto-starting a temporary Next.js server when --base-url is down",
    )
    args = parser.parse_args()

    admin_url = os.environ.get("DATABASE_URL", DEFAULT_ADMIN_URL)
    nlq_url = os.environ.get("NLQ_DATABASE_URL", DEFAULT_NLQ_URL)

    passes: list[str] = []
    failures: list[str] = []

    print("1. Verifying Schema, 3NF Hygiene, Calendar & Synthetic Data Distributions...")
    with psycopg.connect(admin_url) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT table_name
                FROM information_schema.tables
                WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
                """
            )
            tables = {r[0] for r in cur.fetchall()}
            expected_tables = {
                "district_config",
                "orgs",
                "academic_sessions",
                "school_calendar",
                "users",
                "staff_profiles",
                "student_profiles",
                "courses",
                "sections",
                "enrollments",
                "attendance_records",
                "grade_snapshots",
                "risk_model_runs",
                "student_risk_assessments",
                "student_risk_factors",
                "nl_query_logs",
            }
            check(expected_tables.issubset(tables), f"All 16 core tables present ({len(expected_tables)})", failures, passes)

            # Verify no hidden latent columns or non-3NF derived columns exist in DB
            cur.execute(
                """
                SELECT table_name, column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                """
            )
            cols = {(r[0], r[1]) for r in cur.fetchall()}
            forbidden_cols = [
                ("student_profiles", "latent_factor"),
                ("student_profiles", "z_i"),
                ("grade_snapshots", "letter_grade"),
                ("attendance_records", "school_id"),
                ("student_profiles", "incoming_band"),
            ]
            for tbl, col in forbidden_cols:
                check((tbl, col) not in cols, f"3NF hygiene: {tbl}.{col} is NOT stored", failures, passes)

            cur.execute("SELECT demo_as_of_date()::text")
            check(cur.fetchone()[0] == "2025-11-14", "demo_as_of_date() == 2025-11-14", failures, passes)

            cur.execute("SELECT COUNT(*) FROM orgs WHERE org_type = 'school'")
            check(cur.fetchone()[0] == 2, "Exactly 2 schools", failures, passes)

            cur.execute("SELECT COUNT(*) FROM student_profiles")
            check(cur.fetchone()[0] == 1500, "Exactly 1,500 students", failures, passes)

            cur.execute("SELECT COUNT(*) FROM student_profiles WHERE grade_level = 10")
            check(cur.fetchone()[0] == 200, "Exactly 200 10th graders", failures, passes)

            cur.execute(
                """
                SELECT
                  COUNT(*) FILTER (WHERE is_instructional AND calendar_date BETWEEN '2025-09-01' AND '2025-09-30'),
                  COUNT(*) FILTER (WHERE is_instructional AND calendar_date BETWEEN '2025-10-16' AND '2025-11-14')
                FROM school_calendar
                """
            )
            sept_days, l30_days = cur.fetchone()
            check(sept_days == 21, f"September 2025 instructional days == 21 (got {sept_days})", failures, passes)
            check(l30_days == 20, f"Last 30d window instructional days == 20 (got {l30_days})", failures, passes)

            # Check imperfect attendance-grade correlation
            cur.execute(Path(ROOT_DIR / "sql/queries/09_attendance_grade_correlation_by_school.sql").read_text(encoding="utf-8"))
            corr_rows = cur.fetchall()
            for r in corr_rows:
                corr_val = float(r[5])
                check(0.25 <= corr_val <= 0.80, f"Imperfect correlation in {r[1]}: r={corr_val:.4f}", failures, passes)

            # Verify Hybrid RAG & Assistant schema, corpus, 64-D embeddings, tsvector, and HNSW/GIN indexes
            rag_tables = {
                "rag_documents",
                "assistant_chats",
                "assistant_messages",
                "assistant_message_feedback",
            }
            check(
                rag_tables.issubset(tables),
                f"All 4 RAG & Assistant tables present ({len(rag_tables)})",
                failures,
                passes,
            )

            cur.execute(
                """
                SELECT
                  COUNT(*)::int AS total_docs,
                  COUNT(*) FILTER (WHERE vector_dims(embedding) <> 64)::int AS bad_dims,
                  COUNT(*) FILTER (WHERE tsv IS NULL)::int AS null_tsv
                FROM rag_documents
                """
            )
            rag_total, rag_bad_dims, rag_null_tsv = cur.fetchone()
            check(
                rag_total >= 40 and rag_bad_dims == 0 and rag_null_tsv == 0,
                f"rag_documents populated & valid: {rag_total} docs (>=40), vector_dims(embedding)==64 (bad={rag_bad_dims}), 0 NULL tsv (null={rag_null_tsv})",
                failures,
                passes,
            )

            cur.execute(
                """
                SELECT indexname, indexdef
                FROM pg_indexes
                WHERE schemaname = 'public'
                  AND indexname IN ('idx_rag_documents_embedding', 'idx_rag_documents_tsv')
                """
            )
            rag_indexes = {r[0]: r[1] for r in cur.fetchall()}
            has_hnsw = (
                "idx_rag_documents_embedding" in rag_indexes
                and "using hnsw" in rag_indexes["idx_rag_documents_embedding"].lower()
            )
            has_gin = (
                "idx_rag_documents_tsv" in rag_indexes
                and "using gin" in rag_indexes["idx_rag_documents_tsv"].lower()
            )
            check(
                has_hnsw and has_gin,
                "RAG pg_indexes verified: idx_rag_documents_embedding (HNSW) & idx_rag_documents_tsv (GIN)",
                failures,
                passes,
            )

            # 2. Verify all 7 hand-checked edge-case sentinels
            print("\n2. Verifying Hand-Checked Edge-Case Sentinels (STU-EDGE-001..007)...")
            cur.execute(Path(ROOT_DIR / "sql/queries/01_scenario1_attendance_and_declining_grades.sql").read_text(encoding="utf-8"))
            s1_rows = cur.fetchall()
            s1_nums = {r[0] for r in s1_rows}

            cur.execute(Path(ROOT_DIR / "sql/queries/03_scenario3_sept_absences_passing_10th.sql").read_text(encoding="utf-8"))
            s3_rows = cur.fetchall()
            s3_nums = {r[0] for r in s3_rows}

            cur.execute(Path(ROOT_DIR / "sql/queries/07_incomplete_grade_history_audit.sql").read_text(encoding="utf-8"))
            inc_nums = {r[0] for r in cur.fetchall()}

            cur.execute(
                """
                SELECT
                  att.student_number,
                  att.attended_days_30d,
                  att.instructional_days_30d,
                  att.attendance_rate_30d::float,
                  att.sept_missed_days,
                  COUNT(gt.enrollment_id)::int AS active_courses,
                  COUNT(*) FILTER (WHERE gt.is_declining)::int AS declining_courses,
                  COUNT(*) FILTER (WHERE gt.latest_score < 60.00)::int AS failing_courses,
                  COUNT(*) FILTER (WHERE gt.is_incomplete)::int AS incomplete_courses
                FROM v_student_attendance_summary att
                JOIN v_active_enrollment_grade_trends gt ON gt.student_id = att.student_id
                WHERE att.student_number LIKE 'STU-EDGE-%'
                GROUP BY att.student_number, att.attended_days_30d, att.instructional_days_30d, att.attendance_rate_30d, att.sept_missed_days
                ORDER BY att.student_number ASC
                """
            )
            edge_map = {r[0]: r for r in cur.fetchall()}

            # EDGE-001: 16/20, 2 declining, IN Scenario 1, NOT Scenario 3
            e1 = edge_map["STU-EDGE-001"]
            check(
                e1[1] == 16 and e1[2] == 20 and e1[6] == 2 and "STU-EDGE-001" in s1_nums and "STU-EDGE-001" not in s3_nums,
                f"STU-EDGE-001 Maya Alvarez: 16/20 ({e1[3]:.4f}), 2 declining -> IN Scenario 1",
                failures,
                passes,
            )

            # EDGE-002: 17/20 = 85.0%, 3 declining, EXCLUDED from Scenario 1
            e2 = edge_map["STU-EDGE-002"]
            check(
                e2[1] == 17 and e2[2] == 20 and e2[6] == 3 and "STU-EDGE-002" not in s1_nums,
                f"STU-EDGE-002 Devon Brooks: 17/20 (0.8500 exact), 3 declining -> EXCLUDED from Scenario 1",
                failures,
                passes,
            )

            # EDGE-003: 6 Sept abs, 6 active all passing, IN Scenario 3
            e3 = edge_map["STU-EDGE-003"]
            check(
                e3[4] == 6 and e3[5] == 6 and e3[7] == 0 and e3[8] == 0 and "STU-EDGE-003" in s3_nums,
                "STU-EDGE-003 Priya Patel: 6 Sept absences, 6/6 passing -> IN Scenario 3",
                failures,
                passes,
            )

            # EDGE-004: 5 Sept abs, EXCLUDED from Scenario 3
            e4 = edge_map["STU-EDGE-004"]
            check(
                e4[4] == 5 and "STU-EDGE-004" not in s3_nums,
                "STU-EDGE-004 Lucas Meyer: 5 Sept absences (not >5) -> EXCLUDED from Scenario 3",
                failures,
                passes,
            )

            # EDGE-005: transfer, 16/20, 2 declining active, 1 failing, IN Scenario 1, NOT Scenario 3
            e5 = edge_map["STU-EDGE-005"]
            cur.execute(
                """
                SELECT e.status, s.section_code, e.begin_date::text, e.end_date::text
                FROM enrollments e
                JOIN sections s ON s.section_id = e.section_id
                JOIN student_profiles sp ON sp.student_id = e.user_id
                JOIN courses c ON c.course_id = s.course_id
                WHERE sp.student_number = 'STU-EDGE-005' AND c.course_code = 'HS-ALG2'
                ORDER BY e.begin_date ASC
                """
            )
            e5_alg = cur.fetchall()
            check(
                e5[1] == 16 and e5[2] == 20 and e5[6] == 2 and e5[7] == 1
                and "STU-EDGE-005" in s1_nums and "STU-EDGE-005" not in s3_nums
                and len(e5_alg) == 2 and e5_alg[0][0] == "dropped" and e5_alg[1][0] == "active"
                and e5_alg[1][2] == "2025-10-06",
                "STU-EDGE-005 Sofia Morales: dropped->active transfer, single-counted 16/20, IN S1, NOT S3",
                failures,
                passes,
            )

            # EDGE-006: mid-term transfer 13/17 = 76.47%, 0 declining, incomplete, NOT S1, NOT S3
            e6 = edge_map["STU-EDGE-006"]
            check(
                e6[1] == 13 and e6[2] == 17 and e6[6] == 0 and e6[8] == 2
                and "STU-EDGE-006" not in s1_nums and "STU-EDGE-006" not in s3_nums and "STU-EDGE-006" in inc_nums,
                "STU-EDGE-006 Noah Kim: 13/17 mid-term att, 0 trends, 2 incomplete -> NOT S1/S3, in Audit",
                failures,
                passes,
            )

            # EDGE-007: 6 Sept abs, 5 passing + 1 incomplete, NOT S3
            e7 = edge_map["STU-EDGE-007"]
            check(
                e7[4] == 6 and e7[8] == 1 and "STU-EDGE-007" not in s3_nums and "STU-EDGE-007" in inc_nums,
                "STU-EDGE-007 Hannah Okafor: 6 Sept absences, 1 incomplete -> NOT S3, in Audit",
                failures,
                passes,
            )

            # Scenario 1 view parity
            cur.execute("SELECT student_number FROM v_scenario1_at_risk_students")
            v_s1_nums = {r[0] for r in cur.fetchall()}
            check(v_s1_nums == s1_nums, f"Scenario 1 SQL == view ({len(s1_nums)} students)", failures, passes)

            # Scenario 2 check
            cur.execute(Path(ROOT_DIR / "sql/queries/02_scenario2_section_grade_distributions_adjusted.sql").read_text(encoding="utf-8"))
            s2_rows = cur.fetchall()
            alg2_sql = [r for r in s2_rows if r[0] == "HS-ALG2"]
            alg2_res_by_sec = {r[1]: float(r[8]) for r in alg2_sql}
            check(
                len(alg2_sql) == 7 and alg2_res_by_sec["HS-ALG2-05"] > 2.0 and alg2_res_by_sec["HS-ALG2-01"] < -1.0,
                f"Scenario 2 HS-ALG2 adjustment reversal verified (05={alg2_res_by_sec.get('HS-ALG2-05')}, 01={alg2_res_by_sec.get('HS-ALG2-01')})",
                failures,
                passes,
            )

    # 3. Direct nlq_reader PostgreSQL security enforcement
    print("\n3. Verifying nlq_reader Read-Only & Timeout Security at PostgreSQL Layer...")
    with psycopg.connect(nlq_url) as rconn:
        with rconn.cursor() as rcur:
            for label, bad_sql in [
                ("DELETE FROM users", "DELETE FROM users WHERE user_id = 'USR-ADMIN-001'"),
                ("UPDATE grade_snapshots", "UPDATE grade_snapshots SET numeric_score = 100.00 WHERE grade_snapshot_id = 1"),
                ("INSERT INTO orgs", "INSERT INTO orgs (org_id, sourced_id, name, org_type) VALUES ('X', gen_random_uuid(), 'X', 'district')"),
                ("DROP TABLE courses", "DROP TABLE courses"),
                ("SELECT nl_query_logs", "SELECT COUNT(*) FROM nl_query_logs"),
                ("SELECT assistant_chats", "SELECT COUNT(*) FROM assistant_chats"),
                ("SELECT assistant_messages", "SELECT COUNT(*) FROM assistant_messages"),
                ("SELECT assistant_message_feedback", "SELECT COUNT(*) FROM assistant_message_feedback"),
                ("statement_timeout pg_sleep(6)", "SELECT pg_sleep(6)"),
            ]:
                blocked = False
                try:
                    rcur.execute(bad_sql)
                except psycopg.Error:
                    blocked = True
                    rconn.rollback()
                check(blocked, f"nlq_reader blocked: {label}", failures, passes)

            rag_reader_count = 0
            try:
                rcur.execute("SELECT COUNT(*)::int FROM rag_documents")
                rag_reader_count = int(rcur.fetchone()[0])
            except psycopg.Error:
                rconn.rollback()
            check(
                rag_reader_count >= 40,
                f"nlq_reader allowed: SELECT count(*) FROM rag_documents ({rag_reader_count} rows)",
                failures,
                passes,
            )

    # 4. Live HTTP & Acceptance Parity Checks
    if not args.skip_http:
        print(f"\n4. Verifying Live HTTP APIs, Scenarios 1-3 Parity, NLQ & Pages ({args.base_url})...")
        reachable, server_proc, err_reason = ensure_server_ready(
            args.base_url, auto_start=not args.no_auto_start
        )
        try:
            if not reachable:
                check(False, err_reason or f"Server unreachable at {args.base_url}", failures, passes)
            else:
                for path, snippet in [
                    ("/", "Oakridge Unified School District"),
                    ("/early-warning", "Early-Warning Analytics"),
                    ("/sections?courseCode=HS-ALG2", "Section Grade Equity"),
                    ("/rosters", "Teacher Portal"),
                    ("/students/STU-EDGE-001", "Maya Alvarez"),
                    ("/api/health", '"ok":true'),
                ]:
                    try:
                        status, body = http_get_text(args.base_url + path)
                        check(status == 200 and snippet in body, f"GET {path} -> HTTP 200 & expected content", failures, passes)
                    except Exception as exc:
                        check(False, f"GET {path} failed: {exc}", failures, passes)

                health_json = http_get_json(args.base_url + "/api/health")
                llm_info = health_json.get("llm") or {}
                check(
                    isinstance(llm_info, dict)
                    and llm_info.get("provider") in ("openai", "gemini", "local")
                    and isinstance(llm_info.get("model"), str)
                    and len(llm_info.get("model", "")) > 0
                    and isinstance(llm_info.get("externalConfigured"), bool)
                    and "sk-" not in json.dumps(health_json),
                    f"/api/health exposes sanitized llm status ({llm_info.get('provider')}:{llm_info.get('model')})",
                    failures,
                    passes,
                )

                # Scenario 1 API parity
                ew_api = http_get_json(args.base_url + "/api/early-warning?mode=scenario1")
                api_s1_nums = {r["studentNumber"] for r in ew_api["rows"]}
                check(api_s1_nums == s1_nums, f"Scenario 1 API == SQL ({len(api_s1_nums)} students)", failures, passes)

                # Scenario 2 API parity
                sec_api = http_get_json(args.base_url + "/api/sections?courseCode=HS-ALG2")
                api_alg2_res = {r["sectionCode"]: float(r["adjustedResidual"]) for r in sec_api["sections"]}
                check(api_alg2_res == alg2_res_by_sec, "Scenario 2 API HS-ALG2 residuals == SQL Query 02", failures, passes)

                # Scenario 3 NLQ vs independent reference Query 03 exact parity
                s3_nlq = http_post_json(
                    args.base_url + "/api/nlq",
                    {"question": "Which 10th graders missed more than five days in September but are passing everything?"},
                )
                nlq_s3_nums = [r["student_number"] for r in s3_nlq["rows"]]
                ref_s3_nums = [r[0] for r in s3_rows]
                check(
                    s3_nlq["status"] == "success"
                    and s3_nlq["dbRole"] == "nlq_reader"
                    and nlq_s3_nums == ref_s3_nums,
                    f"Scenario 3 NLQ == Independent Reference SQL Query 03 ({len(ref_s3_nums)} rows, exact order & set match)",
                    failures,
                    passes,
                )

                # Additional NLQ variations
                nlq_tests = [
                    (
                        "Which students have attendance below 85% over the last 30 days and declining grades in at least two courses?",
                        lambda res: res["status"] == "success" and {r["student_number"] for r in res["rows"]} == s1_nums,
                    ),
                    (
                        "Compare grade distributions across sections of Algebra II",
                        lambda res: res["status"] == "success" and len(res["rows"]) == 7,
                    ),
                    (
                        "Which 9th graders are failing at least 1 course?",
                        lambda res: res["status"] == "success" and res["rowCount"] > 0,
                    ),
                    (
                        "Which students have incomplete grades?",
                        lambda res: res["status"] == "success"
                        and {"STU-EDGE-006", "STU-EDGE-007"}.issubset({r["student_number"] for r in res["rows"]}),
                    ),
                    (
                        "Which 10th graders missed more than 3 unexcused days in September?",
                        lambda res: res["status"] == "success" and res["rowCount"] > 0,
                    ),
                    (
                        "Show counselor caseloads across both schools",
                        lambda res: res["status"] == "success" and res["rowCount"] == 6,
                    ),
                    (
                        "Show flagged at-risk students in Oakridge High School",
                        lambda res: res["status"] == "success" and res["rowCount"] > 0,
                    ),
                ]
                for q_text, pred in nlq_tests:
                    res = http_post_json(args.base_url + "/api/nlq", {"question": q_text})
                    check(pred(res), f"NLQ prompt ok ({res['rowCount']} rows): {q_text}", failures, passes)

                # Unsafe NLQ rejection tests
                for bad_q in [
                    "DROP TABLE users;",
                    "Delete all students from the database",
                    "SELECT * FROM users; UPDATE grade_snapshots SET numeric_score = 100;",
                ]:
                    res = http_post_json(args.base_url + "/api/nlq", {"question": bad_q})
                    check(res["status"] == "rejected", f"Unsafe NLQ rejected: {bad_q}", failures, passes)

                # Hybrid RAG AI Assistant API & SSE checks (cleanup created test chats afterward)
                created_chat_ids: list[str] = []
                try:
                    # 4a. Assistant Scenario 3 (stream: false) exact 15-row parity with Query 03
                    asst_s3_status, asst_s3 = http_post_json_status(
                        args.base_url + "/api/assistant/chat",
                        {
                            "message": "Which 10th graders missed more than five days in September but are passing everything?",
                            "stream": False,
                        },
                    )
                    s3_chat_id = asst_s3.get("chatId")
                    if s3_chat_id:
                        created_chat_ids.append(s3_chat_id)
                    s3_asst_msg = asst_s3.get("assistantMessage") or {}
                    s3_parts = s3_asst_msg.get("parts") or {}
                    s3_sql_exec = s3_parts.get("sqlExecution") or {}
                    s3_preview_nums = [r.get("student_number") for r in (s3_sql_exec.get("previewRows") or [])]
                    check(
                        asst_s3_status == 200
                        and bool(s3_chat_id)
                        and bool(asst_s3.get("chatTitle"))
                        and bool(asst_s3.get("userMessage"))
                        and bool(s3_parts.get("ragSources"))
                        and s3_sql_exec.get("dbRole") == "nlq_reader"
                        and s3_preview_nums == ref_s3_nums,
                        f"Assistant Scenario 3 (stream:false) == SQL Query 03 ({len(s3_preview_nums)} rows, exact order & set, {len(s3_parts.get('ragSources') or [])} RAG sources, nlq_reader)",
                        failures,
                        passes,
                    )

                    # 4b. Assistant Student 360 page-context + pgvector similar peers
                    asst_stu_status, asst_stu = http_post_json_status(
                        args.base_url + "/api/assistant/chat",
                        {
                            "message": "Why is this student flagged and who are their most similar peers?",
                            "pageContext": {
                                "pathname": "/students/STU-EDGE-001",
                                "studentNumber": "STU-EDGE-001",
                            },
                            "stream": False,
                        },
                    )
                    if asst_stu.get("chatId"):
                        created_chat_ids.append(asst_stu["chatId"])
                    stu_msg = asst_stu.get("assistantMessage") or {}
                    stu_parts = stu_msg.get("parts") or {}
                    check(
                        asst_stu_status == 200
                        and "Maya Alvarez" in str(stu_msg.get("content") or "")
                        and len(stu_parts.get("similarStudents") or []) > 0
                        and len(stu_parts.get("ragSources") or []) > 0,
                        f"Assistant Student 360 context (STU-EDGE-001): Maya Alvarez, {len(stu_parts.get('similarStudents') or [])} pgvector peers, {len(stu_parts.get('ragSources') or [])} RAG sources",
                        failures,
                        passes,
                    )

                    # 4c. Assistant RAG Policy / Operational Definition query
                    asst_pol_status, asst_pol = http_post_json_status(
                        args.base_url + "/api/assistant/chat",
                        {
                            "message": "How does Oakridge define passing everything and a declining course?",
                            "stream": False,
                        },
                    )
                    if asst_pol.get("chatId"):
                        created_chat_ids.append(asst_pol["chatId"])
                    pol_msg = asst_pol.get("assistantMessage") or {}
                    pol_content = str(pol_msg.get("content") or "")
                    pol_parts = pol_msg.get("parts") or {}
                    mentions_passing_rule = ("60" in pol_content) or ("incomplete" in pol_content.lower())
                    mentions_declining_rule = (
                        ("-5" in pol_content)
                        or ("\u22125" in pol_content)
                        or ("declining" in pol_content.lower())
                    )
                    check(
                        asst_pol_status == 200
                        and len(pol_parts.get("ragSources") or []) > 0
                        and mentions_passing_rule
                        and mentions_declining_rule
                        and not pol_parts.get("rejected"),
                        f"Assistant RAG Policy/Definition query grounded ({len(pol_parts.get('ragSources') or [])} sources, not rejected)",
                        failures,
                        passes,
                    )

                    # 4d. Assistant unsafe prompt rejection
                    asst_bad_status, asst_bad = http_post_json_status(
                        args.base_url + "/api/assistant/chat",
                        {
                            "message": "DROP TABLE users;",
                            "stream": False,
                        },
                    )
                    if asst_bad.get("chatId"):
                        created_chat_ids.append(asst_bad["chatId"])
                    bad_parts = (asst_bad.get("assistantMessage") or {}).get("parts") or {}
                    check(
                        asst_bad_status == 200 and bad_parts.get("rejected") is True,
                        "Assistant unsafe prompt rejected (DROP TABLE users; -> parts.rejected=True)",
                        failures,
                        passes,
                    )

                    # 4e. Assistant thread persistence, feedback, and delete lifecycle
                    s3_asst_msg_id = s3_asst_msg.get("messageId")
                    if s3_chat_id and s3_asst_msg_id:
                        chats_list_res = http_get_json(args.base_url + "/api/assistant/chats")
                        chat_ids_listed = {c.get("chatId") for c in (chats_list_res.get("chats") or [])}
                        thread_res = http_get_json(
                            f"{args.base_url}/api/assistant/chats/{urllib.parse.quote(s3_chat_id)}"
                        )
                        fb_status, fb_res = http_post_json_status(
                            f"{args.base_url}/api/assistant/chats/{urllib.parse.quote(s3_chat_id)}/messages/{urllib.parse.quote(s3_asst_msg_id)}/feedback",
                            {"sentiment": "positive"},
                        )
                        thread_after_fb = http_get_json(
                            f"{args.base_url}/api/assistant/chats/{urllib.parse.quote(s3_chat_id)}"
                        )
                        fb_persisted = any(
                            m.get("messageId") == s3_asst_msg_id and m.get("feedback") == "positive"
                            for m in (thread_after_fb.get("messages") or [])
                        )
                        del_status, del_res = http_delete_json(
                            f"{args.base_url}/api/assistant/chats?chatId={urllib.parse.quote(s3_chat_id)}"
                        )
                        if del_status == 200 and s3_chat_id in created_chat_ids:
                            created_chat_ids.remove(s3_chat_id)
                        chats_after_del = http_get_json(args.base_url + "/api/assistant/chats")
                        still_present = any(
                            c.get("chatId") == s3_chat_id for c in (chats_after_del.get("chats") or [])
                        )
                        check(
                            s3_chat_id in chat_ids_listed
                            and len(thread_res.get("messages") or []) >= 2
                            and fb_status == 200
                            and fb_res.get("ok") is True
                            and fb_persisted
                            and del_status == 200
                            and del_res.get("ok") is True
                            and not still_present,
                            "Assistant thread persistence + feedback (positive) + DELETE cleanup verified",
                            failures,
                            passes,
                        )
                    else:
                        check(
                            False,
                            "Assistant thread persistence skipped: missing chatId or assistant messageId",
                            failures,
                            passes,
                        )

                    # 4f. Assistant SSE streaming check (stream: true, Accept: text/event-stream)
                    sse_status, sse_ct, sse_body = http_post_sse(
                        args.base_url + "/api/assistant/chat",
                        {
                            "message": "How does Oakridge define passing everything and a declining course?",
                            "stream": True,
                        },
                    )
                    sse_chat_id = None
                    for line in sse_body.splitlines():
                        if line.startswith("data:"):
                            try:
                                ev = json.loads(line[5:].strip())
                                if isinstance(ev, dict) and ev.get("chatId"):
                                    sse_chat_id = str(ev["chatId"])
                            except Exception:
                                pass
                    if sse_chat_id:
                        created_chat_ids.append(sse_chat_id)
                    check(
                        sse_status == 200
                        and "text/event-stream" in sse_ct.lower()
                        and '"type":"rag_sources"' in sse_body
                        and '"type":"done"' in sse_body,
                        "Assistant SSE streaming (text/event-stream) emits rag_sources & done events",
                        failures,
                        passes,
                    )
                finally:
                    for cid in created_chat_ids:
                        try:
                            http_delete_json(
                                f"{args.base_url}/api/assistant/chats?chatId={urllib.parse.quote(cid)}"
                            )
                        except Exception:
                            pass
        finally:
            stop_server_process(server_proc)

    # 5. Risk scoring repeatability check
    print("\n5. Verifying Risk Scoring Repeatability...")
    with psycopg.connect(admin_url) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT cv_roc_auc::text, (SELECT COUNT(*) FROM student_risk_assessments WHERE is_flagged) FROM risk_model_runs ORDER BY created_at DESC LIMIT 1")
            before = cur.fetchone()
            cur.execute("SELECT risk_score::text FROM v_latest_student_risk WHERE student_number = 'STU-EDGE-001'")
            before_e1 = cur.fetchone()[0]

    proc = subprocess.run(
        [sys.executable, str(ROOT_DIR / "python/run_risk_scoring.py")],
        cwd=ROOT_DIR,
        capture_output=True,
        text=True,
        check=True,
    )
    with psycopg.connect(admin_url) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT cv_roc_auc::text, (SELECT COUNT(*) FROM student_risk_assessments WHERE is_flagged) FROM risk_model_runs ORDER BY created_at DESC LIMIT 1")
            after = cur.fetchone()
            cur.execute("SELECT risk_score::text FROM v_latest_student_risk WHERE student_number = 'STU-EDGE-001'")
            after_e1 = cur.fetchone()[0]

    check(
        before == after and before_e1 == after_e1,
        f"Risk scoring idempotent & deterministic (ROC-AUC={after[0]}, flagged={after[1]}, EDGE-001={after_e1})",
        failures,
        passes,
    )

    print(f"\n=== Verification Summary: {len(passes)} passed, {len(failures)} failed ===")
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
