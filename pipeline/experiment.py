"""Frozen causal experiment: Jan-Sep fit, Oct selection, Nov calibration, sealed Dec holdout."""

from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from pipeline.constants import (
    CORE_STATION_IDS,
    DEFAULT_PUBLICATION_DELAY_MIN,
    POLICY_VERSION,
)
from pipeline.models import (
    BASE_FEATURE_NAMES,
    SPATIAL_FEATURE_NAMES,
    QuantileXGBModel,
    RidgeControlModel,
    SeriesStore,
    build_asof_feature_row,
    build_training_frame,
    dt_to_hour_idx,
    predict_baseline_a,
    predict_baseline_b,
    predict_baseline_c,
)

IST = timezone(timedelta(hours=5, minutes=30))

# Default scientific action family at 09:00 IST
ACTION_FAMILY = (
    ("pitampura", 11, "site_1434", "INCUMBENT"),
    ("pitampura", 12, "site_1434", "CHANGE_TIME"),
    ("pitampura", 13, "site_1434", "CHANGE_TIME"),
    ("ashok_vihar_mdcsc", 11, "site_1434", "CHANGE_GROUND"),
    ("rohini_s14", 11, "site_1430", "CHANGE_GROUND"),
)


def pinball_loss(y_true: float, y_pred: float, q: float) -> float:
    err = y_true - y_pred
    return max(q * err, (q - 1.0) * err)


def month_dates(year: int, month: int) -> list[str]:
    cur = datetime(year, month, 1, tzinfo=IST)
    out: list[str] = []
    while cur.month == month:
        out.append(cur.strftime("%Y-%m-%d"))
        cur += timedelta(days=1)
    return out


def predict_all_methods_for_morning(
    store: SeriesStore,
    date_str: str,
    station_to_idx: dict[str, int],
    neighbor_map: dict[str, list[dict[str, Any]]],
    ridge_model: RidgeControlModel,
    model_d: QuantileXGBModel,
    model_e: QuantileXGBModel,
    delay_min: int = DEFAULT_PUBLICATION_DELAY_MIN,
) -> dict[str, Any]:
    """Produce strictly as-of 09:00 IST predictions and truth labels for one morning."""
    issue_dt = datetime.fromisoformat(f"{date_str}T09:00:00+05:30")
    issue_h = dt_to_hour_idx(issue_dt)

    preds_by_mh: dict[tuple[str, int], dict[str, Any]] = {}
    unique_mhs = sorted({(sid, hr) for _, hr, sid, _ in ACTION_FAMILY})

    for sid, hr in unique_mhs:
        target_dt = issue_dt.replace(hour=hr)
        target_h = dt_to_hour_idx(target_dt)
        y_true = store.get_value(sid, target_h)
        latest = store.get_latest_asof(sid, issue_h, delay_min=delay_min)

        if latest is None:
            preds_by_mh[(sid, hr)] = {
                "supported": False,
                "y_true": y_true,
                "latest_val": None,
                "age_min": None,
            }
            continue

        latest_h, latest_val, age_min, _ = latest
        feats, _, _, deps = build_asof_feature_row(
            store,
            sid,
            issue_h,
            target_h,
            station_to_idx,
            neighbor_map=neighbor_map,
            delay_min=delay_min,
        )
        pred_a = predict_baseline_a(latest_val)
        pred_b, b_fb = predict_baseline_b(store, sid, issue_h, target_h, latest_val, delay_min)
        pred_c, c_fb = predict_baseline_c(
            store, sid, issue_h, target_h, latest_h, latest_val, delay_min
        )
        pred_r = ridge_model.predict(feats, latest_val)
        d_q10, d_q50, d_q90, d_cross = model_d.predict(feats, latest_val)
        e_q10, e_q50, e_q90, e_cross = model_e.predict(feats, latest_val)

        preds_by_mh[(sid, hr)] = {
            "supported": True,
            "y_true": y_true,
            "latest_val": latest_val,
            "age_min": age_min,
            "deps_d": [sid],
            "deps_e": deps,
            "A": pred_a,
            "B": pred_b,
            "B_fallback": b_fb,
            "C": pred_c,
            "C_fallback": c_fb,
            "R": pred_r,
            "D": d_q50,
            "D_q10": d_q10,
            "D_q50": d_q50,
            "D_q90": d_q90,
            "D_crossed": d_cross,
            "E": e_q50,
            "E_q10": e_q10,
            "E_q50": e_q50,
            "E_q90": e_q90,
            "E_crossed": e_cross,
        }

    # Check common scorability: incumbent + all unique monitor-hours have both obs & truth
    inc_mh = ("site_1434", 11)
    inc_ok = (
        preds_by_mh[inc_mh]["supported"] and preds_by_mh[inc_mh]["y_true"] is not None
    )
    all_supported = all(preds_by_mh[mh]["supported"] for mh in unique_mhs)
    all_truth = all(preds_by_mh[mh]["y_true"] is not None for mh in unique_mhs)

    drop_reason = None
    if not all_truth:
        drop_reason = "missing_future_truth"
    elif not inc_ok or not all_supported:
        drop_reason = "missing_or_stale_input"

    return {
        "date": date_str,
        "weekday": issue_dt.weekday(),
        "scorable": bool(all_supported and all_truth),
        "dropReason": drop_reason,
        "mhs": preds_by_mh,
    }


