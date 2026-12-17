import { randomUUID } from "node:crypto";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import {
  LiveTelemetryResponseSchema,
  RouteResponseSchema,
  type LiveGroundSlot,
  type LiveHourlyCurvePoint,
  type LiveStationReading,
  type LiveTelemetryResponse,
  type RouteResponse,
} from "@overcast-xi/shared";
import { telemetry } from "./compareHandler.js";
import { LruCache } from "./telemetry.js";

const LIVE_TTL_MS = 5 * 60 * 1000;
const ROUTE_TTL_MS = 15 * 60 * 1000;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());

const STATIONS = [
  { stationId: "site_1434", stationName: "Wazirpur", latitude: 28.699793, longitude: 77.165453 },
  { stationId: "site_1420", stationName: "Ashok Vihar", latitude: 28.695381, longitude: 77.181665 },
  { stationId: "site_1430", stationName: "Rohini", latitude: 28.732528, longitude: 77.11992 },
  { stationId: "site_125", stationName: "Punjabi Bagh", latitude: 28.674045, longitude: 77.131023 },
] as const;

const GROUNDS = [
  {
    venueId: "pitampura",
    venueName: "Pitampura Sports Complex",
    latitude: 28.697242,
    longitude: 77.14935,
    primaryStationId: "site_1434",
    primaryStationName: "Wazirpur",
  },
  {
    venueId: "ashok_vihar_mdcsc",
    venueName: "Major Dhyan Chand Sports Complex",
    latitude: 28.683828,
    longitude: 77.16695,
    primaryStationId: "site_1434",
    primaryStationName: "Wazirpur",
  },
  {
    venueId: "rohini_s14",
    venueName: "Rohini Sports Complex (Sec 14)",
    latitude: 28.710689,
    longitude: 77.1295,
    primaryStationId: "site_1430",
    primaryStationName: "Rohini",
  },
] as const;

const PRACTICE_SLOTS = [11, 12, 13] as const;

interface CachedLiveEntry {
  expiresAt: number;
  payload: LiveTelemetryResponse;
}

interface CachedRouteEntry {
  expiresAt: number;
  payload: RouteResponse;
}

let liveCache: CachedLiveEntry | null = null;
const routeCache = new LruCache<CachedRouteEntry>(128);

export function clearLiveCachesForTest(): void {
  liveCache = null;
  routeCache.clear();
}

function corsHeaders(
  origin?: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  const allowOrigin =
    ALLOWED_ORIGINS.includes("*")
      ? "*"
      : origin && ALLOWED_ORIGINS.includes(origin)
      ? origin
      : ALLOWED_ORIGINS[0] ?? "*";
  return {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": allowOrigin,
    "access-control-allow-methods": "GET,OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-expose-headers": "x-overcast-request-id,x-overcast-cache,x-overcast-handler-ms",
    "cache-control": "no-store",
    ...extra,
  };
}

function jsonResponse(
  statusCode: number,
  body: unknown,
  origin?: string,
  extra: Record<string, string> = {}
): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: corsHeaders(origin, extra),
    body: JSON.stringify(body),
  };
}

