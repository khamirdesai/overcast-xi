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
] as const;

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
      : `Denied: emergency SNS broadcast blocked while PM2.5 (${pm25Now} µg/m³) < conformal gate (${conformalGateUgM3} µg/m³) without override.`;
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
      reason: `Allowed: ${cohortCount}/${fanoutLimit} cohorts within SSM fanoutLimit & conformal gate (${conformalGateUgM3} µg/m³).`,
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

/**
 * Evaluates swarm authorization against live Amazon Verified Permissions (AWS Cedar).
 * CRITICAL: Passes strictly integer 64-bit Cedar Long values ({ long: Math.round(n) }).
 * If AVP_POLICY_STORE_ID is configured and the AWS call fails, FAILS CLOSED (DENY).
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
    const determiningPolicies = (res.determiningPolicies ?? [])
      .map((p) => p.policyId ?? "unknown-policy")
      .filter(Boolean);

    // Annotate human-readable rule name when policy IDs are AVP-generated UUIDs
    const matchedLabels =
      decision === "ALLOW"
        ? input.action === "RecordCheckin"
          ? ["PermitCohortCheckin"]
          : ["PermitSwarmDispatch"]
        : [
            ...(cohortCount > fanoutLimit ? ["ForbidExcessiveFanout"] : []),
            ...(publishSns && pm25Now < conformalGateUgM3 && !overrideAuthorized
              ? ["ForbidUnverifiedSnsEmergency"]
              : []),
          ];

    const reason =
      decision === "ALLOW"
        ? `AVP Cedar ALLOW (${policyStoreId}): ${cohortCount}/${fanoutLimit} cohorts authorized under conformal gate ${conformalGateUgM3} µg/m³.`
        : matchedLabels.includes("ForbidExcessiveFanout")
        ? `AVP Cedar DENY (${policyStoreId}): ForbidExcessiveFanout — ${cohortCount} cohorts exceeds SSM fanoutLimit (${fanoutLimit}).`
        : matchedLabels.includes("ForbidUnverifiedSnsEmergency")
        ? `AVP Cedar DENY (${policyStoreId}): ForbidUnverifiedSnsEmergency — PM2.5 (${pm25Now} µg/m³) < gate (${conformalGateUgM3} µg/m³) with publishSns=true.`
        : `AVP Cedar DENY (${policyStoreId}): fail-closed default deny (no permit policy matched).`;

    return {
      decision,
      engine: "AWS_VERIFIED_PERMISSIONS_LIVE",
      policyStoreId,
      action: input.action,
      determiningPolicies: matchedLabels.length > 0 ? [...matchedLabels, ...determiningPolicies] : determiningPolicies,
      reason,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context,
    };
  } catch (err) {
    // Strictly fail closed when live AVP policy store is configured
    return {
      decision: "DENY",
      engine: "AWS_VERIFIED_PERMISSIONS_LIVE",
      policyStoreId,
      action: input.action,
      determiningPolicies: ["FailClosedErrorGuard"],
      reason: `Fail-closed AVP error: ${err instanceof Error ? err.message : String(err)}`,
      latencyMs: Math.max(1, Date.now() - start),
      evaluatedAtUtc,
      context,
    };
  }
}
