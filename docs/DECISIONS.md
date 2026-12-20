# Overcast XI — Architecture Decision Records (ADRs)

Concise log of the engineering and AWS design decisions behind **Overcast XI** (`ap-southeast-2`).

| ADR | Decision | Context & Trade-Off |
|---|---|---|
| **ADR-01** | **Lead with "Before You Leave" (`/judge` → `/nets/{id}`)** | Judges decide in 30 seconds. A single shareable practice link that flips `PROVISIONAL → CALLED_OFF` with falling bails solves a real winter cricket problem better than a generic AQI dashboard. |
| **ADR-02** | **Amazon Verified Permissions (10 static Cedar policies)** | Moved authorization out of ad-hoc `if` checks into fail-closed declarative Cedar (`5` permits + `5` explicit forbids, store `GYFcYUWDui9diiBGP2696R`) covering `DisplayPracticePlan`, `CancelPracticePlan`, `DispatchSwarmWave`, and `RecordCheckin`. |
| **ADR-03** | **Fixed-point deci-µg/m³ (`×10`) Cedar Long math** | AVP `contextMap` accepts 64-bit signed Long integers only (no floats). Scaling `149.9 → 1499` preserves `0.1 µg/m³` boundary precision strictly (`forecastDeciUgM3 < teamLimitDeciUgM3`). |
| **ADR-04** | **Human-readable `AVP_POLICY_ID_MAP` env var** | Live AVP returns opaque generated IDs (e.g., `MhpVsFi64HbFcSyXx7YTD7`). Injecting a CDK-generated ID→name map keeps UI receipts both cryptographically verifiable and readable without extra `GetPolicy` round-trips. |
| **ADR-05** | **AWS Step Functions Standard `waitForTaskToken` (`OvercastPracticeGuardWorkflow`)** | Replaced Pass-state-only orchestration for `/nets/{id}` with a durable Standard state machine that evaluates initial Cedar `ALLOW`, pauses on `waitForTaskToken`, resumes via `SendTaskSuccess` on captain cancel, re-verifies Cedar `DENY`, and seals a SHA-256 digest. |
| **ADR-06** | **HMAC capability token in `sessionStorage` only** | Avoids forcing login on volunteer captains while guaranteeing players can never cancel a practice card. `cancelToken` is verified with `timingSafeEqual` and NEVER returned on `GET /api/nets/{id}` or stored in URLs. |
| **ADR-07** | **DynamoDB conditional `PutItem`/`UpdateItem` + `expiresAt` TTL** | Prevents duplicate plan creation (`attribute_not_exists(pk)`), detects `clientRequestId` parameter conflicts (`409`), makes cancellation race-safe (`status = OPEN AND revision = :rev`), and self-cleans expired cards automatically. |
| **ADR-08** | **`Cache-Control: no-store` + monotonic poll guard** | Guarantees stale HTTP caches or out-of-order mobile polls never revert a `CALLED_OFF` (`rev 2`) screen back to an older `PROVISIONAL` (`rev 1`) verdict. |
| **ADR-09** | **75-minute freshness gate + future-skew check** | EventBridge refreshes `NETS_FORECAST#DELHI` hourly; missing, stale (`>=75m`), or future-skewed (`>5m` ahead) forecasts fail closed to `HOLD` via `ForbidDisplayStaleForecast`. |
| **ADR-10** | **Explicit S3 IAM `Deny` prefix isolation** | `CompareLambdaRole` cannot read `outcomes/*` and `RevealLambdaRole` cannot read `snapshots/*` or `eval/*` — enforced live (HTTP `403 AccessDenied`) and asserted in CI against the synthesized CloudFormation template. |
| **ADR-11** | **WebShellLambda over HTTP API v2 instead of CloudFront OAC** | New AWS Experience project required extra support verification for CloudFront; serving versioned static assets from private S3 via `WebShellLambda` kept the app 100% AWS-hosted over HTTPS with zero manual blockers. |
| **ADR-12** | **Gate public chaos & unauthenticated SNS dispatch** | `POST /api/engineering/chaos` returns `HTTP 403` unless `ENABLE_PUBLIC_CHAOS=true`; `POST /api/agent/run` SNS publish requires server-side `ALLOW_PUBLIC_SNS_DISPATCH=true` + `autoDispatch`. |
| **ADR-13** | **Amazon Polly (`hi-IN` Kajal Neural + `en-IN`) instead of Bedrock SCP blockers** | Managed SCP `p-x2fpjjqp` denied Bedrock Converse/Translate/Comprehend on the Free Tier plan; Polly Neural Hindi/English worked natively in `ap-southeast-2` for spoken call-off alerts. |
| **ADR-14** | **Honest holdout & grid resolution disclosures** | Report December 2024 Wazirpur swings (`552 → 298`, `202.25 → 247.75`), calibrated Model `D` holdout (`0` switches / `0` harmful / `27` missed changes), `~45 km` global CAMS grid resolution, and simulated community cohorts upfront. |
| **ADR-15** | **3-suite GitHub Actions CI + live smoke script** | Every push runs Node 22 (`cdk synth` + `115+` backend & CDK assertion tests + Vite build) and Python 3.12 (`12` QA/physics invariant tests), complemented by `scripts/live_smoke.mjs` verifying live AWS end-to-end. |

