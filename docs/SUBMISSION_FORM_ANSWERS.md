# Overcast XI — WeMakeDevs × AWS Winter Hacks Submission Pack

> Copy-pasteable answers for every field of the official submission form (`https://www.wemakedevs.org/aws/winter`). Every claim below matches the live deployed stack in `ap-southeast-2`, `117/117` CI-gated tests (Node 22 + CDK assertions + Python 3.12), and `10/10` live AWS smoke verification (`scripts/live_smoke.mjs`).

---

## PART 1 OF 3 — Team Details

- **Team leader's WeMakeDevs username *(required)*:** `<YOUR_WEMAKEDEVS_USERNAME>` *(from `wemakedevs.org/home`)*
- **Team leader's GitHub *(required)*:** `https://github.com/khamirdesai` *(Git commit author: `Eartherai`)*
- **Team leader's LinkedIn *(required)*:** `<YOUR_LINKEDIN_URL>`
- **Team leader's resume *(public Google Drive link for Amazon Fast Track)*:** `<YOUR_PUBLIC_RESUME_URL>`

*(Leave team member 2–4 fields blank if participating solo.)*

---

## PART 2 OF 3 — Project Details

### Project title *(required)*
```text
Overcast XI — Before the Team Leaves Home
```

### GitHub link to project *(required)*
```text
https://github.com/khamirdesai/overcast-xi
```

### Deployed link to project
```text
https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com/judge
```

*(Bonus live player card example — shows `CALLED OFF` with fallen bails & live AWS Cedar `DENY`: `https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com/nets/12ed2a37d5cc9387587e1149`)*

### YouTube video demo link *(required)*
Upload **`demo-video/overcast-xi-full-demo.mp4`** (`174.90s` / `2m 54.9s`, `1920×1080`, `30fps`, H.264/AAC) with **`demo-video/poster.jpg`** as the custom thumbnail, set to **Public** or **Unlisted**, and paste the YouTube URL here.

### What does your project do? *(required)*
```text
Problem: On winter mornings in Delhi, PM2.5 can swing wildly in just two hours — on 19 Dec 2024 at Wazirpur, PM2.5 fell from 552 to 298 µg/m³ (254 lower from 11 AM to 1 PM IST), while on 31 Dec 2024 it jumped from 202.25 to 247.75 µg/m³ (45.5 higher). Yet cricket captains, school coaches, runners, and families still rely on static WhatsApp screenshots of a single morning AQI number — sending entire squads into hazardous air when conditions worsen or cancelling needlessly when air clears.

Who it is for: Amateur sports captains, players, parents, runners, and outdoor coordinators — starting with Pitampura Sports Complex (NW Delhi) and extending to any city globally.

What Overcast XI does ("Before You Leave"):
1. One shareable, re-verified practice link (/judge → /nets/{id}): The captain picks an eligible future 11:00 AM or 1:00 PM IST Pitampura slot and sets their own team PM2.5 cutoff (unset by default; explicitly labeled "Team rule only — not medical clearance"). Creating a card writes a conditional DynamoDB record (revision 1 + expiresAt TTL) and returns an HMAC-signed cancelToken stored strictly in sessionStorage (never in URLs or GET responses).
2. Live fail-closed AWS Cedar check on every open: Every time a player opens /nets/{id} on mobile (360×800 verified, 0px overflow), the standalone page polls every 5s while visible with Cache-Control: no-store. GET /api/nets/{id} calls Amazon Verified Permissions (AWS Cedar, policy store GYFcYUWDui9diiBGP2696R, DisplayPracticePlan) using exact tenths-of-µg/m³ Long math (forecastDeciUgM3 < teamLimitDeciUgM3), verifying the plan is OPEN, unexpired, forecast is fresh (<75 min), and below the team rule.
3. One-tap live call-off with durable Step Functions waitForTaskToken & Hindi/English voice: When the captain clicks "Call off practice (live)", POST /api/nets/{id}/cancel verifies the HMAC capability token with timingSafeEqual, checks live AWS Cedar CancelPracticePlan, runs a conditional DynamoDB UpdateItem (OPEN → CALLED_OFF, rev 1 → 2), and resumes OvercastPracticeGuardWorkflow (Standard SFN) via SendTaskSuccess — which re-verifies Cedar ForbidDisplayCancelledPlan → DENY and seals a KMS SHA-256 audit digest. Players see an animated SVG cricket oval with fallen bails, the live 5-step workflow stepper, and can tap to hear Amazon Polly Neural briefings in Hindi (hi-IN, Kajal) or English (en-IN).

One captain. Eleven players. One live decision before anyone leaves home.
4. Broader platform & honest science: Includes global 48h Explore (city-scale ~45 km global CAMS grid + lung dose & source attribution + 6 lightweight experimental estimators with 72h historical comparison), a 3D MapLibre city air twin, a real-world Esri Satellite + 3D OSM broadcast studio with client-side WebCodecs MP4 export, a Swarm & Users dashboard (6 simulated community cohorts executed on real AWS Step Functions/SQS/KMS/SSM/Secrets Manager/X-Ray), and a sealed December 2024 holdout lab (68,210 clean CPCB rows).
5. Honest limitations reported up front: Our calibrated Model D on the 28-day December holdout made 0 switches (0 harmful, 27 missed useful changes) matching unchanged-plan mean regret (66.29); uncalibrated raw Model D had 25 switches and 5 harmful calls. Live global forecasts are city-scale (~45 km CAMS grid, not street-level). Public chaos toggling and unauthenticated SNS dispatch are gated off (HTTP 403 / opt-in env flag) in production.

Key live links:
- Zero-login Judge Hero (/judge): https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com/judge
- Live CloudWatch Ops Dashboard: https://ap-southeast-2.console.aws.amazon.com/cloudwatch/home?region=ap-southeast-2#dashboards:name=OvercastXiOpsDashboard
- Automated verification: 117/117 CI-gated tests across 3 suites (105 backend + CDK security assertions + 12 Python QA invariants) + 10/10 live AWS smoke script (scripts/live_smoke.mjs) + ADRs (docs/DECISIONS.md).
```

