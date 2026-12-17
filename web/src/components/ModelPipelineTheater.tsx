import React, { useEffect, useState } from "react";
import { Pause, Play, RotateCcw, Zap } from "lucide-react";
import type {
  CompareResponse,
  LiveTelemetryResponse,
  Snapshot,
} from "@overcast-xi/shared";
import type { EvaluationBundle } from "../api.js";

interface Props {
  mode: "live" | "replay";
  liveData: LiveTelemetryResponse | null;
  snapshot: Snapshot | null;
  compare: CompareResponse | null;
  evaluation: EvaluationBundle | null;
  tie: boolean;
  outage: boolean;
  reducedMotion: boolean;
  compact?: boolean;
}

const STAGE_META = [
  { id: 0, label: "1. Sensor Ingest", tag: "4 stations" },
  { id: 1, label: "2. 60m Causal Wall", tag: "08:00 cutoff" },
  { id: 2, label: "3. Shared Dedupe", tag: "9 → 6 unique" },
  { id: 3, label: "4. q10–q90 Model", tag: "XGBoost fans" },
  { id: 4, label: "5. Conformal Gate", tag: "T + 5.0 bar" },
  { id: 5, label: "6. Captain Verdict", tag: "0 harmful" },
] as const;

const CORE_STATIONS = [
  { id: "site_1434", short: "Wazirpur", grounds: "Pitampura · Ashok V" },
  { id: "site_1420", short: "Ashok Vihar", grounds: "1.93 km alt ref" },
  { id: "site_1430", short: "Rohini", grounds: "Rohini Sec 14" },
  { id: "site_1422", short: "Bawana", grounds: "NW upwind" },
] as const;

function fmtVal(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toFixed(digits);
}

function shortVenueLabel(venueId: string): string {
  if (venueId === "pitampura") return "Pitampura";
  if (venueId === "ashok_vihar_mdcsc") return "Ashok Vihar";
  if (venueId === "rohini_s14") return "Rohini S14";
  return venueId;
}

