"""Hidden-station spatial representativeness test: Wazirpur (site_1434) standing in for Ashok Vihar (site_1420)."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from pipeline.constants import haversine_km
from pipeline.models import SeriesStore, dt_to_hour_idx

IST = timezone(timedelta(hours=5, minutes=30))


def run_spatial_proxy_test(
    store: SeriesStore,
    stations_meta: dict[str, Any],
    hidden_station: str = "site_1420",   # Ashok Vihar, Delhi - DPCC
    standin_station: str = "site_1434",  # Wazirpur, Delhi - DPCC
    start_date: str = "2024-01-01",
    end_date: str = "2024-12-31",
) -> dict[str, Any]:
    """Compare observed 11:00/12:00/13:00 PM2.5 and preferred-hour agreement on matched triads."""
    h_meta = stations_meta[hidden_station]
    s_meta = stations_meta[standin_station]
    separation_km = haversine_km(
        h_meta["latitude"], h_meta["longitude"], s_meta["latitude"], s_meta["longitude"]
    )

    cur = datetime.fromisoformat(f"{start_date}T00:00:00+05:30")
    end_dt = datetime.fromisoformat(f"{end_date}T00:00:00+05:30")

    total_days = 0
    matched_days = 0
    missing_days = 0
    abs_diffs: list[float] = []
    regrets: list[float] = []
    agreements = 0
    exact_ties_hidden = 0
    exact_ties_standin = 0

    while cur <= end_dt:
        total_days += 1
        hours = [11, 12, 13]
        h_vals = [store.get_value(hidden_station, dt_to_hour_idx(cur.replace(hour=hr))) for hr in hours]
        s_vals = [store.get_value(standin_station, dt_to_hour_idx(cur.replace(hour=hr))) for hr in hours]

        if any(v is None for v in h_vals) or any(v is None for v in s_vals):
            missing_days += 1
            cur += timedelta(days=1)
            continue

        matched_days += 1
        h_arr = [float(v) for v in h_vals]  # type: ignore[arg-type]
        s_arr = [float(v) for v in s_vals]  # type: ignore[arg-type]

        for hv, sv in zip(h_arr, s_arr):
            abs_diffs.append(abs(hv - sv))

        h_min = min(h_arr)
        s_min = min(s_arr)
        h_min_set = {hr for hr, v in zip(hours, h_arr) if abs(v - h_min) <= 1e-9}
        s_min_set = {hr for hr, v in zip(hours, s_arr) if abs(v - s_min) <= 1e-9}

        if len(h_min_set) > 1:
            exact_ties_hidden += 1
        if len(s_min_set) > 1:
            exact_ties_standin += 1

        # Stand-in picks earliest minimum hour
        standin_choice_hr = min(s_min_set)
        if standin_choice_hr in h_min_set:
            agreements += 1

        standin_eval_on_hidden = h_arr[hours.index(standin_choice_hr)]
        regrets.append(standin_eval_on_hidden - h_min)

        cur += timedelta(days=1)

    return {
        "hiddenStationId": hidden_station,
        "hiddenStationName": h_meta["stationName"],
        "standInStationId": standin_station,
        "standInStationName": s_meta["stationName"],
        "separationKm": round(separation_km, 3),
        "dateRange": f"{start_date}..{end_date}",
        "totalDays": total_days,
        "matchedTriadDays": matched_days,
        "missingTriadDays": missing_days,
        "medianAbsDiffUgm3": round(float(np.median(abs_diffs)), 2) if abs_diffs else None,
        "p90AbsDiffUgm3": round(float(np.percentile(abs_diffs, 90)), 2) if abs_diffs else None,
        "preferredHourAgreementPct": round(100.0 * agreements / matched_days, 2)
        if matched_days
        else None,
        "agreementDays": agreements,
        "meanRealisedRegretOnHiddenUgm3": round(float(np.mean(regrets)), 2) if regrets else None,
        "p90RealisedRegretOnHiddenUgm3": round(float(np.percentile(regrets, 90)), 2)
        if regrets
        else None,
        "exactTieDaysHidden": exact_ties_hidden,
        "exactTieDaysStandIn": exact_ties_standin,
        "note": (
            "Hindsight spatial representativeness diagnostic only; isolates monitor-to-monitor "
            "disagreement across 11:00/12:00/13:00 IST without forecasting error."
        ),
    }


def main(repo_root: Path) -> dict[str, Any]:
    processed_dir = repo_root / "data" / "processed"
    eval_dir = repo_root / "data" / "eval"
    eval_dir.mkdir(parents=True, exist_ok=True)

    df = pd.read_parquet(processed_dir / "pm25_2024_clean.parquet")
    crosswalk = json.loads((processed_dir / "station_mapping.json").read_text(encoding="utf-8"))
    store = SeriesStore(df)

    full_year = run_spatial_proxy_test(
        store, crosswalk["pilotStations"], start_date="2024-01-01", end_date="2024-12-31"
    )
    dec_only = run_spatial_proxy_test(
        store, crosswalk["pilotStations"], start_date="2024-12-01", end_date="2024-12-31"
    )
    nov_dec = run_spatial_proxy_test(
        store, crosswalk["pilotStations"], start_date="2024-11-01", end_date="2024-12-31"
    )

    out = {
        "schemaVersion": "1.0.0",
        "primaryDirection": "Wazirpur (site_1434) -> Ashok Vihar (site_1420)",
        "fullYear2024": full_year,
        "novDec2024": nov_dec,
        "december2024": dec_only,
    }
    (eval_dir / "spatial_test.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    return out


if __name__ == "__main__":
    res = main(Path(__file__).resolve().parent.parent)
    print(json.dumps(res, indent=2))
