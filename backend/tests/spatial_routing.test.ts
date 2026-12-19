import { describe, expect, it } from "vitest";
import {
  BulkheadFullError,
  BulkheadSemaphore,
  CircuitBreaker,
  CircuitOpenError,
  HashChainedAuditLedger,
  SingleflightGroup,
  computePercentile,
  makeW3CTraceId,
} from "../src/resilience.js";
import { CITY_PACKS } from "../../shared/src/cityPacks.js";

describe("Spatial City Packs & Core Systems Engineering", () => {
  it("contains valid bounded global city coordinates for all built-in packs", () => {
    expect(CITY_PACKS.length).toBeGreaterThanOrEqual(2);
    for (const c of CITY_PACKS) {
      const [lon, lat] = c.center;
      expect(lat).toBeGreaterThanOrEqual(-90);
      expect(lat).toBeLessThanOrEqual(90);
      expect(lon).toBeGreaterThanOrEqual(-180);
      expect(lon).toBeLessThanOrEqual(180);
      expect(c.displayName.trim().length).toBeGreaterThan(0);
    }
  });

  it("computes accurate p50/p95/p99 percentiles and handles empty arrays", () => {
    expect(computePercentile([], 95)).toBe(0);
    const samples = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(computePercentile(samples, 50)).toBeGreaterThanOrEqual(50);
    expect(computePercentile(samples, 95)).toBeGreaterThanOrEqual(90);
    expect(computePercentile(samples, 99)).toBe(100);
  });

  it("generates standards-compliant W3C traceparent headers", () => {
    const trace = makeW3CTraceId();
    expect(trace).toMatch(/^00-[a-f0-9]{32}-[a-f0-9]{16}-01$/);
  });

  it("coalesces concurrent identical requests via SingleflightGroup (16→1)", async () => {
    const sf = new SingleflightGroup();
    let originCalls = 0;
    const tasks = Array.from({ length: 16 }, () =>
      sf.run("city:new-delhi", async () => {
        originCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return { pm25: 142 };
      })
    );
    const results = await Promise.all(tasks);
    expect(originCalls).toBe(1);
    expect(results).toHaveLength(16);
    expect(results.every((r) => r.value.pm25 === 142)).toBe(true);
    expect(sf.stats().coalesced).toBe(15);
  });

  it("enforces BulkheadSemaphore concurrency limit and releases cleanly on error", async () => {
    const sem = new BulkheadSemaphore(2, 0);
    let activePeak = 0;
    let current = 0;
    const run = async (shouldThrow = false) =>
      sem.run(async () => {
        current += 1;
        activePeak = Math.max(activePeak, current);
        await new Promise((r) => setTimeout(r, 25));
        current -= 1;
        if (shouldThrow) throw new Error("boom");
        return "ok";
      });

    await expect(Promise.all([run(), run(), run()])).rejects.toBeInstanceOf(BulkheadFullError);
    await new Promise((r) => setTimeout(r, 40));
    expect(activePeak).toBeLessThanOrEqual(2);
    await expect(run(true)).rejects.toThrow("boom");
    expect(await run(false)).toBe("ok");
  });

  it("trips CircuitBreaker OPEN after consecutive failures and fails fast", async () => {
    const cb = new CircuitBreaker("test-upstream", 2, 200);
    await expect(cb.exec(async () => { throw new Error("down1"); })).rejects.toThrow("down1");
    await expect(cb.exec(async () => { throw new Error("down2"); })).rejects.toThrow("down2");
    expect(cb.metrics().state).toBe("OPEN");
    await expect(cb.exec(async () => "nope")).rejects.toBeInstanceOf(CircuitOpenError);
    expect(cb.metrics().rejectedFast).toBeGreaterThanOrEqual(1);
    cb.recover();
    expect(await cb.exec(async () => "back")).toBe("back");
    expect(cb.metrics().state).toBe("CLOSED");
  });

  it("maintains tamper-evident SHA-256 hash chain in HashChainedAuditLedger", () => {
    const ledger = new HashChainedAuditLedger(10);
    ledger.append({
      requestId: "r1",
      snapshotId: null,
      venueId: "pitampura",
      slotHour: 11,
      recommendationState: "HOLD",
      cacheTier: "L1_HIT",
      traceId: "t1",
    });
    ledger.append({
      requestId: "r2",
      snapshotId: null,
      venueId: "rohini_s14",
      slotHour: 13,
      recommendationState: "SWITCH",
      cacheTier: "ORIGIN",
      traceId: "t2",
    });
    const verification = ledger.verify();
    expect(verification.verified).toBe(true);
    expect(verification.tamperedIndex).toBeNull();
  });
});
