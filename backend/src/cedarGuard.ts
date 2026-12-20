import {
  IsAuthorizedCommand,
  VerifiedPermissionsClient,
  type AttributeValue,
} from "@aws-sdk/client-verifiedpermissions";
import type { CedarPolicyDecision } from "@overcast-xi/shared";

const REGION = process.env.AWS_REGION ?? "ap-southeast-2";

export const CEDAR_POLICY_IDS = [
  "PermitSwarmDispatch",
  "ForbidExcessiveFanout",
  "ForbidUnverifiedSnsEmergency",
  "PermitCohortCheckin",
  "PermitDisplayPracticePlan",
  "ForbidDisplayCancelledPlan",
  "ForbidDisplayStaleForecast",
  "ForbidDisplayAboveTeamLimit",
  "ForbidDisplayElapsedSlot",
  "PermitCancelPracticePlan",
] as const;

export function resolvePolicyNames(policyIds: string[]): string[] {
  const rawMap = process.env.AVP_POLICY_ID_MAP;
  let idMap: Record<string, string> = {};
  if (rawMap) {
    try {
      idMap = JSON.parse(rawMap) as Record<string, string>;
    } catch {
      idMap = {};
    }
  }
  return policyIds.map((id) => idMap[id] ?? id);
}

export interface CedarEvalInput {
  cityKey: string;
  action: "DispatchSwarmWave" | "RecordCheckin";
  cohortCount: number;
  fanoutLimit: number;
  pm25Now: number;
  conformalGateUgM3: number;
  publishSns: boolean;
  overrideAuthorized?: boolean;
  principalId?: string;
}

export interface PracticePlanCedarInput {
  planId: string;
  planOpen: boolean;
  slotInFuture: boolean;
  forecastPresent: boolean;
  forecastFresh: boolean;
  forecastDeciUgM3: number;
  teamLimitDeciUgM3: number;
}

let avpClient: VerifiedPermissionsClient | null = null;
function getAvp(): VerifiedPermissionsClient {
  return (avpClient ??= new VerifiedPermissionsClient({ region: REGION }));
}

function toSafeLong(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val);
}

/**
 * Deterministic fail-closed local mirror of policies/overcast-xi.cedar.
 * Used when AVP_POLICY_STORE_ID is unset (local development & unit tests).
 */
export function evaluateLocalCedar(input: CedarEvalInput): CedarPolicyDecision {
  const start = Date.now();
  const cohortCount = toSafeLong(input.cohortCount);
  const fanoutLimit = toSafeLong(input.fanoutLimit);
  const pm25Now = toSafeLong(input.pm25Now);
  const conformalGateUgM3 = toSafeLong(input.conformalGateUgM3);
  const publishSns = Boolean(input.publishSns);
  const overrideAuthorized = Boolean(input.overrideAuthorized);
  const evaluatedAtUtc = new Date().toISOString();
  const context: Record<string, number | boolean> = {
    cohortCount,
    fanoutLimit,
    pm25Now,
    conformalGateUgM3,
    publishSns,
    overrideAuthorized,
  };

  if (input.action === "RecordCheckin") {
    return {
      decision: "ALLOW",
      engine: "LOCAL_CEDAR_FALLBACK",
      policyStoreId: "local-cedar-mirror",
      action: input.action,
      determiningPolicies: ["PermitCohortCheckin"],
      reason: "Individual clean-window cohort check-in permitted by PermitCohortCheckin.",
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context,
    };
  }

  // Evaluate FORBID rules first (Cedar forbid-overrides-permit semantics)
  const forbids: string[] = [];
  if (cohortCount > fanoutLimit) {
    forbids.push("ForbidExcessiveFanout");
  }
  if (publishSns && pm25Now < conformalGateUgM3 && !overrideAuthorized) {
    forbids.push("ForbidUnverifiedSnsEmergency");
  }

  if (forbids.length > 0) {
    const reason = forbids.includes("ForbidExcessiveFanout")
      ? `Denied: requested ${cohortCount} cohorts exceeds SSM fanoutLimit (${fanoutLimit}).`
      : `Denied: emergency SNS broadcast blocked while PM2.5 (${pm25Now} µg/m³) < demo threshold (${conformalGateUgM3} µg/m³) without override.`;
    return {
      decision: "DENY",
      engine: "LOCAL_CEDAR_FALLBACK",
      policyStoreId: "local-cedar-mirror",
      action: input.action,
      determiningPolicies: forbids,
      reason,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context,
    };
  }

  // Permit rule check (fail closed by default)
  if (cohortCount > 0 && cohortCount <= fanoutLimit && conformalGateUgM3 > 0) {
    return {
      decision: "ALLOW",
      engine: "LOCAL_CEDAR_FALLBACK",
      policyStoreId: "local-cedar-mirror",
      action: input.action,
      determiningPolicies: ["PermitSwarmDispatch"],
      reason: `Allowed: ${cohortCount}/${fanoutLimit} cohorts within SSM fanoutLimit & demo threshold (${conformalGateUgM3} µg/m³).`,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context,
    };
  }

  return {
    decision: "DENY",
    engine: "LOCAL_CEDAR_FALLBACK",
    policyStoreId: "local-cedar-mirror",
    action: input.action,
    determiningPolicies: [],
    reason: `Fail-closed deny: no permit rule matched (cohortCount=${cohortCount}, fanoutLimit=${fanoutLimit}, conformalGateUgM3=${conformalGateUgM3}).`,
    latencyMs: Math.max(1, Date.now() - start),
    evaluatedAtUtc,
    context,
  };
}

