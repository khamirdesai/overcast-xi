# Overcast XI — Clear Air Window

**“Would changing our hour help more than changing our ground?”**

Overcast XI is an access-aware practice planner for a Delhi campus cricket captain deciding at 09:00 IST which one-hour net session (`11:00`, `12:00`, or `13:00` IST) and ground to use during winter smog. Built for **WeMakeDevs × AWS Winter Hacks (Bharat Builds Tour Event 03, Dec 17–20, 2026)**.

---

## Abstract

During winter smog in Delhi, campus cricket captains need to decide whether moving practice changes the evidence. Overcast XI compares three north-west Delhi DDA sports complexes (Pitampura, Rohini Sector 14, and Major Dhyan Chand Sports Complex, Ashok Vihar) across three one-hour starts (`11:00`, `12:00`, and `13:00` IST), showing how far each CPCB monitor is (`1.60–2.60 km`) and when it reported. AWS Lambda checks the available observations and flags shared (`site_1434` Wazirpur serving both Pitampura and Ashok Vihar) or stale (`> 120 min`) evidence. On `28/31` held-out December 2024 mornings, calibrated XGBoost quantile Model `D` (withheld by November's `T = 122.79 µg/m³` + `5.0 µg/m³` overstatement screen) produced `66.3 µg/m³` mean regret with `0` switches and `0` harmful switches against frozen `unchanged` (`66.3 µg/m³`), while post-hoc Rule `B` (21-day same-hour median) achieved `2.6 µg/m³` regret (`28` switches, `1` harmful) despite `134.2 µg/m³` MAE. No switch was justified under the pre-registered calibration screen due to November-to-December distribution shift (80% interval coverage dropped from `90.2%` in October to `58.0%` in December). The comparison uses monitor readings and cannot establish conditions at a pitch.

---

## Key Verified Findings

| Metric / Test | Measured Result | Reference File |
|---|---|---|
| **2024 XKDR CPCB Data Audit** | `68,210` clean rows across 8 NW Delhi stations (`34,266 / 35,136` core cells; `5,756 / 5,856` Nov–Dec) | [audit_report.json](data/processed/audit_report.json) |
| **Shared Monitor Finding** | Pitampura (`1.60 km`) and Major Dhyan Chand, Ashok Vihar (`1.78 km`) both map to `site_1434` (Wazirpur), with `site_1420` (Ashok Vihar) as runner-up (`1.93 km`, within `0.25 km` sensitivity gate) | [station_mapping.json](data/processed/station_mapping.json) |
| **October Selection (`23/31`)** | Strongest simple rule `B` (`9.4 µg/m³` regret); ML `D` promoted (`4.3 µg/m³` regret, `34.3 µg/m³` MAE, `90.2%` 80%-band coverage, `0` crossings) | [summary.json](data/eval/summary.json) |
| **November Calibration (`28/30`)** | Empirical `k = 27` overstatement allowance `T = 122.79 µg/m³` (+ `5.0 µg/m³` practical margin) | [summary.json](data/eval/summary.json) |
| **Sealed December Holdout (`28/31`)** | `unchanged`: `66.3 µg/m³`; `D_raw`: `30.3 µg/m³` (`25` switches, `5` harmful); `D` calibrated: `66.3 µg/m³` (`0` switches, `0` harmful, `27` missed useful changes); post-hoc `B`: `2.6 µg/m³` (`28` switches, `1` harmful) | [december_holdout_first_run.json](data/eval/december_holdout_first_run.json) |
| **Spatial Proxy Test (`site_1434 → site_1420`, `1.66 km`)** | Full year 2024: `338/366` matched triads, `75.4%` preferred-hour agreement, `13.75 µg/m³` median abs diff (`43.53` p90), `1.82 µg/m³` mean regret | [spatial_test.json](data/eval/spatial_test.json) |
| **Local Concurrency Benchmark** | `0` upstream provider calls during reads; `2.93 ms` cold start; warm p95 `1.17 ms` (`1` req), `5.99 ms` (`10`), `30.33 ms` (`100`), `0` errors | [local_benchmark.json](data/eval/local_benchmark.json) |

---

## Architecture & AWS Isolation

```
Offline / Scheduled Ingest (Python)
  └─> Private S3 Data Bucket
        ├── snapshots/*   <── Read-only CompareLambda (explicit DENY on outcomes/*)
        ├── eval/*        <── Read-only CompareLambda
        └── outcomes/*    <── Read-only RevealLambda  (explicit DENY on snapshots/*)

Browser (React + TypeScript + MapLibre GL JS 3D + WGS84 SVG Plot Fallback)
  ├── Static Shell ── CloudFront + OAC ── Private S3 Web Bucket (Editorial Daylight Design System — DESIGN.md)
  ├── Six Views: Home · Live Demo (Captain <-> Player iPhone RSVP) · 3D Studio (Day/Night) · Models · Rules · AWS
  ├── /api/compare, /api/snapshots, /api/evaluation, /api/spatial, /api/system ── CompareLambda
  ├── /api/reveal/{id} ── RevealLambda (bounded actuals + 06:00–14:00 replay timeline)
  ├── /api/live, /api/route ── LiveProxyLambda (cached Open-Meteo CAMS + OSRM Delhi driving routes)
  ├── /api/captain/* ── CaptainLambda (Amazon Cognito + DynamoDB CaptainStateTable: profiles, .ics & squad RSVPs)
  └── /api/coach ── CoachLambda (Amazon Bedrock Converse API / grounded deterministic policy explainer)
```

- **Autonomous Live + Morning Replay Modes**: On load, the frontend autonomously fetches `GET /api/live` (Open-Meteo CAMS/ECMWF atmospheric model + live NW Delhi wind/temperature, clearly labelled `LIVE MODELLED`, distinct from calibrated CPCB sensors) alongside `GET /api/route` (street-following OSRM driving routes with animated team routing and optional browser geolocation). Switching to `REPLAY · 2024 CPCB` runs causal 09:00 IST decision comparisons and lets the captain scrub/play the morning `06:00 → 14:00 IST` CPCB evolution across 3D extruded PM2.5 station towers, Pitampura TV Tower (`235m`), cricket stadium bowls, and diurnal sun lighting.
- **Compare vs Reveal Isolation**: `CompareLambda` (`backend/src/compareHandler.ts`) can never read `outcomes/*`, enforced by explicit IAM `Deny` statements in both [infra/lib/overcast-xi-stack.ts](infra/lib/overcast-xi-stack.ts) and [infra/template.yaml](infra/template.yaml). Future outcomes are never shipped in snapshot payloads or prefetched on load.
- **Zero-WebGL / Zero-Tile Fallback**: [DelhiMap.tsx](web/src/components/DelhiMap.tsx) renders over OpenFreeMap vector tiles with no political boundaries and automatic/manual fallback to [CoordinatePlotFallback.tsx](web/src/components/CoordinatePlotFallback.tsx), keeping every comparison and accessibility control accessible.

---

## Redacted Decision Example (`2024-12-05` at `09:00 IST`)

- **Snapshot**: `delhi-2024-12-05-0900ist` (`REPLAY`, simulated 60-min publication delay, cutoff `08:00 IST`)
- **Incumbent**: `Pitampura Sports Complex` at `11:00–12:00 IST` → `site_1434` (Wazirpur, `1.60 km`, obs `89.0 µg/m³`, `60 min` old, `D` estimate `114.67 µg/m³`, 80% band `74.69–170.06`)
- **Shared Monitor Tie**: `Ashok Vihar (MDCSC)` at `11:00 IST` also maps to `site_1434` (`1.78 km`) → `SHARED_MONITOR` tie (`0.0 µg/m³` gain). Toggling `"Check another station"` compares runner-up `site_1420` (`Ashok Vihar`, `1.93 km`, obs `73.0 µg/m³`) and flags sensitivity.
- **Decision**: `No clear reason to change — keep current plan.`
- **Later Revealed Actuals (`/api/reveal/delhi-2024-12-05-0900ist`)**: Wazirpur `11:00` measured `85.0 µg/m³`, `12:00` `73.0 µg/m³`, `13:00` `58.0 µg/m³`; Rohini `13:00` measured `50.0 µg/m³`.

---

## Local Quickstart & Verification

```bash
# 1. Python pipeline & integrity tests
uv venv .venv && uv pip install --python .venv/bin/python -r requirements.lock
.venv/bin/pytest -v

# 2. Build & test TypeScript workspaces
npm install
npm run build --workspace=shared
npm run build --workspace=backend
npm run bundle:lambda --workspace=backend
npm test --workspace=backend
npm run build --workspace=web
npm run build --workspace=infra && npm run synth --workspace=infra > /dev/null

# 3. Run local API + Vite UI
PORT=8787 LOCAL_DATA_DIR=$PWD/data npm run dev --workspace=backend
npm run dev --workspace=web -- --host 127.0.0.1 --port 5173
```

See [infra/scripts/deploy_and_teardown.md](infra/scripts/deploy_and_teardown.md) for AWS deployment (`ap-south-1`), rollback, and negative IAM verification (`infra/scripts/verify_iam_isolation.sh`).

---

## Data & License Attributions

- **Air Quality Data**: Ayush Patnaik, *India Air Quality Database*, XKDR Forum, 2026, DOI `10.5281/zenodo.24869180` ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)); underlying network **CPCB CAAQM**; autonomous live modelled overlay via **Open-Meteo CAMS/ECMWF** ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- **Maps & Routing**: © OpenStreetMap contributors, OpenFreeMap vector tiles, and OSRM street-following routes.
- **Venue References**: Delhi Development Authority (DDA) Sports Facilities and dated complex brochures (reference only; not live bookings).
