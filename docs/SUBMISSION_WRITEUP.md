# Overcast XI — WeMakeDevs × AWS Winter Hacks Submission Writeup

> Copy-pasteable submission summary for the Bharat Builds Tour Event 03 (WeMakeDevs × AWS Winter Hacks).

- **Project Title:** Overcast XI — Before the Team Leaves Home
- **1-Click Zero-Login Judge Tour (`ap-southeast-2`):** https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com/judge
- **Live AWS URL (`ap-southeast-2`):** https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com
- **Live AWS Cedar Policy Store (`ap-southeast-2`):** `GYFcYUWDui9diiBGP2696R` (10 policies · `policies/overcast-xi.cedar`)
- **Live Step Functions Standard Workflow (`waitForTaskToken`):** `OvercastPracticeGuardWorkflow` (`tracingEnabled: true` + `States.Timeout` → `SealTimeoutAudit`)
- **Live AWS Services:** `19` live services in `ap-southeast-2` (adds **Amazon Bedrock Mantle**, **Amazon Location Places v2 + Routes v2**, **Amazon EventBridge Scheduler**)
- **Automated Verification:** `131/131` CI-gated tests (`119` Node 22 incl. `18` CDK security assertions + `12` Python 3.12 invariants) · `13/13` live AWS smoke checks (`scripts/live_smoke.mjs`) · `18` ADRs (`docs/DECISIONS.md`)
- **Live CloudWatch Dashboard (`ap-southeast-2`):** https://ap-southeast-2.console.aws.amazon.com/cloudwatch/home?region=ap-southeast-2#dashboards:name=OvercastXiOpsDashboard
- **Live Composite SLO Alarm:** `OvercastXiSloCompositeAlarm` (`ap-southeast-2`)
- **GitHub Repository:** https://github.com/khamirdesai/overcast-xi
- **Live Verified Called-Off Card (`waitForTaskToken` `SUCCEEDED`):** https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com/nets/941af3689cd4d75f01a2951f
- **YouTube Demo Video (`< 3 min`):** `<PASTE_YOUTUBE_LINK_HERE>` (`demo-video/overcast-xi-full-demo.mp4`, `174.90s`, `1920×1080`, `30fps`, H.264/AAC; custom thumbnails `demo-video/thumbnail-1280x720.jpg` and `demo-video/poster.jpg`)

---

## Problem Statement (Making Winter Easier)

Winter thermal inversions collapse the Planetary Boundary Layer (PBL) ceiling, trapping hazardous PM2.5 near street level across North India and major cities worldwide. Existing AQI apps show a single static number — they do not tell runners, schools, sports captains, asthma clinics, or commuters **which 2-hour window cuts inhaled lung dose**, **why pollution spiked**, **how to coordinate whole community groups cleanly**, or **how reliable any model is** when winter regimes shift.

## What We Built (9 Pillars)

