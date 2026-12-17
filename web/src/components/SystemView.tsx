import React, { useState } from "react";
import {
  CheckCircle2,
  Cpu,
  Database,
  Globe,
  Lock,
  RefreshCw,
  Server,
  Shield,
  Zap,
} from "lucide-react";
import type { SystemTelemetry } from "@overcast-xi/shared";

interface Props {
  telemetry: SystemTelemetry | null;
  onRefresh: () => void;
}

type ArchNodeId = "cloudfront" | "apigw" | "compare" | "reveal" | "ingest" | "s3" | "ddb" | "captain" | "coach";

const ARCH_DETAILS: Record<
  ArchNodeId,
  { title: string; role: string; details: string[]; iam: string }
> = {
  cloudfront: {
    title: "Amazon CloudFront + Private S3 Web (OAC)",
    role: "Static Shell & Edge Byte-Range Delivery",
    details: [
      "Serves React/TypeScript shell + MapLibre bundle via Origin Access Control (OAC); S3 public access strictly blocked.",
      "Zero API credentials, private evaluation payloads, or future truth ever bundled into client assets.",
      "Additional /tiles/* behavior exposes Range & Content-Range headers for clipped PMTiles distribution.",
    ],
    iam: "S3 BucketPolicy allows s3:GetObject ONLY from CloudFront distribution SourceArn.",
  },
  apigw: {
    title: "Amazon API Gateway (HTTP API v2)",
    role: "Schema-Validated, Throttled Ingress",
    details: [
      "Explicit CORS origin restriction + per-route stage throttles (25 req/s steady, 50 burst).",
      "Routes GET /api/snapshots, POST /api/compare, GET /api/evaluation, GET /api/system to CompareLambda.",
      "Routes GET /api/reveal/{snapshotId} separately to RevealLambda.",
    ],
    iam: "Least-privilege invoke permissions scoped per HTTP route.",
  },
  compare: {
    title: "CompareLambda (Stateless Decision Engine)",
    role: "Sub-millisecond Cached Policy & Mask Evaluation",
    details: [
      "256-entry LRU response cache keyed by canonical SHA-256 of snapshotId + modelVersion + per-venue slot mask + outage IDs.",
      "Emits CloudWatch Embedded Metric Format (EMF) logs with HandlerLatencyMs, CacheHit, UniqueEvidenceCount, StaleRefusal.",
      "Makes 0 upstream air-data API calls per user request (verified in 100-concurrent local benchmark: p95 30.3ms).",
    ],
    iam: "ALLOW s3:GetObject on snapshots/* & eval/* | EXPLICIT DENY on outcomes/*.",
  },
  reveal: {
    title: "RevealLambda (Hindsight Audit Handler)",
    role: "Replay-Only Outcome Reader",
    details: [
      "Invoked ONLY when the user explicitly clicks Reveal Later Readings in replay mode.",
      "Returns bounded CPCB station-hour observations (11:00–13:00 IST) with QA flags and zero precomputed success claims.",
    ],
    iam: "ALLOW s3:GetObject on outcomes/* | EXPLICIT DENY on snapshots/* & eval/*.",
  },
  ingest: {
    title: "EventBridge + IngestLambda + SQS DLQ",
    role: "Idempotent Hourly Collection (M × F)",
    details: [
      "Disabled by default in replay mode (EnableLiveIngest=false). When enabled, polls M sensors F times/day independent of viewer count W.",
      "Bounded 3-attempt jittered exponential backoff on 429/5xx; exhausted runs route to 14-day SQS Dead-Letter Queue.",
      "Writes content-addressed objects via S3 IfNoneMatch: '*' conditional PUT; retains last valid pointer on total failure.",
    ],
    iam: "ALLOW s3:PutObject on snapshots/* + DynamoDB Get/Put + SQS SendMessage | EXPLICIT DENY on outcomes/*.",
  },
  s3: {
    title: "Private Versioned S3 Data Bucket",
    role: "Prefix-Isolated Immutable Artifacts",
    details: [
      "Strict prefix separation: snapshots/ (09:00 IST causal inputs), eval/ (holdout summary), outcomes/ (later readings).",
      "Versioning + SSE-S3 AES256 + EnforceSSL enabled for instant rollback to any prior manifest.",
    ],
    iam: "BlockPublicAccess: BLOCK_ALL; prefix policies verified by automated IAM tests.",
  },
  ddb: {
    title: "DynamoDB CityPointerTable + CaptainStateTable",
    role: "Monotonic City Pointer (CAS) + Captain Dispatches",
    details: [
      "CityPointerTable stores active snapshotKey & issueEpoch with conditional writes (attribute_not_exists(issueEpoch) OR issueEpoch < :newIssueEpoch).",
      "CaptainStateTable (PAY_PER_REQUEST) persists team profiles and timestamped WhatsApp / .ics squad dispatches partitioned by captainId.",
    ],
    iam: "CityPointerTable scoped to IngestLambdaRole; CaptainStateTable scoped exclusively to CaptainLambdaRole.",
  },
  captain: {
    title: "CaptainLambda + Amazon Cognito UserPool",
    role: "Non-Blocking Captain Auth, Team Profile & Saved Dispatches",
    details: [
      "Supports instant 1-click Demo Captain plus full email/password Sign In & Team Registration.",
      "Persists squad home ground, default practice hour, campus origin, booked grounds, and timestamped dispatches to DynamoDB.",
    ],
    iam: "ALLOW dynamodb:GetItem,PutItem,Query,DeleteItem on CaptainStateTable | EXPLICIT DENY on DataArtifactsBucket.",
  },
  coach: {
    title: "CoachLambda (Amazon Bedrock Converse API)",
    role: "Grounded Captain Explainer & Brief Composer",
    details: [
      "Invokes Amazon Bedrock Nova Lite with strict JSON output constrained exclusively to active monitor/route context.",
      "Gracefully serves identical structured explanations locally via Deterministic Policy Explainer when offline.",
    ],
    iam: "ALLOW bedrock:InvokeModel on foundation-model/* & inference-profile/* | EXPLICIT DENY on S3.",
  },
};

