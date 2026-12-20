# Overcast XI — WeMakeDevs × AWS Winter Hacks Submission Pack

> Copy-pasteable answers for every field of the official submission form (`https://www.wemakedevs.org/aws/winter`). Every claim below matches the live deployed stack in the project's selected Region (`ap-southeast-2`), **`19` live AWS services**, **`131/131` CI-gated tests** (Node 22 + CDK assertions + Python 3.12), and **`13/13` live AWS smoke verification** (`scripts/live_smoke.mjs`).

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

*(Bonus live player card example — shows `CALLED OFF` with fallen bails, live AWS Cedar `DENY`, and completed 5-step Standard Step Functions `waitForTaskToken` `SUCCEEDED` receipt: `https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com/nets/941af3689cd4d75f01a2951f`)*

### YouTube video demo link *(required)*
Upload **`demo-video/overcast-xi-full-demo.mp4`** (`174.90s` / `2m 54.9s`, `1920×1080`, `30fps`, H.264/AAC) with **`demo-video/thumbnail-1280x720.jpg`** (`1280×720` YouTube-native; full-resolution master at **`demo-video/poster.jpg`**, `1920×1080`) as the custom thumbnail, set to **Public** or **Unlisted**, and paste the YouTube URL here.

### What does your project do? *(required)*
```text
Overcast XI turns a fast-changing winter air forecast into one shareable go/no-go link for a sports team. AWS Cedar re-checks that link every time a player opens it.

THE PROBLEM
Delhi PM2.5 can change sharply within two hours. Readings from the Wazirpur CPCB monitor, 11 AM → 1 PM IST:
- 19 Dec 2024: 552 → 298 µg/m³ (254 lower)
- 31 Dec 2024: 202.25 → 247.75 µg/m³ (45.5 higher)
Captains still forward a screenshot of one morning AQI number. Squads either travel into worse air or cancel after the air has already cleared.

WHO IT IS FOR
Amateur cricket captains, players, parents, coaches and runners. The pilot is Pitampura Sports Complex (NW Delhi). The app also has city-scale forecasts for anywhere in the world.

HOW IT WORKS: "BEFORE YOU LEAVE"
1. The captain creates one link (/judge → /nets/{id}). They pick a future 11:00 AM or 1:00 PM IST slot and set the team's own PM2.5 cutoff, labelled "Team rule only — not medical clearance". The plan is saved with a DynamoDB conditional write (revision 1, expiresAt TTL). Each card also gets its own one-time EventBridge Scheduler trigger, which deletes itself after it runs (ActionAfterCompletion: DELETE). An HMAC-signed cancel capability is kept only in sessionStorage. It never appears in URLs or GET responses.
2. Every open is authorized again, live. GET /api/nets/{id} calls Amazon Verified Permissions (policy store GYFcYUWDui9diiBGP2696R). Cedar allows the card to display only when all of these are true:
   - the plan is OPEN
   - the slot hasn't passed
   - the forecast is less than 75 min old
   - the forecast is below the team limit (compared as fixed-point deci-µg/m³ Long values)
   If any check fails, the card isn't shown. Responses are Cache-Control: no-store, and the page polls every 5 s while visible.
3. Players can see what the commute will cost them. GET /api/nets/commute?origin=... uses Amazon Location Service (Places v2 + Routes v2) to get the real road distance and drive time, then works out the round-trip PM2.5 dose breathed in, unmasked and with a 90% N95. Live check: Sector 14, Rohini → Pitampura Sports Complex = 5.1 km, 13 min, 62 µg unmasked vs 6.2 µg with an N95 (552 ms).
4. Captains can share a WhatsApp message. POST /api/nets/{id}/brief uses Amazon Bedrock (Mantle endpoint, mistral.ministral-3-14b-instruct, falling back to qwen.qwen3-coder-30b-a3b-instruct) to write the message in English and Hindi. A deterministic verifier (verifyBriefGrounding) then checks every number in the message against the card's facts before it is returned. Live check: 1480 ms, groundingVerified: true.
5. Call-off takes one tap and leaves a durable audit trail:
   HMAC token check (timingSafeEqual) → Cedar CancelPracticePlan → conditional UpdateItem OPEN → CALLED_OFF (rev 1 → 2) → schedule ARMED → DISARMED_ON_CANCEL → SendTaskSuccess resumes OvercastPracticeGuardWorkflow (Standard Step Functions, waitForTaskToken) → Cedar re-check returns DENY via ForbidDisplayCancelledPlan → KMS SHA-256 audit seal.
   Players see fallen bails and the live 5-step workflow stepper. They can tap to hear an Amazon Polly Neural briefing in Hindi (hi-IN, Kajal) or English (en-IN).

One captain. Eleven players. One verified decision before anyone leaves home.

SEE IT LIVE (NO LOGIN)
- Judge Hero: https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com/judge
- CALLED OFF player card with a completed Standard Step Functions waitForTaskToken SUCCEEDED receipt: https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com/nets/941af3689cd4d75f01a2951f
- Cedar decision audit ledger (DynamoDB): GET /api/nets/audit

BEYOND THE CARD
- Global 48h Explore view (~45 km CAMS grid)
- 3D MapLibre city air twin
- Satellite broadcast studio with in-browser MP4 export
- Swarm & Users: 6 simulated community cohorts running on live AWS (Step Functions, SQS, KMS, SSM, Secrets Manager, X-Ray). The UI says that the cohorts are simulated.

HONEST SCIENCE
- Data: 68,210 clean NW Delhi CPCB rows (XKDR, DOI 10.5281/zenodo.24869180), with a sealed December 2024 holdout.
- Calibrated Model D, 28/31 evaluable days: 0 switches (0 harmful, 27 missed useful changes), mean regret 66.29. It is safe, but it does not yet do better than keeping the original plan.
- Raw uncalibrated Model D: 25 switches, 5 of them harmful. Reported as measured.
- Resolution: the global CAMS grid is about 45 km, so forecasts are city-scale, not street-level.

ENGINEERING EVIDENCE
- 131/131 CI-gated tests in dual-job GitHub Actions: 119 Node 22 tests (including 18 CDK CloudFormation template security assertions) and 12 Python 3.12 physics/QA invariants
- 13/13 live AWS smoke checks (scripts/live_smoke.mjs)
- 18 ADRs (docs/DECISIONS.md, ADR-01 to ADR-18)
- 19 AWS services deployed with CDK v2 in the selected Region (ap-southeast-2, Sydney)
```

