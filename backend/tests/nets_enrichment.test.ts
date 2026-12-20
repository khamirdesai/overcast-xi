import { describe, expect, it } from "vitest";
import type { NetsPlanViewResponse } from "@overcast-xi/shared";
import { buildCanonicalQueryString, signAwsRequest } from "../src/awsSigV4.js";
import {
  armPracticeGuardSchedule,
  calculateRoundTripCommuteDose,
  computeCommuteExposure,
  disarmPracticeGuardSchedule,
  formatScheduleAtUtc,
  formatSchedulerName,
  generateGroundedNetsBrief,
  verifyBriefGrounding,
} from "../src/netsEnrichment.js";

const SAMPLE_VIEW: NetsPlanViewResponse = {
  planId: "abcdef0123456789abcdef01",
  sharePath: "/nets/abcdef0123456789abcdef01",
  venueId: "pitampura",
  venueName: "Pitampura Sports Complex",
  dateIst: "2026-12-21",
  slotHour: 11,
  scheduledAtIst: "2026-12-21T11:00:00+05:30",
  labelIst: "Mon, 21 Dec · 11:00 AM IST",
  teamLimitUgm3: 150,
  forecastPm25: 119.2,
  source: "CAMS_GLOBAL",
  resolutionNote: "City-scale CAMS forecast (~45 km grid).",
  forecastFetchedAtIso: "2026-12-21T04:00:00.000Z",
  forecastFresh: true,
  verifiedAtIso: "2026-12-21T04:10:00.000Z",
  state: "PROVISIONAL",
  reason: "WITHIN_TEAM_RULE",
  reasonText: "Forecast below team limit.",
  revision: 1,
  cedarDecision: "ALLOW",
  cedarEngine: "AWS_VERIFIED_PERMISSIONS_LIVE",
  cedarPolicyStoreId: "GYFcYUWDui9diiBGP2696R",
  cedarDeterminingPolicies: ["MhpVsFi64HbFcSyXx7YTD7"],
  cedarDeterminingPolicyNames: ["PermitDisplayPracticePlan"],
  cedarLatencyMs: 22,
};

describe("Pure-Node AWS SigV4 Signer", () => {
  it("builds sorted RFC-3986 canonical query strings", () => {
    expect(buildCanonicalQueryString({ z: "last", a: "first space" })).toBe("a=first%20space&z=last");
  });

  it("signs AWS4-HMAC-SHA256 requests with security token and payload hash", () => {
    const signed = signAwsRequest({
      service: "bedrock-mantle",
      host: "bedrock-mantle.ap-southeast-2.api.aws",
      method: "POST",
      path: "/v1/chat/completions",
      bodyString: '{"ping":true}',
      region: "ap-southeast-2",
      accessKeyId: "AKIAEXAMPLE",
      secretAccessKey: "SECRETEXAMPLE",
      sessionToken: "TOKENEXAMPLE",
      now: new Date("2026-12-20T10:00:00.000Z"),
    });
    expect(signed.credentialScope).toBe("20261220/ap-southeast-2/bedrock-mantle/aws4_request");
    expect(signed.headers.authorization).toContain("AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/");
    expect(signed.headers["x-amz-security-token"]).toBe("TOKENEXAMPLE");
    expect(signed.headers["x-amz-date"]).toBe("20261220T100000Z");
    expect(signed.url).toBe("https://bedrock-mantle.ap-southeast-2.api.aws/v1/chat/completions");
  });
});

describe("Bedrock Mantle Grounded Bilingual Brief", () => {
  it("accepts verified numbers including PM2.5 literals and clock times", () => {
    const res = verifyBriefGrounding(
      ["PM2.5 is 119.2 µg/m³ vs 150 µg/m³ limit at 11:00 AM (rev 1)."],
      [119.2, 150, 1, 11]
    );
    expect(res.verified).toBe(true);
    expect(res.unverifiedNumbers).toEqual([]);
  });

  it("flags hallucinated PM2.5 numbers not in live card facts", () => {
    const res = verifyBriefGrounding(
      ["PM2.5 is 88.4 µg/m³ — safe to play!"],
      [119.2, 150, 1, 11]
    );
    expect(res.verified).toBe(false);
    expect(res.unverifiedNumbers).toEqual([88.4]);
  });

  it("returns AWS_BEDROCK_MANTLE_LIVE when Mantle returns valid grounded JSON", async () => {
    const brief = await generateGroundedNetsBrief(SAMPLE_VIEW, {
      fetcher: async () => ({
        status: 200,
        ok: true,
        text: "{}",
        latencyMs: 140,
        json: {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  whatsappEn: "Pitampura practice (11:00 AM) is PROVISIONAL: PM2.5 119.2 vs 150 µg/m³ rule.",
                  whatsappHi: "पीतमपुरा अभ्यास संभावित है: PM2.5 119.2 बनाम 150 µg/m³ सीमा।",
                  parentNoteEn: "City-scale forecast 119.2 µg/m³ vs 150 µg/m³ team rule (not medical clearance).",
                }),
              },
            },
          ],
        },
      }),
    });
    expect(brief.engine).toBe("AWS_BEDROCK_MANTLE_LIVE");
    expect(brief.groundingVerified).toBe(true);
    expect(brief.rejectedHallucination).toBe(false);
  });

  it("rejects hallucinated Mantle output and falls back deterministically", async () => {
    const brief = await generateGroundedNetsBrief(SAMPLE_VIEW, {
      fetcher: async () => ({
        status: 200,
        ok: true,
        text: "{}",
        latencyMs: 120,
        json: {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  whatsappEn: "Air is totally clear at 42 µg/m³!",
                  whatsappHi: "हवा साफ है 42 µg/m³।",
                  parentNoteEn: "Predicted 42 µg/m³.",
                }),
              },
            },
          ],
        },
      }),
    });
    expect(brief.engine).toBe("DETERMINISTIC_GROUNDED_FALLBACK");
    expect(brief.rejectedHallucination).toBe(true);
    expect(brief.groundingVerified).toBe(true);
    expect(brief.whatsappEn).toContain("119.2");
  });
});

