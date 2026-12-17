# Overcast XI — Global Clean-Air Window & Multi-Agent Voice Platform

> **Know the cleanest hours to go outside — anywhere on Earth — backed by real AWS Step Functions orchestration, bilingual Amazon Polly voice briefings, Amazon SNS alerts, and leak-free conformal ML guardrails.**

- **Live Deployed App (`ap-southeast-2`):** https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com
- **Live CloudWatch Ops Dashboard:** [OvercastXiOpsDashboard (`ap-southeast-2`)](https://ap-southeast-2.console.aws.amazon.com/cloudwatch/home?region=ap-southeast-2#dashboards:name=OvercastXiOpsDashboard)
- **Built for:** WeMakeDevs × AWS Winter Hacks (Bharat Builds Tour Event 03)

---

## What Overcast XI Does

1. **Global Clean-Air Window & Activity Planner (`Explore`):** Search any city worldwide (or use GPS), choose from **6 everyday activity profiles** (`Running & Cycling`, `Team Sports`, `Kids & School`, `Senior Walk`, `Outdoor Commute`, `Asthma / Sensitive`), score the full 24-hour Open-Meteo CAMS PM2.5 / US AQI / UV / wind dispersion curve, identify the optimal 2-hour daytime outdoor window with percentage exposure reduction, and play an instant **English (`en-IN` Generative)** or **Hindi (`hi-IN` Neural)** voice briefing.
2. **Bilingual Multi-Agent Voice & SNS Dispatch (`Team & Voice`):** Four coordinated agents (`SensorScoutAgent`, `OpenSourceModelJudgeAgent`, `LogisticsDispatchAgent`, `VoicePhoneAgent`) verify live global or 09:00 IST causal CPCB telemetry, benchmark 4 open-source statistical & gradient-boosted estimators, execute **AWS Step Functions Express (`OvercastAgentWorkflow`)**, publish **Amazon SNS** email/squad alerts, persist state to **Amazon DynamoDB**, and place a live audio briefing on an interactive squad iPhone desk via **Amazon Polly**.
3. **Interactive Global & Pilot 3D Air Map (`3D Map`):** MapLibre GL JS 3D city twin that automatically flies to whichever global city you searched — rendering real-time wind dispersion streams and a pulsing clean-air beacon — alongside a one-click switcher back to the **NW Delhi CPCB Pilot** (3 DDA complexes, 4 CPCB station towers, Pitampura 235m TV tower, street-following OSRM team routing, `06:00 → 14:00 IST` scrubbable replay, and an accessible WGS84 SVG fallback).
4. **Scientific Holdout Rigor (`Science`):** On `28/31` sealed December 2024 mornings across north-west Delhi (`Pitampura`, `Major Dhyan Chand Sports Complex`, `Rohini Sec 14`), calibrated XGBoost quantile Model `D` (conformal threshold `T = 122.79 µg/m³ + 5.0 µg/m³` practical margin) enforced `0` harmful switches, while `CompareLambda` vs `RevealLambda` prefix isolation prevents any future truth leakage via explicit IAM `Deny` rules.

---

## Visual Product Tour (Captured Live from AWS Deployment)

| Global Clean-Air Planner (`Explore`) | Bilingual Voice Agents & Open-Source ML (`Team & Voice`) |
|---|---|
| ![Global Explore View](docs/screenshots/explore-global.png) | ![Voice Agents & Hindi Polly View](docs/screenshots/voice-agents-hindi.png) |
| **Global 3D Air Map (`3D Map`)** | **AWS Serverless Telemetry (`Platform`)** |
| ![Global 3D Map View](docs/screenshots/3d-world-global.png) | ![AWS Platform Telemetry View](docs/screenshots/platform-aws.png) |

---

## Live AWS Serverless Architecture (10 Services in `ap-southeast-2`)

```mermaid
flowchart LR
  User["Browser / Mobile App"] -->|"HTTPS"| APIGW["Amazon API Gateway HTTP API v2"]

  APIGW -->|"/ , /assets/*"| WebShell["WebShellLambda"]
  WebShell -->|"No-cache index.html + gzip"| WebS3["S3 WebAssetsBucket"]

  APIGW -->|"/api/geocode, /api/explore, /api/live, /api/route"| LiveProxy["LiveProxyLambda"]
  LiveProxy -->|"Open-Meteo CAMS + OSRM"| External["Open-Meteo & OSRM"]

  APIGW -->|"/api/compare, /api/snapshots, /api/evaluation, /api/spatial, /api/system"| Compare["CompareLambda"]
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

* **Zero Hindsight Leakage (`CompareLambda` vs `RevealLambda`):** `CompareLambda` has explicit IAM `DENY` on `outcomes/*`, while `RevealLambda` has explicit IAM `DENY` on `snapshots/*` and `eval/*` in [infra/lib/overcast-xi-stack.ts](infra/lib/overcast-xi-stack.ts).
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
