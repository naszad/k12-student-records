#!/usr/bin/env python3
"""
Deterministic synthetic data generator for Oakridge Unified School District (SY2025-2026).

Key design guarantees:
1. Reproducible with --seed (default 333).
2. Models OneRoster 1.2 concepts: District + 2 schools (K-8 & High School), 1,500 students.
3. Uses a hidden student-level latent factor + independent noise so attendance and grades
   correlate imperfectly; the latent factor is NEVER written to PostgreSQL.
4. Injects 7 documented edge-case sentinel students (STU-EDGE-001..007) for hand verification.
5. Anchors all generated attendance and grade checkpoints to DEMO_AS_OF_DATE = 2025-11-14.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

import numpy as np
import psycopg
from faker import Faker

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_URL = "postgresql://k12_admin:k12_admin_pass@localhost:5432/k12_records"
DEMO_AS_OF_DATE = date(2025, 11, 14)

HOLIDAYS = {
    date(2025, 9, 1): "Labor Day (No School)",
    date(2025, 10, 13): "Indigenous Peoples' Day (No School)",
    date(2025, 10, 24): "Q1 Teacher Workday (No School)",
    date(2025, 11, 11): "Veterans Day (No School)",
    date(2025, 11, 26): "Thanksgiving Break",
    date(2025, 11, 27): "Thanksgiving Break",
    date(2025, 11, 28): "Thanksgiving Break",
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


def det_uuid(namespace: str, key: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, f"oakridge-k12::{namespace}::{key}"))


def sigmoid(x: float) -> float:
    return float(1.0 / (1.0 + np.exp(-x)))


def build_school_calendar() -> list[tuple[date, str, bool, str]]:
    rows: list[tuple[date, str, bool, str]] = []
    cur = date(2025, 8, 25)
    end = date(2025, 12, 19)
    while cur <= end:
        if cur.weekday() >= 5:
            rows.append((cur, "TERM-2025-FALL", False, "Weekend"))
        elif cur in HOLIDAYS:
            rows.append((cur, "TERM-2025-FALL", False, HOLIDAYS[cur]))
        else:
            rows.append((cur, "TERM-2025-FALL", True, "Instructional Day"))
        cur += timedelta(days=1)
    return rows


def main() -> int:
    load_env_file()
    parser = argparse.ArgumentParser(description="Seed Oakridge USD PostgreSQL database")
    parser.add_argument("--seed", type=int, default=333, help="Random seed (default: 333)")
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Truncate existing tables before seeding",
    )
    args = parser.parse_args()

    rng = np.random.default_rng(args.seed)
    fake = Faker("en_US")
    Faker.seed(args.seed)

    db_url = os.environ.get("DATABASE_URL", DEFAULT_DB_URL)
    if args.reset and urlsplit(db_url).hostname not in ("localhost", "127.0.0.1", "::1"):
        parser.error("--reset is restricted to a local demo database")
    if not args.reset:
        with psycopg.connect(db_url) as conn:
            if conn.execute("SELECT EXISTS (SELECT 1 FROM users)").fetchone()[0]:
                print("Existing records detected. Skipping seed and preserving chats and data.")
                return 0

    calendar_rows = build_school_calendar()
    instr_days_through_asof = [
        d for (d, _, is_instr, _) in calendar_rows if is_instr and d <= DEMO_AS_OF_DATE
    ]
    sept_instr_days = [
        d for d in instr_days_through_asof if date(2025, 9, 1) <= d <= date(2025, 9, 30)
    ]
    last30_instr_days = [
        d
        for d in instr_days_through_asof
        if (DEMO_AS_OF_DATE - timedelta(days=29)) <= d <= DEMO_AS_OF_DATE
    ]
    noah_instr_days = [
        d for d in instr_days_through_asof if d >= date(2025, 10, 21)
    ]

    assert len(sept_instr_days) == 21, f"Expected 21 Sept days, got {len(sept_instr_days)}"
    assert len(last30_instr_days) == 20, f"Expected 20 last-30d days, got {len(last30_instr_days)}"
    assert len(noah_instr_days) == 17, f"Expected 17 Noah Kim days, got {len(noah_instr_days)}"

    # 1. Orgs & Config
    district_cfg = [
        ("district_name", "Oakridge Unified School District", "Official district display name"),
        ("school_year", "SY2025-2026", "Active synthetic academic year"),
        ("demo_as_of_date", "2025-11-14", "Fixed reference date for reproducible temporal queries"),
        ("attendance_threshold_30d", "0.85", "Scenario 1 attendance rate threshold (strictly < 0.85)"),
        ("grade_decline_delta", "-5.00", "Scenario 1 snapshot-over-snapshot decline threshold (<= -5.00 pts)"),
        ("passing_min_score", "60.00", "Minimum numeric_score required to pass a course"),
        ("sept_absence_threshold", "5", "Scenario 3 September missed instructional days threshold (> 5)"),
    ]

    orgs_rows = [
        ("ORG-DIST-01", det_uuid("org", "ORG-DIST-01"), "Oakridge Unified School District", "district", None, None),
        ("ORG-K8-01", det_uuid("org", "ORG-K8-01"), "Oakridge K-8 Academy", "school", "k8", "ORG-DIST-01"),
        ("ORG-HS-01", det_uuid("org", "ORG-HS-01"), "Oakridge High School", "school", "high", "ORG-DIST-01"),
    ]

    sessions_rows = [
        ("SY2025-2026", det_uuid("sess", "SY2025-2026"), "2025-2026 School Year", "schoolYear", None, date(2025, 8, 25), date(2026, 6, 5), None),
        ("TERM-2025-FALL", det_uuid("sess", "TERM-2025-FALL"), "Fall Semester 2025", "term", "SY2025-2026", date(2025, 8, 25), date(2025, 12, 19), 1),
        ("MP1-2025", det_uuid("sess", "MP1-2025"), "Marking Period 1 (Early Fall)", "gradingPeriod", "TERM-2025-FALL", date(2025, 8, 25), date(2025, 9, 19), 1),
        ("MP2-2025", det_uuid("sess", "MP2-2025"), "Marking Period 2 (Mid-Quarter)", "gradingPeriod", "TERM-2025-FALL", date(2025, 9, 22), date(2025, 10, 17), 2),
        ("MP3-2025", det_uuid("sess", "MP3-2025"), "Marking Period 3 (Progress Check)", "gradingPeriod", "TERM-2025-FALL", date(2025, 10, 20), date(2025, 11, 14), 3),
    ]

    # 2. Staff Users (3 admins, 6 counselors, 66 teachers)
    users_rows: list[tuple] = []
    staff_rows: list[tuple] = []
    used_emails: set[str] = set()

    def make_email(given: str, family: str, tag: str) -> str:
        base = f"{given.lower()}.{family.lower()}.{tag}".replace("'", "").replace(" ", "")
        email = f"{base}@oakridge.edu"
        idx = 1
        while email in used_emails:
            email = f"{base}{idx}@oakridge.edu"
            idx += 1
        used_emails.add(email)
        return email

    # Admins
    admin_specs = [
        ("USR-ADMIN-001", "Elena", "Vance", "ORG-DIST-01", "District Administration"),
        ("USR-ADMIN-002", "Marcus", "Thornton", "ORG-K8-01", "School Administration"),
        ("USR-ADMIN-003", "Rachel", "Chen", "ORG-HS-01", "School Administration"),
    ]
    for i, (uid, gn, fn, org_id, dept) in enumerate(admin_specs, start=1):
        users_rows.append((uid, det_uuid("user", uid), gn, fn, make_email(gn, fn, f"a{i}"), "administrator", org_id, "active"))
        staff_rows.append((uid, f"EMP-A{i:03d}", dept, date(2019, 8, 1)))

    # Counselors (2 K-8, 4 HS)
    counselor_specs = [
        ("USR-COUN-001", "Teresa", "Gomez", "ORG-K8-01"),
        ("USR-COUN-002", "David", "Park", "ORG-K8-01"),
        ("USR-COUN-003", "Sandra", "Holloway", "ORG-HS-01"),
        ("USR-COUN-004", "Kevin", "Patel", "ORG-HS-01"),
        ("USR-COUN-005", "Nadia", "Kowalski", "ORG-HS-01"),
        ("USR-COUN-006", "Trevor", "Williams", "ORG-HS-01"),
    ]
    for i, (uid, gn, fn, org_id) in enumerate(counselor_specs, start=1):
        users_rows.append((uid, det_uuid("user", uid), gn, fn, make_email(gn, fn, f"c{i}"), "counselor", org_id, "active"))
        staff_rows.append((uid, f"EMP-C{i:03d}", "Student Counseling", date(2020, 8, 15)))

    k8_counselors = ["USR-COUN-001", "USR-COUN-002"]
    hs_counselors = ["USR-COUN-003", "USR-COUN-004", "USR-COUN-005", "USR-COUN-006"]

    # Teachers (28 K-8, 38 HS)
    k8_teachers: list[str] = []
    hs_teachers: list[str] = []
    depts_k8 = ["Elementary Ed", "Middle ELA", "Middle Math", "Middle Science", "Middle Social Studies"]
    depts_hs = ["English", "Mathematics", "Science", "Social Studies", "World Languages", "Electives"]

    for i in range(1, 67):
        uid = f"USR-TCH-{i:03d}"
        gn = fake.first_name()
        fn = fake.last_name()
        if i <= 28:
            org_id = "ORG-K8-01"
            dept = depts_k8[(i - 1) % len(depts_k8)]
            k8_teachers.append(uid)
        else:
            org_id = "ORG-HS-01"
            dept = depts_hs[(i - 29) % len(depts_hs)]
            hs_teachers.append(uid)
        users_rows.append((uid, det_uuid("user", uid), gn, fn, make_email(gn, fn, f"t{i}"), "teacher", org_id, "active"))
        staff_rows.append((uid, f"EMP-T{i:03d}", dept, date(2017 + (i % 7), 8, 10)))

    # 3. District Course Catalog (all under ORG-DIST-01 to preserve 3NF)
    course_defs = [
        # K-5 Core
        ("CRS-K8-ELAE", "K8-ELA-E", "Elementary English Language Arts", "English", 0, 5, 1.00),
        ("CRS-K8-MATHE", "K8-MATH-E", "Elementary Mathematics", "Mathematics", 0, 5, 1.00),
        ("CRS-K8-SCIE", "K8-SCI-E", "Elementary Science", "Science", 0, 5, 1.00),
        ("CRS-K8-SOCE", "K8-SOC-E", "Elementary Social Studies", "Social Studies", 0, 5, 1.00),
        # Middle 6-8 Core
        ("CRS-K8-ELA68", "K8-ELA68", "Middle School English Language Arts", "English", 6, 8, 1.00),
        ("CRS-K8-MATH67", "K8-MATH67", "Middle School Mathematics", "Mathematics", 6, 7, 1.00),
        ("CRS-K8-MATH8", "K8-MATH8", "Grade 8 Pre-Algebra", "Mathematics", 8, 8, 1.00),
        ("CRS-K8-SCI68", "K8-SCI68", "Middle School Integrated Science", "Science", 6, 8, 1.00),
        ("CRS-K8-SOC68", "K8-SOC68", "Middle School Social Studies", "Social Studies", 6, 8, 1.00),
        # Cross-school Algebra I (offered at K-8 Grade 8 & HS Grade 9)
        ("CRS-DIST-ALG1", "DIST-ALG1", "Algebra I", "Mathematics", 8, 9, 1.00),
        # HS Core & Electives
        ("CRS-HS-ENG9", "HS-ENG9", "English 9", "English", 9, 9, 1.00),
        ("CRS-HS-ENG10", "HS-ENG10", "English 10", "English", 10, 10, 1.00),
        ("CRS-HS-ENG11", "HS-ENG11", "English 11", "English", 11, 11, 1.00),
        ("CRS-HS-ENG12", "HS-ENG12", "English 12", "English", 12, 12, 1.00),
        ("CRS-HS-GEOM", "HS-GEOM", "Geometry", "Mathematics", 9, 10, 1.00),
        ("CRS-HS-ALG2", "HS-ALG2", "Algebra II", "Mathematics", 10, 11, 1.00),
        ("CRS-HS-PRECALC", "HS-PRECALC", "Pre-Calculus", "Mathematics", 11, 12, 1.00),
        ("CRS-HS-BIO", "HS-BIO", "Biology", "Science", 9, 9, 1.00),
        ("CRS-HS-CHEM", "HS-CHEM", "Chemistry", "Science", 10, 10, 1.00),
        ("CRS-HS-PHYS", "HS-PHYS", "Physics", "Science", 11, 12, 1.00),
        ("CRS-HS-WHIST", "HS-WHIST", "World History", "Social Studies", 10, 10, 1.00),
        ("CRS-HS-USHIST", "HS-USHIST", "U.S. History", "Social Studies", 11, 11, 1.00),
        ("CRS-HS-GOV", "HS-GOV", "U.S. Government & Economics", "Social Studies", 12, 12, 1.00),
        ("CRS-HS-SPAN1", "HS-SPAN1", "Spanish I", "World Languages", 9, 12, 1.00),
        ("CRS-HS-SPAN2", "HS-SPAN2", "Spanish II", "World Languages", 10, 12, 1.00),
        ("CRS-HS-CS1", "HS-CS1", "Computer Science Principles", "Technology", 9, 12, 1.00),
        ("CRS-HS-ART1", "HS-ART1", "Studio Art I", "Fine Arts", 9, 12, 0.50),
        ("CRS-HS-PE", "HS-PE", "Health & Physical Education", "Physical Education", 9, 12, 0.50),
    ]
    courses_rows = [
        (cid, det_uuid("course", cid), "ORG-DIST-01", code, title, subj, gmin, gmax, f"{cred:.2f}")
        for (cid, code, title, subj, gmin, gmax, cred) in course_defs
    ]
    course_code_by_id = {cid: code for (cid, code, *_rest) in course_defs}

    # 4. Sections & Teacher Primary Enrollments
    # Define sections cleanly per (course_id, school_id, count, lenience_offsets)
    section_plan: list[tuple[str, str, int, list[float]]] = [
        # K-5
        ("CRS-K8-ELAE", "ORG-K8-01", 18, [0.0] * 18),
        ("CRS-K8-MATHE", "ORG-K8-01", 18, [0.0] * 18),
        ("CRS-K8-SCIE", "ORG-K8-01", 18, [0.0] * 18),
        ("CRS-K8-SOCE", "ORG-K8-01", 18, [0.0] * 18),
        # Middle 6-8
        ("CRS-K8-ELA68", "ORG-K8-01", 9, [-2.0, 1.5, 0.0, 2.5, -1.5, 0.5, -1.0, 2.0, 0.0]),
        ("CRS-K8-MATH67", "ORG-K8-01", 6, [-1.5, 2.0, 0.0, -2.5, 1.5, 0.5]),
        ("CRS-K8-MATH8", "ORG-K8-01", 4, [-4.0, 3.5, -1.0, 2.0]),
        ("CRS-K8-SCI68", "ORG-K8-01", 9, [0.0, -2.0, 1.5, 2.0, -1.0, 0.5, -1.5, 1.0, 0.0]),
        ("CRS-K8-SOC68", "ORG-K8-01", 9, [0.5, -1.0, 1.5, -2.0, 0.0, 1.0, -0.5, 1.5, -1.0]),
        ("CRS-DIST-ALG1", "ORG-K8-01", 2, [-2.5, 2.5]),
        # High School
        ("CRS-DIST-ALG1", "ORG-HS-01", 5, [-3.0, 2.5, 0.0, -2.0, 3.0]),
        ("CRS-HS-ENG9", "ORG-HS-01", 7, [-2.5, 1.5, 3.0, -1.0, 0.5, -3.0, 2.0]),
        ("CRS-HS-ENG10", "ORG-HS-01", 8, [-4.5, 4.0, -1.5, 2.5, 5.0, -4.0, 0.5, -2.0]),
        ("CRS-HS-ENG11", "ORG-HS-01", 7, [-2.0, 2.5, 0.0, -3.0, 1.5, 3.0, -1.0]),
        ("CRS-HS-ENG12", "ORG-HS-01", 7, [1.0, -2.0, 2.5, 0.0, -1.5, 3.0, -2.5]),
        ("CRS-HS-GEOM", "ORG-HS-01", 7, [-3.5, 3.0, 0.0, 4.0, -3.0, 1.5, -1.0]),
        ("CRS-HS-ALG2", "ORG-HS-01", 7, [-4.8, 3.8, 0.5, -3.5, 5.2, -5.0, 1.5]),
        ("CRS-HS-PRECALC", "ORG-HS-01", 6, [-2.0, 3.0, 0.0, -2.5, 2.0, 1.0]),
        ("CRS-HS-BIO", "ORG-HS-01", 7, [-2.0, 2.5, 0.5, -3.0, 1.5, 0.0, -1.5]),
        ("CRS-HS-CHEM", "ORG-HS-01", 8, [-4.0, 3.5, 0.0, -2.5, 4.2, -3.5, 1.5, 0.5]),
        ("CRS-HS-PHYS", "ORG-HS-01", 6, [-2.5, 2.0, 0.5, 3.0, -3.0, 0.0]),
        ("CRS-HS-WHIST", "ORG-HS-01", 8, [-3.0, 3.0, 1.0, -2.5, 2.5, -1.5, 0.5, -0.5]),
        ("CRS-HS-USHIST", "ORG-HS-01", 7, [0.5, -2.0, 2.5, -1.5, 1.5, -2.5, 1.0]),
        ("CRS-HS-GOV", "ORG-HS-01", 7, [1.5, -1.5, 2.0, 0.0, -2.0, 2.5, -1.0]),
        ("CRS-HS-SPAN1", "ORG-HS-01", 7, [0.0] * 7),
        ("CRS-HS-SPAN2", "ORG-HS-01", 7, [0.0] * 7),
        ("CRS-HS-CS1", "ORG-HS-01", 7, [0.5, -1.5, 2.0, 0.0, 1.0, -2.0, 0.5]),
        ("CRS-HS-ART1", "ORG-HS-01", 7, [1.0] * 7),
        ("CRS-HS-PE", "ORG-HS-01", 7, [1.5] * 7),
    ]

    sections_rows: list[tuple] = []
    enrollments_rows: list[tuple] = []
    section_meta: dict[str, dict] = {}
    course_school_sections: dict[tuple[str, str], list[str]] = {}

    k8_tch_idx = 0
    hs_tch_idx = 0
    enroll_seq = 1

    for cid, school_id, count, offsets in section_plan:
        code = course_code_by_id[cid]
        course_school_sections[(cid, school_id)] = []
        for idx in range(1, count + 1):
            school_tag = "K8" if school_id == "ORG-K8-01" else "HS"
            sec_id = f"SEC-{school_tag}-{code}-{idx:02d}"
            sec_code = f"{code}-{idx:02d}"
            period = ((idx - 1) % 6) + 1
            room = f"{'E' if school_id == 'ORG-K8-01' else 'H'}-{100 + (idx * 7) % 240}"
            max_cap = 35
            sections_rows.append(
                (sec_id, det_uuid("sec", sec_id), cid, "TERM-2025-FALL", school_id, sec_code, period, room, max_cap)
            )
            if school_id == "ORG-K8-01":
                teacher_id = k8_teachers[k8_tch_idx % len(k8_teachers)]
                k8_tch_idx += 1
            else:
                teacher_id = hs_teachers[hs_tch_idx % len(hs_teachers)]
                hs_tch_idx += 1

            section_meta[sec_id] = {
                "course_id": cid,
                "course_code": code,
                "school_id": school_id,
                "teacher_id": teacher_id,
                "offset": offsets[idx - 1],
            }
            course_school_sections[(cid, school_id)].append(sec_id)

            enr_id = f"ENR-{enroll_seq:06d}"
            enroll_seq += 1
            enrollments_rows.append(
                (enr_id, det_uuid("enr", enr_id), sec_id, teacher_id, "teacher", True, "active", date(2025, 8, 25), None)
            )

    # 5. Generate 1,500 Students (700 K-8, 800 HS including 7 edge sentinels + 193 synthetic 10th graders)
    # Build exact grade-level quota
    grade_slots: list[tuple[str, int]] = []
    grade_slots.extend([("ORG-K8-01", 0)] * 76)
    for g in range(1, 9):
        grade_slots.extend([("ORG-K8-01", g)] * 78)
    grade_slots.extend([("ORG-HS-01", 9)] * 200)
    grade_slots.extend([("ORG-HS-01", 10)] * 193)  # + 7 sentinels = 200 10th graders
    grade_slots.extend([("ORG-HS-01", 11)] * 200)
    grade_slots.extend([("ORG-HS-01", 12)] * 200)
    assert len(grade_slots) == 1493

    student_profiles_rows: list[tuple] = []
    attendance_rows: list[tuple] = []
    grade_snapshot_rows: list[tuple] = []
    latent_truth_records: list[dict] = []

    # Edge-case sentinel specifications (7 deterministic 10th graders)
    sentinels = [
        {
            "uid": "USR-STU-EDGE-01",
            "stu_num": "STU-EDGE-001",
            "gn": "Maya",
            "fn": "Alvarez",
            "gpa": 2.95,
            "prior_att": 0.9100,
            "counselor": "USR-COUN-003",
            "enroll_date": date(2025, 8, 25),
            "note": "Scenario 1 qualifying sentinel: 16/20 (80%) att & 2 declining courses",
        },
        {
            "uid": "USR-STU-EDGE-02",
            "stu_num": "STU-EDGE-002",
            "gn": "Devon",
            "fn": "Brooks",
            "gpa": 2.85,
            "prior_att": 0.9200,
            "counselor": "USR-COUN-003",
            "enroll_date": date(2025, 8, 25),
            "note": "Boundary exclusion sentinel: 17/20 (85.0% exact) att, 3 declining courses",
        },
        {
            "uid": "USR-STU-EDGE-03",
            "stu_num": "STU-EDGE-003",
            "gn": "Priya",
            "fn": "Patel",
            "gpa": 3.40,
            "prior_att": 0.9600,
            "counselor": "USR-COUN-004",
            "enroll_date": date(2025, 8, 25),
            "note": "Scenario 3 qualifying sentinel: 6 Sept absences (>5), all 6 active courses passing",
        },
        {
            "uid": "USR-STU-EDGE-04",
            "stu_num": "STU-EDGE-004",
            "gn": "Lucas",
            "fn": "Meyer",
            "gpa": 3.35,
            "prior_att": 0.9550,
            "counselor": "USR-COUN-004",
            "enroll_date": date(2025, 8, 25),
            "note": "Boundary exclusion sentinel: exactly 5 Sept absences (not >5), all courses passing",
        },
        {
            "uid": "USR-STU-EDGE-05",
            "stu_num": "STU-EDGE-005",
            "gn": "Sofia",
            "fn": "Morales",
            "gpa": 2.75,
            "prior_att": 0.8900,
            "counselor": "USR-COUN-005",
            "enroll_date": date(2025, 8, 25),
            "note": "Multi-section transfer sentinel: dropped ALG2-01, active ALG2-03, Scenario 1 yes, Scenario 3 no (1 failing)",
        },
        {
            "uid": "USR-STU-EDGE-06",
            "stu_num": "STU-EDGE-006",
            "gn": "Noah",
            "fn": "Kim",
            "gpa": 2.60,
            "prior_att": 0.9000,
            "counselor": "USR-COUN-005",
            "enroll_date": date(2025, 10, 21),
            "note": "Mid-term transfer & incomplete grades: 13/17 (76.47%) att, only MP3 in 4/6 courses",
        },
        {
            "uid": "USR-STU-EDGE-07",
            "stu_num": "STU-EDGE-007",
            "gn": "Hannah",
            "fn": "Okafor",
            "gpa": 3.55,
            "prior_att": 0.9450,
            "counselor": "USR-COUN-006",
            "enroll_date": date(2025, 8, 25),
            "note": "Incomplete grade audit sentinel: 6 Sept absences, 5 courses passing, 1 course missing all snapshots",
        },
    ]

    def assign_student_courses(school_id: str, grade: int, gpa: float | None, idx_seed: int) -> list[str]:
        """Select courses for a synthetic student based on school, grade, and subtle GPA section clustering."""
        chosen_courses: list[str] = []
        if school_id == "ORG-K8-01":
            if grade <= 5:
                chosen_courses = ["CRS-K8-ELAE", "CRS-K8-MATHE", "CRS-K8-SCIE", "CRS-K8-SOCE"]
            elif grade in (6, 7):
                chosen_courses = ["CRS-K8-ELA68", "CRS-K8-MATH67", "CRS-K8-SCI68", "CRS-K8-SOC68"]
            else:
                math_c = "CRS-DIST-ALG1" if (gpa is not None and gpa >= 3.35) else "CRS-K8-MATH8"
                chosen_courses = ["CRS-K8-ELA68", math_c, "CRS-K8-SCI68", "CRS-K8-SOC68"]
        else:
            if grade == 9:
                math_c = "CRS-HS-GEOM" if (gpa is not None and gpa >= 3.30) else "CRS-DIST-ALG1"
                chosen_courses = ["CRS-HS-ENG9", math_c, "CRS-HS-BIO", "CRS-HS-SPAN1", "CRS-HS-CS1", "CRS-HS-PE"]
            elif grade == 10:
                math_c = "CRS-HS-GEOM" if (gpa is not None and gpa < 2.25 and idx_seed % 2 == 0) else "CRS-HS-ALG2"
                chosen_courses = ["CRS-HS-ENG10", math_c, "CRS-HS-CHEM", "CRS-HS-WHIST", "CRS-HS-SPAN2", "CRS-HS-ART1"]
            elif grade == 11:
                math_c = "CRS-HS-PRECALC" if (gpa is not None and gpa >= 2.80) else "CRS-HS-ALG2"
                chosen_courses = ["CRS-HS-ENG11", math_c, "CRS-HS-PHYS", "CRS-HS-USHIST", "CRS-HS-SPAN2", "CRS-HS-CS1"]
            else:
                chosen_courses = ["CRS-HS-ENG12", "CRS-HS-PRECALC", "CRS-HS-PHYS", "CRS-HS-GOV", "CRS-HS-ART1", "CRS-HS-PE"]

        secs: list[str] = []
        for cid in chosen_courses:
            pool = course_school_sections[(cid, school_id)]
            n = len(pool)
            # Introduce mild incoming-GPA clustering on multi-section HS courses for Scenario 2
            if n >= 4 and gpa is not None and cid in ("CRS-HS-ALG2", "CRS-HS-ENG10", "CRS-HS-CHEM", "CRS-K8-MATH8"):
                norm_g = float(np.clip((gpa - 1.5) / 2.5, 0.0, 0.999))
                # Invert or bias section index so some sections attract higher vs lower incoming GPA
                if cid == "CRS-HS-ALG2":
                    # Sections 0,1 higher GPA; sections 4,5 lower GPA; noise mixes some students
                    target = int(round((1.0 - norm_g) * (n - 1) + rng.normal(0, 1.1)))
                elif cid == "CRS-HS-ENG10":
                    target = int(round(norm_g * (n - 1) + rng.normal(0, 1.2)))
                else:
                    target = int(round((1.0 - norm_g) * (n - 1) + rng.normal(0, 1.3)))
                sec_idx = int(np.clip(target, 0, n - 1))
            else:
                sec_idx = (idx_seed + len(secs)) % n
            secs.append(pool[sec_idx])
        return secs

    # Insert synthetic students first (1..1493)
    for idx, (school_id, grade) in enumerate(grade_slots, start=1):
        uid = f"USR-STU-{idx:04d}"
        stu_num = f"STU-{idx:04d}"
        gn = fake.first_name()
        fn = fake.last_name()
        email = make_email(gn, fn, f"s{idx}")

        # Hidden latent factor (NEVER persisted to Postgres)
        z_i = float(rng.normal(0.0, 1.0))

        # Observed incoming performance (NULL prior GPA for Kindergarten)
        if grade == 0:
            prior_gpa = None
            prior_att = None
        else:
            prior_gpa = round(float(np.clip(2.88 + 0.52 * z_i + rng.normal(0.0, 0.35), 0.80, 4.00)), 2)
            prior_att = round(float(np.clip(0.938 + 0.030 * z_i + rng.normal(0.0, 0.025), 0.6500, 1.0000)), 4)

        counselor_id = (
            k8_counselors[idx % len(k8_counselors)]
            if school_id == "ORG-K8-01"
            else hs_counselors[idx % len(hs_counselors)]
        )

        # Latent behavioral sub-cohorts
        slump_prob = 0.24 if z_i < -0.5 else (0.10 if z_i < 0.3 else 0.03)
        is_slump = bool(rng.random() < slump_prob)
        is_sept_dip = bool(grade == 10 and (not is_slump) and z_i > -0.3 and rng.random() < 0.11)

        users_rows.append((uid, det_uuid("user", uid), gn, fn, email, "student", school_id, "active"))
        student_profiles_rows.append(
            (
                uid,
                stu_num,
                grade,
                date(2025, 8, 25),
                f"{prior_gpa:.2f}" if prior_gpa is not None else None,
                f"{prior_att:.4f}" if prior_att is not None else None,
                counselor_id,
            )
        )

        # Daily attendance generation with independent noise
        att_noise = float(rng.normal(0.0, 0.55))
        base_abs_prob = sigmoid(-3.00 - 0.80 * z_i + att_noise)
        unexcused_share = float(np.clip(0.55 - 0.18 * z_i, 0.15, 0.85))
        tardy_prob = float(np.clip(0.045 - 0.018 * z_i, 0.01, 0.12))

        for d in instr_days_through_asof:
            p_abs = base_abs_prob
            if is_slump and d >= date(2025, 10, 16):
                p_abs = float(np.clip(p_abs + 0.16, 0.14, 0.35))
            if is_sept_dip and date(2025, 9, 1) <= d <= date(2025, 9, 30):
                p_abs = float(np.clip(p_abs + 0.29, 0.24, 0.45))

            r = float(rng.random())
            if r < p_abs:
                st = "absent_unexcused" if rng.random() < unexcused_share else "absent_excused"
                mins = 0
            elif r < p_abs + tardy_prob:
                st = "tardy"
                mins = int(rng.integers(3, 25))
            else:
                st = "present"
                mins = 0
            attendance_rows.append((uid, d, st, mins, counselor_id, None))

        # Enrollments & Longitudinal Grades
        sec_ids = assign_student_courses(school_id, grade, prior_gpa, idx)
        acad_base = 79.0 + 7.5 * z_i + float(rng.normal(0.0, 5.2))
        if is_sept_dip:
            acad_base = max(acad_base, 76.0)

        # Decide how many courses slump if is_slump
        slump_course_indices: set[int] = set()
        if is_slump:
            n_drop = min(len(sec_ids), int(rng.integers(2, 5)))
            slump_course_indices = set(rng.choice(len(sec_ids), size=n_drop, replace=False).tolist())

        # Rare realistic synthetic dropped/transfer (~1.2% of HS students) & rare missing snapshot (~1%)
        do_transfer = (school_id == "ORG-HS-01") and (idx % 97 == 0)
        omit_one_snapshot = (not is_slump) and (not is_sept_dip) and (idx % 113 == 0)

        for c_idx, sec_id in enumerate(sec_ids):
            meta = section_meta[sec_id]
            cid = meta["course_id"]
            teacher_id = meta["teacher_id"]
            tau = meta["offset"]

            if do_transfer and c_idx == 0:
                pool = course_school_sections[(cid, school_id)]
                alt_sec = pool[(pool.index(sec_id) + 1) % len(pool)]
                alt_meta = section_meta[alt_sec]
                # Dropped section
                drop_enr = f"ENR-{enroll_seq:06d}"
                enroll_seq += 1
                enrollments_rows.append(
                    (drop_enr, det_uuid("enr", drop_enr), sec_id, uid, "student", False, "dropped", date(2025, 8, 25), date(2025, 10, 3))
                )
                mp1_s = float(np.clip(acad_base + tau + rng.normal(0.0, 4.0), 40.0, 99.0))
                grade_snapshot_rows.append((drop_enr, "MP1-2025", f"{mp1_s:.2f}", int(max(0, round((82 - mp1_s) / 9))), teacher_id))

                # New active section
                act_enr = f"ENR-{enroll_seq:06d}"
                enroll_seq += 1
                enrollments_rows.append(
                    (act_enr, det_uuid("enr", act_enr), alt_sec, uid, "student", False, "active", date(2025, 10, 6), None)
                )
                mp2_s = float(np.clip(mp1_s + alt_meta["offset"] - tau + rng.normal(0.0, 3.0), 35.0, 99.0))
                delta_3 = float(rng.uniform(-10.5, -6.0)) if c_idx in slump_course_indices else float(rng.normal(0.0, 2.8))
                mp3_s = float(np.clip(mp2_s + delta_3, 30.0, 99.0))
                grade_snapshot_rows.append((act_enr, "MP2-2025", f"{mp2_s:.2f}", int(max(0, round((82 - mp2_s) / 9))), alt_meta["teacher_id"]))
                grade_snapshot_rows.append((act_enr, "MP3-2025", f"{mp3_s:.2f}", int(max(0, round((82 - mp3_s) / 9))), alt_meta["teacher_id"]))
                continue

            enr_id = f"ENR-{enroll_seq:06d}"
            enroll_seq += 1
            enrollments_rows.append(
                (enr_id, det_uuid("enr", enr_id), sec_id, uid, "student", False, "active", date(2025, 8, 25), None)
            )

            mp1 = float(np.clip(acad_base + tau + rng.normal(0.0, 4.2), 35.0, 99.5))
            mp2_shift = float(rng.normal(-1.8, 2.2)) if c_idx in slump_course_indices else float(rng.normal(0.3, 2.6))
            mp2 = float(np.clip(mp1 + mp2_shift, 32.0, 99.5))
            if c_idx in slump_course_indices:
                mp3_shift = -float(rng.uniform(6.2, 11.5))
            else:
                mp3_shift = float(rng.normal(0.2, 2.7))
            mp3 = float(np.clip(mp2 + mp3_shift, 30.0, 99.5))

            if is_sept_dip:
                mp1 = max(mp1, 66.0)
                mp2 = max(mp2, 68.0)
                mp3 = max(mp3, 68.0)

            grade_snapshot_rows.append((enr_id, "MP1-2025", f"{mp1:.2f}", int(max(0, round((82 - mp1) / 9))), teacher_id))
            grade_snapshot_rows.append((enr_id, "MP2-2025", f"{mp2:.2f}", int(max(0, round((82 - mp2) / 9))), teacher_id))
            if not (omit_one_snapshot and c_idx == len(sec_ids) - 1):
                grade_snapshot_rows.append((enr_id, "MP3-2025", f"{mp3:.2f}", int(max(0, round((82 - mp3) / 9))), teacher_id))

        latent_truth_records.append(
            {
                "student_id": uid,
                "student_number": stu_num,
                "school_id": school_id,
                "grade_level": grade,
                "latent_factor_z": round(z_i, 4),
                "is_slump_cohort": is_slump,
                "is_sept_dip_cohort": is_sept_dip,
            }
        )

    # 6. Insert the 7 Deterministic Edge-Case Sentinels (10th Graders at ORG-HS-01)
    edge_courses = ["CRS-HS-ENG10", "CRS-HS-ALG2", "CRS-HS-CHEM", "CRS-HS-WHIST", "CRS-HS-SPAN2", "CRS-HS-ART1"]
    edge_secs = [course_school_sections[(cid, "ORG-HS-01")][0] for cid in edge_courses]
    alg2_sec3 = course_school_sections[("CRS-HS-ALG2", "ORG-HS-01")][2]

    def add_fixed_attendance(uid: str, counselor_id: str, days: list[date], absent_indices: set[int], tardy_indices: set[int] | None = None) -> None:
        tardy_indices = tardy_indices or set()
        for i, d in enumerate(days):
            if i in absent_indices:
                st = "absent_unexcused" if i % 2 == 0 else "absent_excused"
                attendance_rows.append((uid, d, st, 0, counselor_id, "Edge-case sentinel attendance"))
            elif i in tardy_indices:
                attendance_rows.append((uid, d, "tardy", 8, counselor_id, "Edge-case sentinel tardy"))
            else:
                attendance_rows.append((uid, d, "present", 0, counselor_id, None))

    for s in sentinels:
        uid = s["uid"]
        email = make_email(s["gn"], s["fn"], "edge")
        users_rows.append((uid, det_uuid("user", uid), s["gn"], s["fn"], email, "student", "ORG-HS-01", "active"))
        student_profiles_rows.append(
            (
                uid,
                s["stu_num"],
                10,
                s["enroll_date"],
                f"{s['gpa']:.2f}",
                f"{s['prior_att']:.4f}",
                s["counselor"],
            )
        )
        latent_truth_records.append(
            {
                "student_id": uid,
                "student_number": s["stu_num"],
                "school_id": "ORG-HS-01",
                "grade_level": 10,
                "latent_factor_z": None,
                "is_slump_cohort": s["stu_num"] in ("STU-EDGE-001", "STU-EDGE-005"),
                "is_sept_dip_cohort": s["stu_num"] in ("STU-EDGE-003", "STU-EDGE-007"),
                "sentinel_note": s["note"],
            }
        )

    # Helper to add course trajectories for sentinels
    def add_sentinel_enrollments(uid: str, sec_scores: list[tuple[str, tuple[float | None, float | None, float | None]]], begin: date = date(2025, 8, 25)) -> None:
        nonlocal enroll_seq
        for sec_id, (s1, s2, s3) in sec_scores:
            teacher_id = section_meta[sec_id]["teacher_id"]
            enr_id = f"ENR-{enroll_seq:06d}"
            enroll_seq += 1
            enrollments_rows.append(
                (enr_id, det_uuid("enr", enr_id), sec_id, uid, "student", False, "active", begin, None)
            )
            for pid, val in [("MP1-2025", s1), ("MP2-2025", s2), ("MP3-2025", s3)]:
                if val is not None:
                    miss = int(max(0, round((82.0 - val) / 8.0)))
                    grade_snapshot_rows.append((enr_id, pid, f"{val:.2f}", miss, teacher_id))

    # Map indices in instr_days_through_asof for clean fixed placement
    sept_set = set(sept_instr_days)
    last30_set = set(last30_instr_days)

    def build_day_indices(sept_abs_count: int, last30_abs_count: int, tardy_in_last30: int = 0) -> tuple[set[int], set[int]]:
        abs_idx: set[int] = set()
        tardy_idx: set[int] = set()
        sept_idxs = [i for i, d in enumerate(instr_days_through_asof) if d in sept_set]
        l30_idxs = [i for i, d in enumerate(instr_days_through_asof) if d in last30_set]
        for k in range(sept_abs_count):
            abs_idx.add(sept_idxs[k * 2])
        for k in range(last30_abs_count):
            abs_idx.add(l30_idxs[-(k * 3 + 1)])
        added_t = 0
        for idx_d in l30_idxs:
            if idx_d not in abs_idx and added_t < tardy_in_last30:
                tardy_idx.add(idx_d)
                added_t += 1
        return abs_idx, tardy_idx

    # EDGE-001 Maya Alvarez: 2 Sept abs, 4 last30 abs (16/20=80.0%, 2 tardies), 2 declining courses
    a1, t1 = build_day_indices(2, 4, tardy_in_last30=2)
    add_fixed_attendance("USR-STU-EDGE-01", "USR-COUN-003", instr_days_through_asof, a1, t1)
    add_sentinel_enrollments(
        "USR-STU-EDGE-01",
        [
            (edge_secs[0], (82.0, 80.0, 73.0)),  # -7.0 declining
            (edge_secs[1], (78.0, 75.0, 69.0)),  # -6.0 declining
            (edge_secs[2], (80.0, 79.0, 76.5)),  # -2.5
            (edge_secs[3], (84.0, 85.0, 84.0)),
            (edge_secs[4], (88.0, 87.0, 86.0)),
            (edge_secs[5], (92.0, 91.0, 92.0)),
        ],
    )

    # EDGE-002 Devon Brooks: 1 Sept abs, 3 last30 abs (17/20=85.0% exact boundary), 3 declining courses
    a2, t2 = build_day_indices(1, 3, tardy_in_last30=1)
    add_fixed_attendance("USR-STU-EDGE-02", "USR-COUN-003", instr_days_through_asof, a2, t2)
    add_sentinel_enrollments(
        "USR-STU-EDGE-02",
        [
            (edge_secs[0], (84.0, 81.0, 73.0)),  # -8.0
            (edge_secs[1], (80.0, 76.5, 70.0)),  # -6.5
            (edge_secs[2], (79.0, 77.5, 72.0)),  # -5.5
            (edge_secs[3], (85.0, 84.0, 83.0)),
            (edge_secs[4], (86.0, 86.0, 85.0)),
            (edge_secs[5], (90.0, 89.0, 90.0)),
        ],
    )

    # EDGE-003 Priya Patel: 6 Sept abs (>5), 1 last30 abs (19/20=95.0%), all 6 passing
    a3, t3 = build_day_indices(6, 1)
    add_fixed_attendance("USR-STU-EDGE-03", "USR-COUN-004", instr_days_through_asof, a3, t3)
    add_sentinel_enrollments(
        "USR-STU-EDGE-03",
        [
            (edge_secs[0], (76.0, 75.0, 74.0)),
            (edge_secs[1], (70.0, 69.0, 68.5)),
            (edge_secs[2], (80.0, 81.0, 81.0)),
            (edge_secs[3], (85.0, 85.5, 86.0)),
            (edge_secs[4], (78.0, 79.0, 79.5)),
            (edge_secs[5], (90.0, 90.5, 91.0)),
        ],
    )

    # EDGE-004 Lucas Meyer: 5 Sept abs (exact boundary, NOT >5), 0 last30 abs, all 6 passing
    a4, t4 = build_day_indices(5, 0)
    add_fixed_attendance("USR-STU-EDGE-04", "USR-COUN-004", instr_days_through_asof, a4, t4)
    add_sentinel_enrollments(
        "USR-STU-EDGE-04",
        [
            (edge_secs[0], (82.0, 83.0, 84.0)),
            (edge_secs[1], (77.0, 78.0, 79.0)),
            (edge_secs[2], (81.0, 80.0, 82.0)),
            (edge_secs[3], (86.0, 86.0, 87.0)),
            (edge_secs[4], (84.0, 85.0, 85.0)),
            (edge_secs[5], (92.0, 91.0, 92.5)),
        ],
    )

    # EDGE-005 Sofia Morales: Multi-section transfer + Scenario 1 (16/20, 2 declining active) + NOT Scenario 3 (1 failing)
    a5, t5 = build_day_indices(7, 4, tardy_in_last30=1)
    add_fixed_attendance("USR-STU-EDGE-05", "USR-COUN-005", instr_days_through_asof, a5, t5)
    # Dropped ALG2-01
    drop_enr_05 = f"ENR-{enroll_seq:06d}"
    enroll_seq += 1
    enrollments_rows.append(
        (drop_enr_05, det_uuid("enr", drop_enr_05), edge_secs[1], "USR-STU-EDGE-05", "student", False, "dropped", date(2025, 8, 25), date(2025, 10, 3))
    )
    grade_snapshot_rows.append((drop_enr_05, "MP1-2025", "88.00", 0, section_meta[edge_secs[1]]["teacher_id"]))
    # Active ALG2-03 (transferred in on Oct 6) + other 5 active courses (full term)
    add_sentinel_enrollments(
        "USR-STU-EDGE-05",
        [
            (alg2_sec3, (None, 79.0, 72.0)),    # -7.0 declining (active after transfer)
        ],
        begin=date(2025, 10, 6),
    )
    add_sentinel_enrollments(
        "USR-STU-EDGE-05",
        [
            (edge_secs[0], (80.0, 77.0, 71.0)),  # -6.0 declining
            (edge_secs[2], (66.0, 62.0, 58.0)),  # failing (<60)
            (edge_secs[3], (82.0, 81.0, 79.0)),
            (edge_secs[4], (85.0, 84.0, 83.0)),
            (edge_secs[5], (91.0, 90.0, 90.0)),
        ],
    )

    # EDGE-006 Noah Kim: Mid-term transfer (2025-10-21), 13/17 = 76.47%, only MP3 in 4/6 courses
    add_fixed_attendance("USR-STU-EDGE-06", "USR-COUN-005", noah_instr_days, {1, 5, 9, 13})
    add_sentinel_enrollments(
        "USR-STU-EDGE-06",
        [
            (edge_secs[0], (None, None, 78.0)),
            (edge_secs[1], (None, None, 82.0)),
            (edge_secs[2], (None, None, None)),  # incomplete
            (edge_secs[3], (None, None, 74.0)),
            (edge_secs[4], (None, None, 85.0)),
            (edge_secs[5], (None, None, None)),  # incomplete
        ],
        begin=date(2025, 10, 21),
    )

    # EDGE-007 Hannah Okafor: 6 Sept abs (>5), 18/20 last30 (90%), 5 passing, 1 incomplete (no snapshots)
    a7, t7 = build_day_indices(6, 2)
    add_fixed_attendance("USR-STU-EDGE-07", "USR-COUN-006", instr_days_through_asof, a7, t7)
    add_sentinel_enrollments(
        "USR-STU-EDGE-07",
        [
            (edge_secs[0], (86.0, 85.0, 86.0)),
            (edge_secs[1], (82.0, 83.0, 84.0)),
            (edge_secs[2], (None, None, None)),  # incomplete HS-CHEM
            (edge_secs[3], (89.0, 88.0, 90.0)),
            (edge_secs[4], (81.0, 82.0, 81.5)),
            (edge_secs[5], (91.0, 90.5, 91.0)),
        ],
    )

    # Save offline latent evaluation ground truth (NEVER stored in PostgreSQL)
    out_dir = ROOT_DIR / "python" / "output"
    out_dir.mkdir(parents=True, exist_ok=True)
    truth_path = out_dir / "latent_eval_truth.json"
    truth_path.write_text(
        json.dumps(
            {
                "seed": args.seed,
                "generated_at_utc": datetime.now(timezone.utc).isoformat(),
                "demo_as_of_date": DEMO_AS_OF_DATE.isoformat(),
                "total_students": len(latent_truth_records),
                "students": latent_truth_records,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    print(
        f"Prepared dataset: {len(users_rows)} users ({len(student_profiles_rows)} students), "
        f"{len(sections_rows)} sections, {len(enrollments_rows)} enrollments, "
        f"{len(attendance_rows)} attendance records, {len(grade_snapshot_rows)} grade snapshots."
    )

    with psycopg.connect(db_url) as conn:
        with conn.cursor() as cur:
            if args.reset:
                cur.execute(
                    """
                    TRUNCATE TABLE
                      nl_query_logs,
                      student_risk_factors,
                      student_risk_assessments,
                      risk_model_runs,
                      grade_snapshots,
                      attendance_records,
                      enrollments,
                      sections,
                      courses,
                      student_profiles,
                      staff_profiles,
                      users,
                      school_calendar,
                      academic_sessions,
                      orgs,
                      district_config
                    RESTART IDENTITY CASCADE;
                    """
                )

            cur.executemany(
                "INSERT INTO district_config (config_key, config_value, description) VALUES (%s, %s, %s)",
                district_cfg,
            )
            cur.executemany(
                "INSERT INTO orgs (org_id, sourced_id, name, org_type, school_level, parent_org_id) VALUES (%s, %s, %s, %s, %s, %s)",
                orgs_rows,
            )
            cur.executemany(
                "INSERT INTO academic_sessions (session_id, sourced_id, title, session_type, parent_session_id, start_date, end_date, period_order) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                sessions_rows,
            )
            with cur.copy(
                "COPY school_calendar (calendar_date, term_id, is_instructional, day_label) FROM STDIN"
            ) as copy:
                for row in calendar_rows:
                    copy.write_row(row)

            with cur.copy(
                "COPY users (user_id, sourced_id, given_name, family_name, email, role, org_id, status) FROM STDIN"
            ) as copy:
                for row in users_rows:
                    copy.write_row(row)

            with cur.copy(
                "COPY staff_profiles (staff_id, employee_number, department, hire_date) FROM STDIN"
            ) as copy:
                for row in staff_rows:
                    copy.write_row(row)

            with cur.copy(
                "COPY student_profiles (student_id, student_number, grade_level, enrollment_date, prior_year_gpa, prior_attendance_rate, counselor_id) FROM STDIN"
            ) as copy:
                for row in student_profiles_rows:
                    copy.write_row(row)

            cur.executemany(
                "INSERT INTO courses (course_id, sourced_id, org_id, course_code, title, subject, grade_level_min, grade_level_max, credits) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                courses_rows,
            )
            with cur.copy(
                "COPY sections (section_id, sourced_id, course_id, term_id, school_id, section_code, period_number, room, max_capacity) FROM STDIN"
            ) as copy:
                for row in sections_rows:
                    copy.write_row(row)

            with cur.copy(
                "COPY enrollments (enrollment_id, sourced_id, section_id, user_id, role, is_primary, status, begin_date, end_date) FROM STDIN"
            ) as copy:
                for row in enrollments_rows:
                    copy.write_row(row)

            with cur.copy(
                "COPY attendance_records (student_id, attendance_date, status, minutes_late, recorded_by, notes) FROM STDIN"
            ) as copy:
                for row in attendance_rows:
                    copy.write_row(row)

            with cur.copy(
                "COPY grade_snapshots (enrollment_id, grading_period_id, numeric_score, missing_assignments, recorded_by) FROM STDIN"
            ) as copy:
                for row in grade_snapshot_rows:
                    copy.write_row(row)

            cur.execute("ANALYZE;")

        conn.commit()

    print(f"Database seeded successfully (seed={args.seed}). Latent truth written to {truth_path}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
