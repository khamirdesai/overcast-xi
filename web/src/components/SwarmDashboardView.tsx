import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Activity, ArrowUpRight, AudioLines, Bus, Check, Clock3, Cpu, GitFork,
  HeartPulse, LockKeyhole, MapPin, Navigation, Network, Play, Plus, Radio,
  RefreshCw, ShieldCheck, Trophy, Users, Wind, Workflow, type LucideIcon,
} from "lucide-react";
import type {
  GeoPlace, GlobalExploreResponse, SwarmCohortId, SwarmCohortState,
  SwarmDashboardResponse, SwarmWaveRecord,
} from "@overcast-xi/shared";
import { fetchSwarmState, postSwarmCheckin, postSwarmWave } from "../api.js";

interface Props {
  place: GeoPlace;
  exploreData: GlobalExploreResponse | null;
  reducedMotion: boolean;
  onGoExplore: () => void;
  onGoAgents: () => void;
}

type Dashboard = SwarmDashboardResponse;
type Action = SwarmCohortId | "wave";
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 }).format;
const hour = (value: number) => String(value).padStart(2, "0") + ":00";
const pm = (value: number | null | undefined) =>
  value == null ? undefined : Math.max(0, Math.min(1200, value));

const cohortIcons: Record<string, LucideIcon> = {
  activity: Activity, bus: Bus, trophy: Trophy, "heart-pulse": HeartPulse,
  navigation: Navigation, radio: Radio,
};

const stages = [
  { id: "cohorts", icon: Users, title: "6 User Cohorts", subtitle: "Live check-ins" },
  { id: "ingress", icon: Network, title: "API Edge", subtitle: "Singleflight" },
  { id: "mlgate", icon: Cpu, title: "6-Model ML", subtitle: "SSM gate" },
  { id: "sfn", icon: Workflow, title: "Step Functions", subtitle: "4-agent swarm" },
  { id: "sqs_kms", icon: LockKeyhole, title: "SQS + KMS", subtitle: "Secrets HMAC" },
  { id: "delivery", icon: ShieldCheck, title: "Polly + SNS", subtitle: "Protected users" },
];

function Metrics({ data }: { data: Dashboard }) {
  const { summary, ssmConfig, kmsAuditSeal, sqsTelemetry, xrayTraceId } = data;
  const { totalActiveUsers, totalProtectedToday, activeAgentsOnline } = summary;
  const coverage = totalActiveUsers ? 100 * totalProtectedToday / totalActiveUsers : 0;
  return (
    <section className="swarm-metrics" aria-label="Swarm overview">
      <article className="swarm-card swarm-metric">
        <h2><Users size={16} /> Simulated participants</h2>
        <div className="swarm-row">
          <strong>{number(totalActiveUsers)}</strong>
          <svg className="swarm-ring" viewBox="0 0 60 60" role="img" aria-label={coverage.toFixed(1) + "% protected"}>
            <circle cx="30" cy="30" r="26" />
            <circle cx="30" cy="30" r="26" pathLength="100" strokeDasharray={`${coverage} 100`} transform="rotate(-90 30 30)" />
            <text x="30" y="34" textAnchor="middle">{Math.round(coverage)}%</text>
          </svg>
        </div>
        <span>{number(totalProtectedToday)} protected today</span>
      </article>
      <article className="swarm-card swarm-metric">
        <h2><Wind size={17} /> Estimated exposure difference</h2>
        <div><strong>{number(summary.totalCommunityDoseSavedMg)}</strong> mg PM2.5</div>
        <span className="swarm-pill"><Clock3 size={12} /> Clean window {data.cohorts[0]?.targetWindowLabel}</span>
      </article>
      <article className="swarm-card swarm-metric">
        <h2><GitFork size={16} /> Swarm agents online</h2>
        <div><strong>{activeAgentsOnline}/6</strong> <span className="swarm-pill" data-warn={activeAgentsOnline < 6}>
          {activeAgentsOnline === 6 ? "ONLINE" : "PARTIAL"}
        </span></div>
        <span>{number(summary.wavesExecuted)} {summary.wavesExecuted === 1 ? "wave" : "waves"} executed</span>
      </article>
      <article className="swarm-card swarm-metric swarm-stack">
        <h2><Activity size={16} /> AWS stack status</h2>
        <b>{data.awsServicesActive.length} Services · ap-southeast-2</b>
        <div className="swarm-inline">
          <span className="swarm-pill" data-warn={ssmConfig.source === "DEFAULT_FALLBACK"}>SSM: {ssmConfig.source}</span>
          <span className="swarm-pill">SQS: {number(sqsTelemetry.totalDispatched)} accepted</span>
          <span className="swarm-pill" data-warn={kmsAuditSeal.secretSource === "LOCAL_FALLBACK"}>KMS+Secrets: {kmsAuditSeal.secretSource}</span>
          {data.cedarPolicy && (
            <span
              className="swarm-pill"
              data-warn={data.cedarPolicy.engine !== "AWS_VERIFIED_PERMISSIONS_LIVE"}
              title={`Amazon Verified Permissions store ${data.cedarPolicy.policyStoreId} (${data.cedarPolicy.policiesLoaded.length} Cedar policies, fail-closed)`}
            >
              <ShieldCheck size={11} /> Cedar: {data.cedarPolicy.engine === "AWS_VERIFIED_PERMISSIONS_LIVE" ? "LIVE" : "LOCAL"} ({data.cedarPolicy.policyStoreId.slice(0, 8)})
            </span>
          )}
          {xrayTraceId && <span className="swarm-pill" title={xrayTraceId}>X-Ray {xrayTraceId.slice(0, 12)}…</span>}
        </div>
      </article>
    </section>
  );
}

