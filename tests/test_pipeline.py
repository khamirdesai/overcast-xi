"""Independent integrity verification suite for Overcast XI pipeline (DoD #1, #6, #7, #10)."""

from __future__ import annotations

import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
import pytest

from pipeline.audit_data import audit_and_clean_measurements
from pipeline.constants import CORE_STATION_IDS, VENUES_BY_ID
from pipeline.experiment import predict_all_methods_for_morning
from pipeline.models import (
    BASE_FEATURE_NAMES,
    SPATIAL_FEATURE_NAMES,
    QuantileXGBModel,
    RidgeControlModel,
    SeriesStore,
    build_training_frame,
    dt_to_hour_idx,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
IST = timezone(timedelta(hours=5, minutes=30))


def independent_haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def test_dod_1_independent_distance_and_raw_hour_reproduction() -> None:
    """DoD #1: Reproduce venue-station distances within 50 m and raw XKDR hour values."""
    crosswalk = json.loads(
        (REPO_ROOT / "data" / "processed" / "station_mapping.json").read_text(encoding="utf-8")
    )
    stations = crosswalk["pilotStations"]
    for v in crosswalk["venues"]:
        spec = VENUES_BY_ID[v["venueId"]]
        st = stations[v["primaryStationId"]]
        indep_km = independent_haversine_km(
            spec.latitude, spec.longitude, st["latitude"], st["longitude"]
        )
        assert abs(indep_km - v["primaryDistanceKm"]) < 0.05  # < 50 m

    # Reproduce a raw December hour if raw cache exists, else verify clean parquet vs outcomes JSON
    df = pd.read_parquet(REPO_ROOT / "data" / "processed" / "pm25_2024_clean.parquet")
    row = df[(df["station_id"] == "site_1434") & (df["interval_start_ist"] == "2024-12-05T11:00:00+05:30")]
    assert len(row) == 1
    outcome = json.loads(
        (REPO_ROOT / "data" / "outcomes" / "delhi-2024-12-05-0900ist.json").read_text(encoding="utf-8")
    )
    matched = [
        a for a in outcome["actuals"] if a["stationId"] == "site_1434" and a["slotHour"] == 11
    ]
    assert len(matched) == 1
    assert abs(float(row.iloc[0]["value_ugm3"]) - float(matched[0]["valueUgm3"])) < 0.01

    raw_chunk = REPO_ROOT / "data" / "raw" / "xkdr_2024" / "site_1434_2024_12_pm25.json"
    if raw_chunk.exists():
        raw_rows = json.loads(raw_chunk.read_text(encoding="utf-8")).get("data", [])
        raw_match = [r for r in raw_rows if r["collected_at"] == "2024-12-05T11:00:00"]
        assert len(raw_match) == 1
        assert abs(float(raw_match[0]["value"]) - float(row.iloc[0]["value_ugm3"])) < 0.01


def test_dod_6_future_outcome_mutation_invariance() -> None:
    """DoD #6: Mutating ALL future observations after Dec 5 08:00 IST leaves 09:00 decisions identical."""
    df = pd.read_parquet(REPO_ROOT / "data" / "processed" / "pm25_2024_clean.parquet")
    crosswalk = json.loads(
        (REPO_ROOT / "data" / "processed" / "station_mapping.json").read_text(encoding="utf-8")
    )
    neighbor_map = crosswalk["stationNeighborsTop3"]
    station_to_idx = {sid: idx for idx, sid in enumerate(CORE_STATION_IDS)}

    store_orig = SeriesStore(df)
    store_mutated = SeriesStore(df)

    # Mutate all observations starting at or after 2024-12-05 08:00 IST (including 11:00..13:00 and future days)
    cutoff_h = dt_to_hour_idx(datetime(2024, 12, 5, 8, 0, 0, tzinfo=IST))
    for (sid, h_idx), val in list(store_mutated.values.items()):
        if h_idx >= cutoff_h:
            store_mutated.values[(sid, h_idx)] = val + 500.0

    train_oct = build_training_frame(
        store_orig, "2024-01-01", "2024-10-31", station_to_idx, neighbor_map
    )
    ridge = RidgeControlModel.fit(train_oct, alpha=10.0)
    mod_d = QuantileXGBModel.fit(train_oct, BASE_FEATURE_NAMES, "D")
    mod_e = QuantileXGBModel.fit(train_oct, BASE_FEATURE_NAMES + SPATIAL_FEATURE_NAMES, "E")

    pred_orig = predict_all_methods_for_morning(
        store_orig, "2024-12-05", station_to_idx, neighbor_map, ridge, mod_d, mod_e, delay_min=60
    )
    pred_mut = predict_all_methods_for_morning(
        store_mutated, "2024-12-05", station_to_idx, neighbor_map, ridge, mod_d, mod_e, delay_min=60
    )

    for mh in [("site_1434", 11), ("site_1434", 12), ("site_1434", 13), ("site_1430", 11)]:
        for m in ("A", "B", "C", "R", "D", "E", "D_q10", "D_q90", "E_q10", "E_q90"):
            assert abs(pred_orig["mhs"][mh][m] - pred_mut["mhs"][mh][m]) < 1e-9
        # Truth DID change in the mutated store, proving the forecast didn't read truth
        assert abs(pred_orig["mhs"][mh]["y_true"] - pred_mut["mhs"][mh]["y_true"]) > 400.0


def test_dod_6b_hour_boundary_0800_ist_blocked_at_60m_delay() -> None:
    """Claude review #3: collected_at=08:00 IST ([08:00,09:00)) MUST NOT affect 09:00 issue at delay=60m."""
    df = pd.read_parquet(REPO_ROOT / "data" / "processed" / "pm25_2024_clean.parquet")
    store_orig = SeriesStore(df)
    store_mut = SeriesStore(df)

    h_0800 = dt_to_hour_idx(datetime(2024, 12, 5, 8, 0, 0, tzinfo=IST))
    h_0900 = dt_to_hour_idx(datetime(2024, 12, 5, 9, 0, 0, tzinfo=IST))
    # Mutate the [08:00, 09:00) interval (available at 10:00 IST under 60m delay)
    store_mut.values[("site_1434", h_0800)] = 999.0

    latest_orig_60 = store_orig.get_latest_asof("site_1434", h_0900, delay_min=60)
    latest_mut_60 = store_mut.get_latest_asof("site_1434", h_0900, delay_min=60)
    assert latest_orig_60 == latest_mut_60
    assert latest_orig_60 is not None
    # Latest eligible start hour at 09:00 IST under 60m delay MUST be 07:00 ([07:00, 08:00))
    assert latest_orig_60[0] == dt_to_hour_idx(datetime(2024, 12, 5, 7, 0, 0, tzinfo=IST))

    # At delay=0m, [08:00, 09:00) IS eligible at 09:00 IST
    latest_mut_0 = store_mut.get_latest_asof("site_1434", h_0900, delay_min=0)
    assert latest_mut_0 is not None
    assert latest_mut_0[0] == h_0800
    assert latest_mut_0[1] == 999.0


def test_dod_7_qa_edge_cases() -> None:
    """DoD #7: Conflicting duplicates, invalid units, negative values, local midnight, spikes, future time."""
    raw = [
        # Valid local midnight start and 23:00 IST on prior day (both before 2024-12-01 08:30 IST retrieval)
        {
            "station_id": "site_1434",
            "parameter_name": "PM2.5",
            "unit": "µg/m³",
            "collected_at": "2024-12-01T00:00:00",
            "value": 120.5,
        },
        {
            "station_id": "site_1434",
            "parameter_name": "PM2.5",
            "unit": "µg/m³",
            "collected_at": "2024-11-30T23:00:00",
            "value": 140.0,
        },
        # Exact duplicate (should collapse to 1)
        {
            "station_id": "site_1434",
            "parameter_name": "PM2.5",
            "unit": "µg/m³",
            "collected_at": "2024-11-30T23:00:00",
            "value": 140.0,
        },
        # Conflicting duplicate (both rows rejected)
        {
            "station_id": "site_1434",
            "parameter_name": "PM2.5",
            "unit": "µg/m³",
            "collected_at": "2024-12-01T05:00:00",
            "value": 80.0,
        },
        {
            "station_id": "site_1434",
            "parameter_name": "PM2.5",
            "unit": "µg/m³",
            "collected_at": "2024-12-01T05:00:00",
            "value": 95.0,
        },
        # Invalid unit
        {
            "station_id": "site_1434",
            "parameter_name": "PM2.5",
            "unit": "ppb",
            "collected_at": "2024-12-01T06:00:00",
            "value": 50.0,
        },
        # Negative sentinel
        {
            "station_id": "site_1434",
            "parameter_name": "PM2.5",
            "unit": "µg/m³",
            "collected_at": "2024-12-01T07:00:00",
            "value": -999.0,
        },
        # Spike > 999 (kept and flagged)
        {
            "station_id": "site_1434",
            "parameter_name": "PM2.5",
            "unit": "µg/m³",
            "collected_at": "2024-12-01T08:00:00",
            "value": 1150.0,
        },
        # Future timestamp relative to retrieval clock
        {
            "station_id": "site_1434",
            "parameter_name": "PM2.5",
            "unit": "µg/m³",
            "collected_at": "2024-12-01T09:00:00",
            "value": 75.0,
        },
    ]

    retrieval_utc = "2024-12-01T03:00:00+00:00"  # 08:30 IST (so 09:00 IST is in the future!)
    clean_df, counts = audit_and_clean_measurements(raw, year=2024, retrieval_utc=retrieval_utc)

    assert counts["exact_duplicates_collapsed"] == 1
    assert counts["rejected_conflicting_duplicates"] == 2
    assert counts["rejected_invalid_unit"] == 1
    assert counts["rejected_negative_value"] == 1
    assert counts["rejected_out_of_range"] == 1
    assert counts["flagged_spike_gt_999"] == 1
    assert len(clean_df) == 3

    midnight_row = clean_df[clean_df["interval_start_ist"] == "2024-12-01T00:00:00+05:30"].iloc[0]
    assert midnight_row["interval_start_utc"] == "2024-11-30T18:30:00+00:00"
    spike_row = clean_df[clean_df["interval_start_ist"] == "2024-12-01T08:00:00+05:30"].iloc[0]
    assert spike_row["qa_flag"] == "SPIKE_GT_999"


def test_dod_10_independent_arithmetic_crosscheck() -> None:
    """DoD #10: Independently verify every scorable December day's regret within 0.01 µg/m³."""
    first_run = json.loads(
        (REPO_ROOT / "data" / "eval" / "december_holdout_first_run.json").read_text(encoding="utf-8")
    )
    b_res = first_run["decemberHoldout"]["B"]
    assert b_res["scorableDays"] == 28

    regrets = []
    for day in b_res["dailyRecords"]:
        date_str = day["date"]
        outcome = json.loads(
            (REPO_ROOT / "data" / "outcomes" / f"delhi-{date_str}-0900ist.json").read_text(
                encoding="utf-8"
            )
        )
        by_key = {(a["stationId"], a["slotHour"]): a["valueUgm3"] for a in outcome["actuals"]}
        oracle_min = min(
            by_key[("site_1434", 11)],
            by_key[("site_1434", 12)],
            by_key[("site_1434", 13)],
            by_key[("site_1430", 11)],
        )
        venue, hr_str = day["chosenOption"].split("@")
        hr = int(hr_str)
        chosen_sid = "site_1430" if venue == "rohini_s14" else "site_1434"
        chosen_val = by_key[(chosen_sid, hr)]
        indep_regret = chosen_val - oracle_min
        assert abs(indep_regret - day["regretUgm3"]) <= 0.01
        regrets.append(indep_regret)

    indep_mean = sum(regrets) / len(regrets)
    assert abs(indep_mean - b_res["meanRegretUgm3"]) <= 0.01