### How did you use AWS in your project? *(required)*
```text
Overcast XI runs 19 live AWS services, all deployed with AWS CDK v2 in the project's selected Region (ap-southeast-2, Sydney).

AWS OPEN SOURCE STACK
- AWS Cedar (policies/overcast-xi.cedar): 10 static policies that deny by default (4 permit + 6 explicit forbid). Pollution values are passed as fixed-point deci-µg/m³ integers.
- AWS CDK v2 (TypeScript, infra/lib/overcast-xi-stack.ts): the whole stack as code, with least-privilege IAM and explicit S3 Deny boundaries. Every change was reviewed with cdk diff before deploy. CDK also injects AVP_POLICY_ID_MAP so the app can show policy names instead of generated IDs.
- AWS SDK for JavaScript v3: modular clients for Verified Permissions, DynamoDB, S3, Secrets Manager, SSM, KMS, SQS, SNS, Step Functions, Polly and Cognito.
- CloudWatch Embedded Metric Format: latency, cache and decision metrics emitted directly from Lambda, with no agent.
- Agent Toolkit for AWS: Region-aware setup and live service checks in the selected Region (ap-southeast-2).
- Our own SigV4 client with no dependencies (backend/src/awsSigV4.ts): Node 22 crypto + fetch, no extra npm packages. It signs the Bedrock Mantle, Amazon Location and EventBridge Scheduler REST calls.

CEDAR POLICIES (Amazon Verified Permissions, policy store GYFcYUWDui9diiBGP2696R)
Permit (4): PermitDisplayPracticePlan, PermitCancelPracticePlan, PermitSwarmDispatch, PermitCohortCheckin
Forbid (6): ForbidDisplayCancelledPlan, ForbidDisplayStaleForecast, ForbidDisplayAboveTeamLimit, ForbidDisplayElapsedSlot, ForbidExcessiveFanout, ForbidUnverifiedSnsEmergency
Decisions come back as readable receipts. For example, ForbidDisplayCancelledPlan (ShAA8hNvizgKGLZmzmMMTC) returned DENY in 15 ms in an observed browser check. Every decision is written to a live DynamoDB audit ledger (GET /api/nets/audit).

STEP FUNCTIONS (2 workflows)
- OvercastPracticeGuardWorkflow (STANDARD, tracingEnabled: true): each OPEN card pauses on a real waitForTaskToken → the captain's call-off resumes it with SendTaskSuccess → Cedar is re-checked after cancellation (must return DENY) → a SHA-256 audit digest is sealed with KMS. A States.Timeout catch routes to SealTimeoutAudit.
- OvercastAgentWorkflow (EXPRESS): records a 4-stage Pass-state audit trace.

19 LIVE SERVICES
1. Amazon Verified Permissions: Cedar authorization on every card open and every call-off (10 static policies).
2. AWS Step Functions: the 2 workflows above.
3. Amazon Bedrock (Mantle, OpenAI-compatible SigV4 endpoint bedrock-mantle.ap-southeast-2.api.aws): POST /api/nets/{id}/brief writes English + Hindi WhatsApp copy using mistral.ministral-3-14b-instruct, falling back to qwen.qwen3-coder-30b-a3b-instruct. A deterministic numeric verifier (verifyBriefGrounding) must pass before the copy is returned. Live check: 1480 ms, groundingVerified: true.
4. Amazon Location Service: Places v2 (geo-places:SearchText) + Routes v2 (geo-routes:CalculateRoutes), signed with SigV4. GET /api/nets/commute?origin=... returns road distance, drive time, and the round-trip PM2.5 dose breathed in, unmasked vs a 90% N95. Live check: Sector 14, Rohini → Pitampura Sports Complex = 5.1 km, 13 min, 62 µg vs 6.2 µg (552 ms).
5. Amazon EventBridge Scheduler: one one-time trigger per card that deletes itself after running (ActionAfterCompletion: DELETE), moving ARMED → DISARMED_ON_CANCEL on call-off. The IAM trust policy is scoped to schedule-group/default with aws:SourceAccount + aws:SourceArn conditions, which protects against the confused-deputy problem.
6. Amazon EventBridge: an hourly rule refreshes IngestLambda and SwarmHubLambda.
7. Amazon API Gateway (HTTP API v2): the single HTTPS entry point for the SPA shell and all /api/* routes, with stage throttling.
8. AWS Lambda (Node.js 22, 10 functions): isolated least-privilege handlers (WebShell, LiveProxy, Compare, Reveal, Captain, Coach, VoiceAgent, AgentOrchestrator, SwarmHub, Ingest).
9. Amazon S3: two private buckets. The IAM DENY on prefixes is proven live (HTTP 403 AccessDenied at /api/system/probe-iam-deny).
10. Amazon DynamoDB (4 on-demand tables):
    - conditional PutItem/UpdateItem revisions with native expiresAt TTL
    - a compare-and-swap pointer table
    - an L2 stale-while-revalidate cache table
    - the live Cedar audit ledger
11. AWS Secrets Manager: the HMAC-SHA256 signing secret behind planIds, cancel tokens and audit digests.
12. AWS KMS: a rotating customer-managed key (alias/overcast-xi-ledger) that encrypts the ledger table, the dispatch queue and the signing secret.
13. Amazon Polly: Neural voice briefings in hi-IN (Kajal) and en-IN. Tap-to-play only, never autoplay.
14. Amazon SQS: 2 queues (a KMS-encrypted dispatch queue and a dead-letter queue).
15. Amazon SNS: SquadAlertsTopic. Public dispatch is blocked in production unless explicitly turned on.
16. AWS Systems Manager Parameter Store: runtime thresholds (conformal threshold, fan-out limit).
17. Amazon Cognito: captain user pool for saved profiles.
18. AWS X-Ray: active tracing on 9 of 10 Lambdas (the static WebShell is left out on purpose) and on Step Functions.
19. Amazon CloudWatch: OvercastXiOpsDashboard, EMF metrics, Lambda and DLQ alarms, and OvercastXiSloCompositeAlarm.
```

