import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
  XCircle,
} from "lucide-react";
import type {
  CreateNetsPlanResponse,
  NetsAuditSummaryResponse,
  NetsBriefResponse,
  NetsCommuteResponse,
  NetsForecastResponse,
  NetsPlanViewResponse,
  NetsWorkflowStatusResponse,
} from "@overcast-xi/shared";
import {
  cancelNetsPlan,
  createNetsPlan,
  fetchNetsAudit,
  fetchNetsCommute,
  fetchNetsForecast,
  fetchNetsPlan,
  fetchNetsWorkflow,
  generateNetsBrief,
  synthesizeVoice,
} from "../api.js";
import type { WorkspaceTab } from "../App.js";

interface Props {
  mode: "captain" | "player";
  planId?: string;
  onOpenJudgeTour?: () => void;
  onNavigateTab?: (tab: WorkspaceTab) => void;
}

interface StoredCaptainCap {
  cancelToken: string;
  revision: number;
}

const PRESET_LIMITS = [100, 150, 200] as const;
const POLL_MS = 5000;

function capStorageKey(planId: string): string {
  return `overcast_nets_cap_${planId}`;
}

function readStoredCap(planId: string): StoredCaptainCap | null {
  try {
    const raw = window.sessionStorage.getItem(capStorageKey(planId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCaptainCap>;
    if (typeof parsed.cancelToken === "string" && typeof parsed.revision === "number") {
      return { cancelToken: parsed.cancelToken, revision: parsed.revision };
    }
    return null;
  } catch {
    return null;
  }
}

function saveStoredCap(planId: string, cap: StoredCaptainCap): void {
  try {
    window.sessionStorage.setItem(capStorageKey(planId), JSON.stringify(cap));
  } catch {
    // Ignore storage unavailability cleanly
  }
}

function formatIstTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (
    d.toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }) + " IST"
  );
}

function statusCopy(state: NetsPlanViewResponse["state"]): {
  badge: string;
  headline: string;
  hindiVoice: string;
  englishVoice: string;
} {
  if (state === "PROVISIONAL") {
    return {
      badge: "PROVISIONAL",
      headline: "Provisional — check again before leaving",
      hindiVoice:
        "अभ्यास अभी संभावित है। घर से निकलने से पहले दोबारा जाँचें। यह केवल टीम का नियम है, चिकित्सीय सलाह नहीं।",
      englishVoice:
        "Practice is currently provisional. Check this card again before leaving home. Team rule only, not medical clearance.",
    };
  }
  if (state === "CALLED_OFF") {
    return {
      badge: "CALLED OFF",
      headline: "Practice called off — do not leave home",
      hindiVoice:
        "अभ्यास रोक दिया गया है। अभी घर से न निकलें। कप्तान के अगले संदेश का इंतज़ार करें।",
      englishVoice:
        "Practice is called off. Do not leave home. Wait for the captain's next update.",
    };
  }
  if (state === "EXPIRED") {
    return {
      badge: "EXPIRED",
      headline: "Practice window has passed",
      hindiVoice: "इस अभ्यास सत्र का समय समाप्त हो चुका है।",
      englishVoice: "This practice window has already passed.",
    };
  }
  return {
    badge: "HOLD",
    headline: "Hold — do not leave yet",
    hindiVoice:
      "अभी इंतज़ार करें, घर से न निकलें। पूर्वानुमान या सुरक्षा जाँच की पुष्टि अभी बाकी है।",
    englishVoice:
      "Hold. Do not leave home yet. Forecast or policy verification requires waiting.",
  };
}