## ADR-16: Amazon Bedrock Mantle via Pure-Node SigV4 + Deterministic Numeric Grounding
- **Context:** Classic `bedrock-runtime` Converse calls are blocked by managed Free Tier SCP `p-x2fpjjqp` in our project's selected Region (`ap-southeast-2`), whereas `bedrock-mantle.ap-southeast-2.api.aws` serves 38 live OpenAI-compatible models over SigV4.
- **Decision:** Add a zero-dependency Node 22 `crypto` + `fetch` SigV4 client (`backend/src/awsSigV4.ts`) calling `bedrock-mantle` (`mistral.ministral-3-14b-instruct` with `qwen.qwen3-coder-30b-a3b-instruct` fallback), then verify every numeric claim >= 10 in the bilingual output against authoritative live card numbers before returning it (`verifyBriefGrounding`).
- **Consequence:** Zero hallucinated PM2.5 numbers can reach WhatsApp copy; if a model hallucinates or times out, the handler falls back deterministically while reporting `rejectedHallucination: true`.

## ADR-17: Amazon Location Service (Places v2 + Routes v2) Commute-Exposure Dose
- **Context:** Knowing PM2.5 at the ground alone misses the scooter/car commute exposure on Delhi's arterial roads.
- **Decision:** Wire `geo-places:SearchText` and `geo-routes:CalculateRoutes` via `awsSigV4.ts` on `GET /api/nets/commute?origin=...` to compute real road distance (`km`), drive duration (`min`), and round-trip inhaled PM2.5 dose (unmasked vs 90% N95 attenuation) using fixed ventilation `1.2 m³/hr`.
- **Consequence:** Zero third-party mapping API keys required on the backend; every player can estimate round-trip commute dose before leaving home.

## ADR-18: EventBridge Scheduler Auto-Guard + Step Functions `States.Timeout` Catch
- **Context:** `OPEN` cards wait on a durable Step Functions Standard `waitForTaskToken` gate (24h timeout); a card should also schedule a one-time pre-practice Cedar re-check and handle timeout expiry cleanly without orphaned resources.
- **Decision:** Arm a self-deleting one-time EventBridge Scheduler trigger (`ActionAfterCompletion: "DELETE"`) at card creation via a confused-deputy-safe `NetsSchedulerInvokeRole` (`aws:SourceAccount` + `aws:SourceArn`), disarm it on captain cancellation, and pass Lambda's own ARN at runtime (`context.invokedFunctionArn`) to avoid CDK circular dependencies. Add a `States.Timeout` catch branch (`SealTimeoutAudit` → `PracticeTimeoutSealed`) on `awaitCaptainCallOff`.
- **Consequence:** Clean lifecycle from creation through cancellation or timeout expiry, with zero CloudFormation circular dependencies or orphaned schedules.
