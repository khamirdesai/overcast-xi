# Overcast XI — Cost & Scale Report

> **Region alignment note:** Illustrative estimates below originally referenced `ap-south-1`. Live deployment runs in `ap-southeast-2` (`OvercastXiStack` via CDK v2) with identical serverless pay-per-request posture.

**Target Sprint Budget:** `< USD 10.00` (local-first verified; cloud deploy gated on owner AWS sandbox authentication).

---

## 1. Architecture Cost Separation (`M × F` Independent of Viewers `W`)

Viewer actions (`POST /api/compare`, `GET /api/snapshots`, `GET /api/reveal/{id}`) read precomputed versioned S3 objects and make **0 upstream calls** to external air-data APIs:
- Verified locally in [backend/scripts/bench_local.ts](../backend/scripts/bench_local.ts) (`upstreamProviderCallsDuringReads: 0` across 1, 10, and 100 concurrent clients).
- For `M = 4` core PM2.5 sensors and `F = 24` hourly refreshes/day, live ingestion needs `96` upstream requests/day (plus bounded retries), independent of viewer count `W`.

## 2. Illustrative AWS Spend Breakdown (`ap-south-1`, 1,000 Visits / 10,000 API Calls)

| Component | Usage Assumption | Illustrative Cost |
|---|---|---|
| **Amazon API Gateway (HTTP API)** | 10,000 requests (`$1.00 / million`) | `$0.010` |
| **AWS Lambda (`CompareLambda` + `RevealLambda`)** | 10,000 × 256 MB × 0.25 s = 625 GB-s + requests | `$0.012` |
| **Amazon S3 (Private Web + Data)** | `< 50 MB` snapshots/outcomes/web shell + versioning | `< $0.050` |
| **Amazon CloudFront (OAC)** | ~1,000 visits × `< 1.5 MB` (no external raster tiles; gzip JS `367 KB`) | Free tier / `< $0.30` |
| **Amazon CloudWatch Logs** | 7-day retention (`RetentionDays.ONE_WEEK`), structured low-cardinality JSON | `< $0.10` |
| **Estimated Sprint Total** | No NAT Gateway, no provisioned concurrency, no GPU, no DynamoDB | **`< $0.50` (< $10 cap)** |

*Note: Budget alerts lag billing data, so API Gateway stage throttles (`25 rps` rate, `50` burst) and Lambda `reservedConcurrentExecutions: 10` are hard-configured in IaC.*

## 3. Local Concurrency Benchmark (NOT a Production Cloud Benchmark)

Measured locally on Apple Silicon (`127.0.0.1`, `Node v24.21.0`, [data/eval/local_benchmark.json](../data/eval/local_benchmark.json)):
- **Cold start (1st request):** `2.93 ms`
- **1 concurrent:** warm p50 `1.17 ms`, p95 `1.17 ms`, `0` errors
- **10 concurrent:** warm p50 `4.54 ms`, p95 `5.99 ms`, `0` errors
- **100 concurrent:** warm p50 `20.65 ms`, p95 `30.33 ms`, `0` errors
- **Upstream provider calls during reads:** `0`