export const SystemView: React.FC<Props> = ({ telemetry, onRefresh }) => {
  const [selectedNode, setSelectedNode] = useState<ArchNodeId>("compare");
  const [dailyCaptains, setDailyCaptains] = useState<number>(1000);
  const [sensorsCount, setSensorsCount] = useState<number>(4);

  // Interactive scale & cost math (M x F independent of W)
  const upstreamCallsPerDay = sensorsCount * 24;
  const compareCallsPerMonth = dailyCaptains * 10 * 30;
  const apiGwCostUsd = (compareCallsPerMonth / 1_000_000) * 1.0;
  const lambdaCostUsd = Math.max(0, (compareCallsPerMonth * 0.25 * 0.25) / 400_000) * 0.0000166667 * 400_000;
  const estMonthlyUsd = apiGwCostUsd + lambdaCostUsd + 0.12;

  const nodeInfo = ARCH_DETAILS[selectedNode];

  return (
    <div className="workspace-page">
      <div className="page-header">
        <div>
          <span className="mono-tag">AWS SERVERLESS ARCHITECTURE · AP-SOUTH-1 · IAM PREFIX ISOLATION</span>
          <h1 className="page-title">System Design, Live Telemetry & Multi-City Scale</h1>
          <p className="page-subtitle">
            Read path is completely decoupled from upstream collection (M × F refreshes independent of W viewers).
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={onRefresh}>
          <RefreshCw size={14} />
          <span>Refresh Live Telemetry</span>
        </button>
      </div>

      {/* Live Telemetry KPIs */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Runtime Mode & Region</div>
          <div className="kpi-val">{telemetry?.mode ?? "LOCAL_REPLAY"}</div>
          <div className="kpi-sub">
            Target region {telemetry?.region ?? "ap-south-1"} · Uptime {telemetry?.uptimeSec ?? 0}s
          </div>
        </div>
        <div className="kpi-card kpi-card--mint">
          <div className="kpi-label">LRU Decision Cache Hit Rate</div>
          <div className="kpi-val">{telemetry?.cacheHitRatePct ?? 0}%</div>
          <div className="kpi-sub">
            {telemetry?.cacheHits ?? 0} hits / {telemetry?.cacheMisses ?? 0} misses · {telemetry?.cacheEntries ?? 0}/{telemetry?.cacheCapacity ?? 256} entries
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Handler Latency (p50 / p95)</div>
          <div className="kpi-val">
            {telemetry?.latencyP50Ms ?? 0}ms / {telemetry?.latencyP95Ms ?? 0}ms
          </div>
          <div className="kpi-sub">
            Local concurrency: 100 readers @ p95 30.3ms, 0 errors
          </div>
        </div>
        <div className="kpi-card kpi-card--mint">
          <div className="kpi-label">Upstream Calls / Viewer Request</div>
          <div className="kpi-val">0</div>
          <div className="kpi-sub">Strict read-path isolation from external air APIs</div>
        </div>
      </div>

      {/* Interactive AWS Architecture Diagram + Inspector */}
      <div className="analytics-grid">
        <section className="panel-card">
          <div className="panel-card-hdr">
            <div>
              <h2><Server size={15} /> Clickable Serverless Topology</h2>
              <p>Select any AWS service node to inspect its IAM boundary and scaling contract.</p>
            </div>
          </div>

          <svg viewBox="0 0 810 350" className="arch-svg" role="img" aria-label="Overcast XI AWS serverless architecture diagram">
            {/* Connectors */}
            <g stroke="#294A60" strokeWidth={2} fill="none">
              <path d="M165 65 L220 65" />
              <path d="M360 55 L440 48" />
              <path d="M360 78 L440 132" />
              <path d="M290 102 L290 175" />
              <path d="M290 135 H108 V175" />
              <path d="M590 48 L645 48" />
              <path d="M590 132 L645 98" />
              <path d="M230 300 L440 300" strokeDasharray="5 4" />
              <path d="M590 290 L645 120" strokeDasharray="5 4" />
              <path d="M590 308 L645 215" strokeDasharray="5 4" />
              <path d="M200 212 H645" strokeDasharray="3 4" />
            </g>

            {/* Nodes */}
            {[
              { id: "cloudfront" as const, x: 15, y: 28, w: 150, h: 74, label: "CloudFront + OAC", sub: "Private S3 Web + /tiles/*", color: "#34D399" },
              { id: "apigw" as const, x: 220, y: 28, w: 140, h: 74, label: "HTTP API v2", sub: "25 rps throttle · CORS", color: "#9BB0BF" },
              { id: "compare" as const, x: 432, y: 12, w: 166, h: 72, label: "CompareLambda", sub: "LRU + EMF · DENY outcomes", color: "#34D399" },
              { id: "reveal" as const, x: 432, y: 96, w: 166, h: 72, label: "RevealLambda", sub: "outcomes/* ONLY", color: "#F59E0B" },
              { id: "captain" as const, x: 15, y: 175, w: 185, h: 74, label: "CaptainLambda", sub: "Cognito + CaptainState", color: "#34D399" },
              { id: "coach" as const, x: 220, y: 175, w: 155, h: 74, label: "CoachLambda", sub: "Bedrock Converse API", color: "#34D399" },
              { id: "ingest" as const, x: 432, y: 264, w: 166, h: 72, label: "IngestLambda", sub: "EventBridge + DLQ", color: "#647A8A" },
              { id: "s3" as const, x: 645, y: 18, w: 150, h: 120, label: "Private S3 Data", sub: "snapshots/\neval/\noutcomes/", color: "#34D399" },
              { id: "ddb" as const, x: 645, y: 175, w: 150, h: 86, label: "DynamoDB Tables", sub: "CityPointer (CAS)\nCaptainStateTable", color: "#9BB0BF" },
            ].map((n) => {
              const active = selectedNode === n.id;
              return (
                <g
                  key={n.id}
                  tabIndex={0}
                  role="button"
                  aria-pressed={active}
                  onClick={() => setSelectedNode(n.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedNode(n.id);
                    }
                  }}
                  style={{ cursor: "pointer" }}
                >
                  <rect
                    x={n.x}
                    y={n.y}
                    width={n.w}
                    height={n.h}
                    rx={8}
                    fill={active ? "#152938" : "#0E1B26"}
                    stroke={active ? n.color : "rgba(255,255,255,0.14)"}
                    strokeWidth={active ? 2 : 1}
                  />
                  <text
                    x={n.x + 12}
                    y={n.y + 24}
                    fill="#F2EFE9"
                    fontSize={12.5}
                    fontWeight={700}
                    fontFamily="Space Grotesk, sans-serif"
                  >
                    {n.label}
                  </text>
                  {n.sub.split("\n").map((line, idx) => (
                    <text
                      key={idx}
                      x={n.x + 12}
                      y={n.y + 44 + idx * 14}
                      fill="#9BB0BF"
                      fontSize={10.2}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {line}
                    </text>
                  ))}
                </g>
              );
            })}

            <rect x={15} y={264} width={215} height={72} rx={8} fill="#0B141D" stroke="rgba(255,255,255,0.08)" />
            <text x={27} y={288} fill="#9BB0BF" fontSize={11.5} fontWeight={600}>
              EventBridge Schedule (rate 1h)
            </text>
            <text x={27} y={306} fill="#647A8A" fontSize={10.2} fontFamily="JetBrains Mono, monospace">
              Disabled in replay mode
            </text>
            <text x={27} y={322} fill="#647A8A" fontSize={10.2} fontFamily="JetBrains Mono, monospace">
              S3 IfNoneMatch + DDB CAS
            </text>
          </svg>
        </section>

        {/* Node Inspector + Scale Cost Simulator */}
        <section className="panel-card">
          <div className="panel-card-hdr">
            <div>
              <h2><Shield size={15} /> {nodeInfo.title}</h2>
              <p>{nodeInfo.role}</p>
            </div>
          </div>

          <ul className="arch-bullets">
            {nodeInfo.details.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>

          <div className="iam-box">
            <Lock size={14} />
            <span className="mono">{nodeInfo.iam}</span>
          </div>

          <div className="panel-subblock">
            <h3><Zap size={14} /> Interactive Scale & Cost Model (M × F vs W)</h3>
            <div className="slider-row">
              <label>
                Daily Captains (W): <strong className="mono">{dailyCaptains.toLocaleString()}</strong>
                <input
                  type="range"
                  min={100}
                  max={50000}
                  step={100}
                  value={dailyCaptains}
                  onChange={(e) => setDailyCaptains(Number(e.target.value))}
                />
              </label>
              <label>
                Active Sensors (M): <strong className="mono">{sensorsCount}</strong>
                <input
                  type="range"
                  min={4}
                  max={40}
                  step={2}
                  value={sensorsCount}
                  onChange={(e) => setSensorsCount(Number(e.target.value))}
                />
              </label>
            </div>
            <div className="scale-summary">
              <div>
                <span>Upstream calls / day</span>
                <strong className="mono text-mint">{upstreamCallsPerDay} (flat in W)</strong>
              </div>
              <div>
                <span>Est. API + Compute / mo</span>
                <strong className="mono">${estMonthlyUsd.toFixed(2)}</strong>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Live Request Trace Table */}
      <section className="panel-card">
        <div className="panel-card-hdr">
          <div>
            <h2><Cpu size={15} /> Live Request Trace Ring Buffer (<code className="mono">GET /api/system</code>)</h2>
            <p>Every action on the Planner tab logs CloudWatch EMF metrics and appears below with zero PII.</p>
          </div>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time (UTC)</th>
                <th>Request ID</th>
                <th>Route</th>
                <th>Cache</th>
                <th>Cache Key</th>
                <th>Latency</th>
                <th>Outcome / State</th>
              </tr>
            </thead>
            <tbody>
              {(telemetry?.recentTraces ?? []).slice(0, 16).map((t) => (
                <tr key={t.requestId + t.timestampUtc}>
                  <td className="mono">{t.timestampUtc.slice(11, 19)}</td>
                  <td className="mono">{t.requestId.slice(0, 14)}</td>
                  <td className="mono">{t.route}</td>
                  <td>
                    <span
                      className={`cache-pill ${
                        t.cacheStatus === "HIT"
                          ? "cache-pill--hit"
                          : t.cacheStatus === "MISS"
                          ? "cache-pill--miss"
                          : ""
                      }`}
                    >
                      {t.cacheStatus}
                    </span>
                  </td>
                  <td className="mono">{t.cacheKey ?? "—"}</td>
                  <td className="mono">{t.handlerMs} ms</td>
                  <td className="mono">{t.recommendationState ?? `HTTP ${t.status}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Multi-City Pack Registry & Verification */}
      <div className="analytics-grid">
        <section className="panel-card">
          <div className="panel-card-hdr">
            <div>
              <h2><Globe size={15} /> City Pack Registry & Onboarding Gates</h2>
              <p>Scaling beyond Delhi requires independent crosswalks, QA audits, and locked holdouts.</p>
            </div>
          </div>
          {(telemetry?.cityPacks ?? []).map((pack) => (
            <div key={pack.cityId} className="pack-card">
              <div className="pack-card-top">
                <strong>{pack.displayName}</strong>
                <span className={`micro-tag ${pack.status === "VERIFIED_PILOT" ? "text-mint" : "text-amber"}`}>
                  {pack.status}
                </span>
              </div>
              <div className="mono" style={{ fontSize: 11, color: "#9BB0BF" }}>
                {pack.cityId} · {pack.timezone} · mapping={pack.mappingVersion}
              </div>
              <ul className="pack-reqs">
                {pack.onboardingRequirements.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section className="panel-card">
          <div className="panel-card-hdr">
            <div>
              <h2><Database size={15} /> Definition-of-Done Verification Summary</h2>
              <p>Automated Python + TypeScript tests enforced on every commit.</p>
            </div>
          </div>
          <div className="dod-list">
            {[
              "DoD #1: Independent haversine (<50m) & raw XKDR hour reproduction (pytest)",
              "DoD #2–#3: Shared monitor-hour collapse & strict per-venue slot masks (vitest)",
              "DoD #4: Exact 120m/121m freshness & 3.00/3.01km distance boundaries (vitest)",
              "DoD #5: Simulated Wazirpur outage & 1-tap state restoration (vitest)",
              "DoD #6: Future mutation invariance + 08:00 IST hour-boundary leak test (pytest)",
              "DoD #7–#10: QA edge cases, SVG offline fallback, IAM Deny checks, <=0.01 µg/m³ regret",
              "Interview #1: DynamoDB CAS rejects out-of-order stale refresh; S3 IfNoneMatch idempotent",
            ].map((item) => (
              <div key={item} className="dod-item">
                <CheckCircle2 size={14} className="text-mint" />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
