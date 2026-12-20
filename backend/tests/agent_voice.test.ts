import { resolve } from "node:path";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { beforeEach, describe, expect, it } from "vitest";
import { handleAgentEvent, type AgentStore, type SnsNotifier, type StepFunctionsExecutor } from "../src/agentHandler.js";
import { LocalArtifactStore } from "../src/storage.js";
import { clearVoiceCacheForTest, handleVoiceEvent, type PollyInvoker } from "../src/voiceHandler.js";

const DATA_DIR = resolve(process.cwd(), "../data");

function makeEvent(method: string, path: string, body?: unknown): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: "",
    headers: { "content-type": "application/json" },
    requestContext: {
      accountId: "test",
      apiId: "test",
      domainName: "test",
      domainPrefix: "test",
      http: { method, path, protocol: "HTTP/1.1", sourceIp: "127.0.0.1", userAgent: "vitest" },
      requestId: "test-req-agent",
      routeKey: `${method} ${path}`,
      stage: "$default",
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    isBase64Encoded: false,
  };
}

class MemoryAgentStore implements AgentStore {
  public runs: unknown[] = [];
  public decisions: unknown[] = [];
  async saveRun(run: unknown) {
    this.runs.unshift(run);
  }
  async listRuns() {
    return this.runs as never[];
  }
  async saveDecisionIfRequested(dec: unknown) {
    this.decisions.unshift(dec);
  }
}

