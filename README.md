# Overcast XI — Global Clean-Air Window & Multi-Agent Voice Platform

> **Know the cleanest hours to go outside — anywhere on Earth — backed by real AWS Step Functions orchestration, bilingual Amazon Polly voice briefings, Amazon SNS alerts, and leak-free conformal ML guardrails.**

- **Live Deployed App (`ap-southeast-2`):** https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com
- **Live CloudWatch Ops Dashboard:** [OvercastXiOpsDashboard (`ap-southeast-2`)](https://ap-southeast-2.console.aws.amazon.com/cloudwatch/home?region=ap-southeast-2#dashboards:name=OvercastXiOpsDashboard)
- **Built for:** WeMakeDevs × AWS Winter Hacks (Bharat Builds Tour Event 03)

---

## What Overcast XI Does

1. **Global Clean-Air Window, Multi-Source Satellite Telemetry & 72h Causal ML/DL Arena (`Explore`):** Search any city worldwide, save pinned cities, compare two cities side-by-side, inspect real-time **PM2.5, PM10, NO₂, O₃, SO₂, CO, Dust, Satellite Aerosol Optical Depth (`AOD 550nm`), Methane (`CH₄`), Terrain Elevation, Visibility & Planetary Boundary-Layer (PBL) Inversion** metrics across Today (`0–24h`), Tomorrow (`24–48h`), and **Past 72h History** (`past_days=3`). Features an activity-specific **60-Minute Inhaled Lung Dose & N95 Protection Calculator** (`Berkeley Earth cig/day eq`), **Source Attribution Fingerprint**, live **NASA EONET Earth Observatory Hazard Watch** (wildfires, dust, volcanic plumes), one-click `.ics` export, live out-of-sample rolling 3h-ahead backtesting (`MAE`, `RMSE`, skill vs persistence, `72h CITY WINNER ★`) across **6 genuine ML & DL models** (`XGBoost Quantile Conformal`, `BiLSTM-CNN`, `TFT Multi-Head Attention`, `Physics-Informed PINN ODE`, `Online L2 Ridge Solver`, `16-Tree Bootstrap`), plus **English (`en-IN`)** / **Hindi (`hi-IN`)** Amazon Polly briefings.
2. **Always-On JEV Autonomous AI Co-Pilot (`JEV AI` Orb):** Available on every screen to fly the 3D map directly to global landmarks (`Marine Drive`, `Shibuya`, `Sydney Opera House`, etc.), compare cities, diagnose pollution sources & satellite AOD (`Why This Pollution?`), compute 60-minute lung dose & 72h model winners + NASA EONET hazards (`Lung Dose & 72h Winner`), explain live ML/DL drivers, run AWS Step Functions + SNS briefings in Hindi/English, and speak via Amazon Polly.
3. **Bilingual Multi-Agent Voice & SNS Dispatch (`Team & Voice`):** Four coordinated agents (`SensorScoutAgent`, `OpenSourceModelJudgeAgent`, `LogisticsDispatchAgent`, `VoicePhoneAgent`) verify live global or 09:00 IST causal CPCB telemetry, benchmark open-source estimators, execute **AWS Step Functions Express (`OvercastAgentWorkflow`)**, publish **Amazon SNS** alerts, persist state to **Amazon DynamoDB**, and place a live audio briefing on an interactive squad iPhone desk via **Amazon Polly**.
4. **Blended Volumetric 3D Air Map & 24h Dispersion Scrubber (`3D Map`):** MapLibre GL JS 3D city twin with full building extrusions (`minzoom 11.8`), MapLibre v5 atmospheric sky/fog blending, a **24h Global Dispersion Scrubber (`Play 24h Dispersion`)** animating downwind heatmaps, translucent 3D landmark plume columns (`Marine Drive`, `BKC`, `Hyde Park`, `Central Park`, `Shibuya`, or auto-synthesized 4-sector zones), wind stream advection, and diurnal sun lighting, plus a one-click switcher back to the **NW Delhi CPCB Pilot**.
5. **Scientific Holdout Rigor (`Science`):** On `28/31` sealed December 2024 mornings across north-west Delhi (`Pitampura`, `Major Dhyan Chand Sports Complex`, `Rohini Sec 14`), calibrated XGBoost quantile Model `D` (conformal threshold `T = 122.79 µg/m³ + 5.0 µg/m³` practical margin) enforced `0` harmful switches, while `CompareLambda` vs `RevealLambda` prefix isolation prevents any future truth leakage via explicit IAM `Deny` rules.
6. **Core Distributed Systems Control Plane (`Platform`):** Real production fault-tolerance and observability stack in [resilience.ts](backend/src/resilience.ts) & [SystemView.tsx](web/src/components/SystemView.tsx): `SingleflightGroup` request coalescing (verified live `32 → 1` burst / `96.9%` offload), bounded `BulkheadSemaphore` (`6` concurrent / `24` queued), 3-state `CircuitBreaker` (`CLOSED`/`OPEN`/`HALF_OPEN`) with AWS decorrelated-jitter retries and cross-Lambda **Chaos Injection**, **Multi-Tier L1 LRU + L2 DynamoDB TTL (`ExploreCacheTable`) + Stale-While-Revalidate (SWR)** cache, live **AWS S3 IAM `DENY` Probe (`HTTP 403 AccessDenied`)**, and an append-only **SHA-256 Hash-Chained Audit Ledger**.
7. **Real-World 3D Satellite Aerial & Parametric Broadcast Studio (`Explore` & `JEV AI`):** Every user question maps to one of **5 deterministic broadcast templates** (`Clean Window`, `City Duel`, `Pollution Forensics`, `Model Arena`, `Squad Dispatch`) flying a smooth drone orbit over the **actual city via Esri World Imagery satellite tiles + OpenFreeMap 3D extruded OpenStreetMap buildings** ([realWorldMapBackdrop.ts](web/src/video/realWorldMapBackdrop.ts)), overlaid with transparent Three.js volumetric weather shaders (`Snowfall`, `Rain Storm` with lightning, `Smog & Haze` below the **3D PBL inversion lid**, `Clear Sky`, and silk `Wind Flow` ribbons) in [weather3DScene.ts](web/src/video/weather3DScene.ts) & [broadcastTemplates.ts](web/src/video/broadcastTemplates.ts) (`16:9` wide & `9:16` vertical Reels/WhatsApp Status) with synced bilingual **Amazon Polly** voiceover and one-click client-side **WebCodecs H.264/AAC `.mp4`** export via `mediabunny` ([videoExporter.ts](web/src/video/videoExporter.ts)).

---

## Visual Product Tour (Captured Live from AWS Deployment)

| Lung Load, Source Fingerprint & NASA Watch (`Explore`) | 72h Backtest Winner & 6-Model ML/DL Arena (`Explore`) |
|---|---|
| ![Explore Lung Dose & Source Fingerprint](docs/screenshots/explore-global.png) | ![72h Trend & 6-Model ML/DL Winner](docs/screenshots/explore-arena-72h.png) |
| **Volumetric 3D Places & 24h Scrubber (`3D Map`)** | **Bilingual Voice Agents & SNS (`Team & Voice`)** |
| ![Volumetric 3D Map View](docs/screenshots/3d-world-global.png) | ![Voice Agents & Hindi Polly View](docs/screenshots/voice-agents-hindi.png) |
| **JEV Co-Pilot Over Marine Drive 3D (`JEV AI`)** | **AWS Serverless Telemetry (`Platform`)** |
| ![JEV Co-Pilot 3D View](docs/screenshots/jev-copilot-3d.png) | ![AWS Platform Telemetry View](docs/screenshots/platform-aws.png) |
| **Parametric Data-to-Video Broadcast Studio (`16:9` & `9:16` MP4)** | |
| ![Parametric Broadcast Video Studio View](docs/screenshots/broadcast-video-studio.png) | |

---

## Live AWS Serverless Architecture (10 Services in `ap-southeast-2`)

```mermaid
flowchart LR
  User["Browser / Mobile App"] -->|"HTTPS"| APIGW["Amazon API Gateway HTTP API v2"]

  APIGW -->|"/ , /assets/*"| WebShell["WebShellLambda"]
  WebShell -->|"No-cache index.html + gzip"| WebS3["S3 WebAssetsBucket"]

  APIGW -->|"/api/geocode, /api/explore, /api/live, /api/route, /api/engineering/*"| LiveProxy["LiveProxyLambda (Singleflight + Breakers)"]
  LiveProxy -->|"Open-Meteo CAMS + Elevation + NASA EONET + OSRM"| External["Open-Meteo, NASA EONET & OSRM"]
  LiveProxy -->|"L2 TTL + Chaos Overrides"| DDBCache["DynamoDB ExploreCacheTable"]

  APIGW -->|"/api/compare, /api/snapshots, /api/evaluation, /api/spatial, /api/system, /api/system/probe-iam-deny"| Compare["CompareLambda (LRU + SHA-256 Ledger)"]
  APIGW -->|"/api/reveal/*"| Reveal["RevealLambda"]
  Compare -->|"ALLOW snapshots/*, eval/* · DENY outcomes/*"| DataS3["S3 DataArtifactsBucket"]
  Reveal -->|"ALLOW outcomes/* · DENY snapshots/*, eval/*"| DataS3

  APIGW -->|"/api/captain/*"| Captain["CaptainLambda"]
  Captain -->|"JWT Auth"| Cognito["Amazon Cognito UserPool"]
  Captain -->|"Profiles & RSVPs"| DDBState["DynamoDB CaptainStateTable"]
  APIGW -->|"/api/coach"| Coach["CoachLambda"]

  APIGW -->|"/api/voice"| Voice["VoiceAgentLambda"]
  Voice -->|"Arjun/Kiara en-IN Gen + Kajal hi-IN Neural"| Polly["Amazon Polly"]

  APIGW -->|"/api/agent/run, /api/agent/subscribe"| Agent["AgentOrchestratorLambda"]
  Agent -->|"StartSyncExecution"| SFN["AWS Step Functions Express"]
  Agent -->|"Publish / Subscribe"| SNS["Amazon SNS SquadAlertsTopic"]
  Agent -->|"Audit Run"| DDBState
  Agent -->|"Voice Synthesis"| Polly

  EB["EventBridge Hourly Schedule"] -->|"Every 1h"| Ingest["IngestLambda + SQS DLQ"]
  Ingest -->|"Immutable Digest"| DataS3
  Ingest -->|"Conditional CAS Write"| DDBPtr["DynamoDB CityPointerTable"]

  APIGW -.->|"EMF + Metrics"| CW["Amazon CloudWatch OvercastXiOpsDashboard"]
```

### Architectural & Safety Highlights

* **Zero Hindsight Leakage & Live IAM Proof (`CompareLambda` vs `RevealLambda`):** `CompareLambda` has explicit IAM `DENY` on `outcomes/*` (provable live via `GET /api/system/probe-iam-deny` returning AWS S3 `403 AccessDenied`), while `RevealLambda` has explicit IAM `DENY` on `snapshots/*` and `eval/*` in [infra/lib/overcast-xi-stack.ts](infra/lib/overcast-xi-stack.ts).
* **Resilient Multi-Tier Edge & Upstream Isolation:** `SingleflightGroup` collapses concurrent identical city lookups into 1 upstream call backed by a 6-slot `BulkheadSemaphore`, 3-state `CircuitBreaker`s, AWS decorrelated-jitter retries, and L1 LRU + L2 DynamoDB TTL (`ExploreCacheTable`) with Stale-While-Revalidate (SWR) fallback.
* **Cryptographic Decision Integrity:** Every `POST /api/compare` decision is appended to a tamper-evident **SHA-256 Hash-Chained Audit Ledger** surfaced live in the `Platform` tab alongside CloudWatch EMF metrics.
* **Decoupled Ingestion & Monotonic CAS Pointers:** EventBridge triggers `IngestLambda` hourly to write immutable CAMS snapshots to S3 and advance `DynamoDB CityPointerTable` only when `attribute_not_exists(issueEpoch) OR issueEpoch < :newIssueEpoch`.
* **Fresh Asset Delivery + Free-Tier Resilience:** `WebShellLambda` caches immutable content-hashed `assets/*` in memory while always reading fresh `index.html` from S3, and the client API layer enforces a bounded request queue (`MAX_INFLIGHT = 3`) with backoff retries on transient `503`/`429` bursts.

---

## Key Verified Scientific Findings (NW Delhi 2024 Pilot)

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

## Local Quickstart & AWS CDK Deployment (`ap-southeast-2`)

```bash
# 1. Python pipeline & integrity tests
uv venv .venv && uv pip install --python .venv/bin/python -r requirements.lock
.venv/bin/pytest -v

# 2. Build & test all TypeScript workspaces
npm install
npm run build --workspace=shared
npm run test --workspace=backend
npm run bundle:lambda --workspace=backend
npm run build --workspace=web

# 3. Run local backend + frontend dev servers
PORT=8787 LOCAL_DATA_DIR=$PWD/data npm run dev --workspace=backend
npm run dev --workspace=web -- --host 127.0.0.1 --port 5173

# 4. Deploy full serverless stack & static assets to AWS (selected Region: ap-southeast-2)
cd infra && npx cdk deploy OvercastXiStack --require-approval never
aws s3 sync ../web/dist s3://<WebAssetsBucket> --delete --region ap-southeast-2
```

See [infra/scripts/deploy_and_teardown.md](infra/scripts/deploy_and_teardown.md) for deployment notes and IAM isolation checks ([infra/scripts/verify_iam_isolation.sh](infra/scripts/verify_iam_isolation.sh)).

---

## Data & License Attributions

- **Air Quality Data:** Ayush Patnaik, *India Air Quality Database*, XKDR Forum, 2026, DOI `10.5281/zenodo.24869180` ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)); underlying network **CPCB CAAQM**; live global atmospheric forecast via **Open-Meteo CAMS / ECMWF** ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- **Maps & Routing:** © OpenStreetMap contributors, OpenFreeMap vector tiles, and OSRM street-following routes.
- **Venue References:** Delhi Development Authority (DDA) Sports Facilities and dated complex brochures (reference only; not live bookings).
