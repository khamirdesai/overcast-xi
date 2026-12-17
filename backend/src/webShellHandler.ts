import { extname } from "node:path";
import { gzipSync } from "node:zlib";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";

const WEB_BUCKET_NAME = process.env.WEB_BUCKET_NAME ?? "";
const AWS_REGION = process.env.AWS_REGION ?? "ap-southeast-2";
const s3Client = new S3Client({ region: AWS_REGION });

interface CachedAsset {
  rawBytes: Buffer;
  gzippedBytes?: Buffer;
  contentType: string;
  cacheControl: string;
}

const MAX_CACHE_ITEMS = 32;
const assetCache = new Map<string, CachedAsset>();

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const COMPRESSIBLE_EXTS = new Set([".html", ".js", ".mjs", ".css", ".svg", ".json", ".map"]);

function cacheAsset(key: string, value: CachedAsset): void {
  if (assetCache.size >= MAX_CACHE_ITEMS && !assetCache.has(key)) {
    const oldest = assetCache.keys().next().value;
    if (oldest !== undefined) assetCache.delete(oldest);
  }
  assetCache.set(key, value);
}

async function fetchFromS3(key: string): Promise<CachedAsset | null> {
  const isImmutable = key.startsWith("assets/");
  if (isImmutable) {
    const existing = assetCache.get(key);
    if (existing) return existing;
  }

  try {
    const resp = await s3Client.send(
      new GetObjectCommand({
        Bucket: WEB_BUCKET_NAME,
        Key: key,
      })
    );
    if (!resp.Body) return null;
    const rawBytes = Buffer.from(await resp.Body.transformToByteArray());
    const ext = extname(key).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
    const cacheControl = key.startsWith("assets/")
      ? "public, max-age=31536000, immutable"
      : "no-cache";
    const gzippedBytes = COMPRESSIBLE_EXTS.has(ext) ? gzipSync(rawBytes) : undefined;
    const entry: CachedAsset = { rawBytes, gzippedBytes, contentType, cacheControl };
    if (isImmutable) cacheAsset(key, entry);
    return entry;
  } catch (err) {
    const code = (err as { name?: string; $metadata?: { httpStatusCode?: number } })?.name;
    const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    if (code === "NoSuchKey" || code === "AccessDenied" || status === 404) {
      return null;
    }
    throw err;
  }
}

export async function handleWebShellEvent(
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2> {
  const method = event.requestContext?.http?.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    return {
      statusCode: 405,
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "Method not allowed" }),
    };
  }

  const rawPath = event.rawPath ?? "/";
  if (rawPath === "/api" || rawPath.startsWith("/api/")) {
    return {
      statusCode: 404,
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "API route not found" }),
    };
  }

  const cleanPath = rawPath.replace(/^\/+/, "");
  if (cleanPath.includes("..") || cleanPath.includes("\\")) {
    return {
      statusCode: 400,
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "Invalid path" }),
    };
  }

  if (!WEB_BUCKET_NAME) {
    return {
      statusCode: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "WEB_BUCKET_NAME not configured" }),
    };
  }

  const requestedKey = cleanPath === "" ? "index.html" : cleanPath;
  let asset = await fetchFromS3(requestedKey);
  if (!asset && !extname(requestedKey)) {
    // SPA navigation fallback only for extensionless HTML routes
    asset = await fetchFromS3("index.html");
  }

  if (!asset) {
    return {
      statusCode: 404,
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "Asset not found" }),
    };
  }

  const acceptEnc = (event.headers?.["accept-encoding"] ?? event.headers?.["Accept-Encoding"] ?? "").toLowerCase();
  const canGzip = Boolean(asset.gzippedBytes && acceptEnc.includes("gzip"));
  const bodyBuf = canGzip ? asset.gzippedBytes! : asset.rawBytes;

  return {
    statusCode: 200,
    headers: {
      "content-type": asset.contentType,
      "cache-control": asset.cacheControl,
      "x-content-type-options": "nosniff",
      ...(canGzip ? { "content-encoding": "gzip", vary: "Accept-Encoding" } : {}),
    },
    isBase64Encoded: true,
    body: method === "HEAD" ? "" : bodyBuf.toString("base64"),
  };
}

export const handler = (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> =>
  handleWebShellEvent(event);