### Team leader's contributions *(required)*
```text
Solo build (Eartherai / khamirdesai). I designed, built, tested, deployed and verified everything myself.

DATA & SCIENCE
- Audited 68,210 clean NW Delhi CPCB rows (XKDR, DOI 10.5281/zenodo.24869180). Documented that Pitampura and Ashok Vihar both map to one shared monitor (site_1434, Wazirpur).
- Built the sealed December 2024 causal holdout and published the results as measured:
  - calibrated Model D: 0 switches on 28/31 evaluable days, 27 missed useful changes, mean regret 66.29
  - raw Model D: 25 switches, 5 of them harmful

"BEFORE YOU LEAVE" (/judge → /nets/{id})
- IST slot scheduler, 75-minute forecast freshness check, and future-skew validation.
- Conditional DynamoDB plan creation (idempotent, HTTP 409 on parameter conflict) and revision-checked cancellation.
- HMAC capability tokens signed with a key from Secrets Manager and compared with timingSafeEqual.
- A self-deleting EventBridge Scheduler trigger per card (ARMED → DISARMED_ON_CANCEL), with an IAM trust policy that guards against the confused-deputy problem.
- Bedrock Mantle bilingual WhatsApp brief (EN + HI). A deterministic numeric verifier (verifyBriefGrounding) blocks any copy whose numbers don't match the card.
- Amazon Location commute dose: real road distance and drive time → round-trip PM2.5 dose breathed in, unmasked vs N95.
- no-store polling with race guards, an animated SVG cricket oval with falling bails, a mobile player view, and Hindi/English Polly playback.

AWS ARCHITECTURE (CDK v2, 19 services, selected Region ap-southeast-2)
- Wrote all 10 static Cedar policies (4 permit + 6 explicit forbid) and the CDK-injected AVP_POLICY_ID_MAP.
- Built OvercastPracticeGuardWorkflow: a Standard workflow with a real waitForTaskToken pause → SendTaskSuccess → Cedar re-check after cancellation → KMS SHA-256 audit seal, plus a States.Timeout catch to SealTimeoutAudit. Avoided a Lambda/state-machine circular dependency by setting an explicit stateMachineName and building the ARN deterministically.
- Wrote backend/src/awsSigV4.ts, a SigV4 client with no dependencies (Node 22 crypto + fetch), for the Bedrock Mantle, Amazon Location and EventBridge Scheduler REST calls.
- Enforced S3 prefix isolation with IAM (proven by a live HTTP 403) and blocked the public chaos and SNS endpoints in production.
- Wrote 18 ADRs (docs/DECISIONS.md, ADR-01 to ADR-18).

RESILIENCE & FRONTEND
- Singleflight request collapsing, a bulkhead semaphore, a 3-state circuit breaker, and an L1 + L2 DynamoDB stale-while-revalidate cache.
- A SHA-256 hash-chained audit ledger, a live Cedar audit bar, and a 5-step Step Functions lifecycle stepper.
- MapLibre 3D air twin, satellite broadcast studio, and the Swarm & Users dashboard. The UI says the cohorts are simulated.

VERIFICATION & DEMO
- 131/131 CI-gated tests in dual-job GitHub Actions: 119 Node 22 tests (including 18 CDK CloudFormation template security assertions) and 12 Python 3.12 physics/QA invariants.
- scripts/live_smoke.mjs: 13/13 checks against live AWS.
- Produced the 2m 54.9s demo video (demo-video/overcast-xi-full-demo.mp4, 1920x1080, 30fps, H.264/AAC), the custom YouTube thumbnail (demo-video/thumbnail-1280x720.jpg) and the poster (demo-video/poster.jpg, 1920x1080).
```