export interface CancelPlanCedarInput {
  planId: string;
  tokenVerified: boolean;
  planOpen: boolean;
}

/**
 * Local deterministic mirror for DisplayPracticePlan (tenths-of-ug/m3 Long comparison).
 * Evaluates all 4 explicit FORBID rules first (Cedar forbid-overrides-permit semantics).
 */
export function evaluateLocalPracticePlanCedar(
  input: PracticePlanCedarInput
): CedarPolicyDecision {
  const start = Date.now();
  const forecastDeciUgM3 = toSafeLong(input.forecastDeciUgM3);
  const teamLimitDeciUgM3 = toSafeLong(input.teamLimitDeciUgM3);
  const context: Record<string, number | boolean> = {
    planOpen: Boolean(input.planOpen),
    slotInFuture: Boolean(input.slotInFuture),
    forecastPresent: Boolean(input.forecastPresent),
    forecastFresh: Boolean(input.forecastFresh),
    forecastDeciUgM3,
    teamLimitDeciUgM3,
  };

  const forbids: string[] = [];
  if (!input.planOpen) forbids.push("ForbidDisplayCancelledPlan");
  if (!input.forecastFresh || !input.forecastPresent) forbids.push("ForbidDisplayStaleForecast");
  if (forecastDeciUgM3 >= teamLimitDeciUgM3) forbids.push("ForbidDisplayAboveTeamLimit");
  if (!input.slotInFuture) forbids.push("ForbidDisplayElapsedSlot");

  if (forbids.length > 0) {
    return {
      decision: "DENY",
      engine: "LOCAL_CEDAR_FALLBACK",
      policyStoreId: "local-cedar-mirror",
      action: "DisplayPracticePlan",
      determiningPolicies: forbids,
      reason: `Explicit Cedar forbid: ${forbids.join(", ")}.`,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc: new Date().toISOString(),
      context,
    };
  }

  const allowed =
    teamLimitDeciUgM3 > 0 &&
    forecastDeciUgM3 >= 0 &&
    forecastDeciUgM3 < teamLimitDeciUgM3;

  return {
    decision: allowed ? "ALLOW" : "DENY",
    engine: "LOCAL_CEDAR_FALLBACK",
    policyStoreId: "local-cedar-mirror",
    action: "DisplayPracticePlan",
    determiningPolicies: allowed ? ["PermitDisplayPracticePlan"] : [],
    reason: allowed
      ? `Allowed: plan open, forecast fresh & ${(forecastDeciUgM3 / 10).toFixed(1)} < ${(teamLimitDeciUgM3 / 10).toFixed(1)} µg/m³ team limit.`
      : "Fail-closed deny: DisplayPracticePlan preconditions not met.",
    latencyMs: Math.max(1, Date.now() - start),
    evaluatedAtUtc: new Date().toISOString(),
    context,
  };
}

/**
 * Local mirror for CancelPracticePlan (captain HMAC-verified cancellation).
 */
export function evaluateLocalCancelPracticePlanCedar(
  input: CancelPlanCedarInput
): CedarPolicyDecision {
  const start = Date.now();
  const tokenVerified = Boolean(input.tokenVerified);
  const planOpen = Boolean(input.planOpen);
  const allowed = tokenVerified && planOpen;
  return {
    decision: allowed ? "ALLOW" : "DENY",
    engine: "LOCAL_CEDAR_FALLBACK",
    policyStoreId: "local-cedar-mirror",
    action: "CancelPracticePlan",
    determiningPolicies: allowed ? ["PermitCancelPracticePlan"] : [],
    reason: allowed
      ? "Allowed: captain HMAC token verified and plan is OPEN."
      : "Fail-closed deny: valid captain token and OPEN plan required.",
    latencyMs: Math.max(1, Date.now() - start),
    evaluatedAtUtc: new Date().toISOString(),
    context: { tokenVerified, planOpen },
  };
}

