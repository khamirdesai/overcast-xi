import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SnapshotSchema, type Snapshot } from "@overcast-xi/shared";
import { evaluateComparison, ValidationError } from "../src/engine.js";
import { handleCompareEvent } from "../src/compareHandler.js";
import { handleRevealEvent } from "../src/revealHandler.js";
import { LocalArtifactStore } from "../src/storage.js";

const REPO_ROOT = resolve(new URL("../..", import.meta.url).pathname);
const DATA_DIR = resolve(REPO_ROOT, "data");

function loadRealSnapshot(id = "delhi-2024-12-05-0900ist"): Snapshot {
  const raw = readFileSync(resolve(DATA_DIR, "snapshots", `${id}.json`), "utf-8");
  return SnapshotSchema.parse(JSON.parse(raw));
}

describe("Overcast XI Decision Engine & Isolation (DoD #2-#6, #9)", () => {
  it("DoD #2: collapses shared monitor-hours (Pitampura & Ashok Vihar @ 11:00) without collapsing distinct hours", () => {
    const snap = loadRealSnapshot();
    const res = evaluateComparison(snap, {
      snapshotId: snap.snapshotId,
      incumbentGround: "pitampura",
      incumbentHour: 11,
      allowedGroundIds: ["pitampura", "ashok_vihar_mdcsc", "rohini_s14"],
    });

    const p11 = res.options.find((o) => o.venueId === "pitampura" && o.slotHour === 11)!;
    const a11 = res.options.find((o) => o.venueId === "ashok_vihar_mdcsc" && o.slotHour === 11)!;
    const p12 = res.options.find((o) => o.venueId === "pitampura" && o.slotHour === 12)!;

    expect(p11.stationId).toBe("site_1434");
    expect(a11.stationId).toBe("site_1434");
    expect(a11.estimatedGainVsIncumbent).toBe(0);
    expect(a11.reasonCodes).toContain("SHARED_MONITOR");
    expect(a11.sharedMonitorWith).toContain("pitampura");

    // Unique station-hours: 3 venues x 3 hours = 9 options, collapsing to 6 unique (stationId, slotHour)
    expect(res.uniqueStationHours.length).toBe(6);
    const key11 = res.uniqueStationHours.find((u) => u.stationId === "site_1434" && u.slotHour === 11)!;
    expect(key11.venueIds.sort()).toEqual(["ashok_vihar_mdcsc", "pitampura"]);
    expect(p12.stationId).toBe("site_1434");
    expect(p12.slotHour).toBe(12);
  });

  it("DoD #3: recalculates strictly within per-venue slot and ground mask, never picking a forbidden option", () => {
    const snap = loadRealSnapshot();
    const res = evaluateComparison(snap, {
      snapshotId: snap.snapshotId,
      incumbentGround: "pitampura",
      incumbentHour: 11,
      allowedGroundIds: ["pitampura", "ashok_vihar_mdcsc"], // Rohini excluded
      allowedSlotsByVenue: {
        pitampura: [11, 13], // 12:00 excluded
        ashok_vihar_mdcsc: [11],
      },
    });

    const p12 = res.options.find((o) => o.venueId === "pitampura" && o.slotHour === 12)!;
    const r11 = res.options.find((o) => o.venueId === "rohini_s14" && o.slotHour === 11)!;
    expect(p12.eligible).toBe(false);
    expect(p12.reasonCodes).toContain("OUT_OF_WINDOW");
    expect(r11.eligible).toBe(false);
    expect(res.action.venueId).not.toBe("rohini_s14");
    expect(res.bestChangeTime?.slotHour).toBe(13);
    expect(res.bestChangeGround?.venueId).toBe("ashok_vihar_mdcsc");
  });

  it("DoD #4: enforces exact 120-min freshness boundary (120 allowed, 121 rejected) and 3.0 km distance gate", () => {
    const base = loadRealSnapshot();

    // Clone with exact ageMin = 120 vs 121 on site_1430 (Rohini)
    const snap120: Snapshot = structuredClone(base);
    const obs120 = snap120.observations.find((o) => o.stationId === "site_1430")!;
    obs120.ageMin = 120;
    const res120 = evaluateComparison(snap120, {
      snapshotId: snap120.snapshotId,
      incumbentGround: "pitampura",
      incumbentHour: 11,
      allowedGroundIds: ["pitampura", "rohini_s14"],
    });
    const r120 = res120.options.find((o) => o.venueId === "rohini_s14" && o.slotHour === 11)!;
    expect(r120.supported).toBe(true);
    expect(r120.reasonCodes).not.toContain("STALE");

    const snap121: Snapshot = structuredClone(base);
    const obs121 = snap121.observations.find((o) => o.stationId === "site_1430")!;
    obs121.ageMin = 121;
    const res121 = evaluateComparison(snap121, {
      snapshotId: snap121.snapshotId,
      incumbentGround: "pitampura",
      incumbentHour: 11,
      allowedGroundIds: ["pitampura", "rohini_s14"],
    });
    const r121 = res121.options.find((o) => o.venueId === "rohini_s14" && o.slotHour === 11)!;
    expect(r121.supported).toBe(false);
    expect(r121.state).toBe("UNAVAILABLE");
    expect(r121.reasonCodes).toContain("STALE");

    // Distance boundary: 3.00 km allowed, 3.01 km rejected
    const snap301: Snapshot = structuredClone(base);
    snap301.eligibleGrounds.find((g) => g.venueId === "rohini_s14")!.primaryDistanceKm = 3.01;
    const res301 = evaluateComparison(snap301, {
      snapshotId: snap301.snapshotId,
      incumbentGround: "pitampura",
      incumbentHour: 11,
      allowedGroundIds: ["pitampura", "rohini_s14"],
    });
    const r301 = res301.options.find((o) => o.venueId === "rohini_s14" && o.slotHour === 11)!;
    expect(r301.supported).toBe(false);
    expect(r301.reasonCodes).toContain("DISTANCE_EXCEEDED");
  });

  it("DoD #5: simulated Wazirpur outage disables shared links & dependent estimates, and reset restores identical output", () => {
    const snap = loadRealSnapshot();
    const baseReq = {
      snapshotId: snap.snapshotId,
      incumbentGround: "pitampura",
      incumbentHour: 11,
      allowedGroundIds: ["pitampura", "ashok_vihar_mdcsc", "rohini_s14"],
    };
    const orig = evaluateComparison(snap, baseReq, "req-orig");
    const outage = evaluateComparison(
      snap,
      { ...baseReq, simulatedOfflineIds: ["site_1434"] },
      "req-outage"
    );
    const restored = evaluateComparison(snap, baseReq, "req-orig");

    expect(outage.eligibility).toBe("UNSUPPORTED");
    expect(outage.recommendationState).toBe("INSUFFICIENT_EVIDENCE");
    expect(outage.statusReasonCodes).toContain("OUTAGE_SIMULATED");
    expect(outage.affectedOptions.length).toBeGreaterThanOrEqual(6);
    expect(
      outage.links.filter((l) => l.stationId === "site_1434").every((l) => !l.active && l.simulatedOffline)
    ).toBe(true);
    expect(restored).toEqual(orig);
  });

  it("DoD #6/#9: snapshots contain no future truth, and Compare vs Reveal handlers + IAM templates enforce prefix isolation", async () => {
    const snap = loadRealSnapshot();
    const rawSnapText = JSON.stringify(snap);
    expect(rawSnapText).not.toContain("actuals");
    expect(rawSnapText).not.toContain("2024-12-05T11:00:00+05:30\",\"valueUgm3");

    const store = new LocalArtifactStore(DATA_DIR);
    const compareRes = await handleCompareEvent(
      {
        version: "2.0",
        routeKey: "POST /api/compare",
        rawPath: "/api/compare",
        rawQueryString: "",
        headers: {},
        requestContext: {
          accountId: "test",
          apiId: "test",
          domainName: "localhost",
          domainPrefix: "localhost",
          http: {
            method: "POST",
            path: "/api/compare",
            protocol: "HTTP/1.1",
            sourceIp: "127.0.0.1",
            userAgent: "vitest",
          },
          requestId: "test-req-1",
          routeKey: "POST /api/compare",
          stage: "$default",
          time: "",
          timeEpoch: 0,
        },
        body: JSON.stringify({
          snapshotId: snap.snapshotId,
          incumbentGround: "pitampura",
          incumbentHour: 11,
          allowedGroundIds: ["pitampura", "ashok_vihar_mdcsc", "rohini_s14"],
        }),
        isBase64Encoded: false,
      },
      store
    );
    expect((compareRes as { statusCode: number }).statusCode).toBe(200);

    const revealRes = await handleRevealEvent(
      {
        version: "2.0",
        routeKey: "GET /api/reveal/{snapshotId}",
        rawPath: `/api/reveal/${snap.snapshotId}`,
        rawQueryString: "",
        headers: {},
        requestContext: {
          accountId: "test",
          apiId: "test",
          domainName: "localhost",
          domainPrefix: "localhost",
          http: {
            method: "GET",
            path: `/api/reveal/${snap.snapshotId}`,
            protocol: "HTTP/1.1",
            sourceIp: "127.0.0.1",
            userAgent: "vitest",
          },
          requestId: "test-req-2",
          routeKey: "GET /api/reveal/{snapshotId}",
          stage: "$default",
          time: "",
          timeEpoch: 0,
        },
        isBase64Encoded: false,
      },
      store
    );
    expect((revealRes as { statusCode: number }).statusCode).toBe(200);
    const revealJson = JSON.parse((revealRes as { body: string }).body);
    expect(revealJson.actuals.length).toBe(9);

    // Verify IaC templates have explicit Deny on opposite prefix
    const cfn = readFileSync(resolve(REPO_ROOT, "infra", "template.yaml"), "utf-8");
    expect(cfn).toContain("snapshots/*");
    expect(cfn).toContain("outcomes/*");
    expect(cfn).toContain("Effect: Deny");

    const cdkSynth = JSON.parse(
      readFileSync(resolve(REPO_ROOT, "infra", "cdk.out", "OvercastXiStack.template.json"), "utf-8")
    );
    const policies = Object.values(cdkSynth.Resources).filter(
      (r: unknown) => (r as { Type?: string }).Type === "AWS::IAM::Policy"
    ) as Array<{ Properties: { PolicyDocument: { Statement: Array<{ Effect: string; Resource: unknown }> } } }>;
    const denyStatements = policies.flatMap((p) =>
      p.Properties.PolicyDocument.Statement.filter((s) => s.Effect === "Deny")
    );
    expect(denyStatements.length).toBeGreaterThanOrEqual(2);
  });

  it("supports checkAlternateReference sensitivity and rejects unknown venue/station IDs", () => {
    const snap = loadRealSnapshot();
    const altRes = evaluateComparison(snap, {
      snapshotId: snap.snapshotId,
      incumbentGround: "pitampura",
      incumbentHour: 11,
      allowedGroundIds: ["pitampura", "ashok_vihar_mdcsc", "rohini_s14"],
      checkAlternateReference: true,
    });
    expect(altRes.alternateReferenceSummary?.checked).toBe(true);
    expect(altRes.alternateReferenceSummary?.stationId).toBe("site_1420");
    expect(altRes.confidenceAllowed).toBe(false);

    expect(() =>
      evaluateComparison(snap, {
        snapshotId: snap.snapshotId,
        incumbentGround: "https://evil.example.com",
        incumbentHour: 11,
        allowedGroundIds: ["pitampura"],
      })
    ).toThrow(ValidationError);
  });
});
