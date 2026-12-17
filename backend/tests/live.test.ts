import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { beforeEach, describe, expect, it } from "vitest";
import { clearLiveCachesForTest, handleLiveEvent } from "../src/liveHandler.js";

function makeEvent(
  rawPath: string,
  queryStringParameters?: Record<string, string>
): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: `GET ${rawPath}`,
    rawPath,
    rawQueryString: "",
    queryStringParameters,
    headers: {},
    requestContext: {
      accountId: "test",
      apiId: "test",
      domainName: "test",
      domainPrefix: "test",
      http: {
        method: "GET",
        path: rawPath,
        protocol: "HTTP/1.1",
        sourceIp: "127.0.0.1",
        userAgent: "vitest",
      },
      requestId: "test-req-live",
      routeKey: `GET ${rawPath}`,
      stage: "$default",
      time: "2026-12-17T03:30:00Z",
      timeEpoch: 1797478200000,
    },
    isBase64Encoded: false,
  };
}

describe("Overcast XI LiveProxyLambda (/api/live & /api/route)", () => {
  beforeEach(() => {
    clearLiveCachesForTest();
  });

  it("fetches batched Open-Meteo data, computes bestSlot, and hits cache on repeat", async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async (input) => {
      calls += 1;
      const url = String(input);
      if (url.includes("air-quality-api.open-meteo.com")) {
        const makeHourly = (base: number) => ({
          time: [
            "2026-12-17T09:00",
            "2026-12-17T10:00",
            "2026-12-17T11:00",
            "2026-12-17T12:00",
            "2026-12-17T13:00",
          ],
          pm2_5: [base + 40, base + 20, base, base - 25, base - 40],
        });
        return new Response(
          JSON.stringify([
            { current: { pm2_5: 220, pm10: 310 }, hourly: makeHourly(200) }, // Wazirpur
            { current: { pm2_5: 210, pm10: 290 }, hourly: makeHourly(190) }, // Ashok Vihar
            { current: { pm2_5: 175, pm10: 240 }, hourly: makeHourly(160) }, // Rohini (13:00 = 120)
            { current: { pm2_5: 205, pm10: 280 }, hourly: makeHourly(185) }, // Punjabi Bagh
          ]),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ current: { temperature_2m: 14.2, wind_speed_10m: 9.4, wind_direction_10m: 310 } }),
        { status: 200 }
      );
    };

    const res1 = (await handleLiveEvent(makeEvent("/api/live"), mockFetch)) as APIGatewayProxyStructuredResultV2;
    expect(res1.statusCode).toBe(200);
    const body1 = JSON.parse(res1.body ?? "{}");
    expect(body1.mode).toBe("LIVE_MODELLED");
    expect(body1.cacheStatus).toBe("MISS");
    expect(body1.fallbackUsed).toBe(false);
    expect(body1.weather.windSpeedKmh).toBe(9.4);
    expect(body1.bestSlot.venueId).toBe("rohini_s14");
    expect(body1.bestSlot.slotHour).toBe(13);
    expect(body1.bestSlot.pm25Ugm3).toBe(120);
    expect(calls).toBe(2);

    const res2 = (await handleLiveEvent(makeEvent("/api/live"), mockFetch)) as APIGatewayProxyStructuredResultV2;
    const body2 = JSON.parse(res2.body ?? "{}");
    expect(body2.cacheStatus).toBe("HIT");
    expect(calls).toBe(2); // Zero upstream calls on warm cache
  });

  it("falls back honestly without fabricating numbers if Open-Meteo is offline", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error("Network down");
    };
    const res = (await handleLiveEvent(makeEvent("/api/live"), failingFetch)) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body ?? "{}");
    expect(body.fallbackUsed).toBe(true);
    expect(body.cacheStatus).toBe("FALLBACK");
    expect(body.bestSlot).toBeNull();
    expect(body.stations.every((s: { currentPm25: number | null }) => s.currentPm25 === null)).toBe(true);
  });

  it("validates /api/route bounds and parses OSRM road geometry", async () => {
    const badRes = (await handleLiveEvent(
      makeEvent("/api/route", { fromLon: "10.0", fromLat: "28.7", toVenue: "pitampura" })
    )) as APIGatewayProxyStructuredResultV2;
    expect(badRes.statusCode).toBe(400);

    const mockOsrm: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 8420,
              duration: 744,
              geometry: {
                coordinates: [
                  [77.2115, 28.6882],
                  [77.185, 28.693],
                  [77.14935, 28.69724],
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );

    const okRes = (await handleLiveEvent(
      makeEvent("/api/route", {
        fromLon: "77.2115",
        fromLat: "28.6882",
        toVenue: "pitampura",
        originLabel: "DU North Campus",
      }),
      mockOsrm
    )) as APIGatewayProxyStructuredResultV2;
    expect(okRes.statusCode).toBe(200);
    const route = JSON.parse(okRes.body ?? "{}");
    expect(route.source).toBe("OSRM_LIVE");
    expect(route.distanceKm).toBe(8.42);
    expect(route.durationMin).toBe(12.4);
    expect(route.geometry).toHaveLength(3);
  });
});
