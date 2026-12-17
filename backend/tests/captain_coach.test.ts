import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleCaptainEvent, LocalCaptainStore } from "../src/captainHandler.js";
import { handleCoachEvent } from "../src/coachHandler.js";

function makeEvent(
  method: string,
  rawPath: string,
  body?: unknown,
  token?: string
): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: `${method} ${rawPath}`,
    rawPath,
    rawQueryString: "",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    requestContext: {
      accountId: "test",
      apiId: "test",
      domainName: "test",
      domainPrefix: "test",
      http: {
        method,
        path: rawPath,
        protocol: "HTTP/1.1",
        sourceIp: "127.0.0.1",
        userAgent: "vitest",
      },
      requestId: "test-req-captain",
      routeKey: `${method} ${rawPath}`,
      stage: "$default",
      time: "2026-12-17T04:00:00Z",
      timeEpoch: 1797480000000,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  };
}

describe("Overcast XI Captain Auth, Profile, Decisions & Coach", () => {
  let tempDir = "";
  let store: LocalCaptainStore;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "overcast-xi-cap-"));
    store = new LocalCaptainStore(join(tempDir, "captains.json"));
  });

  afterEach(async () => {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });

  it("issues demo captain session, rejects unauthenticated writes, and updates profile", async () => {
    const unauth = (await handleCaptainEvent(
      makeEvent("GET", "/api/captain/profile"),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(unauth.statusCode).toBe(401);

    const authRes = (await handleCaptainEvent(
      makeEvent("POST", "/api/captain/auth", { action: "demo" }),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(authRes.statusCode).toBe(200);
    const { token, captain } = JSON.parse(authRes.body ?? "{}");
    expect(captain.teamName).toBe("St. Stephen's XI");
    expect(token).toBeTruthy();

    const updateRes = (await handleCaptainEvent(
      makeEvent(
        "PUT",
        "/api/captain/profile",
        { homeGround: "rohini_s14", squadSize: 16, defaultSlotHour: 13 },
        token
      ),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(updateRes.statusCode).toBe(200);
    const updated = JSON.parse(updateRes.body ?? "{}");
    expect(updated.homeGround).toBe("rohini_s14");
    expect(updated.squadSize).toBe(16);
    expect(updated.defaultSlotHour).toBe(13);
  });

  it("registers a new captain, blocks duplicates, checks password, and persists decisions", async () => {
    const reg = (await handleCaptainEvent(
      makeEvent("POST", "/api/captain/auth", {
        action: "register",
        email: "virat@hansraj.in",
        password: "cricket-password",
        name: "Rohan Verma",
        teamName: "Hansraj Blues",
      }),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(reg.statusCode).toBe(200);
    const { token } = JSON.parse(reg.body ?? "{}");

    const dup = (await handleCaptainEvent(
      makeEvent("POST", "/api/captain/auth", {
        action: "register",
        email: "virat@hansraj.in",
        password: "cricket-password",
        name: "Rohan Verma",
      }),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(dup.statusCode).toBe(409);

    const badLogin = (await handleCaptainEvent(
      makeEvent("POST", "/api/captain/auth", {
        action: "login",
        email: "virat@hansraj.in",
        password: "wrong-password",
      }),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(badLogin.statusCode).toBe(401);

    const saveRes = (await handleCaptainEvent(
      makeEvent(
        "POST",
        "/api/captain/decisions",
        {
          mode: "LIVE_MODELLED",
          snapshotId: null,
          requestId: "req-1",
          venueId: "pitampura",
          venueName: "Pitampura Sports Complex",
          slotHour: 13,
          headline: "Wait until 13:00 — 82 µg/m³",
          pm25Ugm3: 82,
          originLabel: "DU North Campus",
          routeDistanceKm: 8.91,
          routeDurationMin: 12.3,
          whatsappMessage: "Meet at Pitampura 13:00 IST.",
          status: "DISPATCHED",
        },
        token
      ),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(saveRes.statusCode).toBe(201);
    const saved = JSON.parse(saveRes.body ?? "{}");

    const listRes = (await handleCaptainEvent(
      makeEvent("GET", "/api/captain/decisions", undefined, token),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(JSON.parse(listRes.body ?? "{}").decisions).toHaveLength(1);

    const rsvpRes = (await handleCaptainEvent(
      makeEvent(
        "POST",
        `/api/captain/decisions/${saved.decisionId}/rsvp`,
        {
          playerId: "rohan_verma",
          playerName: "Rohan Verma",
          role: "Opening Bowler",
          originLabel: "DU North Campus",
          status: "GOING",
        },
        token
      ),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(rsvpRes.statusCode).toBe(200);
    const updatedDec = JSON.parse(rsvpRes.body ?? "{}");
    expect(updatedDec.rsvps).toHaveLength(1);
    expect(updatedDec.rsvps[0].status).toBe("GOING");

    const delRes = (await handleCaptainEvent(
      makeEvent("DELETE", `/api/captain/decisions/${saved.decisionId}`, undefined, token),
      store
    )) as APIGatewayProxyStructuredResultV2;
    expect(delRes.statusCode).toBe(200);
  });

  it("answers grounded captain questions deterministically without inventing numbers", async () => {
    const res = (await handleCoachEvent(
      makeEvent("POST", "/api/coach", {
        question: "Why did Ashok Vihar tie with Pitampura?",
        mode: "REPLAY",
        snapshotId: "delhi-2024-12-05-0900ist",
        venueId: "pitampura",
        slotHour: 11,
        contextSummary: {
          headline: "No clear reason to change — keep current plan.",
          reasonSummary: "Ashok Vihar shares Wazirpur monitor site_1434.",
          bestTimeSummary: "Pitampura 13:00 (+14.8 µg/m³)",
          bestGroundSummary: "Rohini S14 11:00 (+11.2 µg/m³)",
          livePm25: 114.7,
          routeSummary: "8.9 km · 12.3m from DU North Campus",
          stationReadings: [
            { name: "Wazirpur", pm25: 89 },
            { name: "Rohini", pm25: 62 },
          ],
        },
      })
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body ?? "{}");
    expect(body.engine).toBe("DETERMINISTIC_GROUNDED_LOCAL");
    expect(body.answer).toContain("Wazirpur");
    expect(body.whatsappDraft).toContain("Pitampura @ 11:00 IST");
  });
});
