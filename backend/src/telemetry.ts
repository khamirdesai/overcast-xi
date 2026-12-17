import {
  CITY_PACKS,
  type RequestTraceEntry,
  type SystemTelemetry,
} from "@overcast-xi/shared";

const MAX_TRACES = 20;
const MAX_LATENCY_SAMPLES = 512;

export class LruCache<T> {
  private readonly store = new Map<string, T>();

  constructor(readonly capacity: number = 256) {}

  get size(): number {
    return this.store.size;
  }

  get(key: string): T | undefined {
    const val = this.store.get(key);
    if (val === undefined) return undefined;
    this.store.delete(key);
    this.store.set(key, val);
    return val;
  }

  set(key: string, val: T): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.capacity) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, val);
  }

  clear(): void {
    this.store.clear();
  }
}

export class TelemetryCollector {
  private readonly startedAtMs = Date.now();
  private totalRequests = 0;
  private compareRequests = 0;
  private cacheHits = 0;
  private cacheMisses = 0;
  private readonly latencies: number[] = [];
  private readonly traces: RequestTraceEntry[] = [];

  record(entry: RequestTraceEntry, emitEmf: boolean = true): void {
    this.totalRequests += 1;
    if (entry.route === "POST /compare") {
      this.compareRequests += 1;
      if (entry.cacheStatus === "HIT") this.cacheHits += 1;
      if (entry.cacheStatus === "MISS") this.cacheMisses += 1;
    }

    if (this.latencies.length >= MAX_LATENCY_SAMPLES) {
      this.latencies.shift();
    }
    this.latencies.push(entry.handlerMs);

    this.traces.unshift(entry);
    if (this.traces.length > MAX_TRACES) {
      this.traces.pop();
    }

    if (emitEmf) {
      // CloudWatch Embedded Metric Format (EMF) low-cardinality structured log
      const emfRecord = {
        _aws: {
          Timestamp: Date.now(),
          CloudWatchMetrics: [
            {
              Namespace: "OvercastXI",
              Dimensions: [["Service", "Route"]],
              Metrics: [
                { Name: "HandlerLatencyMs", Unit: "Milliseconds" },
                { Name: "CacheHit", Unit: "Count" },
                { Name: "UniqueEvidenceCount", Unit: "Count" },
                { Name: "StaleRefusal", Unit: "Count" },
                { Name: "OutageSimulated", Unit: "Count" },
              ],
            },
          ],
        },
        Service: "overcast-xi-compare",
        Route: entry.route,
        requestId: entry.requestId,
        snapshotId: entry.snapshotId,
        cacheKey: entry.cacheKey,
        cacheStatus: entry.cacheStatus,
        status: entry.status,
        HandlerLatencyMs: entry.handlerMs,
        CacheHit: entry.cacheStatus === "HIT" ? 1 : 0,
        UniqueEvidenceCount: entry.uniqueEvidenceCount ?? 0,
        StaleRefusal: entry.reasonCodes.includes("STALE") ? 1 : 0,
        OutageSimulated: entry.reasonCodes.includes("OUTAGE_SIMULATED") ? 1 : 0,
        recommendationState: entry.recommendationState,
        reasonCodes: entry.reasonCodes,
      };
      console.log(JSON.stringify(emfRecord));
    }
  }

  private percentile(p: number): number {
    if (this.latencies.length === 0) return 0;
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return Number(sorted[Math.max(0, idx)].toFixed(2));
  }

  snapshot(cacheEntries: number, cacheCapacity: number): SystemTelemetry {
    const compareTotal = this.cacheHits + this.cacheMisses;
    const hitRate = compareTotal > 0 ? (100 * this.cacheHits) / compareTotal : 0;
    const isAws = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.DATA_BUCKET_NAME);
    return {
      schemaVersion: "1.0.0",
      service: "overcast-xi-compare",
      uptimeSec: Number(((Date.now() - this.startedAtMs) / 1000).toFixed(1)),
      mode: isAws ? "AWS_SERVERLESS" : "LOCAL_REPLAY",
      region: process.env.AWS_REGION ?? "ap-southeast-2",
      totalRequests: this.totalRequests,
      compareRequests: this.compareRequests,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      cacheHitRatePct: Number(hitRate.toFixed(1)),
      cacheEntries,
      cacheCapacity,
      latencyP50Ms: this.percentile(50),
      latencyP95Ms: this.percentile(95),
      upstreamCallsPerViewerRequest: 0,
      cityPacks: [...CITY_PACKS],
      iamIsolation: [
        {
          roleName: "CompareLambdaRole",
          allowedPrefixes: ["s3:GetObject -> snapshots/*", "s3:GetObject -> eval/*"],
          deniedPrefixes: ["DENY s3:GetObject,ListBucket,PutObject -> outcomes/*"],
          purpose: "Stateless policy comparison & metadata; structurally blind to hindsight outcomes.",
        },
        {
          roleName: "RevealLambdaRole",
          allowedPrefixes: ["s3:GetObject -> outcomes/*"],
          deniedPrefixes: [
            "DENY s3:GetObject,ListBucket,PutObject -> snapshots/*",
            "DENY s3:GetObject,ListBucket,PutObject -> eval/*",
          ],
          purpose: "Explicitly user-triggered replay outcome reveal only.",
        },
        {
          roleName: "IngestLambdaRole",
          allowedPrefixes: [
            "s3:PutObject -> snapshots/*",
            "dynamodb:GetItem,PutItem -> CityPointerTable",
          ],
          deniedPrefixes: ["DENY s3:* -> outcomes/*"],
          purpose: "Hourly EventBridge collection; writes immutable digest snapshots + CAS pointer.",
        },
      ],
      ingestionSpec: {
        schedule: "rate(1 hour) via EventBridge Scheduler (disabled in replay mode)",
        enabledInReplayMode: false,
        upstreamFormula: "M sensors x F hourly refreshes + bounded jitter retries (independent of viewers W)",
        pointerStore: "DynamoDB CityPointerTable (PAY_PER_REQUEST, PK=cityId)",
        conditionalWriteCondition:
          "attribute_not_exists(issueEpoch) OR issueEpoch < :newIssueEpoch",
        dlqRetentionDays: 14,
      },
      recentTraces: [...this.traces],
    };
  }
}