### How did you use AWS in your project? *(required)*
```text
AWS Open Source Stack:
- AWS Cedar (policies/overcast-xi.cedar): 10 static fail-closed authorization policies (5 permit + 5 explicit forbid: PermitSwarmDispatch, ForbidExcessiveFanout, ForbidUnverifiedSnsEmergency, PermitCohortCheckin, PermitDisplayPracticePlan, ForbidDisplayCancelledPlan, ForbidDisplayStaleForecast, ForbidDisplayAboveTeamLimit, ForbidDisplayElapsedSlot, PermitCancelPracticePlan) with CDK-injected AVP_POLICY_ID_MAP human-readable names and fixed-point deci-µg/m³ integer context math.
- AWS CDK v2 (TypeScript, infra/lib/overcast-xi-stack.ts): Full Infrastructure-as-Code provisioning 16 AWS services in ap-southeast-2 with least-privilege IAM roles, explicit S3 Deny boundaries, TTL updates verified in-place via cdk diff, and repeatable deployment.
- AWS SDK for JavaScript v3 (@aws-sdk/*): Modular typed clients for Verified Permissions, DynamoDB, S3, Secrets Manager, SSM, KMS, SQS, SNS, Step Functions, Polly, and Cognito.
- CloudWatch Embedded Metric Format (EMF): Structured zero-agent custom latency/cache/decision telemetry emitted directly from Lambda handlers.
- Agent Toolkit for AWS: Guided region-aware setup and live service verification in the project's selected Region (ap-southeast-2).

16 Live AWS Services Deployed in ap-southeast-2 (Sydney):
1. Amazon Verified Permissions (AWS Cedar) — Live policy store GYFcYUWDui9diiBGP2696R hosting 10 static policies (5 permit + 5 explicit forbid) with human-readable receipts (e.g., ForbidDisplayCancelledPlan (ShAA8hNvizgKGLZmzmMMTC)) and live DynamoDB audit counters (GET /api/nets/audit).
2. Amazon API Gateway (HTTP API v2) — Single HTTPS ingress serving SPA shell and all /api/* routes with stage throttling.
3. AWS Lambda (Node.js 22, 10 functions) — Least-privilege isolated handlers: WebShell, LiveProxy, Compare, Reveal, Captain, Coach, VoiceAgent, AgentOrchestrator, SwarmHub (also handles /api/nets/*), and Ingest.
4. Amazon S3 (Dual private buckets + explicit IAM DENY) — WebAssetsBucket + DataArtifactsBucket isolating snapshots/* and eval/* from outcomes/* (live HTTP 403 AccessDenied probe at /api/system/probe-iam-deny).
5. Amazon DynamoDB (4 PAY_PER_REQUEST tables) — SwarmActivityTable (KMS CMK-encrypted, conditional PutItem/UpdateItem revisions + native expiresAt TTL for practice plans & forecasts), CityPointerTable (CAS pointer), ExploreCacheTable (L2 TTL SWR cache), and CaptainStateTable.
6. AWS EventBridge — Hourly rule invoking both IngestLambda and SwarmHubLambda (REFRESH_NETS_FORECAST) so player cards stay fresh automatically.
7. AWS Secrets Manager — KMS-encrypted OvercastAuditSigningSecret deriving HMAC-SHA256 planId and cancelToken capabilities (verified via timingSafeEqual) plus swarm audit digests.
8. AWS KMS (Customer-Managed Key) — Rotating CMK (alias/overcast-xi-ledger) encrypting SwarmActivityTable, SwarmDispatchQueue, and Secrets Manager signing secret.
9. Amazon Polly — Live Neural synthesis in Hindi (hi-IN, Kajal) and English (en-IN) for one-tap player call-off voice briefings (zero autoplay).
10. AWS Step Functions (2 Workflows) — OvercastPracticeGuardWorkflow (STANDARD, tracingEnabled: true) implements a real human-in-the-loop waitForTaskToken gate that pauses on every OPEN card, resumes via SendTaskSuccess on captain call-off, re-verifies Cedar DENY, and seals a SHA-256 audit digest; OvercastAgentWorkflow (EXPRESS) records a 4-stage Pass-state audit trace.
11. Amazon SQS (2 queues) — IngestDeadLetterQueue + KMS-encrypted SwarmDispatchQueue for cohort fan-out.
12. Amazon SNS — SquadAlertsTopic (server-side gated behind ALLOW_PUBLIC_SNS_DISPATCH=true + autoDispatch in public judging mode).
13. AWS SSM Parameter Store — Live runtime thresholds (/overcast-xi/config/conformal-threshold-ugm3, /overcast-xi/config/swarm-fanout-limit).
14. Amazon Cognito — Captain UserPool authentication for saved profiles and team decisions.
15. AWS X-Ray — Active tracing (Sampled=1) across API Lambdas (9 of 10 functions; WebShell static server intentionally omitted) and Step Functions Express.
16. Amazon CloudWatch — OvercastXiOpsDashboard, EMF metrics, Lambda/DLQ alarms, and OvercastXiSloCompositeAlarm.
```

