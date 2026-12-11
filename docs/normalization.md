# Functional Dependency Analysis & Third Normal Form (3NF) Verification

This document presents formal Functional Dependency (FD) diagrams, candidate keys, and 3NF/BCNF verification for **six implemented core tables** in [`src/db/schema.ts`](../src/db/schema.ts), followed by the deliberate normalization decisions made during schema design.

---

## 1. `student_profiles`
- **Columns:** `student_id` (PK), `student_number` (UK), `grade_level`, `enrollment_date`, `prior_year_gpa`, `prior_attendance_rate`, `counselor_id`
- **Candidate Keys:** `{student_id}`, `{student_number}`

```mermaid
flowchart LR
    K1["student_id (PK)"] --> K2["student_number (UK)"]
    K2 --> K1
    K1 --> A1["grade_level"]
    K1 --> A2["enrollment_date"]
    K1 --> A3["prior_year_gpa"]
    K1 --> A4["prior_attendance_rate"]
    K1 --> A5["counselor_id (FK)"]
```

- **Non-Trivial FDs:**
  - `student_id -> student_number, grade_level, enrollment_date, prior_year_gpa, prior_attendance_rate, counselor_id`
  - `student_number -> student_id, grade_level, enrollment_date, prior_year_gpa, prior_attendance_rate, counselor_id`
- **3NF / BCNF Verification:** Every non-trivial FD has a superkey (`{student_id}` or `{student_number}`) on its left-hand side. Neither `users` attributes (`given_name`, `family_name`, `org_id`) nor derived `incoming_band` (`prior_year_gpa -> incoming_band`) are stored here. **Meets 3NF and BCNF.**

---

## 2. `sections`
- **Columns:** `section_id` (PK), `sourced_id` (UK), `course_id` (FK), `term_id` (FK), `school_id` (FK), `section_code`, `period_number`, `room`, `max_capacity`
- **Candidate Keys:** `{section_id}`, `{sourced_id}`, `{school_id, term_id, section_code}`

```mermaid
flowchart LR
    PK["section_id (PK)"] --> S1["sourced_id (UK)"]
    S1 --> PK
    CK["(school_id, term_id, section_code) (UK)"] --> PK
    PK --> C1["course_id (FK)"]
    PK --> C2["period_number"]
    PK --> C3["room"]
    PK --> C4["max_capacity"]
```

- **Non-Trivial FDs:**
  - `section_id -> sourced_id, course_id, term_id, school_id, section_code, period_number, room, max_capacity`
  - `sourced_id -> all attributes`
  - `{school_id, term_id, section_code} -> all attributes`
- **Why no transitive `course_id -> school_id` dependency exists:** Because `courses` is modeled as a district-wide catalog (`courses.org_id = 'ORG-DIST-01'`), a single course such as `DIST-ALG1` (Algebra I) is offered at both `ORG-K8-01` and `ORG-HS-01`. Hence `course_id` does **not** determine `school_id`, and `course_id` attributes (`title`, `credits`) reside strictly in `courses`. **Meets 3NF and BCNF.**

---

## 3. `enrollments`
- **Columns:** `enrollment_id` (PK), `sourced_id` (UK), `section_id` (FK), `user_id` (FK), `role`, `is_primary`, `status`, `begin_date`, `end_date`
- **Candidate Keys:** `{enrollment_id}`, `{sourced_id}`, `{section_id, user_id, role, begin_date}`

```mermaid
flowchart LR
    PK["enrollment_id (PK)"] --> UK1["sourced_id (UK)"]
    UK1 --> PK
    CK["(section_id, user_id, role, begin_date) (UK)"] --> PK
    PK --> A1["is_primary"]
    PK --> A2["status"]
    PK --> A3["end_date"]
```

- **Non-Trivial FDs:**
  - `enrollment_id -> all attributes`
  - `sourced_id -> all attributes`
  - `{section_id, user_id, role, begin_date} -> enrollment_id, sourced_id, is_primary, status, end_date`
- **3NF / BCNF Verification:** All non-key attributes describe the specific enrollment event (role in that section, active/dropped status, end date). Neither user names nor section metadata (`course_id`, `period_number`) are duplicated here. **Meets 3NF and BCNF.**

---

