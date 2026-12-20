import http from "node:http";
import { resolve } from "node:path";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { handleAgentEvent } from "./agentHandler.js";
import { handleCaptainEvent } from "./captainHandler.js";
import { handleCoachEvent } from "./coachHandler.js";
import { handleCompareEvent } from "./compareHandler.js";
import { handleLiveEvent } from "./liveHandler.js";
import { handleRevealEvent } from "./revealHandler.js";
import { handleSwarmEvent } from "./swarmHandler.js";
import { handleVoiceEvent } from "./voiceHandler.js";
import { LocalArtifactStore } from "./storage.js";

const PORT = Number(process.env.PORT ?? 8787);
const DATA_DIR = resolve(process.env.LOCAL_DATA_DIR ?? new URL("../../data", import.meta.url).pathname);

const store = new LocalArtifactStore(DATA_DIR);

function toLambdaEvent(
  req: http.IncomingMessage,
  url: URL,
  body: string | undefined
): APIGatewayProxyEventV2 {
  const rawPath = url.pathname;
  const rawQueryString = url.search.startsWith("?") ? url.search.slice(1) : "";
  const queryStringParameters: Record<string, string> = {};
  for (const [k, v] of url.searchParams.entries()) {
    queryStringParameters[k] = v;
  }
  return {
    version: "2.0",
    routeKey: `${req.method ?? "GET"} ${rawPath}`,
    rawPath,
    rawQueryString,
    queryStringParameters,
    headers: Object.fromEntries(
      Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : v ?? ""])
    ),
    requestContext: {
      accountId: "local",
      apiId: "local",
      domainName: "localhost",
      domainPrefix: "localhost",
      http: {
        method: req.method ?? "GET",
        path: rawPath,
        protocol: "HTTP/1.1",
        sourceIp: "127.0.0.1",
        userAgent: String(req.headers["user-agent"] ?? "local"),
      },
      requestId: `local-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      routeKey: `${req.method ?? "GET"} ${rawPath}`,
      stage: "$default",
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    body,
    isBase64Encoded: false,
  };
}

export function createLocalServer(customStore = store): http.Server {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const rawPath = url.pathname;

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const body = chunks.length > 0 ? Buffer.concat(chunks).toString("utf-8") : undefined;
    const event = toLambdaEvent(req, url, body);

    const isReveal = rawPath.startsWith("/api/reveal/") || rawPath.startsWith("/reveal/");
    const isLive =
      rawPath === "/api/live" ||
      rawPath === "/live" ||
      rawPath === "/api/route" ||
      rawPath === "/route" ||
      rawPath === "/api/geocode" ||
      rawPath === "/geocode" ||
      rawPath === "/api/explore" ||
      rawPath === "/explore" ||
      rawPath.startsWith("/api/engineering/") ||
      rawPath.startsWith("/engineering/");
    const isCaptain = rawPath.startsWith("/api/captain/") || rawPath.startsWith("/captain/");
    const isCoach = rawPath === "/api/coach" || rawPath === "/coach";
    const isVoice = rawPath === "/api/voice" || rawPath === "/voice";
    const isAgent = rawPath.startsWith("/api/agent/") || rawPath.startsWith("/agent/");
    const isSwarm =
      rawPath.startsWith("/api/swarm/") ||
      rawPath.startsWith("/swarm/") ||
      rawPath === "/api/nets" ||
      rawPath.startsWith("/api/nets/") ||
      rawPath === "/nets" ||
      rawPath.startsWith("/nets/");
    const result = (await (isReveal
      ? handleRevealEvent(event, customStore)
      : isLive
      ? handleLiveEvent(event)
      : isCaptain
      ? handleCaptainEvent(event)
      : isCoach
      ? handleCoachEvent(event)
      : isVoice
      ? handleVoiceEvent(event)
      : isAgent
      ? handleAgentEvent(event, customStore)
      : isSwarm
      ? handleSwarmEvent(event)
      : handleCompareEvent(event, customStore))) as APIGatewayProxyStructuredResultV2;

    res.writeHead(result.statusCode ?? 200, result.headers as Record<string, string>);
    res.end(result.body ?? "");
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createLocalServer();
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Overcast XI local API listening on http://127.0.0.1:${PORT} (data=${DATA_DIR})`);
  });
}