describe("Overcast XI Voice Agent (Polly) & Multi-Agent Orchestrator", () => {
  beforeEach(() => {
    clearVoiceCacheForTest();
  });

  it("synthesizes generative voice via Polly invoker and hits cache on repeat", async () => {
    let calls = 0;
    const mockPolly: PollyInvoker = {
      async synthesize() {
        calls += 1;
        return Uint8Array.from([73, 68, 51, 3, 0]);
      },
    };

    const r1 = (await handleVoiceEvent(
      makeEvent("POST", "/api/voice", { text: "Practice at 13:00 IST.", voiceId: "Arjun" }),
      mockPolly
    )) as APIGatewayProxyStructuredResultV2;
    expect(r1.statusCode).toBe(200);
    const p1 = JSON.parse(r1.body ?? "{}");
    expect(p1.source).toBe("AWS_POLLY_GENERATIVE");
    expect(p1.cached).toBe(false);
    expect(p1.audioBase64.length).toBeGreaterThan(0);

    const r2 = (await handleVoiceEvent(
      makeEvent("POST", "/api/voice", { text: "Practice at 13:00 IST.", voiceId: "Arjun" }),
      mockPolly
    )) as APIGatewayProxyStructuredResultV2;
    const p2 = JSON.parse(r2.body ?? "{}");
    expect(p2.cached).toBe(true);
    expect(calls).toBe(1);
  });

  it("executes all 4 agents, benchmarks 4 open-source models, calls Step Functions, and flags outage", async () => {
    const store = new LocalArtifactStore(DATA_DIR);
    const agentStore = new MemoryAgentStore();
    const mockPolly: PollyInvoker = {
      async synthesize() {
        return Uint8Array.from([73, 68, 51, 4]);
      },
    };
    const mockSfn: StepFunctionsExecutor = {
      async startSync() {
        return "arn:aws:states:ap-southeast-2:959442875289:express:OvercastAgentWorkflow:run-123";
      },
    };

    const resp = (await handleAgentEvent(
      makeEvent("POST", "/api/agent/run", {
        prompt: "Simulate Wazirpur offline outage and update the squad by voice",
        mode: "REPLAY",
        voiceId: "Kiara",
        autoDispatch: true,
      }),
      store,
      agentStore,
      mockPolly,
      mockSfn
    )) as APIGatewayProxyStructuredResultV2;

    expect(resp.statusCode).toBe(200);
    const body = JSON.parse(resp.body ?? "{}");
    expect(body.steps).toHaveLength(4);
    expect(body.steps[0].status).toBe("WARN");
    expect(body.modelVotes).toHaveLength(4);
    expect(body.modelVotes[0].winner).toBe(true);
    expect(body.stepFunctionsExecutionArn).toContain("OvercastAgentWorkflow");
    expect(body.voice.source).toBe("AWS_POLLY_GENERATIVE");
    expect(agentStore.runs).toHaveLength(1);
    expect(agentStore.decisions).toHaveLength(1);
  });

  it("synthesizes Hindi (hi-IN) Kajal Neural voice and publishes SNS alert", async () => {
    const store = new LocalArtifactStore(DATA_DIR);
    const agentStore = new MemoryAgentStore();
    const mockPolly: PollyInvoker = {
      async synthesize({ voiceId, engine, languageCode }) {
        expect(voiceId).toBe("Kajal");
        expect(engine).toBe("neural");
        expect(languageCode).toBe("hi-IN");
        return Uint8Array.from([73, 68, 51, 9]);
      },
    };
    const mockSns: SnsNotifier = {
      async publishBrief() {
        return "sns-msg-hi-001";
      },
    };

    const resp = (await handleAgentEvent(
      makeEvent("POST", "/api/agent/run", {
        prompt: "हिंदी में अपडेट दें",
        mode: "REPLAY",
        language: "hi-IN",
        voiceId: "Arjun",
        autoDispatch: true,
      }),
      store,
      agentStore,
      mockPolly,
      undefined,
      mockSns
    )) as APIGatewayProxyStructuredResultV2;

    expect(resp.statusCode).toBe(200);
    const body = JSON.parse(resp.body ?? "{}");
    expect(body.snsMessageId).toBe("sns-msg-hi-001");
    expect(body.voice.source).toBe("AWS_POLLY_NEURAL");
    expect(body.voice.voiceId).toBe("Kajal");
    expect(body.voice.language).toBe("hi-IN");
    expect(body.spokenBrief).toContain("ओवरकास्ट");
  });

  it("adapts globalContext cleanly for Mumbai Hindi brief & SNS alert without mentioning Pitampura", async () => {
    const store = new LocalArtifactStore(DATA_DIR);
    const agentStore = new MemoryAgentStore();
    let publishedMsg = "";
    const mockPolly: PollyInvoker = {
      async synthesize({ voiceId, engine, languageCode }) {
        expect(voiceId).toBe("Kajal");
        expect(engine).toBe("neural");
        expect(languageCode).toBe("hi-IN");
        return Uint8Array.from([73, 68, 51, 7]);
      },
    };
    const mockSns: SnsNotifier = {
      async publishBrief(_subject, message) {
        publishedMsg = message;
        return "sns-msg-mumbai-hi";
      },
    };

    const resp = (await handleAgentEvent(
      makeEvent("POST", "/api/agent/run", {
        prompt: "Brief Mumbai team in Hindi",
        mode: "REPLAY",
        language: "hi-IN",
        voiceId: "Kajal",
        autoDispatch: true,
        globalContext: {
          cityName: "Mumbai",
          country: "India",
          activityLabel: "Running & Cycling",
          currentPm25: 37,
          bestWindowStart: 19,
          bestWindowEnd: 21,
          bestWindowAvgPm25: 27,
          exposureReductionPct: 72,
          headline: "Best window: 19:00–21:00 (27 µg/m³ PM2.5)",
        },
      }),
      store,
      agentStore,
      mockPolly,
      undefined,
      mockSns
    )) as APIGatewayProxyStructuredResultV2;

    expect(resp.statusCode).toBe(200);
    const body = JSON.parse(resp.body ?? "{}");
    expect(body.finalHeadline).toContain("Mumbai");
    expect(body.finalHeadline).toContain("19:00–21:00");
    expect(body.spokenBrief).toContain("Mumbai");
    expect(body.spokenBrief).not.toContain("Pitampura");
    expect(body.spokenBrief).not.toContain("पीतमपुरा");
    expect(publishedMsg).toContain("Mumbai, India");
    expect(body.snsMessageId).toBe("sns-msg-mumbai-hi");
  });
});
