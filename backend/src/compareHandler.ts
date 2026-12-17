import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import {
  CompareRequestSchema,
  type CompareResponse,
  IamDenyProbeResultSchema,
  SnapshotIndexSchema,
  SnapshotSchema,
} from "@overcast-xi/shared";
import { evaluateComparison, ValidationError } from "./engine.js";
import { HashChainedAuditLedger, makeW3CTraceId } from "./resilience.js";
import { type ArtifactStore, LocalArtifactStore, S3ArtifactStore } from "./storage.js";
import { LruCache, TelemetryCollector } from "./telemetry.js";

const SNAPSHOT_PREFIX = process.env.SNAPSHOT_PREFIX ?? "snapshots/";
const EVAL_PREFIX = process.env.EVAL_PREFIX ?? "eval/";
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());

let cachedStore: ArtifactStore | null = null;
const artifactCache = new LruCache<string>(128);
const compareResponseCache = new LruCache<CompareResponse>(256);
export const telemetry = new TelemetryCollector();
export const auditLedger = new HashChainedAuditLedger();

function getDefaultStore(): ArtifactStore {
  if (cachedStore) return cachedStore;
  const bucket = process.env.DATA_BUCKET_NAME;
  if (bucket) {
    cachedStore = new S3ArtifactStore(
      new S3Client({ region: process.env.AWS_REGION ?? "ap-southeast-2" }),
      bucket,
      "" // S3 IAM policy strictly enforces snapshots/* and eval/* and denies outcomes/*
    );
  } else {
    cachedStore = new LocalArtifactStore(process.env.LOCAL_DATA_DIR ?? resolveDefaultDataDir());
  }
  return cachedStore;
}

function resolveDefaultDataDir(): string {
  return resolve(process.cwd(), "data");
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
      "x-overcast-request-id,x-overcast-cache,x-overcast-cache-key,x-overcast-handler-ms,x-overcast-trace-id",
    "cache-control": "no-store",
    ...extra,
  };
}

function jsonResponse(
  statusCode: number,
  body: unknown,
  origin?: string,
  extraHeaders: Record<string, string> = {}
): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: corsHeaders(origin, extraHeaders),
    body: JSON.stringify(body),
  };
}

async function readCached(store: ArtifactStore, key: string): Promise<string> {
  if (key.startsWith("outcomes/") || key.includes("/outcomes/")) {
    throw Object.assign(
      new Error("AccessDenied: CompareLambda prefix isolation blocks outcomes/*"),
      { name: "AccessDenied", $metadata: { httpStatusCode: 403 } }
    );
  }
  const hit = artifactCache.get(key);
  if (hit !== undefined) return hit;
  const text = await store.readText(key);
  artifactCache.set(key, text);
  return text;
}

