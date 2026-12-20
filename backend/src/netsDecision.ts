import type {
  CedarPolicyDecision,
  NetsForecastSlot,
  NetsPlanState,
  NetsReasonCode,
} from "@overcast-xi/shared";

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const STALE_THRESHOLD_MINUTES = 75;
export const MAX_FUTURE_SKEW_MINUTES = 5;
export const PITAMPURA_VENUE_NAME = "Pitampura Sports Complex";
export const PITAMPURA_LAT = 28.699793;
export const PITAMPURA_LON = 77.165453;
export const NETS_FORECAST_SOURCE = "CAMS_GLOBAL";
export const NETS_RESOLUTION_NOTE =
  "City-scale CAMS forecast (~45 km global grid). Team rule only — not medical clearance.";

export function toIstDateString(epochMs: number): string {
  const d = new Date(epochMs + IST_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDaysToIstDate(dateIst: string, days: number): string {
  const [y, m, d] = dateIst.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(
    dt.getUTCDate()
  ).padStart(2, "0")}`;
}

export function slotStartEpochMs(dateIst: string, slotHour: 11 | 13): number {
  const [y, m, d] = dateIst.split("-").map(Number);
  return Date.UTC(y, m - 1, d, slotHour, 0, 0, 0) - IST_OFFSET_MS;
}

export function slotKeyOf(dateIst: string, slotHour: 11 | 13): string {
  return `${dateIst}T${String(slotHour).padStart(2, "0")}:00`;
}

export function scheduledAtIstIso(dateIst: string, slotHour: 11 | 13): string {
  return `${dateIst}T${String(slotHour).padStart(2, "0")}:00:00+05:30`;
}

export function formatSlotLabelIst(dateIst: string, slotHour: 11 | 13): string {
  const [y, m, d] = dateIst.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getUTCDay()];
  const month = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ][dt.getUTCMonth()];
  const hrLabel = slotHour === 11 ? "11:00 AM" : "1:00 PM";
  return `${weekday}, ${d} ${month} · ${hrLabel} IST`;
}

export function isEligibleFutureSlot(
  dateIst: string,
  slotHour: 11 | 13,
  nowMs: number = Date.now()
): boolean {
  const todayIst = toIstDateString(nowMs);
  const tomorrowIst = addDaysToIstDate(todayIst, 1);
  if (dateIst !== todayIst && dateIst !== tomorrowIst) return false;
  return slotStartEpochMs(dateIst, slotHour) > nowMs;
}

export function sanitizePm25(val: unknown): number | null {
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) return null;
  return Math.round(val * 10) / 10;
}

export function toDeciUgM3(val: number): number {
  return Math.round(val * 10);
}

export interface ForecastFreshnessResult {
  fresh: boolean;
  ageMinutes: number | null;
  futureSkewed: boolean;
}

export function evaluateForecastFreshness(
  fetchedAtEpochSec: number | null,
  nowMs: number = Date.now()
): ForecastFreshnessResult {
  if (fetchedAtEpochSec == null || !Number.isFinite(fetchedAtEpochSec) || fetchedAtEpochSec <= 0) {
    return { fresh: false, ageMinutes: null, futureSkewed: false };
  }
  const ageMinutes = (nowMs - fetchedAtEpochSec * 1000) / 60_000;
  if (ageMinutes < -MAX_FUTURE_SKEW_MINUTES) {
    return { fresh: false, ageMinutes: Math.round(ageMinutes), futureSkewed: true };
  }
  const fresh = ageMinutes < STALE_THRESHOLD_MINUTES;
  return { fresh, ageMinutes: Math.max(0, Math.round(ageMinutes)), futureSkewed: false };
}

export function buildEligibleSlots(
  slotMap: Record<string, number | undefined>,
  nowMs: number = Date.now()
): NetsForecastSlot[] {
  const todayIst = toIstDateString(nowMs);
  const tomorrowIst = addDaysToIstDate(todayIst, 1);
  const out: NetsForecastSlot[] = [];
  for (const dateIst of [todayIst, tomorrowIst]) {
    for (const slotHour of [11, 13] as const) {
      if (!isEligibleFutureSlot(dateIst, slotHour, nowMs)) continue;
      const key = slotKeyOf(dateIst, slotHour);
      const raw = slotMap[key];
      out.push({
        dateIst,
        slotHour,
        slotKey: key,
        scheduledAtIst: scheduledAtIstIso(dateIst, slotHour),
        labelIst: formatSlotLabelIst(dateIst, slotHour),
        forecastPm25: sanitizePm25(raw),
      });
    }
  }
  return out;
}

export interface NetsEvaluationInput {
  planStatus: "OPEN" | "CALLED_OFF";
  dateIst: string;
  slotHour: 11 | 13;
  teamLimitUgm3: number;
  forecastPm25Raw: unknown;
  fetchedAtEpochSec: number | null;
  nowMs?: number;
}

export interface NetsContextSummary {
  planOpen: boolean;
  slotInFuture: boolean;
  forecastPresent: boolean;
  forecastFresh: boolean;
  futureSkewed: boolean;
  forecastPm25: number | null;
  forecastDeciUgM3: number;
  teamLimitDeciUgM3: number;
}

export function buildNetsCedarContext(input: NetsEvaluationInput): NetsContextSummary {
  const nowMs = input.nowMs ?? Date.now();
  const planOpen = input.planStatus === "OPEN";
  const slotInFuture = slotStartEpochMs(input.dateIst, input.slotHour) > nowMs;
  const forecastPm25 = sanitizePm25(input.forecastPm25Raw);
  const forecastPresent = forecastPm25 !== null;
  const freshness = evaluateForecastFreshness(input.fetchedAtEpochSec, nowMs);
  const teamLimitDeciUgM3 =
    Number.isFinite(input.teamLimitUgm3) && input.teamLimitUgm3 > 0
      ? toDeciUgM3(input.teamLimitUgm3)
      : 0;

  return {
    planOpen,
    slotInFuture,
    forecastPresent,
    forecastFresh: freshness.fresh,
    futureSkewed: freshness.futureSkewed,
    forecastPm25,
    forecastDeciUgM3: forecastPm25 !== null ? toDeciUgM3(forecastPm25) : -1,
    teamLimitDeciUgM3,
  };
}

export function deriveNetsPlanDecision(
  ctx: NetsContextSummary,
  cedar: CedarPolicyDecision
): { state: NetsPlanState; reason: NetsReasonCode; reasonText: string } {
  if (!ctx.planOpen) {
    return {
      state: "CALLED_OFF",
      reason: "CAPTAIN_CANCELLED",
      reasonText: "The captain withdrew this practice card. Wait for a new message before leaving home.",
    };
  }
  if (!ctx.slotInFuture) {
    return {
      state: "EXPIRED",
      reason: "SLOT_ELAPSED",
      reasonText: "This practice hour has already started or passed.",
    };
  }
  if (cedar.engine === "AWS_VERIFIED_PERMISSIONS_ERROR") {
    return {
      state: "HOLD",
      reason: "POLICY_UNAVAILABLE",
      reasonText: "Authorization check is temporarily unavailable. Holding safely until verified.",
    };
  }
  if (ctx.futureSkewed) {
    return {
      state: "HOLD",
      reason: "FORECAST_FUTURE_SKEW",
      reasonText: "Forecast timestamp failed sanity check (future-skewed). Wait before leaving.",
    };
  }
  if (!ctx.forecastPresent) {
    return {
      state: "HOLD",
      reason: "FORECAST_MISSING",
      reasonText: "No valid city-scale PM2.5 forecast is currently available for this hour.",
    };
  }
  if (!ctx.forecastFresh) {
    return {
      state: "HOLD",
      reason: "FORECAST_STALE",
      reasonText: `Forecast evidence is older than ${STALE_THRESHOLD_MINUTES} minutes. Holding until refreshed.`,
    };
  }
  if (ctx.forecastDeciUgM3 >= ctx.teamLimitDeciUgM3) {
    return {
      state: "HOLD",
      reason: "TEAM_LIMIT_REACHED",
      reasonText: `City-scale forecast (${(ctx.forecastDeciUgM3 / 10).toFixed(1)} µg/m³) reached or exceeded your team limit (${(ctx.teamLimitDeciUgM3 / 10).toFixed(1)} µg/m³).`,
    };
  }
  if (cedar.decision !== "ALLOW") {
    return {
      state: "HOLD",
      reason: "POLICY_DENIED",
      reasonText: "AWS Verified Permissions denied display of a provisional instruction.",
    };
  }
  return {
    state: "PROVISIONAL",
    reason: "BELOW_TEAM_LIMIT",
    reasonText: `Fresh city-scale forecast (${(ctx.forecastDeciUgM3 / 10).toFixed(1)} µg/m³) is below your team limit (${(ctx.teamLimitDeciUgM3 / 10).toFixed(1)} µg/m³). Re-checked on every open.`,
  };
}
