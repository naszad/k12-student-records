#!/usr/bin/env python3
"""
Repeatable Early-Warning Risk Scoring Job (scikit-learn + pgvector).

Strict data hygiene:
- Reads ONLY observed records from PostgreSQL (student_profiles, attendance_records,
  enrollments, grade_snapshots, academic_sessions, school_calendar).
- NEVER accesses python/output/latent_eval_truth.json or any hidden latent factor.
- Uses temporal split training (features through MP2 2025-10-17 -> predicting MP3 distress)
  before scoring current student profiles as of DEMO_AS_OF_DATE = 2025-11-14.
- Writes interpretable per-factor log-odds contributions into student_risk_factors and
  6-D standardized behavioral embeddings into student_risk_assessments.behavior_embedding.
"""

from __future__ import annotations

import inspect
import json
import os
import sys
from datetime import date
from pathlib import Path

import numpy as np
import psycopg
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.model_selection import StratifiedKFold, cross_val_predict
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_URL = "postgresql://k12_admin:k12_admin_pass@localhost:5432/k12_records"
RUN_ID = "RUN-2025-11-14-V1"
MODEL_VERSION = "logreg-temporal-v1.0"
ALGORITHM = "StandardScaler + LogisticRegression (L2, class_weight='balanced')"

FEATURE_NAMES = [
    "att_rate_recent",
    "unexcused_rate_recent",
    "tardy_rate_recent",
    "mean_latest_score",
    "mean_grade_delta",
    "failing_ratio",
    "avg_missing_assignments",
    "prior_year_gpa",
]