1. **"Before You Leave" Practice Card (`/judge` → `/nets/{id}`):** Zero-login captain builder creates a shareable mobile card (`0px` overflow at `360×800`) re-verified on every open by **AWS Cedar** (`10` static policies in `GYFcYUWDui9diiBGP2696R`, fixed-point deci-µg/m³ Long math), backed by conditional DynamoDB revisions + `expiresAt` TTL, `Secrets Manager` HMAC capability tokens (`timingSafeEqual`, never leaked in GET responses), **Standard Step Functions `waitForTaskToken` (`OvercastPracticeGuardWorkflow`)**, falling-bails SVG oval, and one-tap **Amazon Polly (`hi-IN`/`en-IN` Neural `Kajal`)** briefings.
2. **Multi-User Swarm Agents & Visual Workflow Command Center (`Swarm & Users`):** Tracks **6 simulated community cohorts** (*Morning Runners Club*, *School Bus Dispatch*, *Cricket & Turf Squads*, *Asthma & Sensitive Clinic*, *Outdoor Commuters*, *Citizen Sensor Watchdogs*) flowing through an **animated 6-stage Bezier DAG** with live Node Telemetry Inspectors, **"+ Check In Live"** DynamoDB persistence, **"Launch Live AWS Swarm Wave"** (`Step Functions + SQS + KMS/Secrets HMAC + SSM + SNS + X-Ray`), an interactive **Community Exposure-Shift Chart**, and a **Cryptographic Swarm Audit & X-Ray Trace Feed**.
3. **Global Clean-Air Window, Satellite Telemetry & 6 Experimental Estimators (`Explore`):** Live global PM2.5/PM10/NO₂/O₃/SO₂/CO/Dust/AOD/CH₄/Elevation/PBL (`~45 km` global CAMS grid) across Today (`0–24h`), Tomorrow (`24–48h`), and **Past 72h History**; **60-Minute Inhaled Lung Dose & N95 Calculator**; **Source Attribution Fingerprint**; **NASA EONET Hazard Watch**; `.ics` export; and 6 lightweight experimental forecast estimators with 72h historical comparison (not full trained deep-learning models running in Lambda).
4. **Real-World 3D Satellite Aerial & Parametric Broadcast Studio (`Explore` & `JEV AI`):** Flies a smooth drone orbit over the **actual city using Esri World Imagery + OpenFreeMap 3D OpenStreetMap buildings** (`realWorldMapBackdrop.ts`), overlaid with transparent Three.js volumetric weather shaders (`Snowfall`, `Rain Storm` + lightning, `Smog & Haze` + **3D PBL inversion dome**, `Clear Sky`, silk `Wind Flow` ribbons), synced bilingual **Amazon Polly** narration, and one-click client-side **WebCodecs H.264/AAC `.mp4`** export (`16:9` Wide & `9:16` vertical Reels).
5. **Always-On JEV Autonomous AI Co-Pilot (`JEV AI`):** Flies the 3D map to global landmarks, compares cities, diagnoses pollution sources + satellite AOD, compares **6 lightweight experimental forecast estimators**, triggers Step Functions + SNS briefings, and speaks via Amazon Polly.
6. **Bilingual Multi-Agent Voice & SNS Dispatch (`Team & Voice`):** 4 coordinated agents execute **AWS Step Functions Express (`OvercastAgentWorkflow`)**, gate **Amazon SNS** publishing behind explicit server-side opt-in (`ALLOW_PUBLIC_SNS_DISPATCH=true` + `autoDispatch`, disabled in public judging mode), persist team RSVPs to **DynamoDB**, and place bilingual **English (`en-IN`) / Hindi (`hi-IN`)** audio briefings on an interactive squad phone desk.
7. **Volumetric 3D Air Map & 24h Dispersion Scrubber (`3D Map`):** MapLibre GL JS 3D city twin with real-time 24h downwind dispersion plumes, volumetric landmark towers, wind streamlines, and NW Delhi CPCB pilot replay.
8. **Core Distributed Systems Control Plane (`Platform`):** `SingleflightGroup` (`32 → 1`, `96.9%` offload), `BulkheadSemaphore` (`6/24`), 3-state `CircuitBreaker` (public chaos endpoint gated `HTTP 403` in prod), L1 LRU + L2 **DynamoDB TTL SWR** cache, live **AWS S3 `403 AccessDenied` IAM Probe**, and append-only **SHA-256 Hash-Chained Audit Ledger**.
9. **Sealed Scientific Holdout Rigor (`Science`):** Across `68,210` clean CPCB rows and `28/31` sealed December 2024 mornings (`T = 122.79 + 5.0 µg/m³`), calibrated Model `D` delivered **`0` switches / `0` harmful calls** (honestly reporting `27` conservative missed useful changes, mean regret `66.29`), backed by explicit S3 IAM prefix isolation.

---

## Where & How AWS Is Used (19 Live Services in `ap-southeast-2`)

