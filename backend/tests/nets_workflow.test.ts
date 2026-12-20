import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { describe, expect, it } from "vitest";
import {
  CreateNetsPlanResponseSchema,
  NetsAuditSummaryResponseSchema,
  NetsWorkflowStatusResponseSchema,
} from "@overcast-xi/shared";
import {
  handleNetsEvent,
  handleNetsSfnTask,
  type NetsStoreAdapter,
  type NetsWorkflowAdapter,
  type StoredNetsAuditSummary,
  type StoredNetsForecast,
  type StoredNetsPlan,
  type WorkflowStatus,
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
        userAgent: "vitest-nets-wf",
      },
      requestId: "test-nets-wf",
      routeKey: `${method} ${path}`,
      stage: "$default",
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  };
}

const NOW_MS = Date.parse("2026-12-20T03:30:00Z"); // 2026-12-20 09:00 IST

function makeFixture() {
  let forecast: StoredNetsForecast | null = {
    fetchedAtEpoch: Math.floor(NOW_MS / 1000) - 60,
    slots: { "2026-12-20T11:00": 95.4, "2026-12-20T13:00": 88.0 },
    source: "CAMS_GLOBAL",
  };
  const plans = new Map<string, StoredNetsPlan>();
  const audit: StoredNetsAuditSummary = {
    totalEvaluations: 0,
    allowCount: 0,
    denyCount: 0,
    plansCreated: 0,
    plansCalledOff: 0,
    workflowsCompleted: 0,
    updatedAtIso: new Date(NOW_MS).toISOString(),
  };

  const started: Array<{ planId: string; input: Record<string, unknown> }> = [];
  const resumed: Array<{ token: string; output: Record<string, unknown> }> = [];
  let sfnStatus: WorkflowStatus = "RUNNING";
  let throwOnResume = false;

  const store: NetsStoreAdapter = {
    async getForecast() {
      return forecast;
    },
    async saveForecast(f) {
      forecast = f;
    },
    async getPlan(id) {
      return plans.get(id) ?? null;
    },
    async putPlanIfAbsent(p) {
      if (plans.has(p.planId)) return "EXISTS";
      plans.set(p.planId, { ...p });
      return "CREATED";
    },
    async cancelPlanIfOpen(id, expectedRev, ts) {
      const cur = plans.get(id);
      if (!cur) return "NOT_FOUND";
      if (cur.status !== "OPEN" || cur.revision !== expectedRev) return "CONFLICT";
      const updated: StoredNetsPlan = { ...cur, status: "CALLED_OFF", revision: cur.revision + 1, cancelledAtIso: ts };
      plans.set(id, updated);
      return updated;
    },
    async getSigningSecret() {
      return "unit-test-hmac-secret-workflow-ok";
    },
    async attachWorkflow(id, arn, st) {
      const cur = plans.get(id);
      if (cur) plans.set(id, { ...cur, sfnExecutionArn: arn, sfnStatus: st });
    },
    async saveTaskToken(id, tok, arn) {
      const cur = plans.get(id);
      if (cur) plans.set(id, { ...cur, sfnTaskToken: tok, sfnExecutionArn: arn, sfnStatus: "WAITING_FOR_CAPTAIN" });
    },
    async sealPlanAudit(id, digest, ts, st) {
      const cur = plans.get(id);
      if (cur) plans.set(id, { ...cur, auditDigest: digest, auditSealedAtIso: ts, sfnStatus: st, sfnTaskToken: null });
    },
    async recordCedarAudit(decision, kind) {
      if (decision) {
        audit.totalEvaluations += 1;
        if (decision === "ALLOW") audit.allowCount += 1;
        else audit.denyCount += 1;
      }
      if (kind === "CREATE") audit.plansCreated += 1;
      if (kind === "CANCEL") audit.plansCalledOff += 1;
      if (kind === "WORKFLOW_DONE") audit.workflowsCompleted += 1;
      audit.updatedAtIso = new Date(NOW_MS).toISOString();
    },
    async getAuditSummary() {
      return { ...audit };
    },
  };

  const wf: NetsWorkflowAdapter = {
    async startWorkflow(planId, input) {
      started.push({ planId, input });
      return `arn:aws:states:ap-southeast-2:959442875289:execution:OvercastPracticeGuardWorkflow:nets-${planId}`;
    },
    async sendTaskSuccess(token, output) {
      if (throwOnResume) throw new Error("TaskTimedOut");
      resumed.push({ token, output });
      sfnStatus = "SUCCEEDED";
    },
    async describeWorkflow() {
      return {
        status: sfnStatus,
        events: [
          { type: "TaskStateEntered", stateName: "EvaluateInitialCedar", timestampIso: new Date(NOW_MS).toISOString() },
          { type: "TaskStateEntered", stateName: "AwaitCaptainCallOff", timestampIso: new Date(NOW_MS + 1000).toISOString() },
        ],
      };
    },
  };

  return {
    store,
    wf,
    started,
    resumed,
    audit,
    plans,
    setThrowOnResume(v: boolean) {
      throwOnResume = v;
    },
    setSfnStatus(s: WorkflowStatus) {
      sfnStatus = s;
    },
  };
}