---

## PART 3 OF 3 — Feedback

### Help us evaluate you: your feedback on the AWS services you used *(required)*
```text
Specific problems we hit building Overcast XI in the selected Region (ap-southeast-2), each with a suggested fix:

1. Verified Permissions: CfnPolicy description limit
   Static policy descriptions are capped at 150 characters. cdk diff only caught it as CloudFormation-Validate::F3018 when a description reached 186 chars.
   Suggestion: put the limit in the CDK construct types/JSDoc and check it at synth time.

2. Cedar: IsAuthorized contextMap only accepts integer numbers
   Numeric context values must be 64-bit signed Long; there is no decimal type. Comparing 149.9 vs 150.0 µg/m³ meant scaling every value to fixed-point deci-µg/m³ (Math.round(v * 10)) in shared contracts, policies and Lambda code.
   Suggestion: first-class decimal support in context, or a documented fixed-point pattern.

3. Verified Permissions: determining-policy IDs are opaque
   IsAuthorized returns generated IDs (e.g., ShAA8hNvizgKGLZmzmMMTC), not the policy description or a logical name. Audit receipts aren't readable by people without extra work. We solved it with a CDK-injected AVP_POLICY_ID_MAP.
   Suggestion: an optional policy alias or name field returned in determiningPolicies.

4. Step Functions waitForTaskToken + Lambda: circular dependency
   The Lambda needs the state machine ARN to call SendTaskSuccess, and the state machine needs the Lambda. In CDK this creates a circular reference. We broke it with an explicit stateMachineName and a deterministic ARN.
   Suggestion: document this pattern in the CDK Step Functions callback examples.

5. EventBridge Scheduler: REST idempotency tokens and the trust-policy validator
   - The REST API requires ClientToken in the CreateSchedule POST body and ?clientToken= on DELETE. An empty value returns HTTP 400.
   - The CreateSchedule IAM trust-policy validator requires aws:SourceArn to match schedule-group/default (StringEquals). It rejects narrower ArnLike wildcards such as schedule/default/prefix-*.
   Suggestion: call out both requirements in the REST API reference and the confused-deputy guidance, and allow schedule-name-prefix scoping in the validator.

6. Bedrock in a new project: Runtime vs Mantle parity
   Classic bedrock-runtime Converse was blocked by the managed Free Tier SCP p-x2fpjjqp in ap-southeast-2. Meanwhile bedrock-mantle.ap-southeast-2.api.aws served 38 live models via SigV4. Working this out took hours of probing.
   Suggestion: clear parity and status docs in AWS Settings showing which Bedrock endpoints and models are available for the project's plan and selected Region.

7. New AWS experience: Free Tier SCP visibility and CloudFront
   The same managed SCP (p-x2fpjjqp) also blocked Amazon Translate and Amazon Comprehend without any warning. We only found out at runtime.
   CloudFront with OAC needed an extra verification step in a new project, so we served the private web bundle through API Gateway HTTP API v2 + Lambda instead.
   Suggestion: one preflight command, or a page in AWS Settings, that lists the allowed services and actions for the project's plan and selected Region.

8. CDK + API Gateway HTTP API v2: integration logical ID churn
   Adding a route to an existing HttpLambdaIntegration changed the integration's logical ID, which touched every route on it in the diff.
   Suggestion: stable, explicit integration IDs by default.

9. Amazon Polly: voice/engine availability per Region
   Finding which voice + engine combinations work in ap-southeast-2 (e.g., Kajal Neural for hi-IN / en-IN) took manual probing.
   Suggestion: a Region × engine × voice matrix in the SDK docs, or listed in the error message for unsupported combinations.
```

