import type {
  NetsBriefResponse,
  NetsCommuteResponse,
  NetsPlanViewResponse,
} from "@overcast-xi/shared";
import { signedAwsFetch, type SignedAwsFetchOptions, type SignedAwsFetchResult } from "./awsSigV4.js";

const DEFAULT_REGION = process.env.AWS_REGION ?? "ap-southeast-2";
const DEFAULT_MANTLE_MODEL = process.env.BEDROCK_MANTLE_MODEL ?? "mistral.ministral-3-14b-instruct";
const FALLBACK_MANTLE_MODEL = "qwen.qwen3-coder-30b-a3b-instruct";

export type SigV4Fetcher = (opts: SignedAwsFetchOptions) => Promise<SignedAwsFetchResult<any>>;

const TRIVIAL_ALLOWED_NUMBERS = new Set([0, 1, 2, 2.5, 5, 11, 13, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 45, 75, 2024, 2025, 2026]);

export function verifyBriefGrounding(
  texts: string[],
  allowedNumbers: number[]
): { verified: boolean; unverifiedNumbers: number[] } {
  const unverifiedNumbers: number[] = [];
  const joined = texts.join(" ");
  // Ignore PM2.5 subscript literal "2.5" and clock times like 11:00 / 1:00
  const scrubbed = joined
    .replace(/PM\s*2\.5/gi, "PM_FINE")
    .replace(/\b\d{1,2}:\d{2}\b/g, "CLOCK_TIME");

  const matches = scrubbed.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const token of matches) {
    const num = Number(token);
    if (!Number.isFinite(num) || num < 10) continue;
    if (TRIVIAL_ALLOWED_NUMBERS.has(num)) continue;
    const matched = allowedNumbers.some((allowed) => Math.abs(allowed - num) <= 0.6);
    if (!matched) {
      unverifiedNumbers.push(num);
    }
  }
  return {
    verified: unverifiedNumbers.length === 0,
    unverifiedNumbers,
  };
}