def score_policy_on_days(
    days: list[dict[str, Any]],
    method_key: str,
    threshold_t: float | None = None,
    margin: float = 0.0,
    high_conc_cutoff: float = 200.0,
) -> dict[str, Any]:
    """Score a forecasting/decision method on identical common scorable mornings."""
    expected = len(days)
    scorable_days = [d for d in days if d["scorable"]]
    drop_counts: dict[str, int] = {}
    for d in days:
        if not d["scorable"] and d["dropReason"]:
            drop_counts[d["dropReason"]] = drop_counts.get(d["dropReason"], 0) + 1

    regrets: list[float] = []
    unchanged_regrets: list[float] = []
    daily_records: list[dict[str, Any]] = []
    switches = 0
    harmful_switches = 0
    missed_useful = 0
    no_decision = 0
    wins = 0
    ties = 0
    losses = 0

    abs_errors: list[float] = []
    high_conc_errors: list[float] = []
    pinball_10: list[float] = []
    pinball_50: list[float] = []
    pinball_90: list[float] = []
    covered_80: list[bool] = []
    band_widths: list[float] = []
    crossed_count = 0
    total_q_preds = 0
    fallback_count = 0

    for d in scorable_days:
        mhs = d["mhs"]
        inc_mh = ("site_1434", 11)
        inc_true = mhs[inc_mh]["y_true"]
        inc_pred = mhs[inc_mh][method_key] if method_key != "unchanged" else 0.0

        # Distinct monitor-hours in the action family
        distinct_actions = [
            ("pitampura", 12, "site_1434"),
            ("pitampura", 13, "site_1434"),
            ("rohini_s14", 11, "site_1430"),
        ]
        all_true_vals = [inc_true] + [mhs[(sid, hr)]["y_true"] for _, hr, sid in distinct_actions]
        oracle_best_true = min(all_true_vals)
        unchanged_regret = inc_true - oracle_best_true
        unchanged_regrets.append(unchanged_regret)

        if method_key == "unchanged":
            chosen_venue, chosen_hr, chosen_sid = "pitampura", 11, "site_1434"
            chosen_true = inc_true
            realised_gain = 0.0
            no_decision += 1
        else:
            # Find best challenger using tie-breaker: pitampura@12, pitampura@13, rohini_s14@11
            best_cand = None
            best_gain = -1e18
            for vid, hr, sid in distinct_actions:
                pred_val = mhs[(sid, hr)][method_key]
                gain = inc_pred - pred_val
                if gain > best_gain + 1e-9:
                    best_gain = gain
                    best_cand = (vid, hr, sid, pred_val)

            if threshold_t is not None:
                # Calibrated policy: require best_gain > T + margin
                if best_cand is not None and best_gain > (threshold_t + margin):
                    chosen_venue, chosen_hr, chosen_sid, _ = best_cand
                    switches += 1
                else:
                    chosen_venue, chosen_hr, chosen_sid = "pitampura", 11, "site_1434"
                    no_decision += 1
            else:
                # Raw argmin policy: switch only if strictly positive gain over incumbent
                if best_cand is not None and best_gain > 0.0:
                    chosen_venue, chosen_hr, chosen_sid, _ = best_cand
                    switches += 1
                else:
                    chosen_venue, chosen_hr, chosen_sid = "pitampura", 11, "site_1434"
                    no_decision += 1

            chosen_true = mhs[(chosen_sid, chosen_hr)]["y_true"]
            realised_gain = inc_true - chosen_true
            if chosen_venue != "pitampura" or chosen_hr != 11:
                if realised_gain > 0.0:
                    wins += 1
                elif realised_gain < 0.0:
                    losses += 1
                    harmful_switches += 1
                else:
                    ties += 1
            else:
                ties += 1
                if (inc_true - oracle_best_true) > 5.0:
                    missed_useful += 1

            # Point and quantile errors across all 4 unique monitor-hours
            for mh in [("site_1434", 11), ("site_1434", 12), ("site_1434", 13), ("site_1430", 11)]:
                rec = mhs[mh]
                yt = rec["y_true"]
                yp = rec[method_key]
                abs_errors.append(abs(yt - yp))
                if yt >= high_conc_cutoff:
                    high_conc_errors.append(abs(yt - yp))
                if method_key in ("B", "C") and rec.get(f"{method_key}_fallback"):
                    fallback_count += 1
                if method_key in ("D", "E"):
                    q10 = rec[f"{method_key}_q10"]
                    q50 = rec[f"{method_key}_q50"]
                    q90 = rec[f"{method_key}_q90"]
                    pinball_10.append(pinball_loss(yt, q10, 0.10))
                    pinball_50.append(pinball_loss(yt, q50, 0.50))
                    pinball_90.append(pinball_loss(yt, q90, 0.90))
                    covered_80.append(q10 <= yt <= q90)
                    band_widths.append(q90 - q10)
                    total_q_preds += 1
                    if rec[f"{method_key}_crossed"]:
                        crossed_count += 1

        regret = chosen_true - oracle_best_true
        regrets.append(regret)
        daily_records.append(
            {
                "date": d["date"],
                "chosenOption": f"{chosen_venue}@{chosen_hr}",
                "chosenTrueUgm3": round(chosen_true, 2),
                "incumbentTrueUgm3": round(inc_true, 2),
                "oracleTrueUgm3": round(oracle_best_true, 2),
                "regretUgm3": round(regret, 2),
                "unchangedRegretUgm3": round(unchanged_regret, 2),
                "realisedGainUgm3": round(realised_gain, 2),
            }
        )

    n_scorable = len(scorable_days)
    return {
        "method": method_key,
        "calibrated": threshold_t is not None,
        "thresholdT": round(threshold_t, 4) if threshold_t is not None else None,
        "marginUgm3": margin,
        "expectedDays": expected,
        "scorableDays": n_scorable,
        "dropReasons": drop_counts,
        "noDecisionCount": no_decision,
        "switches": switches,
        "harmfulSwitches": harmful_switches,
        "missedUsefulChanges": missed_useful,
        "wins": wins,
        "ties": ties,
        "losses": losses,
        "meanRegretUgm3": round(float(np.mean(regrets)), 3) if regrets else None,
        "medianRegretUgm3": round(float(np.median(regrets)), 3) if regrets else None,
        "p90RegretUgm3": round(float(np.percentile(regrets, 90)), 3) if regrets else None,
        "unchangedMeanRegretUgm3": round(float(np.mean(unchanged_regrets)), 3)
        if unchanged_regrets
        else None,
        "pm25MaeUgm3": round(float(np.mean(abs_errors)), 3) if abs_errors else None,
        "highConcMaeUgm3": round(float(np.mean(high_conc_errors)), 3)
        if high_conc_errors
        else None,
        "highConcCount": len(high_conc_errors),
        "pinballQ10": round(float(np.mean(pinball_10)), 3) if pinball_10 else None,
        "pinballQ50": round(float(np.mean(pinball_50)), 3) if pinball_50 else None,
        "pinballQ90": round(float(np.mean(pinball_90)), 3) if pinball_90 else None,
        "empirical80CoveragePct": round(100.0 * float(np.mean(covered_80)), 2)
        if covered_80
        else None,
        "mean80BandWidthUgm3": round(float(np.mean(band_widths)), 2) if band_widths else None,
        "preRepairCrossings": crossed_count if total_q_preds else None,
        "fallbackCount": fallback_count if method_key in ("B", "C") else None,
        "dailyRecords": daily_records,
    }


