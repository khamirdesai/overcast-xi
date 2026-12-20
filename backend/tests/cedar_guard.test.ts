import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { describe, expect, it } from "vitest";
import { CedarPolicyDecisionSchema, SwarmDashboardResponseSchema } from "@overcast-xi/shared";
import {
  CEDAR_POLICY_IDS,
  evaluateLocalCancelPracticePlanCedar,
  evaluateLocalCedar,
  evaluateLocalPracticePlanCedar,
} from "../src/cedarGuard.js";
import { handleSwarmEvent } from "../src/swarmHandler.js";

function makeEvent(
  method: string,
  path: string,
  query?: Record<string, string>,
  body?: unknown
): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: "",
    queryStringParameters: query,
    headers: { "content-type": "application/json" },
    requestContext: {
      accountId: "local",
      apiId: "local",
      domainName: "localhost",
      domainPrefix: "localhost",
      http: {
        method,
        path,
        protocol: "HTTP/1.1",
        sourceIp: "127.0.0.1",
        userAgent: "vitest-cedar",
      },
      requestId: "test-cedar",
      routeKey: `${method} ${path}`,
      stage: "$default",
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    body: body ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  };
}

describe("AWS Cedar Policy Guard (fail-closed)", () => {
  it("exposes all 10 canonical Cedar policy identifiers (5 permit + 5 forbid)", () => {
    expect(CEDAR_POLICY_IDS).toEqual([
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
    ]);
  });

  it("enforces all 4 explicit ForbidDisplay* policies and PermitCancelPracticePlan", () => {
    expect(
      evaluateLocalPracticePlanCedar({
        planId: "p1",
        planOpen: false,
        slotInFuture: true,
        forecastPresent: true,
        forecastFresh: true,
        forecastDeciUgM3: 500,
        teamLimitDeciUgM3: 1500,
      }).determiningPolicies
    ).toContain("ForbidDisplayCancelledPlan");

    expect(
      evaluateLocalPracticePlanCedar({
        planId: "p1",
        planOpen: true,
        slotInFuture: true,
        forecastPresent: true,
        forecastFresh: false,
        forecastDeciUgM3: 500,
        teamLimitDeciUgM3: 1500,
      }).determiningPolicies
    ).toContain("ForbidDisplayStaleForecast");

    expect(
      evaluateLocalPracticePlanCedar({
        planId: "p1",
        planOpen: true,
        slotInFuture: true,
        forecastPresent: true,
        forecastFresh: true,
        forecastDeciUgM3: 1500,
        teamLimitDeciUgM3: 1500,
      }).determiningPolicies
    ).toContain("ForbidDisplayAboveTeamLimit");

    expect(
      evaluateLocalPracticePlanCedar({
        planId: "p1",
        planOpen: true,
        slotInFuture: false,
        forecastPresent: true,
        forecastFresh: true,
        forecastDeciUgM3: 500,
        teamLimitDeciUgM3: 1500,
      }).determiningPolicies
    ).toContain("ForbidDisplayElapsedSlot");

    expect(
      evaluateLocalCancelPracticePlanCedar({
        planId: "p1",
        tokenVerified: true,
        planOpen: true,
      }).decision
    ).toBe("ALLOW");

    expect(
      evaluateLocalCancelPracticePlanCedar({
        planId: "p1",
        tokenVerified: false,
        planOpen: true,
      }).decision
    ).toBe("DENY");
  });

  it("ALLOWs valid bounded swarm dispatch within SSM fanout limit", () => {
    const res = evaluateLocalCedar({
      cityKey: "new-delhi",
      action: "DispatchSwarmWave",
      cohortCount: 4,
      fanoutLimit: 6,
      pm25Now: 240,
      conformalGateUgM3: 128,
      publishSns: false,
    });
    expect(CedarPolicyDecisionSchema.parse(res).decision).toBe("ALLOW");
    expect(res.determiningPolicies).toContain("PermitSwarmDispatch");
  });

  it("DENYs excessive fanout exceeding SSM swarm-fanout-limit", () => {
    const res = evaluateLocalCedar({
      cityKey: "new-delhi",
      action: "DispatchSwarmWave",
      cohortCount: 9,
      fanoutLimit: 6,
      pm25Now: 240,
      conformalGateUgM3: 128,
      publishSns: false,
    });
    expect(res.decision).toBe("DENY");
    expect(res.determiningPolicies).toContain("ForbidExcessiveFanout");
  });

  it("DENYs zero or negative cohort counts (fail-closed)", () => {
    for (const count of [0, -2, Number.NaN]) {
      const res = evaluateLocalCedar({
        cityKey: "mumbai",
        action: "DispatchSwarmWave",
        cohortCount: count,
        fanoutLimit: 6,
        pm25Now: 200,
        conformalGateUgM3: 128,
        publishSns: false,
      });
      expect(res.decision).toBe("DENY");
    }
  });

  it("DENYs unverified emergency SNS broadcast below conformal gate without override", () => {
    const res = evaluateLocalCedar({
      cityKey: "sydney",
      action: "DispatchSwarmWave",
      cohortCount: 3,
      fanoutLimit: 6,
      pm25Now: 42,
      conformalGateUgM3: 128,
      publishSns: true,
      overrideAuthorized: false,
    });
    expect(res.decision).toBe("DENY");
    expect(res.determiningPolicies).toContain("ForbidUnverifiedSnsEmergency");
  });

  it("ALLOWs emergency SNS broadcast when PM2.5 >= conformal gate", () => {
    const res = evaluateLocalCedar({
      cityKey: "new-delhi",
      action: "DispatchSwarmWave",
      cohortCount: 6,
      fanoutLimit: 6,
      pm25Now: 185,
      conformalGateUgM3: 128,
      publishSns: true,
      overrideAuthorized: false,
    });
    expect(res.decision).toBe("ALLOW");
  });

  it("ALLOWs emergency SNS broadcast below gate only with explicit overrideAuthorized=true", () => {
    const res = evaluateLocalCedar({
      cityKey: "london",
      action: "DispatchSwarmWave",
      cohortCount: 2,
      fanoutLimit: 6,
      pm25Now: 30,
      conformalGateUgM3: 128,
      publishSns: true,
      overrideAuthorized: true,
    });
    expect(res.decision).toBe("ALLOW");
  });

  it("ALLOWs individual cohort check-ins via PermitCohortCheckin", () => {
    const res = evaluateLocalCedar({
      cityKey: "tokyo",
      action: "RecordCheckin",
      cohortCount: 1,
      fanoutLimit: 6,
      pm25Now: 22,
      conformalGateUgM3: 128,
      publishSns: false,
    });
    expect(res.decision).toBe("ALLOW");
    expect(res.determiningPolicies).toContain("PermitCohortCheckin");
  });

  it("POST /api/swarm/policy-check returns HTTP 200 for both ALLOW and DENY proofs", async () => {
    const allowRes = (await handleSwarmEvent(
      makeEvent("POST", "/api/swarm/policy-check", undefined, {
        city: "New Delhi",
        cohortCount: 4,
        pm25Now: 240,
        publishSns: false,
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(allowRes.statusCode).toBe(200);
    expect(JSON.parse(allowRes.body ?? "{}").policy.decision).toBe("ALLOW");

    const denyRes = (await handleSwarmEvent(
      makeEvent("POST", "/api/swarm/policy-check", undefined, {
        city: "New Delhi",
        cohortCount: 12,
        pm25Now: 240,
        publishSns: false,
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(denyRes.statusCode).toBe(200);
    expect(JSON.parse(denyRes.body ?? "{}").policy.decision).toBe("DENY");
  });

  it("POST /api/swarm/policy-check returns HTTP 400 on malformed JSON or negative cohortCount", async () => {
    const bad = (await handleSwarmEvent(
      makeEvent("POST", "/api/swarm/policy-check", undefined, {
        city: "New Delhi",
        cohortCount: -5,
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(bad.statusCode).toBe(400);
  });

  it("POST /api/swarm/wave enforces fail-closed HTTP 403 when publishSns=true below conformal gate", async () => {
    const res = (await handleSwarmEvent(
      makeEvent("POST", "/api/swarm/wave", undefined, {
        city: "Zurich",
        cohortIds: ["runners", "schools"],
        pm25Now: 18,
        pm25Window: 10,
        publishSns: true,
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.body ?? "{}");
    expect(body.policy.decision).toBe("DENY");
    expect(body.policy.determiningPolicies).toContain("ForbidUnverifiedSnsEmergency");
  });

  it("GET /api/swarm/state reports 16 AWS services including Amazon Verified Permissions (Cedar)", async () => {
    const res = (await handleSwarmEvent(
      makeEvent("GET", "/api/swarm/state", { city: "Bengaluru" })
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(200);
    const parsed = SwarmDashboardResponseSchema.parse(JSON.parse(res.body ?? "{}"));
    expect(parsed.awsServicesActive).toHaveLength(16);
    expect(parsed.awsServicesActive).toContain("Amazon Verified Permissions (Cedar)");
    expect(parsed.cedarPolicy?.mode).toBe("FAIL_CLOSED");
    expect(parsed.cedarPolicy?.policiesLoaded).toHaveLength(10);
  });

  it("rounds floating-point PM2.5 inputs safely to integer Cedar Long values", () => {
    const res = evaluateLocalCedar({
      cityKey: "delhi",
      action: "DispatchSwarmWave",
      cohortCount: 3.7,
      fanoutLimit: 6.2,
      pm25Now: 199.6,
      conformalGateUgM3: 127.79,
      publishSns: true,
    });
    expect(Number.isInteger(res.context.cohortCount)).toBe(true);
    expect(Number.isInteger(res.context.conformalGateUgM3)).toBe(true);
    expect(res.context.conformalGateUgM3).toBe(128);
    expect(res.decision).toBe("ALLOW");
  });
});
