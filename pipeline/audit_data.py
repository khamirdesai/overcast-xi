"""Strict QA audit, timestamp normalization, and venue-to-station crosswalk for 2024 XKDR CPCB data."""

from __future__ import annotations

import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from pipeline.constants import (
    ALL_PILOT_STATION_IDS,
    CORE_STATION_IDS,
    DISTANCE_GATE_KM,
    MAPPING_VERSION,
    RUNNER_UP_DELTA_KM,
    VENUES,
    haversine_km,
    initial_bearing_deg,
    venue_metadata_dict,
)

IST = timezone(timedelta(hours=5, minutes=30))
ACCEPTED_PM25_UNITS = {"µg/m³", "ug/m3", "µg/m3"}
SPIKE_FLAG_THRESHOLD_UGM3 = 999.0


def parse_ist_hour_start(raw_ts: str) -> datetime | None:
    """Parse naive IST timestamp (start of 1-hour CPCB averaging interval)."""
    try:
        dt = datetime.fromisoformat(raw_ts)
    except (TypeError, ValueError):
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(IST).replace(tzinfo=None)
    if dt.minute != 0 or dt.second != 0 or dt.microsecond != 0:
        return None
    return dt.replace(tzinfo=IST)


def audit_and_clean_measurements(
    raw_rows: list[dict[str, Any]],
    year: int = 2024,
    retrieval_utc: str | None = None,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Validate, normalize, deduplicate, and audit raw XKDR CPCB PM2.5 records.

    Reason-coded exclusions:
    - malformed_timestamp: unparseable or non-hour-aligned timestamp
    - out_of_year_or_future: outside target calendar year or after retrieval clock
    - invalid_unit: unit not µg/m³
    - non_numeric_or_missing: NaN/inf/non-float value
    - negative_value: value < 0
    - conflicting_duplicate: identical (station_id, interval_start_ist) with differing values
    """
    retrieval_dt_utc = (
        datetime.fromisoformat(retrieval_utc)
        if retrieval_utc
        else datetime.now(timezone.utc)
    )

    counts = {
        "raw_rows": len(raw_rows),
        "rejected_malformed_timestamp": 0,
        "rejected_out_of_range": 0,
        "rejected_invalid_unit": 0,
        "rejected_non_numeric": 0,
        "rejected_negative_value": 0,
        "exact_duplicates_collapsed": 0,
        "rejected_conflicting_duplicates": 0,
        "flagged_spike_gt_999": 0,
        "valid_unique_rows": 0,
    }

    parsed_rows: list[dict[str, Any]] = []
    for row in raw_rows:
        station_id = str(row.get("station_id", "")).strip()
        param = str(row.get("parameter_name", "")).strip()
        unit = str(row.get("unit", "")).strip()
        ts_raw = row.get("collected_at")
        val_raw = row.get("value")

        if param != "PM2.5":
            continue

        dt_start_ist = parse_ist_hour_start(str(ts_raw))
        if dt_start_ist is None:
            counts["rejected_malformed_timestamp"] += 1
            continue

        if dt_start_ist.year != year or dt_start_ist.astimezone(timezone.utc) > retrieval_dt_utc:
            counts["rejected_out_of_range"] += 1
            continue

        if unit not in ACCEPTED_PM25_UNITS:
            counts["rejected_invalid_unit"] += 1
            continue

        if val_raw is None or isinstance(val_raw, bool):
            counts["rejected_non_numeric"] += 1
            continue
        try:
            val = float(val_raw)
        except (TypeError, ValueError):
            counts["rejected_non_numeric"] += 1
            continue
        if not math.isfinite(val):
            counts["rejected_non_numeric"] += 1
            continue
        if val < 0.0:
            counts["rejected_negative_value"] += 1
            continue

        dt_end_ist = dt_start_ist + timedelta(hours=1)
        qa_flag = "SPIKE_GT_999" if val > SPIKE_FLAG_THRESHOLD_UGM3 else "VALID"
        if qa_flag == "SPIKE_GT_999":
            counts["flagged_spike_gt_999"] += 1

        parsed_rows.append(
            {
                "provider": "xkdr_cpcb_caaqm",
                "station_id": station_id,
                "interval_start_ist": dt_start_ist.isoformat(),
                "interval_end_ist": dt_end_ist.isoformat(),
                "interval_start_utc": dt_start_ist.astimezone(timezone.utc).isoformat(),
                "interval_end_utc": dt_end_ist.astimezone(timezone.utc).isoformat(),
                "value_ugm3": val,
                "unit": "µg/m³",
                "qa_flag": qa_flag,
            }
        )

    if not parsed_rows:
        empty = pd.DataFrame(
            columns=[
                "provider",
                "station_id",
                "interval_start_ist",
                "interval_end_ist",
                "interval_start_utc",
                "interval_end_utc",
                "value_ugm3",
                "unit",
                "qa_flag",
            ]
        )
        return empty, counts

    df = pd.DataFrame(parsed_rows)
    key_cols = ["station_id", "interval_start_ist"]

    # Detect exact vs conflicting duplicates on (station_id, interval_start_ist)
    grp_sizes = df.groupby(key_cols)["value_ugm3"].transform("size")
    grp_nunique = df.groupby(key_cols)["value_ugm3"].transform("nunique")

    conflict_mask = grp_nunique > 1
    if conflict_mask.any():
        counts["rejected_conflicting_duplicates"] = int(conflict_mask.sum())
        df = df[~conflict_mask].copy()

    exact_dup_mask = (grp_sizes[~conflict_mask] > 1) & df.duplicated(subset=key_cols, keep="first")
    if exact_dup_mask.any():
        counts["exact_duplicates_collapsed"] = int(exact_dup_mask.sum())
        df = df.drop_duplicates(subset=key_cols, keep="first").copy()

    df = df.sort_values(["station_id", "interval_start_ist"]).reset_index(drop=True)
    counts["valid_unique_rows"] = len(df)
    return df, counts


def build_station_crosswalk(
    stations_data: list[dict[str, Any]],
    pilot_station_ids: tuple[str, ...] = ALL_PILOT_STATION_IDS,
) -> dict[str, Any]:
    """Compute verified distances from DDA venues to active 2024 Delhi CPCB PM2.5 stations."""
    active_2024 = [
        s
        for s in stations_data
        if s.get("latitude") is not None
        and s.get("longitude") is not None
        and "PM2.5" in (s.get("parameters") or [])
        and str(s.get("first_seen", "")) <= "2024-01-01"
        and str(s.get("last_seen", "")) >= "2024-12-31"
    ]
    station_by_id = {s["station_id"]: s for s in active_2024}

    pilot_stations_meta: dict[str, Any] = {}
    for sid in pilot_station_ids:
        s = station_by_id.get(sid)
        if s is None:
            raise RuntimeError(f"Expected active 2024 station {sid} missing from XKDR registry.")
        pilot_stations_meta[sid] = {
            "stationId": sid,
            "stationName": s["station_name"],
            "latitude": float(s["latitude"]),
            "longitude": float(s["longitude"]),
            "coordSource": s.get("coord_source"),
            "firstSeen": s.get("first_seen"),
            "lastSeen": s.get("last_seen"),
            "isCore": sid in CORE_STATION_IDS,
        }

    # Precompute neighbor lists for every core/pilot station (excluding self)
    neighbor_map: dict[str, list[dict[str, Any]]] = {}
    for sid, sm in pilot_stations_meta.items():
        others = []
        for other_id, om in pilot_stations_meta.items():
            if other_id == sid:
                continue
            dist = haversine_km(sm["latitude"], sm["longitude"], om["latitude"], om["longitude"])
            bearing_to_target = initial_bearing_deg(
                om["latitude"], om["longitude"], sm["latitude"], sm["longitude"]
            )
            others.append(
                {
                    "stationId": other_id,
                    "stationName": om["stationName"],
                    "distanceKm": round(dist, 4),
                    "bearingToTargetDeg": round(bearing_to_target, 2),
                }
            )
        others.sort(key=lambda x: x["distanceKm"])
        neighbor_map[sid] = others[:3]

    venue_crosswalk: list[dict[str, Any]] = []
    for v in VENUES:
        ranked = []
        for s in active_2024:
            dist = haversine_km(v.latitude, v.longitude, float(s["latitude"]), float(s["longitude"]))
            ranked.append(
                {
                    "stationId": s["station_id"],
                    "stationName": s["station_name"],
                    "latitude": float(s["latitude"]),
                    "longitude": float(s["longitude"]),
                    "distanceKm": round(dist, 4),
                }
            )
        ranked.sort(key=lambda x: x["distanceKm"])
        primary = ranked[0]
        if primary["distanceKm"] > DISTANCE_GATE_KM:
            raise RuntimeError(
                f"Primary station {primary['stationId']} for {v.venue_id} exceeds {DISTANCE_GATE_KM} km"
            )
        runner_ups = [
            c
            for c in ranked[1:]
            if c["distanceKm"] <= DISTANCE_GATE_KM
            and (c["distanceKm"] - primary["distanceKm"]) <= RUNNER_UP_DELTA_KM
        ]
        v_dict = venue_metadata_dict(v)
        v_dict.update(
            {
                "primaryStationId": primary["stationId"],
                "primaryStationName": primary["stationName"],
                "primaryDistanceKm": primary["distanceKm"],
                "runnerUpStations": runner_ups,
                "nearestFourCandidates": ranked[:4],
            }
        )
        venue_crosswalk.append(v_dict)

    return {
        "mappingVersion": MAPPING_VERSION,
        "earthRadiusKm": 6371.0,
        "active2024DelhiPm25StationsWithCoords": len(active_2024),
        "totalDelhiCpcbStationsInRegistry": len(stations_data),
        "distanceGateKm": DISTANCE_GATE_KM,
        "runnerUpDeltaKm": RUNNER_UP_DELTA_KM,
        "venues": venue_crosswalk,
        "pilotStations": pilot_stations_meta,
        "stationNeighborsTop3": neighbor_map,
    }


def compute_coverage_audit(
    df: pd.DataFrame,
    counts: dict[str, Any],
    year: int = 2024,
) -> dict[str, Any]:
    """Compute leap-year 2024 expected cells, missing hours, and split coverage (without leaking Dec outcomes)."""
    is_leap = (year % 4 == 0 and year % 100 != 0) or (year % 400 == 0)
    hours_per_year = (366 if is_leap else 365) * 24  # 8784 for 2024
    core_expected_year = len(CORE_STATION_IDS) * hours_per_year  # 35136
    core_expected_nov_dec = len(CORE_STATION_IDS) * (30 + 31) * 24  # 5856

    df_local = df.copy()
    df_local["dt"] = pd.to_datetime(df_local["interval_start_ist"])
    df_local["month"] = df_local["dt"].dt.month

    core_df = df_local[df_local["station_id"].isin(CORE_STATION_IDS)]
    nov_dec_core = core_df[core_df["month"].isin([11, 12])]

    per_station: dict[str, Any] = {}
    for sid in ALL_PILOT_STATION_IDS:
        sdf = df_local[df_local["station_id"] == sid]
        valid = int(len(sdf))
        missing = hours_per_year - valid
        per_station[sid] = {
            "isCore": sid in CORE_STATION_IDS,
            "expectedHours2024": hours_per_year,
            "validUniqueHours": valid,
            "missingHours": missing,
            "coveragePct": round(100.0 * valid / hours_per_year, 2),
            "spikeFlaggedCount": int((sdf["qa_flag"] == "SPIKE_GT_999").sum()),
            "months": {
                int(m): int(c) for m, c in sdf.groupby("month").size().to_dict().items()
            },
        }

    # Common coverage across the 3 core decision stations (site_1434 Wazirpur, site_1430 Rohini, site_1420 Ashok Vihar)
    dec_pivot = (
        core_df[core_df["station_id"].isin(["site_1434", "site_1430", "site_1420"])]
        .pivot_table(index="interval_start_ist", columns="station_id", values="value_ugm3")
    )
    common_all_three_hours = int(dec_pivot.dropna().shape[0])

    return {
        "year": year,
        "hoursPerStation2024": hours_per_year,
        "coreUpperBoundCells2024": core_expected_year,
        "coreActualValidCells2024": int(len(core_df)),
        "coreMissingCells2024": core_expected_year - int(len(core_df)),
        "coreUpperBoundCellsNovDec": core_expected_nov_dec,
        "coreActualValidCellsNovDec": int(len(nov_dec_core)),
        "commonHoursAcrossWazirpurRohiniAshokVihar": common_all_three_hours,
        "rowAuditCounts": counts,
        "perStation": per_station,
    }


def run_audit(repo_root: Path, year: int = 2024) -> tuple[pd.DataFrame, dict[str, Any], dict[str, Any]]:
    raw_dir = repo_root / "data" / "raw" / f"xkdr_{year}"
    processed_dir = repo_root / "data" / "processed"
    processed_dir.mkdir(parents=True, exist_ok=True)

    manifest = json.loads((processed_dir / "source_manifest.json").read_text(encoding="utf-8"))
    stations_payload = json.loads((raw_dir / "stations_delhi_cpcb.json").read_text(encoding="utf-8"))
    stations_data = stations_payload.get("data", [])

    raw_rows: list[dict[str, Any]] = []
    for chunk_file in sorted(raw_dir.glob(f"*_{year}_*_pm25.json")):
        payload = json.loads(chunk_file.read_text(encoding="utf-8"))
        raw_rows.extend(payload.get("data", []))

    clean_df, counts = audit_and_clean_measurements(
        raw_rows, year=year, retrieval_utc=manifest.get("retrievedAtUtc")
    )
    crosswalk = build_station_crosswalk(stations_data)
    audit_report = compute_coverage_audit(clean_df, counts, year=year)

    clean_df.to_parquet(processed_dir / f"pm25_{year}_clean.parquet", index=False)
    (processed_dir / "station_mapping.json").write_text(
        json.dumps(crosswalk, indent=2) + "\n", encoding="utf-8"
    )
    (processed_dir / "audit_report.json").write_text(
        json.dumps(audit_report, indent=2) + "\n", encoding="utf-8"
    )
    return clean_df, crosswalk, audit_report


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    df, crosswalk, report = run_audit(root)
    print(
        f"Clean PM2.5 rows: {len(df)} | Core valid: {report['coreActualValidCells2024']} / "
        f"{report['coreUpperBoundCells2024']} | "
        f"Exact dups collapsed: {report['rowAuditCounts']['exact_duplicates_collapsed']} | "
        f"Conflicts rejected: {report['rowAuditCounts']['rejected_conflicting_duplicates']}"
    )
    for v in crosswalk["venues"]:
        print(
            f"  {v['venueId']} -> {v['primaryStationId']} ({v['primaryDistanceKm']} km), "
            f"runner-ups: {[r['stationId'] for r in v['runnerUpStations']]}"
        )
