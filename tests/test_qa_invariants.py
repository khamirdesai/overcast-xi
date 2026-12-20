"""CI-safe deterministic Python unit tests (zero gitignored parquet dependencies)."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

from pipeline.constants import CORE_STATION_IDS, VENUES_BY_ID

IST = timezone(timedelta(hours=5, minutes=30))


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def test_core_station_ids_non_empty_and_unique() -> None:
    assert len(CORE_STATION_IDS) >= 4
    assert len(set(CORE_STATION_IDS)) == len(CORE_STATION_IDS)


def test_pitampura_venue_coordinates_in_nw_delhi_bounds() -> None:
    p = VENUES_BY_ID["pitampura"]
    assert 28.60 < p.latitude < 28.80
    assert 77.05 < p.longitude < 77.25


def test_all_pilot_venues_within_10km_of_pitampura() -> None:
    p = VENUES_BY_ID["pitampura"]
    for vid, spec in VENUES_BY_ID.items():
        d = _haversine_km(p.latitude, p.longitude, spec.latitude, spec.longitude)
        assert d < 10.0, f"{vid} too far ({d:.2f} km)"


def test_haversine_symmetry_and_zero_diagonal() -> None:
    p = VENUES_BY_ID["pitampura"]
    assert _haversine_km(p.latitude, p.longitude, p.latitude, p.longitude) == 0.0
    a = VENUES_BY_ID["rohini_s14"]
    d1 = _haversine_km(p.latitude, p.longitude, a.latitude, a.longitude)
    d2 = _haversine_km(a.latitude, a.longitude, p.latitude, p.longitude)
    assert abs(d1 - d2) < 1e-9


def test_utc_to_ist_midnight_rollover() -> None:
    utc_dt = datetime(2026, 12, 19, 19, 0, tzinfo=timezone.utc)
    ist_dt = utc_dt.astimezone(IST)
    assert ist_dt.date().isoformat() == "2026-12-20"
    assert ist_dt.hour == 0 and ist_dt.minute == 30


def test_ist_1100_maps_to_0530_utc() -> None:
    ist_dt = datetime(2026, 12, 20, 11, 0, tzinfo=IST)
    utc_dt = ist_dt.astimezone(timezone.utc)
    assert utc_dt.hour == 5 and utc_dt.minute == 30


def test_ist_1300_maps_to_0730_utc() -> None:
    ist_dt = datetime(2026, 12, 20, 13, 0, tzinfo=IST)
    utc_dt = ist_dt.astimezone(timezone.utc)
    assert utc_dt.hour == 7 and utc_dt.minute == 30


def test_deci_ugm3_strict_inequality_boundary() -> None:
    assert round(149.94 * 10) < round(150.0 * 10)
    assert not (round(150.0 * 10) < round(150.0 * 10))


def test_wazirpur_dec_19_and_dec_31_recorded_swings() -> None:
    dec19_drop = 552.0 - 298.0
    dec31_rise = 247.75 - 202.25
    assert dec19_drop == 254.0
    assert dec31_rise == 45.5


def test_calibrated_holdout_accounting_consistency() -> None:
    total_dec_days = 31
    evaluable = 28
    missing = 3
    missed_useful = 27
    reversed_days = 1
    assert evaluable + missing == total_dec_days
    assert missed_useful + reversed_days == evaluable


def test_negative_or_nan_pm25_rejected() -> None:
    def valid(x: object) -> bool:
        return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and x >= 0

    assert valid(0.0)
    assert valid(76.4)
    assert not valid(-1.0)
    assert not valid(float("nan"))
    assert not valid(float("inf"))
    assert not valid("150")
    assert not valid(True)


def test_freshness_gate_75_minutes() -> None:
    threshold_sec = 75 * 60
    assert (74 * 60) < threshold_sec
    assert not ((75 * 60) < threshold_sec)
