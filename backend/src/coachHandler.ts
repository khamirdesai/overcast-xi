import { randomUUID } from "node:crypto";
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import {
  CoachAnswerResponseSchema,
  CoachQuestionRequestSchema,
  type CoachAnswerResponse,
  type CoachQuestionRequest,
} from "@overcast-xi/shared";
import { telemetry } from "./compareHandler.js";

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());
const DEFAULT_BEDROCK_MODEL_ID =
  process.env.BEDROCK_MODEL_ID ?? "apac.amazon.nova-lite-v1:0";
const DISCLAIMER =
  "Grounded strictly in current monitor-proxy estimates & route data. Does not claim pitch-level safety or confirmed DDA bookings.";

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

function shortVenue(venueId: string): string {
  if (venueId === "pitampura") return "Pitampura";
  if (venueId === "ashok_vihar_mdcsc") return "Ashok Vihar (MDCSC)";
  if (venueId === "rohini_s14") return "Rohini Sec 14";
  return venueId;
}

export function buildDeterministicCoachAnswer(
  req: CoachQuestionRequest,
  requestId: string
): CoachAnswerResponse {
  const q = req.question.toLowerCase();
  const ctx = req.contextSummary;
  const ground = shortVenue(req.venueId);
  const slotLabel = `${String(req.slotHour).padStart(2, "0")}:00 IST`;
  const readingsLine =
    ctx.stationReadings && ctx.stationReadings.length > 0
      ? ctx.stationReadings
          .map((s) => `${s.name}: ${s.pm25 != null ? `${Math.round(s.pm25)} µg/m³` : "unavailable"}`)
          .join(", ")
      : "No active station breakdown supplied.";

  const whatsappDraft = [
    `Overcast XI Brief (${req.mode === "LIVE_MODELLED" ? "Live CAMS Model" : req.snapshotId ?? "Replay"})`,
    `Plan: ${ground} @ ${slotLabel}`,
    `Call: ${ctx.headline}`,
    ctx.routeSummary ? `Travel: ${ctx.routeSummary}` : null,
    ctx.livePm25 != null ? `PM2.5 est: ${Math.round(ctx.livePm25)} µg/m³` : null,
    `Note: Monitor-proxy reading only — confirm net availability & morning wind before bowling.`,
  ]
    .filter(Boolean)
    .join("\n");

  let answer: string;
  const bulletPoints: string[] = [];

  if (/tie|ashok|wazirpur|shared|same monitor/.test(q)) {
    answer =
      "Pitampura (1.60 km) and Major Dhyan Chand Sports Complex, Ashok Vihar (1.78 km) both resolve to the same closest primary CPCB station: site_1434 (Wazirpur). Because one station cannot distinguish two venues at the same hour, Overcast XI scores them as an honest tie (0.0 µg/m³ gain) rather than pretending air differs.";
    bulletPoints.push(`Current verdict: ${ctx.headline}`);
    bulletPoints.push(
      "Use 'Compare Ashok Vihar Sensor (site_1420)' in Replay mode to test sensitivity against runner-up monitor site_1420 (1.93 km away — within the 0.25 km tie gate)."
    );
    bulletPoints.push(`Station snapshot: ${readingsLine}`);
  } else if (/wait|hour|shift|13:00|12:00|move|rohini|switch/.test(q)) {
    answer =
      req.mode === "LIVE_MODELLED"
        ? `Under live Open-Meteo CAMS dispersion curves, delaying practice within the same ground captures stronger boundary-layer lifting around midday. ${ctx.bestTimeSummary ?? ctx.headline}`
        : `At 09:00 IST, changing hour stays comparable against changing ground only when predicted relief clears the November conformal bar (T = 122.8 + 5.0 µg/m³ margin). ${ctx.reasonSummary}`;
    if (ctx.bestTimeSummary) bulletPoints.push(`Time comparison: ${ctx.bestTimeSummary}`);
    if (ctx.bestGroundSummary) bulletPoints.push(`Ground comparison: ${ctx.bestGroundSummary}`);
    bulletPoints.push(
      "In the 2024 December holdout, raw XGBoost (MAE 64.7) had higher decision regret (30.3 µg/m³) than simple 21-day median Rule B (2.6 µg/m³), so Calibrated D withholds low-confidence switches."
    );
  } else if (/outage|offline|stale|miss|fail|drop/.test(q)) {
    answer =
      "Overcast XI enforces hard freshness (<= 120 min) and distance (<= 3.0 km) gates independently of the ML model. If Wazirpur drops offline or misses its interval, linked Pitampura and Ashok Vihar options immediately become unavailable instead of silently routing to a cleaner distant station.";
    bulletPoints.push(`Active context: ${ctx.headline}`);
    bulletPoints.push(
      "You can trigger 'Simulate Wazirpur Outage' in Replay mode to verify one-tap link drop and restoration."
    );
    bulletPoints.push(`Observed stations: ${readingsLine}`);
  } else if (/whatsapp|draft|squad|message|send|share/.test(q)) {
    answer = `Ready-to-send squad dispatch drafted for ${ground} at ${slotLabel}. Review road ETA and monitor source before sharing in your team group.`;
    bulletPoints.push(`Target venue & slot: ${ground} · ${slotLabel}`);
    if (ctx.routeSummary) bulletPoints.push(`Road route: ${ctx.routeSummary}`);
    bulletPoints.push("Includes CAMS vs CPCB proxy disclaimer cleanly.");
  } else if (/live|cams|uniform|same|model|grid/.test(q)) {
    answer =
      "Open-Meteo CAMS runs on an ~11 km global atmospheric grid, so stations 2–4 km apart inside NW Delhi naturally share a close baseline value while varying sharply across morning hours (e.g. 09:00 -> 13:00 lifting). Switch to REPLAY · 2024 CPCB to inspect genuine sub-2km station variance and Wazirpur/Rohini dispersion.";
    bulletPoints.push(`Stations: ${readingsLine}`);
    bulletPoints.push(`Current call: ${ctx.headline}`);
  } else {
    answer = `${ctx.headline} — ${ctx.reasonSummary}`;
    bulletPoints.push(`Focus: ${ground} @ ${slotLabel}`);
    if (ctx.routeSummary) bulletPoints.push(`Route: ${ctx.routeSummary}`);
    bulletPoints.push(`Stations: ${readingsLine}`);
  }

  return CoachAnswerResponseSchema.parse({
    requestId,
    answer,
    bulletPoints,
    whatsappDraft,
    engine: "DETERMINISTIC_GROUNDED_LOCAL",
    modelId: "overcast-xi-grounded-policy-v1",
    groundedDisclaimer: DISCLAIMER,
  });
}