FACTOR_LABELS = {
    "att_rate_recent": "Recent 30-day attendance rate",
    "unexcused_rate_recent": "Recent unexcused absence rate",
    "tardy_rate_recent": "Recent tardy rate",
    "mean_latest_score": "Mean current course numeric score",
    "mean_grade_delta": "Mean snapshot-to-snapshot grade change",
    "failing_ratio": "Share of graded courses currently failing (<60)",
    "avg_missing_assignments": "Average missing assignments per course",
    "prior_year_gpa": "Prior-year incoming GPA",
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


def fetch_features_for_cutoff(
    cur: psycopg.Cursor,
    cutoff_date: date,
    window_days: int,
    max_period_order: int,
) -> dict[str, dict]:
    """Extract strictly observed features up to cutoff_date / max_period_order."""
    cur.execute(
        """
        WITH att_win AS (
          SELECT
            ar.student_id,
            COUNT(*) AS instr_days,
            COUNT(*) FILTER (WHERE ar.status IN ('present', 'tardy'))::float / NULLIF(COUNT(*), 0) AS att_rate,
            COUNT(*) FILTER (WHERE ar.status = 'absent_unexcused')::float / NULLIF(COUNT(*), 0) AS unexcused_rate,
            COUNT(*) FILTER (WHERE ar.status = 'tardy')::float / NULLIF(COUNT(*), 0) AS tardy_rate
          FROM attendance_records ar
          JOIN school_calendar sc
            ON sc.calendar_date = ar.attendance_date
           AND sc.is_instructional = TRUE
          WHERE ar.attendance_date BETWEEN (%s::date - (%s || ' days')::interval)::date AND %s::date
          GROUP BY ar.student_id
        ),
        ranked AS (
          SELECT
            gs.enrollment_id,
            sess.period_order,
            gs.numeric_score::float AS score,
            gs.missing_assignments::float AS missing_assignments,
            LAG(gs.numeric_score::float) OVER (
              PARTITION BY gs.enrollment_id ORDER BY sess.period_order ASC
            ) AS prev_score,
            ROW_NUMBER() OVER (
              PARTITION BY gs.enrollment_id ORDER BY sess.period_order DESC
            ) AS rn_desc,
            COUNT(*) OVER (PARTITION BY gs.enrollment_id) AS snap_cnt
          FROM grade_snapshots gs
          JOIN academic_sessions sess ON sess.session_id = gs.grading_period_id
          WHERE sess.period_order <= %s
        ),
        grade_agg AS (
          SELECT
            e.user_id AS student_id,
            COUNT(r.score) AS graded_courses,
            AVG(r.score) AS mean_score,
            AVG(CASE WHEN r.snap_cnt >= 2 THEN r.score - r.prev_score ELSE NULL END) AS mean_delta,
            COUNT(*) FILTER (WHERE r.score < 60.0)::float / NULLIF(COUNT(r.score), 0) AS failing_ratio,
            COUNT(*) FILTER (WHERE r.score < 60.0)::int AS failing_count,
            COUNT(*) FILTER (WHERE r.snap_cnt >= 2 AND (r.score - r.prev_score) <= -5.0)::int AS declining_count,
            AVG(r.missing_assignments) AS avg_missing
          FROM enrollments e
          LEFT JOIN ranked r
            ON r.enrollment_id = e.enrollment_id
           AND r.rn_desc = 1
          WHERE e.role = 'student'
            AND e.status = 'active'
            AND e.begin_date <= %s::date
          GROUP BY e.user_id
        )
        SELECT
          sp.student_id,
          sp.student_number,
          sp.grade_level,
          sp.prior_year_gpa::float,
          aw.att_rate,
          aw.unexcused_rate,
          aw.tardy_rate,
          COALESCE(aw.instr_days, 0) AS instr_days,
          COALESCE(ga.graded_courses, 0) AS graded_courses,
          ga.mean_score,
          ga.mean_delta,
          ga.failing_ratio,
          COALESCE(ga.failing_count, 0) AS failing_count,
          COALESCE(ga.declining_count, 0) AS declining_count,
          ga.avg_missing
        FROM student_profiles sp
        LEFT JOIN att_win aw ON aw.student_id = sp.student_id
        LEFT JOIN grade_agg ga ON ga.student_id = sp.student_id
        ORDER BY sp.student_number ASC;
        """,
        (cutoff_date, window_days - 1, cutoff_date, max_period_order, cutoff_date),
    )

    records: dict[str, dict] = {}
    for row in cur.fetchall():
        (
            sid,
            snum,
            grade_lvl,
            prior_gpa,
            att_rate,
            unexc_rate,
            tardy_rate,
            instr_days,
            graded_courses,
            mean_score,
            mean_delta,
            failing_ratio,
            failing_count,
            declining_count,
            avg_missing,
        ) = row
        records[sid] = {
            "student_id": sid,
            "student_number": snum,
            "grade_level": grade_lvl,
            "att_rate_recent": att_rate,
            "unexcused_rate_recent": unexc_rate,
            "tardy_rate_recent": tardy_rate,
            "mean_latest_score": mean_score,
            "mean_grade_delta": mean_delta,
            "failing_ratio": failing_ratio,
            "avg_missing_assignments": avg_missing,
            "prior_year_gpa": prior_gpa,
            "instr_days": instr_days,
            "graded_courses": graded_courses,
            "failing_count": failing_count,
            "declining_count": declining_count,
        }
    return records


def fetch_mp3_distress_targets(cur: psycopg.Cursor) -> dict[str, int]:
    """Observed MP3 distress outcome for longitudinal training: >=1 failing at MP3 OR >=2 courses dropping >=5 pts MP2->MP3."""
    cur.execute(
        """
        WITH mp_snaps AS (
          SELECT
            e.user_id AS student_id,
            e.enrollment_id,
            MAX(CASE WHEN gs.grading_period_id = 'MP2-2025' THEN gs.numeric_score::float END) AS mp2,
            MAX(CASE WHEN gs.grading_period_id = 'MP3-2025' THEN gs.numeric_score::float END) AS mp3
          FROM enrollments e
          JOIN grade_snapshots gs ON gs.enrollment_id = e.enrollment_id
          WHERE e.role = 'student' AND e.status = 'active'
          GROUP BY e.user_id, e.enrollment_id
        )
        SELECT
          student_id,
          CASE
            WHEN COUNT(*) FILTER (WHERE mp3 < 60.0) >= 1
              OR COUNT(*) FILTER (WHERE mp2 IS NOT NULL AND mp3 IS NOT NULL AND (mp3 - mp2) <= -5.0) >= 2
            THEN 1
            ELSE 0
          END AS distress_label
        FROM mp_snaps
        WHERE mp3 IS NOT NULL
        GROUP BY student_id;
        """
    )
    return {sid: int(lbl) for (sid, lbl) in cur.fetchall()}


def build_feature_matrix(records: list[dict]) -> np.ndarray:
    rows = []
    for rec in records:
        rows.append([np.nan if rec[f] is None else float(rec[f]) for f in FEATURE_NAMES])
    return np.array(rows, dtype=np.float64)


def format_factor_explanation(code: str, obs: float, contrib: float) -> str:
    direction = "increases risk" if contrib > 0 else "reduces risk"
    label = FACTOR_LABELS[code]
    if code in ("att_rate_recent", "unexcused_rate_recent", "tardy_rate_recent", "failing_ratio"):
        val_str = f"{obs * 100:.1f}%"
    elif code in ("mean_latest_score", "mean_grade_delta"):
        sign = "+" if (code == "mean_grade_delta" and obs > 0) else ""
        val_str = f"{sign}{obs:.2f} pts"
    elif code == "prior_year_gpa":
        val_str = f"{obs:.2f} GPA"
    else:
        val_str = f"{obs:.2f}"
    return f"{label} = {val_str} ({direction}, log-odds {contrib:+.2f})"


def main() -> int:
    load_env_file()
    db_url = os.environ.get("DATABASE_URL", DEFAULT_DB_URL)

    with psycopg.connect(db_url) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT demo_as_of_date()")
            as_of_date = cur.fetchone()[0]

            # 1. Temporal training set: features through MP2 (2025-10-17) predicting MP3 distress
            train_records = fetch_features_for_cutoff(
                cur, cutoff_date=date(2025, 10, 17), window_days=30, max_period_order=2
            )
            mp3_targets = fetch_mp3_distress_targets(cur)

            train_list = []
            y_list = []
            for sid, rec in train_records.items():
                if sid in mp3_targets and rec["graded_courses"] >= 1 and rec["instr_days"] >= 1:
                    train_list.append(rec)
                    y_list.append(mp3_targets[sid])

            X_train = build_feature_matrix(train_list)
            y_train = np.array(y_list, dtype=np.int64)

            logreg_kwargs = {
                "class_weight": "balanced",
                "max_iter": 1000,
                "random_state": 333,
            }
            if "alpha" in inspect.signature(LogisticRegression).parameters:
                logreg_kwargs["alpha"] = 2.0
            else:
                logreg_kwargs["C"] = 0.5

            pipeline = Pipeline(
                [
                    ("imputer", SimpleImputer(strategy="median")),
                    ("scaler", StandardScaler()),
                    ("clf", LogisticRegression(**logreg_kwargs)),
                ]
            )

            cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=333)
            oof_probs = cross_val_predict(
                pipeline, X_train, y_train, cv=cv, method="predict_proba"
            )[:, 1]
            cv_roc_auc = float(roc_auc_score(y_train, oof_probs))
            cv_pr_auc = float(average_precision_score(y_train, oof_probs))

            pipeline.fit(X_train, y_train)
            imputer: SimpleImputer = pipeline.named_steps["imputer"]
            scaler: StandardScaler = pipeline.named_steps["scaler"]
            clf: LogisticRegression = pipeline.named_steps["clf"]
            weights = clf.coef_[0]
            intercept = float(clf.intercept_[0])

            weight_map = {
                name: round(float(w), 4) for name, w in zip(FEATURE_NAMES, weights)
            }
            weight_map["intercept"] = round(intercept, 4)

            # 2. Score all current students as of demo_as_of_date (2025-11-14)
            cur_records_map = fetch_features_for_cutoff(
                cur, cutoff_date=as_of_date, window_days=30, max_period_order=3
            )
            cur_list = list(cur_records_map.values())
            X_cur = build_feature_matrix(cur_list)
            X_cur_imp = imputer.transform(X_cur)
            X_cur_scaled = scaler.transform(X_cur_imp)
            cur_probs = pipeline.predict_proba(X_cur)[:, 1]

            # Embed 6 standardized behavioral indicators into pgvector(6)
            embed_indices = [0, 1, 2, 3, 4, 5]  # att, unexc, tardy, score, delta, failing_ratio

            # Idempotent replace for RUN_ID
            cur.execute("DELETE FROM risk_model_runs WHERE run_id = %s", (RUN_ID,))
            cur.execute(
                """
                INSERT INTO risk_model_runs (
                  run_id, as_of_date, model_version, algorithm, cv_roc_auc, cv_pr_auc, feature_weights
                ) VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb)
                """,
                (
                    RUN_ID,
                    as_of_date,
                    MODEL_VERSION,
                    ALGORITHM,
                    f"{cv_roc_auc:.4f}",
                    f"{cv_pr_auc:.4f}",
                    json.dumps(weight_map),
                ),
            )

            assessment_rows = []
            factor_prep: list[list[tuple[str, float, float, str]]] = []
            flagged_count = 0

            for idx, rec in enumerate(cur_list):
                prob = float(np.clip(cur_probs[idx], 0.0, 1.0))
                att_30d = rec["att_rate_recent"] if rec["att_rate_recent"] is not None else 1.0
                s1_rule = (att_30d < 0.85) and (rec["declining_count"] >= 2)
                multi_fail = rec["failing_count"] >= 2
                is_flagged = bool((prob >= 0.78) or s1_rule or multi_fail)
                if is_flagged:
                    flagged_count += 1

                # Additive log-odds contributions
                contribs = []
                for j, fname in enumerate(FEATURE_NAMES):
                    obs_val = float(X_cur_imp[idx, j])
                    contrib = float(weights[j] * X_cur_scaled[idx, j])
                    contribs.append((fname, obs_val, contrib))

                # Rank by positive risk contribution first, then absolute magnitude
                contribs_sorted = sorted(
                    contribs, key=lambda c: (c[2] > 0, abs(c[2])), reverse=True
                )
                top_factors = contribs_sorted[:5]

                reasons: list[str] = []
                if s1_rule:
                    reasons.append(
                        f"Scenario 1 rule ({att_30d * 100:.1f}% 30d att & {rec['declining_count']} declining)"
                    )
                if multi_fail:
                    reasons.append(f"{rec['failing_count']} failing courses")
                if prob >= 0.78:
                    reasons.append(f"ML risk score {prob:.2f}")
                if not reasons:
                    top_pos = [
                        f"{FACTOR_LABELS[f]} ({v:.2f})"
                        for (f, v, c) in top_factors
                        if c > 0.1
                    ][:2]
                    reasons.append(
                        "Low risk"
                        if not top_pos
                        else f"Moderate drivers: {', '.join(top_pos)}"
                    )

                vec_vals = [float(X_cur_scaled[idx, j]) for j in embed_indices]
                vec_str = "[" + ",".join(f"{v:.5f}" for v in vec_vals) + "]"

                assessment_rows.append(
                    (
                        RUN_ID,
                        rec["student_id"],
                        f"{prob:.4f}",
                        is_flagged,
                        "; ".join(reasons),
                        vec_str,
                    )
                )
                factor_prep.append(
                    [
                        (
                            fname,
                            round(obs_val, 4),
                            round(contrib, 4),
                            format_factor_explanation(fname, obs_val, contrib),
                        )
                        for (fname, obs_val, contrib) in top_factors
                    ]
                )

            cur.executemany(
                """
                INSERT INTO student_risk_assessments (
                  run_id, student_id, risk_score, is_flagged, flag_reason_summary, behavior_embedding
                ) VALUES (%s, %s, %s, %s, %s, %s::vector)
                """,
                assessment_rows,
            )

            cur.execute(
                """
                SELECT student_id, assessment_id
                FROM student_risk_assessments
                WHERE run_id = %s
                """,
                (RUN_ID,),
            )
            aid_by_sid = {sid: aid for (sid, aid) in cur.fetchall()}

            all_factor_rows = []
            for idx, rec in enumerate(cur_list):
                aid = aid_by_sid[rec["student_id"]]
                for fname, obs_val, contrib, expl in factor_prep[idx]:
                    all_factor_rows.append(
                        (aid, fname, f"{obs_val:.4f}", f"{contrib:.4f}", expl)
                    )

            with cur.copy(
                "COPY student_risk_factors (assessment_id, factor_code, observed_value, contribution_score, explanation) FROM STDIN"
            ) as copy:
                for row in all_factor_rows:
                    copy.write_row(row)

            cur.execute("ANALYZE;")

        conn.commit()

    print(
        f"Risk scoring completed (run_id={RUN_ID}): "
        f"5-fold CV ROC-AUC={cv_roc_auc:.4f}, PR-AUC={cv_pr_auc:.4f}, "
        f"scored={len(cur_list)}, flagged={flagged_count}."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
