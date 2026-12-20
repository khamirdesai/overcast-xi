# Overcast XI — WeMakeDevs × AWS Winter Hacks Submission Writeup

> Copy-pasteable submission summary for the Bharat Builds Tour Event 03 (WeMakeDevs × AWS Winter Hacks).

- **Project Title:** Overcast XI — Global Clean-Air Window, Multi-User Swarm & Real-World 3D Aerial Broadcast Platform
- **1-Click Zero-Login Judge Tour (`ap-southeast-2`):** https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com/judge
- **Live AWS URL (`ap-southeast-2`):** https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com
- **Live AWS Cedar Policy Store (`ap-southeast-2`):** `GYFcYUWDui9diiBGP2696R` (10 policies · `policies/overcast-xi.cedar`)
- **Live Step Functions Standard Workflow (`waitForTaskToken`):** `OvercastPracticeGuardWorkflow` (`tracingEnabled: true`)
- **Live CloudWatch Dashboard (`ap-southeast-2`):** https://ap-southeast-2.console.aws.amazon.com/cloudwatch/home?region=ap-southeast-2#dashboards:name=OvercastXiOpsDashboard
- **Live Composite SLO Alarm:** `OvercastXiSloCompositeAlarm` (`ap-southeast-2`)
- **GitHub Repository:** https://github.com/khamirdesai/overcast-xi
- **YouTube Demo Video (`< 3 min`):** `<PASTE_YOUTUBE_LINK_HERE>`

---

## Problem Statement (Making Winter Easier)

Winter thermal inversions collapse the Planetary Boundary Layer (PBL) ceiling, trapping hazardous PM2.5 near street level across North India and major cities worldwide. Existing AQI apps show a single static number — they do not tell runners, schools, sports captains, asthma clinics, or commuters **which 2-hour window cuts inhaled lung dose**, **why pollution spiked**, **how to coordinate whole community groups cleanly**, or **how reliable any model is** when winter regimes shift.

## What We Built (8 Pillars)

1. **Multi-User Swarm Agents & Visual Workflow Command Center (`Swarm & Users`):** Tracks **6 concurrent user cohorts** (*Morning Runners Club*, *School Bus Dispatch*, *Cricket & Turf Squads*, *Asthma & Sensitive Clinic*, *Outdoor Commuters*, *Citizen Sensor Watchdogs*) flowing through an **animated 6-stage Bezier DAG** with live Node Telemetry Inspectors, **"+ Check In Live"** DynamoDB persistence, **"Launch Live AWS Swarm Wave"** (`Step Functions + SQS + KMS/Secrets HMAC + SSM + SNS + X-Ray`), an interactive **Community Exposure-Shift Chart**, and a **Cryptographic Swarm Audit & X-Ray Trace Feed**.
2. **Global Clean-Air Window, Satellite Telemetry & 6 Experimental Estimators (`Explore`):** Live global PM2.5/PM10/NO₂/O₃/SO₂/CO/Dust/AOD/CH₄/Elevation/PBL (`~45 km` global CAMS grid) across Today (`0–24h`), Tomorrow (`24–48h`), and **Past 72h History**; **60-Minute Inhaled Lung Dose & N95 Calculator**; **Source Attribution Fingerprint**; **NASA EONET Hazard Watch**; `.ics` export; and 6 lightweight experimental forecast estimators with 72h historical comparison (not full trained deep-learning models running in Lambda).
3. **Real-World 3D Satellite Aerial & Parametric Broadcast Studio (`Explore` & `JEV AI`):** Flies a smooth drone orbit over the **actual city using Esri World Imagery + OpenFreeMap 3D OpenStreetMap buildings** (`realWorldMapBackdrop.ts`), overlaid with transparent Three.js volumetric weather shaders (`Snowfall`, `Rain Storm` + lightning, `Smog & Haze` + **3D PBL inversion dome**, `Clear Sky`, silk `Wind Flow` ribbons), synced bilingual **Amazon Polly** narration, and one-click client-side **WebCodecs H.264/AAC `.mp4`** export (`16:9` Wide & `9:16` vertical Reels).
4. **Always-On JEV Autonomous AI Co-Pilot (`JEV AI`):** Flies the 3D map to global landmarks, compares cities, diagnoses pollution sources + satellite AOD, explains 6-model ML/DL winners, triggers Step Functions + SNS briefings, and speaks via Amazon Polly.
5. **Bilingual Multi-Agent Voice & SNS Dispatch (`Team & Voice`):** 4 coordinated agents execute **AWS Step Functions Express**, publish **Amazon SNS** alerts, persist team RSVPs to **DynamoDB**, and place bilingual **English (`en-IN`) / Hindi (`hi-IN`)** audio briefings on an interactive squad phone desk.
6. **Volumetric 3D Air Map & 24h Dispersion Scrubber (`3D Map`):** MapLibre GL JS 3D city twin with real-time 24h downwind dispersion plumes, volumetric landmark towers, wind streamlines, and NW Delhi CPCB pilot replay.
7. **Core Distributed Systems Control Plane (`Platform`):** `SingleflightGroup` (`32 → 1`, `96.9%` offload), `BulkheadSemaphore` (`6/24`), 3-state `CircuitBreaker` + cross-Lambda **Chaos Injection**, L1 LRU + L2 **DynamoDB TTL SWR** cache, live **AWS S3 `403 AccessDenied` IAM Probe**, and append-only **SHA-256 Hash-Chained Audit Ledger**.
8. **Sealed Scientific Holdout Rigor (`Science`):** Across `68,210` clean CPCB rows and `28/31` sealed December 2024 mornings (`T = 122.79 + 5.0 µg/m³`), calibrated Model `D` delivered **`0` harmful switches** (honestly reporting `27` conservative misses), backed by explicit S3 IAM prefix isolation.

