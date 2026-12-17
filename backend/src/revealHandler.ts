import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { S3Client } from "@aws-sdk/client-s3";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { RevealResponseSchema } from "@overcast-xi/shared";
import { type ArtifactStore, LocalArtifactStore, S3ArtifactStore } from "./storage.js";

const OUTCOME_PREFIX = process.env.OUTCOME_PREFIX ?? "outcomes/";
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());

let cachedStore: ArtifactStore | null = null;
const memoryCache = new Map<string, string>();

function getDefaultStore(): ArtifactStore {
  if (cachedStore) return cachedStore;
  const bucket = process.env.DATA_BUCKET_NAME;
  if (bucket) {
    cachedStore = new S3ArtifactStore(
      new S3Client({ region: process.env.AWS_REGION ?? "ap-southeast-2" }),
      bucket,
      OUTCOME_PREFIX
    );
  } else {
    cachedStore = new LocalArtifactStore(
      process.env.LOCAL_DATA_DIR ?? resolve(process.cwd(), "data")
    );
  }
  return cachedStore;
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
    "access-control-allow-methods": "GET,OPTIONS",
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
  console.log(JSON.stringify({ service: "overcast-xi-reveal", ...fields }));
}

export async function handleRevealEvent(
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

  if (method !== "GET" || (!path.startsWith("/api/reveal/") && !path.startsWith("/reveal/"))) {
    return jsonResponse(404, { error: "Route not found", requestId }, origin);
  }

  const snapshotId = path.split("/").pop() ?? "";
  if (!/^[a-zA-Z0-9_-]+$/.test(snapshotId)) {
    return jsonResponse(400, { error: "Invalid snapshotId", requestId }, origin);
  }

  const store = storeOverride ?? getDefaultStore();
  try {
    const key = `${OUTCOME_PREFIX}${snapshotId}.json`;
    let raw = memoryCache.get(key);
    if (raw === undefined) {
      raw = await store.readText(key);
      if (memoryCache.size < 64) memoryCache.set(key, raw);
    }
    const payload = RevealResponseSchema.parse({
      ...JSON.parse(raw),
      requestId,
    });
    logEvent({
      requestId,
      route: "GET /reveal/{snapshotId}",
      snapshotId,
      status: 200,
      handlerMs: Date.now() - startedMs,
      actualRowCount: payload.actuals.length,
    });
    return jsonResponse(200, payload, origin);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown";
    const status = /ENOENT|NoSuchKey|not found/i.test(msg) ? 404 : 500;
    logEvent({
      requestId,
      route: "GET /reveal/{snapshotId}",
      snapshotId,
      status,
      handlerMs: Date.now() - startedMs,
      errorType: err instanceof Error ? err.name : "UnknownError",
    });
    return jsonResponse(
      status,
      { error: status === 404 ? "Replay outcome not found" : "Internal server error", requestId },
      origin
    );
  }
}

export const handler = (event: APIGatewayProxyEventV2) => handleRevealEvent(event);