| # | AWS Service | Live Role in Overcast XI |
|---|---|---|
| 1 | **Amazon API Gateway (HTTP API v2)** | Single HTTPS ingress routing web assets & all `/api/*` microservices. |
| 2 | **AWS Lambda (Node.js 22, 10 functions)** | Isolated `WebShell`, `LiveProxy`, `Compare`, `Reveal`, `Captain`, `Coach`, `VoiceAgent`, `AgentOrchestrator`, `SwarmHub`, and `Ingest` handlers. |
| 3 | **Amazon S3 (Dual Buckets + Explicit IAM `DENY`)** | Static bundle + isolated `snapshots/*`, `eval/*`, `outcomes/*` (live `HTTP 403 AccessDenied` probe). |
| 4 | **Amazon DynamoDB (4 Tables)** | `CityPointerTable` (CAS), `CaptainStateTable` (RSVPs/decisions), `ExploreCacheTable` (L2 TTL SWR), and KMS-encrypted `SwarmActivityTable`. |
| 5 | **AWS Step Functions (2 Workflows)** | **`OvercastPracticeGuardWorkflow` (Standard, `waitForTaskToken` + `States.Timeout` → `SealTimeoutAudit`)** pauses each live `/nets/{id}` card until captain call-off, resumes via `SendTaskSuccess`, re-verifies Cedar `DENY`, and seals a KMS SHA-256 digest; **`OvercastAgentWorkflow` (Express)** records a 4-stage Pass-state audit trace. |
| 6 | **Amazon Bedrock (Mantle, SigV4)** | `POST /api/nets/{id}/brief` calls `bedrock-mantle.ap-southeast-2.api.aws` (`mistral.ministral-3-14b-instruct` with `qwen.qwen3-coder-30b-a3b-instruct` fallback) + deterministic `verifyBriefGrounding` numeric verifier (`1480 ms`, live verified). |
| 7 | **Amazon Location Service (`Places v2 + Routes v2`)** | `GET /api/nets/commute?origin=...` computes live road distance, drive time, and round-trip commute inhaled PM2.5 dose unmasked vs 90% N95 (`552 ms`, live verified: `5.1 km`, `13 min`, `62 µg` vs `6.2 µg`). |
| 8 | **Amazon EventBridge Scheduler** | Self-deleting per-card one-time trigger (`ActionAfterCompletion: DELETE`, `ARMED → DISARMED_ON_CANCEL`) via confused-deputy-safe IAM (`aws:SourceAccount` + `schedule-group/default`). |
| 9 | **Amazon SNS** | `SquadAlertsTopic` (server-side gated in production unless explicitly opted in). |
| 10 | **Amazon Polly** | Live Neural synthesis in Hindi (`hi-IN`, `Kajal`) and English (`en-IN`) for one-tap player call-off briefings and voice desk playback in `ap-southeast-2`. |
| 11 | **Amazon Cognito** | `UserPool` authentication for verified captain sessions. |
| 12 | **Amazon EventBridge** | Hourly scheduled rule invoking both `IngestLambda` and `SwarmHubLambda` (`REFRESH_NETS_FORECAST`) so practice cards stay fresh automatically. |
| 13 | **Amazon SQS (2 Queues)** | `IngestDeadLetterQueue` (DLQ protection) + KMS-encrypted `SwarmDispatchQueue` (cohort fan-out). |
| 14 | **AWS KMS (Customer-Managed Key)** | `OvercastLedgerKmsKey` (`alias/overcast-xi-ledger`) with automatic key rotation encrypting swarm state, SQS queue, and HMAC secret. |
| 15 | **AWS Secrets Manager** | `OvercastAuditSigningSecret` storing KMS-encrypted HMAC-SHA256 signing key for capability tokens (`planId`, `cancelToken`) and cryptographic wave seals. |
| 16 | **AWS SSM Parameter Store** | Live runtime config (`/overcast-xi/config/conformal-threshold-ugm3`, `/overcast-xi/config/swarm-fanout-limit`). |
| 17 | **AWS X-Ray** | Active tracing (`Sampled=1`) across API Lambdas (`9` of `10` functions; static `WebShell` intentionally omitted) and both Step Functions state machines. |
| 18 | **Amazon CloudWatch** | Custom EMF metrics, `OvercastXiOpsDashboard`, individual alarms, and `OvercastXiSloCompositeAlarm`. |
| 19 | **Amazon Verified Permissions (AWS Cedar)** | Fail-closed policy store `GYFcYUWDui9diiBGP2696R` (`policies/overcast-xi.cedar`) hosting **10 static Cedar policies** (`4` permit + `6` explicit forbid) with human-readable `AVP_POLICY_ID_MAP` receipts and live DynamoDB audit counters (`GET /api/nets/audit`). |

---

## AI Tools Used (Disclosure)

- **Google Antigravity:** Systems architecture, CPCB pipeline, Zod contracts, `"Before You Leave"` `/nets/{id}` handler & decision engine, Lambda resilience primitives (`SingleflightGroup`, `BulkheadSemaphore`, `CircuitBreaker`, gated chaos endpoint, SHA-256 ledger), `SwarmHubLambda` + **Amazon Verified Permissions (10 static AWS Cedar policies — 4 permit + 6 explicit forbid)** + `OvercastPracticeGuardWorkflow` (Standard Step Functions `waitForTaskToken`) + 19-service AWS CDK stack (`OvercastPracticeGuardWorkflow` Standard `waitForTaskToken` + `States.Timeout` catch, `awsSigV4.ts` for Bedrock Mantle + Location Places/Routes + EventBridge Scheduler), zero-login `/judge` Captain hero & live Cedar Audit Bar, `scripts/live_smoke.mjs` (`13/13`), and dual-job CI (`131/131` tests: `119` Node 22 incl. `18` CDK CloudFormation assertions + `12` Python 3.12 invariants).
- **OpenAI Codex CLI (`codex-cli 0.178.0`, `gpt-6.3-astra`):** Editorial daylight React UI views, MapLibre 3D choreography, `SwarmDashboardView.tsx` animated 6-stage DAG & exposure-shift chart, HyperFrames demo compositions (`s1_hook`, `s3_agents`, `s8_outro`), custom YouTube thumbnail compositor (`thumbnail.html`), and the real-world Esri Satellite + 3D OSM broadcast studio (`realWorldMapBackdrop.ts`, `weather3DScene.ts`, `broadcastTemplates.ts`).
- **Anthropic Claude Code CLI (`claude-opus-5-5`):** Independent skeptical review of holdout exchangeability breaks, `08:00 IST` boundary tests, 3D map layer separation, and 6-judge-panel critique of submission copy.
