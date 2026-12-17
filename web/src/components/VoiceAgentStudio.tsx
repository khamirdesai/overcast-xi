import React, { useEffect, useRef, useState } from "react";
import {
  Bot,
  CalendarPlus,
  CheckCircle2,
  Cpu,
  Database,
  Mic,
  MicOff,
  Pause,
  PhoneCall,
  Play,
  Radio,
  RotateCcw,
  Send,
  Sparkles,
  Volume2,
} from "lucide-react";
import type {
  ActivityProfileId,
  AgentRunResponse,
  GeoPlace,
  GlobalExploreResponse,
  RsvpSubmit,
  SaveDecisionInput,
  VoiceId,
  VoiceLanguage,
} from "@overcast-xi/shared";
import { runAgentMission, subscribeSquadAlerts, synthesizeVoice } from "../api.js";
import type { useCaptain } from "../useCaptain.js";
import type { Planner } from "../usePlanner.js";
import { shortGroundName } from "./PlannerSidebar.js";

interface Props {
  account: ReturnType<typeof useCaptain>;
  planner: Planner;
  snapshotId: string;
  draft?: SaveDecisionInput;
  selectedPlace?: GeoPlace;
  selectedActivity?: ActivityProfileId;
  exploreData?: GlobalExploreResponse | null;
  reducedMotion: boolean;
  onJump3D: () => void;
}

const PRESET_MISSIONS = [
  {
    id: "cleanest",
    label: "Find Cleanest Slot & Call Squad",
    prompt: "Find the cleanest cricket practice slot for NW Delhi, check open-source models, and brief the squad by voice.",
    outage: false,
    tie: false,
  },
  {
    id: "tie",
    label: "Test Wazirpur Shared Monitor Tie",
    prompt: "Audit why Pitampura and Ashok Vihar tie under Wazirpur site_1434 and explain by voice.",
    outage: false,
    tie: true,
  },
  {
    id: "outage",
    label: "Simulate Wazirpur Outage Failover",
    prompt: "Simulate Wazirpur offline outage and update the squad phone screen safely.",
    outage: true,
    tie: false,
  },
  {
    id: "live",
    label: "Live CAMS Wind & Dispatch",
    prompt: "Run autonomous live CAMS air evaluation and prepare captain dispatch.",
    outage: false,
    tie: false,
  },
] as const;

const RESPONSES: Record<RsvpSubmit["status"], string> = {
  GOING: "Going",
  LATE: "10m Late",
  NEED_RIDE: "Need Ride",
};

const PLAYER_DEMO = {
  playerId: "rohan",
  playerName: "Rohan Verma",
  role: "Opening Bowler",
  originLabel: "DU North Campus",
};

const STATIC_STAGES = [
  { id: "sensor_scout", name: "SensorScoutAgent", role: "Causal Feed <= 08:00 IST", tool: "inspect_morning_air" },
  { id: "oss_model_judge", name: "OpenSourceModelJudge", role: "XGBoost q10/50/90 + Conformal", tool: "evaluate_opensource_ensemble" },
  { id: "logistics_dispatch", name: "LogisticsDispatch", role: "DynamoDB + AWS Step Functions", tool: "dispatch_squad_dynamodb" },
  { id: "voice_phone", name: "VoicePhoneAgent", role: "Amazon Polly Generative", tool: "synthesize_polly_voice_call" },
] as const;

const EQ_HEIGHTS = [24, 52, 82, 42, 95, 64, 34, 88, 56, 74, 38, 92, 46, 78, 30, 84, 58, 40, 90, 50, 70, 32, 62, 28];

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

