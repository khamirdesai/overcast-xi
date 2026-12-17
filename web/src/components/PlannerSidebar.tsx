import {ModeStrip} from './ModeStrip'
import type {Planner} from '../usePlanner'
import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  GitBranch,
  Info,
  Radio,
  RotateCcw,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import type {
  CompareResponse,
  RevealResponse,
  Snapshot,
} from "@overcast-xi/shared";

const ALL_SLOTS = [11, 12, 13] as const;

export function shortGroundName(venueId: string): string {
  if (venueId === "pitampura") return "Pitampura";
  if (venueId === "rohini_s14") return "Rohini S14";
  if (venueId === "ashok_vihar_mdcsc") return "Ashok Vihar";
  return venueId;
}

interface Props {
  dispatch:()=>void; coach:()=>void;
 planner:Planner; activeHour:number;
  snapshot: Snapshot;
  compare: CompareResponse;
  cacheStatus: string;
  handlerMs: string;
  reveal: RevealResponse | null;
  incumbentGround: string;
  incumbentHour: number;
  allowedSlotsByVenue: Record<string, number[]>;
  accessConfirmed: boolean;
  traceTie: boolean;
  checkAltRef: boolean;
  simulateOutage: boolean;
  errorMsg: string | null;
  onSelectPlan: (venueId: string, hour: number) => void;
  onToggleSlot: (venueId: string, hour: number) => void;
  onToggleAccessConfirmed: (val: boolean) => void;
  onToggleTraceTie: () => void;
  onToggleAltRef: () => void;
  onToggleOutage: () => void;
  onReset: () => void;
  onToggleReveal: () => void;
}

