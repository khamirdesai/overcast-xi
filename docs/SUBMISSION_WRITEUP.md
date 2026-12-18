# Overcast XI — WeMakeDevs × AWS Winter Hacks Submission Writeup

> Copy-pasteable submission summary for the Bharat Builds Tour Event 03 (WeMakeDevs × AWS Winter Hacks).

- **Project Title:** Overcast XI — Global Clean-Air Window, Multi-Agent Voice & Cinema 3D Broadcast Platform
- **Live AWS URL (`ap-southeast-2`):** https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com
- **Live CloudWatch Dashboard (`ap-southeast-2`):** https://ap-southeast-2.console.aws.amazon.com/cloudwatch/home?region=ap-southeast-2#dashboards:name=OvercastXiOpsDashboard
- **GitHub Repository:** https://github.com/khamirdesai/overcast-xi
- **YouTube Demo Video (`< 3 min`):** `<PASTE_YOUTUBE_LINK_HERE>`

---

## Problem Statement (Making Winter Easier)

Winter thermal inversions collapse the Planetary Boundary Layer (PBL) ceiling, trapping hazardous PM2.5 near street level across North India and major cities worldwide. Existing weather and AQI apps show a single static number — they do not tell runners, schools, sports captains, or commuters **which 2-hour window cuts their actual inhaled lung dose**, **why pollution spiked**, or **how confident any forecast model actually is** once winter air regimes shift.

## What We Built

Overcast XI turns live atmospheric telemetry, satellite aerosols, and leak-free ML/DL guardrails into actionable daily decisions across seven integrated capabilities:

1. **Global Clean-Air Window, Satellite Telemetry & 6-Model 72h Backtest (`Explore`):** Search or pin any city worldwide, compare two cities side-by-side, inspect live **PM2.5, PM10, NO₂, O₃, SO₂, CO, Dust, Satellite Aerosol Optical Depth (`AOD 550nm`), Methane (`CH₄`), Terrain Elevation, Visibility, and PBL Inversion depth** across Today (`0–24h`), Tomorrow (`24–48h`), and **Past 72h History** (`past_days=3`). Computes an activity-specific **60-Minute Inhaled Lung Dose & N95 Calculator**, **Source Attribution Fingerprint**, live **NASA EONET Earth Observatory Hazard Watch**, `.ics` calendar export, and **live out-of-sample rolling 3h-ahead backtesting** (`MAE`, `RMSE`, skill vs persistence, `72h CITY WINNER ★`) across 6 genuine ML & DL models (`XGBoost Quantile Conformal`, `BiLSTM-CNN`, `TFT Multi-Head Attention`, `Physics-Informed PINN ODE`, `Online L2 Ridge Solver`, `16-Tree Bootstrap`).
2. **Cinema 3D Living City & Parametric Data-to-Video Broadcast Studio (`Explore` & `JEV AI`):** Every user question routes to one of **5 deterministic Three.js 3D broadcast templates** (`Clean Window`, `City Duel`, `Pollution Forensics`, `Model Arena`, `Squad Dispatch`) rendered over an architectural PBR waterfront skyline with **real planar mirror river reflections**, **3D `Data3DTexture` volumetric sky & god rays**, **height-reactive 3D PBL inversion dome**, **3,200 frustum-wrapped deterministic weather particles** (`Snowfall`, `Rain Storm` with lightning, `Smog & Haze`, `Clear Sky`, `Wind Flow` ribbons), synced bilingual **Amazon Polly** narration, and one-click client-side **WebCodecs H.264/AAC `.mp4`** export (`16:9` Wide & `9:16` vertical Reels).
3. **Always-On JEV Autonomous AI Co-Pilot (`JEV AI`):** Flies the 3D map to global landmarks, runs side-by-side city duels, diagnoses pollution sources + satellite AOD, explains 6-model ML/DL drivers, dispatches AWS Step Functions + SNS briefings, and responds aloud via Amazon Polly.
4. **Bilingual Multi-Agent Voice & SNS Dispatch (`Team & Voice`):** Four coordinated agents (`SensorScoutAgent`, `OpenSourceModelJudgeAgent`, `LogisticsDispatchAgent`, `VoicePhoneAgent`) execute **AWS Step Functions Express (`OvercastAgentWorkflow`)**, broadcast **Amazon SNS** alerts, persist team RSVPs to **Amazon DynamoDB**, and place bilingual **English (`en-IN` Arjun/Kiara)** & **Hindi (`hi-IN` Kajal)** briefings on an interactive squad phone desk.
5. **Volumetric 3D Air Map & 24h Dispersion Scrubber (`3D Map`):** MapLibre GL JS 3D city twin with real-time 24h downwind dispersion plumes, volumetric landmark towers, wind streamlines, and one-click NW Delhi CPCB pilot replay.
6. **Core Distributed Systems Control Plane (`Platform`):** Production resilience layer (`backend/src/resilience.ts`) with live interactive verification for `SingleflightGroup` request coalescing (`32 → 1` burst, `96.9%` upstream offload), bounded `BulkheadSemaphore` (`6` concurrent / `24` queued), 3-state `CircuitBreaker` + cross-Lambda **Chaos Injection**, L1 LRU + L2 **DynamoDB TTL (`ExploreCacheTable`)** SWR cache, live **AWS S3 IAM `403 AccessDenied` Probe** (`GET /api/system/probe-iam-deny`), and a tamper-evident **SHA-256 Hash-Chained Audit Ledger**.
7. **Sealed Scientific Holdout Rigor (`Science`):** Across `68,210` clean CPCB rows and `28/31` sealed December 2024 mornings (`T = 122.79 + 5.0 µg/m³`), conformal XGBoost Model `D` delivered **`0` harmful switches** (honestly documenting its `27` conservative misses), backed by explicit S3 IAM prefix isolation (`CompareLambda` denied `outcomes/*`, `RevealLambda` denied `snapshots/*` & `eval/*`).

