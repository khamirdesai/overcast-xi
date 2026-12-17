"""Causal as-of feature engineering, baseline rules, Ridge control, and XGBoost quantile models."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np
import pandas as pd
import xgboost as xgb
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from pipeline.constants import (
    ALL_PILOT_STATION_IDS,
    CORE_STATION_IDS,
    DEFAULT_PUBLICATION_DELAY_MIN,
    FRESHNESS_GATE_MIN,
)

IST = timezone(timedelta(hours=5, minutes=30))
YEAR_START_IST = datetime(2024, 1, 1, 0, 0, 0, tzinfo=IST)
LAG_HOURS = (1, 2, 3, 6, 12, 24, 48)

BASE_FEATURE_NAMES = [
    "station_idx",
    "issue_hour",
    "target_hour",
    "lead_hours",
    "age_min",
    "month",
    "dow",
    "doy_sin",
    "doy_cos",
    "latest_val",
    "delta_1h",
    "delta_3h",
    "med_3h",
    "cnt_3h",
    "med_6h",
    "cnt_6h",
    "med_24h",
    "cnt_24h",
    *[f"lag_{k}h" for k in LAG_HOURS],
    *[f"miss_lag_{k}h" for k in LAG_HOURS],
]

SPATIAL_FEATURE_NAMES = [
    "nb_valid_count",
    "nb_weighted_residual",
    "nb_min_age_min",
    "nb_spread",
]


def dt_to_hour_idx(dt: datetime) -> int:
    diff = dt - YEAR_START_IST
    return int(round(diff.total_seconds() // 3600))


def hour_idx_to_dt(hour_idx: int) -> datetime:
    return YEAR_START_IST + timedelta(hours=hour_idx)


class SeriesStore:
    """O(1) strictly causal PM2.5 lookup indexed by (station_id, hour_idx)."""

    def __init__(self, df: pd.DataFrame) -> None:
        self.values: dict[tuple[str, int], float] = {}
        self.qa_flags: dict[tuple[str, int], str] = {}
        for row in df.itertuples(index=False):
            dt = datetime.fromisoformat(str(row.interval_start_ist))
            h_idx = dt_to_hour_idx(dt)
            key = (str(row.station_id), h_idx)
            self.values[key] = float(row.value_ugm3)
            self.qa_flags[key] = str(row.qa_flag)

    def get_value(self, station_id: str, hour_idx: int) -> float | None:
        return self.values.get((station_id, hour_idx))

    def get_latest_asof(
        self,
        station_id: str,
        issue_hour_idx: int,
        delay_min: int = DEFAULT_PUBLICATION_DELAY_MIN,
        max_age_min: int = FRESHNESS_GATE_MIN,
    ) -> tuple[int, float, int, str] | None:
        """Return (obs_start_hour_idx, value, age_min, qa_flag) for latest eligible reading."""
        # An hourly interval [h, h+1) is available at (h+1)*60 + delay_min
        max_obs_end_min = issue_hour_idx * 60 - delay_min
        max_start_h = (max_obs_end_min // 60) - 1
        min_obs_end_min = issue_hour_idx * 60 - max_age_min
        min_start_h = math.ceil(min_obs_end_min / 60) - 1
        for h in range(max_start_h, min_start_h - 1, -1):
            val = self.values.get((station_id, h))
            if val is not None:
                age_min = (issue_hour_idx - (h + 1)) * 60
                if 0 <= age_min <= max_age_min:
                    return h, val, age_min, self.qa_flags.get((station_id, h), "VALID")
        return None


def predict_baseline_a(latest_val: float | None) -> float | None:
    return latest_val


def predict_baseline_b(
    store: SeriesStore,
    station_id: str,
    issue_hour_idx: int,
    target_start_hour_idx: int,
    latest_val: float | None,
    delay_min: int = DEFAULT_PUBLICATION_DELAY_MIN,
    lookback_days: int = 21,
    min_samples: int = 10,
) -> tuple[float | None, bool]:
    """21-day trailing same-station same-target-hour median; fallback to A."""
    if latest_val is None:
        return None, False
    target_clock = hour_idx_to_dt(target_start_hour_idx).hour
    issue_dt = hour_idx_to_dt(issue_hour_idx)
    max_avail_start_h = ((issue_hour_idx * 60 - delay_min) // 60) - 1

    samples: list[float] = []
    for d in range(1, lookback_days + 1):
        hist_dt = (issue_dt - timedelta(days=d)).replace(hour=target_clock)
        h = dt_to_hour_idx(hist_dt)
        if h <= max_avail_start_h:
            v = store.get_value(station_id, h)
            if v is not None:
                samples.append(v)

    if len(samples) >= min_samples:
        return float(np.median(samples)), False
    return latest_val, True


def predict_baseline_c(
    store: SeriesStore,
    station_id: str,
    issue_hour_idx: int,
    target_start_hour_idx: int,
    latest_obs_hour_idx: int | None,
    latest_val: float | None,
    delay_min: int = DEFAULT_PUBLICATION_DELAY_MIN,
    lookback_days: int = 21,
    min_pairs: int = 10,
) -> tuple[float | None, bool]:
    """L + 21-day median paired change from obs clock hour to target clock hour."""
    if latest_val is None or latest_obs_hour_idx is None:
        return None, False
    target_clock = hour_idx_to_dt(target_start_hour_idx).hour
    obs_clock = hour_idx_to_dt(latest_obs_hour_idx).hour
    issue_dt = hour_idx_to_dt(issue_hour_idx)
    max_avail_start_h = ((issue_hour_idx * 60 - delay_min) // 60) - 1

    diffs: list[float] = []
    for d in range(1, lookback_days + 1):
        day_dt = issue_dt - timedelta(days=d)
        h_target = dt_to_hour_idx(day_dt.replace(hour=target_clock))
        h_obs = dt_to_hour_idx(day_dt.replace(hour=obs_clock))
        if h_target <= max_avail_start_h and h_obs <= max_avail_start_h:
            vt = store.get_value(station_id, h_target)
            vo = store.get_value(station_id, h_obs)
            if vt is not None and vo is not None:
                diffs.append(vt - vo)

    if len(diffs) >= min_pairs:
        return max(0.0, float(latest_val + np.median(diffs))), False
    return latest_val, True


def build_asof_feature_row(
    store: SeriesStore,
    station_id: str,
    issue_hour_idx: int,
    target_start_hour_idx: int,
    station_to_idx: dict[str, int],
    neighbor_map: dict[str, list[dict[str, Any]]] | None = None,
    delay_min: int = DEFAULT_PUBLICATION_DELAY_MIN,
    max_age_min: int = FRESHNESS_GATE_MIN,
) -> tuple[dict[str, float], float | None, int | None, list[str]]:
    """Build strictly causal features as of issue_hour_idx.

    Returns (feature_dict, latest_val, age_min, station_dependencies).
    """
    latest = store.get_latest_asof(station_id, issue_hour_idx, delay_min, max_age_min)
    if latest is None:
        return {}, None, None, [station_id]

    latest_h, latest_val, age_min, _ = latest
    issue_dt = hour_idx_to_dt(issue_hour_idx)
    target_dt = hour_idx_to_dt(target_start_hour_idx)
    # Lead from last observed interval end (latest_h + 1) to target interval end (target_start + 1)
    lead_hours = (target_start_hour_idx + 1) - (latest_h + 1)
    doy = target_dt.timetuple().tm_yday
    angle = 2.0 * math.pi * doy / 366.0

    feats: dict[str, float] = {
        "station_idx": float(station_to_idx[station_id]),
        "issue_hour": float(issue_dt.hour),
        "target_hour": float(target_dt.hour),
        "lead_hours": float(lead_hours),
        "age_min": float(age_min),
        "month": float(target_dt.month),
        "dow": float(target_dt.weekday()),
        "doy_sin": math.sin(angle),
        "doy_cos": math.cos(angle),
        "latest_val": latest_val,
    }

    lags: dict[int, float | None] = {}
    for k in LAG_HOURS:
        v = store.get_value(station_id, latest_h - k)
        lags[k] = v
        feats[f"lag_{k}h"] = float(v) if v is not None else np.nan
        feats[f"miss_lag_{k}h"] = 1.0 if v is None else 0.0

    feats["delta_1h"] = latest_val - lags[1] if lags[1] is not None else np.nan
    feats["delta_3h"] = latest_val - lags[3] if lags[3] is not None else np.nan

    for win in (3, 6, 24):
        vals = [
            v
            for off in range(0, win)
            if (v := store.get_value(station_id, latest_h - off)) is not None
        ]
        feats[f"cnt_{win}h"] = float(len(vals))
        feats[f"med_{win}h"] = float(np.median(vals)) if vals else np.nan

    deps = [station_id]
    if neighbor_map is not None:
        neighbors = neighbor_map.get(station_id, [])
        weights: list[float] = []
        residuals: list[float] = []
        nb_vals: list[float] = []
        nb_ages: list[int] = []
        for nb in neighbors:
            nb_id = nb["stationId"]
            if nb_id == station_id:
                continue  # Never allow self or alias in spatial neighbor features
            nb_latest = store.get_latest_asof(nb_id, issue_hour_idx, delay_min, max_age_min)
            if nb_latest is None:
                continue
            _, nb_val, nb_age, _ = nb_latest
            w = math.exp(-float(nb["distanceKm"]) / 5.0) * math.exp(-float(nb_age) / 120.0)
            weights.append(w)
            residuals.append(nb_val - latest_val)
            nb_vals.append(nb_val)
            nb_ages.append(nb_age)
            deps.append(nb_id)

        if weights and sum(weights) > 0.0:
            w_arr = np.array(weights, dtype=float)
            r_arr = np.array(residuals, dtype=float)
            feats["nb_valid_count"] = float(len(weights))
            feats["nb_weighted_residual"] = float(np.sum(w_arr * r_arr) / np.sum(w_arr))
            feats["nb_min_age_min"] = float(min(nb_ages))
            feats["nb_spread"] = float(max(nb_vals) - min(nb_vals)) if len(nb_vals) > 1 else 0.0
        else:
            feats["nb_valid_count"] = 0.0
            feats["nb_weighted_residual"] = np.nan
            feats["nb_min_age_min"] = np.nan
            feats["nb_spread"] = np.nan

    return feats, latest_val, age_min, deps


def build_training_frame(
    store: SeriesStore,
    start_date: str,
    end_date: str,
    station_to_idx: dict[str, int],
    neighbor_map: dict[str, list[dict[str, Any]]],
    issue_hours: tuple[int, ...] = (6, 7, 8, 9, 10, 11),
    start_offsets: tuple[int, ...] = (2, 3, 4),
    delay_min: int = DEFAULT_PUBLICATION_DELAY_MIN,
) -> pd.DataFrame:
    """Build strictly causal training dataset where target_interval_end <= end_date 23:59:59 IST."""
    start_dt = datetime.fromisoformat(f"{start_date}T00:00:00+05:30")
    end_dt_limit = datetime.fromisoformat(f"{end_date}T23:59:59+05:30")
    end_date_dt = datetime.fromisoformat(f"{end_date}T00:00:00+05:30")

    rows: list[dict[str, Any]] = []
    cur = start_dt
    while cur <= end_date_dt:
        for ih in issue_hours:
            issue_dt = cur.replace(hour=ih)
            issue_h = dt_to_hour_idx(issue_dt)
            for off in start_offsets:
                target_h = issue_h + off
                target_end_dt = hour_idx_to_dt(target_h + 1)
                if target_end_dt > end_dt_limit:
                    continue  # Never allow a target to cross the split cutoff
                for sid in CORE_STATION_IDS:
                    y_val = store.get_value(sid, target_h)
                    if y_val is None:
                        continue
                    feats, latest_val, _, _ = build_asof_feature_row(
                        store,
                        sid,
                        issue_h,
                        target_h,
                        station_to_idx,
                        neighbor_map=neighbor_map,
                        delay_min=delay_min,
                    )
                    if latest_val is None:
                        continue
                    row = dict(feats)
                    row["station_id"] = sid
                    row["issue_h"] = issue_h
                    row["target_h"] = target_h
                    row["y_true"] = y_val
                    row["delta_target"] = y_val - latest_val
                    rows.append(row)
        cur += timedelta(days=1)
    return pd.DataFrame(rows)


@dataclass
class RidgeControlModel:
    pipeline: Pipeline
    feature_names: list[str]

    @classmethod
    def fit(cls, train_df: pd.DataFrame, alpha: float = 10.0) -> "RidgeControlModel":
        feat_cols = [c for c in BASE_FEATURE_NAMES if c != "station_idx"]
        X = train_df[feat_cols].to_numpy(dtype=float)
        y = train_df["delta_target"].to_numpy(dtype=float)
        pipe = Pipeline(
            [
                ("imputer", SimpleImputer(strategy="median")),
                ("scaler", StandardScaler()),
                ("ridge", Ridge(alpha=alpha)),
            ]
        )
        pipe.fit(X, y)
        return cls(pipeline=pipe, feature_names=feat_cols)

    def predict(self, feat_row: dict[str, float], latest_val: float) -> float:
        X = np.array([[feat_row.get(c, np.nan) for c in self.feature_names]], dtype=float)
        delta = float(self.pipeline.predict(X)[0])
        return max(0.0, latest_val + delta)


@dataclass
class QuantileXGBModel:
    models: dict[float, xgb.XGBRegressor]
    feature_names: list[str]
    model_name: str

    @classmethod
    def fit(
        cls,
        train_df: pd.DataFrame,
        feature_names: list[str],
        model_name: str,
        max_depth: int = 4,
        learning_rate: float = 0.05,
        n_estimators: int = 200,
    ) -> "QuantileXGBModel":
        X = train_df[feature_names].to_numpy(dtype=float)
        y = train_df["delta_target"].to_numpy(dtype=float)
        models: dict[float, xgb.XGBRegressor] = {}
        for q in (0.10, 0.50, 0.90):
            reg = xgb.XGBRegressor(
                objective="reg:quantileerror",
                quantile_alpha=q,
                tree_method="hist",
                max_depth=max_depth,
                learning_rate=learning_rate,
                n_estimators=n_estimators,
                subsample=0.9,
                colsample_bytree=0.9,
                random_state=17,
                n_jobs=4,
            )
            reg.fit(X, y)
            models[q] = reg
        return cls(models=models, feature_names=feature_names, model_name=model_name)

    def predict(
        self, feat_row: dict[str, float], latest_val: float
    ) -> tuple[float, float, float, bool]:
        """Return (q10, q50, q90, crossed_before_repair) floored at 0."""
        X = np.array([[feat_row.get(c, np.nan) for c in self.feature_names]], dtype=float)
        raw_preds = []
        for q in (0.10, 0.50, 0.90):
            delta = float(self.models[q].predict(X)[0])
            raw_preds.append(max(0.0, latest_val + delta))
        crossed = (raw_preds[0] > raw_preds[1]) or (raw_preds[1] > raw_preds[2])
        repaired = sorted(raw_preds)
        return repaired[0], repaired[1], repaired[2], crossed
