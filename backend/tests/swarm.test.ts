import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { describe, expect, it } from "vitest";
import { SwarmDashboardResponseSchema } from "@overcast-xi/shared";
import { handleSwarmEvent } from "../src/swarmHandler.js";

function makeEvent(method: string, path: string, query?: Record<string, string>, body?: unknown): APIGatewayProxyEventV2 {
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
        userAgent: "vitest",
      },
      requestId: "test-swarm",
      routeKey: `${method} ${path}`,
      stage: "$default",
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    body: body ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  };
}

describe("SwarmHubLambda (/api/swarm/*)", () => {
  it("returns validated dashboard state with 6 user cohorts and 6 workflow nodes", async () => {
    const res = (await handleSwarmEvent(
      makeEvent("GET", "/api/swarm/state", { city: "Mumbai", pm25: "68", reductionPct: "52" })
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(200);
    const parsed = SwarmDashboardResponseSchema.parse(JSON.parse(res.body ?? "{}"));
    expect(parsed.cohorts).toHaveLength(6);
    expect(parsed.workflowNodes).toHaveLength(6);
    expect(parsed.summary.totalActiveUsers).toBeGreaterThan(1000);
    expect(parsed.kmsAuditSeal.secretSource).toBe("LOCAL_FALLBACK");
    expect(parsed.kmsAuditSeal.verified).toBe(false);
  });

  it("persists live cohort check-ins and increments user & SQS counters", async () => {
    const beforeRes = (await handleSwarmEvent(
      makeEvent("GET", "/api/swarm/state", { city: "Sydney" })
    )) as APIGatewayProxyStructuredResultV2;
    const before = SwarmDashboardResponseSchema.parse(JSON.parse(beforeRes.body ?? "{}"));

    const checkinRes = (await handleSwarmEvent(
      makeEvent("POST", "/api/swarm/checkin", undefined, {
        city: "Sydney",
        cohortId: "runners",
        displayName: "Aarav",
        pm25Now: 42,
        pm25Window: 14,
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(checkinRes.statusCode).toBe(200);
    const after = SwarmDashboardResponseSchema.parse(JSON.parse(checkinRes.body ?? "{}"));
    expect(after.summary.totalActiveUsers).toBe(before.summary.totalActiveUsers + 1);
    expect(after.sqsTelemetry.totalDispatched).toBe(before.sqsTelemetry.totalDispatched + 1);
    const runners = after.cohorts.find((c) => c.id === "runners");
    expect(runners?.lastActionNote).toContain("Aarav");
  });

  it("executes a swarm wave and appends an HMAC-SHA256 signed wave record", async () => {
    const res = (await handleSwarmEvent(
      makeEvent("POST", "/api/swarm/wave", undefined, {
        city: "New Delhi",
        pm25Now: 95,
        pm25Window: 31,
        windowLabel: "14:00–16:00",
        publishSns: false,
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(200);
    const parsed = SwarmDashboardResponseSchema.parse(JSON.parse(res.body ?? "{}"));
    expect(parsed.recentWaves.length).toBeGreaterThanOrEqual(1);
    const wave = parsed.recentWaves[0];
    expect(wave.cohortsTriggered).toBe(6);
    expect(wave.sqsMessagesSent).toBe(6);
    expect(wave.hmacSignature).toMatch(/^[a-f0-9]{24}$/);
    expect(wave.totalDoseSavedMg).toBeGreaterThan(0);
  });
});