def calibrate_november_threshold(
    nov_days: list[dict[str, Any]],
    method_key: str,
) -> dict[str, Any]:
    """Compute conservative conformal-inspired threshold T from November mornings."""
    scorable = [d for d in nov_days if d["scorable"]]
    scores: list[float] = []
    daily_overstatements: list[dict[str, Any]] = []

    distinct_actions = [
        ("pitampura", 12, "site_1434"),
        ("pitampura", 13, "site_1434"),
        ("rohini_s14", 11, "site_1430"),
    ]
    for d in scorable:
        mhs = d["mhs"]
        inc_mh = ("site_1434", 11)
        inc_pred = mhs[inc_mh][method_key]
        inc_true = mhs[inc_mh]["y_true"]

        diffs: list[float] = []
        for _, hr, sid in distinct_actions:
            g_j = inc_pred - mhs[(sid, hr)][method_key]
            d_j = inc_true - mhs[(sid, hr)]["y_true"]
            diffs.append(g_j - d_j)
        s_i = max(diffs)
        scores.append(s_i)
        daily_overstatements.append({"date": d["date"], "maxOverstatement": round(s_i, 3)})

    n = len(scores)
    k = math.ceil(0.90 * (n + 1)) if n > 0 else 1
    if n < 20 or k > n:
        threshold_t = None
    else:
        sorted_scores = sorted(scores)
        threshold_t = max(0.0, float(sorted_scores[k - 1]))

    return {
        "method": method_key,
        "nScorableNovDays": n,
        "rankK": k,
        "thresholdT": round(threshold_t, 4) if threshold_t is not None else None,
        "withheld": threshold_t is None,
        "dailyMaxOverstatements": daily_overstatements,
    }