function CricketOvalGraphic({ state }: { state: NetsPlanViewResponse["state"] }) {
  return (
    <div className={`nets-oval-wrap nets-oval-wrap--${state.toLowerCase()}`} aria-hidden="true">
      <svg viewBox="0 0 360 156" className="nets-oval-svg" role="img">
        <defs>
          <radialGradient id="netsTurf" cx="50%" cy="55%" r="60%">
            <stop
              offset="0%"
              stopColor={
                state === "PROVISIONAL"
                  ? "#238057"
                  : state === "HOLD"
                  ? "#7f6336"
                  : state === "CALLED_OFF"
                  ? "#593037"
                  : "#475569"
              }
            />
            <stop
              offset="100%"
              stopColor={
                state === "PROVISIONAL"
                  ? "#124230"
                  : state === "HOLD"
                  ? "#40311d"
                  : state === "CALLED_OFF"
                  ? "#261419"
                  : "#1e293b"
              }
            />
          </radialGradient>
        </defs>

        {/* Ground oval */}
        <ellipse cx="180" cy="112" rx="164" ry="36" fill="url(#netsTurf)" />
        <ellipse
          cx="180"
          cy="112"
          rx="116"
          ry="23"
          fill="none"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="1.5"
          strokeDasharray="6 5"
        />
        {/* 22-yard strip */}
        <rect x="132" y="103" width="96" height="18" rx="4" fill="#d8c39b" opacity="0.92" />
        <line x1="142" y1="103" x2="142" y2="121" stroke="#fff" strokeWidth="1.5" opacity="0.8" />
        <line x1="218" y1="103" x2="218" y2="121" stroke="#fff" strokeWidth="1.5" opacity="0.8" />

        {/* Haze veil for HOLD / CALLED_OFF */}
        {(state === "HOLD" || state === "CALLED_OFF") && (
          <ellipse
            cx="180"
            cy="92"
            rx="168"
            ry="54"
            fill={state === "CALLED_OFF" ? "rgba(185,28,28,0.12)" : "rgba(217,119,6,0.16)"}
            className="nets-haze-veil"
          />
        )}

        {/* Wooden stumps */}
        <g className="nets-stumps" transform="translate(180, 108)">
          <rect x="-24" y="-66" width="8" height="66" rx="3" fill="#e6c68f" stroke="#855a27" strokeWidth="1" />
          <rect x="-4" y="-66" width="8" height="66" rx="3" fill="#edd1a0" stroke="#855a27" strokeWidth="1" />
          <rect x="16" y="-66" width="8" height="66" rx="3" fill="#e6c68f" stroke="#855a27" strokeWidth="1" />

          {/* Left bail */}
          <rect
            x="-23"
            y="-73"
            width="21"
            height="6"
            rx="3"
            fill="#f5dfb3"
            stroke="#855a27"
            strokeWidth="1"
            className={`nets-bail nets-bail--left ${state === "CALLED_OFF" ? "is-fallen" : ""}`}
          />
          {/* Right bail */}
          <rect
            x="2"
            y="-73"
            width="21"
            height="6"
            rx="3"
            fill="#f5dfb3"
            stroke="#855a27"
            strokeWidth="1"
            className={`nets-bail nets-bail--right ${state === "CALLED_OFF" ? "is-fallen" : ""}`}
          />
        </g>

        {/* Status stamp line */}
        <text
          x="180"
          y="20"
          textAnchor="middle"
          fontSize="11"
          fontWeight="700"
          letterSpacing="1.6"
          fill={
            state === "PROVISIONAL"
              ? "#0f5132"
              : state === "HOLD"
              ? "#92400e"
              : state === "CALLED_OFF"
              ? "#991b1b"
              : "#475569"
          }
        >
          {state === "PROVISIONAL"
            ? "STUMPS SET · RE-CHECKED ON EVERY OPEN"
            : state === "HOLD"
            ? "HOLD · WAIT FOR NEXT CHECK"
            : state === "CALLED_OFF"
            ? "BAILS OFF · DO NOT LEAVE HOME"
            : "SESSION WINDOW CLOSED"}
        </text>
      </svg>
    </div>
  );
}

function CedarDetails({ plan }: { plan: NetsPlanViewResponse }) {
  return (
    <details className="nets-details">
      <summary>Why did this change? (Live AWS Cedar &amp; DynamoDB receipt)</summary>
      <div className="nets-details-body">
        <dl className="nets-dl">
          <dt>Reason code</dt>
          <dd><code>{plan.reason}</code></dd>
          <dt>Decision engine</dt>
          <dd><code>{plan.cedarEngine}</code></dd>
          <dt>Cedar decision</dt>
          <dd>
            <span className={`nets-mini-pill nets-mini-pill--${plan.cedarDecision.toLowerCase()}`}>
              {plan.cedarDecision}
            </span>{" "}
            ({plan.cedarLatencyMs} ms)
          </dd>
          <dt>Policy store ID</dt>
          <dd><code>{plan.cedarPolicyStoreId}</code></dd>
          <dt>Determining policies</dt>
          <dd>
            {plan.cedarDeterminingPolicies.length
              ? plan.cedarDeterminingPolicies.map((id, i) => {
                  const label = plan.cedarDeterminingPolicyNames?.[i];
                  return (
                    <code key={id}>
                      {label && label !== id ? `${label} (${id})` : id}{" "}
                    </code>
                  );
                })
              : "None (fail-closed default deny)"}
          </dd>
          <dt>DynamoDB revision</dt>
          <dd><code>rev {plan.revision}</code></dd>
          <dt>Forecast PM2.5 vs rule</dt>
          <dd>
            {plan.forecastPm25 != null ? `${plan.forecastPm25.toFixed(1)} µg/m³` : "Unavailable"} vs{" "}
            {plan.teamLimitUgm3.toFixed(1)} µg/m³ team limit
          </dd>
          <dt>Forecast fetched</dt>
          <dd>{formatIstTime(plan.forecastFetchedAtIso)} ({plan.forecastFresh ? "fresh" : "stale"})</dd>
          <dt>Verified now</dt>
          <dd>{formatIstTime(plan.verifiedAtIso)}</dd>
        </dl>
        <p className="nets-resolution-note">{plan.resolutionNote}</p>
      </div>
    </details>
  );
}

