import { afterEach, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { handleCompareEvent } from "../src/compareHandler.js";
import { clearLiveCachesForTest, handleLiveEvent } from "../src/liveHandler.js";
import {
  BulkheadFullError,
  BulkheadSemaphore,
  CircuitBreaker,
  CircuitOpenError,
  HashChainedAuditLedger,
  MultiTierCache,
  SingleflightGroup,
} from "../src/resilience.js";
import { LocalArtifactStore } from "../src/storage.js";

function makeEvent(method: "GET" | "POST", path: string, body?: string): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: "",
    headers: {},
    body,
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
      requestId: "test-req-resilience",
      routeKey: `${method} ${path}`,
      stage: "$default",
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    isBase64Encoded: false,
  };
}

describe("Core Distributed Systems Primitives & Engineering Endpoints", () => {
  afterEach(() => {
    clearLiveCachesForTest();
  });

  it("SingleflightGroup collapses 32 concurrent callers into exactly 1 origin execution", async () => {
    const sf = new SingleflightGroup();
    let originCalls = 0;

    const results = await Promise.all(
      Array.from({ length: 32 }, () =>
        sf.run("mumbai:running", async () => {
          originCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
          return { city: "Mumbai", pm25: 31.2 };
        })
      )
    );

    expect(originCalls).toBe(1);
    expect(sf.stats().executed).toBe(1);
    expect(sf.stats().coalesced).toBe(31);
    expect(results.filter((r) => !r.coalesced)).toHaveLength(1);
    expect(results.filter((r) => r.coalesced)).toHaveLength(31);
    expect(results.every((r) => r.value.pm25 === 31.2)).toBe(true);
  });

  it("BulkheadSemaphore caps max concurrency and sheds excess saturated callers", async () => {
    const bh = new BulkheadSemaphore(2, 1);
    let active = 0;
    let peak = 0;
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const p1 = bh.run(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await gate;
      active -= 1;
      return 1;
    });
    const p2 = bh.run(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await gate;
      active -= 1;
      return 2;
    });
    const p3 = bh.run(async () => 3); // fills maxQueue = 1
    await expect(bh.run(async () => 4)).rejects.toBeInstanceOf(BulkheadFullError);

    releaseFirst();
    const settled = await Promise.all([p1, p2, p3]);
    expect(settled).toEqual([1, 2, 3]);
    expect(peak).toBe(2);
    expect(bh.stats().rejected).toBe(1);
  });

  it("CircuitBreaker transitions CLOSED -> OPEN -> HALF_OPEN -> CLOSED and supports chaos trip", async () => {
    let now = 10_000;
    const br = new CircuitBreaker("upstream-test", 3, 5_000, () => now);

    for (let i = 0; i < 3; i++) {
      await expect(
        br.exec(async () => {
          throw new Error("503 upstream timeout");
        })
      ).rejects.toThrow("503");
    }
    expect(br.metrics().state).toBe("OPEN");

    await expect(br.exec(async () => "fast")).rejects.toBeInstanceOf(CircuitOpenError);
    expect(br.metrics().rejectedFast).toBe(1);

    now += 5_500;
    expect(br.metrics().state).toBe("HALF_OPEN");
    const recoveredVal = await br.exec(async () => "ok");
    expect(recoveredVal).toBe("ok");
    expect(br.metrics().state).toBe("CLOSED");

    br.tripChaos("injected fault");
    expect(br.metrics().state).toBe("OPEN");
    expect(br.metrics().chaosTripped).toBe(true);
    br.recover();
    expect(br.metrics().state).toBe("CLOSED");
  });

  it("MultiTierCache serves L1 fresh, SWR stale-with-background-refresh, and circuit fallback", async () => {
    let now = 1_000;
    let version = 1;
    const cache = new MultiTierCache<{ v: number }>(16);

    const first = await cache.getOrLoad(
      "city:1",
      async () => ({ v: version }),
      { freshTtlMs: 100, staleTtlMs: 500, nowFn: () => now }
    );
    expect(first.tier).toBe("ORIGIN_MISS");
    expect(first.value.v).toBe(1);

    now = 1_050;
    const freshHit = await cache.getOrLoad(
      "city:1",
      async () => ({ v: 999 }),
      { freshTtlMs: 100, staleTtlMs: 500, nowFn: () => now }
    );
    expect(freshHit.tier).toBe("L1_MEM_HIT");
    expect(freshHit.value.v).toBe(1);

    // Move into SWR window (100 < age <= 500)
    version = 2;
    now = 1_250;
    const swrHit = await cache.getOrLoad(
      "city:1",
      async () => ({ v: version }),
      { freshTtlMs: 100, staleTtlMs: 500, nowFn: () => now }
    );
    expect(swrHit.tier).toBe("L1_SWR_STALE");
    await new Promise((r) => setTimeout(r, 10));

    // Background refresh populated v: 2
    const refreshed = await cache.getOrLoad(
      "city:1",
      async () => ({ v: 3 }),
      { freshTtlMs: 100, staleTtlMs: 500, nowFn: () => now }
    );
    expect(refreshed.value.v).toBe(2);

    // Expired beyond staleTtlMs + origin error => serves CIRCUIT_FALLBACK
    now = 5_000;
    const degraded = await cache.getOrLoad(
      "city:1",
      async () => {
        throw new Error("Origin offline");
      },
      { freshTtlMs: 100, staleTtlMs: 500, allowStaleFallback: true, nowFn: () => now }
    );
    expect(degraded.tier).toBe("CIRCUIT_FALLBACK");
    expect(degraded.value.v).toBe(2);
  });

  it("HashChainedAuditLedger detects any post-hoc mutation of historical decision links", () => {
    const ledger = new HashChainedAuditLedger();
    ledger.append({
      timestampUtc: "2026-12-17T10:00:00.000Z",
      requestId: "req-1",
      snapshotId: "snap-1",
      recommendationState: "NO_CLEAR_REASON",
    });
    ledger.append({
      timestampUtc: "2026-12-17T10:01:00.000Z",
      requestId: "req-2",
      snapshotId: "snap-1",
      recommendationState: "SWITCH_GROUND",
    });
    ledger.append({
      timestampUtc: "2026-12-17T10:02:00.000Z",
      requestId: "req-3",
      snapshotId: "snap-1",
      recommendationState: "NO_CLEAR_REASON",
    });

    expect(ledger.snapshot(5).verified).toBe(true);
    ledger.unsafeMutateForTest(1, { recommendationState: "TAMPERED_STATE" });
    const after = ledger.snapshot(5);
    expect(after.verified).toBe(false);
    expect(after.tamperedIndex).toBe(1);
  });

  it("HTTP engineering endpoints expose live IAM DENY probe, stampede benchmark, and chaos toggles", async () => {
    const store = new LocalArtifactStore(resolve(process.cwd(), "../data"));
    const iamRes = (await handleCompareEvent(
      makeEvent("GET", "/api/system/probe-iam-deny"),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(iamRes.statusCode).toBe(200);
    const iamBody = JSON.parse(iamRes.body ?? "{}");
    expect(iamBody.enforced).toBe(true);
    expect(iamBody.httpStatus).toBe(403);
    expect(iamBody.mode).toBe("LOCAL_PREFIX_GUARD");

    const stampRes = (await handleLiveEvent(
      makeEvent("POST", "/api/engineering/stampede", JSON.stringify({ city: "Mumbai" }))
    )) as APIGatewayProxyStructuredResultV2;
    expect(stampRes.statusCode).toBe(200);
    const stampBody = JSON.parse(stampRes.body ?? "{}");
    expect(stampBody.concurrency).toBe(32);
    expect(stampBody.actualUpstreamCalls).toBe(1);
    expect(stampBody.coalescedCalls).toBe(31);
    expect(stampBody.offloadPct).toBeCloseTo(96.9, 1);

    const blockedRes = (await handleLiveEvent(
      makeEvent("POST", "/api/engineering/chaos", JSON.stringify({ action: "TRIP", target: "nasa-eonet" }))
    )) as APIGatewayProxyStructuredResultV2;
    expect(blockedRes.statusCode).toBe(403);

    const prevChaos = process.env.ENABLE_PUBLIC_CHAOS;
    process.env.ENABLE_PUBLIC_CHAOS = "true";
    try {
      const tripRes = (await handleLiveEvent(
        makeEvent("POST", "/api/engineering/chaos", JSON.stringify({ action: "TRIP", target: "nasa-eonet" }))
      )) as APIGatewayProxyStructuredResultV2;
      expect(tripRes.statusCode).toBe(200);
      const tripBody = JSON.parse(tripRes.body ?? "{}");
      expect(tripBody.breakers.find((b: { name: string }) => b.name === "nasa-eonet")?.state).toBe("OPEN");

      const recRes = (await handleLiveEvent(
        makeEvent("POST", "/api/engineering/chaos", JSON.stringify({ action: "RESET_ALL" }))
      )) as APIGatewayProxyStructuredResultV2;
      expect(recRes.statusCode).toBe(200);
      const recBody = JSON.parse(recRes.body ?? "{}");
      expect(recBody.breakers.every((b: { state: string }) => b.state === "CLOSED")).toBe(true);
    } finally {
      if (prevChaos === undefined) {
        delete process.env.ENABLE_PUBLIC_CHAOS;
      } else {
        process.env.ENABLE_PUBLIC_CHAOS = prevChaos;
      }
    }
  });
});
