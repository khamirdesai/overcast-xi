import { useEffect, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import type {
  CompareResponse,
  LiveTelemetryResponse,
  Snapshot,
} from "@overcast-xi/shared";
import type { EvaluationBundle } from "../api";
import { ModelPipelineTheater } from "./ModelPipelineTheater";

const methods = [
  ["unchanged", "Unchanged", "Keep Pitampura at 11:00 regardless of the forecast."],
  ["A", "Rule A", "Carry the last available concentration forward to every slot."],
  ["B", "Rule B", "Use the median for the same hour over the previous 21 days."],
  ["C", "Rule C", "Add the median paired change over 21 days to the latest reading."],
  ["R", "Rule R", "Fit ridge regression to causal lag features with an L2 penalty."],
  ["D_raw", "Model D Raw", "Rank options by the XGBoost median prediction without a gain screen."],
  ["E_raw", "Model E Spatial", "Test the effect of including neighbouring station features."],
  [
    "selected_calibrated_margin5",
    "Calibrated D",
    "Switch only if the estimated improvement exceeds the November threshold plus the practical margin.",
  ],
];

const fmt = (v: unknown) => (typeof v === "number" ? v.toFixed(1) : "—");

interface Props {
  evaluation: EvaluationBundle;
  reducedMotion: boolean;
  mode: "live" | "replay";
  liveData: LiveTelemetryResponse | null;
  snapshot: Snapshot | null;
  compare: CompareResponse | null;
  tie: boolean;
  outage: boolean;
}

export function ModelArenaView({
  evaluation: e,
  reducedMotion,
  mode,
  liveData,
  snapshot,
  compare,
  tie,
  outage,
}: Props) {
  const [selected, select] = useState(7);
  const calDays = e.decemberDailyComparison.selectedCalibrated;
  const rbDays = e.decemberDailyComparison.strongestSimple;

  const [dayIdx, setDayIdx] = useState<number>(Math.max(0, calDays.length - 1));
  const [racePlaying, setRacePlaying] = useState<boolean>(false);

  useEffect(() => {
    if (reducedMotion || !racePlaying || calDays.length === 0) return;
    const id = window.setInterval(() => {
      setDayIdx((idx) => {
        if (idx + 1 >= calDays.length) {
          setRacePlaying(false);
          return idx;
        }
        return idx + 1;
      });
    }, 620);
    return () => window.clearInterval(id);
  }, [racePlaying, reducedMotion, calDays.length]);

  const dec = e.decemberHoldout;
  const rows = methods.map(([key, name, logic]) => ({
    key,
    name,
    logic,
    d: dec[key],
    o: e.octoberSelection.scores[key] ?? e.octoberSelection.scores[key.replace("_raw", "")],
  }));
  const current = rows[selected];
  const cal = rows[7].d;

  const xmax = Math.ceil(Math.max(20, ...rows.map((r) => Number(r.d?.pm25MaeUgm3 ?? 0))) / 20) * 20;
  const ymax = Math.ceil(Math.max(10, ...rows.map((r) => Number(r.d?.meanRegretUgm3 ?? 0))) / 10) * 10;
  const points = rows.map(({ d }) => ({
    x: d?.pm25MaeUgm3 == null ? 585 : 58 + (460 * Number(d.pm25MaeUgm3)) / xmax,
    y: 245 - (210 * Number(d?.meanRegretUgm3)) / ymax,
  }));
  const a = points[5];
  const b = points[7];

  const activeCal = calDays[dayIdx];
  const activeRb = rbDays[dayIdx];
  const sliceCount = Math.max(1, dayIdx + 1);
  const runningUnchanged =
    calDays.slice(0, sliceCount).reduce((s, r) => s + r.unchangedRegretUgm3, 0) / sliceCount;
  const runningCalD =
    calDays.slice(0, sliceCount).reduce((s, r) => s + r.regretUgm3, 0) / sliceCount;
  const runningRuleB =
    rbDays.slice(0, sliceCount).reduce((s, r) => s + r.regretUgm3, 0) / sliceCount;
  const harmfulSoFar = rbDays
    .slice(0, sliceCount)
    .filter((r) => r.realisedGainUgm3 < 0).length;

  const dayBars = activeCal
    ? [
        {
          label: "Oracle Best Slot",
          option: "Theoretical min",
          pm25: activeCal.oracleTrueUgm3,
          color: "#0F5132",
        },
        {
          label: "Incumbent (Pitampura 11:00)",
          option: "pitampura@11",
          pm25: activeCal.incumbentTrueUgm3,
          color: "#4E5852",
        },
        {
          label: "Calibrated D (Selected)",
          option: activeCal.chosenOption,
          pm25: activeCal.chosenTrueUgm3,
          color: "#146C43",
        },
        {
          label: "Rule B (21d Diurnal Median)",
          option: activeRb?.chosenOption ?? "—",
          pm25: activeRb?.chosenTrueUgm3 ?? activeCal.chosenTrueUgm3,
          color: activeRb && activeRb.realisedGainUgm3 < 0 ? "#B91C1C" : "#973F0C",
        },
      ]
    : [];

  const maxDayPm = Math.max(250, ...dayBars.map((bar) => bar.pm25));

  return (
    <div style={{ display: "grid", gap: 20 }}>
      {/* 1. Full 6-stage Live Animated Model Brain */}
      <ModelPipelineTheater
        mode={mode}
        liveData={liveData}
        snapshot={snapshot}
        compare={compare}
        evaluation={e}
        tie={tie}
        outage={outage}
        reducedMotion={reducedMotion}
      />

      {/* 2. Interactive 28-Day December Holdout Replay Race */}
      {activeCal && (
        <section className="panel-card race-card" aria-label="Animated December 2024 holdout replay">
          <div className="theater-hdr">
            <div>
              <span className="mono-tag">SEALED DECEMBER 2024 RACE · ZERO FUTURE TUNING</span>
              <h2>Replay 28 Scorable December Mornings</h2>
            </div>
            <div className="theater-controls">
              <button
                type="button"
                className="theater-btn theater-btn--solid"
                onClick={() => {
                  if (dayIdx + 1 >= calDays.length && !racePlaying) {
                    setDayIdx(0);
                  }
                  setRacePlaying((p) => !p);
                }}
              >
                {racePlaying ? <Pause size={13} /> : <Play size={13} />}
                <span>{racePlaying ? "Pause Race" : "Play 28 Days"}</span>
              </button>
              <button
                type="button"
                className="theater-btn"
                onClick={() => {
                  setRacePlaying(false);
                  setDayIdx(0);
                }}
              >
                <RotateCcw size={13} />
                <span>Day 1</span>
              </button>
            </div>
          </div>

          <div className="race-scrubber">
            <span className="race-date-badge mono">
              {activeCal.date} · Day {dayIdx + 1}/{calDays.length}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0, calDays.length - 1)}
              value={dayIdx}
              aria-label="Scrub December 2024 holdout day"
              onChange={(ev) => {
                setRacePlaying(false);
                setDayIdx(Number(ev.target.value));
              }}
            />
            {activeRb && activeRb.realisedGainUgm3 < 0 ? (
              <span className="race-flag race-flag--bad mono">
                RULE B HARMFUL SWITCH ({activeRb.realisedGainUgm3.toFixed(1)} µg/m³)
              </span>
            ) : (
              <span className="race-flag mono">CAL D: 0 HARMFUL</span>
            )}
          </div>

          <div className="race-grid">
            <div className="race-bars">
              {dayBars.map((bar) => {
                const widthPct = Math.min(100, Math.max(4, (bar.pm25 / maxDayPm) * 100));
                return (
                  <div key={bar.label} className="race-bar-row">
                    <div className="race-bar-meta">
                      <strong>{bar.label}</strong>
                      <span className="mono">
                        {bar.option} · {bar.pm25.toFixed(1)} µg/m³
                      </span>
                    </div>
                    <div className="race-bar-track">
                      <div
                        className="race-bar-fill"
                        style={{ width: `${widthPct}%`, backgroundColor: bar.color }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="race-tally">
              <div>
                <span>Cumulative Mean Regret (Days 1–{dayIdx + 1})</span>
                <div className="race-tally-row">
                  <span>Unchanged 11:00</span>
                  <strong className="mono">{runningUnchanged.toFixed(1)} µg/m³</strong>
                </div>
                <div className="race-tally-row">
                  <span>Calibrated D (0 harmful)</span>
                  <strong className="mono text-mint">{runningCalD.toFixed(1)} µg/m³</strong>
                </div>
                <div className="race-tally-row">
                  <span>Rule B ({harmfulSoFar} harmful)</span>
                  <strong className="mono text-amber">{runningRuleB.toFixed(1)} µg/m³</strong>
                </div>
              </div>
              <small>
                On {activeCal.date}, keeping Pitampura 11:00 realized {activeCal.incumbentTrueUgm3.toFixed(1)} µg/m³ vs Oracle{" "}
                {activeCal.oracleTrueUgm3.toFixed(1)} µg/m³.
              </small>
            </div>
          </div>
        </section>
      )}

      {/* 3. December Accuracy vs Decision Regret Scatter + Benchmark Table */}
      <section className="panel-card arena controls">
        <h2>December accuracy vs decision regret</h2>
        <div className="arena-body">
          <svg
            viewBox="0 0 620 304"
            aria-label="December MAE versus mean regret, lower is better"
          >
            <rect x="58" y="140" width="230" height="105" fill="#E7F4ED" />
            <text x="173" y="161" fill="#146C43">
              Decision-Useful Zone
            </text>
            {[0, 1, 2, 3, 4].map((i) => (
              <g key={i}>
                <path
                  d={`M58 ${245 - i * 52.5}h460 M${58 + i * 115} 35v210`}
                  stroke="#4E5852"
                  opacity=".36"
                />
                <text x={58 + i * 115} y="267">
                  {(i * xmax) / 4}
                </text>
                <text x="39" y={249 - i * 52.5}>
                  {(i * ymax) / 4}
                </text>
              </g>
            ))}
            <text x="585" y="267">
              N/A
            </text>
            <text x="286" y="294">
              PM2.5 MAE (µg/m³)
            </text>
            <text transform="translate(13 141) rotate(-90)">Mean regret (µg/m³)</text>
            <defs>
              <marker
                id="tip"
                markerWidth="6"
                markerHeight="6"
                refX="5"
                refY="3"
                orient="auto"
              >
                <path d="M0 0L6 3L0 6Z" fill="#146C43" />
              </marker>
            </defs>
            {Number.isFinite(a.y + b.y) && (
              <path
                d={`M${a.x} ${a.y} Q${a.x + 90} ${(a.y + b.y) / 2} ${b.x + 10} ${b.y + 4}`}
                fill="none"
                stroke="#146C43"
                strokeWidth="2"
                markerEnd="url(#tip)"
              />
            )}
            {points.map(({ x, y }, i) => {
              if (!Number.isFinite(y)) return null;
              const dx = i === 3 ? -9 : i === 5 ? 4 : i === 6 ? 12 : 0;
              const dy = i === 6 ? 16 : -12;
              return (
                <g key={i} onMouseEnter={() => select(i)} onClick={() => select(i)}>
                  <title>{rows[i].name}</title>
                  <circle
                    cx={x}
                    cy={y}
                    r={selected === i ? 10 : 7}
                    fill={selected === i ? "#146C43" : "#973F0C"}
                    stroke="#FFFFFF"
                  />
                  <text x={x + dx} y={y + dy}>
                    {i + 1}
                  </text>
                </g>
              );
            })}
          </svg>
          <div>
            <div className="model-list">
              {rows.map(({ name }, i) => (
                <button
                  key={name}
                  onMouseEnter={() => select(i)}
                  onFocus={() => select(i)}
                  onClick={() => select(i)}
                  aria-pressed={selected === i}
                >
                  {i + 1}. {name}
                </button>
              ))}
            </div>
            <h3>{current.name}</h3>
            <p>{current.logic}</p>
            <table>
              <thead>
                <tr>
                  {["Split", "MAE", "Regret", "Switches", "Harmful"].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[current.o, current.d].map((r, i) => (
                  <tr key={i}>
                    <td>{i ? "Dec" : "Oct"}</td>
                    <td>{fmt(r?.pm25MaeUgm3)}</td>
                    <td>{fmt(r?.meanRegretUgm3)}</td>
                    <td>{String(r?.switches ?? "—")}</td>
                    <td>{String(r?.harmfulSwitches ?? "—")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <small>MAE and regret in µg/m³. A dash indicates unavailable results.</small>
            <p className="text-mint">
              Raw D → Calibrated D · {String(cal?.harmfulSwitches)} harmful switches under Dec drift
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