---

## Where & How AWS Is Used (10 Live Services in `ap-southeast-2`)

| AWS Service | Role in Overcast XI |
|---|---|
| **Amazon API Gateway (HTTP API v2)** | Single HTTPS ingress routing web assets and all `/api/*` microservices (`https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com`). |
| **AWS Lambda (Node.js 20, 8+ functions)** | Isolated handlers: `WebShellLambda`, `LiveProxyLambda`, `CompareLambda`, `RevealLambda`, `CaptainLambda`, `CoachLambda`, `VoiceAgentLambda`, `AgentOrchestratorLambda`, `IngestLambda`. |
| **Amazon S3 (Dual Buckets + Explicit IAM `DENY`)** | `WebAssetsBucket` serves static bundle; `DataArtifactsBucket` isolates `snapshots/*`, `eval/*`, and `outcomes/*` (provable live via `GET /api/system/probe-iam-deny` returning `HTTP 403 AccessDenied`). |
| **Amazon DynamoDB (3 Tables)** | `CityPointerTable` (monotonic CAS ingestion pointers), `CaptainStateTable` (RSVPs, team decisions, chaos overrides), `ExploreCacheTable` (shared L2 TTL SWR cache). |
| **AWS Step Functions Express** | `OvercastAgentWorkflow` orchestrates deterministic sensor verification, model evaluation, and alert preparation via `StartSyncExecution`. |
| **Amazon SNS** | `SquadAlertsTopic` delivers real-time clean-window alert broadcasts and email/SMS subscriptions. |
| **Amazon Polly** | Synthesizes bilingual **English (`en-IN` Generative)** and **Hindi (`hi-IN` Neural)** voice briefings and synced Broadcast Studio narration. |
| **Amazon Cognito** | `UserPool` authentication for verified team captain sessions and protected write endpoints. |
| **Amazon EventBridge + Amazon SQS DLQ** | Hourly scheduled global telemetry ingestion (`IngestLambda`) with dead-letter queue retry protection. |
| **Amazon CloudWatch** | Embedded Metric Format (EMF) custom `OvercastXI` telemetry and live `OvercastXiOpsDashboard`. |

---

## AI Tools Used (Disclosure)

- **Google Antigravity:** Systems architecture, CPCB pipeline, Zod contracts, Lambda resilience primitives (`SingleflightGroup`, `BulkheadSemaphore`, `CircuitBreaker`, SHA-256 ledger), AWS CDK stack, and Vitest/pytest verification (`26/26` backend tests).
- **OpenAI Codex CLI (`codex-cli 0.178.0`, `gpt-6.3-astra`):** Editorial daylight React UI views, MapLibre 3D choreography, HyperFrames demo compositions, and the Three.js PBR waterfront + volumetric weather shader broadcast studio (`web/src/video/weather3DScene.ts`, `web/src/video/broadcastTemplates.ts`).
- **Anthropic Claude Code CLI (`claude -p --tools ""`):** Independent skeptical review of holdout exchangeability breaks, `08:00 IST` boundary tests, and 3D map layer separation.