async function askBedrockConverse(
  req: CoachQuestionRequest,
  requestId: string
): Promise<CoachAnswerResponse> {
  const client = new BedrockRuntimeClient({
    region: process.env.BEDROCK_REGION ?? process.env.AWS_REGION ?? "ap-southeast-2",
  });
  const systemText =
    "You are the Overcast XI Cricket Air & Logistics Coach. Answer the captain concisely using ONLY numbers present in the JSON context. Never invent measurements, never claim health safety, and never claim live DDA bookings exist. Return valid JSON ONLY with keys: answer (string), bulletPoints (string[]), whatsappDraft (string).";

  const resp = await client.send(
    new ConverseCommand({
      modelId: DEFAULT_BEDROCK_MODEL_ID,
      system: [{ text: systemText }],
      messages: [
        {
          role: "user",
          content: [{ text: JSON.stringify(req) }],
        },
      ],
      inferenceConfig: {
        maxTokens: 450,
        temperature: 0.2,
      },
    })
  );

  const rawText =
    resp.output?.message?.content
      ?.map((b) => ("text" in b ? b.text ?? "" : ""))
      .join("")
      .trim() ?? "";
  const jsonMatch = /\{[\s\S]*\}/.exec(rawText);
  if (!jsonMatch) throw new Error("Non-JSON Bedrock output");
  const parsed = JSON.parse(jsonMatch[0]) as {
    answer?: string;
    bulletPoints?: string[];
    whatsappDraft?: string;
  };
  return CoachAnswerResponseSchema.parse({
    requestId,
    answer: parsed.answer ?? "Unable to summarize.",
    bulletPoints: Array.isArray(parsed.bulletPoints) ? parsed.bulletPoints.slice(0, 4) : [],
    whatsappDraft: parsed.whatsappDraft ?? req.contextSummary.headline,
    engine: "AWS_BEDROCK_CONVERSE",
    modelId: DEFAULT_BEDROCK_MODEL_ID,
    groundedDisclaimer: DISCLAIMER,
  });
}

export async function handleCoachEvent(
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2> {
  const startedMs = Date.now();
  const requestId = event.requestContext?.requestId || randomUUID();
  const method = event.requestContext?.http?.method ?? "POST";
  const path = event.rawPath ?? "/";
  const origin = event.headers?.origin;

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(origin), body: "" };
  }

  if (method !== "POST" || (path !== "/api/coach" && path !== "/coach")) {
    return jsonResponse(404, { error: "Coach route not found", requestId }, origin);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(event.body ?? "{}");
  } catch {
    return jsonResponse(400, { error: "Malformed JSON body", requestId }, origin);
  }

  const req = CoachQuestionRequestSchema.safeParse(parsedBody);
  if (!req.success) {
    return jsonResponse(
      400,
      { error: req.error.issues.map((i) => i.message).join("; "), requestId },
      origin
    );
  }

  let response: CoachAnswerResponse;
  if (process.env.ENABLE_BEDROCK_COACH === "true") {
    try {
      response = await askBedrockConverse(req.data, requestId);
    } catch {
      response = buildDeterministicCoachAnswer(req.data, requestId);
    }
  } else {
    response = buildDeterministicCoachAnswer(req.data, requestId);
  }

  const handlerMs = Date.now() - startedMs;
  telemetry.record({
    timestampUtc: new Date().toISOString(),
    requestId,
    route: "POST /coach",
    snapshotId: req.data.snapshotId ?? null,
    cacheKey: response.engine,
    cacheStatus: "BYPASS",
    status: 200,
    handlerMs,
    uniqueEvidenceCount: req.data.contextSummary.stationReadings?.length ?? null,
    recommendationState: response.engine,
    reasonCodes: [],
  });

  return jsonResponse(200, response, origin, {
    "x-overcast-request-id": requestId,
    "x-overcast-handler-ms": String(handlerMs),
  });
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> =>
  handleCoachEvent(event);
