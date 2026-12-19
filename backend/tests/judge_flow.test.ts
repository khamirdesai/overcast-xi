import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { describe, expect, it } from "vitest";
import { SwarmDashboardResponseSchema } from "@overcast-xi/shared";
import { handleSwarmEvent } from "../src/swarmHandler.js";
import { handleVoiceEvent } from "../src/voiceHandler.js";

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
        userAgent: "vitest-judge-flow",
      },
      requestId: "test-judge-flow",
      routeKey: `${method} ${path}`,
      stage: "$default",
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    body: body ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  };
}

describe("Zero-Login Judge Tour End-to-End API Chain", () => {
  it("completes Cedar ALLOW + DENY proof followed by authorized swarm wave & state audit", async () => {
    const allowRes = (await handleSwarmEvent(
      makeEvent("POST", "/api/swarm/policy-check", undefined, {
        city: "Paris",
        cohortCount: 4,
        pm25Now: 190,
        publishSns: false,
        principalId: "judge-tour",
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(allowRes.statusCode).toBe(200);
    expect(JSON.parse(allowRes.body ?? "{}").policy.decision).toBe("ALLOW");

    const denyRes = (await handleSwarmEvent(
      makeEvent("POST", "/api/swarm/policy-check", undefined, {
        city: "Paris",
        cohortCount: 9,
        pm25Now: 190,
        publishSns: false,
        principalId: "judge-tour",
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(denyRes.statusCode).toBe(200);
    expect(JSON.parse(denyRes.body ?? "{}").policy.decision).toBe("DENY");

    const waveRes = (await handleSwarmEvent(
      makeEvent("POST", "/api/swarm/wave", undefined, {
        city: "Paris",
        cohortIds: ["runners", "schools", "squads", "clinic"],
        pm25Now: 190,
        pm25Window: 75,
        publishSns: false,
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(waveRes.statusCode).toBe(200);
    const waveState = SwarmDashboardResponseSchema.parse(JSON.parse(waveRes.body ?? "{}"));
    expect(waveState.recentWaves[0].cedarDecision?.decision).toBe("ALLOW");
    expect(waveState.awsServicesActive).toHaveLength(16);

    const stateRes = (await handleSwarmEvent(
      makeEvent("GET", "/api/swarm/state", { city: "Paris" })
    )) as APIGatewayProxyStructuredResultV2;
    expect(stateRes.statusCode).toBe(200);
    const state = SwarmDashboardResponseSchema.parse(JSON.parse(stateRes.body ?? "{}"));
    expect(state.cedarPolicy?.lastDecision?.decision).toBe("ALLOW");
  });

  it("returns valid CORS preflight for swarm routes", async () => {
    const res = (await handleSwarmEvent(
      makeEvent("OPTIONS", "/api/swarm/policy-check")
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(200);
    expect(res.headers?.["access-control-allow-methods"]).toContain("POST");
  });

  it("returns 404 on unknown swarm route", async () => {
    const res = (await handleSwarmEvent(
      makeEvent("GET", "/api/swarm/does-not-exist")
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(404);
  });

  it("validates voice synthesis request contract cleanly (400 on invalid payload, OPTIONS 200)", async () => {
    const opts = (await handleVoiceEvent(
      makeEvent("OPTIONS", "/api/voice")
    )) as APIGatewayProxyStructuredResultV2;
    expect([200, 204]).toContain(opts.statusCode);

    const bad = (await handleVoiceEvent(
      makeEvent("POST", "/api/voice", undefined, {
        text: "x",
        voiceId: "Kajal",
        language: "en-IN",
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(bad.statusCode).toBe(400);
  });
});