### Team leader's contributions *(required)*
```text
Solo builder (Eartherai / khamirdesai) — end-to-end architecture, implementation, testing, deployment, and verification:
- Problem framing & CPCB data engineering: Audited 68,210 clean NW Delhi CPCB rows (XKDR DOI 10.5281/zenodo.24869180), quantified the shared-monitor mapping (Pitampura + Ashok Vihar → site_1434 Wazirpur), built the causal sealed December holdout (28/31 evaluable days, honest reporting of 0 switches / 27 missed changes).
- "Before You Leave" (/judge → /nets/{id}) full-stack feature: Built deterministic IST scheduler & 75m freshness/future-skew validator, conditional DynamoDB plan creation/idempotency/revision cancellation, Secrets Manager HMAC capability tokens, no-store polling with race guards, animated SVG cricket oval & falling bails, mobile 360×800 player view, and Hindi/English Polly voice playback.
- AWS Cedar & 16-service CDK v2 infrastructure: Authored all 10 fail-closed Cedar policies (5 permit + 5 forbid) with AVP_POLICY_ID_MAP, built OvercastPracticeGuardWorkflow (Standard SFN with real waitForTaskToken + SendTaskSuccess + KMS-sealed SHA-256 audit), provisioned the complete ap-southeast-2 serverless stack via CDK v2, enforced IAM S3 prefix isolation (live HTTP 403 AccessDenied), gated public chaos & SNS endpoints, and authored docs/DECISIONS.md (ADR-01 to ADR-15).
- Resilience & multi-view frontend: Implemented SingleflightGroup (32→1, 96.9% offload), BulkheadSemaphore, 3-state CircuitBreaker, L1+L2 DynamoDB SWR cache, SHA-256 hash-chained audit ledger, live Cedar Audit Bar, 5-step SFN Lifecycle Stepper, MapLibre 3D air twin, Esri Satellite + 3D OSM broadcast video studio, and Swarm & Users dashboard (with explicit simulated-cohort disclosures).
- Automated testing, live verification & demo: Wrote/verified 117/117 CI-gated tests (105 backend + CDK template security assertions + 12 Python QA invariants), wrote scripts/live_smoke.mjs (10/10 live AWS checks), verified desktop/mobile browser flows (0 console errors, 0 HTTP >= 400), and produced the 2m 54.9s 1080p demo video with live AWS Polly narration.
```

---

## PART 3 OF 3 — Feedback

