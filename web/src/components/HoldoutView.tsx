import {ModelArenaView} from "./ModelArenaView"
import React, { useState } from "react";
import { Activity, AlertCircle, Calendar, MapPin } from "lucide-react";
import type {
  CompareResponse,
  LiveTelemetryResponse,
  Snapshot,
} from "@overcast-xi/shared";
import type { EvaluationBundle, SpatialTestBundle } from "../api.js";

interface Props {
  reducedMotion: boolean;
  evaluation: EvaluationBundle | null;
  spatial: SpatialTestBundle | null;
  mode: "live" | "replay";
  liveData: LiveTelemetryResponse | null;
  snapshot: Snapshot | null;
  compare: CompareResponse | null;
  tie: boolean;
  outage: boolean;
}

export const HoldoutView: React.FC<Props> = ({
  evaluation,
  spatial,
  reducedMotion,
  mode,
  liveData,
  snapshot,
  compare,
  tie,
  outage,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!evaluation) {
    return (
      <div className="workspace-page">
        <div className="empty-state">Loading sealed 2024 holdout evaluation…</div>
      </div>
    );
  }

  const calDays = evaluation.decemberDailyComparison.selectedCalibrated;
  const ruleBDays = evaluation.decemberDailyComparison.strongestSimple;
  const dec = evaluation.decemberHoldout;

  const rows = calDays.map((d, i) => ({
    date: d.date,
    unchanged: d.unchangedRegretUgm3,
    calD: d.regretUgm3,
    ruleB: ruleBDays[i]?.regretUgm3 ?? d.regretUgm3,
    incumbentTrue: d.incumbentTrueUgm3,
    oracleTrue: d.oracleTrueUgm3,
  }));

  const maxY = Math.max(
    40,
    ...rows.flatMap((r) => [r.unchanged, r.calD, r.ruleB])
  );
  const yStep = Math.ceil(maxY / 4 / 25) * 25;
  const yTop = Math.max(yStep * 4, maxY);

  const plotW = 760;
  const plotH = 260;
  const xPos = (idx: number) =>
    rows.length > 1 ? (idx * plotW) / (rows.length - 1) : plotW / 2;
  const yPos = (val: number) => plotH - (val / yTop) * plotH;

  const buildPath = (vals: number[]) =>
    vals.map((v, i) => `${i === 0 ? "M" : "L"}${xPos(i).toFixed(1)},${yPos(v).toFixed(1)}`).join(" ");

  const activeDay = hoveredIdx != null ? rows[hoveredIdx] : rows[rows.length - 1];

  const methods = [
    ["unchanged", "Unchanged Plan (Pitampura 11:00)"],
    ["A", "Rule A · Persistence"],
    ["B", "Rule B · 21-Day Same-Hour Median"],
    ["C", "Rule C · L + 21-Day Paired Delta"],
    ["R", "Rule R · Ridge (Causal Lags)"],
    ["D_raw", "Model D · XGBoost q50 (Ungated)"],
    ["E_raw", "Model E · Spatial Neighbour Ablation"],
    ["selected_calibrated_margin5", "Selected D + Nov Screen (T + 5)"],
  ];

  const spFull = spatial?.fullYear2024;

  return (
    <div className="workspace-page">
      <ModelArenaView
        evaluation={evaluation}
        reducedMotion={reducedMotion}
        mode={mode}
        liveData={liveData}
        snapshot={snapshot}
        compare={compare}
        tie={tie}
        outage={outage}
      />
      <div className="page-header">
        <div>
          <span className="mono-tag">PRE-REGISTERED TEMPORAL EVALUATION · SPEC {evaluation.specHash.slice(0, 12)}</span>
          <h1 className="page-title">Sealed December 2024 Holdout & Spatial Representativeness</h1>
          <p className="page-subtitle">
            Fit on Jan–Sep → Selected on Oct (23/31) → Refit on Jan–Oct → Calibrated on Nov (28/30) → Run once on Dec (28/31).
          </p>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Calibrated D (Dec Mean Regret)</div>
          <div className="kpi-val">
            {Number(dec.selected_calibrated_margin5?.meanRegretUgm3 ?? 66.286).toFixed(1)}{" "}
            <span className="kpi-unit">µg/m³</span>
          </div>
          <div className="kpi-sub">
            0/28 switches · 0 harmful · Nov T = {evaluation.novemberCalibration.thresholdT} µg/m³
          </div>
        </div>

        <div className="kpi-card kpi-card--amber">
          <div className="kpi-label">Rule B Post-Hoc (Dec Mean Regret)</div>
          <div className="kpi-val">
            {Number(dec.B?.meanRegretUgm3 ?? 2.625).toFixed(1)}{" "}
            <span className="kpi-unit">µg/m³</span>
          </div>
          <div className="kpi-sub">
            28 switches · 1 harmful · MAE {Number(dec.B?.pm25MaeUgm3 ?? 134.185).toFixed(1)} µg/m³
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">80% Band Coverage (Oct → Dec)</div>
          <div className="kpi-val">
            90.2% → {Number(dec.D_raw?.empirical80CoveragePct ?? 58.04).toFixed(1)}%
          </div>
          <div className="kpi-sub">
            Distribution drift broke exchangeability; calibration screen held back
          </div>
        </div>

        <div className="kpi-card kpi-card--mint">
          <div className="kpi-label">Spatial Proxy Agreement (2024)</div>
          <div className="kpi-val">{spFull ? `${spFull.preferredHourAgreementPct}%` : "75.4%"}</div>
          <div className="kpi-sub">
            Wazirpur → Ashok Vihar ({spFull?.separationKm ?? 1.66} km) · {spFull?.matchedTriadDays ?? 338}/366 triads
          </div>
        </div>
      </div>

      {/* Main 2-col Analytical Grid */}
      <div className="analytics-grid">
        {/* Paired Daily Regret Chart */}
        <section className="panel-card">
          <div className="panel-card-hdr">
            <div>
              <h2>Paired Daily Decision Regret (28 Scorable December Mornings)</h2>
              <p>Lower is better. Regret = chosen monitor-hour actual minus oracle minimum among eligible slots.</p>
            </div>
            {activeDay && (
              <div className="chart-readout">
                <span className="mono">{activeDay.date}</span>
                <span className="text-ivory">Unchanged: {activeDay.unchanged.toFixed(1)}</span>
                <span className="text-mint">Cal D: {activeDay.calD.toFixed(1)}</span>
                <span className="text-amber">Rule B: {activeDay.ruleB.toFixed(1)}</span>
              </div>
            )}
          </div>

          <svg viewBox="0 0 840 330" className="regret-chart" role="img" aria-label="Paired daily decision regret chart for December 2024">
            <g transform="translate(52, 18)">
              {[0, yStep, yStep * 2, yStep * 3, yTop].map((tick) => {
                const y = yPos(tick);
                return (
                  <g key={tick}>
                    <line x1={0} y1={y} x2={plotW} y2={y} stroke="rgba(17,22,20,0.08)" />
                    <text
                      x={-10}
                      y={y + 4}
                      textAnchor="end"
                      fill="#4E5852"
                      fontSize={11}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {tick}
                    </text>
                  </g>
                );
              })}

              {/* Vertical pairing range lines */}
              {rows.map((r, i) => {
                const x = xPos(i);
                const yMin = yPos(Math.max(r.unchanged, r.calD, r.ruleB));
                const yMax = yPos(Math.min(r.unchanged, r.calD, r.ruleB));
                return (
                  <line
                    key={r.date}
                    x1={x}
                    y1={yMin}
                    x2={x}
                    y2={yMax}
                    stroke="rgba(17,22,20,0.12)"
                    strokeWidth={1}
                  />
                );
              })}

              {/* Series paths */}
              <path
                d={buildPath(rows.map((r) => r.unchanged))}
                fill="none"
                stroke="#4E5852"
                strokeWidth={1.75}
                strokeDasharray="4 4"
              />
              <path
                d={buildPath(rows.map((r) => r.calD))}
                fill="none"
                stroke="#146C43"
                strokeWidth={2.5}
              />
              <path
                d={buildPath(rows.map((r) => r.ruleB))}
                fill="none"
                stroke="#973F0C"
                strokeWidth={2}
              />

              {/* Interactive day columns & dots */}
              {rows.map((r, i) => {
                const x = xPos(i);
                const isHov = hoveredIdx === i;
                return (
                  <g
                    key={r.date}
                    tabIndex={0}
                    role="button"
                    aria-label={`${r.date}: Unchanged ${r.unchanged} µg/m³, Rule B ${r.ruleB} µg/m³`}
                    onMouseEnter={() => setHoveredIdx(i)}
                    onFocus={() => setHoveredIdx(i)}
                    style={{ cursor: "pointer" }}
                  >
                    <rect
                      x={x - plotW / (rows.length * 2)}
                      y={0}
                      width={plotW / rows.length}
                      height={plotH}
                      fill={isHov ? "rgba(17,22,20,0.06)" : "transparent"}
                    />
                    <circle cx={x} cy={yPos(r.calD)} r={isHov ? 5 : 3} fill="#146C43" />
                    <circle cx={x} cy={yPos(r.ruleB)} r={isHov ? 5 : 3} fill="#973F0C" />
                    {i % 5 === 0 && (
                      <text
                        x={x}
                        y={plotH + 22}
                        textAnchor="middle"
                        fill="#4E5852"
                        fontSize={11}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {r.date.slice(5)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>

            {/* Legend */}
            <g transform="translate(52, 316)">
              <line x1={0} y1={-4} x2={18} y2={-4} stroke="#4E5852" strokeWidth={2} strokeDasharray="4 4" />
              <text x={24} y={0} fill="#4E5852" fontSize={11}>Unchanged (66.3)</text>
              <line x1={160} y1={-4} x2={178} y2={-4} stroke="#146C43" strokeWidth={2.5} />
              <text x={184} y={0} fill="#111614" fontSize={11}>Calibrated D (66.3, 0 switches)</text>
              <line x1={405} y1={-4} x2={423} y2={-4} stroke="#973F0C" strokeWidth={2} />
              <text x={429} y={0} fill="#973F0C" fontSize={11}>Post-hoc Rule B (2.6, 1 harmful)</text>
            </g>
          </svg>
        </section>

        {/* Spatial & Sensitivity Side Column */}
        <section className="panel-card">
          <div className="panel-card-hdr">
            <div>
              <h2><MapPin size={15} /> Spatial Proxy Representativeness</h2>
              <p>Can Wazirpur (site_1434) stand in for Ashok Vihar (site_1420) 1.66 km away?</p>
            </div>
          </div>

          <div className="spatial-metrics">
            <div className="spatial-stat">
              <span>2024 Matched Triads</span>
              <strong className="mono">{spFull?.matchedTriadDays ?? 338} / 366 days</strong>
            </div>
            <div className="spatial-stat">
              <span>Preferred Hour Agreement</span>
              <strong className="mono">{spFull?.preferredHourAgreementPct ?? 75.44}%</strong>
            </div>
            <div className="spatial-stat">
              <span>Median Abs Difference</span>
              <strong className="mono">{spFull?.medianAbsDiffUgm3 ?? 13.75} µg/m³</strong>
            </div>
            <div className="spatial-stat">
              <span>90th-Pct Abs Difference</span>
              <strong className="mono">{spFull?.p90AbsDiffUgm3 ?? 43.53} µg/m³</strong>
            </div>
            <div className="spatial-stat">
              <span>Mean Realised Regret on Hidden Site</span>
              <strong className="mono">{spFull?.meanRealisedRegretOnHiddenUgm3 ?? 1.82} µg/m³</strong>
            </div>
          </div>

          <div className="panel-subblock">
            <h3><Calendar size={14} /> Operational DDA Mask & Delay Sensitivity</h3>
            <p className="text-muted">
              Applying published DDA Monday/Wednesday exclusions leaves{" "}
              <strong>{String(evaluation.operationalMaskSummary?.scorablePitampuraOpenDays ?? 23)}/31</strong>{" "}
              scorable Pitampura open days ({String(evaluation.operationalMaskSummary?.scorableAllThreeOpenDays ?? 19)}/31 with all three complexes open).
              Across 0m / 60m / 120m simulated publication delays, calibrated D held 0 harmful switches (66.3 µg/m³ regret; MAE 65.3 → 64.7 → 64.0 µg/m³).
            </p>
          </div>

          <div className="inline-alert inline-alert--warn">
            <AlertCircle size={15} />
            <span>
              <strong>Key Scientific Finding:</strong> Level-accurate ML (D_raw MAE 64.7) can still make worse timing switches (regret 30.3, 5 harmful) than a simple 21-day diurnal median (Rule B regret 2.6, MAE 134.2).
            </span>
          </div>
        </section>
      </div>

      {/* Full Holdout Method Comparison Table */}
      <section className="panel-card">
        <div className="panel-card-hdr">
          <div>
            <h2><Activity size={15} /> Complete December 2024 Holdout Benchmark (Common Scorable Days)</h2>
            <p>All methods evaluated on identical 28/31 mornings (3 days dropped for missing future truth).</p>
          </div>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Policy / Method</th>
                <th>Scorable</th>
                <th>Switches</th>
                <th>Harmful</th>
                <th>Missed Useful</th>
                <th>Mean Regret (µg/m³)</th>
                <th>PM2.5 MAE (µg/m³)</th>
                <th>80% Coverage</th>
              </tr>
            </thead>
            <tbody>
              {methods.map(([key, label]) => {
                const row = dec[key];
                if (!row) return null;
                return (
                  <tr key={key}>
                    <td><strong>{label}</strong></td>
                    <td className="mono">{String(row.scorableDays)}/{String(row.expectedDays)}</td>
                    <td className="mono">{String(row.switches)}</td>
                    <td className="mono">{String(row.harmfulSwitches)}</td>
                    <td className="mono">{String(row.missedUsefulChanges)}</td>
                    <td className="mono">{row.meanRegretUgm3 != null ? Number(row.meanRegretUgm3).toFixed(1) : "—"}</td>
                    <td className="mono">{row.pm25MaeUgm3 != null ? Number(row.pm25MaeUgm3).toFixed(1) : "—"}</td>
                    <td className="mono">{row.empirical80CoveragePct != null ? `${Number(row.empirical80CoveragePct).toFixed(1)}%` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