/**
 * Evaluates captain cancellation against live Amazon Verified Permissions (AWS Cedar).
 */
export async function evaluateCancelPracticePlan(
  input: CancelPlanCedarInput
): Promise<CedarPolicyDecision> {
  const policyStoreId = process.env.AVP_POLICY_STORE_ID ?? "";
  if (!policyStoreId) {
    return evaluateLocalCancelPracticePlanCedar(input);
  }

  const start = Date.now();
  const tokenVerified = Boolean(input.tokenVerified);
  const planOpen = Boolean(input.planOpen);
  const evaluatedAtUtc = new Date().toISOString();

  try {
    const res = await getAvp().send(
      new IsAuthorizedCommand({
        policyStoreId,
        principal: {
          entityType: "OvercastXI::User",
          entityId: "captain",
        },
        action: {
          actionType: "OvercastXI::Action",
          actionId: "CancelPracticePlan",
        },
        resource: {
          entityType: "OvercastXI::PracticePlan",
          entityId: input.planId,
        },
        context: {
          contextMap: {
            tokenVerified: { boolean: tokenVerified },
            planOpen: { boolean: planOpen },
          },
        },
      })
    );
    const decision: "ALLOW" | "DENY" = res.decision === "ALLOW" ? "ALLOW" : "DENY";
    const avpPolicyIds = (res.determiningPolicies ?? [])
      .map((p) => p.policyId ?? "")
      .filter(Boolean);
    const names = resolvePolicyNames(avpPolicyIds);
    return {
      decision,
      engine: "AWS_VERIFIED_PERMISSIONS_LIVE",
      policyStoreId,
      action: "CancelPracticePlan",
      determiningPolicies: avpPolicyIds,
      reason:
        decision === "ALLOW"
          ? `AVP Cedar ALLOW (${policyStoreId}): ${names.join(", ") || "CancelPracticePlan permitted"}.`
          : `AVP Cedar DENY (${policyStoreId}): ${names.join(", ") || "default fail-closed deny"}.`,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context: { tokenVerified, planOpen },
    };
  } catch (err) {
    const errName = err instanceof Error ? err.name : "AvpError";
    return {
      decision: "DENY",
      engine: "AWS_VERIFIED_PERMISSIONS_ERROR",
      policyStoreId,
      action: "CancelPracticePlan",
      determiningPolicies: [],
      errorCode: errName,
      reason: `Fail-closed AVP error (${errName}): ${err instanceof Error ? err.message : String(err)}`,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context: { tokenVerified, planOpen },
    };
  }
}

/**
 * Evaluates swarm authorization against live Amazon Verified Permissions (AWS Cedar).
 * Distinguishes AVP service exceptions (AWS_VERIFIED_PERMISSIONS_ERROR) from deliberate DENY.
 */
export async function evaluateSwarmPolicy(
  input: CedarEvalInput
): Promise<CedarPolicyDecision> {
  const policyStoreId = process.env.AVP_POLICY_STORE_ID ?? "";
  if (!policyStoreId) {
    return evaluateLocalCedar(input);
  }

  const start = Date.now();
  const cohortCount = toSafeLong(input.cohortCount);
  const fanoutLimit = toSafeLong(input.fanoutLimit);
  const pm25Now = toSafeLong(input.pm25Now);
  const conformalGateUgM3 = toSafeLong(input.conformalGateUgM3);
  const publishSns = Boolean(input.publishSns);
  const overrideAuthorized = Boolean(input.overrideAuthorized);
  const evaluatedAtUtc = new Date().toISOString();

  const context: Record<string, number | boolean> = {
    cohortCount,
    fanoutLimit,
    pm25Now,
    conformalGateUgM3,
    publishSns,
    overrideAuthorized,
  };

  const contextMap: Record<string, AttributeValue> = {
    cohortCount: { long: cohortCount },
    fanoutLimit: { long: fanoutLimit },
    pm25Now: { long: pm25Now },
    conformalGateUgM3: { long: conformalGateUgM3 },
    publishSns: { boolean: publishSns },
    overrideAuthorized: { boolean: overrideAuthorized },
  };

  try {
    const res = await getAvp().send(
      new IsAuthorizedCommand({
        policyStoreId,
        principal: {
          entityType: "OvercastXI::User",
          entityId: input.principalId || "judge-dispatcher",
        },
        action: {
          actionType: "OvercastXI::Action",
          actionId: input.action,
        },
        resource: {
          entityType: "OvercastXI::City",
          entityId: input.cityKey || "new-delhi",
        },
        context: { contextMap },
      })
    );

    const decision: "ALLOW" | "DENY" = res.decision === "ALLOW" ? "ALLOW" : "DENY";
    const avpPolicyIds = (res.determiningPolicies ?? [])
      .map((p) => p.policyId ?? "")
      .filter(Boolean);

    const reason =
      decision === "ALLOW"
        ? `AVP Cedar ALLOW (${policyStoreId}): ${avpPolicyIds.join(", ") || "permitted"}.`
        : avpPolicyIds.length > 0
        ? `AVP Cedar DENY (${policyStoreId}): denied by policy ${avpPolicyIds.join(", ")}.`
        : `AVP Cedar DENY (${policyStoreId}): fail-closed default deny (no permit policy matched).`;

    return {
      decision,
      engine: "AWS_VERIFIED_PERMISSIONS_LIVE",
      policyStoreId,
      action: input.action,
      determiningPolicies: avpPolicyIds,
      reason,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context,
    };
  } catch (err) {
    const errName = err instanceof Error ? err.name : "AvpError";
    return {
      decision: "DENY",
      engine: "AWS_VERIFIED_PERMISSIONS_ERROR",
      policyStoreId,
      action: input.action,
      determiningPolicies: [],
      errorCode: errName,
      reason: `Fail-closed AVP error (${errName}): ${err instanceof Error ? err.message : String(err)}`,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context,
    };
  }
}