function FlowLink({ reducedMotion, index }: { reducedMotion: boolean; index: number }) {
  return (
    <svg className="swarm-link" aria-hidden="true" viewBox="0 0 48 48">
      {["M0 14 C22 14 26 34 48 34", "M0 34 C22 34 26 14 48 14"].map((path, i) => (
        <g key={path}>
          <path d={path} stroke={i ? "#43728a" : "#479e8d"} strokeWidth="1.5" fill="none" />
          {!reducedMotion && (
            <circle r={i ? 2 : 3} fill={i ? "#9ad9ff" : "#8effcb"}>
              <animateMotion path={path} begin={`-${index * 0.35 + i * 0.7}s`} dur={i ? "2s" : "1.55s"} repeatCount="indefinite" />
            </circle>
          )}
        </g>
      ))}
    </svg>
  );
}

function CommandStage({ data, reducedMotion, busy, launch, notice }: {
  data: Dashboard;
  reducedMotion: boolean;
  busy: Action | null;
  launch: () => void;
  notice: string;
}) {
  const [selected, select] = useState("sfn");
  const node = data.workflowNodes.find(n => n.id === selected);
  const { ssmConfig, kmsAuditSeal, sqsTelemetry, xrayTraceId } = data;
  return (
    <section className="swarm-stage" aria-label="Multi-user swarm workflow">
      <header className="swarm-row">
        <div>
          <h2>Live swarm workflow</h2>
          <p role="status">{busy === "wave" ? "Dispatching cohort alerts…" : notice || "Select a stage to inspect its telemetry."}</p>
        </div>
        <button className="swarm-launch" disabled={!!busy} onClick={launch}>
          <Play size={15} fill="currentColor" />
          {busy === "wave" ? "Launching wave…" : "Launch Live AWS Swarm Wave"}
        </button>
      </header>
      <ol className="swarm-dag">
        {stages.map(({ id, icon: Icon, title, subtitle }, index) => {
          const telemetry = data.workflowNodes.find(n => n.id === id);
          return (
            <li key={id}>
              <button className="swarm-node" aria-pressed={id === selected} aria-controls="swarm-inspector"
                onClick={() => select(id)} data-status={telemetry?.status}>
                <span className="swarm-node-meta">0{index + 1}<span>{telemetry ? telemetry.latencyMs + " ms" : "—"}</span></span>
                <Icon size={25} strokeWidth={1.7} />
                <b>{title}</b>
                <span>{subtitle}</span>
                {busy === "wave" && !reducedMotion && (
                  <span className="swarm-ripple" style={{ animationDelay: index * 260 + "ms" }} />
                )}
              </button>
              {index < stages.length - 1 && <FlowLink index={index} reducedMotion={reducedMotion} />}
            </li>
          );
        })}
      </ol>
      <div className="swarm-inspector" id="swarm-inspector" aria-label="Node telemetry inspector" role="region">
        <div aria-live="polite">
          {node ? <>
            <div className="swarm-inline">
              <h3>{node.awsService}</h3>
              <span className="swarm-pill" data-warn={node.status === "DEGRADED"}>{node.status}</span>
            </div>
            <p>{node.detail}</p>
            <div className="swarm-readout">{node.latencyMs} ms · {node.throughputLabel}</div>
          </> : <p>Telemetry unavailable for this stage.</p>}
        </div>
        <dl>
          <dt>SSM</dt><dd>{ssmConfig.conformalThresholdUgM3} µg/m³ · fan-out {ssmConfig.swarmFanoutLimit}</dd>
          <dt>KMS</dt><dd>{kmsAuditSeal.keyAlias} · {kmsAuditSeal.verified ? "Seal verified" : "Unverified"}</dd>
          <dt>SQS</dt><dd>{sqsTelemetry.queueName} · ~{number(sqsTelemetry.approxMessages)} pending</dd>
          <dt>X-Ray</dt><dd>{xrayTraceId || "No trace attached"}</dd>
        </dl>
      </div>
    </section>
  );
}

