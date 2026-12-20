import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { describe, expect, it } from "vitest";
import {
  CreateNetsPlanResponseSchema,
  NetsForecastResponseSchema,
  NetsPlanViewResponseSchema,
} from "@overcast-xi/shared";
import {
  handleNetsEvent,
  type NetsStoreAdapter,
  type StoredNetsForecast,
  type StoredNetsPlan,
} from "../src/netsHandler.js";

function makeEvent(method: string, path: string, body?: unknown): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: "",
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
        userAgent: "vitest-nets",
      },
      requestId: "test-nets",
      routeKey: `${method} ${path}`,
      stage: "$default",
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  };
}

function createMemoryStore(initialForecast: StoredNetsForecast): NetsStoreAdapter {
  let forecast: StoredNetsForecast | null = initialForecast;
  const plans = new Map<string, StoredNetsPlan>();
  return {
    async getForecast() {
      return forecast;
    },
    async saveForecast(next) {
      forecast = next;
    },
    async getPlan(planId) {
      return plans.get(planId) ?? null;
    },
    async putPlanIfAbsent(plan) {
      if (plans.has(plan.planId)) return "EXISTS";
      plans.set(plan.planId, { ...plan });
      return "CREATED";
    },
    async cancelPlanIfOpen(planId, expectedRevision, cancelledAtIso) {
      const existing = plans.get(planId);
      if (!existing) return "NOT_FOUND";
      if (existing.status !== "OPEN" || existing.revision !== expectedRevision) return "CONFLICT";
      const updated: StoredNetsPlan = {
        ...existing,
        status: "CALLED_OFF",
        revision: existing.revision + 1,
        cancelledAtIso,
      };
      plans.set(planId, updated);
      return updated;
    },
    async getSigningSecret() {
      return "unit-test-hmac-secret-32-chars-ok";
    },
  };
}

const FIXED_NOW_MS = Date.parse("2026-12-20T03:30:00Z"); // 2026-12-20 09:00 IST
const BASE_FORECAST: StoredNetsForecast = {
  fetchedAtEpoch: Math.floor(FIXED_NOW_MS / 1000) - 120,
  slots: {
    "2026-12-20T11:00": 132.5,
    "2026-12-20T13:00": 118.2,
    "2026-12-21T11:00": 144.0,
    "2026-12-21T13:00": 125.0,
  },
  source: "CAMS_GLOBAL",
};

