"""Export strictly separated replay snapshots (no truth) and bounded outcomes."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from pipeline.constants import (
    ALL_PILOT_STATION_IDS,
    CORE_STATION_IDS,
    DEFAULT_PUBLICATION_DELAY_MIN,
    DISTANCE_GATE_KM,
    FRESHNESS_GATE_MIN,
    MAPPING_VERSION,
    POLICY_VERSION,
    SCHEMA_VERSION,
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
    hour_idx_to_dt,
    predict_baseline_a,
    predict_baseline_b,
    predict_baseline_c,
)

IST = timezone(timedelta(hours=5, minutes=30))
ATTRIBUTION = (
    "Data: India Air Quality Database (Patnaik 2026, XKDR Forum, DOI 10.5281/zenodo.24869180, CC BY 4.0) "
    "& CPCB CAAQM. Venue references: Delhi Development Authority (dated rules, not live bookings)."
)


def make_snapshot_id(date_str: str) -> str:
    return f"delhi-{date_str}-0900ist"


def export_all_snapshots(repo_root: Path) -> dict[str, Any]:
    processed_dir = repo_root / "data" / "processed"
    eval_dir = repo_root / "data" / "eval"
    snap_dir = repo_root / "data" / "snapshots"
    outcome_dir = repo_root / "data" / "outcomes"
    snap_dir.mkdir(parents=True, exist_ok=True)
    outcome_dir.mkdir(parents=True, exist_ok=True)

    manifest = json.loads((processed_dir / "source_manifest.json").read_text(encoding="utf-8"))
    crosswalk = json.loads((processed_dir / "station_mapping.json").read_text(encoding="utf-8"))
    eval_summary = json.loads((eval_dir / "summary.json").read_text(encoding="utf-8"))

    selected_method = str(eval_summary["spec"]["selectedMethod"])
    threshold_t = eval_summary["spec"]["thresholdT"]
    if threshold_t is None:
        threshold_t = 0.0
    margin_ugm3 = float(eval_summary["spec"]["practicalMargin"])
    model_version = f"{selected_method}-2024-refit-oct"
    source_digest = hashlib.sha256(
        json.dumps(manifest["apiMeta"], sort_keys=True).encode()
    ).hexdigest()[:16]

    df = pd.read_parquet(processed_dir / "pm25_2024_clean.parquet")
    store = SeriesStore(df)
    neighbor_map = crosswalk["stationNeighborsTop3"]
    station_to_idx = {sid: idx for idx, sid in enumerate(CORE_STATION_IDS)}

    # Fit exact frozen models: Jan-Sep for Oct illustrative date, Jan-Oct for Nov/Dec dates
    train_sep = build_training_frame(
        store, "2024-01-01", "2024-09-30", station_to_idx, neighbor_map
    )
    ridge_sep = RidgeControlModel.fit(train_sep, alpha=10.0)
    d_sep = QuantileXGBModel.fit(train_sep, BASE_FEATURE_NAMES, "D")
    e_sep = QuantileXGBModel.fit(train_sep, BASE_FEATURE_NAMES + SPATIAL_FEATURE_NAMES, "E")

    train_oct = build_training_frame(
        store, "2024-01-01", "2024-10-31", station_to_idx, neighbor_map
    )
    ridge_oct = RidgeControlModel.fit(train_oct, alpha=10.0)
    d_oct = QuantileXGBModel.fit(train_oct, BASE_FEATURE_NAMES, "D")
    e_oct = QuantileXGBModel.fit(train_oct, BASE_FEATURE_NAMES + SPATIAL_FEATURE_NAMES, "E")

    # Dates to export: illustrative Oct Thursday + Nov 2024 + Dec 2024
    target_dates: list[tuple[str, str]] = [("2024-10-17", "DEV_OCT_ILLUSTRATIVE")]
    for m, label in [(11, "CALIBRATION_NOV"), (12, "HOLDOUT_DEC")]:
        cur = datetime(2024, m, 1, tzinfo=IST)
        while cur.month == m:
            target_dates.append((cur.strftime("%Y-%m-%d"), label))
            cur += timedelta(days=1)

    stations_list = [
        {
            "stationId": sid,
            "stationName": meta["stationName"],
            "latitude": meta["latitude"],
            "longitude": meta["longitude"],
            "isCore": bool(meta["isCore"]),
        }
        for sid, meta in crosswalk["pilotStations"].items()
    ]

    index_items: list[dict[str, Any]] = []
    for date_str, split_label in target_dates:
        snapshot_id = make_snapshot_id(date_str)
        issue_dt_ist = datetime.fromisoformat(f"{date_str}T09:00:00+05:30")
        issue_dt_utc = issue_dt_ist.astimezone(timezone.utc)
        issue_h = dt_to_hour_idx(issue_dt_ist)

        use_sep = split_label == "DEV_OCT_ILLUSTRATIVE"
        ridge_m = ridge_sep if use_sep else ridge_oct
        d_m = d_sep if use_sep else d_oct
        e_m = e_sep if use_sep else e_oct

        observations: list[dict[str, Any]] = []
        for sid in ALL_PILOT_STATION_IDS:
            s_meta = crosswalk["pilotStations"][sid]
            latest = store.get_latest_asof(
                sid, issue_h, delay_min=DEFAULT_PUBLICATION_DELAY_MIN, max_age_min=FRESHNESS_GATE_MIN
            )
            if latest is None:
                observations.append(
                    {
                        "stationId": sid,
                        "stationName": s_meta["stationName"],
                        "intervalStart": "",
                        "intervalEnd": "",
                        "availableAt": "",
                        "actuallyReceivedAt": None,
                        "ageMin": None,
                        "valueUgm3": None,
                        "units": "µg/m³",
                        "qa": "MISSING_OR_STALE",
                        "state": "UNAVAILABLE",
                        "eligibleAsOfIssue": False,
                    }
                )
            else:
                lh, lval, age_min, qa_flag = latest
                l_start = hour_idx_to_dt(lh)
                l_end = l_start + timedelta(hours=1)
                avail_at = l_end + timedelta(minutes=DEFAULT_PUBLICATION_DELAY_MIN)
                observations.append(
                    {
                        "stationId": sid,
                        "stationName": s_meta["stationName"],
                        "intervalStart": l_start.isoformat(),
                        "intervalEnd": l_end.isoformat(),
                        "availableAt": avail_at.isoformat(),
                        "actuallyReceivedAt": None,
                        "ageMin": age_min,
                        "valueUgm3": round(lval, 2),
                        "units": "µg/m³",
                        "qa": f"{qa_flag}; simulated_60m_delay",
                        "state": "REPLAY",
                        "eligibleAsOfIssue": True,
                    }
                )

        # Candidates for core decision stations: site_1434, site_1430, site_1420, site_125
        candidates: list[dict[str, Any]] = []
        for sid in CORE_STATION_IDS:
            for slot_hr in (11, 12, 13):
                slot_start_dt = issue_dt_ist.replace(hour=slot_hr)
                slot_end_dt = slot_start_dt + timedelta(hours=1)
                target_h = dt_to_hour_idx(slot_start_dt)
                latest = store.get_latest_asof(
                    sid,
                    issue_h,
                    delay_min=DEFAULT_PUBLICATION_DELAY_MIN,
                    max_age_min=FRESHNESS_GATE_MIN,
                )
                if latest is None:
                    candidates.append(
                        {
                            "stationId": sid,
                            "slotHour": slot_hr,
                            "slotStart": slot_start_dt.isoformat(),
                            "slotEnd": slot_end_dt.isoformat(),
                            "leadHours": None,
                            "pointEstimate": None,
                            "q10": None,
                            "q50": None,
                            "q90": None,
                            "baselineValue": None,
                            "baselineMethod": "C",
                            "selectedMethod": selected_method,
                            "stationDependencies": [sid],
                            "flags": ["MISSING_OR_STALE_INPUT"],
                            "status": "UNAVAILABLE",
                        }
                    )
                    continue

                lh, lval, _, _ = latest
                lead_hours = (target_h + 1) - (lh + 1)
                feats, _, _, deps = build_asof_feature_row(
                    store,
                    sid,
                    issue_h,
                    target_h,
                    station_to_idx,
                    neighbor_map=neighbor_map,
                    delay_min=DEFAULT_PUBLICATION_DELAY_MIN,
                )
                pred_a = predict_baseline_a(lval)
                pred_b, _ = predict_baseline_b(
                    store, sid, issue_h, target_h, lval, DEFAULT_PUBLICATION_DELAY_MIN
                )
                pred_c, c_fb = predict_baseline_c(
                    store, sid, issue_h, target_h, lh, lval, DEFAULT_PUBLICATION_DELAY_MIN
                )
                pred_r = ridge_m.predict(feats, lval)
                dq10, dq50, dq90, _ = d_m.predict(feats, lval)
                eq10, eq50, eq90, _ = e_m.predict(feats, lval)

                # Select point estimate & quantile band for the frozen winner
                method_map = {
                    "A": (pred_a, None, None, None, [sid]),
                    "B": (pred_b, None, None, None, [sid]),
                    "C": (pred_c, None, None, None, [sid]),
                    "R": (pred_r, None, None, None, [sid]),
                    "D": (dq50, dq10, dq50, dq90, [sid]),
                    "E": (eq50, eq10, eq50, eq90, deps),
                }
                pt, q10, q50, q90, active_deps = method_map[selected_method]
                # Keep D's quantile band visible as informative range if a simple baseline won selection
                if q10 is None:
                    q10, q50, q90 = dq10, dq50, dq90

                flags: list[str] = ["REPLAY_AS_OF_0900IST"]
                if selected_method == "C" and c_fb:
                    flags.append("BASELINE_C_FALLBACK_TO_A")

                candidates.append(
                    {
                        "stationId": sid,
                        "slotHour": slot_hr,
                        "slotStart": slot_start_dt.isoformat(),
                        "slotEnd": slot_end_dt.isoformat(),
                        "leadHours": int(lead_hours),
                        "pointEstimate": round(float(pt), 2) if pt is not None else None,
                        "q10": round(float(q10), 2) if q10 is not None else None,
                        "q50": round(float(q50), 2) if q50 is not None else None,
                        "q90": round(float(q90), 2) if q90 is not None else None,
                        "baselineValue": round(float(pred_c), 2) if pred_c is not None else None,
                        "baselineMethod": "C",
                        "selectedMethod": selected_method,
                        "stationDependencies": active_deps,
                        "flags": flags,
                        "status": "ESTIMATED",
                    }
                )

        # Check primary decision support: pitampura (site_1434) and rohini (site_1430) available
        obs_by_sid = {o["stationId"]: o for o in observations}
        supported_issue = bool(
            obs_by_sid["site_1434"]["eligibleAsOfIssue"]
            and obs_by_sid["site_1430"]["eligibleAsOfIssue"]
        )
        weekday = issue_dt_ist.weekday()
        op_open_all = weekday not in (0, 2)

        snapshot_obj = {
            "schemaVersion": SCHEMA_VERSION,
            "snapshotId": snapshot_id,
            "city": "Delhi",
            "dateIst": date_str,
            "weekdayIst": weekday,
            "issueIst": issue_dt_ist.isoformat(),
            "issueUtc": issue_dt_utc.isoformat(),
            "timezone": "Asia/Kolkata",
            "availableByRule": True,
            "validationMode": "REPLAY",
            "splitLabel": split_label,
            "sourceDigest": source_digest,
            "historicalRetrievalDate": manifest["retrievedAtUtc"],
            "modelVersion": model_version,
            "policyVersion": POLICY_VERSION,
            "mappingVersion": MAPPING_VERSION,
            "supportedIssue": supported_issue,
            "modelInputCutoff": (issue_dt_ist - timedelta(minutes=DEFAULT_PUBLICATION_DELAY_MIN)).isoformat(),
            "accessSource": "Hypothetical 11:00/12:00/13:00 training scenario (not a live DDA booking)",
            "approvedWindow": "11:00-14:00 IST (1h starts 11:00, 12:00, 13:00)",
            "aliasResolution": "XKDR canonical CPCB site_id (site_1434 Wazirpur, site_1430 Rohini, site_1420 Ashok Vihar)",
            "calibrationThresholdT": float(threshold_t),
            "practicalMarginUgm3": margin_ugm3,
            "distanceGateKm": DISTANCE_GATE_KM,
            "freshnessGateMin": FRESHNESS_GATE_MIN,
            "attribution": ATTRIBUTION,
            "stations": stations_list,
            "eligibleGrounds": crosswalk["venues"],
            "observations": observations,
            "candidates": candidates,
        }
        (snap_dir / f"{snapshot_id}.json").write_text(
            json.dumps(snapshot_obj, indent=2) + "\n", encoding="utf-8"
        )

        # Strictly separate bounded outcome file (NO precomputed success claims!)
        actuals: list[dict[str, Any]] = []
        for sid in ("site_1434", "site_1430", "site_1420"):
            s_meta = crosswalk["pilotStations"][sid]
            for slot_hr in (11, 12, 13):
                slot_start_dt = issue_dt_ist.replace(hour=slot_hr)
                slot_end_dt = slot_start_dt + timedelta(hours=1)
                th = dt_to_hour_idx(slot_start_dt)
                val = store.get_value(sid, th)
                qa = store.qa_flags.get((sid, th), "MISSING") if val is not None else "MISSING"
                actuals.append(
                    {
                        "stationId": sid,
                        "stationName": s_meta["stationName"],
                        "slotHour": slot_hr,
                        "intervalStart": slot_start_dt.isoformat(),
                        "intervalEnd": slot_end_dt.isoformat(),
                        "valueUgm3": round(float(val), 2) if val is not None else None,
                        "unit": "µg/m³",
                        "qaFlag": qa,
                        "source": "xkdr_cpcb_caaqm",
                    }
                )

        # Export full morning-to-afternoon hourly replay trajectory (06:00-14:00 IST)
        # strictly into outcomes/ (never snapshots/) so causal separation stays intact.
        hourly_timeline: list[dict[str, Any]] = []
        for sid in CORE_STATION_IDS:
            for hr in range(6, 15):
                hr_dt = issue_dt_ist.replace(hour=hr)
                val = store.get_value(sid, dt_to_hour_idx(hr_dt))
                hourly_timeline.append(
                    {
                        "stationId": sid,
                        "hourIst": hr,
                        "valueUgm3": round(float(val), 2) if val is not None else None,
                        "sourceState": "OBSERVED" if val is not None else "MISSING",
                    }
                )

        outcome_obj = {
            "requestId": "static-export",
            "snapshotId": snapshot_id,
            "mode": "REPLAY",
            "dateIst": date_str,
            "actuals": actuals,
            "hourlyTimeline": hourly_timeline,
            "attribution": ATTRIBUTION,
            "disclaimer": (
                "Measured CPCB station-hour observations for replay verification only. "
                "Station readings do not establish pitch-level exposure or safety."
            ),
        }
        (outcome_dir / f"{snapshot_id}.json").write_text(
            json.dumps(outcome_obj, indent=2) + "\n", encoding="utf-8"
        )

        tag = (
            "Illustrative Oct Thursday"
            if split_label == "DEV_OCT_ILLUSTRATIVE"
            else "Nov calibration"
            if split_label == "CALIBRATION_NOV"
            else "Dec holdout"
        )
        index_items.append(
            {
                "snapshotId": snapshot_id,
                "dateIst": date_str,
                "issueIst": issue_dt_ist.isoformat(),
                "splitLabel": split_label,
                "supportedIssue": supported_issue,
                "operationalDayOpenAll": op_open_all,
                "availableByRule": True,
                "headlineTag": tag,
            }
        )

    index_obj = {
        "schemaVersion": SCHEMA_VERSION,
        "city": "Delhi",
        "attribution": ATTRIBUTION,
        "snapshots": index_items,
    }
    (snap_dir / "index.json").write_text(
        json.dumps(index_obj, indent=2) + "\n", encoding="utf-8"
    )
    return {"exportedSnapshots": len(index_items), "selectedMethod": selected_method, "thresholdT": threshold_t}


if __name__ == "__main__":
    res = export_all_snapshots(Path(__file__).resolve().parent.parent)
    print(json.dumps(res, indent=2))
