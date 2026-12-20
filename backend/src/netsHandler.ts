import { createHmac, timingSafeEqual } from "node:crypto";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { DynamoDBClient, GetItemCommand, PutItemCommand, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import {
  CancelNetsPlanRequestSchema,
  CreateNetsPlanRequestSchema,
  type CreateNetsPlanResponse,
  type NetsForecastResponse,
  type NetsPlanViewResponse,
} from "@overcast-xi/shared";
import { evaluateDisplayPracticePlan } from "./cedarGuard.js";
import {
  NETS_FORECAST_SOURCE,
  NETS_RESOLUTION_NOTE,
  PITAMPURA_LAT,
  PITAMPURA_LON,
  PITAMPURA_VENUE_NAME,
  STALE_THRESHOLD_MINUTES,
  buildEligibleSlots,
  buildNetsCedarContext,
  deriveNetsPlanDecision,
  evaluateForecastFreshness,
  formatSlotLabelIst,
  isEligibleFutureSlot,
  sanitizePm25,
  scheduledAtIstIso,
  slotKeyOf,
  slotStartEpochMs,
} from "./netsDecision.js";

const REGION = process.env.AWS_REGION ?? "ap-southeast-2";
const TABLE_NAME = process.env.SWARM_ACTIVITY_TABLE ?? "";
const SECRET_ARN = process.env.AUDIT_SIGNING_SECRET_ARN ?? "";
const FORECAST_PK = "NETS_FORECAST#DELHI";

const NO_STORE_HEADERS = {
  "content-type": "application/json",
  "cache-control": "no-store, max-age=0",
  "access-control-allow-origin": process.env.ALLOWED_ORIGINS ?? "*",
  "access-control-allow-headers": "content-type,authorization,x-captain-token",
  "access-control-allow-methods": "GET,POST,OPTIONS",
};

export interface StoredNetsForecast {
  fetchedAtEpoch: number;
  slots: Record<string, number>;
  source: string;
}

export interface StoredNetsPlan {
  planId: string;
  clientRequestId: string;
  venueId: "pitampura";
  dateIst: string;
  slotHour: 11 | 13;
  teamLimitUgm3: number;
  status: "OPEN" | "CALLED_OFF";
  revision: number;
  createdAtEpoch: number;
  cancelledAtIso?: string | null;
  expiresAt: number;
}

export interface NetsStoreAdapter {
  getForecast(): Promise<StoredNetsForecast | null>;
  saveForecast(forecast: StoredNetsForecast): Promise<void>;
  getPlan(planId: string): Promise<StoredNetsPlan | null>;
  putPlanIfAbsent(plan: StoredNetsPlan): Promise<"CREATED" | "EXISTS">;
  cancelPlanIfOpen(
    planId: string,
    expectedRevision: number,
    cancelledAtIso: string
  ): Promise<StoredNetsPlan | "CONFLICT" | "NOT_FOUND">;
  getSigningSecret(): Promise<string>;
}

const localPlans = new Map<string, StoredNetsPlan>();
let localForecast: StoredNetsForecast | null = null;

let ddbClient: DynamoDBClient | null = null;
let smClient: SecretsManagerClient | null = null;
let secretCache: { ts: number; value: string } | null = null;
let inFlightForecast: Promise<StoredNetsForecast | null> | null = null;

function getDdb() {
  return (ddbClient ??= new DynamoDBClient({ region: REGION }));
}
function getSm() {
  return (smClient ??= new SecretsManagerClient({ region: REGION }));
}

export class SigningSecretUnavailableError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "SigningSecretUnavailableError";
  }
}

