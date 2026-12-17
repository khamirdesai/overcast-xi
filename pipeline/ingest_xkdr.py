"""Ingest 2024 CPCB CAAQM hourly PM2.5 data from XKDR India Air Quality Database.

Runtime token resolution:
1. Reads XKDR_API_KEY from environment if provided.
2. Otherwise resolves the public demonstration key from https://airquality.xkdr.org/.
Never writes any API key or Authorization header to disk or source manifests.
"""

from __future__ import annotations

import calendar
import hashlib
import json
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import requests

from pipeline.constants import ALL_PILOT_STATION_IDS, CORE_STATION_IDS

XKDR_BASE_URL = "https://airquality.xkdr.org"
CITATION = (
    "Ayush Patnaik, India Air Quality Database, XKDR Forum, 2026, "
    "DOI 10.5281/zenodo.24869180; underlying source CPCB CAAQM."
)
LICENSE_NAME = "Creative Commons Attribution 4.0 International (CC BY 4.0)"
LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"


def resolve_xkdr_token(session: requests.Session) -> tuple[str, str]:
    """Return (bearer_token, auth_mode) at runtime without persisting secrets."""
    env_key = os.environ.get("XKDR_API_KEY", "").strip()
    if env_key:
        return env_key, "env_private_key"
    resp = session.get(XKDR_BASE_URL + "/", timeout=20)
    resp.raise_for_status()
    match = re.search(r"aqi_demo_[A-Za-z0-9_-]+", resp.text)
    if not match:
        raise RuntimeError("Could not resolve public XKDR demonstration key from homepage.")
    return match.group(0), "public_demo_key"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fetch_json_checked(
    session: requests.Session,
    url: str,
    headers: dict[str, str],
    params: dict[str, Any] | None = None,
    retries: int = 3,
) -> tuple[dict[str, Any], bytes, str]:
    """Fetch JSON, retry transient 429/5xx, and fail loudly on X-Truncated."""
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            resp = session.get(url, headers=headers, params=params, timeout=30)
            if resp.status_code in (429, 500, 502, 503, 504):
                wait_s = float(resp.headers.get("Retry-After", 1.5 * (attempt + 1)))
                time.sleep(min(wait_s, 10.0))
                continue
            resp.raise_for_status()
            x_trunc = resp.headers.get("X-Truncated", "").strip().lower()
            if x_trunc == "true":
                raise RuntimeError(f"XKDR response truncated (X-Truncated=true) for {resp.url}")
            raw_bytes = resp.content
            payload = json.loads(raw_bytes.decode("utf-8"))
            meta_trunc = isinstance(payload, dict) and payload.get("meta", {}).get("truncated") is True
            if meta_trunc:
                raise RuntimeError(f"XKDR payload meta.truncated=true for {resp.url}")
            # Strip any query params containing nothing sensitive (url without key)
            return payload, raw_bytes, resp.url
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            if attempt < retries - 1:
                time.sleep(1.0 * (attempt + 1))
    raise RuntimeError(f"Failed request to {url} after {retries} attempts: {last_err}") from last_err


def ingest_2024(
    repo_root: Path,
    station_ids: tuple[str, ...] = ALL_PILOT_STATION_IDS,
    year: int = 2024,
) -> dict[str, Any]:
    raw_dir = repo_root / "data" / "raw" / f"xkdr_{year}"
    processed_dir = repo_root / "data" / "processed"
    raw_dir.mkdir(parents=True, exist_ok=True)
    processed_dir.mkdir(parents=True, exist_ok=True)

    session = requests.Session()
    token, auth_mode = resolve_xkdr_token(session)
    headers = {"Authorization": f"Bearer {token}"}

    retrieved_utc = datetime.now(timezone.utc).isoformat()
    chunk_records: list[dict[str, Any]] = []

    meta_payload, meta_bytes, meta_url = fetch_json_checked(
        session, f"{XKDR_BASE_URL}/v1/meta", headers
    )
    (raw_dir / "meta.json").write_bytes(meta_bytes)

    stations_payload, stations_bytes, stations_url = fetch_json_checked(
        session,
        f"{XKDR_BASE_URL}/v1/stations",
        headers,
        params={"source": "cpcb_caaqm", "city": "Delhi"},
    )
    (raw_dir / "stations_delhi_cpcb.json").write_bytes(stations_bytes)

    params_payload, params_bytes, params_url = fetch_json_checked(
        session, f"{XKDR_BASE_URL}/v1/parameters", headers
    )
    (raw_dir / "parameters.json").write_bytes(params_bytes)

    total_rows = 0
    for station_id in station_ids:
        for month in range(1, 13):
            last_day = calendar.monthrange(year, month)[1]
            start_date = f"{year}-{month:02d}-01"
            end_date = f"{year}-{month:02d}-{last_day:02d}"
            query_params = {
                "station": station_id,
                "parameter": "PM2.5",
                "source": "cpcb_caaqm",
                "city": "Delhi",
                "start": start_date,
                "end": end_date,
                "agg": "raw",
                "format": "json",
                "limit": 10000,
            }
            payload, raw_bytes, req_url = fetch_json_checked(
                session, f"{XKDR_BASE_URL}/v1/measurements", headers, params=query_params
            )
            chunk_path = raw_dir / f"{station_id}_{year}_{month:02d}_pm25.json"
            chunk_path.write_bytes(raw_bytes)
            rows = payload.get("data", [])
            total_rows += len(rows)
            chunk_records.append(
                {
                    "stationId": station_id,
                    "isCore": station_id in CORE_STATION_IDS,
                    "month": f"{year}-{month:02d}",
                    "url": req_url,
                    "rows": len(rows),
                    "sha256": sha256_bytes(raw_bytes),
                    "truncated": False,
                }
            )

    manifest = {
        "schemaVersion": "1.0.0",
        "provider": "xkdr_india_air_quality_database",
        "sourceNetwork": "cpcb_caaqm",
        "citation": CITATION,
        "license": LICENSE_NAME,
        "licenseUrl": LICENSE_URL,
        "authMode": auth_mode,
        "retrievedAtUtc": retrieved_utc,
        "apiMeta": {
            "exportedAt": meta_payload.get("exported_at"),
            "schemaVersion": meta_payload.get("schema_version"),
            "timezoneNote": meta_payload.get("timezone_note"),
            "measurementsSummary": meta_payload.get("measurements"),
            "url": meta_url,
            "sha256": sha256_bytes(meta_bytes),
        },
        "stationsEndpoint": {
            "url": stations_url,
            "rowCount": len(stations_payload.get("data", [])),
            "sha256": sha256_bytes(stations_bytes),
        },
        "parametersEndpoint": {
            "url": params_url,
            "sha256": sha256_bytes(params_bytes),
        },
        "stationIds": list(station_ids),
        "coreStationIds": list(CORE_STATION_IDS),
        "parameter": "PM2.5",
        "year": year,
        "totalRawRows": total_rows,
        "chunkCount": len(chunk_records),
        "chunks": chunk_records,
    }
    manifest_path = processed_dir / "source_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    result = ingest_2024(root)
    print(
        f"Ingested {result['totalRawRows']} raw PM2.5 rows across "
        f"{result['chunkCount']} chunks (authMode={result['authMode']})."
    )