function CohortCard({ cohort, busy, checkIn, feedback }: {
  cohort: SwarmCohortState;
  busy: Action | null;
  checkIn: () => void;
  feedback?: string;
}) {
  const Icon = cohortIcons[cohort.icon] ?? Users;
  const pending = busy === cohort.id;
  return (
    <article className="swarm-card swarm-cohort" aria-busy={pending}>
      <div className="swarm-row">
        <span className="swarm-icon"><Icon size={21} /></span>
        <span className="swarm-pill" data-warn={cohort.status === "MONITORING"}>{cohort.status}</span>
      </div>
      <h3>{cohort.name}</h3>
      <p>{cohort.roleLabel}</p>
      <dl>
        <div><dt>Active</dt><dd>{number(cohort.activeUsers)}</dd></div>
        <div><dt>Protected</dt><dd>{number(cohort.protectedUsers)}</dd></div>
        <div><dt>Dose saved</dt><dd>{number(cohort.totalCommunitySavedMg)} <small>mg</small></dd></div>
      </dl>
      <div className="swarm-row">
        <b>{cohort.exposureSavedPct}% less exposure</b>
        <span>{number(cohort.lungDoseSavedUgPerUser)} µg saved per user</span>
      </div>
      <div className="swarm-track"><span style={{ width: cohort.exposureSavedPct + "%" }} /></div>
      <p>{cohort.lastActionNote}</p>
      <div className="swarm-row swarm-checkin">
        <span role="status">{feedback || cohort.targetWindowLabel}</span>
        <button className="swarm-button" disabled={!!busy} onClick={checkIn} aria-label={`Check in live with ${cohort.name}`}>
          {feedback === "Checked in" ? <Check size={15} /> : <Plus size={15} />}
          {pending ? "Checking in…" : "Check In Live"}
        </button>
      </div>
    </article>
  );
}