async function fetchLiveSigningSecret(): Promise<string> {
  if (secretCache && Date.now() - secretCache.ts < 300_000) {
    return secretCache.value;
  }
  if (!SECRET_ARN) {
    if (TABLE_NAME) {
      throw new SigningSecretUnavailableError(
        "AUDIT_SIGNING_SECRET_ARN is required when running against AWS DynamoDB."
      );
    }
    return "overcast-xi-local-dev-nets-secret";
  }
  const res = await getSm().send(new GetSecretValueCommand({ SecretId: SECRET_ARN }));
  if (!res.SecretString) {
    throw new SigningSecretUnavailableError("Signing secret returned empty value.");
  }
  secretCache = { ts: Date.now(), value: res.SecretString };
  return res.SecretString;
}

export function createDefaultNetsStore(): NetsStoreAdapter {
  if (!TABLE_NAME) {
    return {
      async getForecast() {
        return localForecast;
      },
      async saveForecast(f) {
        localForecast = f;
      },
      async getPlan(planId) {
        return localPlans.get(planId) ?? null;
      },
      async putPlanIfAbsent(plan) {
        if (localPlans.has(plan.planId)) return "EXISTS";
        localPlans.set(plan.planId, { ...plan });
        return "CREATED";
      },
      async cancelPlanIfOpen(planId, expectedRevision, cancelledAtIso) {
        const cur = localPlans.get(planId);
        if (!cur) return "NOT_FOUND";
        if (cur.status !== "OPEN" || cur.revision !== expectedRevision) return "CONFLICT";
        const updated: StoredNetsPlan = {
          ...cur,
          status: "CALLED_OFF",
          revision: cur.revision + 1,
          cancelledAtIso,
        };
        localPlans.set(planId, updated);
        return updated;
      },
      async getSigningSecret() {
        return fetchLiveSigningSecret();
      },
    };
  }

  return {
    async getForecast() {
      const res = await getDdb().send(
        new GetItemCommand({
          TableName: TABLE_NAME,
          Key: { pk: { S: FORECAST_PK } },
          ConsistentRead: true,
        })
      );
      const raw = res.Item?.stateJson?.S;
      if (!raw) return null;
      try {
        return JSON.parse(raw) as StoredNetsForecast;
      } catch {
        return null;
      }
    },
    async saveForecast(f) {
      const ttl = Math.floor(Date.now() / 1000) + 3 * 24 * 60 * 60;
      await getDdb().send(
        new PutItemCommand({
          TableName: TABLE_NAME,
          Item: {
            pk: { S: FORECAST_PK },
            updatedAt: { S: new Date().toISOString() },
            stateJson: { S: JSON.stringify(f) },
            expiresAt: { N: String(ttl) },
          },
        })
      );
    },
    async getPlan(planId) {
      const res = await getDdb().send(
        new GetItemCommand({
          TableName: TABLE_NAME,
          Key: { pk: { S: `NETS_PLAN#${planId}` } },
          ConsistentRead: true,
        })
      );
      if (!res.Item?.planId?.S) return null;
      return {
        planId: res.Item.planId.S,
        clientRequestId: res.Item.clientRequestId?.S ?? "",
        venueId: "pitampura",
        dateIst: res.Item.dateIst?.S ?? "",
        slotHour: (Number(res.Item.slotHour?.N ?? 11) === 13 ? 13 : 11) as 11 | 13,
        teamLimitUgm3: Number(res.Item.teamLimitUgm3?.N ?? 0),
        status: res.Item.status?.S === "CALLED_OFF" ? "CALLED_OFF" : "OPEN",
        revision: Number(res.Item.revision?.N ?? 1),
        createdAtEpoch: Number(res.Item.createdAtEpoch?.N ?? 0),
        cancelledAtIso: res.Item.cancelledAtIso?.S ?? null,
        expiresAt: Number(res.Item.expiresAt?.N ?? 0),
      };
    },
    async putPlanIfAbsent(plan) {
      try {
        await getDdb().send(
          new PutItemCommand({
            TableName: TABLE_NAME,
            ConditionExpression: "attribute_not_exists(pk)",
            Item: {
              pk: { S: `NETS_PLAN#${plan.planId}` },
              planId: { S: plan.planId },
              clientRequestId: { S: plan.clientRequestId },
              venueId: { S: plan.venueId },
              dateIst: { S: plan.dateIst },
              slotHour: { N: String(plan.slotHour) },
              teamLimitUgm3: { N: String(plan.teamLimitUgm3) },
              status: { S: plan.status },
              revision: { N: String(plan.revision) },
              createdAtEpoch: { N: String(plan.createdAtEpoch) },
              expiresAt: { N: String(plan.expiresAt) },
            },
          })
        );
        return "CREATED";
      } catch (err) {
        if ((err as { name?: string })?.name === "ConditionalCheckFailedException") {
          return "EXISTS";
        }
        throw err;
      }
    },
    async cancelPlanIfOpen(planId, expectedRevision, cancelledAtIso) {
      try {
        const res = await getDdb().send(
          new UpdateItemCommand({
            TableName: TABLE_NAME,
            Key: { pk: { S: `NETS_PLAN#${planId}` } },
            ConditionExpression: "attribute_exists(pk) AND #st = :open AND revision = :rev",
            UpdateExpression: "SET #st = :cancelled, revision = :nextRev, cancelledAtIso = :ts",
            ExpressionAttributeNames: { "#st": "status" },
            ExpressionAttributeValues: {
              ":open": { S: "OPEN" },
              ":cancelled": { S: "CALLED_OFF" },
              ":rev": { N: String(expectedRevision) },
              ":nextRev": { N: String(expectedRevision + 1) },
              ":ts": { S: cancelledAtIso },
            },
            ReturnValues: "ALL_NEW",
          })
        );
        const item = res.Attributes;
        if (!item?.planId?.S) return "NOT_FOUND";
        return {
          planId: item.planId.S,
          clientRequestId: item.clientRequestId?.S ?? "",
          venueId: "pitampura",
          dateIst: item.dateIst?.S ?? "",
          slotHour: (Number(item.slotHour?.N ?? 11) === 13 ? 13 : 11) as 11 | 13,
          teamLimitUgm3: Number(item.teamLimitUgm3?.N ?? 0),
          status: "CALLED_OFF",
          revision: Number(item.revision?.N ?? expectedRevision + 1),
          createdAtEpoch: Number(item.createdAtEpoch?.N ?? 0),
          cancelledAtIso: item.cancelledAtIso?.S ?? cancelledAtIso,
          expiresAt: Number(item.expiresAt?.N ?? 0),
        };
      } catch (err) {
        if ((err as { name?: string })?.name === "ConditionalCheckFailedException") {
          return "CONFLICT";
        }
        throw err;
      }
    },
    async getSigningSecret() {
      return fetchLiveSigningSecret();
    },
  };
}