## 4. `attendance_records`
- **Columns:** `attendance_id` (PK), `student_id` (FK), `attendance_date` (FK), `status`, `minutes_late`, `recorded_by` (FK), `notes`
- **Candidate Keys:** `{attendance_id}`, `{student_id, attendance_date}`

```mermaid
flowchart LR
    PK["attendance_id (PK)"] --> CK["(student_id, attendance_date) (UK)"]
    CK --> PK
    CK --> A1["status"]
    CK --> A2["minutes_late"]
    CK --> A3["recorded_by (FK)"]
    CK --> A4["notes"]
```

- **Non-Trivial FDs:**
  - `attendance_id -> all attributes`
  - `{student_id, attendance_date} -> attendance_id, status, minutes_late, recorded_by, notes`
- **3NF / BCNF Verification:** Because `school_id` is **omitted** from `attendance_records` (a student's school is determined by `users.org_id` via `student_id`), there is no partial dependency `student_id -> school_id`. Similarly, `is_instructional` and `term_id` live strictly in `school_calendar` keyed by `attendance_date` rather than being repeated per attendance row. **Meets 3NF and BCNF.**

---

## 5. `grade_snapshots`
- **Columns:** `grade_snapshot_id` (PK), `enrollment_id` (FK), `grading_period_id` (FK), `numeric_score`, `missing_assignments`, `recorded_at`, `recorded_by` (FK)
- **Candidate Keys:** `{grade_snapshot_id}`, `{enrollment_id, grading_period_id}`

```mermaid
flowchart LR
    PK["grade_snapshot_id (PK)"] --> CK["(enrollment_id, grading_period_id) (UK)"]
    CK --> PK
    CK --> A1["numeric_score"]
    CK --> A2["missing_assignments"]
    CK --> A3["recorded_at"]
    CK --> A4["recorded_by (FK)"]
```

- **Non-Trivial FDs:**
  - `grade_snapshot_id -> all attributes`
  - `{enrollment_id, grading_period_id} -> grade_snapshot_id, numeric_score, missing_assignments, recorded_at, recorded_by`
- **3NF / BCNF Verification:** We intentionally **omitted** a stored `letter_grade` column because `numeric_score -> letter_grade` would create a textbook transitive dependency (`{enrollment_id, grading_period_id} -> numeric_score -> letter_grade`), violating 3NF and creating update anomalies if the grading scale changed. Instead, `score_to_letter(numeric_score)` derives the letter grade in SQL views and queries. **Meets 3NF and BCNF.**

---

## 6. `student_risk_factors`
- **Columns:** `assessment_id` (PK, FK), `factor_code` (PK), `observed_value`, `contribution_score`, `explanation`
- **Candidate Key:** `{assessment_id, factor_code}`

```mermaid
flowchart LR
    CK["(assessment_id, factor_code) (PK)"] --> A1["observed_value"]
    CK --> A2["contribution_score"]
    CK --> A3["explanation"]
```

- **Non-Trivial FDs:**
  - `{assessment_id, factor_code} -> observed_value, contribution_score, explanation`
- **3NF / BCNF Verification:** All non-key columns depend strictly on the full composite primary key `{assessment_id, factor_code}` (for example, `observed_value` and `contribution_score` are specific to that student's assessment and that factor, and `explanation` cites the student's exact observed value and log-odds contribution). Student-level summary fields (`risk_score`, `is_flagged`, `behavior_embedding`) remain in `student_risk_assessments` keyed solely by `assessment_id`. **Meets 3NF and BCNF.**

---

## 7. Summary of Deliberate Anti-Anomaly Normalization Decisions
1. **No derived `letter_grade` in `grade_snapshots`** → prevents transitive dependency and score/letter drift; computed dynamically via `IMMUTABLE` SQL function `score_to_letter()`.
2. **No derived `incoming_band` in `student_profiles`** → prevents `prior_year_gpa -> incoming_band` transitive dependency; computed dynamically via `gpa_to_incoming_band()`.
3. **No `school_id` in `attendance_records`** → prevents `student_id -> school_id` partial dependency on `{student_id, attendance_date}` and guarantees daily single-counting.
4. **District-owned `courses` (`ORG-DIST-01`)** → prevents `course_id -> school_id` when the same course (`DIST-ALG1`) is offered at both K-8 and High School.
5. **Supertype/subtype split (`users` vs. `staff_profiles` & `student_profiles`)** → removes NULLs and separates role-specific FDs cleanly.