describe("Step Functions Standard waitForTaskToken & Live Cedar Audit Ledger", () => {
  it("starts OvercastPracticeGuardWorkflow on plan creation and NOT on idempotent retry", async () => {
    const fx = makeFixture();
    const body = {
      venueId: "pitampura",
      dateIst: "2026-12-20",
      slotHour: 11,
      teamLimitUgm3: 150,
      clientRequestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    };
    const r1 = (await handleNetsEvent(makeEvent("POST", "/api/nets", body), {
      store: fx.store,
      workflowAdapter: fx.wf,
      nowMs: () => NOW_MS,
    })) as APIGatewayProxyStructuredResultV2;
    expect(r1.statusCode).toBe(201);
    const created = CreateNetsPlanResponseSchema.parse(JSON.parse(r1.body ?? "{}"));
    expect(created.workflowExecutionArn).toContain("OvercastPracticeGuardWorkflow");
    expect(fx.started).toHaveLength(1);

    const r2 = (await handleNetsEvent(makeEvent("POST", "/api/nets", body), {
      store: fx.store,
      workflowAdapter: fx.wf,
      nowMs: () => NOW_MS,
    })) as APIGatewayProxyStructuredResultV2;
    expect(r2.statusCode).toBe(200);
    expect(fx.started).toHaveLength(1);
  });

  it("handles SFN_EVALUATE_NETS_CEDAR OPEN (ALLOW) and POST_CANCEL (DENY / ForbidDisplayCancelledPlan)", async () => {
    const fx = makeFixture();
    const r1 = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 11,
        teamLimitUgm3: 150,
        clientRequestId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      }),
      { store: fx.store, workflowAdapter: fx.wf, nowMs: () => NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    const created = CreateNetsPlanResponseSchema.parse(JSON.parse(r1.body ?? "{}"));

    const openEval = await handleNetsSfnTask(
      { kind: "SFN_EVALUATE_NETS_CEDAR", planId: created.planId, phase: "OPEN" },
      { store: fx.store, nowMs: () => NOW_MS }
    );
    expect(openEval.decision).toBe("ALLOW");
    expect(openEval.policyNames).toContain("PermitDisplayPracticePlan");

    await fx.store.cancelPlanIfOpen(created.planId, 1, new Date(NOW_MS + 5000).toISOString());
    const postEval = await handleNetsSfnTask(
      { kind: "SFN_EVALUATE_NETS_CEDAR", planId: created.planId, phase: "POST_CANCEL" },
      { store: fx.store, nowMs: () => NOW_MS + 5000 }
    );
    expect(postEval.decision).toBe("DENY");
    expect(postEval.policyNames).toContain("ForbidDisplayCancelledPlan");
  });

  it("saves waitForTaskToken without leaking it on GET /nets/{id} or /workflow", async () => {
    const fx = makeFixture();
    const r1 = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 11,
        teamLimitUgm3: 150,
        clientRequestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      }),
      { store: fx.store, workflowAdapter: fx.wf, nowMs: () => NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    const created = CreateNetsPlanResponseSchema.parse(JSON.parse(r1.body ?? "{}"));
    const secretTaskToken = "SECRET_TASK_TOKEN_SHOULD_NEVER_LEAK_XYZ";

    await handleNetsSfnTask(
      {
        kind: "SFN_REGISTER_TASK_TOKEN",
        planId: created.planId,
        taskToken: secretTaskToken,
        executionArn: created.workflowExecutionArn!,
      },
      { store: fx.store, nowMs: () => NOW_MS + 500 }
    );

    const viewRes = (await handleNetsEvent(makeEvent("GET", `/api/nets/${created.planId}`), {
      store: fx.store,
      workflowAdapter: fx.wf,
      nowMs: () => NOW_MS + 1000,
    })) as APIGatewayProxyStructuredResultV2;
    expect(viewRes.body).not.toContain(secretTaskToken);

    const wfRes = (await handleNetsEvent(makeEvent("GET", `/api/nets/${created.planId}/workflow`), {
      store: fx.store,
      workflowAdapter: fx.wf,
      nowMs: () => NOW_MS + 1000,
    })) as APIGatewayProxyStructuredResultV2;
    expect(wfRes.statusCode).toBe(200);
    expect(wfRes.body).not.toContain(secretTaskToken);
    const wf = NetsWorkflowStatusResponseSchema.parse(JSON.parse(wfRes.body ?? "{}"));
    expect(wf.status).toBe("WAITING_FOR_CAPTAIN");
    expect(wf.waitingForTaskToken).toBe(true);
    expect(wf.steps).toHaveLength(5);
  });

  it("resumes paused Step Functions via SendTaskSuccess when captain calls off practice", async () => {
    const fx = makeFixture();
    const r1 = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 11,
        teamLimitUgm3: 150,
        clientRequestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      }),
      { store: fx.store, workflowAdapter: fx.wf, nowMs: () => NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    const created = CreateNetsPlanResponseSchema.parse(JSON.parse(r1.body ?? "{}"));

    await handleNetsSfnTask(
      {
        kind: "SFN_REGISTER_TASK_TOKEN",
        planId: created.planId,
        taskToken: "tok-live-123",
        executionArn: created.workflowExecutionArn!,
      },
      { store: fx.store, nowMs: () => NOW_MS + 500 }
    );

    const cancelRes = (await handleNetsEvent(
      makeEvent("POST", `/api/nets/${created.planId}/cancel`, {
        cancelToken: created.cancelToken,
        expectedRevision: 1,
      }),
      { store: fx.store, workflowAdapter: fx.wf, nowMs: () => NOW_MS + 2000 }
    )) as APIGatewayProxyStructuredResultV2;
    expect(cancelRes.statusCode).toBe(200);
    expect(fx.resumed).toHaveLength(1);
    expect(fx.resumed[0].token).toBe("tok-live-123");
    expect(fx.resumed[0].output.revision).toBe(2);
  });

  it("gracefully completes HTTP cancel even if SendTaskSuccess throws TaskTimedOut", async () => {
    const fx = makeFixture();
    fx.setThrowOnResume(true);
    const r1 = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 11,
        teamLimitUgm3: 150,
        clientRequestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
      { store: fx.store, workflowAdapter: fx.wf, nowMs: () => NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    const created = CreateNetsPlanResponseSchema.parse(JSON.parse(r1.body ?? "{}"));
    await handleNetsSfnTask(
      {
        kind: "SFN_REGISTER_TASK_TOKEN",
        planId: created.planId,
        taskToken: "tok-expired",
        executionArn: created.workflowExecutionArn!,
      },
      { store: fx.store, nowMs: () => NOW_MS + 500 }
    );
    const cancelRes = (await handleNetsEvent(
      makeEvent("POST", `/api/nets/${created.planId}/cancel`, {
        cancelToken: created.cancelToken,
        expectedRevision: 1,
      }),
      { store: fx.store, workflowAdapter: fx.wf, nowMs: () => NOW_MS + 2000 }
    )) as APIGatewayProxyStructuredResultV2;
    expect(cancelRes.statusCode).toBe(200);
    expect(JSON.parse(cancelRes.body ?? "{}").state).toBe("CALLED_OFF");
  });

  it("denies cancellation with HTTP 403 when CancelPracticePlan Cedar policy denies", async () => {
    const fx = makeFixture();
    const r1 = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 11,
        teamLimitUgm3: 150,
        clientRequestId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      }),
      { store: fx.store, workflowAdapter: fx.wf, nowMs: () => NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    const created = CreateNetsPlanResponseSchema.parse(JSON.parse(r1.body ?? "{}"));

    const deniedRes = (await handleNetsEvent(
      makeEvent("POST", `/api/nets/${created.planId}/cancel`, {
        cancelToken: created.cancelToken,
        expectedRevision: 1,
      }),
      {
        store: fx.store,
        workflowAdapter: fx.wf,
        nowMs: () => NOW_MS + 2000,
        cancelPolicyEvaluator: async () => ({
          decision: "DENY",
          engine: "AWS_VERIFIED_PERMISSIONS_LIVE",
          policyStoreId: "GYFcYUWDui9diiBGP2696R",
          action: "CancelPracticePlan",
          determiningPolicies: [],
          reason: "Denied by test",
          latencyMs: 12,
          evaluatedAtUtc: new Date(NOW_MS).toISOString(),
          context: {},
        }),
      }
    )) as APIGatewayProxyStructuredResultV2;
    expect(deniedRes.statusCode).toBe(403);
    expect(fx.plans.get(created.planId)?.status).toBe("OPEN");
  });

  it("seals SHA-256 audit digest in SFN_SEAL_AUDIT and exposes live counters on GET /api/nets/audit", async () => {
    const fx = makeFixture();
    const r1 = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 11,
        teamLimitUgm3: 150,
        clientRequestId: "12345678-1234-4234-8234-1234567890ab",
      }),
      { store: fx.store, workflowAdapter: fx.wf, nowMs: () => NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    const created = CreateNetsPlanResponseSchema.parse(JSON.parse(r1.body ?? "{}"));

    const sealed = await handleNetsSfnTask(
      {
        kind: "SFN_SEAL_AUDIT",
        planId: created.planId,
        outcome: "CALLED_OFF_SEALED",
        executionArn: created.workflowExecutionArn!,
      },
      { store: fx.store, nowMs: () => NOW_MS + 4000 }
    );
    expect(sealed.sealed).toBe(true);
    expect(String(sealed.auditDigest)).toMatch(/^[a-f0-9]{24}$/);
    fx.setSfnStatus("SUCCEEDED");

    const wfRes = (await handleNetsEvent(makeEvent("GET", `/api/nets/${created.planId}/workflow`), {
      store: fx.store,
      workflowAdapter: fx.wf,
      nowMs: () => NOW_MS + 4500,
    })) as APIGatewayProxyStructuredResultV2;
    const wf = NetsWorkflowStatusResponseSchema.parse(JSON.parse(wfRes.body ?? "{}"));
    expect(wf.status).toBe("SUCCEEDED");
    expect(wf.auditSealed).toBe(true);
    expect(wf.auditDigest).toBe(sealed.auditDigest);

    const auditRes = (await handleNetsEvent(makeEvent("GET", "/api/nets/audit"), {
      store: fx.store,
      nowMs: () => NOW_MS + 5000,
    })) as APIGatewayProxyStructuredResultV2;
    expect(auditRes.statusCode).toBe(200);
    const summary = NetsAuditSummaryResponseSchema.parse(JSON.parse(auditRes.body ?? "{}"));
    expect(summary.policiesCount).toBe(10);
    expect(summary.plansCreated).toBe(1);
    expect(summary.workflowsCompleted).toBe(1);
    expect(summary.allowCount).toBeGreaterThanOrEqual(1);
  });

  it("returns 404 on GET /api/nets/{id}/workflow for unknown planId", async () => {
    const fx = makeFixture();
    const res = (await handleNetsEvent(
      makeEvent("GET", "/api/nets/deadbeefdeadbeefdeadbeef/workflow"),
      { store: fx.store, workflowAdapter: fx.wf, nowMs: () => NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(404);
  });

  it("tracks DENY count when invalid cancelToken hits POST /api/nets/{id}/cancel", async () => {
    const fx = makeFixture();
    const res = (await handleNetsEvent(
      makeEvent("POST", "/api/nets/abcdef0123456789abcdef01/cancel", {
        cancelToken: "bad-token-00000000000",
      }),
      { store: fx.store, workflowAdapter: fx.wf, nowMs: () => NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(403);
    expect(fx.audit.denyCount).toBe(1);
  });

  it("returns LOCAL_SIM status cleanly when workflowAdapter is null", async () => {
    const fx = makeFixture();
    const r1 = (await handleNetsEvent(
      makeEvent("POST", "/api/nets", {
        venueId: "pitampura",
        dateIst: "2026-12-20",
        slotHour: 11,
        teamLimitUgm3: 150,
        clientRequestId: "abcdef01-2345-4678-89ab-cdef01234567",
      }),
      { store: fx.store, workflowAdapter: null, nowMs: () => NOW_MS }
    )) as APIGatewayProxyStructuredResultV2;
    const created = CreateNetsPlanResponseSchema.parse(JSON.parse(r1.body ?? "{}"));
    expect(created.workflowStatus).toBe("LOCAL_SIM");
  });
});
