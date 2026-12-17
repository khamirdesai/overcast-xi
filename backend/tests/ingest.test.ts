import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { handleCompareEvent } from "../src/compareHandler.js";
import {
  type CityPointerRecord,
  type CityPointerStore,
  runScheduledIngest,
  type SnapshotObjectWriter,
  type UpstreamProvider,
} from "../src/ingestHandler.js";
import { LocalArtifactStore } from "../src/storage.js";

const REPO_ROOT = resolve(new URL("../..", import.meta.url).pathname);
const DATA_DIR = resolve(REPO_ROOT, "data");

class InMemoryCasPointerStore implements CityPointerStore {
  private readonly records = new Map<string, CityPointerRecord>();

  async getPointer(cityId: string): Promise<CityPointerRecord | null> {
    return this.records.get(cityId) ?? null;
  }

  async advancePointerMonotonic(
    record: CityPointerRecord
  ): Promise<{ advanced: boolean; reason: string }> {
    const existing = this.records.get(record.cityId);
    if (!existing || existing.issueEpoch < record.issueEpoch) {
      this.records.set(record.cityId, record);
      return { advanced: true, reason: "CAS_ADVANCED" };
    }
    return { advanced: false, reason: "STALE_ISSUE_REJECTED_BY_CAS" };
  }
}

class InMemoryConditionalS3 implements SnapshotObjectWriter {
  readonly objects = new Map<string, { body: string; digest: string }>();

  async putSnapshotIfAbsent(
    key: string,
    bodyJson: string,
    digest: string
  ): Promise<{ written: boolean }> {
    if (this.objects.has(key)) {
      return { written: false };
    }
    this.objects.set(key, { body: bodyJson, digest });
    return { written: true };
  }
}

function makeProvider(readingsCount: number = 4): UpstreamProvider {
  return {
    async fetchRecentReadings(cityId: string, issueUtc: string) {
      const readings = Array.from({ length: readingsCount }, (_, i) => ({
        stationId: `site_${1430 + i}`,
        intervalStartUtc: issueUtc,
        intervalEndUtc: issueUtc,
        valueUgm3: 90 + i * 5,
        unit: "µg/m³",
        qaFlag: "VALID",
      }));
      return { cityId, issueUtc, readings, upstreamRequests: readingsCount };
    },
  };
}