export const PlannerSidebar: React.FC<Props> = ({
  dispatch,coach,planner,activeHour,snapshot,
  compare,
  cacheStatus,
  handlerMs,
  reveal,
  incumbentGround,
  incumbentHour,
  allowedSlotsByVenue,
  accessConfirmed,
  traceTie,
  checkAltRef,
  simulateOutage,
  errorMsg,
  onSelectPlan,
  onToggleSlot,
  onToggleAccessConfirmed,
  onToggleTraceTie,
  onToggleAltRef,
  onToggleOutage,
  onReset,
  onToggleReveal,
}) => {
  const [whyOpen, setWhyOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showNoteFallback, setShowNoteFallback] = useState(false);

  const opt = (venueId: string, hour: number) =>
    compare.options.find((o) => o.venueId === venueId && o.slotHour === hour);

  const activeOpt = opt(incumbentGround, incumbentHour);
  const scaleMax = Math.max(
    60,
    ...compare.options.map((o) => o.q90 ?? 0),
    ...(reveal?.actuals.map((a) => a.valueUgm3 ?? 0) ?? [])
  );

  const isStress = simulateOutage || checkAltRef || traceTie;
  const isDanger = compare.eligibility === "UNSUPPORTED" || simulateOutage;
  const isWarn =
    compare.recommendationState === "TIE_SHARED_MONITOR" ||
    compare.recommendationState === "UNSTABLE_REFERENCE_HOLD";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(compare.shareNote);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setShowNoteFallback((v) => !v);
    }
  };

  return (
    <aside className="planner-sidebar" aria-label="Practice decision planner">
      <ModeStrip dispatch={dispatch} coach={coach} planner={planner} hour={activeHour} pick={onSelectPlan}/>
{planner.dataMode==="replay"&&<>
      <section
        className={`sidebar-section verdict-block ${
          isDanger ? "verdict-block--danger" : isWarn ? "verdict-block--warn" : ""
        }`}
      >
        <div className="verdict-meta">
          <span className="mono-tag">
            {snapshot.dateIst} · 09:00 IST · CUTOFF {snapshot.modelInputCutoff.slice(11, 16)}
          </span>
          <span className="trace-chip" title="Live Compare Lambda request trace & LRU cache status">
            {cacheStatus} · {handlerMs}ms
          </span>
        </div>

        <h1 className="verdict-headline">{compare.headline}</h1>
        <p className="verdict-summary">{compare.reasonSummary}</p>

        {errorMsg && (
          <div className="inline-alert inline-alert--danger" role="alert">
            <AlertTriangle size={14} />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="verdict-actions">
          <button type="button" className="btn btn--primary" onClick={handleCopy}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{copied ? "Copied brief" : "Copy Captain's Brief"}</span>
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            aria-expanded={whyOpen}
            onClick={() => setWhyOpen((v) => !v)}
          >
            <Info size={14} />
            <span>Evidence</span>
            {whyOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          <button className="btn btn--ghost" onClick={dispatch}>Dispatch</button>
          <button className="btn btn--ghost" onClick={coach}>Ask Coach</button>
        </div>

        {showNoteFallback && (
          <textarea
            className="note-fallback"
            readOnly
            value={compare.shareNote}
            onFocus={(e) => e.target.select()}
            aria-label="Captain shareable note"
          />
        )}

        {whyOpen && (
          <div className="audit-drawer">
            <div className="audit-row">
              <span>Reference monitor</span>
              <strong>
                {activeOpt?.stationName ?? "—"} ({activeOpt?.distanceKm.toFixed(2) ?? "—"} km)
              </strong>
            </div>
            <div className="audit-row">
              <span>Latest observation</span>
              <strong className="mono">
                {activeOpt?.latestObsValueUgm3 != null
                  ? `${activeOpt.latestObsValueUgm3.toFixed(1)} µg/m³ · ${activeOpt.latestObsAgeMin}m old`
                  : "Unavailable"}
              </strong>
            </div>
            <div className="audit-row">
              <span>Calibration bar</span>
              <strong className="mono">
                T = {compare.calibrationThresholdT.toFixed(1)} + {compare.practicalMarginUgm3.toFixed(1)}{" "}
                µg/m³
              </strong>
            </div>
            <div className="audit-row">
              <span>Request ID</span>
              <strong className="mono">{compare.requestId.slice(0, 14)}</strong>
            </div>
            <div className="audit-tags">
              {compare.statusReasonCodes.map((rc) => (
                <span key={rc} className="micro-tag">
                  {rc.replaceAll("_", " ")}
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 2. Shift Hour vs Switch Ground */}
      <section className="sidebar-section">
        <div className="section-header">
          <span className="section-title">Single-Change Comparison</span>
          <span className="section-hint">Lower PM2.5 = positive gain</span>
        </div>

        <div className="option-pair">
          {[
            { label: "Shift Hour", item: compare.bestChangeTime },
            { label: "Switch Ground", item: compare.bestChangeGround },
          ].map(({ label, item }) => {
            const isChosen =
              item != null &&
              compare.action.venueId === item.venueId &&
              compare.action.slotHour === item.slotHour;
            const gain = item?.estimatedGainVsIncumbent;
            return (
              <div
                key={label}
                className={`option-card ${isChosen ? "option-card--selected" : ""}`}
              >
                <div className="option-card-top">
                  <span className="option-label">{label}</span>
                  <span
                    className={`option-delta ${
                      gain != null && gain > 0
                        ? "option-delta--pos"
                        : gain != null && gain < 0
                        ? "option-delta--neg"
                        : ""
                    }`}
                  >
                    {gain == null ? "—" : `${gain > 0 ? "+" : ""}${gain.toFixed(1)}`}
                  </span>
                </div>

                {item ? (
                  <>
                    <div className="option-target">
                      {shortGroundName(item.venueId)} · {String(item.slotHour).padStart(2, "0")}:00
                    </div>
                    <div className="range-bar-wrap" aria-label={`Median ${item.q50 ?? "unavailable"}`}>
                      <svg viewBox="0 0 140 16" className="range-svg">
                        <rect x={0} y={6} width={140} height={4} rx={2} fill="rgba(255,255,255,0.1)" />
                        {item.q10 != null && item.q90 != null && item.q50 != null && (
                          <>
                            <rect
                              x={(136 * item.q10) / scaleMax}
                              y={4}
                              width={Math.max(4, (136 * (item.q90 - item.q10)) / scaleMax)}
                              height={8}
                              rx={2}
                              fill="rgba(52, 211, 153, 0.36)"
                            />
                            <rect
                              x={(136 * item.q50) / scaleMax}
                              y={2}
                              width={2.5}
                              height={12}
                              rx={1}
                              fill="#F2EFE9"
                            />
                          </>
                        )}
                      </svg>
                    </div>
                    <div className="option-sub">
                      {item.sharedMonitorWith.includes(incumbentGround)
                        ? "Shares monitor (tie)"
                        : `Est ${item.q50?.toFixed(0) ?? "—"} · ${item.q10?.toFixed(0) ?? "—"}–${
                            item.q90?.toFixed(0) ?? "—"
                          } µg/m³`}
                    </div>
                  </>
                ) : (
                  <div className="option-sub">Unavailable under current mask</div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Practice Windows 3x3 Schedule */}
      <section className="sidebar-section">
        <div className="section-header">
          <span className="section-title">Practice Windows (µg/m³)</span>
          <label className="access-toggle">
            <input
              type="checkbox"
              checked={accessConfirmed}
              onChange={(e) => onToggleAccessConfirmed(e.target.checked)}
            />
            <ShieldCheck size={13} />
            <span>Confirm block</span>
          </label>
        </div>

        <div className="schedule-grid" role="group" aria-label="Ground and slot availability grid">
          <div className="schedule-corner">Complex</div>
          {ALL_SLOTS.map((hr) => (
            <div key={hr} className="schedule-col-hdr">
              {hr}:00
            </div>
          ))}

          {snapshot.eligibleGrounds.map((ground) => (
            <React.Fragment key={ground.venueId}>
              <div className="schedule-row-hdr" title={ground.publishedWindowNote}>
                <span className="ground-name">{shortGroundName(ground.venueId)}</span>
                <span className="ground-dist">
                  {ground.primaryDistanceKm.toFixed(2)} km
                </span>
              </div>
              {ALL_SLOTS.map((hr) => {
                const cell = opt(ground.venueId, hr);
                const allowed = allowedSlotsByVenue[ground.venueId]?.includes(hr) ?? true;
                const isPlan = incumbentGround === ground.venueId && incumbentHour === hr;
                const isAction =
                  compare.action.venueId === ground.venueId && compare.action.slotHour === hr;

                return (
                  <div
                    key={hr}
                    className={`schedule-cell ${isPlan ? "schedule-cell--plan" : ""} ${
                      isAction ? "schedule-cell--action" : ""
                    } ${!allowed ? "schedule-cell--excluded" : ""}`}
                  >
                    <button
                      type="button"
                      className="cell-pick-btn"
                      disabled={!allowed}
                      aria-pressed={isPlan}
                      aria-label={`${shortGroundName(ground.venueId)} ${hr}:00 estimate ${
                        cell?.q50?.toFixed(0) ?? "unavailable"
                      }`}
                      onClick={() => onSelectPlan(ground.venueId, hr)}
                    >
                      <span className="cell-val">
                        {cell?.pointEstimate != null ? cell.pointEstimate.toFixed(0) : "—"}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="cell-mask-btn"
                      aria-label={`${allowed ? "Exclude" : "Restore"} ${shortGroundName(
                        ground.venueId
                      )} at ${hr}:00`}
                      onClick={() => onToggleSlot(ground.venueId, hr)}
                    >
                      {allowed ? "×" : "+"}
                    </button>
                  </div>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      </section>

      {/* 4. What-If Sensitivity & Outage Checks */}
      <section className="sidebar-section">
        <div className="section-header">
          <span className="section-title">What-If & Sensor Checks</span>
          {isStress && (
            <button type="button" className="reset-link" onClick={onReset}>
              <RotateCcw size={12} />
              <span>Reset</span>
            </button>
          )}
        </div>

        <div className="scenario-list">
          <button
            type="button"
            className={`scenario-btn ${traceTie ? "scenario-btn--active" : ""}`}
            aria-pressed={traceTie}
            onClick={onToggleTraceTie}
          >
            <GitBranch size={15} />
            <span className="scenario-text">
              <strong>Trace Shared Monitor (Wazirpur)</strong>
              <small>Fly to Wazirpur & highlight both linked grounds</small>
            </span>
          </button>

          <button
            type="button"
            className={`scenario-btn ${checkAltRef ? "scenario-btn--amber" : ""}`}
            aria-pressed={checkAltRef}
            onClick={onToggleAltRef}
          >
            <Radio size={15} />
            <span className="scenario-text">
              <strong>Compare Ashok Vihar Sensor (site_1420)</strong>
              <small>Test 1.93 km runner-up for ranking stability</small>
            </span>
          </button>

          <button
            type="button"
            className={`scenario-btn ${simulateOutage ? "scenario-btn--danger" : ""}`}
            aria-pressed={simulateOutage}
            onClick={onToggleOutage}
          >
            <WifiOff size={15} />
            <span className="scenario-text">
              <strong>Simulate Wazirpur Outage</strong>
              <small>Drop shared monitor & verify honest fallback</small>
            </span>
          </button>
        </div>

        {checkAltRef && compare.alternateReferenceSummary && (
          <div className="inline-alert inline-alert--warn">
            <AlertTriangle size={14} />
            <span>{compare.alternateReferenceSummary.note}</span>
          </div>
        )}
      </section>

      {/* 5. Separate Click-Only Reveal Later Readings */}
      <section className="sidebar-section">
        <button
          type="button"
          className="btn btn--reveal"
          onClick={onToggleReveal}
        >
          <Eye size={14} />
          <span>{reveal ? "Hide Later Readings" : "Reveal Later Readings (Replay)"}</span>
        </button>

        {reveal && reveal.snapshotId === snapshot.snapshotId && (
          <div className="reveal-panel">
            <div className="reveal-hdr">
              <span>Forecast vs Measured · {shortGroundName(incumbentGround)}</span>
              <span className="mono-tag">/api/reveal</span>
            </div>
            {ALL_SLOTS.map((hr) => {
              const cOpt = opt(incumbentGround, hr);
              const actual = reveal.actuals.find(
                (a) => a.stationId === cOpt?.stationId && a.slotHour === hr
              )?.valueUgm3;
              const est = cOpt?.pointEstimate ?? null;
              const diff = est != null && actual != null ? actual - est : null;
              return (
                <div key={hr} className="reveal-row">
                  <div className="reveal-row-top">
                    <span className="mono">{hr}:00 IST</span>
                    <span className="mono">
                      Est {est?.toFixed(0) ?? "—"} / Meas {actual?.toFixed(0) ?? "—"}{" "}
                      {diff != null && (
                        <span className={Math.abs(diff) > 35 ? "text-amber" : "text-muted"}>
                          ({diff > 0 ? "+" : ""}
                          {diff.toFixed(0)})
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="reveal-bars">
                    <div
                      className="reveal-bar reveal-bar--est"
                      style={{ width: `${Math.min(100, ((est ?? 0) / scaleMax) * 100)}%` }}
                    />
                    <div
                      className="reveal-bar reveal-bar--actual"
                      style={{ width: `${Math.min(100, ((actual ?? 0) / scaleMax) * 100)}%` }}
                    />
                  </div>
                </div>
              );
            })}
            <p className="reveal-disclaimer">{reveal.disclaimer}</p>
          </div>
        )}
      </section>
    </>}</aside>
  );
};