def run_experiment(repo_root: Path) -> dict[str, Any]:
    processed_dir = repo_root / "data" / "processed"
    eval_dir = repo_root / "data" / "eval"
    eval_dir.mkdir(parents=True, exist_ok=True)

    df = pd.read_parquet(processed_dir / "pm25_2024_clean.parquet")
    crosswalk = json.loads((processed_dir / "station_mapping.json").read_text(encoding="utf-8"))
    neighbor_map = crosswalk["stationNeighborsTop3"]
    station_to_idx = {sid: idx for idx, sid in enumerate(CORE_STATION_IDS)}

    store = SeriesStore(df)

    # 1. Fit on Jan-Sep 2024 (strict cutoff)
    train_sep_df = build_training_frame(
        store, "2024-01-01", "2024-09-30", station_to_idx, neighbor_map
    )
    high_conc_cutoff = float(np.percentile(train_sep_df["y_true"].to_numpy(), 75))

    ridge_sep = RidgeControlModel.fit(train_sep_df, alpha=10.0)
    model_d_sep = QuantileXGBModel.fit(train_sep_df, BASE_FEATURE_NAMES, "D")
    model_e_sep = QuantileXGBModel.fit(
        train_sep_df, BASE_FEATURE_NAMES + SPATIAL_FEATURE_NAMES, "E"
    )

    # 2. Evaluate on October 2024 (09:00 IST) for frozen selection
    oct_days = [
        predict_all_methods_for_morning(
            store, d, station_to_idx, neighbor_map, ridge_sep, model_d_sep, model_e_sep
        )
        for d in month_dates(2024, 10)
    ]

    oct_scores = {
        m: score_policy_on_days(oct_days, m, threshold_t=None, high_conc_cutoff=high_conc_cutoff)
        for m in ("unchanged", "A", "B", "C", "R", "D", "E")
    }

    # Select strongest simple rule among A, B, C, R
    simple_order = {"A": 0, "B": 1, "C": 2, "R": 3}
    simple_candidates = sorted(
        ("A", "B", "C", "R"),
        key=lambda m: (
            oct_scores[m]["meanRegretUgm3"] if oct_scores[m]["meanRegretUgm3"] is not None else 1e9,
            -oct_scores[m]["scorableDays"],
            simple_order[m],
        ),
    )
    strongest_simple = simple_candidates[0]
    simple_score = oct_scores[strongest_simple]

    # Compare D vs E on October ungated mean regret (prefer D on ties)
    d_sc = oct_scores["D"]
    e_sc = oct_scores["E"]
    ml_candidate = "D"
    if (
        e_sc["meanRegretUgm3"] is not None
        and d_sc["meanRegretUgm3"] is not None
        and e_sc["meanRegretUgm3"] < d_sc["meanRegretUgm3"] - 1e-6
        and e_sc["scorableDays"] >= d_sc["scorableDays"]
        and e_sc["harmfulSwitches"] <= d_sc["harmfulSwitches"]
    ):
        ml_candidate = "E"

    ml_score = oct_scores[ml_candidate]
    promote_ml = (
        ml_score["scorableDays"] >= 20
        and ml_score["meanRegretUgm3"] is not None
        and simple_score["meanRegretUgm3"] is not None
        and ml_score["meanRegretUgm3"] < simple_score["meanRegretUgm3"]
        and ml_score["scorableDays"] >= simple_score["scorableDays"]
        and ml_score["harmfulSwitches"] <= simple_score["harmfulSwitches"]
    )
    selected_method = ml_candidate if promote_ml else strongest_simple

    # 3. Predeclared refit on Jan-Oct 2024 with exact frozen specification (zero tuning)
    train_oct_df = build_training_frame(
        store, "2024-01-01", "2024-10-31", station_to_idx, neighbor_map
    )
    ridge_oct = RidgeControlModel.fit(train_oct_df, alpha=10.0)
    model_d_oct = QuantileXGBModel.fit(train_oct_df, BASE_FEATURE_NAMES, "D")
    model_e_oct = QuantileXGBModel.fit(
        train_oct_df, BASE_FEATURE_NAMES + SPATIAL_FEATURE_NAMES, "E"
    )

    # 4. November 2024 Calibration
    nov_days = [
        predict_all_methods_for_morning(
            store, d, station_to_idx, neighbor_map, ridge_oct, model_d_oct, model_e_oct
        )
        for d in month_dates(2024, 11)
    ]
    nov_calibration = calibrate_november_threshold(nov_days, selected_method)
    calibrated_t = nov_calibration["thresholdT"]

    # 5. Sealed December 2024 Holdout (RUN ONCE on frozen spec)
    dec_days_60m = [
        predict_all_methods_for_morning(
            store,
            d,
            station_to_idx,
            neighbor_map,
            ridge_oct,
            model_d_oct,
            model_e_oct,
            delay_min=60,
        )
        for d in month_dates(2024, 12)
    ]
    dec_days_0m = [
        predict_all_methods_for_morning(
            store,
            d,
            station_to_idx,
            neighbor_map,
            ridge_oct,
            model_d_oct,
            model_e_oct,
            delay_min=0,
        )
        for d in month_dates(2024, 12)
    ]
    dec_days_120m = [
        predict_all_methods_for_morning(
            store,
            d,
            station_to_idx,
            neighbor_map,
            ridge_oct,
            model_d_oct,
            model_e_oct,
            delay_min=120,
        )
        for d in month_dates(2024, 12)
    ]

    dec_results = {
        "unchanged": score_policy_on_days(dec_days_60m, "unchanged", high_conc_cutoff=high_conc_cutoff),
        "A": score_policy_on_days(dec_days_60m, "A", high_conc_cutoff=high_conc_cutoff),
        "B": score_policy_on_days(dec_days_60m, "B", high_conc_cutoff=high_conc_cutoff),
        "C": score_policy_on_days(dec_days_60m, "C", high_conc_cutoff=high_conc_cutoff),
        "R": score_policy_on_days(dec_days_60m, "R", high_conc_cutoff=high_conc_cutoff),
        "D_raw": score_policy_on_days(dec_days_60m, "D", high_conc_cutoff=high_conc_cutoff),
        "E_raw": score_policy_on_days(dec_days_60m, "E", high_conc_cutoff=high_conc_cutoff),
        "selected_raw": score_policy_on_days(
            dec_days_60m, selected_method, high_conc_cutoff=high_conc_cutoff
        ),
        "selected_calibrated_margin5": score_policy_on_days(
            dec_days_60m,
            selected_method,
            threshold_t=calibrated_t,
            margin=5.0,
            high_conc_cutoff=high_conc_cutoff,
        ),
        "selected_calibrated_margin0": score_policy_on_days(
            dec_days_60m,
            selected_method,
            threshold_t=calibrated_t,
            margin=0.0,
            high_conc_cutoff=high_conc_cutoff,
        ),
        "selected_calibrated_margin10": score_policy_on_days(
            dec_days_60m,
            selected_method,
            threshold_t=calibrated_t,
            margin=10.0,
            high_conc_cutoff=high_conc_cutoff,
        ),
    }

    # Delay sensitivity (0m vs 60m vs 120m)
    delay_sensitivity = {
        "delay_0m": score_policy_on_days(
            dec_days_0m,
            selected_method,
            threshold_t=calibrated_t,
            margin=5.0,
            high_conc_cutoff=high_conc_cutoff,
        ),
        "delay_60m_primary": dec_results["selected_calibrated_margin5"],
        "delay_120m": score_policy_on_days(
            dec_days_120m,
            selected_method,
            threshold_t=calibrated_t,
            margin=5.0,
            high_conc_cutoff=high_conc_cutoff,
        ),
    }

    # Operational DDA mask reporting on December (Mon excluded for Pitampura & Rohini -> incumbent infeasible; Wed excluded for Ashok Vihar)
    dec_op_all_open = [d for d in dec_days_60m if d["weekday"] not in (0, 2)]
    dec_op_pitampura_open = [d for d in dec_days_60m if d["weekday"] != 0]
    operational_mask_summary = {
        "totalDecemberDays": len(dec_days_60m),
        "daysPitampuraAndRohiniOpenNotMon": len(dec_op_pitampura_open),
        "daysAllThreeOpenNotMonOrWed": len(dec_op_all_open),
        "scorableAllThreeOpenDays": sum(1 for d in dec_op_all_open if d["scorable"]),
        "scorablePitampuraOpenDays": sum(1 for d in dec_op_pitampura_open if d["scorable"]),
        "calibratedOnPitampuraOpenDays": score_policy_on_days(
            dec_op_pitampura_open,
            selected_method,
            threshold_t=calibrated_t,
            margin=5.0,
            high_conc_cutoff=high_conc_cutoff,
        ),
    }

    # Hash frozen configuration for reproducibility
    spec_payload = {
        "policyVersion": POLICY_VERSION,
        "trainRangeSep": "2024-01-01..2024-09-30",
        "octSelection": "2024-10-01..2024-10-31",
        "refitRangeOct": "2024-01-01..2024-10-31",
        "novCalibration": "2024-11-01..2024-11-30",
        "decHoldout": "2024-12-01..2024-12-31",
        "selectedMethod": selected_method,
        "strongestSimpleRule": strongest_simple,
        "thresholdT": calibrated_t,
        "practicalMargin": 5.0,
        "highConcCutoffTrain75Pct": round(high_conc_cutoff, 3),
    }
    spec_hash = hashlib.sha256(json.dumps(spec_payload, sort_keys=True).encode()).hexdigest()

    full_eval = {
        "schemaVersion": "1.0.0",
        "specHash": spec_hash,
        "spec": spec_payload,
        "trainRowsJanSep": int(len(train_sep_df)),
        "trainRowsJanOct": int(len(train_oct_df)),
        "octoberSelection": {
            "strongestSimpleRule": strongest_simple,
            "mlCandidate": ml_candidate,
            "mlPromoted": promote_ml,
            "selectedMethod": selected_method,
            "scores": {
                k: {kk: vv for kk, vv in v.items() if kk != "dailyRecords"}
                for k, v in oct_scores.items()
            },
        },
        "novemberCalibration": nov_calibration,
        "decemberHoldout": dec_results,
        "delaySensitivity": {
            k: {kk: vv for kk, vv in v.items() if kk != "dailyRecords"}
            for k, v in delay_sensitivity.items()
        },
        "operationalMaskSummary": {
            **{k: v for k, v in operational_mask_summary.items() if k != "calibratedOnPitampuraOpenDays"},
            "calibratedOnPitampuraOpenDays": {
                kk: vv
                for kk, vv in operational_mask_summary["calibratedOnPitampuraOpenDays"].items()
                if kk != "dailyRecords"
            },
        },
    }

    first_run_path = eval_dir / "december_holdout_first_run.json"
    if not first_run_path.exists():
        first_run_path.write_text(json.dumps(full_eval, indent=2) + "\n", encoding="utf-8")

    # Compact summary for UI / API / Evaluation endpoint (without bloating dailyRecords for unused baselines)
    summary_out = {
        "schemaVersion": "1.0.0",
        "specHash": spec_hash,
        "spec": spec_payload,
        "octoberSelection": full_eval["octoberSelection"],
        "novemberCalibration": {
            k: v for k, v in nov_calibration.items() if k != "dailyMaxOverstatements"
        },
        "decemberHoldout": {
            k: {kk: vv for kk, vv in v.items() if kk != "dailyRecords"}
            for k, v in dec_results.items()
        },
        "decemberDailyComparison": {
            "selectedCalibrated": dec_results["selected_calibrated_margin5"]["dailyRecords"],
            "strongestSimple": dec_results[strongest_simple]["dailyRecords"],
        },
        "delaySensitivity": full_eval["delaySensitivity"],
        "operationalMaskSummary": full_eval["operationalMaskSummary"],
    }
    (eval_dir / "summary.json").write_text(json.dumps(summary_out, indent=2) + "\n", encoding="utf-8")
    return full_eval


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    res = run_experiment(root)
    print("Spec hash:", res["specHash"])
    print("October strongest simple:", res["octoberSelection"]["strongestSimpleRule"])
    print("October ML candidate:", res["octoberSelection"]["mlCandidate"], "promoted:", res["octoberSelection"]["mlPromoted"])
    print("Selected method:", res["spec"]["selectedMethod"])
    print("November calibration:", res["novemberCalibration"]["nScorableNovDays"], "days, k=", res["novemberCalibration"]["rankK"], "T=", res["novemberCalibration"]["thresholdT"])
    for k in ("unchanged", "A", "B", "C", "R", "D_raw", "E_raw", "selected_raw", "selected_calibrated_margin5"):
        sc = res["decemberHoldout"][k]
        print(
            f"Dec [{k:26s}] scorable={sc['scorableDays']}/{sc['expectedDays']} "
            f"meanRegret={sc['meanRegretUgm3']} MAE={sc['pm25MaeUgm3']} "
            f"switches={sc['switches']} harmful={sc['harmfulSwitches']}"
        )