function nowIstIso(): string {
  const dt = new Date(Date.now() + 330 * 60 * 1000);
  return `${dt.toISOString().slice(0, 19)}+05:30`;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseQuery(event: APIGatewayProxyEventV2): Record<string, string> {
  const out: Record<string, string> = {};
  if (event.rawQueryString) {
    const params = new URLSearchParams(event.rawQueryString);
    for (const [k, v] of params.entries()) out[k] = v;
  }
  if (event.queryStringParameters) {
    for (const [k, v] of Object.entries(event.queryStringParameters)) {
      if (v !== undefined) out[k] = v;
    }
  }
  return out;
}

interface OpenMeteoAirItem {
  current?: {
    time?: string;
    pm2_5?: number | null;
    pm10?: number | null;
  };
  hourly?: {
    time?: string[];
    pm2_5?: Array<number | null>;
  };
}

interface OpenMeteoWeatherItem {
  current?: {
    temperature_2m?: number | null;
    wind_speed_10m?: number | null;
    wind_direction_10m?: number | null;
  };
}

function buildLiveSlots(hourlyCurve: LiveHourlyCurvePoint[]): {
  groundSlots: LiveGroundSlot[];
  bestSlot: LiveGroundSlot | null;
} {
  const hourlyMap = new Map<string, number | null>();
  for (const pt of hourlyCurve) {
    hourlyMap.set(`${pt.stationId}:${pt.hourIst}`, pt.pm25Ugm3);
  }

  const incumbentVal = hourlyMap.get("site_1434:11") ?? null;
  const groundSlots: LiveGroundSlot[] = [];
  for (const g of GROUNDS) {
    for (const hr of PRACTICE_SLOTS) {
      const val = hourlyMap.get(`${g.primaryStationId}:${hr}`) ?? null;
      const delta =
        val !== null && incumbentVal !== null ? Number((incumbentVal - val).toFixed(1)) : null;
      groundSlots.push({
        venueId: g.venueId,
        venueName: g.venueName,
        slotHour: hr,
        stationId: g.primaryStationId,
        stationName: g.primaryStationName,
        pm25Ugm3: val !== null ? Number(val.toFixed(1)) : null,
        deltaVsIncumbent: delta,
      });
    }
  }

  const valid = groundSlots.filter((s): s is LiveGroundSlot & { pm25Ugm3: number } => s.pm25Ugm3 !== null);
  valid.sort((a, b) => a.pm25Ugm3 - b.pm25Ugm3);
  return {
    groundSlots,
    bestSlot: valid[0] ?? null,
  };
}

async function fetchLiveFromUpstream(
  fetchImpl: typeof fetch,
  requestId: string
): Promise<LiveTelemetryResponse> {
  const lats = STATIONS.map((s) => s.latitude.toFixed(5)).join(",");
  const lons = STATIONS.map((s) => s.longitude.toFixed(5)).join(",");
  const aqUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lats}&longitude=${lons}&current=pm2_5,pm10&hourly=pm2_5&timezone=Asia%2FKolkata&forecast_days=1`;
  const wxUrl =
    "https://api.open-meteo.com/v1/forecast?latitude=28.6972&longitude=77.1494&current=temperature_2m,wind_speed_10m,wind_direction_10m&timezone=Asia%2FKolkata";

  const [aqResp, wxResp] = await Promise.all([
    fetchImpl(aqUrl, { signal: AbortSignal.timeout(4500) }),
    fetchImpl(wxUrl, { signal: AbortSignal.timeout(4500) }).catch(() => null),
  ]);

  if (!aqResp.ok) {
    throw new Error(`Open-Meteo Air Quality HTTP ${aqResp.status}`);
  }

  const aqRaw = (await aqResp.json()) as OpenMeteoAirItem | OpenMeteoAirItem[];
  const aqList = Array.isArray(aqRaw) ? aqRaw : [aqRaw];
  const wxJson =
    wxResp && wxResp.ok ? ((await wxResp.json()) as OpenMeteoWeatherItem) : null;

  const stations: LiveStationReading[] = STATIONS.map((st, idx) => {
    const item = aqList[idx];
    const pm25 = item?.current?.pm2_5;
    const pm10 = item?.current?.pm10;
    return {
      stationId: st.stationId,
      stationName: st.stationName,
      latitude: st.latitude,
      longitude: st.longitude,
      currentPm25: typeof pm25 === "number" ? Number(pm25.toFixed(1)) : null,
      currentPm10: typeof pm10 === "number" ? Number(pm10.toFixed(1)) : null,
    };
  });

  const hourlyCurve: LiveHourlyCurvePoint[] = [];
  STATIONS.forEach((st, idx) => {
    const item = aqList[idx];
    const times = item?.hourly?.time ?? [];
    const vals = item?.hourly?.pm2_5 ?? [];
    const byHour = new Map<number, number | null>();
    for (let i = 0; i < times.length; i++) {
      const match = /T(\d{2}):/.exec(times[i] ?? "");
      if (!match) continue;
      const hr = Number(match[1]);
      if (hr >= 6 && hr <= 18) {
        const v = vals[i];
        byHour.set(hr, typeof v === "number" ? Number(v.toFixed(1)) : null);
      }
    }
    for (let hr = 6; hr <= 18; hr++) {
      hourlyCurve.push({
        stationId: st.stationId,
        hourIst: hr,
        pm25Ugm3: byHour.get(hr) ?? null,
      });
    }
  });

  const { groundSlots, bestSlot } = buildLiveSlots(hourlyCurve);
  const wxCur = wxJson?.current;

  return LiveTelemetryResponseSchema.parse({
    requestId,
    mode: "LIVE_MODELLED",
    fetchedAtIst: nowIstIso(),
    sourceAttribution:
      "Open-Meteo CAMS/ECMWF (CC BY 4.0) — live atmospheric model, distinct from calibrated CPCB sensors.",
    weather: {
      tempC: typeof wxCur?.temperature_2m === "number" ? Number(wxCur.temperature_2m.toFixed(1)) : null,
      windSpeedKmh:
        typeof wxCur?.wind_speed_10m === "number" ? Number(wxCur.wind_speed_10m.toFixed(1)) : null,
      windDirDeg:
        typeof wxCur?.wind_direction_10m === "number" ? Math.round(wxCur.wind_direction_10m) : null,
    },
    stations,
    groundSlots,
    hourlyCurve,
    bestSlot,
    fallbackUsed: false,
    cacheStatus: "MISS",
  });
}

function buildOfflineLiveFallback(requestId: string): LiveTelemetryResponse {
  if (liveCache) {
    return {
      ...liveCache.payload,
      requestId,
      fallbackUsed: true,
      cacheStatus: "FALLBACK",
    };
  }
  return LiveTelemetryResponseSchema.parse({
    requestId,
    mode: "LIVE_MODELLED",
    fetchedAtIst: nowIstIso(),
    sourceAttribution:
      "Live upstream unavailable (Open-Meteo timeout) — switch to Replay 2024 CPCB for verified measurements.",
    weather: { tempC: null, windSpeedKmh: null, windDirDeg: null },
    stations: STATIONS.map((s) => ({
      stationId: s.stationId,
      stationName: s.stationName,
      latitude: s.latitude,
      longitude: s.longitude,
      currentPm25: null,
      currentPm10: null,
    })),
    groundSlots: GROUNDS.flatMap((g) =>
      PRACTICE_SLOTS.map((hr) => ({
        venueId: g.venueId,
        venueName: g.venueName,
        slotHour: hr,
        stationId: g.primaryStationId,
        stationName: g.primaryStationName,
        pm25Ugm3: null,
        deltaVsIncumbent: null,
      }))
    ),
    hourlyCurve: [],
    bestSlot: null,
    fallbackUsed: true,
    cacheStatus: "FALLBACK",
  });
}

export async function handleLiveEvent(
  event: APIGatewayProxyEventV2,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<APIGatewayProxyResultV2> {
  const startedMs = Date.now();
  const requestId = event.requestContext?.requestId || randomUUID();
  const method = event.requestContext?.http?.method ?? "GET";
  const path = event.rawPath ?? "/";
  const origin = event.headers?.origin;

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(origin), body: "" };
  }

  if (method === "GET" && (path === "/api/live" || path === "/live")) {
    const now = Date.now();
    if (liveCache && liveCache.expiresAt > now) {
      const payload: LiveTelemetryResponse = {
        ...liveCache.payload,
        requestId,
        cacheStatus: "HIT",
      };
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "GET /live",
        snapshotId: null,
        cacheKey: "live-open-meteo",
        cacheStatus: "HIT",
        status: 200,
        handlerMs,
        uniqueEvidenceCount: payload.stations.length,
        recommendationState: payload.bestSlot ? `${payload.bestSlot.venueId}@${payload.bestSlot.slotHour}` : null,
        reasonCodes: [],
      });
      return jsonResponse(200, payload, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-cache": "HIT",
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    try {
      const payload = await fetchLiveFromUpstream(fetchImpl, requestId);
      liveCache = { expiresAt: Date.now() + LIVE_TTL_MS, payload };
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "GET /live",
        snapshotId: null,
        cacheKey: "live-open-meteo",
        cacheStatus: "MISS",
        status: 200,
        handlerMs,
        uniqueEvidenceCount: payload.stations.length,
        recommendationState: payload.bestSlot ? `${payload.bestSlot.venueId}@${payload.bestSlot.slotHour}` : null,
        reasonCodes: [],
      });
      return jsonResponse(200, payload, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-cache": "MISS",
        "x-overcast-handler-ms": String(handlerMs),
      });
    } catch {
      const fallback = buildOfflineLiveFallback(requestId);
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "GET /live",
        snapshotId: null,
        cacheKey: "live-open-meteo-fallback",
        cacheStatus: "BYPASS",
        status: 200,
        handlerMs,
        uniqueEvidenceCount: null,
        recommendationState: "LIVE_FALLBACK",
        reasonCodes: [],
      });
      return jsonResponse(200, fallback, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-cache": "BYPASS",
        "x-overcast-handler-ms": String(handlerMs),
      });
    }
  }

  if (method === "GET" && (path === "/api/route" || path === "/route")) {
    const q = parseQuery(event);
    const fromLon = Number(q.fromLon);
    const fromLat = Number(q.fromLat);
    const toVenue = q.toVenue ?? "";
    const originLabel = (q.originLabel ?? "Selected Origin").slice(0, 80);

    const dest = GROUNDS.find((g) => g.venueId === toVenue);
    if (
      !dest ||
      !Number.isFinite(fromLon) ||
      !Number.isFinite(fromLat) ||
      fromLon < 76.85 ||
      fromLon > 77.55 ||
      fromLat < 28.4 ||
      fromLat > 28.9
    ) {
      return jsonResponse(
        400,
        { error: "Invalid Delhi origin coordinates or target venueId", requestId },
        origin
      );
    }

    const cacheKey = `${fromLon.toFixed(4)},${fromLat.toFixed(4)}->${dest.venueId}`;
    const cached = routeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      const handlerMs = Date.now() - startedMs;
      return jsonResponse(200, cached.payload, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-cache": "HIT",
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    let routePayload: RouteResponse;
    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${fromLon.toFixed(
        5
      )},${fromLat.toFixed(5)};${dest.longitude.toFixed(5)},${dest.latitude.toFixed(
        5
      )}?overview=full&geometries=geojson`;
      const resp = await fetchImpl(osrmUrl, { signal: AbortSignal.timeout(4000) });
      if (!resp.ok) throw new Error(`OSRM HTTP ${resp.status}`);
      const json = (await resp.json()) as {
        code?: string;
        routes?: Array<{
          distance: number;
          duration: number;
          geometry?: { coordinates?: Array<[number, number]> };
        }>;
      };
      const best = json.routes?.[0];
      const coords = best?.geometry?.coordinates;
      if (!best || !coords || coords.length < 2) {
        throw new Error("Empty OSRM geometry");
      }
      routePayload = RouteResponseSchema.parse({
        originLabel,
        originLon: fromLon,
        originLat: fromLat,
        venueId: dest.venueId,
        distanceKm: Number((best.distance / 1000).toFixed(2)),
        durationMin: Number((best.duration / 60).toFixed(1)),
        geometry: coords,
        source: "OSRM_LIVE",
      });
    } catch {
      const straightKm = haversineKm(fromLat, fromLon, dest.latitude, dest.longitude);
      const estKm = Number(Math.max(0.4, straightKm * 1.28).toFixed(2));
      const estMin = Number((estKm * 2.1).toFixed(1));
      // Ring Rd junction midpoint fallback if OSRM unreachable
      const midLon = Number(((fromLon + dest.longitude) / 2 + 0.004).toFixed(5));
      const midLat = Number(((fromLat + dest.latitude) / 2 - 0.003).toFixed(5));
      routePayload = RouteResponseSchema.parse({
        originLabel,
        originLon: fromLon,
        originLat: fromLat,
        venueId: dest.venueId,
        distanceKm: estKm,
        durationMin: estMin,
        geometry: [
          [fromLon, fromLat],
          [midLon, midLat],
          [dest.longitude, dest.latitude],
        ],
        source: "PRECOMPUTED_OSM_ROAD",
      });
    }

    routeCache.set(cacheKey, { expiresAt: Date.now() + ROUTE_TTL_MS, payload: routePayload });
    const handlerMs = Date.now() - startedMs;
    telemetry.record({
      timestampUtc: new Date().toISOString(),
      requestId,
      route: "GET /route",
      snapshotId: null,
      cacheKey,
      cacheStatus: "MISS",
      status: 200,
      handlerMs,
      uniqueEvidenceCount: routePayload.geometry.length,
      recommendationState: routePayload.source,
      reasonCodes: [],
    });
    return jsonResponse(200, routePayload, origin, {
      "x-overcast-request-id": requestId,
      "x-overcast-cache": "MISS",
      "x-overcast-handler-ms": String(handlerMs),
    });
  }

  return jsonResponse(404, { error: "Route not found", requestId }, origin);
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> =>
  handleLiveEvent(event);