export const VoiceAgentStudio: React.FC<Props> = ({
  account,
  planner,
  snapshotId,
  draft,
  selectedPlace,
  selectedActivity,
  exploreData,
  reducedMotion,
  onJump3D,
}) => {
  const [prompt, setPrompt] = useState<string>(() =>
    exploreData
      ? `Find the cleanest ${exploreData.activityLabel} slot for ${exploreData.place.name}, check open-source models, and brief by voice.`
      : PRESET_MISSIONS[0].prompt
  );
  const [voiceId, setVoiceId] = useState<VoiceId>("Arjun");
  const [language, setLanguage] = useState<VoiceLanguage>("en-IN");
  const [snsEmail, setSnsEmail] = useState<string>("");
  const [snsNotice, setSnsNotice] = useState<string | null>(null);
  const [snsBusy, setSnsBusy] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [activeAnimStep, setActiveAnimStep] = useState<number>(3);
  const [mission, setMission] = useState<AgentRunResponse | null>(null);
  const [errText, setErrText] = useState<string | null>(null);
  const [listening, setListening] = useState<boolean>(false);
  const [audioPlaying, setAudioPlaying] = useState<boolean>(false);
  const [dispatchedId, setDispatchedId] = useState<string | undefined>(undefined);
  const [voiceBusy, setVoiceBusy] = useState<boolean>(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const recogRef = useRef<SpeechRecognitionLike | null>(null);
  const bootRanRef = useRef<boolean>(false);

  const activeDecision = account.decisions.find((d) => d.decisionId === dispatchedId);
  const rohanStatus = activeDecision?.rsvps?.find((r) => r.playerId === "rohan")?.status;

  function playBase64Audio(b64: string, fallbackText?: string) {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (!b64) {
      if (fallbackText && typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(fallbackText);
        u.onstart = () => setAudioPlaying(true);
        u.onend = () => setAudioPlaying(false);
        u.onerror = () => setAudioPlaying(false);
        window.speechSynthesis.speak(u);
      }
      return;
    }
    const audio = new Audio(`data:audio/mpeg;base64,${b64}`);
    audioRef.current = audio;
    audio.onplay = () => setAudioPlaying(true);
    audio.onended = () => setAudioPlaying(false);
    audio.onpause = () => setAudioPlaying(false);
    audio.play().catch(() => setAudioPlaying(false));
  }

  function stopVoicePlayback() {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setAudioPlaying(false);
  }

  async function executeMission(
    customPrompt = prompt,
    opts?: {
      mode?: "live" | "replay";
      outage?: boolean;
      tie?: boolean;
      autoPlay?: boolean;
      selectedVoice?: VoiceId;
      selectedLang?: VoiceLanguage;
    }
  ) {
    if (running) return;
    const useMode = opts?.mode ?? planner.dataMode;
    const vId = opts?.selectedVoice ?? voiceId;
    const vLang = opts?.selectedLang ?? language;
    setRunning(true);
    setErrText(null);
    setActiveAnimStep(0);

    const ticker = window.setInterval(() => {
      setActiveAnimStep((s) => (s < 3 ? s + 1 : s));
    }, 340);

    try {
      const liveBest = planner.liveData?.bestSlot;
      const res = await runAgentMission({
        prompt: customPrompt,
        mode: useMode === "live" ? "LIVE_MODELLED" : "REPLAY",
        snapshotId,
        incumbentGround: "pitampura",
        incumbentHour: 11,
        simulateOutage: Boolean(opts?.outage),
        traceTie: Boolean(opts?.tie),
        voiceId: vId,
        language: vLang,
        originLabel: planner.origin.label,
        autoDispatch: false,
        synthesizeVoice: true,
        liveSummary: exploreData
          ? {
              bestVenueId: selectedPlace?.name ?? "global",
              bestVenueName: `${exploreData.place.name} (${exploreData.activityLabel})`,
              bestHour: exploreData.bestWindow.startHour,
              pm25Ugm3: exploreData.bestWindow.avgPm25,
              windKmh: exploreData.current.windKmh,
            }
          : liveBest
          ? {
              bestVenueId: liveBest.venueId,
              bestVenueName: liveBest.venueName,
              bestHour: liveBest.slotHour,
              pm25Ugm3: liveBest.pm25Ugm3,
              windKmh: planner.liveData?.weather.windSpeedKmh ?? null,
            }
          : undefined,
        globalContext:
          exploreData && !opts?.outage && !opts?.tie
            ? {
                cityName: exploreData.place.name,
                country: exploreData.place.country,
                activityLabel: exploreData.activityLabel,
                currentPm25: exploreData.current.pm25,
                bestWindowStart: exploreData.bestWindow.startHour,
                bestWindowEnd: exploreData.bestWindow.endHour,
                bestWindowAvgPm25: exploreData.bestWindow.avgPm25,
                exposureReductionPct: exploreData.bestWindow.exposureReductionPct,
                headline: exploreData.bestWindow.headline,
              }
            : undefined,
      });
      window.clearInterval(ticker);
      setActiveAnimStep(3);
      setMission(res);
      if (opts?.autoPlay && res.voice) {
        playBase64Audio(res.voice.audioBase64, res.spokenBrief);
      }
    } catch (err) {
      window.clearInterval(ticker);
      setErrText(err instanceof Error ? err.message : "Agent mission failed");
    } finally {
      setRunning(false);
    }
  }

  useEffect(() => {
    if (bootRanRef.current) return;
    bootRanRef.current = true;
    const initialPrompt = exploreData
      ? `Find the cleanest ${exploreData.activityLabel} slot for ${exploreData.place.name}, check open-source models, and brief by voice.`
      : PRESET_MISSIONS[0].prompt;
    void executeMission(initialPrompt, { mode: "replay", autoPlay: false });
    return () => {
      stopVoicePlayback();
      recogRef.current?.stop();
    };
  }, []);

  const lastSyncedCityRef = useRef<string | undefined>(exploreData?.place.name);
  useEffect(() => {
    if (!exploreData) return;
    const keyName = `${exploreData.place.name}:${exploreData.activity}`;
    if (lastSyncedCityRef.current === keyName) return;
    lastSyncedCityRef.current = keyName;
    const nextPrompt = `Find the cleanest ${exploreData.activityLabel} slot for ${exploreData.place.name}, check open-source models, and brief by voice.`;
    setPrompt((prev) =>
      prev === PRESET_MISSIONS[0].prompt || prev.startsWith("Find the cleanest ") ? nextPrompt : prev
    );
    if (!running) {
      void executeMission(nextPrompt, { mode: planner.dataMode, autoPlay: false });
    }
  }, [exploreData?.place.name, exploreData?.activity]);

  function toggleMic() {
    if (listening) {
      recogRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setErrText("Browser speech recognition unavailable here — edit the mission box above or click any preset chip.");
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    recogRef.current = rec;
    setListening(true);
    setErrText(null);
    rec.onresult = (ev) => {
      const spoken = ev.results?.[0]?.[0]?.transcript?.trim();
      if (spoken) {
        setPrompt(spoken);
        void executeMission(spoken, { autoPlay: true });
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  async function handleSpeakStatus(status: RsvpSubmit["status"]) {
    const baseDraft = draft ?? {
      mode: mission?.mode ?? "REPLAY",
      snapshotId: mission?.mode === "REPLAY" ? snapshotId : null,
      requestId: mission?.runId ?? "agent-run",
      venueId: mission?.recommendedVenueId ?? "pitampura",
      venueName: mission?.finalHeadline ?? "Pitampura Sports Complex",
      slotHour: mission?.recommendedSlotHour ?? 11,
      headline: mission?.finalHeadline ?? "Practice Call",
      pm25Ugm3: mission?.modelVotes[0]?.predictedPm25 ?? 148,
      originLabel: planner.origin.label,
      routeDistanceKm: planner.routes[mission?.recommendedVenueId ?? "pitampura"]?.distanceKm ?? 8.9,
      routeDurationMin: planner.routes[mission?.recommendedVenueId ?? "pitampura"]?.durationMin ?? 12.3,
      whatsappMessage: mission?.whatsappDraft ?? "Overcast XI Agent Brief",
      rsvps: [],
      status: "DISPATCHED" as const,
    };

    let target = activeDecision;
    if (!target) {
      target = (await account.dispatchDecision(baseDraft)) ?? undefined;
      if (target) setDispatchedId(target.decisionId);
    }
    if (target) {
      await account.submitRsvp(target.decisionId, { ...PLAYER_DEMO, status });
    }

    setVoiceBusy(true);
    try {
      const ackText =
        language === "hi-IN"
          ? `रोहन वर्मा की स्थिति ${RESPONSES[status]} के रूप में डायनामोडीबी में दर्ज कर ली गई है।`
          : `Acknowledged Rohan Verma marked ${RESPONSES[status]} for ${shortGroundName(baseDraft.venueId)} at ${baseDraft.slotHour} hundred hours. Logged to DynamoDB.`;
      const v = await synthesizeVoice({ text: ackText, voiceId, language });
      playBase64Audio(v.audioBase64, ackText);
    } finally {
      setVoiceBusy(false);
    }
  }

  async function handleSnsSubscribe(e: React.FormEvent) {
    e.preventDefault();
    if (!snsEmail.trim() || snsBusy) return;
    setSnsBusy(true);
    setSnsNotice(null);
    try {
      const r = await subscribeSquadAlerts(snsEmail.trim());
      setSnsNotice(r.message);
    } catch (err) {
      setSnsNotice(err instanceof Error ? err.message : "Subscription failed");
    } finally {
      setSnsBusy(false);
    }
  }

  const displayedSteps = mission?.steps ?? STATIC_STAGES.map((s) => ({
    agentId: s.id,
    agentName: s.name,
    role: s.role,
    toolName: s.tool,
    status: "DONE" as const,
    durationMs: 0,
    summary: "Ready to execute mission.",
    metrics: [],
    phoneAction: s.role,
  }));

  return (
    <main className="edition agent-studio">
      <div className="page-header">
        <div>
          <span className="mono-tag">
            AUTONOMOUS VOICE &amp; TASK AGENTS · AWS STEP FUNCTIONS + POLLY GENERATIVE + OPEN-SOURCE ML
          </span>
          <h1 className="page-title">
            {selectedPlace
              ? `${selectedPlace.name} · Voice Command, Multi-Agent Swarm & Squad Phone`
              : "Captain Voice Command, Multi-Agent Swarm & Live Phone Actions"}
          </h1>
          <p className="page-subtitle">
            {exploreData
              ? `Synced to ${exploreData.place.name} (${exploreData.activityLabel}: ${exploreData.bestWindow.headline}). `
              : ""}
            Speak or launch a mission. Four specialized agents verify air data, vote across open-source ML models, run AWS Step Functions, persist to DynamoDB, and call your squad phone with real Amazon Polly audio.
          </p>
        </div>
        <button type="button" className="theater-btn" onClick={onJump3D}>
          <Radio size={14} /> Open Grand 3D World Flyover →
        </button>
      </div>

      {/* Mission Bar & Voice Controls */}
      <section className="panel-card agent-cmd-card">
        <div className="agent-cmd-row">
          <button
            type="button"
            className={`mic-btn ${listening ? "is-listening" : ""}`}
            onClick={toggleMic}
            aria-pressed={listening}
          >
            {listening ? <MicOff size={16} /> : <Mic size={16} />}
            <span>{listening ? "Listening…" : "Speak Command"}</span>
          </button>

          <input
            type="text"
            aria-label="Agent mission command"
            className="agent-cmd-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void executeMission(prompt, { autoPlay: true });
            }}
          />

          <select
            aria-label="Voice language"
            className="agent-voice-select"
            value={language}
            onChange={(e) => {
              const nextLang = e.target.value as VoiceLanguage;
              setLanguage(nextLang);
              if (nextLang === "hi-IN") setVoiceId("Kajal");
            }}
          >
            <option value="en-IN">English (en-IN)</option>
            <option value="hi-IN">हिन्दी (hi-IN)</option>
          </select>

          <select
            aria-label="Amazon Polly voice"
            className="agent-voice-select"
            value={language === "hi-IN" ? "Kajal" : voiceId}
            disabled={language === "hi-IN"}
            onChange={(e) => setVoiceId(e.target.value as VoiceId)}
          >
            <option value="Arjun">Arjun · Polly Generative (Male en-IN)</option>
            <option value="Kiara">Kiara · Polly Generative (Female en-IN)</option>
            <option value="Kajal">
              {language === "hi-IN"
                ? "Kajal · Polly Neural (हिन्दी hi-IN)"
                : "Kajal · Polly Neural (Female en-IN)"}
            </option>
          </select>

          <button
            type="button"
            className="theater-btn theater-btn--solid"
            disabled={running}
            onClick={() => void executeMission(prompt, { autoPlay: true })}
          >
            <Sparkles size={14} />
            <span>{running ? "Agents Running…" : "Run Voice Mission"}</span>
          </button>
        </div>

        <div className="agent-presets">
          {PRESET_MISSIONS.map((p, idx) => {
            const chipLabel =
              idx === 0 && exploreData
                ? `Brief ${exploreData.place.name} (${exploreData.activityLabel}) & Call`
                : p.label;
            const chipPrompt =
              idx === 0 && exploreData
                ? `Find the cleanest ${exploreData.activityLabel} slot for ${exploreData.place.name}, check open-source models, and brief by voice.`
                : p.prompt;
            return (
              <button
                key={p.id}
                type="button"
                className="agent-preset-chip"
                disabled={running}
                onClick={() => {
                  setPrompt(chipPrompt);
                  const m = p.id === "live" ? "live" : "replay";
                  planner.setMode(m);
                  void executeMission(chipPrompt, {
                    mode: m,
                    outage: p.outage,
                    tie: p.tie,
                    autoPlay: true,
                  });
                }}
              >
                <Play size={11} />
                <span>{chipLabel}</span>
              </button>
            );
          })}
        </div>
        {errText && <div role="alert" style={{ padding: "8px 12px", borderRadius: 10 }}>{errText}</div>}
      </section>

      {/* Main Split: Agent Swarm & Open-Source Models vs Live Phone Task & Voice Screen */}
      <div className="agent-split">
        <div className="agent-left-col">
          {/* Animated AWS Step Functions Pipeline Strip */}
          <section className="panel-card agent-flow-card">
            <div className="agent-flow-hdr">
              <div>
                <h2><Cpu size={15} /> Live AWS Step Functions &amp; Agent Bus</h2>
                <span className="mono">
                  {mission?.stepFunctionsExecutionArn
                    ? `SFN ARN: ${mission.stepFunctionsExecutionArn.split(":").slice(-2).join(":")}`
                    : `Engine: ${mission?.engine ?? "AWS_STEP_FUNCTIONS_OPENSOURCE_ML"}`}
                  {mission?.snsMessageId ? ` · SNS ID: ${mission.snsMessageId.slice(0, 12)}` : ""}
                </span>
              </div>
              <span className="agent-status-pill mono">
                {running ? "EXECUTING 4 AGENTS" : `${mission?.totalMs ?? 0} ms · READY`}
              </span>
            </div>

            <div className="agent-flow-svg-wrap">
              <svg viewBox="0 0 820 96" className="agent-flow-svg" role="img" aria-label="Animated 4-agent workflow">
                <path d="M 95 48 H 725" stroke="#D5CFC3" strokeWidth={3} fill="none" />
                {!reducedMotion && (
                  <>
                    <circle r="5" fill="#146C43">
                      <animateMotion dur="1.5s" repeatCount="indefinite" path="M 95 48 H 725" />
                    </circle>
                    <circle r="4" fill="#63AC85">
                      <animateMotion dur="1.5s" begin="0.75s" repeatCount="indefinite" path="M 95 48 H 725" />
                    </circle>
                  </>
                )}
                {STATIC_STAGES.map((st, idx) => {
                  const cx = 100 + idx * 205;
                  const active = running ? activeAnimStep === idx : true;
                  const current = running && activeAnimStep === idx;
                  return (
                    <g key={st.id} transform={`translate(${cx - 86} 12)`}>
                      <rect
                        width="172"
                        height="72"
                        rx="12"
                        fill={current ? "#E7F4ED" : "#FFFFFF"}
                        stroke={active ? "#146C43" : "#E3DFD5"}
                        strokeWidth={current ? 2.2 : 1.2}
                      />
                      <text x="12" y="24" className="t-mono-bold" fill="#146C43">
                        0{idx + 1}. {st.name.replace("Agent", "")}
                      </text>
                      <text x="12" y="42" className="t-tiny" fill="#4E5852">
                        {st.tool}
                      </text>
                      <text x="12" y="59" className="t-tiny" fill={current ? "#146C43" : "#111614"}>
                        {running ? (idx <= activeAnimStep ? "Running task…" : "Queued") : "Completed"}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* 4 Moving Task Agent Cards */}
            <div className="agent-cards-grid">
              {displayedSteps.map((st, idx) => {
                const isRunningNow = running && activeAnimStep === idx;
                const isDone = !running || idx < activeAnimStep;
                return (
                  <article
                    key={st.agentId}
                    className={`agent-step-card ${isRunningNow ? "is-running" : isDone ? "is-done" : ""}`}
                  >
                    <header>
                      <strong>
                        <Bot size={14} /> {st.agentName}
                      </strong>
                      <span className="mono">
                        {isRunningNow ? "ACTIVE" : st.durationMs ? `${st.durationMs} ms` : st.status}
                      </span>
                    </header>
                    <code className="mono">{st.toolName}()</code>
                    <p>{st.summary}</p>
                    <div className="agent-metrics">
                      {st.metrics.map((m) => (
                        <span key={m} className="mono">{m}</span>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Open-Source Model Consensus Board */}
          <section className="panel-card">
            <div className="panel-card-hdr">
              <div>
                <h2><Database size={15} /> Open-Source ML Ensemble Votes &amp; Holdout Guardrails</h2>
                <p>
                  Every agent verdict runs through open-source statistical &amp; gradient-boosted estimators (zero closed-model hallucinations).
                </p>
              </div>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Open-Source Model</th>
                    <th>Current Est.</th>
                    <th>Dec MAE</th>
                    <th>Dec Regret</th>
                    <th>Harmful</th>
                    <th>Judge Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {(mission?.modelVotes ?? []).map((v) => (
                    <tr key={v.modelId} className={v.winner ? "oss-winner-row" : ""}>
                      <td>
                        <strong>{v.family}</strong>
                      </td>
                      <td className="mono">{v.predictedPm25 != null ? `${v.predictedPm25} µg/m³` : "—"}</td>
                      <td className="mono">{v.decMae ?? "—"}</td>
                      <td className="mono">{v.decRegret ?? "—"}</td>
                      <td className="mono">{v.harmfulSwitches ?? "—"}</td>
                      <td>
                        <span className={`tag ${v.winner ? "" : "pending"}`}>{v.verdict}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form className="sns-sub-form" onSubmit={handleSnsSubscribe}>
              <input
                type="email"
                required
                aria-label="Email for AWS SNS squad alerts"
                placeholder="captain-or-player@domain.com for live AWS SNS email alerts"
                value={snsEmail}
                onChange={(e) => setSnsEmail(e.target.value)}
              />
              <button type="submit" className="theater-btn" disabled={snsBusy}>
                <Send size={13} />
                <span>{snsBusy ? "Subscribing…" : "Subscribe to AWS SNS"}</span>
              </button>
            </form>
            {snsNotice && <p className="mono" style={{ fontSize: 11.5, color: "#146C43", margin: "6px 0 0" }}>{snsNotice}</p>}
          </section>
        </div>

        {/* Right Column: Live Voice & Moving Task Agent Phone Screen */}
        <aside className="phone agent-phone" aria-label="Live AI voice and task agent iPhone screen">
          <header>
            <span>09:00</span>
            <i />
            <span>
              {mission?.voice?.source === "AWS_POLLY_GENERATIVE"
                ? "POLLY GEN"
                : mission?.voice?.source === "AWS_POLLY_NEURAL"
                ? "POLLY NEURAL"
                : "5G · AWS"}
            </span>
          </header>

          <div className="phone-call-banner">
            <div className="phone-call-top">
              <div className={`phone-avatar ${audioPlaying ? "is-speaking" : ""}`}>
                <PhoneCall size={18} />
              </div>
              <div>
                <strong>{voiceId} · Overcast XI Captain Voice</strong>
                <small>
                  {audioPlaying
                    ? "Speaking live AWS Polly brief…"
                    : running
                    ? "Agents executing phone actions…"
                    : `${mission?.voice?.source ?? "AWS_POLLY_GENERATIVE"} (${mission?.voice?.engine ?? "generative"})`}
                </small>
              </div>
            </div>

            {/* 24-Bar Voice Waveform */}
            <div className={`voice-eq ${audioPlaying && !reducedMotion ? "is-live" : ""}`} aria-hidden="true">
              {EQ_HEIGHTS.map((h, i) => (
                <span
                  key={i}
                  style={{
                    height: `${h}%`,
                    animationDelay: `${(i % 7) * 90}ms`,
                  }}
                />
              ))}
            </div>

            <div className="phone-voice-controls">
              <button
                type="button"
                disabled={!mission || running}
                onClick={() => {
                  if (audioPlaying) {
                    stopVoicePlayback();
                  } else if (mission) {
                    playBase64Audio(mission.voice?.audioBase64 ?? "", mission.spokenBrief);
                  }
                }}
              >
                {audioPlaying ? <Pause size={14} /> : <Volume2 size={14} />}
                <span>{audioPlaying ? "Pause Voice" : "Play Captain Voice"}</span>
              </button>
              <button
                type="button"
                disabled={running}
                onClick={() => void executeMission(prompt, { autoPlay: true })}
              >
                <RotateCcw size={14} />
                <span>Re-Run</span>
              </button>
            </div>
          </div>

          {/* Live Phone Screen Doing Moving Agent Actions */}
          <div className="phone-task-screen">
            <div className="phone-task-hdr">
              <span className="mono">LIVE PHONE TASK QUEUE</span>
              <span className="mono">{mission?.runId ?? "booting"}</span>
            </div>
            {displayedSteps.map((st, idx) => {
              const acting = running && activeAnimStep === idx;
              const finished = !running || idx <= activeAnimStep;
              return (
                <div
                  key={st.agentId}
                  className={`phone-task-item ${acting ? "is-acting" : finished ? "is-complete" : ""}`}
                >
                  <CheckCircle2 size={14} />
                  <div>
                    <strong>{st.agentName.replace("Agent", "")}</strong>
                    <span>{st.phoneAction}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <article>
            <small>VOICE TRANSCRIPT · {mission?.finalHeadline ?? "Ready"}</small>
            <p>{mission?.spokenBrief ?? "Initializing autonomous agents in ap-southeast-2..."}</p>
          </article>

          {/* Interactive Voice-Synced Squad RSVP on Phone Screen */}
          <div className="phone-rsvp-row">
            {(Object.keys(RESPONSES) as RsvpSubmit["status"][]).map((status) => (
              <button
                key={status}
                type="button"
                disabled={voiceBusy || running}
                aria-pressed={rohanStatus === status}
                onClick={() => void handleSpeakStatus(status)}
              >
                {RESPONSES[status]}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={!mission && !draft}
            onClick={() => {
              if (draft) account.downloadIcs(draft);
            }}
          >
            <CalendarPlus size={15} /> Add Agent Plan to Calendar (.ics)
          </button>
        </aside>
      </div>
    </main>
  );
};
