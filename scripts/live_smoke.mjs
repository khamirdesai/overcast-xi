#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = process.env.OVERCAST_BASE_URL ?? "https://2lt03c11k6.execute-api.ap-southeast-2.amazonaws.com";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(path, init = {}) {
  const resp = await fetch(`${BASE}${path}`, init);
  const text = await resp.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON
  }
  return { status: resp.status, headers: resp.headers, text, json };
}

async function main() {
  let passed = 0;
  const check = async (name, fn) => {
    await fn();
    passed += 1;
    console.log(`PASS [${passed}/10] ${name}`);
  };

  let forecast;
  let planId;
  let cancelToken;

  await check("GET /judge serves HTML 200", async () => {
    const r = await req("/judge");
    assert.equal(r.status, 200);
    assert.match(r.text, /<div id="root">/);
  });

  await check("GET /api/nets/forecast returns fresh Pitampura slots (no-store)", async () => {
    const r = await req("/api/nets/forecast");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control") ?? "", /no-store/);
    assert.equal(r.json.fresh, true);
    assert.ok(r.json.slots.length >= 1);
    forecast = r.json;
  });

  await check("POST /api/nets creates PROVISIONAL card with live Cedar ALLOW & SFN started", async () => {
    const slot = forecast.slots[0];
    const limit = Math.min(550, Math.round((slot.forecastPm25 ?? 100) + 60));
    const r = await req("/api/nets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        venueId: "pitampura",
        dateIst: slot.dateIst,
        slotHour: slot.slotHour,
        teamLimitUgm3: limit,
        clientRequestId: crypto.randomUUID(),
      }),
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.state, "PROVISIONAL");
    assert.equal(r.json.cedarDecision, "ALLOW");
    assert.equal(r.json.cedarEngine, "AWS_VERIFIED_PERMISSIONS_LIVE");
    assert.ok(r.json.workflowExecutionArn, "Expected real Step Functions execution ARN");
    planId = r.json.planId;
    cancelToken = r.json.cancelToken;
  });

  await check("GET /api/nets/{id}/workflow reaches WAITING_FOR_CAPTAIN (waitForTaskToken)", async () => {
    let wf = null;
    for (let i = 0; i < 12; i++) {
      const r = await req(`/api/nets/${planId}/workflow`);
      assert.equal(r.status, 200);
      assert.ok(!r.text.includes("sfnTaskToken"));
      wf = r.json;
      if (wf.status === "WAITING_FOR_CAPTAIN") break;
      await sleep(1000);
    }
    assert.equal(wf.status, "WAITING_FOR_CAPTAIN", `Expected WAITING_FOR_CAPTAIN, got ${wf?.status}`);
    assert.equal(wf.waitingForTaskToken, true);
  });

  await check("GET /api/nets/{id} never leaks cancelToken & includes policy name", async () => {
    const r = await req(`/api/nets/${planId}`);
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes(cancelToken));
    assert.ok(!r.text.includes("cancelToken"));
    assert.ok(r.json.cedarDeterminingPolicyNames?.includes("PermitDisplayPracticePlan"));
  });

  await check("POST /api/nets/{id}/cancel rejects invalid token (HTTP 403)", async () => {
    const r = await req(`/api/nets/${planId}/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cancelToken: "wrong-token-000000000000", expectedRevision: 1 }),
    });
    assert.equal(r.status, 403);
  });

  await check("POST /api/nets/{id}/cancel flips to CALLED_OFF + Cedar DENY (ForbidDisplayCancelledPlan)", async () => {
    const r = await req(`/api/nets/${planId}/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cancelToken, expectedRevision: 1 }),
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.state, "CALLED_OFF");
    assert.equal(r.json.revision, 2);
    assert.equal(r.json.cedarDecision, "DENY");
    assert.ok(r.json.cedarDeterminingPolicyNames?.includes("ForbidDisplayCancelledPlan"));
  });

  await check("OvercastPracticeGuardWorkflow resumes via SendTaskSuccess and seals audit (SUCCEEDED)", async () => {
    let wf = null;
    for (let i = 0; i < 15; i++) {
      const r = await req(`/api/nets/${planId}/workflow`);
      assert.equal(r.status, 200);
      wf = r.json;
      if (wf.status === "SUCCEEDED") break;
      await sleep(1000);
    }
    assert.equal(wf.status, "SUCCEEDED", `Expected SUCCEEDED, got ${wf?.status}`);
    assert.equal(wf.auditSealed, true);
    assert.match(wf.auditDigest ?? "", /^[a-f0-9]{24}$/);
  });

  await check("GET /api/nets/audit reports 10 Cedar policies and incremented live counters", async () => {
    const r = await req("/api/nets/audit");
    assert.equal(r.status, 200);
    assert.equal(r.json.policiesCount, 10);
    assert.ok(r.json.totalEvaluations >= 2);
    assert.ok(r.json.workflowsCompleted >= 1);
  });

  await check("POST /api/engineering/chaos is gated (HTTP 403) in production", async () => {
    const r = await req("/api/engineering/chaos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "TRIP", target: "nasa-eonet" }),
    });
    assert.equal(r.status, 403);
  });

  console.log(`\nALL ${passed}/10 LIVE AWS SMOKE CHECKS PASSED against ${BASE}`);
}

main().catch((err) => {
  console.error("LIVE SMOKE FAILED:", err);
  process.exit(1);
});
