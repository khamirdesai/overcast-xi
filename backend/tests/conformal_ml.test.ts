import { describe, expect, it } from "vitest";
import type { GlobalHourSlot } from "@overcast-xi/shared";
import { runLiveMlDlEnsemble } from "../src/mlDlEnsemble.js";

function buildSeries(hours: number, basePm: number, amplitude = 30): GlobalHourSlot[] {
  return Array.from({ length: hours }, (_, i) => {
    const hourLocal = i % 24;
    const pm25 = Math.max(0, Math.round((basePm + amplitude * Math.sin((i / 24) * Math.PI * 2)) * 10) / 10);
    return {
      hourLocal,
      dayOffset: Math.floor(i / 24) > 0 ? 1 : 0,
      timeLabel: `${String(hourLocal).padStart(2, "0")}:00`,
      pm25,
      pm10: pm25 * 1.45,
      no2: 32,
      o3: 48,
      dust: 12,
      aod550: 0.42,
      usAqi: Math.min(500, Math.round(pm25 * 2.1)),
      tempC: 16 + 4 * Math.cos((i / 24) * Math.PI * 2),
      humidityPct: 68,
      windKmh: 8 + 3 * Math.sin((i / 12) * Math.PI),
      windDirDeg: 280,
      boundaryLayerM: 280 + 180 * Math.sin((hourLocal / 24) * Math.PI),
      visibilityKm: 4.5,
      precipProbPct: 5,
      uvIndex: hourLocal >= 8 && hourLocal <= 17 ? 4 : 0,
      suitability: pm25 <= 40 ? "BEST" : pm25 <= 80 ? "GOOD" : pm25 <= 150 ? "CAUTION" : "AVOID",
    };
  });
}

describe("6-Model ML/DL Conformal Ensemble Invariants", () => {
  it("returns undefined when fewer than 4 valid PM2.5 readings exist", () => {
    const tiny = buildSeries(3, 120);
    expect(runLiveMlDlEnsemble(tiny, 12, 300)).toBeUndefined();
  });

  it("produces finite predictions across all 6 models with ordered quantiles (q10 <= consensus <= q90)", () => {
    const future48 = buildSeries(48, 165, 55);
    const past72 = buildSeries(72, 170, 50);
    const res = runLiveMlDlEnsemble(future48, 14, 340, past72);
    expect(res).toBeDefined();
    expect(res!.models).toHaveLength(6);
    expect(res!.q10).toBeLessThanOrEqual(res!.consensusPm25 + 0.01);
    expect(res!.consensusPm25).toBeLessThanOrEqual(res!.q90 + 0.01);
    expect(res!.consensusPct).toBeGreaterThanOrEqual(0);
    expect(res!.consensusPct).toBeLessThanOrEqual(100);
    for (const m of res!.models) {
      expect(Number.isFinite(m.predictedPm25)).toBe(true);
      expect(m.predictedPm25).toBeGreaterThanOrEqual(0);
      expect(m.q10).toBeLessThanOrEqual(m.q90);
    }
  });

  it("stacks inverse-variance model weights that sum closely to 100%", () => {
    const res = runLiveMlDlEnsemble(buildSeries(48, 110, 28), 11, 260, buildSeries(72, 115, 25));
    expect(res).toBeDefined();
    const totalWeight = res!.models.reduce((sum, m) => sum + m.weight, 0);
    expect(totalWeight).toBeGreaterThanOrEqual(0.98);
    expect(totalWeight).toBeLessThanOrEqual(1.02);
  });

  it("normalizes attention driver weights to ~100% with valid direction enums", () => {
    const res = runLiveMlDlEnsemble(buildSeries(48, 220, 40), 15, 190, buildSeries(72, 210, 35));
    expect(res).toBeDefined();
    expect(res!.attentionDrivers).toHaveLength(5);
    const totalPct = res!.attentionDrivers.reduce((s, d) => s + d.weightPct, 0);
    expect(totalPct).toBeGreaterThanOrEqual(98);
    expect(totalPct).toBeLessThanOrEqual(102);
    for (const d of res!.attentionDrivers) {
      expect(["INCREASING_PM", "DISPERSING_PM", "NEUTRAL"]).toContain(d.direction);
    }
  });

  it("remains stable under extreme zero-pollution input (0 µg/m³)", () => {
    const clean = buildSeries(48, 0, 0);
    const res = runLiveMlDlEnsemble(clean, 10, 900, buildSeries(72, 0, 0));
    expect(res).toBeDefined();
    expect(Number.isFinite(res!.consensusPm25)).toBe(true);
    expect(res!.consensusPm25).toBeGreaterThanOrEqual(0);
    expect(res!.q10).toBeGreaterThanOrEqual(0);
  });

  it("remains stable under extreme severe smog episode (900 µg/m³)", () => {
    const extreme = buildSeries(48, 900, 10);
    const res = runLiveMlDlEnsemble(extreme, 14, 120, buildSeries(72, 880, 15));
    expect(res).toBeDefined();
    expect(Number.isFinite(res!.consensusPm25)).toBe(true);
    expect(res!.consensusPm25).toBeGreaterThan(400);
    expect(res!.q90).toBeGreaterThanOrEqual(res!.q10);
  });

  it("widens conformal interval under high volatility compared to steady air", () => {
    const steady = runLiveMlDlEnsemble(buildSeries(48, 120, 4), 12, 300, buildSeries(72, 120, 4));
    const volatile = runLiveMlDlEnsemble(buildSeries(48, 120, 95), 12, 300, buildSeries(72, 120, 95));
    expect(steady).toBeDefined();
    expect(volatile).toBeDefined();
    const steadyWidth = steady!.q90 - steady!.q10;
    const volatileWidth = volatile!.q90 - volatile!.q10;
    expect(volatileWidth).toBeGreaterThan(steadyWidth);
  });
});