### Help us evaluate you: your feedback on the AWS services you used *(required)*
```text
Specific friction points we hit while building and deploying Overcast XI in ap-southeast-2:

1. Amazon Verified Permissions (AWS Cedar) + CloudFormation validation:
   - CfnPolicy static descriptions are capped at 150 characters (caught by CloudFormation-Validate::F3018 at 186 chars during cdk diff). Putting that limit clearly in the CDK construct JSDoc/types would save trial-and-error.
   - IsAuthorized contextMap numeric values are 64-bit signed Long integers only (no Decimal/Double). For PM2.5 thresholds like 149.9 vs 150.0 µg/m³, we had to manually scale values into fixed-point deci-µg/m³ (Math.round(val * 10)) across shared contracts, Cedar policies, and Lambda code.
   - Determining policies returned by IsAuthorized contain opaque generated IDs (e.g., MhpVsFi64HbFcSyXx7YTD7) rather than the static policy description or logical alias, making live UI audit receipts harder for humans to read without an extra GetPolicy lookup or local mapping table.
   - Running with validationSettings: { mode: "OFF" } helped iterate quickly, whereas schema-backed validation lacked an ergonomic local CLI dry-run integrated directly with CDK synth.

2. New AWS Experience Free-Tier SCPs & onboarding diagnostics:
   - Managed SCP p-x2fpjjqp silently blocked Bedrock Runtime (Converse), Amazon Translate, and Amazon Comprehend. We only discovered these constraints at runtime rather than via a single preflight command listing enabled services/actions for the project's Free Tier plan and selected Region (ap-southeast-2).
   - Amazon CloudFront OAC distribution creation required an extra support verification step in a new project, so we served the private S3 web bundle cleanly over API Gateway HTTP API v2 + WebShellLambda instead. A clearer upfront indicator in AWS Settings or CDK synth would save significant hackathon debugging time.

3. AWS CDK v2 + API Gateway HTTP API v2:
   - Adding new routes sharing an existing HttpLambdaIntegration caused CloudFormation to recreate/rename the integration logical ID and update all existing routes on that integration. Stable explicit integration IDs by default would reduce unnecessary route churn in diffs.

4. Amazon Polly voice discovery:
   - Discovering which voice/engine combinations (e.g., Kajal neural hi-IN/en-IN vs generative voices) are supported in ap-southeast-2 took manual probing; surfacing a concise region×engine matrix inside the SDK docs or CLI errors would make bilingual India apps faster to build.
```

### What did you like about the AWS services you used? *(required)*
```text
What worked remarkably well and helped us ship a resilient, auditable hackathon build fast:

1. Amazon Verified Permissions (AWS Cedar):
   - Huge win. Deploying a real, fail-closed policy store (GYFcYUWDui9diiBGP2696R) with 10 static Cedar policies (5 permit + 5 forbid) worked seamlessly inside the Free Tier in ap-southeast-2, delivering sub-50 ms live ALLOW/DENY evaluations in our observed browser checks (15–40 ms on /nets/{id}). Adding a CDK-generated AVP_POLICY_ID_MAP turned opaque policy IDs into readable receipts like ForbidDisplayCancelledPlan (ShAA8hNvizgKGLZmzmMMTC).

2. AWS CDK v2 + cdk diff:
   - cdk diff caught our 150-character CfnPolicy description violation BEFORE deploy and confirmed our SwarmActivityTable expiresAt TTL update was an in-place update with no planned table replacement. Synthesizing and deploying 16 services in ~81 seconds made rapid safe iteration possible.

3. Amazon DynamoDB (PAY_PER_REQUEST + conditional writes + TTL):
   - Conditional PutItem (attribute_not_exists(pk)) backed our idempotent plan creation and application-level HTTP 409 parameter-conflict check. Conditional UpdateItem on (status = OPEN AND revision = :expected) made captain cancellation race-safe, and native expiresAt TTL keeps temporary winter practice cards self-cleaning at near-zero cost.

4. Amazon Polly (hi-IN + en-IN Neural):
   - Having crisp, natural Indian Hindi (hi-IN, Kajal Neural) and Indian English synthesis right in ap-southeast-2 meant players who prefer listening instead of reading a haze warning get instant spoken call-off alerts with zero extra ML infra or third-party API keys.

5. AWS Secrets Manager + KMS CMK + X-Ray + CloudWatch EMF:
   - Encrypting SwarmActivityTable, SwarmDispatchQueue, and OvercastAuditSigningSecret with one auto-rotating customer-managed KMS key required just a few lines of CDK. Secrets Manager let us derive tamper-proof HMAC capability tokens cleanly, X-Ray active tracing (Sampled=1) lit up end-to-end latency immediately, and CloudWatch EMF + Composite SLO alarms kept observability completely serverless and low-cost.
```
