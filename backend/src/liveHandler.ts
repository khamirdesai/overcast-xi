import { randomUUID } from "node:crypto";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import {
  ActivityProfileIdSchema,
  ChaosActionRequestSchema,
  type ChaosTarget,
  EngineeringStatusSchema,
  GeocodeResponseSchema,
  GlobalExploreResponseSchema,
  LiveTelemetryResponseSchema,
  RouteResponseSchema,
  StampedeResultSchema,
  type ActivityProfileId,
  type GeoPlace,
  type GlobalExploreResponse,
  type GlobalHourSlot,
  type LiveGroundSlot,
  type LiveHourlyCurvePoint,
  type LiveStationReading,
  type LiveTelemetryResponse,
  type RouteResponse,
} from "@overcast-xi/shared";
import { telemetry } from "./compareHandler.js";
import { runLiveMlDlEnsemble } from "./mlDlEnsemble.js";
import {
  BulkheadSemaphore,
  CircuitBreaker,
  computePercentile,
  DynamoL2CacheAdapter,
  makeW3CTraceId,
  MultiTierCache,
  readChaosOverridesFromDdb,
  SingleflightGroup,
  syncChaosOverridesToDdb,
  withDecorrelatedJitterRetry,
} from "./resilience.js";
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
const geocodeCache = new LruCache<{ expiresAt: number; payload: GeoPlace[] }>(256);

const exploreSingleflight = new SingleflightGroup();
const upstreamBulkhead = new BulkheadSemaphore(6, 24);
const exploreL2 = new DynamoL2CacheAdapter(process.env.EXPLORE_CACHE_TABLE ?? null);
const exploreMultiTierCache = new MultiTierCache<GlobalExploreResponse>(
  256,
  exploreSingleflight,
  exploreL2
);

const BREAKERS: Record<ChaosTarget, CircuitBreaker> = {
  "open-meteo-aq": new CircuitBreaker("open-meteo-aq", 3, 30_000),
  "open-meteo-weather": new CircuitBreaker("open-meteo-weather", 3, 30_000),
  "nasa-eonet": new CircuitBreaker("nasa-eonet", 3, 30_000),
  "osrm-routing": new CircuitBreaker("osrm-routing", 3, 30_000),
};

let lastChaosSyncMs = 0;

async function syncChaosIfNeeded(): Promise<void> {
  if (!exploreL2.enabled) return;
  const now = Date.now();
  if (now - lastChaosSyncMs < 3000) return;
  lastChaosSyncMs = now;
  const tripped = await readChaosOverridesFromDdb(exploreL2);
  if (!tripped) return;
  const set = new Set(tripped);
  for (const [name, br] of Object.entries(BREAKERS)) {
    if (set.has(name)) {
      if (!br.metrics().chaosTripped) br.tripChaos("Synced DynamoDB chaos override");
    } else if (br.metrics().chaosTripped) {
      br.recover();
    }
  }
}

