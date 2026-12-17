import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { S3Client } from "@aws-sdk/client-s3";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import {
  CompareRequestSchema,
  SnapshotIndexSchema,
  SnapshotSchema,
} from "@overcast-xi/shared";
import { evaluateComparison, ValidationError } from "./engine.js";
import { type ArtifactStore, LocalArtifactStore, S3ArtifactStore } from "./storage.js";

const SNAPSHOT_PREFIX = process.env.SNAPSHOT_PREFIX ?? "snapshots/";
const EVAL_PREFIX = process.env.EVAL_PREFIX ?? "eval/";
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());

let cachedStore: ArtifactStore | null = null;
const memoryCache = new Map<string, string>();

function getDefaultStore(): ArtifactStore {
  if (cachedStore) return cachedStore;
  const bucket = process.env.DATA_BUCKET_NAME;
  if (bucket) {
    cachedStore = new S3ArtifactStore(
      new S3Client({ region: process.env.AWS_REGION ?? "ap-south-1" }),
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

function corsHeaders(origin?: string): Record<string, string> {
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
    "cache-control": "no-store",
  };
}

function jsonResponse(
  statusCode: number,
  body: unknown,
  origin?: string
): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: corsHeaders(origin),
    body: JSON.stringify(body),
  };
}

function logEvent(fields: Record<string, unknown>): void {
  // Structured low-cardinality CloudWatch JSON log; zero secrets or PII
  console.log(JSON.stringify({ service: "overcast-xi-compare", ...fields }));
}

async function readCached(store: ArtifactStore, key: string): Promise<string> {
  const hit = memoryCache.get(key);
  if (hit !== undefined) return hit;
  const text = await store.readText(key);
  if (memoryCache.size < 64) {
    memoryCache.set(key, text);
  }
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
    if (method === "GET" && (path === "/api/snapshots" || path === "/snapshots")) {
      const raw = await readCached(store, `${SNAPSHOT_PREFIX}index.json`);
      const index = SnapshotIndexSchema.parse(JSON.parse(raw));
      logEvent({
        requestId,
        route: "GET /snapshots",
        status: 200,
        handlerMs: Date.now() - startedMs,
        snapshotCount: index.snapshots.length,
      });
      return jsonResponse(200, index, origin);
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
      logEvent({
        requestId,
        route: "GET /snapshots/{id}",
        snapshotId: id,
        status: 200,
        handlerMs: Date.now() - startedMs,
      });
      return jsonResponse(200, snapshot, origin);
    }

    if (method === "GET" && (path === "/api/evaluation" || path === "/evaluation")) {
      const raw = await readCached(store, `${EVAL_PREFIX}summary.json`);
      const parsed = JSON.parse(raw);
      logEvent({
        requestId,
        route: "GET /evaluation",
        status: 200,
        handlerMs: Date.now() - startedMs,
      });
      return jsonResponse(200, parsed, origin);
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
      const result = evaluateComparison(snapshot, reqParsed.data, requestId);

      const ages = result.options
        .map((o) => o.latestObsAgeMin)
        .filter((a): a is number => a !== null);
      const maxAge = ages.length > 0 ? Math.max(...ages) : null;

      logEvent({
        requestId,
        route: "POST /compare",
        snapshotId: result.snapshotId,
        cacheKey: result.cacheKey,
        status: 200,
        handlerMs: Date.now() - startedMs,
        sourceAgeMin: maxAge,
        uniqueEvidenceCount: result.uniqueStationHours.length,
        recommendationState: result.recommendationState,
        reasonCodes: result.statusReasonCodes,
      });
      return jsonResponse(200, result, origin);
    }

    return jsonResponse(404, { error: "Route not found", requestId }, origin);
  } catch (err) {
    if (err instanceof ValidationError) {
      logEvent({
        requestId,
        route: `${method} ${path}`,
        status: 400,
        handlerMs: Date.now() - startedMs,
        error: err.message,
      });
      return jsonResponse(400, { error: err.message, requestId }, origin);
    }
    const msg = err instanceof Error ? err.message : "Internal error";
    const status = /ENOENT|NoSuchKey|not found/i.test(msg) ? 404 : 500;
    logEvent({
      requestId,
      route: `${method} ${path}`,
      status,
      handlerMs: Date.now() - startedMs,
      errorType: err instanceof Error ? err.name : "UnknownError",
    });
    return jsonResponse(
      status,
      { error: status === 404 ? "Snapshot or resource not found" : "Internal server error", requestId },
      origin
    );
  }
}

export const handler = (event: APIGatewayProxyEventV2) => handleCompareEvent(event);
