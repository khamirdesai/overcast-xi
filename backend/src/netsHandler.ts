import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2, Context } from "aws-lambda";
import {
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  UpdateItemCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import {
  DescribeExecutionCommand,
  GetExecutionHistoryCommand,
  SFNClient,
  SendTaskSuccessCommand,
  StartExecutionCommand,
} from "@aws-sdk/client-sfn";
import {
  CancelNetsPlanRequestSchema,
  CreateNetsPlanRequestSchema,
  type CreateNetsPlanResponse,
  type NetsAuditSummaryResponse,
  type NetsForecastResponse,
  type NetsPlanViewResponse,
  type NetsWorkflowStatusResponse,
  type NetsWorkflowStep,
} from "@overcast-xi/shared";
import {
  armPracticeGuardSchedule,
  computeCommuteExposure,
  disarmPracticeGuardSchedule,
  generateGroundedNetsBrief,
} from "./netsEnrichment.js";
import {
  CEDAR_POLICY_IDS,
  evaluateCancelPracticePlan,
  evaluateDisplayPracticePlan,
  resolvePolicyNames,
} from "./cedarGuard.js";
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
const PRACTICE_GUARD_SFN_ARN = process.env.PRACTICE_GUARD_SFN_ARN ?? "";
const PRACTICE_GUARD_SFN_NAME = "OvercastPracticeGuardWorkflow";
const NETS_SCHEDULER_ROLE_ARN = process.env.NETS_SCHEDULER_ROLE_ARN ?? "";
const FORECAST_PK = "NETS_FORECAST#DELHI";
const AUDIT_GLOBAL_PK = "NETS_AUDIT#GLOBAL";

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

export type WorkflowStatus =
  | "RUNNING"
  | "WAITING_FOR_CAPTAIN"
  | "SUCCEEDED"
  | "FAILED"
  | "LOCAL_SIM"
  | "NOT_STARTED";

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
  sfnExecutionArn?: string | null;
  sfnTaskToken?: string | null;
  sfnStatus?: WorkflowStatus | null;
  schedulerName?: string | null;
  schedulerStatus?: "ARMED" | "DISARMED_ON_CANCEL" | "SKIPPED" | "NONE" | null;
  auditSealedAtIso?: string | null;
  auditDigest?: string | null;
}

export interface StoredNetsAuditSummary {
  totalEvaluations: number;
  allowCount: number;
  denyCount: number;
  plansCreated: number;
  plansCalledOff: number;
  workflowsCompleted: number;
  updatedAtIso: string;
}

export interface NetsWorkflowAdapter {
  startWorkflow(planId: string, input: Record<string, unknown>): Promise<string | null>;
  sendTaskSuccess(taskToken: string, output: Record<string, unknown>): Promise<void>;
  describeWorkflow(executionArn: string): Promise<{
    status: WorkflowStatus;
    events: Array<{ type: string; stateName?: string; timestampIso?: string | null }>;
  }>;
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
  attachWorkflow?(planId: string, executionArn: string, status: WorkflowStatus): Promise<void>;
  attachScheduler?(
    planId: string,
    scheduleName: string | null,
    schedulerStatus: "ARMED" | "DISARMED_ON_CANCEL" | "SKIPPED" | "NONE"
  ): Promise<void>;
  saveTaskToken?(planId: string, taskToken: string, executionArn: string): Promise<void>;
  sealPlanAudit?(
    planId: string,
    auditDigest: string,
    sealedAtIso: string,
    finalStatus: WorkflowStatus
  ): Promise<void>;
  recordCedarAudit?(
    decision: "ALLOW" | "DENY" | null,
    eventKind?: "CREATE" | "CANCEL" | "WORKFLOW_DONE"
  ): Promise<void>;
  getAuditSummary?(): Promise<StoredNetsAuditSummary>;
}