/**
 * Evaluates whether a public player card may display a tentative practice instruction.
 * Uses exact tenths-of-ug/m3 integers (Cedar Long) and returns real AVP policy IDs.
 */
export async function evaluateDisplayPracticePlan(
  input: PracticePlanCedarInput
): Promise<CedarPolicyDecision> {
  const policyStoreId = process.env.AVP_POLICY_STORE_ID ?? "";
  if (!policyStoreId) {
    return evaluateLocalPracticePlanCedar(input);
  }

  const start = Date.now();
  const forecastDeciUgM3 = toSafeLong(input.forecastDeciUgM3);
  const teamLimitDeciUgM3 = toSafeLong(input.teamLimitDeciUgM3);
  const evaluatedAtUtc = new Date().toISOString();

  const context: Record<string, number | boolean> = {
    planOpen: Boolean(input.planOpen),
    slotInFuture: Boolean(input.slotInFuture),
    forecastPresent: Boolean(input.forecastPresent),
    forecastFresh: Boolean(input.forecastFresh),
    forecastDeciUgM3,
    teamLimitDeciUgM3,
  };

  const contextMap: Record<string, AttributeValue> = {
    planOpen: { boolean: Boolean(input.planOpen) },
    slotInFuture: { boolean: Boolean(input.slotInFuture) },
    forecastPresent: { boolean: Boolean(input.forecastPresent) },
    forecastFresh: { boolean: Boolean(input.forecastFresh) },
    forecastDeciUgM3: { long: forecastDeciUgM3 },
    teamLimitDeciUgM3: { long: teamLimitDeciUgM3 },
  };

  try {
    const res = await getAvp().send(
      new IsAuthorizedCommand({
        policyStoreId,
        principal: {
          entityType: "OvercastXI::User",
          entityId: "public-player",
        },
        action: {
          actionType: "OvercastXI::Action",
          actionId: "DisplayPracticePlan",
        },
        resource: {
          entityType: "OvercastXI::PracticePlan",
          entityId: input.planId,
        },
        context: { contextMap },
      })
    );

    const decision: "ALLOW" | "DENY" = res.decision === "ALLOW" ? "ALLOW" : "DENY";
    const avpPolicyIds = (res.determiningPolicies ?? [])
      .map((p) => p.policyId ?? "")
      .filter(Boolean);

    return {
      decision,
      engine: "AWS_VERIFIED_PERMISSIONS_LIVE",
      policyStoreId,
      action: "DisplayPracticePlan",
      determiningPolicies: avpPolicyIds,
      reason:
        decision === "ALLOW"
          ? `AVP Cedar ALLOW (${policyStoreId}): ${avpPolicyIds.join(", ") || "DisplayPracticePlan permitted"}.`
          : `AVP Cedar DENY (${policyStoreId}): ${avpPolicyIds.join(", ") || "default fail-closed deny"}.`,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context,
    };
  } catch (err) {
    const errName = err instanceof Error ? err.name : "AvpError";
    return {
      decision: "DENY",
      engine: "AWS_VERIFIED_PERMISSIONS_ERROR",
      policyStoreId,
      action: "DisplayPracticePlan",
      determiningPolicies: [],
      errorCode: errName,
      reason: `Fail-closed AVP error (${errName}): ${err instanceof Error ? err.message : String(err)}`,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context,
    };
  }
}