function buildDeterministicBrief(view: NetsPlanViewResponse): {
  whatsappEn: string;
  whatsappHi: string;
  parentNoteEn: string;
} {
  const pmText = view.forecastPm25 !== null ? `${view.forecastPm25.toFixed(1)} µg/m³` : "unavailable";
  const limitText = `${view.teamLimitUgm3.toFixed(1)} µg/m³`;
  if (view.state === "CALLED_OFF") {
    return {
      whatsappEn: `Overcast XI update (rev ${view.revision}): ${view.venueName} practice on ${view.labelIst} is CALLED OFF. AWS Cedar returned DENY (${pmText} vs ${limitText} team rule). Wait for a new message before leaving home.`,
      whatsappHi: `ओवरकास्ट XI अपडेट (संशोधन ${view.revision}): ${view.venueName} (${view.labelIst}) का अभ्यास रद्द कर दिया गया है। AWS Cedar निर्णय: DENY (${pmText} बनाम ${limitText} टीम सीमा)। अभी घर से न निकलें।`,
      parentNoteEn: `Practice for ${view.labelIst} at ${view.venueName} has been withdrawn by the captain (AWS Cedar DENY, revision ${view.revision}). Team rule only — not medical clearance.`,
    };
  }
  if (view.state === "PROVISIONAL") {
    return {
      whatsappEn: `Overcast XI update (rev ${view.revision}): ${view.venueName} (${view.labelIst}) is PROVISIONAL. City-scale forecast is ${pmText}, below your ${limitText} team rule (AWS Cedar ALLOW). Re-open the live link before leaving home.`,
      whatsappHi: `ओवरकास्ट XI अपडेट (संशोधन ${view.revision}): ${view.venueName} (${view.labelIst}) का अभ्यास अभी संभावित (PROVISIONAL) है। अनुमान ${pmText} है, जो ${limitText} टीम सीमा से कम है (AWS Cedar ALLOW)। निकलने से पहले लाइव लिंक फिर देखें।`,
      parentNoteEn: `Current city-scale forecast for ${view.labelIst} is ${pmText} vs the team's ${limitText} rule. This link re-verifies automatically on every open; team rule only — not medical clearance.`,
    };
  }
  return {
    whatsappEn: `Overcast XI update (rev ${view.revision}): Hold off on ${view.venueName} (${view.labelIst}). AWS Cedar returned DENY (${view.reason}; ${pmText} vs ${limitText} team rule). Wait for the captain before leaving home.`,
    whatsappHi: `ओवरकास्ट XI अपडेट (संशोधन ${view.revision}): ${view.venueName} (${view.labelIst}) के लिए अभी रुकें। AWS Cedar निर्णय: DENY (${pmText} बनाम ${limitText} टीम सीमा)। कप्तान के अगले संदेश की प्रतीक्षा करें।`,
    parentNoteEn: `Status for ${view.labelIst} is currently ${view.state} (${pmText} vs ${limitText} team rule). Please wait for a confirmed update before travelling. Team rule only — not medical clearance.`,
  };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function generateGroundedNetsBrief(
  view: NetsPlanViewResponse,
  opts?: { region?: string; modelId?: string; fetcher?: SigV4Fetcher }
): Promise<NetsBriefResponse> {
  const region = opts?.region ?? DEFAULT_REGION;
  const primaryModel = opts?.modelId ?? DEFAULT_MANTLE_MODEL;
  const fetcher: SigV4Fetcher = opts?.fetcher ?? signedAwsFetch;
  const startedAt = Date.now();
  const fallback = buildDeterministicBrief(view);

  const allowedNumbers: number[] = [view.teamLimitUgm3, view.revision, view.slotHour];
  if (view.forecastPm25 !== null) allowedNumbers.push(view.forecastPm25);
  const dayNum = Number(view.dateIst.split("-")[2] ?? "");
  if (Number.isFinite(dayNum) && dayNum > 0) allowedNumbers.push(dayNum);

  const canCallAws = Boolean(opts?.fetcher || (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY));
  if (!canCallAws) {
    return {
      planId: view.planId,
      engine: "DETERMINISTIC_GROUNDED_FALLBACK",
      modelId: "deterministic-template",
      groundingVerified: true,
      rejectedHallucination: false,
      latencyMs: Math.max(1, Date.now() - startedAt),
      generatedAtIso: new Date().toISOString(),
      ...fallback,
    };
  }

  const factsPayload = {
    venueName: view.venueName,
    slotLabelIst: view.labelIst,
    state: view.state,
    reason: view.reason,
    revision: view.revision,
    forecastPm25UgM3: view.forecastPm25,
    teamLimitUgM3: view.teamLimitUgm3,
    cedarDecision: view.cedarDecision,
    determiningPolicies: view.cedarDeterminingPolicyNames ?? view.cedarDeterminingPolicies,
  };

  const modelsToTry =
    primaryModel === FALLBACK_MANTLE_MODEL
      ? [primaryModel]
      : [primaryModel, FALLBACK_MANTLE_MODEL];

  let rejectedHallucination = false;

  for (const modelId of modelsToTry) {
    try {
      const res = await fetcher({
        service: "bedrock-mantle",
        host: `bedrock-mantle.${region}.api.aws`,
        method: "POST",
        path: "/v1/chat/completions",
        region,
        timeoutMs: 8000,
        body: {
          model: modelId,
          temperature: 0.1,
          max_tokens: 320,
          messages: [
            {
              role: "system",
              content:
                'You write concise, factual cricket-practice alerts for WhatsApp. Output STRICT JSON only with keys "whatsappEn", "whatsappHi" (natural Hindi in Devanagari), and "parentNoteEn". Use ONLY numbers present in the facts JSON. Never claim medical clearance. Keep each field under 240 characters.',
            },
            {
              role: "user",
              content: `Authoritative live AWS Cedar facts:\n${JSON.stringify(factsPayload)}`,
            },
          ],
        },
      });
      if (!res.ok) continue;

      const content = String(res.json?.choices?.[0]?.message?.content ?? "");
      const parsed = extractJsonObject(content);
      const whatsappEn = typeof parsed?.whatsappEn === "string" ? parsed.whatsappEn.trim() : "";
      const whatsappHi = typeof parsed?.whatsappHi === "string" ? parsed.whatsappHi.trim() : "";
      const parentNoteEn =
        typeof parsed?.parentNoteEn === "string" ? parsed.parentNoteEn.trim() : "";
      if (!whatsappEn || !whatsappHi || !parentNoteEn) continue;

      const verification = verifyBriefGrounding([whatsappEn, whatsappHi, parentNoteEn], allowedNumbers);
      if (!verification.verified) {
        rejectedHallucination = true;
        continue;
      }

      return {
        planId: view.planId,
        engine: "AWS_BEDROCK_MANTLE_LIVE",
        modelId,
        groundingVerified: true,
        rejectedHallucination: false,
        latencyMs: Math.max(1, Date.now() - startedAt),
        generatedAtIso: new Date().toISOString(),
        whatsappEn,
        whatsappHi,
        parentNoteEn,
      };
    } catch {
      // Try next Mantle model or safe deterministic fallback
    }
  }

  return {
    planId: view.planId,
    engine: "DETERMINISTIC_GROUNDED_FALLBACK",
    modelId: primaryModel,
    groundingVerified: true,
    rejectedHallucination,
    latencyMs: Math.max(1, Date.now() - startedAt),
    generatedAtIso: new Date().toISOString(),
    ...fallback,
  };
}

export function calculateRoundTripCommuteDose(params: {
  pm25Ugm3: number;
  oneWayDurationMin: number;
  ventilationM3PerHr?: number;
}): { roundTripCommuteDoseUg: number; n95CommuteDoseUg: number } {
  const ventilation = params.ventilationM3PerHr ?? 1.2;
  const roundTripHours = (Math.max(1, params.oneWayDurationMin) * 2) / 60;
  const rawDose = Math.max(0, params.pm25Ugm3) * ventilation * roundTripHours;
  return {
    roundTripCommuteDoseUg: Math.round(rawDose * 10) / 10,
    n95CommuteDoseUg: Math.round(rawDose * 0.1 * 10) / 10,
  };
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function computeCommuteExposure(params: {
  originQuery: string;
  venueLat: number;
  venueLon: number;
  venueName: string;
  pm25Ugm3: number;
  region?: string;
  fetcher?: SigV4Fetcher;
}): Promise<NetsCommuteResponse> {
  const region = params.region ?? DEFAULT_REGION;
  const fetcher: SigV4Fetcher = params.fetcher ?? signedAwsFetch;
  const startedAt = Date.now();
  const canCallAws = Boolean(params.fetcher || (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY));

  if (canCallAws) {
    try {
      const placeRes = await fetcher({
        service: "geo-places",
        host: `places.geo.${region}.amazonaws.com`,
        method: "POST",
        path: "/v2/search-text",
        region,
        timeoutMs: 6000,
        body: {
          QueryText: params.originQuery,
          BiasPosition: [params.venueLon, params.venueLat],
          MaxResults: 1,
        },
      });
      const item = placeRes.ok ? placeRes.json?.ResultItems?.[0] : null;
      const pos: unknown = item?.Position;
      if (Array.isArray(pos) && pos.length === 2 && Number.isFinite(pos[0]) && Number.isFinite(pos[1])) {
        const [originLon, originLat] = pos as [number, number];
        const originTitle = String(item?.Title ?? item?.Address?.Label ?? params.originQuery);

        const routeRes = await fetcher({
          service: "geo-routes",
          host: `routes.geo.${region}.amazonaws.com`,
          method: "POST",
          path: "/v2/routes",
          region,
          timeoutMs: 6000,
          body: {
            Origin: [originLon, originLat],
            Destination: [params.venueLon, params.venueLat],
            TravelMode: "Car",
          },
        });

        const legs: any[] = routeRes.ok ? routeRes.json?.Routes?.[0]?.Legs ?? [] : [];
        const totalDistM = legs.reduce(
          (sum, leg) => sum + Number(leg?.VehicleLegDetails?.Summary?.Overview?.Distance ?? leg?.Summary?.Distance ?? 0),
          0
        );
        const totalDurS = legs.reduce(
          (sum, leg) => sum + Number(leg?.VehicleLegDetails?.Summary?.Overview?.Duration ?? leg?.Summary?.Duration ?? 0),
          0
        );

        const distanceKm =
          totalDistM > 0
            ? Math.round((totalDistM / 1000) * 10) / 10
            : Math.round(haversineKm(originLat, originLon, params.venueLat, params.venueLon) * 1.3 * 10) / 10;
        const durationMin =
          totalDurS > 0 ? Math.max(1, Math.round(totalDurS / 60)) : Math.max(3, Math.round(distanceKm * 3));

        const doses = calculateRoundTripCommuteDose({
          pm25Ugm3: params.pm25Ugm3,
          oneWayDurationMin: durationMin,
        });

        return {
          engine: "AWS_LOCATION_LIVE",
          originQuery: params.originQuery,
          originTitle,
          venueName: params.venueName,
          distanceKm,
          durationMin,
          pm25Ugm3: Math.round(params.pm25Ugm3 * 10) / 10,
          ...doses,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
      }
    } catch {
      // Fall through to deterministic fallback
    }
  }

  const fallbackKm = 4.2;
  const fallbackMin = 14;
  const doses = calculateRoundTripCommuteDose({
    pm25Ugm3: params.pm25Ugm3,
    oneWayDurationMin: fallbackMin,
  });
  return {
    engine: "FALLBACK",
    originQuery: params.originQuery,
    originTitle: params.originQuery,
    venueName: params.venueName,
    distanceKm: fallbackKm,
    durationMin: fallbackMin,
    pm25Ugm3: Math.round(params.pm25Ugm3 * 10) / 10,
    ...doses,
    latencyMs: Math.max(1, Date.now() - startedAt),
  };
}

export function formatSchedulerName(planId: string): string {
  return `overcast-nets-${planId.replace(/[^a-f0-9]/gi, "").slice(0, 16)}`;
}

export function formatScheduleAtUtc(isoString: string): string {
  const date = new Date(isoString);
  // EventBridge Scheduler expects at(yyyy-mm-ddThh:mm:ss) with zero milliseconds or Z suffix.
  const isoNoMs = date.toISOString().replace(/\.\d{3}Z$/, "");
  return `at(${isoNoMs})`;
}

export async function armPracticeGuardSchedule(params: {
  planId: string;
  scheduledAtUtcIso: string;
  targetLambdaArn: string;
  roleArn: string;
  region?: string;
  fetcher?: SigV4Fetcher;
}): Promise<{ scheduleName: string; scheduleArn: string | null; status: "ARMED" | "SKIPPED"; scheduledAtUtc: string }> {
  const scheduleName = formatSchedulerName(params.planId);
  const region = params.region ?? DEFAULT_REGION;
  const fetcher: SigV4Fetcher = params.fetcher ?? signedAwsFetch;
  const targetTime = new Date(params.scheduledAtUtcIso);
  // Ensure one-time schedule is safely in the future (at least +2 min from now)
  const effectiveIso =
    targetTime.getTime() > Date.now() + 2 * 60_000
      ? params.scheduledAtUtcIso
      : new Date(Date.now() + 5 * 60_000).toISOString();

  if (!params.targetLambdaArn || !params.roleArn) {
    return { scheduleName, scheduleArn: null, status: "SKIPPED", scheduledAtUtc: effectiveIso };
  }

  try {
    const res = await fetcher({
      service: "scheduler",
      host: `scheduler.${region}.amazonaws.com`,
      method: "POST",
      path: `/schedules/${scheduleName}`,
      region,
      timeoutMs: 5000,
      body: {
        ActionAfterCompletion: "DELETE",
        ClientToken: `arm-${scheduleName}`,
        Description: `Overcast XI pre-practice Cedar re-check for ${params.planId.slice(0, 12)}`,
        FlexibleTimeWindow: { Mode: "OFF" },
        ScheduleExpression: formatScheduleAtUtc(effectiveIso),
        ScheduleExpressionTimezone: "UTC",
        State: "ENABLED",
        Target: {
          Arn: params.targetLambdaArn,
          RoleArn: params.roleArn,
          Input: JSON.stringify({
            kind: "EVENT_NETS_SCHEDULED_RECHECK",
            planId: params.planId,
          }),
        },
      },
    });
    if (res.ok || res.status === 409) {
      return {
        scheduleName,
        scheduleArn: typeof res.json?.ScheduleArn === "string" ? res.json.ScheduleArn : null,
        status: "ARMED",
        scheduledAtUtc: effectiveIso,
      };
    }
  } catch {
    // Non-fatal: do not block captain card creation if scheduler call fails transiently
  }
  return { scheduleName, scheduleArn: null, status: "SKIPPED", scheduledAtUtc: effectiveIso };
}

export async function disarmPracticeGuardSchedule(params: {
  scheduleName: string;
  region?: string;
  fetcher?: SigV4Fetcher;
}): Promise<boolean> {
  if (!params.scheduleName) return false;
  const region = params.region ?? DEFAULT_REGION;
  const fetcher: SigV4Fetcher = params.fetcher ?? signedAwsFetch;
  try {
    const res = await fetcher({
      service: "scheduler",
      host: `scheduler.${region}.amazonaws.com`,
      method: "DELETE",
      path: `/schedules/${params.scheduleName}`,
      query: { clientToken: `del-${params.scheduleName}-${Date.now()}` },
      region,
      timeoutMs: 5000,
    });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}
