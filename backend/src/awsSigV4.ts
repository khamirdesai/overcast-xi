import { createHash, createHmac } from "node:crypto";

export interface SignedAwsFetchOptions {
  service: string;
  host: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  region?: string;
  timeoutMs?: number;
  credentials?: {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
  };
}

export interface SignedAwsFetchResult<T = unknown> {
  status: number;
  ok: boolean;
  text: string;
  json: T | null;
  latencyMs: number;
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function buildCanonicalQueryString(query?: Record<string, string>): string {
  if (!query) return "";
  return Object.entries(query)
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join("&");
}

export function signAwsRequest(params: {
  service: string;
  host: string;
  method: string;
  path: string;
  query?: Record<string, string>;
  bodyString: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  now?: Date;
}): { headers: Record<string, string>; url: string; canonicalRequest: string; credentialScope: string } {
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(params.bodyString);

  const canonicalHeadersMap: Record<string, string> = {
    host: params.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (params.sessionToken) {
    canonicalHeadersMap["x-amz-security-token"] = params.sessionToken;
  }
  if (params.bodyString.length > 0) {
    canonicalHeadersMap["content-type"] = "application/json";
  }

  const sortedHeaderKeys = Object.keys(canonicalHeadersMap).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${canonicalHeadersMap[k]}\n`).join("");
  const signedHeaders = sortedHeaderKeys.join(";");
  const canonicalQuery = buildCanonicalQueryString(params.query);
  const canonicalUri = params.path
    .split("/")
    .map((seg) => encodeRfc3986(seg))
    .join("/");

  const canonicalRequest = [
    params.method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${params.region}/${params.service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, params.service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  const headers: Record<string, string> = {
    ...canonicalHeadersMap,
    authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  const url = `https://${params.host}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ""}`;
  return { headers, url, canonicalRequest, credentialScope };
}

export async function signedAwsFetch<T = unknown>(
  options: SignedAwsFetchOptions
): Promise<SignedAwsFetchResult<T>> {
  const region = options.region ?? process.env.AWS_REGION ?? "ap-southeast-2";
  const accessKeyId = options.credentials?.accessKeyId ?? process.env.AWS_ACCESS_KEY_ID ?? "";
  const secretAccessKey =
    options.credentials?.secretAccessKey ?? process.env.AWS_SECRET_ACCESS_KEY ?? "";
  const sessionToken = options.credentials?.sessionToken ?? process.env.AWS_SESSION_TOKEN;

  if (!accessKeyId || !secretAccessKey) {
    throw new Error("AWS credentials are unavailable for SigV4 request.");
  }

  const bodyString = options.body === undefined ? "" : JSON.stringify(options.body);
  const { headers, url } = signAwsRequest({
    service: options.service,
    host: options.host,
    method: options.method,
    path: options.path,
    query: options.query,
    bodyString,
    region,
    accessKeyId,
    secretAccessKey,
    sessionToken,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);
  const startedAt = Date.now();
  try {
    const res = await fetch(url, {
      method: options.method,
      headers,
      body: bodyString.length > 0 ? bodyString : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let json: T | null = null;
    try {
      json = text ? (JSON.parse(text) as T) : null;
    } catch {
      json = null;
    }
    return {
      status: res.status,
      ok: res.ok,
      text,
      json,
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } finally {
    clearTimeout(timeout);
  }
}