---

## Where & How AWS Is Used (16 Live Services in `ap-southeast-2`)

| # | AWS Service | Live Role in Overcast XI |
|---|---|---|
| 1 | **Amazon API Gateway (HTTP API v2)** | Single HTTPS ingress routing web assets & all `/api/*` microservices. |
| 2 | **AWS Lambda (Node.js 22, 10 functions)** | Isolated `WebShell`, `LiveProxy`, `Compare`, `Reveal`, `Captain`, `Coach`, `VoiceAgent`, `AgentOrchestrator`, `SwarmHub`, and `Ingest` handlers. |
| 3 | **Amazon S3 (Dual Buckets + Explicit IAM `DENY`)** | Static bundle + isolated `snapshots/*`, `eval/*`, `outcomes/*` (live `HTTP 403 AccessDenied` probe). |
| 4 | **Amazon DynamoDB (4 Tables)** | `CityPointerTable` (CAS), `CaptainStateTable` (RSVPs/decisions), `ExploreCacheTable` (L2 TTL SWR), and KMS-encrypted `SwarmActivityTable`. |
| 5 | **AWS Step Functions (2 Workflows)** | **`OvercastPracticeGuardWorkflow` (Standard, `waitForTaskToken`)** pauses each live `/nets/{id}` card until captain call-off, resumes via `SendTaskSuccess`, re-verifies Cedar `DENY`, and seals a KMS SHA-256 digest; **`OvercastAgentWorkflow` (Express)** records a 4-stage Pass-state audit trace. |
| 6 | **Amazon SNS** | `SquadAlertsTopic` broadcasts real-time clean-window alerts & swarm wave notifications. |
| 7 | **Amazon Polly** | Bilingual `en-IN` Generative (`Arjun`/`Kiara`) & `hi-IN` Neural (`Kajal`) speech synthesis. |
| 8 | **Amazon Cognito** | `UserPool` authentication for verified captain sessions. |
| 9 | **Amazon EventBridge** | Hourly scheduled telemetry ingestion into `IngestLambda`. |
| 10 | **Amazon SQS (2 Queues)** | `IngestDeadLetterQueue` (DLQ protection) + KMS-encrypted `SwarmDispatchQueue` (cohort fan-out). |
| 11 | **AWS KMS (Customer-Managed Key)** | `OvercastLedgerKmsKey` (`alias/overcast-xi-ledger`) with automatic key rotation encrypting swarm state, SQS queue, and HMAC secret. |
| 12 | **AWS Secrets Manager** | `OvercastAuditSigningSecret` storing KMS-encrypted HMAC-SHA256 signing key for cryptographic wave seals. |
| 13 | **AWS SSM Parameter Store** | Live runtime config (`/overcast-xi/config/conformal-threshold-ugm3`, `/overcast-xi/config/swarm-fanout-limit`). |
| 14 | **AWS X-Ray** | Active tracing (`Sampled=1`) enabled across all Lambda handlers and Step Functions Express. |
| 15 | **Amazon CloudWatch** | Custom EMF metrics, `OvercastXiOpsDashboard`, individual alarms, and `OvercastXiSloCompositeAlarm`. |
| 16 | **Amazon Verified Permissions (AWS Cedar)** | Fail-closed policy store `GYFcYUWDui9diiBGP2696R` (`policies/overcast-xi.cedar`) hosting **10 static Cedar policies** (`5` permit + `5` explicit forbid, including `PermitDisplayPracticePlan`, `ForbidDisplayCancelledPlan`, `ForbidDisplayStaleForecast`, `ForbidDisplayAboveTeamLimit`, `ForbidDisplayElapsedSlot`, and `PermitCancelPracticePlan`) with human-readable `AVP_POLICY_ID_MAP` receipts and live DynamoDB audit counters (`GET /api/nets/audit`). |

---

## AI Tools Used (Disclosure)

- **Google Antigravity:** Systems architecture, CPCB pipeline, Zod contracts, `"Before You Leave"` `/nets/{id}` handler & decision engine, Lambda resilience primitives (`SingleflightGroup`, `BulkheadSemaphore`, `CircuitBreaker`, gated chaos endpoint, SHA-256 ledger), `SwarmHubLambda` + **Amazon Verified Permissions (5 AWS Cedar policies)** + 16-service AWS CDK stack, zero-login `/judge` Captain hero & evidence drawer, and Vitest verification (`80/80` backend tests across `13` files).
- **OpenAI Codex CLI (`codex-cli 0.178.0`, `gpt-6.3-astra`):** Editorial daylight React UI views, MapLibre 3D choreography, `SwarmDashboardView.tsx` animated 6-stage DAG & exposure-shift chart, HyperFrames demo compositions, and the real-world Esri Satellite + 3D OSM broadcast studio (`realWorldMapBackdrop.ts`, `weather3DScene.ts`, `broadcastTemplates.ts`).
- **Anthropic Claude Code CLI (`claude -p --tools ""`):** Independent skeptical review of holdout exchangeability breaks, `08:00 IST` boundary tests, and 3D map layer separation.