export async function handleCompareEvent(
  event: APIGatewayProxyEventV2,
  storeOverride?: ArtifactStore
): Promise<APIGatewayProxyResultV2> {
  const startedMs = Date.now();
  const requestId = event.requestContext?.requestId || randomUUID();
  const method = event.requestContext?.http?.method ?? "GET";
  const path = event.rawPath ?? "/";
  const origin = event.headers?.origin;

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(origin), body: "" };
  }

  const store = storeOverride ?? getDefaultStore();

  try {
    if (method === "GET" && (path === "/api/system/probe-iam-deny" || path === "/system/probe-iam-deny")) {
      const probeStart = performance.now();
      const targetKey = "outcomes/delhi-2024-12-05-0900ist.json";
      const bucket = process.env.DATA_BUCKET_NAME;
      const traceId = makeW3CTraceId();
      if (bucket) {
        const s3 = new S3Client({ region: process.env.AWS_REGION ?? "ap-southeast-2" });
        try {
          await s3.send(new GetObjectCommand({ Bucket: bucket, Key: targetKey }));
          return jsonResponse(
            500,
            IamDenyProbeResultSchema.parse({
              enforced: false,
              mode: "AWS_IAM_LIVE",
              targetBucket: bucket,
              targetKey,
              awsErrorCode: "UNEXPECTED_ALLOW",
              httpStatus: 200,
              awsRequestId: null,
              latencyMs: Number((performance.now() - probeStart).toFixed(1)),
              proofMessage: "Unexpectedly read outcomes/* without IAM AccessDenied.",
              probedAtIso: new Date().toISOString(),
            }),
            origin,
            { "x-overcast-request-id": requestId, "x-overcast-trace-id": traceId }
          );
        } catch (awsErr: unknown) {
          const e = awsErr as {
            name?: string;
            Code?: string;
            $metadata?: { httpStatusCode?: number; requestId?: string };
          };
          const code = e?.Code ?? e?.name ?? "AccessDenied";
          const httpStatus = e?.$metadata?.httpStatusCode ?? 403;
          const awsReqId = e?.$metadata?.requestId ?? null;
          const payload = IamDenyProbeResultSchema.parse({
            enforced: httpStatus === 403 || /AccessDenied/i.test(code),
            mode: "AWS_IAM_LIVE",
            targetBucket: bucket,
            targetKey,
            awsErrorCode: code,
            httpStatus,
            awsRequestId: awsReqId,
            latencyMs: Number((performance.now() - probeStart).toFixed(1)),
            proofMessage: `Live AWS S3 blocked CompareLambdaRole GetObject on ${targetKey} with HTTP ${httpStatus} (${code}).`,
            probedAtIso: new Date().toISOString(),
          });
          return jsonResponse(200, payload, origin, {
            "x-overcast-request-id": requestId,
            "x-overcast-trace-id": traceId,
          });
        }
      }

      try {
        await readCached(store, targetKey);
      } catch (localErr: unknown) {
        const e = localErr as { name?: string };
        const payload = IamDenyProbeResultSchema.parse({
          enforced: true,
          mode: "LOCAL_PREFIX_GUARD",
          targetBucket: "local-data-dir",
          targetKey,
          awsErrorCode: e?.name ?? "AccessDenied",
          httpStatus: 403,
          awsRequestId: requestId,
          latencyMs: Number((performance.now() - probeStart).toFixed(1)),
          proofMessage: `Local prefix guard blocked CompareLambda read on ${targetKey} with HTTP 403 (AccessDenied).`,
          probedAtIso: new Date().toISOString(),
        });
        return jsonResponse(200, payload, origin, {
          "x-overcast-request-id": requestId,
          "x-overcast-trace-id": traceId,
        });
      }
      return jsonResponse(500, { error: "Prefix guard did not trigger", requestId }, origin);
    }

    if (method === "GET" && (path === "/api/system" || path === "/system")) {
      const handlerMs = Date.now() - startedMs;
      const baseSnapshot = telemetry.snapshot(
        compareResponseCache.size,
        compareResponseCache.capacity
      );
      const snapshotPayload = {
        ...baseSnapshot,
        auditLedger: auditLedger.snapshot(12),
      };
      return jsonResponse(200, snapshotPayload, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-cache": "BYPASS",
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    if (method === "GET" && (path === "/api/spatial" || path === "/spatial")) {
      const raw = await readCached(store, `${EVAL_PREFIX}spatial_test.json`);
      const parsed = JSON.parse(raw);
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "GET /spatial",
        snapshotId: null,
        cacheKey: null,
        cacheStatus: "BYPASS",
        status: 200,
        handlerMs,
        uniqueEvidenceCount: null,
        recommendationState: null,
        reasonCodes: [],
      });
      return jsonResponse(200, parsed, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    if (method === "GET" && (path === "/api/snapshots" || path === "/snapshots")) {
      const raw = await readCached(store, `${SNAPSHOT_PREFIX}index.json`);
      const index = SnapshotIndexSchema.parse(JSON.parse(raw));
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "GET /snapshots",
        snapshotId: null,
        cacheKey: null,
        cacheStatus: "BYPASS",
        status: 200,
        handlerMs,
        uniqueEvidenceCount: null,
        recommendationState: null,
        reasonCodes: [],
      });
      return jsonResponse(200, index, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    if (
      method === "GET" &&
      (path.startsWith("/api/snapshots/") || path.startsWith("/snapshots/"))
    ) {
      const id = path.split("/").pop() ?? "";
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
        return jsonResponse(400, { error: "Invalid snapshotId", requestId }, origin);
      }
      const raw = await readCached(store, `${SNAPSHOT_PREFIX}${id}.json`);
      const snapshot = SnapshotSchema.parse(JSON.parse(raw));
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "GET /snapshots/{id}",
        snapshotId: id,
        cacheKey: null,
        cacheStatus: "BYPASS",
        status: 200,
        handlerMs,
        uniqueEvidenceCount: null,
        recommendationState: null,
        reasonCodes: [],
      });
      return jsonResponse(200, snapshot, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    if (method === "GET" && (path === "/api/evaluation" || path === "/evaluation")) {
      const raw = await readCached(store, `${EVAL_PREFIX}summary.json`);
      const parsed = JSON.parse(raw);
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "GET /evaluation",
        snapshotId: null,
        cacheKey: null,
        cacheStatus: "BYPASS",
        status: 200,
        handlerMs,
        uniqueEvidenceCount: null,
        recommendationState: null,
        reasonCodes: [],
      });
      return jsonResponse(200, parsed, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    if (method === "POST" && (path === "/api/compare" || path === "/compare")) {
      if (!event.body || event.body.length > 8192) {
        return jsonResponse(400, { error: "Request body missing or exceeds 8 KB", requestId }, origin);
      }
      let rawJson: unknown;
      try {
        rawJson = JSON.parse(event.body);
      } catch {
        return jsonResponse(400, { error: "Malformed JSON body", requestId }, origin);
      }
      const reqParsed = CompareRequestSchema.safeParse(rawJson);
      if (!reqParsed.success) {
        return jsonResponse(
          400,
          {
            error: reqParsed.error.issues.map((i) => i.message).join("; "),
            requestId,
          },
          origin
        );
      }
      const snapRaw = await readCached(
        store,
        `${SNAPSHOT_PREFIX}${reqParsed.data.snapshotId}.json`
      );
      const snapshot = SnapshotSchema.parse(JSON.parse(snapRaw));

      // Evaluate or serve warm LRU cache keyed by full normalized inputs
      const computed = evaluateComparison(snapshot, reqParsed.data, requestId);
      const cached = compareResponseCache.get(computed.cacheKey);
      const cacheStatus: "HIT" | "MISS" = cached ? "HIT" : "MISS";
      const result: CompareResponse = cached
        ? { ...cached, requestId, clientRequestId: reqParsed.data.clientRequestId ?? null }
        : computed;
      if (!cached) {
        compareResponseCache.set(computed.cacheKey, computed);
      }

      const handlerMs = Date.now() - startedMs;
      const nowIso = new Date().toISOString();
      auditLedger.append({
        timestampUtc: nowIso,
        requestId,
        snapshotId: result.snapshotId,
        recommendationState: result.recommendationState,
      });
      telemetry.record({
        timestampUtc: nowIso,
        requestId,
        route: "POST /compare",
        snapshotId: result.snapshotId,
        cacheKey: result.cacheKey,
        cacheStatus,
        status: 200,
        handlerMs,
        uniqueEvidenceCount: result.uniqueStationHours.length,
        recommendationState: result.recommendationState,
        reasonCodes: result.statusReasonCodes,
      });

      return jsonResponse(200, result, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-cache": cacheStatus,
        "x-overcast-cache-key": result.cacheKey,
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    return jsonResponse(404, { error: "Route not found", requestId }, origin);
  } catch (err) {
    const handlerMs = Date.now() - startedMs;
    if (err instanceof ValidationError) {
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: `${method} ${path}`,
        snapshotId: null,
        cacheKey: null,
        cacheStatus: "BYPASS",
        status: 400,
        handlerMs,
        uniqueEvidenceCount: null,
        recommendationState: null,
        reasonCodes: [],
      });
      return jsonResponse(400, { error: err.message, requestId }, origin);
    }
    const msg = err instanceof Error ? err.message : "Internal error";
    const status = /ENOENT|NoSuchKey|not found/i.test(msg) ? 404 : 500;
    telemetry.record({
      timestampUtc: new Date().toISOString(),
      requestId,
      route: `${method} ${path}`,
      snapshotId: null,
      cacheKey: null,
      cacheStatus: "BYPASS",
      status,
      handlerMs,
      uniqueEvidenceCount: null,
      recommendationState: null,
      reasonCodes: [],
    });
    return jsonResponse(
      status,
      { error: status === 404 ? "Snapshot or resource not found" : "Internal server error", requestId },
      origin
    );
  }
}

export const handler = (event: APIGatewayProxyEventV2) => handleCompareEvent(event);
