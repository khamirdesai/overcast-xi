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

  it("geocodes global cities and computes cleanest 2-hour activity windows", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("geocoding-api.open-meteo.com")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                name: "Sydney",
                admin1: "New South Wales",
                country: "Australia",
                latitude: -33.8688,
                longitude: 151.2093,
                timezone: "Australia/Sydney",
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("eonet.gsfc.nasa.gov")) {
        return new Response(
          JSON.stringify({
            events: [
              {
                id: "EONET_FAR",
                title: "Distant Wildfire Alaska",
                link: "https://eonet.gsfc.nasa.gov/api/v3/events/EONET_FAR",
                categories: [{ id: "wildfires", title: "Wildfires" }],
                geometry: [{ date: "2026-12-17T00:00:00Z", coordinates: [-150.0, 64.0] }],
              },
              {
                id: "EONET_NEAR",
                title: "NSW Bushfire Smoke Plume",
                link: "https://eonet.gsfc.nasa.gov/api/v3/events/EONET_NEAR",
                categories: [{ id: "wildfires", title: "Wildfires" }],
                geometry: [{ date: "2026-12-17T02:00:00Z", coordinates: [150.2, -33.7] }],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("air-quality-api.open-meteo.com")) {
        const times = Array.from({ length: 120 }, (_, h) => {
          const day = 14 + Math.floor(h / 24);
          return `2026-12-${String(day).padStart(2, "0")}T${String(h % 24).padStart(2, "0")}:00`;
        });
        const pm25 = times.map((_, h) => {
          const hr = h % 24;
          const wave = Math.sin(h / 3) * 3.5;
          return Number((hr >= 13 && hr <= 14 ? 8.0 : hr === 8 ? 40.0 : 22.0 + wave).toFixed(1));
        });
        return new Response(
          JSON.stringify({
            timezone: "Australia/Sydney",
            current: {
              pm2_5: 18.0,
              pm10: 29.0,
              nitrogen_dioxide: 21.5,
              ozone: 64.0,
              sulphur_dioxide: 8.2,
              carbon_monoxide: 410,
              dust: 4.0,
              aerosol_optical_depth: 0.24,
              methane: 1580,
              us_aqi: 62,
              european_aqi: 34,
              uv_index: 4.5,
            },
            hourly: {
              time: times,
              pm2_5: pm25,
              pm10: pm25.map((v) => v + 6),
              nitrogen_dioxide: times.map(() => 20.0),
              ozone: times.map(() => 58.0),
              dust: times.map(() => 4.0),
              aerosol_optical_depth: times.map(() => 0.24),
              us_aqi: pm25,
              uv_index: times.map(() => 3),
            },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          elevation: 42,
          current: {
            temperature_2m: 23.5,
            apparent_temperature: 23.0,
            relative_humidity_2m: 58,
            wind_speed_10m: 16.0,
            wind_direction_10m: 120,
            wind_gusts_10m: 24.0,
            surface_pressure: 1014,
          },
          hourly: {
            temperature_2m: Array(120).fill(23.0),
            relative_humidity_2m: Array(120).fill(58),
            wind_speed_10m: Array(120).fill(16.0),
            wind_direction_10m: Array(120).fill(120),
            boundary_layer_height: Array(120).fill(720),
            precipitation_probability: Array(120).fill(10),
            visibility: Array(120).fill(12000),
          },
        }),
        { status: 200 }
      );
    };

    const geoRes = (await handleLiveEvent(
      makeEvent("/api/geocode", { q: "Sydney" }),
      mockFetch
    )) as APIGatewayProxyStructuredResultV2;
    expect(geoRes.statusCode).toBe(200);
    const geo = JSON.parse(geoRes.body ?? "{}");
    expect(geo.places[0].name).toBe("Sydney");

    const expRes = (await handleLiveEvent(
      makeEvent("/api/explore", {
        lat: "-33.8688",
        lon: "151.2093",
        name: "Sydney",
        country: "Australia",
        activity: "running",
      }),
      mockFetch
    )) as APIGatewayProxyStructuredResultV2;
    expect(expRes.statusCode).toBe(200);
    const exp = JSON.parse(expRes.body ?? "{}");
    expect(exp.bestWindow.startHour).toBe(13);
    expect(exp.bestWindow.endHour).toBe(15);
    expect(exp.bestWindow.avgPm25).toBe(8.0);
    expect(exp.bestWindow.exposureReductionPct).toBe(80);
    expect(exp.hourly).toHaveLength(24);
    expect(exp.hourly48).toHaveLength(48);
    expect(exp.current.no2).toBe(21.5);
    expect(exp.current.o3).toBe(64.0);
    expect(exp.current.aod550).toBe(0.24);
    expect(exp.current.elevationM).toBe(42);
    expect(exp.current.boundaryLayerM).toBe(720);
    expect(exp.current.inversionState).toBe("ACTIVE_VENTILATION");
    expect(exp.history72).toBeDefined();
    expect(exp.history72.points.length).toBeGreaterThanOrEqual(20);
    expect(exp.sourceFingerprint).toBeDefined();
    const shareSum = exp.sourceFingerprint.breakdown.reduce(
      (a: number, b: { sharePct: number }) => a + b.sharePct,
      0
    );
    expect(shareSum).toBe(100);
    expect(exp.lungDose.doseBestWindowUg).toBeLessThan(exp.lungDose.doseWorstHourUg);
    expect(exp.lungDose.microgramsSavedUg).toBeGreaterThan(0);
    expect(exp.nasaHazards).toHaveLength(2);
    expect(exp.nasaHazards[0].id).toBe("EONET_NEAR");
    expect(exp.aiEnsemble).toBeDefined();
    expect(exp.aiEnsemble.models).toHaveLength(6);
    expect(exp.aiEnsemble.models.filter((m: { bestInCity?: boolean }) => m.bestInCity)).toHaveLength(1);
    expect(exp.aiEnsemble.models.map((m: { paradigm: string }) => m.paradigm)).toEqual([
      "ML_GBDT",
      "DL_LSTM_CNN",
      "DL_TRANSFORMER",
      "HYBRID_PINN",
      "ML_LINEAR",
      "ML_ENSEMBLE",
    ]);
    for (const m of exp.aiEnsemble.models) {
      expect(m.predictedPm25).toBeGreaterThan(0);
      expect(m.backtestMae).toBeGreaterThanOrEqual(0);
      expect(m.backtestRmse).toBeGreaterThanOrEqual(0);
      expect(m.q10).toBeLessThanOrEqual(m.predictedPm25);
      expect(m.q90).toBeGreaterThanOrEqual(m.predictedPm25);
    }
    const attnSum = exp.aiEnsemble.attentionDrivers.reduce(
      (acc: number, d: { weightPct: number }) => acc + d.weightPct,
      0
    );
    expect(attnSum).toBe(100);
  });
});