function VoiceButtons({ plan }: { plan: NetsPlanViewResponse }) {
  const [busyLang, setBusyLang] = useState<"hi-IN" | "en-IN" | null>(null);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const playBrief = async (language: "hi-IN" | "en-IN") => {
    const copy = statusCopy(plan.state);
    const text = language === "hi-IN" ? copy.hindiVoice : copy.englishVoice;
    setBusyLang(language);
    setVoiceNote(null);
    try {
      const res = await synthesizeVoice({
        text,
        voiceId: "Kajal",
        language,
      });
      if (res.audioBase64) {
        if (audioRef.current) {
          audioRef.current.pause();
        }
        const audio = new Audio(`data:audio/mpeg;base64,${res.audioBase64}`);
        audioRef.current = audio;
        await audio.play();
        setVoiceNote(`Played via ${res.source} (${res.engine}, ${language})`);
      } else {
        setVoiceNote(`Voice unavailable (${res.source})`);
      }
    } catch (err) {
      setVoiceNote(err instanceof Error ? err.message : "Voice playback failed");
    } finally {
      setBusyLang(null);
    }
  };

  return (
    <div className="nets-voice-block">
      <div className="nets-voice-row">
        <button
          type="button"
          className="nets-btn nets-btn--secondary"
          disabled={busyLang !== null}
          onClick={() => void playBrief("hi-IN")}
        >
          {busyLang === "hi-IN" ? <Loader2 size={16} className="swarm-spin" /> : <Volume2 size={16} />}
          <span>Listen in Hindi</span>
        </button>
        <button
          type="button"
          className="nets-btn nets-btn--secondary"
          disabled={busyLang !== null}
          onClick={() => void playBrief("en-IN")}
        >
          {busyLang === "en-IN" ? <Loader2 size={16} className="swarm-spin" /> : <Volume2 size={16} />}
          <span>Listen in English</span>
        </button>
      </div>
      {voiceNote && <p className="nets-voice-note" role="status">{voiceNote}</p>}
    </div>
  );
}

function SchedulerChip({
  schedulerName,
  schedulerStatus,
}: {
  schedulerName?: string | null;
  schedulerStatus?: NetsPlanViewResponse["schedulerStatus"];
}) {
  if (!schedulerStatus || schedulerStatus === "NONE") return null;
  const armed = schedulerStatus === "ARMED";
  return (
    <div className={`nets-sched-chip nets-sched-chip--${schedulerStatus.toLowerCase()}`}>
      <Clock size={12} aria-hidden="true" />
      <span>
        EventBridge Scheduler:{" "}
        <strong>{armed ? "ARMED" : schedulerStatus.replace(/_/g, " ")}</strong>
        {schedulerName ? <code> · {schedulerName}</code> : null}
      </span>
    </div>
  );
}

function AiCaptainBriefBox({ planId }: { planId: string }) {
  const [brief, setBrief] = useState<NetsBriefResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"en" | "hi" | null>(null);

  const runBrief = async () => {
    setLoading(true);
    setErr(null);
    try {
      setBrief(await generateNetsBrief(planId));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not generate AI brief");
    } finally {
      setLoading(false);
    }
  };

  const copyText = async (txt: string, key: "en" | "hi") => {
    try {
      await navigator.clipboard.writeText(txt);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setCopiedKey(null);
    }
  };

  return (
    <div className="nets-enrich-box">
      <button
        type="button"
        className="nets-btn nets-btn--secondary nets-btn--full"
        disabled={loading}
        onClick={() => void runBrief()}
      >
        {loading ? <Loader2 size={15} className="swarm-spin" /> : <Sparkles size={15} />}
        <span>{loading ? "Calling Bedrock Mantle + checking numbers…" : "AI Captain Brief (Bedrock Mantle)"}</span>
      </button>
      {err && <p className="nets-error" role="alert">{err}</p>}
      {brief && (
        <div className="nets-brief-card" aria-live="polite">
          <div className="nets-brief-meta">
            <span className="nets-verify-badge">
              {brief.groundingVerified ? "NUMERICALLY VERIFIED" : "FALLBACK"} · {brief.engine === "AWS_BEDROCK_MANTLE_LIVE" ? "BEDROCK MANTLE" : "GROUNDED TEMPLATE"}
            </span>
            <small>{brief.modelId} · {brief.latencyMs} ms</small>
          </div>
          <div className="nets-brief-msg">
            <div className="nets-brief-label">
              <span>WhatsApp (English)</span>
              <button type="button" className="nets-link-btn" onClick={() => void copyText(brief.whatsappEn, "en")}>
                <Copy size={12} /> {copiedKey === "en" ? "Copied" : "Copy"}
              </button>
            </div>
            <p>{brief.whatsappEn}</p>
          </div>
          <div className="nets-brief-msg">
            <div className="nets-brief-label">
              <span>WhatsApp (Hindi · हिन्दी)</span>
              <button type="button" className="nets-link-btn" onClick={() => void copyText(brief.whatsappHi, "hi")}>
                <Copy size={12} /> {copiedKey === "hi" ? "Copied" : "Copy"}
              </button>
            </div>
            <p>{brief.whatsappHi}</p>
          </div>
        </div>
      )}
    </div>
  );
}