export function derivePlanId(secret: string, clientRequestId: string): string {
  return createHmac("sha256", secret)
    .update(`nets-plan-id:v1:${clientRequestId}`)
    .digest("hex")
    .slice(0, 24);
}

export function deriveCancelToken(secret: string, planId: string): string {
  return createHmac("sha256", secret)
    .update(`nets-cancel:v1:${planId}`)
    .digest("base64url");
}

export function verifyCancelToken(secret: string, planId: string, provided: string): boolean {
  const expected = Buffer.from(deriveCancelToken(secret, planId));
  const actual = Buffer.from(provided);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

async function fetchOpenMeteoForecastOnce(): Promise<StoredNetsForecast> {
  const url =
    `https://air-quality-api.open-meteo.com/v1/air-quality` +
    `?latitude=${PITAMPURA_LAT}&longitude=${PITAMPURA_LON}&hourly=pm2_5&forecast_days=2&timezone=Asia%2FKolkata`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) {
      throw new Error(`Open-Meteo HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as {
      hourly?: { time?: string[]; pm2_5?: Array<number | null> };
    };
    const times = json.hourly?.time ?? [];
    const values = json.hourly?.pm2_5 ?? [];
    const slots: Record<string, number> = {};
    for (let i = 0; i < Math.min(times.length, values.length); i++) {
      const t = times[i];
      if (!t || (!t.endsWith("T11:00") && !t.endsWith("T13:00"))) continue;
      const clean = sanitizePm25(values[i]);
      if (clean !== null) {
        slots[t] = clean;
      }
    }
    return {
      fetchedAtEpoch: Math.floor(Date.now() / 1000),
      slots,
      source: NETS_FORECAST_SOURCE,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function refreshNetsForecast(
  store: NetsStoreAdapter = createDefaultNetsStore(),
  fetcher: () => Promise<StoredNetsForecast> = fetchOpenMeteoForecastOnce
): Promise<{ ok: boolean; forecast: StoredNetsForecast | null; error?: string }> {
  if (!inFlightForecast) {
    inFlightForecast = (async () => {
      try {
        const fresh = await fetcher();
        await store.saveForecast(fresh);
        return fresh;
      } catch {
        // One bounded retry
        const retry = await fetcher();
        await store.saveForecast(retry);
        return retry;
      }
    })().finally(() => {
      inFlightForecast = null;
    });
  }
  try {
    const forecast = await inFlightForecast;
    return { ok: true, forecast };
  } catch (err) {
    const existing = await store.getForecast().catch(() => null);
    return {
      ok: false,
      forecast: existing,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function respond(statusCode: number, body: unknown): APIGatewayProxyResultV2 {
  return { statusCode, headers: NO_STORE_HEADERS, body: JSON.stringify(body) };
}

export async function evaluatePlanView(
  plan: StoredNetsPlan,
  forecast: StoredNetsForecast | null,
  nowMs: number = Date.now(),
  policyEvaluator = evaluateDisplayPracticePlan
): Promise<NetsPlanViewResponse> {
  const key = slotKeyOf(plan.dateIst, plan.slotHour);
  const rawForecastVal = forecast?.slots?.[key] ?? null;
  const ctx = buildNetsCedarContext({
    planStatus: plan.status,
    dateIst: plan.dateIst,
    slotHour: plan.slotHour,
    teamLimitUgm3: plan.teamLimitUgm3,
    forecastPm25Raw: rawForecastVal,
    fetchedAtEpochSec: forecast?.fetchedAtEpoch ?? null,
    nowMs,
  });

  const cedar = await policyEvaluator({
    planId: plan.planId,
    planOpen: ctx.planOpen,
    slotInFuture: ctx.slotInFuture,
    forecastPresent: ctx.forecastPresent,
    forecastFresh: ctx.forecastFresh,
    forecastDeciUgM3: ctx.forecastDeciUgM3,
    teamLimitDeciUgM3: ctx.teamLimitDeciUgM3,
  });

  const derived = deriveNetsPlanDecision(ctx, cedar);
  return {
    planId: plan.planId,
    sharePath: `/nets/${plan.planId}`,
    venueId: "pitampura",
    venueName: PITAMPURA_VENUE_NAME,
    dateIst: plan.dateIst,
    slotHour: plan.slotHour,
    scheduledAtIst: scheduledAtIstIso(plan.dateIst, plan.slotHour),
    labelIst: formatSlotLabelIst(plan.dateIst, plan.slotHour),
    teamLimitUgm3: plan.teamLimitUgm3,
    forecastPm25: ctx.forecastPm25,
    source: forecast?.source ?? NETS_FORECAST_SOURCE,
    resolutionNote: NETS_RESOLUTION_NOTE,
    forecastFetchedAtIso: forecast?.fetchedAtEpoch
      ? new Date(forecast.fetchedAtEpoch * 1000).toISOString()
      : null,
    forecastFresh: ctx.forecastFresh,
    verifiedAtIso: new Date(nowMs).toISOString(),
    state: derived.state,
    reason: derived.reason,
    reasonText: derived.reasonText,
    revision: plan.revision,
    cedarDecision: cedar.decision,
    cedarEngine: cedar.engine,
    cedarPolicyStoreId: cedar.policyStoreId,
    cedarDeterminingPolicies: cedar.determiningPolicies,
    cedarLatencyMs: cedar.latencyMs,
    cancelledAtIso: plan.cancelledAtIso ?? null,
  };
}

export async function handleNetsEvent(
  event: APIGatewayProxyEventV2,
  deps?: {
    store?: NetsStoreAdapter;
    fetcher?: () => Promise<StoredNetsForecast>;
    nowMs?: () => number;
    policyEvaluator?: typeof evaluateDisplayPracticePlan;
  }
): Promise<APIGatewayProxyResultV2> {
  const method = event.requestContext?.http?.method ?? "GET";
  const path = event.rawPath ?? "";
  if (method === "OPTIONS") return respond(200, { ok: true });

  const store = deps?.store ?? createDefaultNetsStore();
  const nowMs = deps?.nowMs?.() ?? Date.now();
  const policyEvaluator = deps?.policyEvaluator ?? evaluateDisplayPracticePlan;

  // GET /api/nets/forecast
  if (method === "GET" && (path === "/api/nets/forecast" || path === "/nets/forecast")) {
    let forecast = await store.getForecast();
    const check = evaluateForecastFreshness(forecast?.fetchedAtEpoch ?? null, nowMs);
    if (!forecast || !check.fresh) {
      const refreshed = await refreshNetsForecast(store, deps?.fetcher);
      if (refreshed.forecast) forecast = refreshed.forecast;
    }
    const finalFresh = evaluateForecastFreshness(forecast?.fetchedAtEpoch ?? null, nowMs);
    const payload: NetsForecastResponse = {
      venueId: "pitampura",
      venueName: PITAMPURA_VENUE_NAME,
      source: forecast?.source ?? NETS_FORECAST_SOURCE,
      resolutionNote: NETS_RESOLUTION_NOTE,
      fetchedAtIso: forecast?.fetchedAtEpoch
        ? new Date(forecast.fetchedAtEpoch * 1000).toISOString()
        : null,
      fresh: finalFresh.fresh,
      ageMinutes: finalFresh.ageMinutes,
      staleThresholdMinutes: STALE_THRESHOLD_MINUTES,
      slots: buildEligibleSlots(forecast?.slots ?? {}, nowMs),
    };
    return respond(200, payload);
  }

  // POST /api/nets
  if (method === "POST" && (path === "/api/nets" || path === "/nets")) {
    let parsed;
    try {
      parsed = CreateNetsPlanRequestSchema.parse(JSON.parse(event.body ?? "{}"));
    } catch (err) {
      return respond(400, { error: "Invalid practice plan payload", detail: String(err) });
    }
    if (!isEligibleFutureSlot(parsed.dateIst, parsed.slotHour, nowMs)) {
      return respond(400, {
        error: "Selected practice hour is not an eligible future 11:00 or 13:00 IST slot (today/tomorrow).",
      });
    }

    let secret: string;
    try {
      secret = await store.getSigningSecret();
    } catch (err) {
      return respond(503, { error: err instanceof Error ? err.message : "Signing secret unavailable" });
    }

    const planId = derivePlanId(secret, parsed.clientRequestId);
    const startEpochSec = Math.floor(slotStartEpochMs(parsed.dateIst, parsed.slotHour) / 1000);
    const candidate: StoredNetsPlan = {
      planId,
      clientRequestId: parsed.clientRequestId,
      venueId: "pitampura",
      dateIst: parsed.dateIst,
      slotHour: parsed.slotHour,
      teamLimitUgm3: Math.round(parsed.teamLimitUgm3 * 10) / 10,
      status: "OPEN",
      revision: 1,
      createdAtEpoch: Math.floor(nowMs / 1000),
      expiresAt: startEpochSec + 24 * 60 * 60,
    };

    const writeResult = await store.putPlanIfAbsent(candidate);
    let stored = candidate;
    if (writeResult === "EXISTS") {
      const existing = await store.getPlan(planId);
      if (!existing) {
        return respond(500, { error: "Plan conflict encountered while loading existing record" });
      }
      if (
        existing.dateIst !== candidate.dateIst ||
        existing.slotHour !== candidate.slotHour ||
        Math.round(existing.teamLimitUgm3 * 10) !== Math.round(candidate.teamLimitUgm3 * 10)
      ) {
        return respond(409, {
          error: "clientRequestId already used with different practice plan parameters",
        });
      }
      stored = existing;
    }

    let forecast = await store.getForecast();
    const check = evaluateForecastFreshness(forecast?.fetchedAtEpoch ?? null, nowMs);
    if (!forecast || !check.fresh) {
      const refreshed = await refreshNetsForecast(store, deps?.fetcher);
      if (refreshed.forecast) forecast = refreshed.forecast;
    }

    const view = await evaluatePlanView(stored, forecast, nowMs, policyEvaluator);
    const responseBody: CreateNetsPlanResponse = {
      ...view,
      cancelToken: deriveCancelToken(secret, stored.planId),
    };
    return respond(writeResult === "CREATED" ? 201 : 200, responseBody);
  }

  // POST /api/nets/{id}/cancel
  const cancelMatch = path.match(/^\/(?:api\/)?nets\/([a-f0-9]{16,40})\/cancel$/);
  if (method === "POST" && cancelMatch) {
    const planId = cancelMatch[1];
    let parsed;
    try {
      parsed = CancelNetsPlanRequestSchema.parse(JSON.parse(event.body ?? "{}"));
    } catch (err) {
      return respond(400, { error: "Invalid cancellation payload", detail: String(err) });
    }

    let secret: string;
    try {
      secret = await store.getSigningSecret();
    } catch (err) {
      return respond(503, { error: err instanceof Error ? err.message : "Signing secret unavailable" });
    }

    if (!verifyCancelToken(secret, planId, parsed.cancelToken)) {
      return respond(403, { error: "Invalid captain cancellation token" });
    }

    const existing = await store.getPlan(planId);
    if (!existing) {
      return respond(404, { error: "Practice plan not found" });
    }

    let finalPlan = existing;
    if (existing.status === "OPEN") {
      const expectedRev = parsed.expectedRevision ?? existing.revision;
      const updated = await store.cancelPlanIfOpen(
        planId,
        expectedRev,
        new Date(nowMs).toISOString()
      );
      if (updated === "NOT_FOUND") {
        return respond(404, { error: "Practice plan not found" });
      }
      if (updated === "CONFLICT") {
        const latest = await store.getPlan(planId);
        if (latest?.status === "CALLED_OFF") {
          finalPlan = latest;
        } else {
          return respond(409, { error: "Stale revision; refresh plan state before cancelling" });
        }
      } else {
        finalPlan = updated;
      }
    }

    const forecast = await store.getForecast();
    const view = await evaluatePlanView(finalPlan, forecast, nowMs, policyEvaluator);
    return respond(200, view);
  }

  // GET /api/nets/{id}
  const getMatch = path.match(/^\/(?:api\/)?nets\/([a-f0-9]{16,40})$/);
  if (method === "GET" && getMatch) {
    const planId = getMatch[1];
    const plan = await store.getPlan(planId);
    if (!plan) {
      return respond(404, { error: "Practice plan not found" });
    }
    const forecast = await store.getForecast();
    const view = await evaluatePlanView(plan, forecast, nowMs, policyEvaluator);
    return respond(200, view);
  }

  return respond(404, { error: `Unknown nets route: ${method} ${path}` });
}