describe("Before You Leave — HTTP handler & capability security", () => {
  it("GET /api/nets/forecast returns Pitampura slots with Cache-Control: no-store", async () => {
    const store = createMemoryStore(BASE_FORECAST);
    const res = (await handleNetsEvent(makeEvent("GET", "/api/nets/forecast"), {
      store,
      nowMs: () => FIXED_NOW_MS,
    })) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(200);
    expect(res.headers?.["cache-control"]).toContain("no-store");
    const parsed = NetsForecastResponseSchema.parse(JSON.parse(res.body ?? "{}"));
    expect(parsed.fresh).toBe(true);
    expect(parsed.slots[0].forecastPm25).toBe(132.5);
  });

  it("POST /api/nets rejects invalid limits or past slots with HTTP 400", async () => {
    const store = createMemoryStore(BASE_FORECAST);
    const badLimit = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 11,
        teamLimitUgm3: 5,
        clientRequestId: "11111111-1111-4111-8111-111111111111",
      }),
      { store, nowMs: () => FIXED_NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(badLimit.statusCode).toBe(400);

    const pastSlot = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-19",
        slotHour: 11,
        teamLimitUgm3: 180,
        clientRequestId: "22222222-2222-4222-8222-222222222222",
      }),
      { store, nowMs: () => FIXED_NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(pastSlot.statusCode).toBe(400);
  });

  it("POST /api/nets creates a PROVISIONAL plan (201) with HMAC planId, cancelToken, and revision 1", async () => {
    const store = createMemoryStore(BASE_FORECAST);
    const res = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 11,
        teamLimitUgm3: 180,
        clientRequestId: "33333333-3333-4333-8333-333333333333",
      }),
      { store, nowMs: () => FIXED_NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(201);
    const parsed = CreateNetsPlanResponseSchema.parse(JSON.parse(res.body ?? "{}"));
    expect(parsed.state).toBe("PROVISIONAL");
    expect(parsed.revision).toBe(1);
    expect(parsed.cedarDecision).toBe("ALLOW");
    expect(parsed.cancelToken.length).toBeGreaterThanOrEqual(20);
  });

  it("POST /api/nets is idempotent for identical clientRequestId and payload (200)", async () => {
    const store = createMemoryStore(BASE_FORECAST);
    const payload = {
      venueId: "pitampura",
      dateIst: "2026-12-20",
      slotHour: 11,
      teamLimitUgm3: 180,
      clientRequestId: "44444444-4444-4444-8444-444444444444",
    };
    const first = JSON.parse(
      ((await handleNetsEvent(makeEvent("POST", "/api/nets", payload), {
        store,
        nowMs: () => FIXED_NOW_MS,
      })) as APIGatewayProxyStructuredResultV2).body ?? "{}"
    );
    const secondRes = (await handleNetsEvent(makeEvent("POST", "/api/nets", payload), {
      store,
      nowMs: () => FIXED_NOW_MS,
    })) as APIGatewayProxyStructuredResultV2;
    expect(secondRes.statusCode).toBe(200);
    const second = JSON.parse(secondRes.body ?? "{}");
    expect(second.planId).toBe(first.planId);
    expect(second.cancelToken).toBe(first.cancelToken);
  });

  it("POST /api/nets returns 409 when clientRequestId is reused with different parameters", async () => {
    const store = createMemoryStore(BASE_FORECAST);
    const id = "55555555-5555-4555-8555-555555555555";
    await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 11,
        teamLimitUgm3: 180,
        clientRequestId: id,
      }),
      { store, nowMs: () => FIXED_NOW_MS }
    );
    const conflict = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 13,
        teamLimitUgm3: 180,
        clientRequestId: id,
      }),
      { store, nowMs: () => FIXED_NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(conflict.statusCode).toBe(409);
  });

  it("GET /api/nets/{id} never leaks cancelToken and sets Cache-Control: no-store", async () => {
    const store = createMemoryStore(BASE_FORECAST);
    const created = CreateNetsPlanResponseSchema.parse(
      JSON.parse(
        ((await handleNetsEvent(
          makeEvent("POST", "/api/nets", {
            venueId: "pitampura",
            dateIst: "2026-12-20",
            slotHour: 11,
            teamLimitUgm3: 180,
            clientRequestId: "66666666-6666-4666-8666-666666666666",
          }),
          { store, nowMs: () => FIXED_NOW_MS }
        )) as APIGatewayProxyStructuredResultV2).body ?? "{}"
      )
    );
    const getRes = (await handleNetsEvent(makeEvent("GET", `/api/nets/${created.planId}`), {
      store,
      nowMs: () => FIXED_NOW_MS,
    })) as APIGatewayProxyStructuredResultV2;
    expect(getRes.statusCode).toBe(200);
    expect(getRes.headers?.["cache-control"]).toContain("no-store");
    expect(getRes.body).not.toContain(created.cancelToken);
    expect(getRes.body).not.toContain("cancelToken");
    expect(NetsPlanViewResponseSchema.parse(JSON.parse(getRes.body ?? "{}")).state).toBe("PROVISIONAL");
  });

  it("GET /api/nets/{id} returns 404 for unknown planId", async () => {
    const store = createMemoryStore(BASE_FORECAST);
    const res = (await handleNetsEvent(
      makeEvent("GET", "/api/nets/deadbeefdeadbeefdeadbeef"),
      { store, nowMs: () => FIXED_NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(404);
  });

  it("POST /api/nets/{id}/cancel rejects invalid token with 403 and keeps plan OPEN", async () => {
    const store = createMemoryStore(BASE_FORECAST);
    const created = CreateNetsPlanResponseSchema.parse(
      JSON.parse(
        ((await handleNetsEvent(
          makeEvent("POST", "/api/nets", {
            venueId: "pitampura",
            dateIst: "2026-12-20",
            slotHour: 11,
            teamLimitUgm3: 180,
            clientRequestId: "77777777-7777-4777-8777-777777777777",
          }),
          { store, nowMs: () => FIXED_NOW_MS }
        )) as APIGatewayProxyStructuredResultV2).body ?? "{}"
      )
    );
    const badCancel = (await handleNetsEvent(
      makeEvent("POST", `/api/nets/${created.planId}/cancel`, {
        cancelToken: "wrong-token-000000000000",
        expectedRevision: 1,
      }),
      { store, nowMs: () => FIXED_NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(badCancel.statusCode).toBe(403);

    const check = JSON.parse(
      ((await handleNetsEvent(makeEvent("GET", `/api/nets/${created.planId}`), {
        store,
        nowMs: () => FIXED_NOW_MS,
      })) as APIGatewayProxyStructuredResultV2).body ?? "{}"
    );
    expect(check.state).toBe("PROVISIONAL");
  });

  it("POST /api/nets/{id}/cancel transitions OPEN -> CALLED_OFF (rev 2) and flips Cedar to DENY", async () => {
    const store = createMemoryStore(BASE_FORECAST);
    const created = CreateNetsPlanResponseSchema.parse(
      JSON.parse(
        ((await handleNetsEvent(
          makeEvent("POST", "/api/nets", {
            venueId: "pitampura",
            dateIst: "2026-12-20",
            slotHour: 11,
            teamLimitUgm3: 180,
            clientRequestId: "88888888-8888-4888-8888-888888888888",
          }),
          { store, nowMs: () => FIXED_NOW_MS }
        )) as APIGatewayProxyStructuredResultV2).body ?? "{}"
      )
    );
    const cancelledRes = (await handleNetsEvent(
      makeEvent("POST", `/api/nets/${created.planId}/cancel`, {
        cancelToken: created.cancelToken,
        expectedRevision: 1,
      }),
      { store, nowMs: () => FIXED_NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(cancelledRes.statusCode).toBe(200);
    const cancelled = NetsPlanViewResponseSchema.parse(JSON.parse(cancelledRes.body ?? "{}"));
    expect(cancelled.state).toBe("CALLED_OFF");
    expect(cancelled.revision).toBe(2);
    expect(cancelled.cedarDecision).toBe("DENY");

    const playerView = NetsPlanViewResponseSchema.parse(
      JSON.parse(
        ((await handleNetsEvent(makeEvent("GET", `/api/nets/${created.planId}`), {
          store,
          nowMs: () => FIXED_NOW_MS,
        })) as APIGatewayProxyStructuredResultV2).body ?? "{}"
      )
    );
    expect(playerView.state).toBe("CALLED_OFF");
    expect(playerView.cedarDecision).toBe("DENY");
  });

  it("POST /api/nets/{id}/cancel returns 409 on stale revision and is idempotent once CALLED_OFF", async () => {
    const store = createMemoryStore(BASE_FORECAST);
    const created = CreateNetsPlanResponseSchema.parse(
      JSON.parse(
        ((await handleNetsEvent(
          makeEvent("POST", "/api/nets", {
            venueId: "pitampura",
            dateIst: "2026-12-20",
            slotHour: 11,
            teamLimitUgm3: 180,
            clientRequestId: "99999999-9999-4999-8999-999999999999",
          }),
          { store, nowMs: () => FIXED_NOW_MS }
        )) as APIGatewayProxyStructuredResultV2).body ?? "{}"
      )
    );
    const stale = (await handleNetsEvent(
      makeEvent("POST", `/api/nets/${created.planId}/cancel`, {
        cancelToken: created.cancelToken,
        expectedRevision: 9,
      }),
      { store, nowMs: () => FIXED_NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(stale.statusCode).toBe(409);

    await handleNetsEvent(
      makeEvent("POST", `/api/nets/${created.planId}/cancel`, {
        cancelToken: created.cancelToken,
        expectedRevision: 1,
      }),
      { store, nowMs: () => FIXED_NOW_MS }
    );
    const repeat = (await handleNetsEvent(
      makeEvent("POST", `/api/nets/${created.planId}/cancel`, {
        cancelToken: created.cancelToken,
        expectedRevision: 1,
      }),
      { store, nowMs: () => FIXED_NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(repeat.statusCode).toBe(200);
    expect(JSON.parse(repeat.body ?? "{}").state).toBe("CALLED_OFF");
  });
});