const DELHI_ORIGINS = [
  { label: "Rohini Sec 14", query: "Rohini Sector 14 Delhi" },
  { label: "Ashok Vihar", query: "Ashok Vihar Delhi" },
  { label: "Model Town", query: "Model Town Delhi" },
  { label: "Shalimar Bagh", query: "Shalimar Bagh Delhi" },
] as const;

function CommuteExposureBox() {
  const [origin, setOrigin] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<NetsCommuteResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const check = async (query: string) => {
    const clean = query.trim();
    if (clean.length < 2) return;
    setOrigin(clean);
    setLoading(true);
    setErr(null);
    try {
      setResult(await fetchNetsCommute(clean));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not calculate commute exposure");
    } finally {
      setLoading(false);
    }
  };

  return (
    <details className="nets-details nets-commute-details">
      <summary>
        <MapPin size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
        Check Commute Exposure (Amazon Location)
      </summary>
      <div className="nets-details-body">
        <div className="nets-chips nets-chips--compact">
          {DELHI_ORIGINS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className={`nets-chip ${origin === preset.query ? "is-active" : ""}`}
              disabled={loading}
              onClick={() => void check(preset.query)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <form
          className="nets-commute-form"
          onSubmit={(e) => {
            e.preventDefault();
            void check(origin);
          }}
        >
          <input
            type="text"
            className="nets-input nets-input--full"
            placeholder="Delhi neighborhood (e.g., Punjabi Bagh)"
            value={origin}
            onChange={(e) => setOrigin(e.target.value)}
            maxLength={80}
          />
          <button type="submit" className="nets-btn nets-btn--secondary" disabled={loading || origin.trim().length < 2}>
            {loading ? <Loader2 size={14} className="swarm-spin" /> : "Check"}
          </button>
        </form>
        {err && <p className="nets-error" role="alert">{err}</p>}
        {result && (
          <div className="nets-commute-result" aria-live="polite">
            <div className="nets-brief-meta">
              <span className="nets-verify-badge">{result.engine}</span>
              <small>{result.originTitle} · {result.latencyMs} ms</small>
            </div>
            <div className="nets-stat-strip nets-stat-strip--compact">
              <div>
                <span>Road / Time</span>
                <strong>{result.distanceKm} km · {result.durationMin}m</strong>
              </div>
              <div>
                <span>Round-trip PM2.5</span>
                <strong>{result.roundTripCommuteDoseUg} µg</strong>
              </div>
              <div>
                <span>With N95 (90%)</span>
                <strong>{result.n95CommuteDoseUg} µg</strong>
              </div>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}

function WorkflowStepper({
  wf,
  schedulerName,
  schedulerStatus,
}: {
  wf: NetsWorkflowStatusResponse | null;
  schedulerName?: string | null;
  schedulerStatus?: NetsPlanViewResponse["schedulerStatus"];
}) {
  if (!wf) return null;
  return (
    <div className="nets-sfn-box" aria-label="AWS Step Functions Standard waitForTaskToken lifecycle">
      <div className="nets-sfn-head">
        <span>AWS Step Functions · waitForTaskToken</span>
        <span className={`nets-sfn-badge nets-sfn-badge--${wf.status.toLowerCase()}`}>
          {wf.status.replace(/_/g, " ")}
        </span>
      </div>
      <ol className="nets-sfn-list">
        {wf.steps.map((s) => (
          <li key={s.id} className={`nets-sfn-step nets-sfn-step--${s.status.toLowerCase()}`}>
            <span className="nets-sfn-dot" aria-hidden="true" />
            <div>
              <strong>{s.label}</strong>
              {s.detail && <small>{s.detail}</small>}
            </div>
          </li>
        ))}
      </ol>
      <SchedulerChip schedulerName={schedulerName} schedulerStatus={schedulerStatus} />
      {wf.auditDigest && (
        <div className="nets-sfn-digest">
          KMS-sealed SHA-256: <code>{wf.auditDigest}</code>
        </div>
      )}
    </div>
  );
}

function CedarAuditBar({ audit }: { audit: NetsAuditSummaryResponse | null }) {
  if (!audit) return null;
  return (
    <div className="nets-audit-bar" aria-label="Live AWS Cedar audit ledger counters">
      <div>
        <span>Cedar Policies</span>
        <strong>{audit.policiesCount} static</strong>
      </div>
      <div>
        <span>Live Evaluations</span>
        <strong>{audit.totalEvaluations}</strong>
      </div>
      <div>
        <span>ALLOW / DENY</span>
        <strong>
          <span className="nets-allow-txt">{audit.allowCount}</span>
          {" / "}
          <span className="nets-deny-txt">{audit.denyCount}</span>
        </strong>
      </div>
      <div>
        <span>SFN Completed</span>
        <strong>{audit.workflowsCompleted}</strong>
      </div>
      <div>
        <span>Policy Store</span>
        <strong><code>{audit.policyStoreId.slice(0, 10)}</code></strong>
      </div>
    </div>
  );
}

const PlayerPracticeCard: React.FC<{ planId: string }> = ({ planId }) => {
  const [plan, setPlan] = useState<NetsPlanViewResponse | null>(null);
  const [workflow, setWorkflow] = useState<NetsWorkflowStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const seqRef = useRef(0);
  const latestRevRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    try {
      const [next, wf] = await Promise.all([
        fetchNetsPlan(planId),
        fetchNetsWorkflow(planId).catch(() => null),
      ]);
      // Discard out-of-order responses or stale revisions after CALLED_OFF
      if (seq !== seqRef.current) return;
      if (next.revision < latestRevRef.current) return;
      latestRevRef.current = next.revision;
      setPlan(next);
      if (wf) setWorkflow(wf);
      setErrorMsg(null);
    } catch (err) {
      if (seq !== seqRef.current) return;
      // Clear stale verdict state on fetch failure so players never trust an old PROVISIONAL badge
      setPlan(null);
      latestRevRef.current = 0;
      setErrorMsg(err instanceof Error ? err.message : "Unable to verify practice card");
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [planId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void load();
      }
    }, POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void load();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load]);

  const copy = plan ? statusCopy(plan.state) : null;

  return (
    <main className="nets-player-page">
      <div className="nets-player-frame">
        <header className="nets-player-header">
          <a href="/" className="nets-brand-link">Overcast XI</a>
          <span className="nets-live-tag">Before You Leave</span>
        </header>

        {loading && (
          <section className="nets-card nets-status-card" role="status">
            <Loader2 size={24} className="swarm-spin" />
            <p>Checking live AWS Verified Permissions decision…</p>
          </section>
        )}

        {!loading && errorMsg && (
          <section className="nets-card nets-status-card nets-status-card--hold" role="alert">
            <AlertTriangle size={28} />
            <h1>Cannot verify practice status</h1>
            <p>{errorMsg}</p>
            <p className="nets-muted">Do not rely on an earlier screenshot or message.</p>
            <button type="button" className="nets-btn nets-btn--primary" onClick={() => void load()}>
              <RefreshCw size={16} />
              <span>Retry live check</span>
            </button>
          </section>
        )}

        {!loading && plan && copy && (
          <section
            className={`nets-card nets-player-card nets-player-card--${plan.state.toLowerCase()}`}
            aria-live="polite"
          >
            <div className="nets-player-topline">
              <span className={`nets-state-badge nets-state-badge--${plan.state.toLowerCase()}`}>
                {plan.state === "PROVISIONAL" && <CheckCircle2 size={15} />}
                {plan.state === "HOLD" && <AlertTriangle size={15} />}
                {plan.state === "CALLED_OFF" && <XCircle size={15} />}
                {copy.badge}
              </span>
              <span className="nets-rev-pill">rev {plan.revision}</span>
            </div>

            <h1>{copy.headline}</h1>
            <p className="nets-venue-line">{plan.venueName} · {plan.labelIst}</p>

            <CricketOvalGraphic state={plan.state} />

            <p className="nets-reason-text">{plan.reasonText}</p>

            <div className="nets-stat-strip">
              <div>
                <span>City-scale PM2.5</span>
                <strong>{plan.forecastPm25 != null ? `${plan.forecastPm25.toFixed(1)} µg/m³` : "Unavailable"}</strong>
              </div>
              <div>
                <span>Team rule limit</span>
                <strong>{plan.teamLimitUgm3.toFixed(1)} µg/m³</strong>
              </div>
              <div>
                <span>AWS Cedar</span>
                <strong>{plan.cedarDecision}</strong>
              </div>
            </div>

            <VoiceButtons plan={plan} />

            <AiCaptainBriefBox planId={plan.planId} />

            <WorkflowStepper
              wf={workflow}
              schedulerName={plan.schedulerName}
              schedulerStatus={plan.schedulerStatus}
            />

            <CommuteExposureBox />

            <div className="nets-player-meta">
              <span>Verified {formatIstTime(plan.verifiedAtIso)} · auto-checks every 5s while open</span>
              <button type="button" className="nets-link-btn" onClick={() => void load()}>
                <RefreshCw size={13} /> Refresh now
              </button>
            </div>

            <CedarDetails plan={plan} />
          </section>
        )}

        <footer className="nets-player-footer">
          <span>City-scale CAMS forecast (~45 km grid). Team rule only — not medical clearance.</span>
          <a href="/">Open Overcast XI Platform →</a>
        </footer>
      </div>
    </main>
  );
};

const CaptainPracticeCard: React.FC<{
  onOpenJudgeTour?: () => void;
  onNavigateTab?: (tab: WorkspaceTab) => void;
}> = ({ onOpenJudgeTour, onNavigateTab }) => {

  const [forecast, setForecast] = useState<NetsForecastResponse | null>(null);
  const [audit, setAudit] = useState<NetsAuditSummaryResponse | null>(null);
  const [workflow, setWorkflow] = useState<NetsWorkflowStatusResponse | null>(null);
  const [forecastLoading, setForecastLoading] = useState(true);
  const [forecastErr, setForecastErr] = useState<string | null>(null);
  const [selectedSlotKey, setSelectedSlotKey] = useState<string>("");
  const [teamLimit, setTeamLimit] = useState<number | null>(null);
  const [customLimit, setCustomLimit] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [activePlan, setActivePlan] = useState<NetsPlanViewResponse | null>(null);
  const [copied, setCopied] = useState(false);

  const refreshAudit = useCallback(async () => {
    try {
      setAudit(await fetchNetsAudit());
    } catch {
      // Non-fatal telemetry strip
    }
  }, []);

  const loadForecast = useCallback(async () => {
    setForecastLoading(true);
    setForecastErr(null);
    try {
      const data = await fetchNetsForecast();
      setForecast(data);
      setSelectedSlotKey((prev) =>
        prev && data.slots.some((s) => s.slotKey === prev) ? prev : data.slots[0]?.slotKey ?? ""
      );
    } catch (err) {
      setForecastErr(err instanceof Error ? err.message : "Failed to load Pitampura forecast");
    } finally {
      setForecastLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadForecast();
    void refreshAudit();
  }, [loadForecast, refreshAudit]);

  useEffect(() => {
    if (!activePlan) {
      setWorkflow(null);
      return;
    }
    let cancelled = false;
    const pollWf = async () => {
      try {
        const wf = await fetchNetsWorkflow(activePlan.planId);
        if (!cancelled) setWorkflow(wf);
      } catch {
        // Non-fatal
      }
    };
    void pollWf();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void pollWf();
    }, 3500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activePlan]);

  const selectedSlot = forecast?.slots.find((s) => s.slotKey === selectedSlotKey) ?? null;

  const handlePresetClick = (val: number) => {
    setTeamLimit(val);
    setCustomLimit(String(val));
  };

  const handleCustomChange = (raw: string) => {
    setCustomLimit(raw);
    const num = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(num) && num >= 10 && num <= 600) {
      setTeamLimit(Math.round(num * 10) / 10);
    } else {
      setTeamLimit(null);
    }
  };

  const handleCreate = async () => {
    if (!selectedSlot || teamLimit === null) return;
    setCreating(true);
    setActionErr(null);
    try {
      const clientRequestId =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(16).slice(2, 10)}-4000-8000-000000000000`;
      const created: CreateNetsPlanResponse = await createNetsPlan({
        venueId: "pitampura",
        dateIst: selectedSlot.dateIst,
        slotHour: selectedSlot.slotHour,
        teamLimitUgm3: teamLimit,
        clientRequestId,
      });
      saveStoredCap(created.planId, {
        cancelToken: created.cancelToken,
        revision: created.revision,
      });
      // Strip cancelToken from React state — keep capability strictly in sessionStorage
      const { cancelToken: _omitted, ...publicView } = created;
      void _omitted;
      setActivePlan(publicView);
      void refreshAudit();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Could not create practice link");
    } finally {
      setCreating(false);
    }
  };

  const handleCancel = async () => {
    if (!activePlan) return;
    const cap = readStoredCap(activePlan.planId);
    if (!cap) {
      setActionErr("Captain cancellation token is missing from this browser session.");
      return;
    }
    setCancelling(true);
    setActionErr(null);
    try {
      const updated = await cancelNetsPlan(activePlan.planId, {
        cancelToken: cap.cancelToken,
        expectedRevision: cap.revision,
      });
      saveStoredCap(activePlan.planId, {
        cancelToken: cap.cancelToken,
        revision: updated.revision,
      });
      setActivePlan(updated);
      void refreshAudit();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Cancellation failed");
    } finally {
      setCancelling(false);
    }
  };

  const shareUrl = activePlan ? `${window.location.origin}/nets/${activePlan.planId}` : "";

  const handleCopyLink = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const hasCancelCap = activePlan ? Boolean(readStoredCap(activePlan.planId)) : false;

  return (
    <main className="nets-shell">
      <section className="nets-hero">
        <div className="nets-hero-copy">
          <span className="nets-eyebrow">
            <ShieldCheck size={14} /> BEFORE YOU LEAVE · LIVE AWS VERIFIED PERMISSIONS (CEDAR)
          </span>
          <h1>Should the team leave for practice?</h1>
          <p className="nets-hero-sub">
            Create one live Delhi winter practice link for <strong>Pitampura Sports Complex</strong>.
            Every time a player opens <code>/nets/&#123;id&#125;</code>, AWS Cedar re-checks freshness,
            your team&rsquo;s PM2.5 rule, and whether the captain called it off.
          </p>
          <div className="nets-hero-actions">
            {onOpenJudgeTour && (
              <button type="button" className="nets-btn nets-btn--secondary" onClick={onOpenJudgeTour}>
                <ShieldAlert size={15} />
                <span>Inspect AWS Evidence</span>
              </button>
            )}
            {onNavigateTab && (
              <button
                type="button"
                className="nets-btn nets-btn--ghost"
                onClick={() => onNavigateTab("holdout")}
              >
                <span>View Dec 2024 Holdout Data</span>
              </button>
            )}
          </div>
        </div>

        <div className="nets-evidence-strip" aria-label="Verified December 2024 Wazirpur facts">
          <div>
            <span>19 Dec 2024 (11 AM → 1 PM)</span>
            <strong>552 → 298 µg/m³</strong>
            <small>254 lower two hours later</small>
          </div>
          <div>
            <span>31 Dec 2024 (11 AM → 1 PM)</span>
            <strong>202.25 → 247.75 µg/m³</strong>
            <small>45.5 higher — conditions reversed</small>
          </div>
          <div>
            <span>Calibrated Model D holdout</span>
            <strong>0 switches</strong>
            <small>0 harmful · 27 missed changes (honest limit)</small>
          </div>
        </div>
      </section>

      <CedarAuditBar audit={audit} />

      <div className="nets-grid">
        {/* Captain Setup Card */}
        <section className="nets-card" aria-label="Captain practice card builder">
          <div className="nets-card-head">
            <h2>1. Set practice hour &amp; team rule</h2>
            <button
              type="button"
              className="nets-link-btn"
              onClick={() => void loadForecast()}
              disabled={forecastLoading}
            >
              <RefreshCw size={13} className={forecastLoading ? "swarm-spin" : ""} /> Refresh
            </button>
          </div>

          {forecastErr && <p className="nets-error" role="alert">{forecastErr}</p>}

          <div className="nets-slot-list">
            {forecastLoading && <p className="nets-muted">Loading live Pitampura slots…</p>}
            {!forecastLoading &&
              forecast?.slots.map((slot) => (
                <button
                  key={slot.slotKey}
                  type="button"
                  className={`nets-slot-btn ${selectedSlotKey === slot.slotKey ? "is-selected" : ""}`}
                  onClick={() => setSelectedSlotKey(slot.slotKey)}
                >
                  <div>
                    <strong>{slot.labelIst}</strong>
                    <small>{forecast.fresh ? "Fresh CAMS global (~45 km grid)" : "Stale forecast — card will HOLD"}</small>
                  </div>
                  <span className="nets-slot-pm">
                    {slot.forecastPm25 != null ? `${slot.forecastPm25.toFixed(1)} µg/m³` : "No data"}
                  </span>
                </button>
              ))}
          </div>

          <div className="nets-rule-box">
            <label htmlFor="nets-limit-input">Team cancellation limit (µg/m³)</label>
            <p className="nets-muted">
              Choose your team&rsquo;s own cutoff (unset until you pick).{" "}
              <strong>Team rule only — not medical clearance.</strong>
            </p>
            <div className="nets-chips">
              {PRESET_LIMITS.map((val) => (
                <button
                  key={val}
                  type="button"
                  className={`nets-chip ${teamLimit === val ? "is-active" : ""}`}
                  onClick={() => handlePresetClick(val)}
                >
                  {val} µg/m³
                </button>
              ))}
              <input
                id="nets-limit-input"
                type="number"
                inputMode="decimal"
                min={10}
                max={600}
                step={0.5}
                placeholder="Custom (10–600)"
                value={customLimit}
                onChange={(e) => handleCustomChange(e.target.value)}
                className="nets-input"
              />
            </div>
          </div>

          {actionErr && <p className="nets-error" role="alert">{actionErr}</p>}

          <button
            type="button"
            className="nets-btn nets-btn--primary nets-btn--full"
            disabled={!selectedSlot || teamLimit === null || creating}
            onClick={() => void handleCreate()}
          >
            {creating ? <Loader2 size={16} className="swarm-spin" /> : <ShieldCheck size={16} />}
            <span>{creating ? "Creating live AWS Cedar card…" : "Create live practice link"}</span>
          </button>

          {forecast && (
            <p className="nets-footnote">
              Source: {forecast.source} · {formatIstTime(forecast.fetchedAtIso)} · stale after{" "}
              {forecast.staleThresholdMinutes}m. {forecast.resolutionNote}
            </p>
          )}
        </section>

        {/* Live Share & Cancel Preview */}
        <section className="nets-card" aria-label="Live shareable player link">
          <h2>2. Share link &amp; call off live</h2>
          {!activePlan ? (
            <div className="nets-empty-preview">
              <CricketOvalGraphic state="PROVISIONAL" />
              <p>
                Pick a practice hour and team limit on the left to mint a live DynamoDB-backed{" "}
                <code>/nets/&#123;id&#125;</code> player link with a session-only captain cancel token.
              </p>
            </div>
          ) : (
            <div className="nets-active-plan">
              <div className="nets-player-topline">
                <span className={`nets-state-badge nets-state-badge--${activePlan.state.toLowerCase()}`}>
                  {statusCopy(activePlan.state).badge}
                </span>
                <span className="nets-rev-pill">rev {activePlan.revision}</span>
              </div>

              <h3>{statusCopy(activePlan.state).headline}</h3>
              <p className="nets-venue-line">{activePlan.venueName} · {activePlan.labelIst}</p>

              <CricketOvalGraphic state={activePlan.state} />

              <div className="nets-share-box">
                <code className="nets-share-url">{shareUrl}</code>
                <div className="nets-share-actions">
                  <button type="button" className="nets-btn nets-btn--secondary" onClick={() => void handleCopyLink()}>
                    <Copy size={14} />
                    <span>{copied ? "Copied" : "Copy link"}</span>
                  </button>
                  <a
                    href={`/nets/${activePlan.planId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="nets-btn nets-btn--secondary"
                  >
                    <ExternalLink size={14} />
                    <span>Open Player View</span>
                  </a>
                </div>
              </div>

              {activePlan.state !== "CALLED_OFF" && activePlan.state !== "EXPIRED" && hasCancelCap && (
                <button
                  type="button"
                  className="nets-btn nets-btn--danger nets-btn--full"
                  disabled={cancelling}
                  onClick={() => void handleCancel()}
                >
                  {cancelling ? <Loader2 size={16} className="swarm-spin" /> : <XCircle size={16} />}
                  <span>{cancelling ? "Calling off in DynamoDB…" : "Call off practice (live)"}</span>
                </button>
              )}

              <VoiceButtons plan={activePlan} />
              <AiCaptainBriefBox planId={activePlan.planId} />
              <WorkflowStepper
                wf={workflow}
                schedulerName={activePlan.schedulerName}
                schedulerStatus={activePlan.schedulerStatus}
              />
              <CommuteExposureBox />
              <CedarDetails plan={activePlan} />
            </div>
          )}
        </section>
      </div>
    </main>
  );
};

export const WinterPracticeCard: React.FC<Props> = ({
  mode,
  planId,
  onOpenJudgeTour,
  onNavigateTab,
}) => {
  if (mode === "player" && planId) {
    return <PlayerPracticeCard planId={planId} />;
  }
  return (
    <CaptainPracticeCard
      onOpenJudgeTour={onOpenJudgeTour}
      onNavigateTab={onNavigateTab}
    />
  );
};