function ExposureChart({ exploreData, data, onGoExplore }: Pick<Props, "exploreData" | "onGoExplore"> & { data: Dashboard }) {
  const [cursor, setCursor] = useState<number | null>(null);
  const slots = exploreData?.hourly.slice(0, 24) ?? [];
  const clean = exploreData?.bestWindow;
  const measured = slots.filter(slot => slot.pm25 != null);
  const protectedCount = number(data.summary.totalProtectedToday);
  if (!clean || !measured.length) {
    return (
      <section className="swarm-card swarm-row swarm-empty">
        <div><h2>Community exposure shift</h2><p>Hourly PM2.5 readings are unavailable for {data.city}.</p></div>
        <button className="swarm-button" onClick={onGoExplore}>Explore forecast <ArrowUpRight size={15} /></button>
      </section>
    );
  }
  const peak = measured.reduce((max, slot) => (slot.pm25! > max.pm25! ? slot : max));
  const inWindow = (h: number) => clean.startHour <= clean.endHour
    ? h >= clean.startHour && h < clean.endHour
    : h >= clean.startHour || h < clean.endHour;
  const selected = slots[cursor ?? -1] ?? peak;
  const ceiling = Math.max(10, Math.ceil(peak.pm25! / 10) * 10);
  const step = 1000 / slots.length;
  const y = (value: number) => 164 - value / ceiling * 154;
  const description = (slot: typeof peak) =>
    `${hour(slot.hourLocal)} · ${slot.pm25 == null ? "No reading" : slot.pm25 + " µg/m³"} · ${protectedCount} protected today`;
  const target = hour(clean.startHour) + "–" + hour(clean.endHour);
  const windowSlots = slots.filter(slot => inWindow(slot.hourLocal));
  const hasWindow = clean.avgPm25 != null && windowSlots.length > 0;
  const center = (slot: typeof peak) => (slots.indexOf(slot) + 0.5) * 100 / slots.length;
  const origin = center(peak);
  const destination = hasWindow
    ? windowSlots.reduce((sum, slot) => sum + center(slot), 0) / windowSlots.length
    : origin;
  const canShift = hasWindow && peak.pm25! > clean.avgPm25! && !inWindow(peak.hourLocal);
  const remaining = data.summary.totalActiveUsers - data.summary.totalProtectedToday;
  return (
    <section className="swarm-card swarm-chart">
      <div className="swarm-row">
        <div>
          <h2>Community exposure shift</h2>
          <p>Hourly PM2.5 in µg/m³ · {data.city} local time</p>
        </div>
        <output className="swarm-tooltip" id="swarm-hour-tip">{description(selected)}</output>
      </div>
      {canShift && (
        <div className="swarm-migration" key={data.recentWaves[0]?.waveId} aria-hidden="true"
          style={{ "--from": origin + "%", "--to": destination + "%" } as CSSProperties}>
          <div className="swarm-route" style={{ left: Math.min(origin, destination) + "%", width: Math.abs(destination - origin) + "%" }} />
          <span className="swarm-origin" />
          {data.summary.totalProtectedToday > 0 && (
            <div className="swarm-travelers">
              {data.cohorts.map(cohort => cohort.protectedUsers > 0 && (
                <span key={cohort.id} style={{ flexGrow: cohort.protectedUsers }} />
              ))}
            </div>
          )}
        </div>
      )}
      <div className="swarm-plot">
        <div className="swarm-scale"><span>{ceiling}</span><span>{ceiling / 2}</span><span>0</span></div>
        <svg viewBox="0 0 1000 170" preserveAspectRatio="none" aria-hidden="true">
          {[10, 87, 164].map(tick => <path key={tick} d={`M0 ${tick} H1000`} stroke="#deded8" strokeDasharray="4 4" />)}
          {slots.map((slot, i) => {
            const cleanHour = hasWindow && inWindow(slot.hourLocal);
            const top = y(slot.pm25 ?? 0);
            return (
              <g key={i}>
                {cleanHour && <rect x={i * step} width={step + 0.1} height="164" fill="#d9f2e4" />}
                {slot === selected && <rect x={i * step} width={step} height="164" fill="#112c1d" opacity=".07" />}
                {slot.pm25 != null && (
                  <rect x={(i + 0.16) * step} y={top} width={step * 0.68} height={164 - top} rx="4"
                    fill={cleanHour ? "#20895b" : slot === peak ? "#C2591A" : "#f3d3bc"} />
                )}
              </g>
            );
          })}
          <path d={slots.map((slot, i) => slot.pm25 == null ? "" :
            `${slots[i - 1]?.pm25 == null ? "M" : "L"}${(i + 0.5) * step} ${y(slot.pm25)}`).join(" ")}
            stroke="#a44d1a" strokeWidth="2" vectorEffect="non-scaling-stroke" fill="none" />
        </svg>
        <div className="swarm-hours" onMouseLeave={() => setCursor(null)} onBlur={() => setCursor(null)}>
          {slots.map((slot, i) => (
            <button key={i} aria-label={description(slot)} onMouseEnter={() => setCursor(i)}
              onFocus={() => setCursor(i)} onClick={() => setCursor(i)}>
              {i % 3 === 0 && <span>{String(slot.hourLocal).padStart(2, "0")}</span>}
            </button>
          ))}
        </div>
      </div>
      {hasWindow ? <>
        <div className="swarm-row swarm-shift">
          <b>Peak · {hour(peak.hourLocal)} · {peak.pm25} µg/m³</b>
          <b>Clean window · {target} · {clean.avgPm25} µg/m³</b>
        </div>
        {canShift && <p>Projected shift into the clean window for {protectedCount} of {number(data.summary.totalActiveUsers)} active users.
          {" "}{number(remaining)} still unprotected.</p>}
      </> : <p>No clean window is available in these readings.</p>}
    </section>
  );
}