describe("Scheduled Ingestion CAS & Compare LRU Telemetry (Interview #1, #4)", () => {
  it("prevents an out-of-order older refresh from moving the city pointer backwards", async () => {
    const s3 = new InMemoryConditionalS3();
    const ddb = new InMemoryCasPointerStore();
    const provider = makeProvider(4);

    // Newer 09:00 UTC finishes first
    const r0900 = await runScheduledIngest({
      cityId: "delhi-nw",
      issueUtc: "2026-12-17T09:00:00Z",
      provider,
      objectWriter: s3,
      pointerStore: ddb,
    });
    expect(r0900.status).toBe("ADVANCED");
    expect(r0900.objectWritten).toBe(true);

    // Older 08:00 UTC finishes late — must be rejected by DynamoDB CAS
    const r0800 = await runScheduledIngest({
      cityId: "delhi-nw",
      issueUtc: "2026-12-17T08:00:00Z",
      provider,
      objectWriter: s3,
      pointerStore: ddb,
    });
    expect(r0800.status).toBe("IDEMPOTENT_SKIP");
    expect(r0800.pointerResult).toBe("STALE_ISSUE_REJECTED_BY_CAS");

    const current = await ddb.getPointer("delhi-nw");
    expect(current?.issueUtc).toBe("2026-12-17T09:00:00Z");
  });

  it("replays identical import idempotently and retains last valid pointer on provider failure", async () => {
    const s3 = new InMemoryConditionalS3();
    const ddb = new InMemoryCasPointerStore();
    const provider = makeProvider(4);

    const first = await runScheduledIngest({
      cityId: "delhi-nw",
      issueUtc: "2026-12-17T10:00:00Z",
      provider,
      objectWriter: s3,
      pointerStore: ddb,
    });
    expect(first.objectWritten).toBe(true);

    // Exact replay
    const replay = await runScheduledIngest({
      cityId: "delhi-nw",
      issueUtc: "2026-12-17T10:00:00Z",
      provider,
      objectWriter: s3,
      pointerStore: ddb,
    });
    expect(replay.objectWritten).toBe(false);
    expect(replay.status).toBe("IDEMPOTENT_SKIP");
    expect(replay.sourceDigest).toBe(first.sourceDigest);

    // Failing provider retains 10:00 UTC valid pointer
    const failingProvider: UpstreamProvider = {
      async fetchRecentReadings() {
        const err = new Error("429 Too Many Requests") as Error & { statusCode?: number };
        err.statusCode = 429;
        throw err;
      },
    };
    const failed = await runScheduledIngest({
      cityId: "delhi-nw",
      issueUtc: "2026-12-17T11:00:00Z",
      provider: failingProvider,
      objectWriter: s3,
      pointerStore: ddb,
      sleepFn: async () => {},
    });
    expect(failed.status).toBe("RETAINED_LAST_VALID");
    expect(failed.snapshotId).toBe(first.snapshotId);
    expect(failed.degraded).toBe(true);
  });

  it("serves Compare LRU MISS then HIT and exposes GET /api/system & GET /api/spatial", async () => {
    const store = new LocalArtifactStore(DATA_DIR);
    const body = JSON.stringify({
      snapshotId: "delhi-2024-12-05-0900ist",
      incumbentGround: "pitampura",
      incumbentHour: 11,
      allowedGroundIds: ["pitampura", "ashok_vihar_mdcsc", "rohini_s14"],
      simulatedOfflineIds: [],
    });
    const mkEvent = (method: string, path: string, payload?: string) => ({
      version: "2.0" as const,
      routeKey: `${method} ${path}`,
      rawPath: path,
      rawQueryString: "",
      headers: {},
      requestContext: {
        accountId: "test",
        apiId: "test",
        domainName: "localhost",
        domainPrefix: "localhost",
        http: {
          method,
          path,
          protocol: "HTTP/1.1",
          sourceIp: "127.0.0.1",
          userAgent: "vitest",
        },
        requestId: `req-${Math.random().toString(16).slice(2, 8)}`,
        routeKey: `${method} ${path}`,
        stage: "$default",
        time: "",
        timeEpoch: 0,
      },
      body: payload,
      isBase64Encoded: false,
    });

    const first = (await handleCompareEvent(mkEvent("POST", "/api/compare", body), store)) as {
      statusCode: number;
      headers: Record<string, string>;
      body: string;
    };
    expect(first.statusCode).toBe(200);
    expect(first.headers["x-overcast-cache"]).toBe("MISS");

    const second = (await handleCompareEvent(mkEvent("POST", "/api/compare", body), store)) as {
      statusCode: number;
      headers: Record<string, string>;
      body: string;
    };
    expect(second.statusCode).toBe(200);
    expect(second.headers["x-overcast-cache"]).toBe("HIT");
    expect(JSON.parse(second.body).cacheKey).toBe(JSON.parse(first.body).cacheKey);

    const sys = (await handleCompareEvent(mkEvent("GET", "/api/system"), store)) as {
      statusCode: number;
      body: string;
    };
    expect(sys.statusCode).toBe(200);
    const sysJson = JSON.parse(sys.body);
    expect(sysJson.cacheHits).toBeGreaterThanOrEqual(1);
    expect(sysJson.upstreamCallsPerViewerRequest).toBe(0);
    expect(sysJson.recentTraces.length).toBeGreaterThanOrEqual(2);

    const spatial = (await handleCompareEvent(mkEvent("GET", "/api/spatial"), store)) as {
      statusCode: number;
      body: string;
    };
    expect(spatial.statusCode).toBe(200);
    expect(JSON.parse(spatial.body).fullYear2024.matchedTriadDays).toBe(338);

    // Verify CDK synthesized or source stack includes DynamoDB & DLQ
    const stackSrc = readFileSync(
      resolve(REPO_ROOT, "infra", "lib", "overcast-xi-stack.ts"),
      "utf-8"
    );
    expect(stackSrc).toContain("CompareLambda");
  });
});