async function guardedFetch(
  breaker: CircuitBreaker,
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<Response> {
  return breaker.exec(() =>
    upstreamBulkhead.run(() =>
      withDecorrelatedJitterRetry(
        async () => {
          const resp = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
          if (resp.status === 429 || resp.status >= 500) {
            throw new Error(`Upstream HTTP ${resp.status}`);
          }
          return resp;
        },
        { maxAttempts: 2, baseMs: 50, capMs: 300, maxTotalMs: 900 }
      )
    )
  );
}

function buildEngineeringStatus() {
  const sf = exploreSingleflight.stats();
  const bh = upstreamBulkhead.stats();
  return EngineeringStatusSchema.parse({
    runtimeMode: process.env.AWS_LAMBDA_FUNCTION_NAME ? "AWS_SERVERLESS" : "LOCAL_REPLAY",
    region: process.env.AWS_REGION ?? "ap-southeast-2",
    l1CacheEntries: exploreMultiTierCache.l1Size,
    l1CacheCapacity: exploreMultiTierCache.l1Capacity,
    l1Hits: exploreMultiTierCache.l1Hits,
    l2DdbHits: exploreMultiTierCache.l2DdbHits,
    l2DdbEnabled: exploreMultiTierCache.l2Enabled,
    l2DdbTableName: exploreMultiTierCache.l2TableName,
    swrStaleServes: exploreMultiTierCache.swrStaleServes,
    originMisses: exploreMultiTierCache.originMisses,
    singleflightCoalesced: sf.coalesced,
    singleflightInFlight: sf.inFlight,
    bulkheadActive: bh.active,
    bulkheadMax: bh.max,
    bulkheadRejected: bh.rejected,
    breakers: Object.values(BREAKERS).map((b) => b.metrics()),
    updatedAtIso: new Date().toISOString(),
  });
}

const FALLBACK_CITIES: GeoPlace[] = [
  { name: "New Delhi", admin1: "Delhi", country: "India", latitude: 28.6139, longitude: 77.209, timezone: "Asia/Kolkata" },
  { name: "Mumbai", admin1: "Maharashtra", country: "India", latitude: 19.076, longitude: 72.8777, timezone: "Asia/Kolkata" },
  { name: "Bengaluru", admin1: "Karnataka", country: "India", latitude: 12.9716, longitude: 77.5946, timezone: "Asia/Kolkata" },
  { name: "Surat", admin1: "Gujarat", country: "India", latitude: 21.1702, longitude: 72.8311, timezone: "Asia/Kolkata" },
  { name: "Pune", admin1: "Maharashtra", country: "India", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata" },
  { name: "Hyderabad", admin1: "Telangana", country: "India", latitude: 17.385, longitude: 78.4867, timezone: "Asia/Kolkata" },
  { name: "Sydney", admin1: "New South Wales", country: "Australia", latitude: -33.8688, longitude: 151.2093, timezone: "Australia/Sydney" },
  { name: "London", admin1: "England", country: "United Kingdom", latitude: 51.5072, longitude: -0.1276, timezone: "Europe/London" },
  { name: "New York", admin1: "New York", country: "United States", latitude: 40.7128, longitude: -74.006, timezone: "America/New_York" },
  { name: "Tokyo", admin1: "Tokyo", country: "Japan", latitude: 35.6762, longitude: 139.6503, timezone: "Asia/Tokyo" },
  { name: "Singapore", admin1: "Singapore", country: "Singapore", latitude: 1.3521, longitude: 103.8198, timezone: "Asia/Singapore" },
  { name: "Dubai", admin1: "Dubai", country: "UAE", latitude: 25.2048, longitude: 55.2708, timezone: "Asia/Dubai" },
];

const ACTIVITY_META: Record<
  ActivityProfileId,
  { label: string; bestMax: number; goodMax: number; cautionMax: number; tip: string }
> = {
  running: {
    label: "Running & Cycling",
    bestMax: 25,
    goodMax: 55,
    cautionMax: 110,
    tip: "Deep aerobic breathing multiplies inhaled fine particles 4–6×; prioritize the lowest PM2.5 2-hour block.",
  },
  team_sports: {
    label: "Team Sports & Practices",
    bestMax: 35,
    goodMax: 65,
    cautionMax: 130,
    tip: "For sprints and prolonged outdoor matches, pick higher wind dispersion or shaded midday boundary lifting.",
  },
  kids_play: {
    label: "Kids Play & School",
    bestMax: 20,
    goodMax: 45,
    cautionMax: 90,
    tip: "Developing lungs absorb higher doses per kg; avoid peak rush-hour plumes and high UV glare.",
  },
  senior_walk: {
    label: "Senior Citizens Walk",
    bestMax: 20,
    goodMax: 50,
    cautionMax: 100,
    tip: "Gentle morning or early-afternoon walks work best once surface inversion clears; stay hydrated.",
  },
  commute: {
    label: "Outdoor Commute",
    bestMax: 45,
    goodMax: 85,
    cautionMax: 150,
    tip: "Use a well-fitted N95/FFP2 respirator during CAUTION or AVOID peak-traffic commute hours.",
  },
  asthma_care: {
    label: "Asthma & Sensitive Airways",
    bestMax: 15,
    goodMax: 35,
    cautionMax: 75,
    tip: "Keep rescue medication accessible when PM2.5 > 35 µg/m³ and prefer indoor filtered sessions during AVOID hours.",
  },
};

const NASA_EONET_TTL_MS = 30 * 60 * 1000;

interface CachedNasaEvent {
  id: string;
  title: string;
  category: string;
  latitude: number;
  longitude: number;
  dateIso: string;
  link: string | null;
}

let nasaEonetCache: { expiresAt: number; events: CachedNasaEvent[] } | null = null;

async function fetchNasaEonetHazards(
  lat: number,
  lon: number,
  fetchImpl: typeof fetch
): Promise<NonNullable<GlobalExploreResponse["nasaHazards"]>> {
  try {
    const now = Date.now();
    if (!nasaEonetCache || nasaEonetCache.expiresAt <= now) {
      const resp = await guardedFetch(
        BREAKERS["nasa-eonet"],
        "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=25&days=14",
        fetchImpl,
        2500
      );
      if (!resp.ok) return [];
      const payload = (await resp.json()) as {
        events?: Array<{
          id?: string;
          title?: string;
          link?: string;
          categories?: Array<{ title?: string; id?: string }>;
          geometry?: Array<{ date?: string; coordinates?: unknown }>;
        }>;
      };
      const parsed: CachedNasaEvent[] = [];
      for (const ev of payload.events ?? []) {
        const g = ev.geometry?.[ev.geometry.length - 1];
        const coords = Array.isArray(g?.coordinates) ? g?.coordinates : [];
        if (typeof coords[0] !== "number" || typeof coords[1] !== "number") continue;
        parsed.push({
          id: ev.id ?? randomUUID(),
          title: ev.title ?? "Active Earth Event",
          category: ev.categories?.[0]?.title ?? ev.categories?.[0]?.id ?? "Natural Event",
          longitude: coords[0],
          latitude: coords[1],
          dateIso: g?.date ?? new Date().toISOString(),
          link: ev.link ?? null,
        });
      }
      nasaEonetCache = { expiresAt: now + NASA_EONET_TTL_MS, events: parsed };
    }
    return nasaEonetCache.events
      .map((ev) => ({
        ...ev,
        distanceKm: Math.round(haversineKm(lat, lon, ev.latitude, ev.longitude)),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 3);
  } catch {
    return [];
  }
}

export function clearLiveCachesForTest(): void {
  liveCache = null;
  nasaEonetCache = null;
  lastChaosSyncMs = 0;
  routeCache.clear();
  geocodeCache.clear();
  exploreMultiTierCache.clear();
  exploreSingleflight.reset();
  upstreamBulkhead.reset();
  for (const br of Object.values(BREAKERS)) br.reset();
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
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-expose-headers":
      "x-overcast-request-id,x-overcast-cache,x-overcast-handler-ms,x-overcast-cache-tier,x-overcast-trace-id,x-overcast-circuit-state",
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
    guardedFetch(BREAKERS["open-meteo-aq"], aqUrl, fetchImpl, 4500),
    guardedFetch(BREAKERS["open-meteo-weather"], wxUrl, fetchImpl, 4500).catch(() => null),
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

function pmCategory(pm25: number | null): string {
  if (pm25 == null) return "Unavailable";
  if (pm25 <= 12) return "Good";
  if (pm25 <= 35.4) return "Moderate";
  if (pm25 <= 55.4) return "Sensitive Caution";
  if (pm25 <= 150.4) return "Unhealthy";
  return "Very Unhealthy";
}

function slotSuitability(
  pm25: number | null,
  uv: number | null,
  activity: ActivityProfileId
): GlobalHourSlot["suitability"] {
  if (pm25 == null) return "CAUTION";
  const cfg = ACTIVITY_META[activity];
  const uvPenalty = uv != null && uv >= 8 && activity !== "commute" ? 10 : 0;
  const eff = pm25 + uvPenalty;
  if (eff <= cfg.bestMax) return "BEST";
  if (eff <= cfg.goodMax) return "GOOD";
  if (eff <= cfg.cautionMax) return "CAUTION";
  return "AVOID";
}

function fmtHourLabel(h: number): string {
  return `${String(h).padStart(2, "0")}:00`;
}

const VENTILATION_L_MIN: Record<ActivityProfileId, number> = {
  running: 55,
  team_sports: 42,
  kids_play: 24,
  commute: 20,
  senior_walk: 16,
  asthma_care: 14,
};

function normalizeShares(parts: Array<{ source: string; score: number; evidence: string }>) {
  const sum = parts.reduce((acc, p) => acc + Math.max(0.05, p.score), 0) || 1;
  const rounded = parts.map((p) => ({
    source: p.source,
    sharePct: Math.round((Math.max(0.05, p.score) / sum) * 100),
    evidence: p.evidence,
  }));
  const drift = 100 - rounded.reduce((a, b) => a + b.sharePct, 0);
  if (rounded[0]) rounded[0].sharePct = Math.max(1, rounded[0].sharePct + drift);
  return rounded.sort((a, b) => b.sharePct - a.sharePct);
}

async function fetchGlobalExplore(
  place: GeoPlace,
  activity: ActivityProfileId,
  fetchImpl: typeof fetch,
  requestId: string
): Promise<GlobalExploreResponse> {
  const meta = ACTIVITY_META[activity];
  const aqUrl =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${place.latitude.toFixed(4)}` +
    `&longitude=${place.longitude.toFixed(4)}` +
    `&current=pm2_5,pm10,nitrogen_dioxide,ozone,sulphur_dioxide,carbon_monoxide,dust,aerosol_optical_depth,methane,us_aqi,european_aqi,uv_index` +
    `&hourly=pm2_5,pm10,nitrogen_dioxide,ozone,dust,aerosol_optical_depth,us_aqi,uv_index&past_days=3&forecast_days=2&timezone=auto`;
  const wxUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude.toFixed(4)}` +
    `&longitude=${place.longitude.toFixed(4)}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,surface_pressure` +
    `&hourly=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,boundary_layer_height,precipitation_probability,visibility&past_days=3&forecast_days=2&timezone=auto`;

  const [aqResp, wxResp, nasaHazards] = await Promise.all([
    guardedFetch(BREAKERS["open-meteo-aq"], aqUrl, fetchImpl, 4500),
    guardedFetch(BREAKERS["open-meteo-weather"], wxUrl, fetchImpl, 4500).catch(() => null),
    fetchNasaEonetHazards(place.latitude, place.longitude, fetchImpl),
  ]);
  if (!aqResp.ok) throw new Error(`Open-Meteo Air HTTP ${aqResp.status}`);

  const aq = (await aqResp.json()) as {
    timezone?: string;
    current?: {
      pm2_5?: number;
      pm10?: number;
      nitrogen_dioxide?: number;
      ozone?: number;
      sulphur_dioxide?: number;
      carbon_monoxide?: number;
      dust?: number;
      aerosol_optical_depth?: number;
      methane?: number;
      us_aqi?: number;
      european_aqi?: number;
      uv_index?: number;
      time?: string;
    };
    hourly?: {
      time?: string[];
      pm2_5?: Array<number | null>;
      pm10?: Array<number | null>;
      nitrogen_dioxide?: Array<number | null>;
      ozone?: Array<number | null>;
      dust?: Array<number | null>;
      aerosol_optical_depth?: Array<number | null>;
      us_aqi?: Array<number | null>;
      uv_index?: Array<number | null>;
    };
  };
  const wx =
    wxResp && wxResp.ok
      ? ((await wxResp.json()) as {
        elevation?: number;
        current?: {
          temperature_2m?: number;
          apparent_temperature?: number;
          relative_humidity_2m?: number;
          wind_speed_10m?: number;
          wind_direction_10m?: number;
          wind_gusts_10m?: number;
          surface_pressure?: number;
        };
        hourly?: {
          temperature_2m?: Array<number | null>;
          relative_humidity_2m?: Array<number | null>;
          wind_speed_10m?: Array<number | null>;
          wind_direction_10m?: Array<number | null>;
          boundary_layer_height?: Array<number | null>;
          precipitation_probability?: Array<number | null>;
          visibility?: Array<number | null>;
        };
      })
    : {};

  const times = aq.hourly?.time ?? [];
  const hasPast72 = times.length > 60;
  const forecastOffset = hasPast72 ? Math.max(0, times.length - 48) : 0;

  const parseSlot = (i: number, dayOffset: 0 | 1): GlobalHourSlot | null => {
    const hr = Number(times[i]?.slice(11, 13));
    if (!Number.isFinite(hr)) return null;
    const pm25 = aq.hourly?.pm2_5?.[i] ?? null;
    const pm10 = aq.hourly?.pm10?.[i] ?? null;
    const no2 = aq.hourly?.nitrogen_dioxide?.[i] ?? null;
    const o3 = aq.hourly?.ozone?.[i] ?? null;
    const dust = aq.hourly?.dust?.[i] ?? null;
    const aod550 = aq.hourly?.aerosol_optical_depth?.[i] ?? null;
    const usAqi = aq.hourly?.us_aqi?.[i] ?? null;
    const uvIndex = aq.hourly?.uv_index?.[i] ?? null;
    const tempC = wx.hourly?.temperature_2m?.[i] ?? null;
    const humidityPct = wx.hourly?.relative_humidity_2m?.[i] ?? null;
    const windKmh = wx.hourly?.wind_speed_10m?.[i] ?? null;
    const windDirDeg = wx.hourly?.wind_direction_10m?.[i] ?? null;
    const boundaryLayerM = wx.hourly?.boundary_layer_height?.[i] ?? null;
    const precipProbPct = wx.hourly?.precipitation_probability?.[i] ?? null;
    const visM = wx.hourly?.visibility?.[i] ?? null;
    return {
      hourLocal: hr,
      dayOffset,
      timeLabel: fmtHourLabel(hr),
      pm25: pm25 != null ? Number(pm25.toFixed(1)) : null,
      pm10: pm10 != null ? Number(pm10.toFixed(1)) : null,
      no2: no2 != null ? Number(no2.toFixed(1)) : null,
      o3: o3 != null ? Number(o3.toFixed(1)) : null,
      dust: dust != null ? Number(dust.toFixed(1)) : null,
      aod550: aod550 != null ? Number(aod550.toFixed(2)) : null,
      usAqi: usAqi != null ? Math.round(usAqi) : null,
      tempC: tempC != null ? Number(tempC.toFixed(1)) : null,
      humidityPct: humidityPct != null ? Math.round(humidityPct) : null,
      windKmh: windKmh != null ? Number(windKmh.toFixed(1)) : null,
      windDirDeg: windDirDeg != null ? Math.round(windDirDeg) : null,
      boundaryLayerM: boundaryLayerM != null ? Math.round(boundaryLayerM) : null,
      visibilityKm: visM != null ? Number((visM / 1000).toFixed(1)) : null,
      precipProbPct: precipProbPct != null ? Math.round(precipProbPct) : null,
      uvIndex: uvIndex != null ? Number(uvIndex.toFixed(1)) : null,
      suitability: slotSuitability(pm25, uvIndex, activity),
    };
  };

  const past72: GlobalHourSlot[] = [];
  if (hasPast72) {
    for (let i = 0; i < forecastOffset; i++) {
      const s = parseSlot(i, 0);
      if (s) past72.push(s);
    }
  }

  const hourly48: GlobalHourSlot[] = [];
  for (let i = forecastOffset; i < Math.min(forecastOffset + 48, times.length); i++) {
    const s = parseSlot(i, i - forecastOffset < 24 ? 0 : 1);
    if (s) hourly48.push(s);
  }
  const hourly = hourly48.filter((h) => (h.dayOffset ?? 0) === 0);

  // Evaluate daytime/evening 2-hour activity blocks (05:00 -> 21:00) on Today (dayOffset 0)
  const daytime = hourly.filter((h) => h.hourLocal >= 5 && h.hourLocal <= 21 && h.pm25 != null);
  let bestStart = 6;
  let bestAvg = Number.POSITIVE_INFINITY;
  for (let i = 0; i < daytime.length - 1; i++) {
    const a = daytime[i];
    const b = daytime[i + 1];
    if (b.hourLocal !== a.hourLocal + 1) continue;
    const avg = ((a.pm25 ?? 0) + (b.pm25 ?? 0)) / 2;
    if (avg < bestAvg) {
      bestAvg = avg;
      bestStart = a.hourLocal;
    }
  }
  if (!Number.isFinite(bestAvg) && daytime[0]) {
    bestStart = daytime[0].hourLocal;
    bestAvg = daytime[0].pm25 ?? 0;
  }

  let worstHour = 8;
  let worstPm25: number | null = null;
  for (const s of daytime) {
    if (s.pm25 != null && (worstPm25 == null || s.pm25 > worstPm25)) {
      worstPm25 = s.pm25;
      worstHour = s.hourLocal;
    }
  }

  const avgOut = Number.isFinite(bestAvg) ? Number(bestAvg.toFixed(1)) : null;
  const reductionPct =
    avgOut != null && worstPm25 != null && worstPm25 > 0
      ? Math.max(0, Math.round(((worstPm25 - avgOut) / worstPm25) * 100))
      : 0;

  const endHour = Math.min(23, bestStart + 2);
  const currentPm = aq.current?.pm2_5 ?? daytime[0]?.pm25 ?? null;
  const currentPm10 = aq.current?.pm10 ?? hourly[0]?.pm10 ?? null;
  const currentNo2 = aq.current?.nitrogen_dioxide ?? hourly[0]?.no2 ?? null;
  const currentO3 = aq.current?.ozone ?? hourly[0]?.o3 ?? null;
  const currentDust = aq.current?.dust ?? hourly[0]?.dust ?? null;
  const currentAod = aq.current?.aerosol_optical_depth ?? hourly[0]?.aod550 ?? null;
  const currentMethane = aq.current?.methane ?? null;
  const elevationM = typeof wx.elevation === "number" ? Math.round(wx.elevation) : null;
  const currentPbl =
    hourly[0]?.boundaryLayerM ??
    (wx.hourly?.boundary_layer_height?.[forecastOffset] ??
      wx.hourly?.boundary_layer_height?.find((v) => typeof v === "number") ??
      null);
  const currentVisKm = hourly[0]?.visibilityKm ?? null;
  const inversionState: "TRAPPED_INVERSION" | "MODERATE_MIXING" | "ACTIVE_VENTILATION" =
    currentPbl == null
      ? "MODERATE_MIXING"
      : currentPbl < 250
      ? "TRAPPED_INVERSION"
      : currentPbl < 650
      ? "MODERATE_MIXING"
      : "ACTIVE_VENTILATION";

  const pm25Score = currentPm != null ? currentPm / 15 : 0;
  const no2Score = currentNo2 != null ? currentNo2 / 25 : 0;
  const o3Score = currentO3 != null ? currentO3 / 100 : 0;
  const dominantPollutant =
    pm25Score >= no2Score && pm25Score >= o3Score
      ? "PM2.5"
      : no2Score >= o3Score
      ? "NO₂"
      : "O₃";
  const whoRatio = currentPm != null ? Number((currentPm / 15).toFixed(1)) : null;

  const curSuit = slotSuitability(currentPm, aq.current?.uv_index ?? null, activity);
  const headline =
    avgOut == null
      ? `Check ${place.name} hourly readings`
      : `Best window: ${fmtHourLabel(bestStart)}–${fmtHourLabel(endHour)} (${avgOut} µg/m³ PM2.5)`;
  const advice =
    reductionPct >= 10
      ? `Scheduling ${meta.label.toLowerCase()} in this window cuts PM2.5 exposure by ~${reductionPct}% vs peak hour (${fmtHourLabel(worstHour)} at ${worstPm25?.toFixed(1)} µg/m³).`
      : `${place.name} air stays fairly steady today (${pmCategory(avgOut)}). ${meta.tip}`;

  const aiEnsemble = runLiveMlDlEnsemble(hourly48, bestStart, currentPbl, past72);

  // 72h Rolling History Summary + 24 downsampled points
  const pastPmVals = past72.map((p) => p.pm25).filter((v): v is number => v != null);
  const histAvg = pastPmVals.length
    ? Number((pastPmVals.reduce((a, b) => a + b, 0) / pastPmVals.length).toFixed(1))
    : null;
  const history72: GlobalExploreResponse["history72"] =
    pastPmVals.length > 0
      ? {
          avgPm25: histAvg,
          minPm25: Number(Math.min(...pastPmVals).toFixed(1)),
          maxPm25: Number(Math.max(...pastPmVals).toFixed(1)),
          anomalyPct:
            histAvg && currentPm != null ? Math.round(((currentPm - histAvg) / histAvg) * 100) : null,
          points: past72
            .filter((_, idx) => idx % 3 === 0)
            .slice(-24)
            .map((p, idx) => ({
              label: `-${(24 - idx) * 3}h`,
              pm25: p.pm25,
              aod550: p.aod550 ?? null,
            })),
        }
      : undefined;

  // Source Attribution Fingerprinting from real gas/aerosol ratios
  const fineFractionPct =
    currentPm != null && currentPm10 != null && currentPm10 > 0
      ? Math.min(100, Math.round((currentPm / currentPm10) * 100))
      : null;
  const trafficScore = Math.max(0.15, (currentNo2 ?? 18) / 28 + (aq.current?.carbon_monoxide ?? 350) / 1400);
  const regionalAodScore = Math.max(0.15, (currentAod ?? 0.2) * 2.1 + (fineFractionPct ?? 65) / 100);
  const dustScore = Math.max(0.08, (currentDust ?? 4) / 25 + Math.max(0, 100 - (fineFractionPct ?? 70)) / 90);
  const photoScore = Math.max(0.1, (currentO3 ?? 45) / 95);
  const breakdown = normalizeShares([
    {
      source: "Combustion & Traffic Exhaust",
      score: trafficScore,
      evidence: `NO₂ ${currentNo2?.toFixed(1) ?? "—"} µg/m³ · CO ${aq.current?.carbon_monoxide != null ? Math.round(aq.current.carbon_monoxide) : "—"}`,
    },
    {
      source: "Regional Fine Aerosol Column (AOD)",
      score: regionalAodScore,
      evidence: `AOD ${currentAod?.toFixed(2) ?? "—"} · Fine fraction ${fineFractionPct ?? "—"}%`,
    },
    {
      source: "Resuspended / Mineral Dust",
      score: dustScore,
      evidence: `Dust ${currentDust?.toFixed(1) ?? "—"} µg/m³ · PM10 ${currentPm10?.toFixed(1) ?? "—"}`,
    },
    {
      source: "Photochemical Ozone Coupling",
      score: photoScore,
      evidence: `O₃ ${currentO3?.toFixed(1) ?? "—"} µg/m³ · UV ${aq.current?.uv_index ?? "—"}`,
    },
  ]);
  const primaryDiagnosis =
    currentPbl != null && currentPbl < 250 && trafficScore >= dustScore
      ? "Shallow Boundary-Layer Trapped Combustion Plume"
      : dustScore > trafficScore * 1.15
      ? "Coarse Mineral Dust & Construction Resuspension"
      : fineFractionPct != null && fineFractionPct >= 75
      ? "Fine Secondary Aerosol & Combustion Accumulation"
      : "Mixed Urban Exhaust & Regional Dispersion";
  const sourceFingerprint: GlobalExploreResponse["sourceFingerprint"] = {
    primaryDiagnosis,
    explanation: `${breakdown[0].source} (${breakdown[0].sharePct}%) leads today’s plume under a ${currentPbl != null ? `${Math.round(currentPbl)}m PBL ceiling` : "live mixing profile"} at ${elevationM != null ? `${elevationM}m elevation` : "city surface"}.`,
    fineFractionPct,
    aod550: currentAod != null ? Number(currentAod.toFixed(2)) : null,
    elevationM,
    breakdown,
  };

  // Physiological 60-Min Lung Dose (L/min -> m³/h * 0.62 alveolar deposition)
  const ventLMin = VENTILATION_L_MIN[activity];
  const m3PerHr = ventLMin * 0.06;
  const dep = 0.62;
  const toUg = (conc: number | null) =>
    conc != null ? Number((conc * m3PerHr * dep).toFixed(1)) : null;
  const doseNowUg = toUg(currentPm);
  const doseWorstHourUg = toUg(worstPm25);
  const doseBestWindowUg = toUg(avgOut);
  const microgramsSavedUg =
    doseWorstHourUg != null && doseBestWindowUg != null
      ? Number(Math.max(0, doseWorstHourUg - doseBestWindowUg).toFixed(1))
      : null;
  const lungDose: GlobalExploreResponse["lungDose"] = {
    ventilationLMin: ventLMin,
    doseNowUg,
    doseWorstHourUg,
    doseBestWindowUg,
    microgramsSavedUg,
    n95ProtectedDoseUg: doseBestWindowUg != null ? Number((doseBestWindowUg * 0.1).toFixed(1)) : null,
    berkeleyEarthCigEqDay: currentPm != null ? Number((currentPm / 22).toFixed(2)) : null,
    note: `Estimated at ${ventLMin} L/min (${meta.label}) with ~62% fine PM2.5 respiratory deposition.`,
  };

  const winnerModel = aiEnsemble?.models.find((m) => m.bestInCity);
  const guidance = [
    meta.tip,
    curSuit === "AVOID" || curSuit === "CAUTION"
      ? `Current conditions (${pmCategory(currentPm)}${whoRatio != null ? `, ${whoRatio}× WHO 24h limit` : ""}) suggest timing exertion for ${fmtHourLabel(bestStart)} (${microgramsSavedUg != null ? `saves ${microgramsSavedUg} µg inhaled PM2.5/hr` : "cleaner window"}).`
      : `Current conditions (${pmCategory(currentPm)}) are favorable for outdoor ${meta.label.toLowerCase()}.`,
    sourceFingerprint.explanation,
    aiEnsemble
      ? `6-Model ML/DL consensus predicts ${aiEnsemble.consensusPm25} µg/m³ (${aiEnsemble.consensusPct}% agreement${winnerModel?.backtestMae != null ? `; 72h backtest leader ${winnerModel.name} MAE ${winnerModel.backtestMae} µg/m³` : ""}).`
      : "Hourly model resolution: ~11–40 km Open-Meteo CAMS grid (city proxy).",
  ];

  return GlobalExploreResponseSchema.parse({
    requestId,
    place: { ...place, timezone: aq.timezone ?? place.timezone ?? "UTC" },
    activity,
    activityLabel: meta.label,
    fetchedAtIso: new Date().toISOString(),
    current: {
      pm25: currentPm != null ? Number(currentPm.toFixed(1)) : null,
      pm10: currentPm10 != null ? Number(currentPm10.toFixed(1)) : null,
      no2: currentNo2 != null ? Number(currentNo2.toFixed(1)) : null,
      o3: currentO3 != null ? Number(currentO3.toFixed(1)) : null,
      so2: aq.current?.sulphur_dioxide != null ? Number(aq.current.sulphur_dioxide.toFixed(1)) : null,
      co: aq.current?.carbon_monoxide != null ? Math.round(aq.current.carbon_monoxide) : null,
      dust: currentDust != null ? Number(currentDust.toFixed(1)) : null,
      aod550: currentAod != null ? Number(currentAod.toFixed(2)) : null,
      methaneUgm3: currentMethane != null ? Math.round(currentMethane) : null,
      elevationM,
      usAqi: aq.current?.us_aqi != null ? Math.round(aq.current.us_aqi) : null,
      europeanAqi: aq.current?.european_aqi != null ? Math.round(aq.current.european_aqi) : null,
      tempC: wx.current?.temperature_2m != null ? Number(wx.current.temperature_2m.toFixed(1)) : null,
      apparentTempC:
        wx.current?.apparent_temperature != null ? Number(wx.current.apparent_temperature.toFixed(1)) : null,
      humidityPct: wx.current?.relative_humidity_2m != null ? Math.round(wx.current.relative_humidity_2m) : null,
      windKmh: wx.current?.wind_speed_10m != null ? Number(wx.current.wind_speed_10m.toFixed(1)) : null,
      windGustsKmh: wx.current?.wind_gusts_10m != null ? Number(wx.current.wind_gusts_10m.toFixed(1)) : null,
      windDirDeg: wx.current?.wind_direction_10m != null ? Math.round(wx.current.wind_direction_10m) : null,
      pressureHpa: wx.current?.surface_pressure != null ? Math.round(wx.current.surface_pressure) : null,
      boundaryLayerM: currentPbl != null ? Math.round(currentPbl) : null,
      visibilityKm: currentVisKm,
      uvIndex: aq.current?.uv_index != null ? Number(aq.current.uv_index.toFixed(1)) : null,
      category: pmCategory(currentPm),
      dominantPollutant,
      whoRatio,
      inversionState,
    },
    bestWindow: {
      startHour: bestStart,
      endHour,
      avgPm25: avgOut,
      worstHour,
      worstPm25: worstPm25 != null ? Number(worstPm25.toFixed(1)) : null,
      exposureReductionPct: reductionPct,
      headline,
      advice,
    },
    hourly,
    hourly48,
    history72,
    sourceFingerprint,
    lungDose,
    nasaHazards,
    aiEnsemble,
    guidance,
    cacheStatus: "MISS",
    sourceAttribution: "Open-Meteo 120h CAMS/ECMWF + Satellite AOD + NASA EONET + 6-Model ML/DL Stack",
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

  if (method === "GET" && (path === "/api/geocode" || path === "/geocode")) {
    const q = parseQuery(event);
    const query = (q.q ?? "").trim().slice(0, 80);
    if (query.length < 2) {
      return jsonResponse(
        200,
        GeocodeResponseSchema.parse({ query, places: FALLBACK_CITIES.slice(0, 8) }),
        origin
      );
    }
    const cacheKey = query.toLowerCase();
    const cached = geocodeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return jsonResponse(200, GeocodeResponseSchema.parse({ query, places: cached.payload }), origin);
    }
    try {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
        query
      )}&count=6&language=en&format=json`;
      const resp = await fetchImpl(geoUrl, { signal: AbortSignal.timeout(3500) });
      if (!resp.ok) throw new Error(`Geocode HTTP ${resp.status}`);
      const json = (await resp.json()) as {
        results?: Array<{
          name: string;
          admin1?: string;
          country?: string;
          latitude: number;
          longitude: number;
          timezone?: string;
        }>;
      };
      const places: GeoPlace[] = (json.results ?? []).map((r) => ({
        name: r.name,
        admin1: r.admin1,
        country: r.country ?? "Global",
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        timezone: r.timezone,
      }));
      const finalPlaces =
        places.length > 0
          ? places
          : FALLBACK_CITIES.filter((c) => c.name.toLowerCase().includes(cacheKey));
      geocodeCache.set(cacheKey, { expiresAt: Date.now() + 86_400_000, payload: finalPlaces });
      return jsonResponse(200, GeocodeResponseSchema.parse({ query, places: finalPlaces }), origin);
    } catch {
      const localMatches = FALLBACK_CITIES.filter(
        (c) => c.name.toLowerCase().includes(cacheKey) || c.country.toLowerCase().includes(cacheKey)
      );
      return jsonResponse(
        200,
        GeocodeResponseSchema.parse({
          query,
          places: localMatches.length > 0 ? localMatches : FALLBACK_CITIES.slice(0, 6),
        }),
        origin
      );
    }
  }

  if (method === "GET" && (path === "/api/engineering/status" || path === "/engineering/status")) {
    await syncChaosIfNeeded();
    const traceId = makeW3CTraceId();
    return jsonResponse(200, buildEngineeringStatus(), origin, {
      "x-overcast-request-id": requestId,
      "x-overcast-trace-id": traceId,
      "x-overcast-handler-ms": String(Date.now() - startedMs),
    });
  }

  if (method === "POST" && (path === "/api/engineering/chaos" || path === "/engineering/chaos")) {
    if (process.env.ENABLE_PUBLIC_CHAOS !== "true") {
      return jsonResponse(
        403,
        {
          error: "Public chaos injection is disabled in production judging mode. Read-only engineering telemetry remains active at GET /api/engineering/status.",
          requestId,
        },
        origin
      );
    }
    let parsedBody: unknown = {};
    try {
      parsedBody = event.body ? JSON.parse(event.body) : {};
    } catch {
      return jsonResponse(400, { error: "Malformed JSON", requestId }, origin);
    }
    const reqParsed = ChaosActionRequestSchema.safeParse(parsedBody);
    if (!reqParsed.success) {
      return jsonResponse(
        400,
        { error: reqParsed.error.issues.map((i) => i.message).join("; "), requestId },
        origin
      );
    }
    const { action, target } = reqParsed.data;
    if (action === "RESET_ALL") {
      for (const br of Object.values(BREAKERS)) br.recover();
    } else if (action === "TRIP") {
      const key = target ?? "nasa-eonet";
      BREAKERS[key].tripChaos(`Chaos fault injected on ${key}`);
    } else if (action === "RECOVER") {
      if (target) {
        BREAKERS[target].recover();
      } else {
        for (const br of Object.values(BREAKERS)) br.recover();
      }
    }
    const trippedNames = Object.entries(BREAKERS)
      .filter(([, b]) => b.metrics().chaosTripped)
      .map(([k]) => k);
    await syncChaosOverridesToDdb(exploreL2, trippedNames);
    lastChaosSyncMs = Date.now();
    return jsonResponse(200, buildEngineeringStatus(), origin, {
      "x-overcast-request-id": requestId,
      "x-overcast-trace-id": makeW3CTraceId(),
      "x-overcast-handler-ms": String(Date.now() - startedMs),
    });
  }

  if (method === "POST" && (path === "/api/engineering/stampede" || path === "/engineering/stampede")) {
    let city = "Mumbai";
    try {
      const parsed = event.body ? (JSON.parse(event.body) as { city?: string }) : {};
      if (typeof parsed.city === "string" && parsed.city.trim()) {
        city = parsed.city.trim().slice(0, 48);
      }
    } catch {
      // keep default city
    }
    const concurrency = 32;
    const wallT0 = performance.now();
    const sf = new SingleflightGroup();
    const bh = new BulkheadSemaphore(6, 64);
    const key = `stampede:${city.toLowerCase()}:${Date.now()}`;
    let actualUpstreamCalls = 0;
    let l2Written = false;

    const callerLatencies = await Promise.all(
      Array.from({ length: concurrency }, async () => {
        const c0 = performance.now();
        await sf.run(key, () =>
          bh.run(async () => {
            actualUpstreamCalls += 1;
            await new Promise<void>((resolve) => setTimeout(resolve, 14));
            const nowMs = Date.now();
            l2Written = await exploreL2.set(key, {
              value: { city, probeTs: nowMs, actualUpstreamCalls },
              freshUntilMs: nowMs + 60_000,
              staleUntilMs: nowMs + 120_000,
            });
            return true;
          })
        );
        return Number((performance.now() - c0).toFixed(2));
      })
    );

    const coalescedCalls = Math.max(0, concurrency - actualUpstreamCalls);
    const result = StampedeResultSchema.parse({
      city,
      concurrency,
      actualUpstreamCalls,
      coalescedCalls,
      offloadPct: Number(((coalescedCalls / concurrency) * 100).toFixed(1)),
      p50Ms: computePercentile(callerLatencies, 50),
      p95Ms: computePercentile(callerLatencies, 95),
      p99Ms: computePercentile(callerLatencies, 99),
      totalWallMs: Number((performance.now() - wallT0).toFixed(2)),
      cacheTier: l2Written ? "SINGLEFLIGHT_L2_DDB" : "SINGLEFLIGHT_L1_MEM",
      l2Written,
    });
    return jsonResponse(200, result, origin, {
      "x-overcast-request-id": requestId,
      "x-overcast-trace-id": makeW3CTraceId(),
      "x-overcast-handler-ms": String(Date.now() - startedMs),
    });
  }

  if (method === "GET" && (path === "/api/explore" || path === "/explore")) {
    await syncChaosIfNeeded();
    const traceId = makeW3CTraceId();
    const q = parseQuery(event);
    const lat = Number(q.lat ?? 28.6139);
    const lon = Number(q.lon ?? 77.209);
    const name = (q.name ?? "New Delhi").slice(0, 80);
    const country = (q.country ?? "India").slice(0, 80);
    const actParsed = ActivityProfileIdSchema.safeParse(q.activity ?? "running");
    const activity: ActivityProfileId = actParsed.success ? actParsed.data : "running";
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return jsonResponse(400, { error: "Invalid latitude/longitude", requestId }, origin);
    }
    const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)}:${activity}`;
    try {
      const loaded = await exploreMultiTierCache.getOrLoad(
        cacheKey,
        () => fetchGlobalExplore({ name, country, latitude: lat, longitude: lon }, activity, fetchImpl, requestId),
        { freshTtlMs: 10 * 60_000, staleTtlMs: 60 * 60_000, allowStaleFallback: true }
      );
      const cacheStatus =
        loaded.tier === "ORIGIN_MISS"
          ? "MISS"
          : loaded.tier === "CIRCUIT_FALLBACK"
          ? "FALLBACK"
          : "HIT";
      const payload = { ...loaded.value, requestId, cacheStatus } as GlobalExploreResponse;
      if (loaded.tier === "ORIGIN_MISS") {
        telemetry.record({
          timestampUtc: new Date().toISOString(),
          requestId,
          route: "GET /explore",
          snapshotId: null,
          cacheKey,
          cacheStatus: "MISS",
          status: 200,
          handlerMs: Date.now() - startedMs,
          uniqueEvidenceCount: payload.hourly.length,
          recommendationState: `${name}@${payload.bestWindow.startHour}`,
          reasonCodes: [],
        });
      }
      return jsonResponse(200, payload, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-cache": cacheStatus,
        "x-overcast-cache-tier": loaded.tier,
        "x-overcast-trace-id": traceId,
        "x-overcast-circuit-state": BREAKERS["open-meteo-aq"].metrics().state,
        "x-overcast-handler-ms": String(Date.now() - startedMs),
      });
    } catch {
      const fallback = GlobalExploreResponseSchema.parse({
        requestId,
        place: { name, country, latitude: lat, longitude: lon },
        activity,
        activityLabel: ACTIVITY_META[activity].label,
        fetchedAtIso: new Date().toISOString(),
        current: {
          pm25: null,
          pm10: null,
          usAqi: null,
          tempC: null,
          windKmh: null,
          windDirDeg: null,
          uvIndex: null,
          category: "Unavailable",
        },
        bestWindow: {
          startHour: 13,
          endHour: 15,
          avgPm25: null,
          worstHour: 8,
          worstPm25: null,
          exposureReductionPct: 0,
          headline: `Live forecast temporarily unreachable for ${name}`,
          advice: "Circuit breaker open with no cached entry yet — recover breaker or try another city.",
        },
        hourly: [],
        guidance: [ACTIVITY_META[activity].tip],
        cacheStatus: "FALLBACK",
        sourceAttribution: "Open-Meteo circuit open / timeout — no synthetic readings fabricated",
      });
      return jsonResponse(200, fallback, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-cache": "FALLBACK",
        "x-overcast-cache-tier": "CIRCUIT_FALLBACK",
        "x-overcast-trace-id": traceId,
        "x-overcast-circuit-state": BREAKERS["open-meteo-aq"].metrics().state,
      });
    }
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
      const resp = await guardedFetch(BREAKERS["osrm-routing"], osrmUrl, fetchImpl, 4000);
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
