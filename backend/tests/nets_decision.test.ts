import { describe, expect, it } from "vitest";
import { evaluateLocalPracticePlanCedar } from "../src/cedarGuard.js";
import {
  buildEligibleSlots,
  buildNetsCedarContext,
  deriveNetsPlanDecision,
  evaluateForecastFreshness,
  sanitizePm25,
  slotStartEpochMs,
} from "../src/netsDecision.js";

describe("Before You Leave — pure decision & IST scheduler", () => {
  it("lists both 11:00 and 13:00 today and tomorrow when before 11:00 IST", () => {
    // 2026-12-20 09:00 IST = 2026-12-20T03:30:00Z
    const nowMs = Date.parse("2026-12-20T03:30:00Z");
    const slots = buildEligibleSlots({ "2026-12-20T11:00": 140 }, nowMs);
    expect(slots.map((s) => s.slotKey)).toEqual([
      "2026-12-20T11:00",
      "2026-12-20T13:00",
      "2026-12-21T11:00",
      "2026-12-21T13:00",
    ]);
    expect(slots[0].forecastPm25).toBe(140);
  });

  it("drops 11:00 slot between 11:00 and 13:00 IST and rolls cleanly to tomorrow after 13:00 IST", () => {
    const midDayMs = Date.parse("2026-12-20T06:00:00Z"); // 11:30 IST
    expect(buildEligibleSlots({}, midDayMs).map((s) => s.slotKey)).toEqual([
      "2026-12-20T13:00",
      "2026-12-21T11:00",
      "2026-12-21T13:00",
    ]);
    const eveningMs = Date.parse("2026-12-20T10:00:00Z"); // 15:30 IST
    expect(buildEligibleSlots({}, eveningMs).map((s) => s.slotKey)).toEqual([
      "2026-12-21T11:00",
      "2026-12-21T13:00",
    ]);
  });

  it("converts IST slot start hours accurately using UTC+05:30 offset", () => {
    expect(slotStartEpochMs("2026-12-20", 11)).toBe(Date.parse("2026-12-20T05:30:00Z"));
    expect(slotStartEpochMs("2026-12-20", 13)).toBe(Date.parse("2026-12-20T07:30:00Z"));
  });

  it("enforces 75-minute freshness window and rejects future-skewed timestamps", () => {
    const nowMs = Date.parse("2026-12-20T04:00:00Z");
    const freshSec = Math.floor(nowMs / 1000) - 74 * 60;
    const staleSec = Math.floor(nowMs / 1000) - 75 * 60;
    const skewedSec = Math.floor(nowMs / 1000) + 10 * 60;
    expect(evaluateForecastFreshness(freshSec, nowMs).fresh).toBe(true);
    expect(evaluateForecastFreshness(staleSec, nowMs).fresh).toBe(false);
    const skew = evaluateForecastFreshness(skewedSec, nowMs);
    expect(skew.fresh).toBe(false);
    expect(skew.futureSkewed).toBe(true);
  });

  it("sanitizePm25 rejects NaN, Infinity, negatives, and non-numbers while rounding tenths", () => {
    expect(sanitizePm25(Number.NaN)).toBeNull();
    expect(sanitizePm25(Number.POSITIVE_INFINITY)).toBeNull();
    expect(sanitizePm25(-5)).toBeNull();
    expect(sanitizePm25("120")).toBeNull();
    expect(sanitizePm25(149.94)).toBe(149.9);
    expect(sanitizePm25(0)).toBe(0);
  });

  it("enforces strict inequality at exact boundary (150.0 vs 150.0 -> HOLD + DENY)", () => {
    const nowMs = Date.parse("2026-12-20T03:00:00Z");
    const ctx = buildNetsCedarContext({
      planStatus: "OPEN",
      dateIst: "2026-12-20",
      slotHour: 11,
      teamLimitUgm3: 150,
      forecastPm25Raw: 150.0,
      fetchedAtEpochSec: Math.floor(nowMs / 1000),
      nowMs,
    });
    const cedar = evaluateLocalPracticePlanCedar({ planId: "abc", ...ctx });
    expect(cedar.decision).toBe("DENY");
    expect(deriveNetsPlanDecision(ctx, cedar)).toMatchObject({
      state: "HOLD",
      reason: "TEAM_LIMIT_REACHED",
    });
  });

  it("preserves tenths-of-ug/m3 precision (149.94 < 150.0 -> PROVISIONAL + ALLOW)", () => {
    const nowMs = Date.parse("2026-12-20T03:00:00Z");
    const ctx = buildNetsCedarContext({
      planStatus: "OPEN",
      dateIst: "2026-12-20",
      slotHour: 11,
      teamLimitUgm3: 150,
      forecastPm25Raw: 149.94,
      fetchedAtEpochSec: Math.floor(nowMs / 1000),
      nowMs,
    });
    expect(ctx.forecastDeciUgM3).toBe(1499);
    expect(ctx.teamLimitDeciUgM3).toBe(1500);
    const cedar = evaluateLocalPracticePlanCedar({ planId: "abc", ...ctx });
    expect(cedar.decision).toBe("ALLOW");
    expect(deriveNetsPlanDecision(ctx, cedar)).toMatchObject({
      state: "PROVISIONAL",
      reason: "BELOW_TEAM_LIMIT",
    });
  });

  it("returns CALLED_OFF regardless of fresh low forecast when captain cancelled", () => {
    const nowMs = Date.parse("2026-12-20T03:00:00Z");
    const ctx = buildNetsCedarContext({
      planStatus: "CALLED_OFF",
      dateIst: "2026-12-20",
      slotHour: 11,
      teamLimitUgm3: 250,
      forecastPm25Raw: 40,
      fetchedAtEpochSec: Math.floor(nowMs / 1000),
      nowMs,
    });
    const cedar = evaluateLocalPracticePlanCedar({ planId: "abc", ...ctx });
    expect(cedar.decision).toBe("DENY");
    expect(deriveNetsPlanDecision(ctx, cedar)).toMatchObject({
      state: "CALLED_OFF",
      reason: "CAPTAIN_CANCELLED",
    });
  });

  it("returns EXPIRED when scheduled IST slot has already begun or passed", () => {
    const nowMs = Date.parse("2026-12-20T05:30:00Z"); // exactly 11:00 IST
    const ctx = buildNetsCedarContext({
      planStatus: "OPEN",
      dateIst: "2026-12-20",
      slotHour: 11,
      teamLimitUgm3: 250,
      forecastPm25Raw: 40,
      fetchedAtEpochSec: Math.floor(nowMs / 1000),
      nowMs,
    });
    const cedar = evaluateLocalPracticePlanCedar({ planId: "abc", ...ctx });
    expect(deriveNetsPlanDecision(ctx, cedar)).toMatchObject({
      state: "EXPIRED",
      reason: "SLOT_ELAPSED",
    });
  });

  it("fails closed to HOLD on missing forecast, stale forecast, or AVP service error", () => {
    const nowMs = Date.parse("2026-12-20T03:00:00Z");
    const missingCtx = buildNetsCedarContext({
      planStatus: "OPEN",
      dateIst: "2026-12-20",
      slotHour: 11,
      teamLimitUgm3: 200,
      forecastPm25Raw: null,
      fetchedAtEpochSec: Math.floor(nowMs / 1000),
      nowMs,
    });
    expect(
      deriveNetsPlanDecision(missingCtx, evaluateLocalPracticePlanCedar({ planId: "a", ...missingCtx }))
    ).toMatchObject({ state: "HOLD", reason: "FORECAST_MISSING" });

    const staleCtx = buildNetsCedarContext({
      planStatus: "OPEN",
      dateIst: "2026-12-20",
      slotHour: 11,
      teamLimitUgm3: 200,
      forecastPm25Raw: 80,
      fetchedAtEpochSec: Math.floor(nowMs / 1000) - 90 * 60,
      nowMs,
    });
    expect(
      deriveNetsPlanDecision(staleCtx, evaluateLocalPracticePlanCedar({ planId: "a", ...staleCtx }))
    ).toMatchObject({ state: "HOLD", reason: "FORECAST_STALE" });

    const goodCtx = buildNetsCedarContext({
      planStatus: "OPEN",
      dateIst: "2026-12-20",
      slotHour: 11,
      teamLimitUgm3: 200,
      forecastPm25Raw: 80,
      fetchedAtEpochSec: Math.floor(nowMs / 1000),
      nowMs,
    });
    expect(
      deriveNetsPlanDecision(goodCtx, {
        decision: "DENY",
        engine: "AWS_VERIFIED_PERMISSIONS_ERROR",
        policyStoreId: "GYFcYUWDui9diiBGP2696R",
        action: "DisplayPracticePlan",
        determiningPolicies: [],
        reason: "Timeout",
        latencyMs: 120,
        evaluatedAtUtc: new Date(nowMs).toISOString(),
        context: {},
      })
    ).toMatchObject({ state: "HOLD", reason: "POLICY_UNAVAILABLE" });
  });
});