function WaveRow({ wave, verified }: { wave: SwarmWaveRecord; verified: boolean }) {
  return (
    <article className="swarm-wave">
      <div>
        <h3>{wave.waveId}</h3>
        <time dateTime={wave.timestampUtc}>{wave.timestampUtc.replace("T", " ").replace(/\.\d+Z$/, " UTC")}</time>
      </div>
      <div>
        <b>{number(wave.totalUsersReached)} users · {wave.cohortsTriggered} cohorts</b>
        <p>{number(wave.totalDoseSavedMg)} mg saved · {wave.durationMs} ms</p>
      </div>
      <div>
        <b>SQS {wave.sqsMessagesSent} · SNS {wave.snsPublished ? "published" : "unpublished"}</b>
        <p>SSM threshold {wave.ssmThresholdUgM3} µg/m³</p>
      </div>
      <div>
        <span className="swarm-pill" data-warn={!wave.kmsEncrypted || !verified}>
          <LockKeyhole size={11} />{!wave.kmsEncrypted ? "Local seal" : verified ? "KMS Verified" : "KMS unverified"}
        </span>
        <p title={wave.hmacSignature}>HMAC {wave.hmacSignature.slice(0, 12)}…</p>
      </div>
      <div className="swarm-execution">
        <span>Step Functions <code>{wave.stepFunctionExecutionId}</code></span>
        <span>X-Ray <code>{wave.xrayTraceId || "No trace attached"}</code></span>
        {wave.cedarDecision && (
          <span>
            Cedar <code>{wave.cedarDecision.decision} · {wave.cedarDecision.policyStoreId.slice(0, 10)}</code>
          </span>
        )}
      </div>
    </article>
  );
}

