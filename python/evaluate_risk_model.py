#!/usr/bin/env python3
"""
Evaluates the early-warning risk scoring model (CV metrics, feature weights,
flagged student breakdown, and post-hoc diagnostic comparison against offline
synthetic latent truth in python/output/latent_eval_truth.json).
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import numpy as np
import psycopg

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_URL = "postgresql://k12_admin:k12_admin_pass@localhost:5432/k12_records"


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


def main() -> int:
    load_env_file()
    db_url = os.environ.get("DATABASE_URL", DEFAULT_DB_URL)

    with psycopg.connect(db_url) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT run_id, as_of_date, model_version, algorithm, cv_roc_auc, cv_pr_auc, feature_weights
                FROM risk_model_runs
                ORDER BY created_at DESC
                LIMIT 1
                """
            )
            run_row = cur.fetchone()
            if not run_row:
                print("No risk_model_runs found. Run python/run_risk_scoring.py first.", file=sys.stderr)
                return 1

            run_id, as_of_date, model_ver, algo, roc_auc, pr_auc, weights = run_row

            cur.execute(
                """
                SELECT
                  sra.student_id,
                  sp.student_number,
                  sra.risk_score::float,
                  sra.is_flagged,
                  sra.flag_reason_summary,
                  att.attendance_rate_30d::float,
                  COALESCE(gt.declining_cnt, 0) AS declining_cnt,
                  COALESCE(gt.failing_cnt, 0) AS failing_cnt
                FROM student_risk_assessments sra
                JOIN student_profiles sp ON sp.student_id = sra.student_id
                JOIN v_student_attendance_summary att ON att.student_id = sra.student_id
                LEFT JOIN (
                  SELECT
                    student_id,
                    COUNT(*) FILTER (WHERE is_declining) AS declining_cnt,
                    COUNT(*) FILTER (WHERE latest_score < 60.0) AS failing_cnt
                  FROM v_active_enrollment_grade_trends
                  GROUP BY student_id
                ) gt ON gt.student_id = sra.student_id
                WHERE sra.run_id = %s
                ORDER BY sra.risk_score DESC, sp.student_number ASC
                """,
                (run_id,),
            )
            rows = cur.fetchall()

    scores = np.array([r[2] for r in rows], dtype=float)
    flagged = [r for r in rows if r[3]]
    att_30d = np.array([r[5] if r[5] is not None else 1.0 for r in rows], dtype=float)

    print("=== Early-Warning Risk Model Evaluation ===")
    print(f"Run ID          : {run_id}")
    print(f"As-Of Date      : {as_of_date}")
    print(f"Model Version   : {model_ver} ({algo})")
    print(f"5-Fold CV ROC   : {float(roc_auc):.4f} (temporal split: MP1/MP2 -> MP3 distress)")
    print(f"5-Fold CV PR-AUC: {float(pr_auc):.4f}")
    print(f"Total Scored    : {len(rows)}")
    print(f"Flagged Students: {len(flagged)} ({len(flagged) / len(rows) * 100:.1f}%)")
    print(f"Mean Risk Score : {scores.mean():.4f} (median {np.median(scores):.4f})")
    print("\nStandardized Feature Weights (Log-Odds):")
    for k, v in sorted(weights.items(), key=lambda kv: abs(kv[1]), reverse=True):
        print(f"  {k:<26s}: {v:+.4f}")

    # Post-hoc check against offline synthetic truth (never used during training/scoring)
    truth_file = ROOT_DIR / "python" / "output" / "latent_eval_truth.json"
    if truth_file.exists():
        truth_data = json.loads(truth_file.read_text(encoding="utf-8"))
        truth_by_sid = {s["student_id"]: s for s in truth_data["students"]}
        z_vals = []
        r_vals = []
        slump_flagged = 0
        slump_total = 0
        for r in rows:
            t = truth_by_sid.get(r[0])
            if not t:
                continue
            if t.get("latent_factor_z") is not None:
                z_vals.append(float(t["latent_factor_z"]))
                r_vals.append(r[2])
            if t.get("is_slump_cohort"):
                slump_total += 1
                if r[3]:
                    slump_flagged += 1
        corr_z = float(np.corrcoef(z_vals, r_vals)[0, 1]) if z_vals else float("nan")
        print("\n=== Post-Hoc Synthetic Diagnostic (Offline Evaluation Only) ===")
        print(f"Pearson corr(latent_factor_z, observed_risk_score): {corr_z:+.4f}")
        print(
            f"Mid-semester slump cohort recall by flagged alert : "
            f"{slump_flagged}/{slump_total} ({slump_flagged / max(1, slump_total) * 100:.1f}%)"
        )

    print("\nTop 8 Highest-Risk Students:")
    for r in rows[:8]:
        print(
            f"  {r[1]:<12s} | score={r[2]:.4f} | flagged={str(r[3]):<5s} | "
            f"att30d={r[5]*100:5.1f}% | decl={r[6]} | fail={r[7]} | {r[4]}"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