### What did you like about the AWS services you used? *(required)*
```text
1. Amazon Verified Permissions (AWS Cedar)
   We got a real authorization layer that denies by default (policy store GYFcYUWDui9diiBGP2696R, 10 static policies, 4 permit + 6 explicit forbid), running on the Free Tier in the selected Region (ap-southeast-2). Explicit forbid policies let us write the safety rules ("never show a cancelled plan") separately from the permit rules. ForbidDisplayCancelledPlan returned DENY in 15 ms in an observed browser check, fast enough to call on every page open.

2. AWS Step Functions (Standard + waitForTaskToken)
   We got a durable human-in-the-loop pause without running any servers. Each OPEN card waits on a real task token, and the captain's tap resumes it with SendTaskSuccess. A States.Timeout catch seals an audit record even if nobody acts. The execution history doubles as an audit receipt judges can open. Express mode covered our cheap 4-stage agent trace.

3. Amazon Bedrock (Mantle endpoint)
   The OpenAI-compatible endpoint in ap-southeast-2 served 38 live models with plain SigV4 + fetch. Switching from mistral.ministral-3-14b-instruct to the qwen.qwen3-coder-30b-a3b-instruct fallback was just a different model ID. That left our effort for the part that matters: a deterministic numeric check so generated copy never misstates the forecast.

4. Amazon Location Service (Places v2 + Routes v2)
   Two signed calls turn a typed origin into real road distance and drive time. That gave us a commute PM2.5 dose grounded in an actual route instead of straight-line distance (Sector 14, Rohini → Pitampura: 5.1 km, 13 min, 552 ms live).

5. Amazon EventBridge Scheduler
   ActionAfterCompletion: DELETE gives every card its own one-time trigger that removes itself after it runs. That means no cleanup job, and no orphaned schedules piling up in the project.

6. AWS CDK v2 + cdk diff
   We deployed 19 services from one TypeScript stack. cdk diff caught the 186-character CfnPolicy description before deploy. It also confirmed that adding expiresAt TTL was an in-place update, not a table replacement. CDK let us inject AVP_POLICY_ID_MAP so the UI shows readable receipts.

7. Amazon DynamoDB (on-demand, conditional writes, TTL)
   attribute_not_exists(pk) gave us idempotent plan creation. A conditional update on (status = OPEN AND revision = :expected) made cancellation safe against races. Native TTL clears out expired practice cards at near-zero cost.

8. Amazon Polly (hi-IN + en-IN Neural)
   Natural Hindi (Kajal) and Indian English voices are available directly in ap-southeast-2. Players who would rather listen than read a haze warning get a spoken briefing, with no extra ML infrastructure and no third-party API keys.

9. KMS, Secrets Manager, X-Ray, CloudWatch EMF
   A few lines of CDK gave us:
   - one rotating customer-managed key encrypting the ledger table, the dispatch queue and the signing secret
   - HMAC capability tokens signed with a key from Secrets Manager
   - end-to-end X-Ray traces on 9 of 10 Lambdas and Step Functions
   - EMF metrics feeding a composite SLO alarm, with no agents to run
```
