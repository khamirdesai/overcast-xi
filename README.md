# Overcast XI — Global Clean-Air Window, Multi-User Swarm & Real-World 3D Aerial Broadcast

> **Know the cleanest hours to step outside — anywhere on Earth — orchestrated across 16 live AWS services (`ap-southeast-2`), fail-closed AWS Cedar policy guardrails (`GYFcYUWDui9diiBGP2696R`), a real-time Multi-User Swarm Command Center, bilingual Amazon Polly voice briefings, leak-free conformal ML/DL backtesting, and real-world Esri Satellite + 3D OpenStreetMap broadcast video generation.**

- **1-Click Zero-Login Judge Tour (`ap-southeast-2`):** https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com/judge
- **Live Deployed App (`ap-southeast-2`):** https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com
- **Live AWS Cedar Policy Store (Verified Permissions):** `GYFcYUWDui9diiBGP2696R` ([policies/overcast-xi.cedar](policies/overcast-xi.cedar))
- **Live CloudWatch Ops Dashboard (`ap-southeast-2`):** [OvercastXiOpsDashboard](https://ap-southeast-2.console.aws.amazon.com/cloudwatch/home?region=ap-southeast-2#dashboards:name=OvercastXiOpsDashboard)
- **Live Composite SLO Alarm (`ap-southeast-2`):** `OvercastXiSloCompositeAlarm`
- **Built for:** WeMakeDevs × AWS Winter Hacks (Bharat Builds Tour Event 03)

---

## Judge Fast-Track Evaluation Matrix

| Judge Lens | Where to Click in the Live App | Verified Proof Points |
|---|---|---|
| **Distributed Systems, Cloud & SRE** *(Netflix, Uber, Amazon, Mastercard SRE, DevOps/AIOps, Cloud)* | **`/judge`**, **`Platform`** & **`Swarm & Users`** tabs | **16 live AWS services** via CDK (`ap-southeast-2`): **Amazon Verified Permissions (AWS Cedar)** fail-closed policy store (`GYFcYUWDui9diiBGP2696R`) proving real `ALLOW` + `DENY` (`10–84 ms`), `SingleflightGroup` (`32→1`, `96.9%` offload), `BulkheadSemaphore`, 3-state `CircuitBreaker` + cross-Lambda Chaos, live **AWS S3 `HTTP 403 AccessDenied`** IAM proof (`GET /api/system/probe-iam-deny`), **AWS X-Ray Active Tracing** (`Sampled=1`), **SSM Parameter Store** runtime config, **KMS CMK + Secrets Manager HMAC-SHA256**, **SQS** fan-out queue, **SHA-256 hash-chained audit ledger**, and **CloudWatch Composite SLO Alarm**. |
| **Data Engineering, ML/DL & AI Agents** *(Meta, Unity SF, Qualcomm, Ex-Google, AI Founders/CTOs)* | **`Explore`**, **`Science`** & **`Swarm & Users`** tabs | `68,210` clean CPCB rows; **live out-of-sample 72h rolling backtesting** across 6 genuine ML/DL models (`XGBoost Quantile Conformal`, `BiLSTM-CNN`, `TFT Multi-Head Attention`, `PINN Box-Dispersion ODE`, `Online L2 Ridge`, `16-Tree Bootstrap`); **`0` harmful switches across `28/31` sealed December mornings** (`T = 122.79 + 5.0 µg/m³`); Step Functions Express 4-agent orchestrator + **JEV AI** co-pilot. |
| **3D Graphics, Product UX & DevRel** *(Adobe PM/CS, Unity SF, Startup CEOs, Mobile Lead, DevRel)* | **`Watch Custom Video Brief`**, **`3D Map`** & **`Swarm & Users`** tabs | **Real-world Esri World Imagery + OpenFreeMap 3D extruded OpenStreetMap buildings** flying smooth drone orbits over `(lat, lon)` under transparent Three.js volumetric weather shaders (`Snowfall`, `Rain Storm`, `Smog & Haze` + **3D PBL inversion dome**, `Wind Flow` ribbons, `Clear Sky`) with one-click client-side **WebCodecs H.264/AAC `.mp4`** export (`16:9` & `9:16` Reels); animated 6-stage Bezier Swarm Workflow DAG; bilingual **English/Hindi Polly** phone desk; **`0px` overflow at `360×800`**. |

---

## What Overcast XI Does

1. **Global Clean-Air Window, Satellite Telemetry & 72h Causal ML/DL Arena (`Explore`):** Search any city worldwide, compare two cities side-by-side, inspect real-time **PM2.5, PM10, NO₂, O₃, SO₂, CO, Dust, Satellite AOD (`550nm`), Methane (`CH₄`), Terrain Elevation, Visibility & PBL Inversion depth** across Today (`0–24h`), Tomorrow (`24–48h`), and **Past 72h History** (`past_days=3`). Includes an activity-specific **60-Minute Inhaled Lung Dose & N95 Calculator**, **Source Attribution Fingerprint**, live **NASA EONET Hazard Watch**, `.ics` export, and live out-of-sample 72h rolling backtesting across **6 ML & DL models**.
2. **Multi-User Swarm Agents & Visual Workflow Command Center (`Swarm & Users`):** Live real-time command center tracking **6 concurrent user cohorts** (*Morning Runners Club*, *School Bus Dispatch*, *Cricket & Turf Squads*, *Asthma & Sensitive Clinic*, *Outdoor Commuters*, *Citizen Sensor Watchdogs*). Includes an **animated 6-stage dark-mode Bezier DAG** with clickable Node Telemetry Inspectors, live **"+ Check In Live"** actions persisted to **KMS-encrypted DynamoDB (`SwarmActivityTable`)**, **"Launch Live AWS Swarm Wave"** executing **Step Functions Express + Amazon SQS (`SwarmDispatchQueue`) + Secrets Manager HMAC-SHA256 + SSM Parameter Store + Amazon SNS + AWS X-Ray Active Tracing**, an interactive **Community Exposure-Shift Chart**, and a **Cryptographic Audit & X-Ray Trace Feed**.
3. **Real-World 3D Satellite Aerial & Parametric Broadcast Studio (`Explore` & `JEV AI`):** Every user question routes to one of **5 deterministic broadcast templates** (`Clean Window`, `City Duel`, `Pollution Forensics`, `Model Arena`, `Squad Dispatch`) flying a smooth drone orbit over the **actual city via Esri World Imagery satellite tiles + OpenFreeMap 3D extruded OpenStreetMap buildings** ([realWorldMapBackdrop.ts](web/src/video/realWorldMapBackdrop.ts)), overlaid with transparent Three.js volumetric weather shaders in [weather3DScene.ts](web/src/video/weather3DScene.ts) & [broadcastTemplates.ts](web/src/video/broadcastTemplates.ts) (`16:9` wide & `9:16` vertical Reels) with synced bilingual **Amazon Polly** voiceover and one-click client-side **WebCodecs H.264/AAC `.mp4`** export via `mediabunny` ([videoExporter.ts](web/src/video/videoExporter.ts)).
4. **Always-On JEV Autonomous AI Co-Pilot (`JEV AI` Orb):** Flies the 3D map to global landmarks, compares cities, diagnoses pollution sources & satellite AOD, computes lung dose & 72h model winners + NASA EONET hazards, executes AWS Step Functions + SNS briefings in Hindi/English, and speaks aloud via Amazon Polly.
5. **Bilingual Multi-Agent Voice & SNS Dispatch (`Team & Voice`):** Four coordinated agents (`SensorScoutAgent`, `OpenSourceModelJudgeAgent`, `LogisticsDispatchAgent`, `VoicePhoneAgent`) execute **AWS Step Functions Express (`OvercastAgentWorkflow`)**, publish **Amazon SNS** alerts, persist squad RSVPs to **Amazon DynamoDB**, and place bilingual **English (`en-IN`) / Hindi (`hi-IN`)** audio briefings on an interactive squad phone desk.
6. **Volumetric 3D Air Map & 24h Dispersion Scrubber (`3D Map`):** MapLibre GL JS 3D city twin with building extrusions, atmospheric sky/fog blending, a **24h Global Dispersion Scrubber**, landmark plume columns, wind streamlines, and a one-click switcher back to the **NW Delhi CPCB Pilot**.
7. **Core Distributed Systems Control Plane (`Platform`):** Live fault-tolerance engineering in [resilience.ts](backend/src/resilience.ts) & [SystemView.tsx](web/src/components/SystemView.tsx): `SingleflightGroup` (`32 → 1` burst / `96.9%` offload), `BulkheadSemaphore` (`6` concurrent / `24` queued), 3-state `CircuitBreaker` + cross-Lambda **Chaos Injection**, **L1 LRU + L2 DynamoDB TTL (`ExploreCacheTable`) SWR** cache, live **AWS S3 IAM `DENY` Probe (`HTTP 403 AccessDenied`)**, and an append-only **SHA-256 Hash-Chained Audit Ledger**.
8. **Scientific Holdout Rigor (`Science`):** On `28/31` sealed December 2024 mornings across NW Delhi (`Pitampura`, `Major Dhyan Chand Sports Complex`, `Rohini Sec 14`), calibrated XGBoost quantile Model `D` (`T = 122.79 + 5.0 µg/m³` practical margin) enforced `0` harmful switches with explicit IAM prefix isolation between `CompareLambda` and `RevealLambda`.

---

## Visual Product Tour (Captured Live from AWS Deployment)

| Multi-User Swarm & 15-AWS Workflow (`Swarm & Users`) | Real-World 3D Satellite Broadcast Studio (`16:9` & `9:16` MP4) |
|---|---|
| ![Multi-User Swarm & Live Workflow Dashboard](docs/screenshots/swarm-users-dashboard.png) | ![Real-World 3D Satellite Broadcast Video Studio](docs/screenshots/broadcast-video-studio.png) |
| **Lung Load, Source Fingerprint & NASA Watch (`Explore`)** | **72h Backtest Winner & 6-Model ML/DL Arena (`Explore`)** |
| ![Explore Lung Dose & Source Fingerprint](docs/screenshots/explore-global.png) | ![72h Trend & 6-Model ML/DL Winner](docs/screenshots/explore-arena-72h.png) |
| **Volumetric 3D Places & 24h Scrubber (`3D Map`)** | **Bilingual Voice Agents & SNS (`Team & Voice`)** |
| ![Volumetric 3D Map View](docs/screenshots/3d-world-global.png) | ![Voice Agents & Hindi Polly View](docs/screenshots/voice-agents-hindi.png) |
| **JEV Co-Pilot Over Marine Drive 3D (`JEV AI`)** | **AWS Serverless Telemetry (`Platform`)** |
| ![JEV Co-Pilot 3D View](docs/screenshots/jev-copilot-3d.png) | ![AWS Platform Telemetry View](docs/screenshots/platform-aws.png) |

---

## Live AWS Serverless Architecture (16 Services in `ap-southeast-2`)

```mermaid
flowchart LR
  User["Browser / Mobile App"] -->|"HTTPS"| APIGW["Amazon API Gateway HTTP API v2"]

  APIGW -->|"/ , /assets/*"| WebShell["WebShellLambda"]
  WebShell -->|"No-cache index.html + gzip"| WebS3["S3 WebAssetsBucket"]

  APIGW -->|"/api/geocode, /api/explore, /api/live, /api/route, /api/engineering/*"| LiveProxy["LiveProxyLambda (Singleflight + Breakers)"]
  LiveProxy -->|"Open-Meteo CAMS + Elevation + NASA EONET + OSRM"| External["Open-Meteo, NASA EONET & OSRM"]
  LiveProxy -->|"L2 TTL + Chaos Overrides"| DDBCache["DynamoDB ExploreCacheTable"]

  APIGW -->|"/api/swarm/*"| SwarmHub["SwarmHubLambda (X-Ray Active)"]
  SwarmHub -->|"Fail-Closed IsAuthorized"| AVP["Amazon Verified Permissions (AWS Cedar)"]
  SwarmHub -->|"Tunable Conformal Gate"| SSM["AWS SSM Parameter Store"]
  SwarmHub -->|"HMAC Signing Key"| SM["AWS Secrets Manager (KMS CMK)"]
  SwarmHub -->|"Fan-Out Messages"| SwarmSQS["Amazon SQS SwarmDispatchQueue"]
  SwarmHub -->|"Cohort & Wave State"| DDBSwarm["DynamoDB SwarmActivityTable (KMS)"]
  SwarmHub -->|"StartSyncExecution"| SFN["AWS Step Functions Express (X-Ray)"]
  SwarmHub -->|"Publish Alerts"| SNS["Amazon SNS SquadAlertsTopic"]

  APIGW -->|"/api/compare, /api/snapshots, /api/evaluation, /api/spatial, /api/system/*"| Compare["CompareLambda (LRU + SHA-256 Ledger)"]
  APIGW -->|"/api/reveal/*"| Reveal["RevealLambda"]
  Compare -->|"ALLOW snapshots/*, eval/* · DENY outcomes/*"| DataS3["S3 DataArtifactsBucket"]
  Reveal -->|"ALLOW outcomes/* · DENY snapshots/*, eval/*"| DataS3

  APIGW -->|"/api/captain/*"| Captain["CaptainLambda"]
  Captain -->|"JWT Auth"| Cognito["Amazon Cognito UserPool"]
  Captain -->|"Profiles & RSVPs"| DDBState["DynamoDB CaptainStateTable"]
  APIGW -->|"/api/coach"| Coach["CoachLambda"]

  APIGW -->|"/api/voice"| Voice["VoiceAgentLambda"]
  Voice -->|"Arjun/Kiara en-IN Gen + Kajal hi-IN Neural"| Polly["Amazon Polly"]

  APIGW -->|"/api/agent/*"| Agent["AgentOrchestratorLambda"]
  Agent -->|"StartSyncExecution"| SFN
  Agent -->|"Publish / Subscribe"| SNS
  Agent -->|"Audit Run"| DDBState
  Agent -->|"Voice Synthesis"| Polly

  EB["EventBridge Hourly Schedule"] -->|"Every 1h"| Ingest["IngestLambda + SQS DLQ"]
  Ingest -->|"Immutable Digest"| DataS3
  Ingest -->|"Conditional CAS Write"| DDBPtr["DynamoDB CityPointerTable"]

  SwarmHub -.->|"Active Traces"| XRay["AWS X-Ray"]
  KMS["AWS KMS CMK (Auto-Rotate)"] -.->|"Encrypts State, Queue & Secret"| DDBSwarm
  APIGW -.->|"EMF + Composite SLO Alarm"| CW["Amazon CloudWatch OvercastXiOpsDashboard"]
```

---

## Key Verified Scientific & Engineering Numbers

| Metric / Test | Measured Result | Reference File |
|---|---|---|
| **Live AWS Deployment** | **16 AWS services** in `ap-southeast-2` (incl. **Amazon Verified Permissions / AWS Cedar** `GYFcYUWDui9diiBGP2696R`, `X-Ray Sampled=1`, `AWS_SSM_LIVE`, `AWS_SECRETS_MANAGER_LIVE`, `KMS CMK` rotation) | [overcast-xi-stack.ts](infra/lib/overcast-xi-stack.ts) |
| **Backend Automated Tests** | **60 passed / 60 (11 test files)** covering Cedar fail-closed policies, conformal ML/DL ensemble invariants, Judge Tour flow, engine, IAM isolation, live proxy, CAS ingest, voice/agents, captain auth, resilience & swarm hub | [backend/tests/](backend/tests/) |
| **2024 XKDR CPCB Data Audit** | `68,210` clean rows across 8 NW Delhi stations (`34,266 / 35,136` core cells; `5,756 / 5,856` Nov–Dec) | [audit_report.json](data/processed/audit_report.json) |
| **Shared Monitor Finding** | Pitampura (`1.60 km`) and Major Dhyan Chand, Ashok Vihar (`1.78 km`) both map to `site_1434` (Wazirpur), with `site_1420` (Ashok Vihar) as runner-up (`1.93 km`) | [station_mapping.json](data/processed/station_mapping.json) |
| **Sealed December Holdout (`28/31`)** | `unchanged`: `66.3 µg/m³`; `D_raw`: `30.3 µg/m³` (`25` switches, `5` harmful); `D` calibrated: `66.3 µg/m³` (`0` switches, `0` harmful, `27` conservative misses); post-hoc `B`: `2.6 µg/m³` (`28` switches, `1` harmful) | [december_holdout_first_run.json](data/eval/december_holdout_first_run.json) |
| **Spatial Proxy Test (`site_1434 → site_1420`)** | Full year 2024: `338/366` matched triads, `75.4%` preferred-hour agreement, `13.75 µg/m³` median abs diff, `1.82 µg/m³` mean regret | [spatial_test.json](data/eval/spatial_test.json) |
| **Stampede & IAM Proof** | `SingleflightGroup`: `32 → 1` burst (`96.9%` offload); live `GET /api/system/probe-iam-deny` returns `AWS_IAM_LIVE · HTTP 403 AccessDenied` | [resilience.ts](backend/src/resilience.ts) |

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
npm run build --workspace=infra

# 3. Run local backend + frontend dev servers
PORT=8787 LOCAL_DATA_DIR=$PWD/data npm run dev --workspace=backend
npm run dev --workspace=web -- --host 127.0.0.1 --port 5173

# 4. Deploy full 16-service serverless stack & static assets to AWS (ap-southeast-2)
cd infra && npx cdk deploy OvercastXiStack --require-approval never
aws s3 sync ../web/dist s3://<WebAssetsBucket> --delete --region ap-southeast-2
```

See [SUBMISSION_WRITEUP.md](docs/SUBMISSION_WRITEUP.md), [AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md), [DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md), and [infra/scripts/deploy_and_teardown.md](infra/scripts/deploy_and_teardown.md).

---

## Data & License Attributions

- **Air Quality Data:** Ayush Patnaik, *India Air Quality Database*, XKDR Forum, 2026, DOI `10.5281/zenodo.24869180` ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)); underlying network **CPCB CAAQM**; live global atmospheric forecast via **Open-Meteo CAMS / ECMWF** ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- **Maps, Satellite & Routing:** Imagery © Esri, © OpenStreetMap contributors, OpenFreeMap vector tiles, and OSRM street-following routes.
- **Venue References:** Delhi Development Authority (DDA) Sports Facilities and dated complex brochures (reference only; not live bookings).
