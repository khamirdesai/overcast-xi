import { randomUUID } from "node:crypto";
import { PollyClient, SynthesizeSpeechCommand } from "@aws-sdk/client-polly";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import {
  VoiceRequestSchema,
  VoiceResponseSchema,
  type VoiceId,
  type VoiceLanguage,
  type VoiceResponse,
} from "@overcast-xi/shared";
import { telemetry } from "./compareHandler.js";
import { LruCache } from "./telemetry.js";

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());
const voiceCache = new LruCache<Omit<VoiceResponse, "requestId" | "cached" | "latencyMs">>(48);

export interface PollyInvoker {
  synthesize(params: {
    text: string;
    voiceId: VoiceId;
    engine: "generative" | "neural";
    languageCode: VoiceLanguage;
  }): Promise<Uint8Array>;
}

const defaultPollyClient = new PollyClient({
  region: process.env.AWS_REGION ?? "ap-southeast-2",
});

const defaultPollyInvoker: PollyInvoker = {
  async synthesize({ text, voiceId, engine, languageCode }) {
    const resp = await defaultPollyClient.send(
      new SynthesizeSpeechCommand({
        Text: text,
        VoiceId: voiceId,
        Engine: engine,
        LanguageCode: languageCode,
        OutputFormat: "mp3",
        TextType: "text",
      })
    );
    if (!resp.AudioStream) {
      throw new Error("Polly returned empty AudioStream");
    }
    return resp.AudioStream.transformToByteArray();
  },
};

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
    "access-control-allow-methods": "POST,OPTIONS",
    "access-control-allow-headers": "content-type,authorization,x-captain-token",
    "access-control-expose-headers": "x-overcast-request-id,x-overcast-handler-ms",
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

export function clearVoiceCacheForTest(): void {
  voiceCache.clear();
}

export async function synthesizeVoiceBrief(
  text: string,
  voiceId: VoiceId = "Arjun",
  requestId: string = randomUUID(),
  pollyOverride?: PollyInvoker,
  language: VoiceLanguage = "en-IN"
): Promise<VoiceResponse> {
  const startedMs = Date.now();
  const cleanText = text.trim().slice(0, 650);
  // Hindi (hi-IN) neural synthesis uses Kajal (bilingual en-IN/hi-IN)
  const resolvedVoice: VoiceId = language === "hi-IN" ? "Kajal" : voiceId;
  const engine: "generative" | "neural" =
    language === "hi-IN" || resolvedVoice === "Kajal" ? "neural" : "generative";
  const cacheKey = `${language}:${resolvedVoice}:${engine}:${cleanText}`;
  const cached = voiceCache.get(cacheKey);
  if (cached) {
    return VoiceResponseSchema.parse({
      ...cached,
      requestId,
      cached: true,
      latencyMs: Date.now() - startedMs,
    });
  }

  try {
    const invoker = pollyOverride ?? defaultPollyInvoker;
    const audioBytes = await invoker.synthesize({
      text: cleanText,
      voiceId: resolvedVoice,
      engine,
      languageCode: language,
    });
    const payload: Omit<VoiceResponse, "requestId" | "cached" | "latencyMs"> = {
      voiceId: resolvedVoice,
      language,
      engine,
      contentType: "audio/mpeg",
      audioBase64: Buffer.from(audioBytes).toString("base64"),
      characters: cleanText.length,
      source: engine === "generative" ? "AWS_POLLY_GENERATIVE" : "AWS_POLLY_NEURAL",
    };
    voiceCache.set(cacheKey, payload);
    return VoiceResponseSchema.parse({
      ...payload,
      requestId,
      cached: false,
      latencyMs: Date.now() - startedMs,
    });
  } catch {
    return VoiceResponseSchema.parse({
      requestId,
      voiceId: resolvedVoice,
      language,
      engine: "fallback",
      contentType: "audio/mpeg",
      audioBase64: "",
      characters: cleanText.length,
      latencyMs: Date.now() - startedMs,
      cached: false,
      source: "UNAVAILABLE",
    });
  }
}

export async function handleVoiceEvent(
  event: APIGatewayProxyEventV2,
  pollyOverride?: PollyInvoker
): Promise<APIGatewayProxyResultV2> {
  const startedMs = Date.now();
  const requestId = event.requestContext?.requestId || randomUUID();
  const method = event.requestContext?.http?.method ?? "POST";
  const path = event.rawPath ?? "/";
  const origin = event.headers?.origin;

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(origin), body: "" };
  }

  if (method !== "POST" || (path !== "/api/voice" && path !== "/voice")) {
    return jsonResponse(404, { error: "Voice route not found", requestId }, origin);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(event.body ?? "{}");
  } catch {
    return jsonResponse(400, { error: "Malformed JSON body", requestId }, origin);
  }

  const req = VoiceRequestSchema.safeParse(parsedBody);
  if (!req.success) {
    return jsonResponse(
      400,
      { error: req.error.issues.map((i) => i.message).join("; "), requestId },
      origin
    );
  }

  const result = await synthesizeVoiceBrief(
    req.data.text,
    req.data.voiceId,
    requestId,
    pollyOverride,
    req.data.language
  );
  const handlerMs = Date.now() - startedMs;

  telemetry.record({
    timestampUtc: new Date().toISOString(),
    requestId,
    route: "POST /voice",
    snapshotId: null,
    cacheKey: `${result.voiceId}:${result.engine}`,
    cacheStatus: result.cached ? "HIT" : "MISS",
    status: 200,
    handlerMs,
    uniqueEvidenceCount: result.characters,
    recommendationState: result.source,
    reasonCodes: [],
  });

  return jsonResponse(200, result, origin, {
    "x-overcast-request-id": requestId,
    "x-overcast-handler-ms": String(handlerMs),
  });
}

export const handler = (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> =>
  handleVoiceEvent(event);