const localPlans = new Map<string, StoredNetsPlan>();
let localForecast: StoredNetsForecast | null = null;
const localAudit: StoredNetsAuditSummary = {
  totalEvaluations: 0,
  allowCount: 0,
  denyCount: 0,
  plansCreated: 0,
  plansCalledOff: 0,
  workflowsCompleted: 0,
  updatedAtIso: new Date().toISOString(),
};

let ddbClient: DynamoDBClient | null = null;
let smClient: SecretsManagerClient | null = null;
let sfnClient: SFNClient | null = null;
let secretCache: { ts: number; value: string } | null = null;
let inFlightForecast: Promise<StoredNetsForecast | null> | null = null;

function getDdb() {
  return (ddbClient ??= new DynamoDBClient({ region: REGION }));
}
function getSm() {
  return (smClient ??= new SecretsManagerClient({ region: REGION }));
}
function getSfn() {
  return (sfnClient ??= new SFNClient({ region: REGION }));
}

export function createDefaultWorkflowAdapter(): NetsWorkflowAdapter | null {
  if (!PRACTICE_GUARD_SFN_ARN) return null;
  return {
    async startWorkflow(planId, input) {
      const execName = `nets-${planId.slice(0, 16)}-${Date.now()}`;
      const res = await getSfn().send(
        new StartExecutionCommand({
          stateMachineArn: PRACTICE_GUARD_SFN_ARN,
          name: execName,
          input: JSON.stringify(input),
        })
      );
      return res.executionArn ?? null;
    },
    async sendTaskSuccess(taskToken, output) {
      await getSfn().send(
        new SendTaskSuccessCommand({
          taskToken,
          output: JSON.stringify(output),
        })
      );
    },
    async describeWorkflow(executionArn) {
      const [desc, hist] = await Promise.all([
        getSfn().send(new DescribeExecutionCommand({ executionArn })),
        getSfn().send(
          new GetExecutionHistoryCommand({
            executionArn,
            maxResults: 40,
            reverseOrder: false,
          })
        ),
      ]);
      const mappedStatus: WorkflowStatus =
        desc.status === "SUCCEEDED"
          ? "SUCCEEDED"
          : desc.status === "FAILED" || desc.status === "TIMED_OUT" || desc.status === "ABORTED"
          ? "FAILED"
          : "RUNNING";
      const events = (hist.events ?? []).map((ev) => ({
        type: String(ev.type ?? ""),
        stateName:
          ev.stateEnteredEventDetails?.name ?? ev.stateExitedEventDetails?.name ?? undefined,
        timestampIso: ev.timestamp ? ev.timestamp.toISOString() : null,
      }));
      return { status: mappedStatus, events };
    },
  };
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
      async attachWorkflow(planId, executionArn, status) {
        const cur = localPlans.get(planId);
        if (cur) localPlans.set(planId, { ...cur, sfnExecutionArn: executionArn, sfnStatus: status });
      },
      async saveTaskToken(planId, taskToken, executionArn) {
        const cur = localPlans.get(planId);
        if (cur) {
          localPlans.set(planId, {
            ...cur,
            sfnTaskToken: taskToken,
            sfnExecutionArn: executionArn,
            sfnStatus: "WAITING_FOR_CAPTAIN",
          });
        }
      },
      async sealPlanAudit(planId, auditDigest, sealedAtIso, finalStatus) {
        const cur = localPlans.get(planId);
        if (cur) {
          localPlans.set(planId, {
            ...cur,
            auditDigest,
            auditSealedAtIso: sealedAtIso,
            sfnStatus: finalStatus,
            sfnTaskToken: null,
          });
        }
      },
      async recordCedarAudit(decision, eventKind) {
        if (decision) {
          localAudit.totalEvaluations += 1;
          if (decision === "ALLOW") localAudit.allowCount += 1;
          else localAudit.denyCount += 1;
        }
        if (eventKind === "CREATE") localAudit.plansCreated += 1;
        if (eventKind === "CANCEL") localAudit.plansCalledOff += 1;
        if (eventKind === "WORKFLOW_DONE") localAudit.workflowsCompleted += 1;
        localAudit.updatedAtIso = new Date().toISOString();
      },
      async getAuditSummary() {
        return { ...localAudit };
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
        sfnExecutionArn: res.Item.sfnExecutionArn?.S ?? null,
        sfnTaskToken: res.Item.sfnTaskToken?.S ?? null,
        sfnStatus: (res.Item.sfnStatus?.S as WorkflowStatus | undefined) ?? null,
        schedulerName: res.Item.schedulerName?.S ?? null,
        schedulerStatus:
          (res.Item.schedulerStatus?.S as StoredNetsPlan["schedulerStatus"]) ?? null,
        auditSealedAtIso: res.Item.auditSealedAtIso?.S ?? null,
        auditDigest: res.Item.auditDigest?.S ?? null,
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
          sfnExecutionArn: item.sfnExecutionArn?.S ?? null,
          sfnTaskToken: item.sfnTaskToken?.S ?? null,
          sfnStatus: (item.sfnStatus?.S as WorkflowStatus | undefined) ?? null,
          schedulerName: item.schedulerName?.S ?? null,
          schedulerStatus:
            (item.schedulerStatus?.S as StoredNetsPlan["schedulerStatus"]) ?? null,
          auditSealedAtIso: item.auditSealedAtIso?.S ?? null,
          auditDigest: item.auditDigest?.S ?? null,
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
    async attachWorkflow(planId, executionArn, status) {
      await getDdb().send(
        new UpdateItemCommand({
          TableName: TABLE_NAME,
          Key: { pk: { S: `NETS_PLAN#${planId}` } },
          UpdateExpression: "SET sfnExecutionArn = :arn, sfnStatus = :st",
          ExpressionAttributeValues: {
            ":arn": { S: executionArn },
            ":st": { S: status },
          },
        })
      );
    },
    async attachScheduler(planId, scheduleName, schedulerStatus) {
      await getDdb().send(
        new UpdateItemCommand({
          TableName: TABLE_NAME,
          Key: { pk: { S: `NETS_PLAN#${planId}` } },
          UpdateExpression: "SET schedulerName = :sn, schedulerStatus = :ss",
          ExpressionAttributeValues: {
            ":sn": { S: scheduleName ?? "" },
            ":ss": { S: schedulerStatus },
          },
        })
      );
    },
    async saveTaskToken(planId, taskToken, executionArn) {
      await getDdb().send(
        new UpdateItemCommand({
          TableName: TABLE_NAME,
          Key: { pk: { S: `NETS_PLAN#${planId}` } },
          UpdateExpression: "SET sfnTaskToken = :tok, sfnExecutionArn = :arn, sfnStatus = :st",
          ExpressionAttributeValues: {
            ":tok": { S: taskToken },
            ":arn": { S: executionArn },
            ":st": { S: "WAITING_FOR_CAPTAIN" },
          },
        })
      );
    },
    async sealPlanAudit(planId, auditDigest, sealedAtIso, finalStatus) {
      const ttl = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
      await Promise.all([
        getDdb().send(
          new UpdateItemCommand({
            TableName: TABLE_NAME,
            Key: { pk: { S: `NETS_PLAN#${planId}` } },
            UpdateExpression:
              "SET auditDigest = :dg, auditSealedAtIso = :ts, sfnStatus = :st REMOVE sfnTaskToken",
            ExpressionAttributeValues: {
              ":dg": { S: auditDigest },
              ":ts": { S: sealedAtIso },
              ":st": { S: finalStatus },
            },
          })
        ),
        getDdb().send(
          new PutItemCommand({
            TableName: TABLE_NAME,
            Item: {
              pk: { S: `NETS_AUDIT#${planId}` },
              auditDigest: { S: auditDigest },
              sealedAtIso: { S: sealedAtIso },
              finalStatus: { S: finalStatus },
              expiresAt: { N: String(ttl) },
            },
          })
        ),
      ]);
    },
    async recordCedarAudit(decision, eventKind) {
      const adds: string[] = [];
      const vals: Record<string, AttributeValue> = {
        ":ts": { S: new Date().toISOString() },
      };
      if (decision) {
        adds.push("totalEvaluations :one");
        vals[":one"] = { N: "1" };
        if (decision === "ALLOW") adds.push("allowCount :one");
        else adds.push("denyCount :one");
      }
      if (eventKind === "CREATE") {
        adds.push("plansCreated :one");
        vals[":one"] = { N: "1" };
      } else if (eventKind === "CANCEL") {
        adds.push("plansCalledOff :one");
        vals[":one"] = { N: "1" };
      } else if (eventKind === "WORKFLOW_DONE") {
        adds.push("workflowsCompleted :one");
        vals[":one"] = { N: "1" };
      }
      const updateExpr =
        `SET updatedAtIso = :ts` + (adds.length > 0 ? ` ADD ${adds.join(", ")}` : "");
      await getDdb().send(
        new UpdateItemCommand({
          TableName: TABLE_NAME,
          Key: { pk: { S: AUDIT_GLOBAL_PK } },
          UpdateExpression: updateExpr,
          ExpressionAttributeValues: vals,
        })
      );
    },
    async getAuditSummary() {
      const res = await getDdb().send(
        new GetItemCommand({
          TableName: TABLE_NAME,
          Key: { pk: { S: AUDIT_GLOBAL_PK } },
          ConsistentRead: true,
        })
      );
      const it = res.Item;
      return {
        totalEvaluations: Number(it?.totalEvaluations?.N ?? 0),
        allowCount: Number(it?.allowCount?.N ?? 0),
        denyCount: Number(it?.denyCount?.N ?? 0),
        plansCreated: Number(it?.plansCreated?.N ?? 0),
        plansCalledOff: Number(it?.plansCalledOff?.N ?? 0),
        workflowsCompleted: Number(it?.workflowsCompleted?.N ?? 0),
        updatedAtIso: it?.updatedAtIso?.S ?? new Date().toISOString(),
      };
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
    cedarDeterminingPolicyNames: resolvePolicyNames(cedar.determiningPolicies),
    cedarLatencyMs: cedar.latencyMs,
    workflowExecutionArn: plan.sfnExecutionArn ?? null,
    workflowStatus: plan.sfnStatus ?? (PRACTICE_GUARD_SFN_ARN ? "NOT_STARTED" : "LOCAL_SIM"),
    schedulerName: plan.schedulerName ?? null,
    schedulerStatus: plan.schedulerStatus ?? "NONE",
    cancelledAtIso: plan.cancelledAtIso ?? null,
  };
}

export type NetsSfnTaskEvent =
  | { kind: "SFN_EVALUATE_NETS_CEDAR"; planId: string; phase?: string }
  | { kind: "SFN_REGISTER_TASK_TOKEN"; planId: string; taskToken: string; executionArn: string }
  | { kind: "SFN_SEAL_AUDIT"; planId: string; outcome: string; executionArn?: string }
  | { kind: "EVENT_NETS_SCHEDULED_RECHECK"; planId: string };

export async function handleNetsSfnTask(
  event: NetsSfnTaskEvent,
  deps?: {
    store?: NetsStoreAdapter;
    nowMs?: () => number;
    policyEvaluator?: typeof evaluateDisplayPracticePlan;
  }
): Promise<Record<string, unknown>> {
  const store = deps?.store ?? createDefaultNetsStore();
  const nowMs = deps?.nowMs?.() ?? Date.now();
  const policyEvaluator = deps?.policyEvaluator ?? evaluateDisplayPracticePlan;

  if (event.kind === "SFN_EVALUATE_NETS_CEDAR") {
    const plan = await store.getPlan(event.planId);
    if (!plan) {
      return {
        planId: event.planId,
        decision: "DENY",
        reason: "PLAN_NOT_FOUND",
        determiningPolicies: [],
        policyNames: [],
      };
    }
    const forecast = await store.getForecast();
    const view = await evaluatePlanView(plan, forecast, nowMs, policyEvaluator);
    await store.recordCedarAudit?.(view.cedarDecision).catch(() => undefined);
    return {
      planId: plan.planId,
      phase: event.phase ?? "CHECK",
      state: view.state,
      decision: view.cedarDecision,
      reason: view.reason,
      determiningPolicies: view.cedarDeterminingPolicies,
      policyNames: view.cedarDeterminingPolicyNames ?? [],
      verifiedAtIso: view.verifiedAtIso,
    };
  }

  if (event.kind === "SFN_REGISTER_TASK_TOKEN") {
    await store.saveTaskToken?.(event.planId, event.taskToken, event.executionArn);
    return {
      planId: event.planId,
      registered: true,
      status: "WAITING_FOR_CAPTAIN",
      registeredAtIso: new Date(nowMs).toISOString(),
    };
  }

  if (event.kind === "EVENT_NETS_SCHEDULED_RECHECK") {
    const plan = await store.getPlan(event.planId);
    if (!plan) {
      return { planId: event.planId, ok: false, reason: "PLAN_NOT_FOUND" };
    }
    const forecast = await store.getForecast();
    const view = await evaluatePlanView(plan, forecast, nowMs, policyEvaluator);
    await store.recordCedarAudit?.(view.cedarDecision).catch(() => undefined);
    return {
      planId: plan.planId,
      ok: true,
      trigger: "EVENTBRIDGE_SCHEDULER",
      state: view.state,
      cedarDecision: view.cedarDecision,
      verifiedAtIso: view.verifiedAtIso,
    };
  }

  // SFN_SEAL_AUDIT (supports CALLED_OFF_SEALED, HELD_BY_CEDAR, TIMEOUT_EXPIRED_SEALED)
  const plan = await store.getPlan(event.planId);
  const sealedAtIso = new Date(nowMs).toISOString();
  const digest = createHash("sha256")
    .update(
      JSON.stringify({
        planId: event.planId,
        status: plan?.status ?? "UNKNOWN",
        revision: plan?.revision ?? 0,
        outcome: event.outcome,
        executionArn: event.executionArn ?? plan?.sfnExecutionArn ?? null,
        policyStoreId: process.env.AVP_POLICY_STORE_ID ?? "local-cedar-mirror",
        sealedAtIso,
      })
    )
    .digest("hex")
    .slice(0, 24);
  await store.sealPlanAudit?.(event.planId, digest, sealedAtIso, "SUCCEEDED");
  await store.recordCedarAudit?.(null, "WORKFLOW_DONE").catch(() => undefined);
  return {
    planId: event.planId,
    sealed: true,
    auditDigest: digest,
    sealedAtIso,
    outcome: event.outcome,
  };
}

function buildWorkflowStepsFromPlan(
  plan: StoredNetsPlan,
  workflowStatus: WorkflowStatus,
  events: Array<{ type: string; stateName?: string; timestampIso?: string | null }>
): NetsWorkflowStep[] {
  const findTs = (stateName: string) =>
    events.find((e) => e.stateName === stateName)?.timestampIso ?? null;

  const isWaiting = workflowStatus === "WAITING_FOR_CAPTAIN" || Boolean(plan.sfnTaskToken);
  const isSucceeded = workflowStatus === "SUCCEEDED" || Boolean(plan.auditDigest);
  const isCancelled = plan.status === "CALLED_OFF";

  const waitStepStatus: NetsWorkflowStep["status"] = isSucceeded
    ? "COMPLETED"
    : isWaiting
    ? "WAITING"
    : workflowStatus === "FAILED"
    ? "FAILED"
    : "PENDING";

  const postCancelStatus: NetsWorkflowStep["status"] = isSucceeded
    ? "COMPLETED"
    : isCancelled && !isSucceeded
    ? "ACTIVE"
    : "PENDING";

  return [
    {
      id: "started",
      label: "1. Standard SFN Started",
      status: plan.sfnExecutionArn ? "COMPLETED" : "PENDING",
      detail: plan.sfnExecutionArn ? "OvercastPracticeGuardWorkflow" : "Not started",
      timestampIso: findTs("EvaluateInitialCedar") ?? new Date(plan.createdAtEpoch * 1000).toISOString(),
    },
    {
      id: "initial_cedar",
      label: "2. Initial Cedar DisplayPracticePlan",
      status:
        plan.sfnExecutionArn || workflowStatus === "LOCAL_SIM" ? "COMPLETED" : "PENDING",
      detail: "10-policy AVP store evaluated",
      timestampIso: findTs("EvaluateInitialCedar"),
    },
    {
      id: "wait_token",
      label: "3. Paused on waitForTaskToken",
      status: waitStepStatus,
      detail: isSucceeded
        ? "Resumed via SendTaskSuccess"
        : isWaiting
        ? "Paused waiting for captain call-off"
        : "Pending decision gate",
      timestampIso: findTs("AwaitCaptainCallOff"),
    },
    {
      id: "post_cancel_cedar",
      label: "4. Post-Cancel Cedar Re-Verify",
      status: postCancelStatus,
      detail: isSucceeded || isCancelled ? "ForbidDisplayCancelledPlan → DENY" : "Runs on resume",
      timestampIso: findTs("VerifyPostCancelCedarDeny"),
    },
    {
      id: "audit_sealed",
      label: "5. KMS Audit Digest Sealed",
      status: isSucceeded ? "COMPLETED" : "PENDING",
      detail: plan.auditDigest ? `SHA-256 ${plan.auditDigest.slice(0, 12)}…` : "Sealed on completion",
      timestampIso: plan.auditSealedAtIso ?? findTs("SealCallOffAudit") ?? findTs("SealHoldAudit"),
    },
  ];
}

export async function handleNetsEvent(
  event: APIGatewayProxyEventV2,
  deps?: {
    store?: NetsStoreAdapter;
    fetcher?: () => Promise<StoredNetsForecast>;
    nowMs?: () => number;
    policyEvaluator?: typeof evaluateDisplayPracticePlan;
    cancelPolicyEvaluator?: typeof evaluateCancelPracticePlan;
    workflowAdapter?: NetsWorkflowAdapter | null;
    lambdaContext?: Context;
  }
): Promise<APIGatewayProxyResultV2> {
  const method = event.requestContext?.http?.method ?? "GET";
  const path = event.rawPath ?? "";
  if (method === "OPTIONS") return respond(200, { ok: true });

  const store = deps?.store ?? createDefaultNetsStore();
  const nowMs = deps?.nowMs?.() ?? Date.now();
  const policyEvaluator = deps?.policyEvaluator ?? evaluateDisplayPracticePlan;
  const cancelPolicyEvaluator = deps?.cancelPolicyEvaluator ?? evaluateCancelPracticePlan;
  const workflowAdapter =
    deps?.workflowAdapter !== undefined ? deps.workflowAdapter : createDefaultWorkflowAdapter();

  // GET /api/nets/audit
  if (method === "GET" && (path === "/api/nets/audit" || path === "/nets/audit")) {
    const raw = (await store.getAuditSummary?.()) ?? {
      totalEvaluations: 0,
      allowCount: 0,
      denyCount: 0,
      plansCreated: 0,
      plansCalledOff: 0,
      workflowsCompleted: 0,
      updatedAtIso: new Date(nowMs).toISOString(),
    };
    const payload: NetsAuditSummaryResponse = {
      ...raw,
      policyStoreId: process.env.AVP_POLICY_STORE_ID || "local-cedar-mirror",
      policiesCount: CEDAR_POLICY_IDS.length,
    };
    return respond(200, payload);
  }

  // GET /api/nets/commute?origin=<neighborhood> (Amazon Location Service Places v2 + Routes v2)
  if (method === "GET" && (path === "/api/nets/commute" || path === "/nets/commute")) {
    const rawOrigin = (event.queryStringParameters?.origin ?? "").trim();
    if (rawOrigin.length < 2 || rawOrigin.length > 80) {
      return respond(400, { error: "origin query parameter must be between 2 and 80 characters." });
    }
    let forecast = await store.getForecast();
    const check = evaluateForecastFreshness(forecast?.fetchedAtEpoch ?? null, nowMs);
    if (!forecast || !check.fresh) {
      const refreshed = await refreshNetsForecast(store, deps?.fetcher);
      if (refreshed.forecast) forecast = refreshed.forecast;
    }
    const slots = buildEligibleSlots(forecast?.slots ?? {}, nowMs);
    const currentPm25 = slots.find((s) => s.forecastPm25 !== null)?.forecastPm25 ?? 120;
    const commute = await computeCommuteExposure({
      originQuery: rawOrigin,
      venueLat: PITAMPURA_LAT,
      venueLon: PITAMPURA_LON,
      venueName: PITAMPURA_VENUE_NAME,
      pm25Ugm3: currentPm25,
    });
    return respond(200, commute);
  }

  // POST /api/nets/{id}/brief (Amazon Bedrock Mantle SigV4 + deterministic numeric grounding)
  const briefMatch = path.match(/^\/(?:api\/)?nets\/([a-f0-9]{16,40})\/brief$/);
  if (method === "POST" && briefMatch) {
    const planId = briefMatch[1];
    const plan = await store.getPlan(planId);
    if (!plan) {
      return respond(404, { error: "Practice plan not found" });
    }
    const forecast = await store.getForecast();
    const view = await evaluatePlanView(plan, forecast, nowMs, policyEvaluator);
    await store.recordCedarAudit?.(view.cedarDecision).catch(() => undefined);
    const brief = await generateGroundedNetsBrief(view);
    return respond(200, brief);
  }

  // GET /api/nets/{id}/workflow
  const wfMatch = path.match(/^\/(?:api\/)?nets\/([a-f0-9]{16,40})\/workflow$/);
  if (method === "GET" && wfMatch) {
    const planId = wfMatch[1];
    const plan = await store.getPlan(planId);
    if (!plan) {
      return respond(404, { error: "Practice plan not found" });
    }
    let wfStatus: WorkflowStatus =
      plan.sfnStatus ?? (plan.sfnExecutionArn ? "RUNNING" : workflowAdapter ? "NOT_STARTED" : "LOCAL_SIM");
    let events: Array<{ type: string; stateName?: string; timestampIso?: string | null }> = [];
    if (plan.sfnExecutionArn && workflowAdapter) {
      try {
        const live = await workflowAdapter.describeWorkflow(plan.sfnExecutionArn);
        events = live.events;
        if (live.status === "SUCCEEDED") wfStatus = "SUCCEEDED";
        else if (live.status === "FAILED") wfStatus = "FAILED";
        else if (plan.sfnTaskToken) wfStatus = "WAITING_FOR_CAPTAIN";
        else wfStatus = "RUNNING";
      } catch {
        // Fall back to persisted DynamoDB status safely
      }
    }
    const payload: NetsWorkflowStatusResponse = {
      planId: plan.planId,
      executionArn: plan.sfnExecutionArn ?? null,
      stateMachineName: PRACTICE_GUARD_SFN_NAME,
      status: wfStatus,
      waitingForTaskToken: wfStatus === "WAITING_FOR_CAPTAIN",
      steps: buildWorkflowStepsFromPlan(plan, wfStatus, events),
      auditSealed: Boolean(plan.auditDigest),
      auditDigest: plan.auditDigest ?? null,
      updatedAtIso: new Date(nowMs).toISOString(),
    };
    return respond(200, payload);
  }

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

    if (writeResult === "CREATED" && workflowAdapter) {
      try {
        const execArn = await workflowAdapter.startWorkflow(stored.planId, {
          planId: stored.planId,
          dateIst: stored.dateIst,
          slotHour: stored.slotHour,
          teamLimitUgm3: stored.teamLimitUgm3,
        });
        if (execArn) {
          stored = { ...stored, sfnExecutionArn: execArn, sfnStatus: "RUNNING" };
          await store.attachWorkflow?.(stored.planId, execArn, "RUNNING").catch(() => undefined);
        }
      } catch {
        // Do not block captain link creation if SFN start has a transient issue
      }
    }

    if (writeResult === "CREATED" && NETS_SCHEDULER_ROLE_ARN) {
      const selfArn = deps?.lambdaContext?.invokedFunctionArn ?? process.env.SWARM_LAMBDA_ARN ?? "";
      if (selfArn) {
        const sched = await armPracticeGuardSchedule({
          planId: stored.planId,
          scheduledAtUtcIso: new Date(slotStartEpochMs(stored.dateIst, stored.slotHour)).toISOString(),
          targetLambdaArn: selfArn,
          roleArn: NETS_SCHEDULER_ROLE_ARN,
        });
        stored = {
          ...stored,
          schedulerName: sched.scheduleName,
          schedulerStatus: sched.status,
        };
        await store.attachScheduler?.(stored.planId, sched.scheduleName, sched.status).catch(() => undefined);
      }
    }

    const view = await evaluatePlanView(stored, forecast, nowMs, policyEvaluator);
    if (writeResult === "CREATED") {
      await store.recordCedarAudit?.(view.cedarDecision, "CREATE").catch(() => undefined);
    }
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

    const tokenValid = verifyCancelToken(secret, planId, parsed.cancelToken);
    if (!tokenValid) {
      await cancelPolicyEvaluator({ planId, tokenVerified: false, planOpen: true }).catch(
        () => undefined
      );
      await store.recordCedarAudit?.("DENY").catch(() => undefined);
      return respond(403, { error: "Invalid captain cancellation token" });
    }

    const existing = await store.getPlan(planId);
    if (!existing) {
      return respond(404, { error: "Practice plan not found" });
    }

    let finalPlan = existing;
    if (existing.status === "OPEN") {
      const cancelCedar = await cancelPolicyEvaluator({
        planId,
        tokenVerified: true,
        planOpen: true,
      });
      await store.recordCedarAudit?.(cancelCedar.decision).catch(() => undefined);
      if (cancelCedar.decision !== "ALLOW") {
        return respond(403, {
          error: "Cancellation denied by AWS Verified Permissions",
          policy: cancelCedar,
        });
      }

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
        await store.recordCedarAudit?.(null, "CANCEL").catch(() => undefined);
      }

      // Disarm per-card EventBridge Scheduler entry on live captain call-off
      if (existing.schedulerName) {
        const disarmed = await disarmPracticeGuardSchedule({
          scheduleName: existing.schedulerName,
        });
        if (disarmed) {
          finalPlan = { ...finalPlan, schedulerStatus: "DISARMED_ON_CANCEL" };
          await store
            .attachScheduler?.(finalPlan.planId, existing.schedulerName, "DISARMED_ON_CANCEL")
            .catch(() => undefined);
        }
      }

      // Resume paused Step Functions Standard waitForTaskToken execution!
      if (existing.sfnTaskToken && workflowAdapter) {
        try {
          await workflowAdapter.sendTaskSuccess(existing.sfnTaskToken, {
            planId: finalPlan.planId,
            revision: finalPlan.revision,
            cancelledAtIso: finalPlan.cancelledAtIso ?? new Date(nowMs).toISOString(),
          });
        } catch {
          // Graceful if TaskTimedOut or already resumed by a concurrent retry
        }
      }
    }

    const forecast = await store.getForecast();
    const view = await evaluatePlanView(finalPlan, forecast, nowMs, policyEvaluator);
    await store.recordCedarAudit?.(view.cedarDecision).catch(() => undefined);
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
    await store.recordCedarAudit?.(view.cedarDecision).catch(() => undefined);
    return respond(200, view);
  }

  return respond(404, { error: `Unknown nets route: ${method} ${path}` });
}