describe("Amazon Location Commute Exposure", () => {
  it("calculates round-trip commute inhaled dose with 90% N95 attenuation", () => {
    const dose = calculateRoundTripCommuteDose({ pm25Ugm3: 150, oneWayDurationMin: 15 });
    // 150 ug/m3 * 1.2 m3/hr * (30/60 hr) = 90.0 ug; N95 = 9.0 ug
    expect(dose.roundTripCommuteDoseUg).toBe(90);
    expect(dose.n95CommuteDoseUg).toBe(9);
  });

  it("calls geo-places and geo-routes and returns AWS_LOCATION_LIVE metrics", async () => {
    const res = await computeCommuteExposure({
      originQuery: "Rohini Sector 14 Delhi",
      venueLat: 28.6989,
      venueLon: 77.1428,
      venueName: "Pitampura Sports Complex",
      pm25Ugm3: 120,
      fetcher: async (opts) => {
        if (opts.service === "geo-places") {
          return {
            status: 200,
            ok: true,
            text: "",
            latencyMs: 40,
            json: { ResultItems: [{ Title: "Sector 14, Rohini", Position: [77.131, 28.716] }] },
          };
        }
        return {
          status: 200,
          ok: true,
          text: "",
          latencyMs: 55,
          json: {
            Routes: [
              { Legs: [{ VehicleLegDetails: { Summary: { Overview: { Distance: 3600, Duration: 720 } } } }] },
            ],
          },
        };
      },
    });
    expect(res.engine).toBe("AWS_LOCATION_LIVE");
    expect(res.originTitle).toBe("Sector 14, Rohini");
    expect(res.distanceKm).toBe(3.6);
    expect(res.durationMin).toBe(12);
    expect(res.roundTripCommuteDoseUg).toBe(57.6);
    expect(res.n95CommuteDoseUg).toBe(5.8);
  });
});

describe("EventBridge Scheduler Auto-Guard", () => {
  it("formats schedule name and UTC at(...) expression without milliseconds", () => {
    expect(formatSchedulerName("abcdef0123456789abcdef01")).toBe("overcast-nets-abcdef0123456789");
    expect(formatScheduleAtUtc("2026-12-21T05:30:00.123Z")).toBe("at(2026-12-21T05:30:00)");
  });

  it("arms one-time schedule with ActionAfterCompletion DELETE and disarms cleanly", async () => {
    let capturedBody: any = null;
    const armed = await armPracticeGuardSchedule({
      planId: "abcdef0123456789abcdef01",
      scheduledAtUtcIso: new Date(Date.now() + 3600_000).toISOString(),
      targetLambdaArn: "arn:aws:lambda:ap-southeast-2:959442875289:function:OvercastXiStack-SwarmHubLambda",
      roleArn: "arn:aws:iam::959442875289:role/NetsSchedulerInvokeRole",
      fetcher: async (opts) => {
        capturedBody = opts.body;
        return {
          status: 200,
          ok: true,
          text: "",
          latencyMs: 30,
          json: { ScheduleArn: "arn:aws:scheduler:ap-southeast-2:959442875289:schedule/default/overcast-nets-abcdef0123456789" },
        };
      },
    });
    expect(armed.status).toBe("ARMED");
    expect(capturedBody.ActionAfterCompletion).toBe("DELETE");
    expect(capturedBody.ClientToken).toBe(`arm-${armed.scheduleName}`);
    expect(capturedBody.FlexibleTimeWindow.Mode).toBe("OFF");

    const disarmed = await disarmPracticeGuardSchedule({
      scheduleName: armed.scheduleName,
      fetcher: async (opts) => {
        expect(opts.method).toBe("DELETE");
        expect(opts.query?.clientToken).toContain(`del-${armed.scheduleName}-`);
        return { status: 200, ok: true, text: "", latencyMs: 25, json: {} };
      },
    });
    expect(disarmed).toBe(true);
  });
});