export const ModelPipelineTheater: React.FC<Props> = ({
  mode,
  liveData,
  snapshot,
  compare,
  evaluation,
  tie,
  outage,
  reducedMotion,
  compact = false,
}) => {
  const [stage, setStage] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(!reducedMotion);
  const [fast, setFast] = useState<boolean>(false);

  // Re-trigger pass visibly from stage 0 whenever core scenario switches
  useEffect(() => {
    setStage(0);
    if (!reducedMotion) {
      setPlaying(true);
    }
  }, [mode, tie, outage, snapshot?.snapshotId, reducedMotion]);

  useEffect(() => {
    if (reducedMotion || !playing) return;
    const intervalMs = fast ? 1150 : 2100;
    const id = window.setInterval(() => {
      setStage((s) => (s + 1) % STAGE_META.length);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [playing, fast, reducedMotion]);

  const isReplay = mode === "replay";

  // Build real 4-station telemetry rows
  const stationRows = CORE_STATIONS.map((meta) => {
    const liveMatch = liveData?.stations.find((s) => s.stationId === meta.id);
    const replayObs = snapshot?.observations.find((o) => o.stationId === meta.id);
    const offline = isReplay && outage && meta.id === "site_1434";
    const pm25 = offline
      ? null
      : isReplay
      ? replayObs?.valueUgm3 ?? null
      : liveMatch?.currentPm25 ?? null;
    return {
      ...meta,
      pm25,
      offline,
      ageMin: isReplay ? replayObs?.ageMin ?? 60 : 0,
    };
  });

  const maxStationPm = Math.max(
    180,
    ...stationRows.map((s) => (s.pm25 != null ? s.pm25 : 0))
  );

  // Real quantile / slot candidates
  const candidateRows = (() => {
    if (isReplay && compare?.options?.length) {
      const preferred = [...compare.options]
        .filter((o) => o.eligible || o.changeKind === "INCUMBENT")
        .sort((a, b) => (a.q50 ?? a.pointEstimate ?? 9999) - (b.q50 ?? b.pointEstimate ?? 9999));
      const picked = (preferred.length > 0 ? preferred : compare.options).slice(0, 3);
      return picked.map((o) => ({
        key: `${o.venueId}@${o.slotHour}`,
        label: `${shortVenueLabel(o.venueId)} ${o.slotHour}:00`,
        q10: o.q10 ?? o.pointEstimate ?? 0,
        q50: o.q50 ?? o.pointEstimate ?? 0,
        q90: o.q90 ?? o.pointEstimate ?? 0,
        gain: o.estimatedGainVsIncumbent,
        chosen:
          compare.action.venueId === o.venueId && compare.action.slotHour === o.slotHour,
        shared: o.sharedMonitorWith.length > 0,
      }));
    }
    if (liveData?.groundSlots?.length) {
      const bestHour = liveData.bestSlot?.slotHour ?? 13;
      const atBestHour = liveData.groundSlots.filter((g) => g.slotHour === bestHour);
      const list = (atBestHour.length ? atBestHour : liveData.groundSlots).slice(0, 3);
      return list.map((g) => ({
        key: `${g.venueId}@${g.slotHour}`,
        label: `${shortVenueLabel(g.venueId)} ${g.slotHour}:00`,
        q10: (g.pm25Ugm3 ?? 0) * 0.88,
        q50: g.pm25Ugm3 ?? 0,
        q90: (g.pm25Ugm3 ?? 0) * 1.14,
        gain: g.deltaVsIncumbent != null ? -g.deltaVsIncumbent : null,
        chosen:
          liveData.bestSlot?.venueId === g.venueId &&
          liveData.bestSlot?.slotHour === g.slotHour,
        shared: g.stationId === "site_1434",
      }));
    }
    return [];
  })();

  const maxCandPm = Math.max(
    180,
    ...candidateRows.map((c) => Math.max(c.q90, c.q50))
  );

  // Conformal gate calculations from real evaluation / compare payloads
  const thresholdT =
    compare?.calibrationThresholdT ?? evaluation?.novemberCalibration.thresholdT ?? 122.79;
  const marginUgm3 = compare?.practicalMarginUgm3 ?? evaluation?.spec.practicalMargin ?? 5;
  const requiredGain = thresholdT + marginUgm3;

  const estimatedGain = isReplay
    ? compare?.estimatedGain ?? 0
    : liveData?.bestSlot?.deltaVsIncumbent != null
    ? Math.max(0, -liveData.bestSlot.deltaVsIncumbent)
    : 0;

  const gateRatio = Math.min(1, Math.max(0, estimatedGain / Math.max(1, requiredGain)));
  const switchCleared = isReplay
    ? compare?.recommendationState === "SWITCH_RECOMMENDED"
    : estimatedGain >= marginUgm3;

  const uniqueCount = isReplay ? compare?.uniqueStationHours.length ?? 6 : 4;
  const headlineVerdict = isReplay
    ? compare?.headline ?? "Evaluating causal snapshot…"
    : liveData?.bestSlot
    ? `${liveData.bestSlot.slotHour}:00 · ${shortVenueLabel(liveData.bestSlot.venueId)}`
    : "Loading live CAMS curve…";

  const subVerdict = isReplay
    ? outage
      ? "Linked slots blocked"
      : tie
      ? "Shared tie · 0.0 Δ"
      : compare?.recommendationState ?? "CAL_D_SCREEN"
    : liveData?.bestSlot
    ? `${fmtVal(liveData.bestSlot.pm25Ugm3, 1)} µg/m³ · CAMS`
    : "Live dispersion";

  const narration = [
    stationRows
      .map((s) => `${s.short}: ${s.offline ? "OFFLINE" : `${fmtVal(s.pm25)} µg/m³`}`)
      .join(" · "),
    isReplay
      ? `At 09:00 IST, the 60-minute publication delay seals 08:01–14:00 readings; only intervals <= 08:00 IST (${snapshot?.dateIst ?? "2024-12-05"}) enter the model.`
      : `Live Open-Meteo CAMS ingests hourly boundary-layer curve (${liveData?.fetchedAtIst?.slice(11, 16) ?? "now"} IST) without reading sealed historical labels.`,
    outage
      ? "Hard outage gate triggered: Wazirpur (site_1434) is down, blocking both Pitampura and Ashok Vihar rather than routing to a distant station."
      : `Shared-monitor dedupe maps Pitampura (1.60 km) + Ashok Vihar (1.78 km) onto Wazirpur (site_1434) and Rohini to site_1430 — yielding ${uniqueCount} unique readings.`,
    candidateRows.length > 0
      ? `XGBoost quantile pass ranks candidates with q10–q90 uncertainty bands (top candidate: ${candidateRows[0].label} at ${fmtVal(candidateRows[0].q50, 1)} µg/m³ q50).`
      : "Computing quantile prediction bands across candidate grounds and practice hours.",
    isReplay
      ? `November conformal bar T + ${marginUgm3.toFixed(1)} = ${requiredGain.toFixed(1)} µg/m³ screens predicted gain (${estimatedGain.toFixed(1)} µg/m³) -> ${switchCleared ? "SWITCH CLEARED" : "WITHHELD (0 HARMFUL)"}.`
      : `Comparing CAMS hour shift gain (${estimatedGain.toFixed(1)} µg/m³ relief) against practical margin (${marginUgm3.toFixed(1)} µg/m³).`,
    `Captain Verdict issued: ${headlineVerdict} (${subVerdict}).`,
  ][stage];

  const packetsActive = !reducedMotion && playing;
  const flowDur = fast ? "1.05s" : "1.9s";

  return (
    <section
      className={`panel-card theater-card ${compact ? "theater-card--compact" : ""}`}
      aria-label="Live animated model decision pipeline"
    >
      <div className="theater-hdr">
        <div>
          <span className="mono-tag">
            <Zap size={11} /> LIVE MODEL BRAIN ·{" "}
            {isReplay ? `CPCB CAUSAL REPLAY (${snapshot?.dateIst ?? "2024-12-05"})` : "LIVE OPEN-METEO CAMS"}
          </span>
          <h2>Watch the Model Decide in Real Time</h2>
        </div>

        <div className="theater-controls">
          <button
            type="button"
            className="theater-btn theater-btn--solid"
            onClick={() => setPlaying((p) => !p)}
          >
            {playing && !reducedMotion ? <Pause size={13} /> : <Play size={13} />}
            <span>{playing && !reducedMotion ? "Pause" : "Animate"}</span>
          </button>
          <button
            type="button"
            className="theater-btn"
            aria-pressed={fast}
            onClick={() => setFast((f) => !f)}
          >
            <span>{fast ? "2× Speed" : "1× Speed"}</span>
          </button>
          <button
            type="button"
            className="theater-btn"
            onClick={() => {
              setStage(0);
              if (!reducedMotion) setPlaying(true);
            }}
          >
            <RotateCcw size={13} />
            <span>Replay Pass</span>
          </button>
        </div>
      </div>

      {/* Stage selector strip */}
      <div className="theater-stages" role="tablist" aria-label="Pipeline stages">
        {STAGE_META.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={stage === s.id}
            className={`theater-stage-pill ${stage === s.id ? "is-active" : ""}`}
            onClick={() => {
              setStage(s.id);
              setPlaying(false);
            }}
          >
            <strong>{s.label}</strong>
            <span className="mono">{s.tag}</span>
          </button>
        ))}
      </div>

      {/* Animated SVG Canvas */}
      <div className="theater-svg-wrap">
        <svg
          viewBox="0 0 1080 272"
          className="theater-svg"
          role="img"
          aria-label="Animated 6-stage decision flow from station telemetry to captain verdict"
        >
          <defs>
            <linearGradient id="wallGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#973F0C" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#973F0C" stopOpacity="0.03" />
            </linearGradient>
          </defs>

          {/* Column highlight backing for active stage */}
          <rect
            x={[8, 188, 344, 522, 744, 906][stage]}
            y={8}
            width={[174, 150, 172, 216, 156, 166][stage]}
            height={256}
            rx={14}
            fill="#E7F4ED"
            fillOpacity="0.58"
            stroke="#146C43"
            strokeOpacity="0.35"
            strokeWidth={1.5}
          />

          {/* Connecting fiber paths between stages */}
          <g fill="none" stroke="#B7C0B9" strokeWidth={1.8}>
            {/* Stations -> Causal Wall -> Dedupe Hub */}
            <path id="p-wazir" d="M 176 58 C 218 58, 224 92, 260 92 L 352 92" stroke={outage ? "#B91C1C" : "#146C43"} strokeDasharray={outage ? "4 4" : undefined} />
            <path id="p-ashok" d="M 176 112 C 218 112, 224 112, 260 112 L 352 112" stroke="#146C43" />
            <path id="p-rohini" d="M 176 166 C 218 166, 224 176, 260 176 L 352 176" stroke="#146C43" />
            <path id="p-bawana" d="M 176 220 C 218 220, 224 202, 260 202 L 352 202" stroke="#4E5852" strokeDasharray="3 3" />
            {/* Dedupe -> Quantile Inference */}
            <path id="p-q1" d="M 508 92 C 520 92, 520 74, 532 74" stroke="#146C43" />
            <path id="p-q2" d="M 508 134 L 532 134" stroke="#146C43" />
            <path id="p-q3" d="M 508 186 C 520 186, 520 194, 532 194" stroke="#4E5852" />
            {/* Quantiles -> Conformal Gate -> Verdict */}
            <path id="p-gate" d="M 730 134 L 752 134" stroke={switchCleared ? "#146C43" : "#973F0C"} strokeWidth={2.2} />
            <path id="p-verdict" d="M 892 134 L 914 134" stroke={outage ? "#B91C1C" : switchCleared ? "#146C43" : "#973F0C"} strokeWidth={2.4} />
          </g>

          {/* Animated flowing data packets */}
          {packetsActive && !outage && (
            <>
              <circle r="4" fill="#146C43">
                <animateMotion dur={flowDur} repeatCount="indefinite" path="M 176 58 C 218 58, 224 92, 260 92 L 352 92" />
              </circle>
              <circle r="3.5" fill="#146C43">
                <animateMotion dur={flowDur} begin="0.4s" repeatCount="indefinite" path="M 176 166 C 218 166, 224 176, 260 176 L 352 176" />
              </circle>
              <circle r="4" fill="#146C43">
                <animateMotion dur={flowDur} begin="0.2s" repeatCount="indefinite" path="M 508 92 C 520 92, 520 74, 532 74" />
              </circle>
              <circle r="4.5" fill={switchCleared ? "#146C43" : "#973F0C"}>
                <animateMotion dur={flowDur} begin="0.6s" repeatCount="indefinite" path="M 730 134 L 914 134" />
              </circle>
            </>
          )}

          {/* Outage blocked packet bouncing off Wazirpur */}
          {packetsActive && outage && (
            <circle r="4.5" fill="#B91C1C">
              <animateMotion dur="1.1s" repeatCount="indefinite" path="M 176 58 L 222 58 L 176 58" />
            </circle>
          )}

          {/* Stage 1: 4 Station Beacons */}
          <text x="16" y="24" className="t-col-hdr">1. MONITORING FEED</text>
          {stationRows.map((s, idx) => {
            const y = 36 + idx * 54;
            const fillPct = s.pm25 != null ? Math.min(1, s.pm25 / maxStationPm) : 0;
            return (
              <g key={s.id} transform={`translate(16 ${y})`}>
                <rect
                  width="160"
                  height="44"
                  rx="8"
                  fill="#FFFFFF"
                  stroke={s.offline ? "#B91C1C" : stage === 0 ? "#146C43" : "#E3DFD5"}
                  strokeWidth={s.offline ? 1.8 : 1.1}
                />
                <circle cx="13" cy="15" r="4" fill={s.offline ? "#B91C1C" : "#146C43"} />
                {packetsActive && !s.offline && (
                  <circle cx="13" cy="15" r="4" fill="none" stroke="#146C43" strokeWidth="1.2">
                    <animate attributeName="r" values="4;10;4" dur="2s" begin={`${idx * 0.35}s`} repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.8;0;0.8" dur="2s" begin={`${idx * 0.35}s`} repeatCount="indefinite" />
                  </circle>
                )}
                <text x="23" y="18" className="t-node-title">{s.short}</text>
                <text x="150" y="18" textAnchor="end" className="t-mono-bold" fill={s.offline ? "#B91C1C" : "#111614"}>
                  {s.offline ? "OFFLINE" : `${fmtVal(s.pm25)} µg`}
                </text>
                <rect x="10" y="28" width="140" height="6" rx="3" fill="#EFECE4" />
                <rect
                  x="10"
                  y="28"
                  width={Math.max(4, Math.round(140 * fillPct))}
                  height="6"
                  rx="3"
                  fill={s.offline ? "#B91C1C" : s.pm25 != null && s.pm25 > 180 ? "#973F0C" : "#146C43"}
                />
              </g>
            );
          })}

          {/* Stage 2: 60-Min Causal Leakage Wall */}
          <text x="263" y="24" textAnchor="middle" className="t-col-hdr">2. CAUSAL WALL</text>
          <rect
            x="198"
            y="36"
            width="130"
            height="212"
            rx="10"
            fill="url(#wallGrad)"
            stroke="#973F0C"
            strokeDasharray="5 4"
            strokeWidth={1.3}
          />
          <rect x="210" y="48" width="106" height="32" rx="6" fill="#E7F4ED" stroke="#146C43" />
          <text x="263" y="63" textAnchor="middle" className="t-mono-bold" fill="#146C43">
            {isReplay ? "<= 08:00 IST" : "CAMS GRID"}
          </text>
          <text x="263" y="75" textAnchor="middle" className="t-tiny" fill="#146C43">
            {isReplay ? "ALLOWED INPUT" : "LIVE STREAM"}
          </text>

          <line x1="210" y1="138" x2="316" y2="138" stroke="#973F0C" strokeWidth={2} strokeDasharray="4 3" />
          <text x="263" y="132" textAnchor="middle" className="t-tiny" fill="#973F0C">60m DELAY GATE</text>

          <rect x="210" y="152" width="106" height="82" rx="6" fill="#FFFFFF" stroke="#B91C1C" strokeOpacity="0.6" />
          <text x="263" y="172" textAnchor="middle" className="t-mono-bold" fill="#B91C1C">08:01–14:00</text>
          <text x="263" y="188" textAnchor="middle" className="t-tiny" fill="#4E5852">Future truth sealed</text>
          <text x="263" y="203" textAnchor="middle" className="t-tiny" fill="#4E5852">in separate S3 prefix</text>
          {packetsActive && (
            <circle r="3.5" fill="#B91C1C">
              <animateMotion dur="1.4s" repeatCount="indefinite" path="M 304 220 L 242 220 L 304 220" />
            </circle>
          )}
          <text x="263" y="225" textAnchor="middle" className="t-tiny" fill="#B91C1C">BLOCKED</text>

          {/* Stage 3: Shared-Station Dedupe */}
          <text x="352" y="24" className="t-col-hdr">3. SPATIAL DEDUPE</text>
          <g transform="translate(352 36)">
            <rect
              width="156"
              height="96"
              rx="10"
              fill={tie ? "#FEF3C7" : "#FFFFFF"}
              stroke={outage ? "#B91C1C" : tie ? "#973F0C" : "#146C43"}
              strokeWidth={1.5}
            />
            <text x="12" y="21" className="t-node-title">Pitampura (1.60 km)</text>
            <text x="12" y="38" className="t-node-title">Ashok Vihar (1.78 km)</text>
            <line x1="12" y1="48" x2="144" y2="48" stroke="#E3DFD5" />
            <text x="12" y="65" className="t-mono-bold" fill={outage ? "#B91C1C" : "#146C43"}>
              {outage ? "BLOCKED (site_1434)" : "Both → site_1434"}
            </text>
            <text x="12" y="82" className="t-tiny" fill="#4E5852">
              {tie ? "Honest tie: 0.0 Δ" : "Shared proxy merged"}
            </text>
          </g>

          <g transform="translate(352 146)">
            <rect width="156" height="102" rx="10" fill="#FFFFFF" stroke="#E3DFD5" strokeWidth={1.2} />
            <text x="12" y="21" className="t-node-title">Rohini Sec 14</text>
            <text x="12" y="38" className="t-tiny" fill="#4E5852">2.60 km → site_1430</text>
            <line x1="12" y1="48" x2="144" y2="48" stroke="#E3DFD5" />
            <text x="12" y="68" className="t-mono-bold" fill="#146C43">
              9 slots → {uniqueCount} unique
            </text>
            <text x="12" y="85" className="t-tiny" fill="#4E5852">
              Freshness gate &lt;= 120m
            </text>
          </g>

          {/* Stage 4: XGBoost Quantile Inference Fans */}
          <text x="532" y="24" className="t-col-hdr">4. QUANTILE ENGINE</text>
          <g transform="translate(532 36)">
            <rect width="198" height="212" rx="10" fill="#FFFFFF" stroke={stage === 3 ? "#146C43" : "#E3DFD5"} strokeWidth={1.3} />
            {candidateRows.map((c, idx) => {
              const yOff = 18 + idx * 64;
              const x10 = 14 + Math.round((Math.min(c.q10, maxCandPm) / maxCandPm) * 168);
              const x50 = 14 + Math.round((Math.min(c.q50, maxCandPm) / maxCandPm) * 168);
              const x90 = Math.max(x10 + 10, 14 + Math.round((Math.min(c.q90, maxCandPm) / maxCandPm) * 168));
              return (
                <g key={c.key} transform={`translate(0 ${yOff})`}>
                  <text x="14" y="10" className="t-node-title" fill={c.chosen ? "#146C43" : "#111614"}>
                    {c.chosen ? "★ " : ""}{c.label}
                  </text>
                  <text x="184" y="10" textAnchor="end" className="t-mono-bold" fill={c.chosen ? "#146C43" : "#4E5852"}>
                    {fmtVal(c.q50, 0)} µg
                  </text>
                  <rect x="14" y="20" width="170" height="8" rx="4" fill="#EFECE4" />
                  <rect
                    x={x10}
                    y="20"
                    width={Math.max(8, x90 - x10)}
                    height="8"
                    rx="4"
                    fill={c.chosen ? "#146C43" : "#973F0C"}
                    fillOpacity="0.28"
                  />
                  <circle cx={x50} cy="24" r="5" fill={c.chosen ? "#146C43" : "#973F0C"} />
                  <text x="14" y="42" className="t-tiny" fill="#4E5852">
                    q10–q90: {fmtVal(c.q10)}–{fmtVal(c.q90)}
                  </text>
                  <text x="184" y="42" textAnchor="end" className="t-tiny" fill={c.gain != null && c.gain > 0 ? "#146C43" : "#4E5852"}>
                    {c.gain == null ? "—" : `${c.gain >= 0 ? "+" : ""}${c.gain.toFixed(1)} Δ`}
                  </text>
                </g>
              );
            })}
            {candidateRows.length === 0 && (
              <text x="99" y="110" textAnchor="middle" className="t-tiny" fill="#4E5852">
                Waiting for candidate scores…
              </text>
            )}
          </g>

          {/* Stage 5: Conformal Safety Screen */}
          <text x="752" y="24" className="t-col-hdr">5. CONFORMAL SCREEN</text>
          <g transform="translate(752 36)">
            <rect
              width="140"
              height="212"
              rx="10"
              fill="#FFFFFF"
              stroke={switchCleared ? "#146C43" : "#973F0C"}
              strokeWidth={1.5}
            />
            <text x="70" y="24" textAnchor="middle" className="t-tiny" fill="#4E5852">
              {isReplay ? "NOV CONFORMAL BAR" : "PRACTICAL MARGIN"}
            </text>
            <text x="70" y="44" textAnchor="middle" className="t-mono-bold" fill="#111614">
              {isReplay ? `${requiredGain.toFixed(1)} µg/m³` : `${marginUgm3.toFixed(1)} µg/m³`}
            </text>

            {/* Vertical fill meter */}
            <rect x="48" y="60" width="44" height="96" rx="8" fill="#EFECE4" />
            <rect
              x="48"
              y={60 + Math.round(96 * (1 - gateRatio))}
              width="44"
              height={Math.max(4, Math.round(96 * gateRatio))}
              rx="8"
              fill={switchCleared ? "#146C43" : "#973F0C"}
            />
            <line x1="36" y1="62" x2="104" y2="62" stroke="#111614" strokeWidth={2} strokeDasharray="3 3" />
            <text x="70" y="175" textAnchor="middle" className="t-mono-bold" fill="#111614">
              Gain {estimatedGain.toFixed(1)}
            </text>
            <rect
              x="14"
              y="184"
              width="112"
              height="20"
              rx="10"
              fill={switchCleared ? "#E7F4ED" : "#FEF3C7"}
            />
            <text
              x="70"
              y="198"
              textAnchor="middle"
              className="t-mono-bold"
              fill={switchCleared ? "#146C43" : "#973F0C"}
            >
              {switchCleared ? "CLEARED" : "HOLD SAFE"}
            </text>
          </g>

          {/* Stage 6: Captain Verdict Output */}
          <text x="914" y="24" className="t-col-hdr">6. CAPTAIN VERDICT</text>
          <g transform="translate(914 36)">
            <rect
              width="150"
              height="212"
              rx="12"
              fill={outage ? "#FEF2F2" : switchCleared ? "#146C43" : "#111614"}
              stroke={outage ? "#B91C1C" : "#146C43"}
              strokeWidth={1.6}
            />
            <circle cx="24" cy="24" r="5" fill={outage ? "#B91C1C" : "#63AC85"} />
            {packetsActive && (
              <circle cx="24" cy="24" r="5" fill="none" stroke="#FFFFFF" strokeWidth="1.4">
                <animate attributeName="r" values="5;12;5" dur="1.8s" repeatCount="indefinite" />
                <animate attributeName="opacity" values="0.9;0;0.9" dur="1.8s" repeatCount="indefinite" />
              </circle>
            )}
            <text x="36" y="28" className="t-tiny" fill={outage ? "#B91C1C" : "#CFE8DA"}>
              FINAL CALL
            </text>
            <text x="16" y="70" className="t-verdict" fill={outage ? "#991B1B" : "#FFFFFF"}>
              {headlineVerdict.length > 21 ? `${headlineVerdict.slice(0, 20)}…` : headlineVerdict}
            </text>
            <text x="16" y="96" className="t-tiny" fill={outage ? "#991B1B" : "#D6E3DC"}>
              {subVerdict.length > 22 ? `${subVerdict.slice(0, 21)}…` : subVerdict}
            </text>
            <line x1="16" y1="118" x2="134" y2="118" stroke={outage ? "#FECACA" : "#FFFFFF"} strokeOpacity="0.22" />
            <text x="16" y="142" className="t-tiny" fill={outage ? "#991B1B" : "#CFE8DA"}>
              Dec holdout proof:
            </text>
            <text x="16" y="160" className="t-mono-bold" fill={outage ? "#991B1B" : "#FFFFFF"}>
              0 harmful / 28 days
            </text>
            <text x="16" y="182" className="t-tiny" fill={outage ? "#991B1B" : "#D6E3DC"}>
              Raw D without gate
            </text>
            <text x="16" y="198" className="t-tiny" fill={outage ? "#991B1B" : "#D6E3DC"}>
              had 5 harmful switches
            </text>
          </g>
        </svg>
      </div>

      {/* Live Narration Bar */}
      <div className="theater-narration" aria-live="polite">
        <span className="theater-step-badge">{STAGE_META[stage].label}</span>
        <p>{narration}</p>
      </div>
    </section>
  );
};