export function SwarmDashboardView({ place, exploreData, reducedMotion, onGoExplore, onGoAgents }: Props) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<{ action: Action; message: string } | null>(null);
  const request = useRef(0);
  const city = place.name;
  const best = exploreData?.bestWindow;
  const windowLabel = best && best.avgPm25 != null ? hour(best.startHour) + "–" + hour(best.endHour) : undefined;
  const pm25Now = pm(exploreData?.current.pm25);
  const pm25Window = pm(best?.avgPm25);
  const reductionPct = best && pm25Window != null ? Math.max(0, Math.min(99, best.exposureReductionPct)) : undefined;

  const refresh = useCallback(async (silent = false) => {
    const id = ++request.current;
    if (!silent) setRefreshing(true);
    try {
      const response = await fetchSwarmState({ city, pm25: pm25Now, pm25Window, window: windowLabel, reductionPct });
      if (id === request.current) {
        setData(response);
        setError("");
      }
    } catch {
      if (id === request.current) setError("Swarm telemetry could not be refreshed.");
    } finally {
      if (id === request.current) setRefreshing(false);
    }
  }, [city, pm25Now, pm25Window, windowLabel, reductionPct]);

  // Pause polling during writes and discard any reads started before the write.
  const lastQuery = useRef<typeof refresh | null>(null);
  useEffect(() => {
    if (busy) return;
    if (lastQuery.current !== refresh) {
      lastQuery.current = refresh;
      void refresh();
    }
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh(true);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [refresh, busy]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 7000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function dispatch(action: Action) {
    if (busy || !data) return;
    ++request.current;
    setRefreshing(false);
    setBusy(action);
    setFeedback(null);
    const fallback = data.cohorts[0];
    const context = {
      city,
      pm25Now: pm25Now ?? pm(fallback?.avgPm25Now),
      pm25Window: pm25Window ?? pm(fallback?.avgPm25Window),
      windowLabel: windowLabel ?? fallback?.targetWindowLabel,
    };
    try {
      const result = action === "wave"
        ? postSwarmWave({ ...context, reductionPct: reductionPct ?? fallback?.exposureSavedPct, publishSns: true })
        : postSwarmCheckin({ ...context, cohortId: action });
      // Let even a fast local response complete the six-stage ripple.
      const [response] = await Promise.all([
        result,
        reducedMotion ? null : new Promise(resolve => window.setTimeout(resolve, action === "wave" ? 2000 : 360)),
      ]);
      setData(response);
      setError("");
      const wave = response.recentWaves[0];
      setFeedback({ action, message: action !== "wave" ? "Checked in" : wave
        ? `${wave.waveId} · ${number(wave.totalUsersReached)} users reached · SNS ${wave.snsPublished ? "published" : "unpublished"}`
        : "Wave completed" });
    } catch {
      setFeedback({ action, message: action === "wave"
        ? "Wave unconfirmed. Refresh the audit feed before retrying."
        : "Check-in unconfirmed. Refresh before retrying." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="swarm-page" data-reduced={reducedMotion}>
      <header className="swarm-row swarm-heading">
        <div className="swarm-inline">
          <h1>Swarm &amp; Users</h1>
          <button className="swarm-button" onClick={onGoExplore} title="Change city in Explore"><MapPin size={15} />{city}</button>
        </div>
        <div className="swarm-inline">
          {data && <span className="swarm-pill" data-warn={data.liveMode === "LOCAL_SIM"}>
            <Radio size={14} />{data.liveMode === "AWS_LIVE" ? "AWS live" : "Local simulation"}
          </span>}
          <button className="swarm-button" onClick={onGoAgents}>Team &amp; Voice <AudioLines size={15} /></button>
          <button className="swarm-button" title="Refresh swarm telemetry" aria-label="Refresh swarm telemetry"
            disabled={refreshing || !!busy} onClick={() => void refresh()}>
            <RefreshCw size={15} className={refreshing ? "swarm-spin" : undefined} />
          </button>
        </div>
      </header>
      {error && <div className="swarm-row swarm-error" role="alert">
        {error} {data && "Showing the last available reading."}
        <button className="swarm-button" disabled={refreshing || !!busy} onClick={() => void refresh()}>Retry</button>
      </div>}
      {!data && !error && <p className="swarm-card swarm-empty" role="status">Loading swarm telemetry for {city}…</p>}
      {data && <>
        {(pm25Now == null || pm25Window == null) && <p className="swarm-error">Some forecast readings are unavailable. Dose estimates and dispatches use swarm defaults for missing readings.</p>}
        <p className="swarm-disclosure-banner" role="note">
          <strong>Disclosure:</strong> 6 simulated community cohorts · Live AWS execution (Step Functions, SQS, KMS, SSM, Secrets Manager, Verified Permissions) · Estimated exposure scenarios.
        </p>
        <Metrics data={data} />
        <CommandStage data={data} busy={busy} reducedMotion={reducedMotion}
          notice={feedback?.action === "wave" ? feedback.message : ""} launch={() => void dispatch("wave")} />
        <section>
          <header className="swarm-row swarm-section-heading">
            <h2>Live user cohorts</h2>
            <span>{number(data.summary.totalProtectedToday)} protected across {data.cohorts.length} cohorts</span>
          </header>
          <div className="swarm-matrix">
            {data.cohorts.map(cohort => (
              <CohortCard key={cohort.id} cohort={cohort} busy={busy}
                checkIn={() => void dispatch(cohort.id)} feedback={feedback?.action === cohort.id ? feedback.message : undefined} />
            ))}
          </div>
        </section>
        <ExposureChart data={data} exploreData={exploreData} onGoExplore={onGoExplore} />
        <section className="swarm-card swarm-audit">
          <header className="swarm-row">
            <h2>Swarm audit &amp; X-Ray traces</h2>
            <span className="swarm-pill"><ShieldCheck size={14} /> HMAC-SHA256</span>
          </header>
          {data.recentWaves.length ? data.recentWaves.map(wave =>
            <WaveRow key={wave.waveId} wave={wave} verified={data.kmsAuditSeal.verified} />
          ) : <p>Launch a wave to see its signature, delivery status and execution trace here.</p>}
        </section>
      </>}
    </main>
  );
}
