import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  CompareResponse,
  RevealResponse,
  Snapshot,
  SnapshotIndexItem,
} from "@overcast-xi/shared";
import {
  type EvaluationBundle,
  fetchEvaluation,
  fetchReveal,
  fetchSnapshot,
  fetchSnapshotIndex,
  postCompare,
} from "./api.js";
import { DelhiMap } from "./components/DelhiMap.js";
import { EvidenceDrawer } from "./components/EvidenceDrawer.js";

const DEFAULT_SNAPSHOT_ID = "delhi-2024-12-05-0900ist";
const ALL_SLOTS = [11, 12, 13] as const;

export const App: React.FC = () => {
  const [indexItems, setIndexItems] = useState<SnapshotIndexItem[]>([]);
  const [snapshotId, setSnapshotId] = useState<string>(DEFAULT_SNAPSHOT_ID);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [compare, setCompare] = useState<CompareResponse | null>(null);
  const [reveal, setReveal] = useState<RevealResponse | null>(null);
  const [evaluation, setEvaluation] = useState<EvaluationBundle | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  // Interactive constraints & judge toggles
  const [incumbentGround, setIncumbentGround] = useState<string>("pitampura");
  const [incumbentHour, setIncumbentHour] = useState<number>(11);
  const [allowedGrounds, setAllowedGrounds] = useState<string[]>([
    "pitampura",
    "ashok_vihar_mdcsc",
    "rohini_s14",
  ]);
  const [allowedSlotsByVenue, setAllowedSlotsByVenue] = useState<Record<string, number[]>>({
    pitampura: [11, 12, 13],
    ashok_vihar_mdcsc: [11, 12, 13],
    rohini_s14: [11, 12, 13],
  });
  const [simulateOutage, setSimulateOutage] = useState<boolean>(false);
  const [checkAltRef, setCheckAltRef] = useState<boolean>(false);
  const [accessConfirmed, setAccessConfirmed] = useState<boolean>(false);

  // UI view state
  const [whyOpen, setWhyOpen] = useState<boolean>(false);
  const [evidenceOpen, setEvidenceOpen] = useState<boolean>(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [forcePlot, setForcePlot] = useState<boolean>(false);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
  const [selectedStationId, setSelectedStationId] = useState<string | null>("site_1434");
  const [copiedNote, setCopiedNote] = useState<boolean>(false);

  const reqSeqRef = useRef<number>(0);

  // Initial load: snapshot index + evaluation summary
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [idx, ev] = await Promise.all([fetchSnapshotIndex(), fetchEvaluation()]);
        if (cancelled) return;
        setIndexItems(idx.snapshots);
        setEvaluation(ev);
        const preferred =
          idx.snapshots.find((s) => s.snapshotId === DEFAULT_SNAPSHOT_ID) ??
          idx.snapshots.find((s) => s.splitLabel === "HOLDOUT_DEC" && s.supportedIssue) ??
          idx.snapshots[0];
        if (preferred) setSnapshotId(preferred.snapshotId);
      } catch (err) {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : "Failed to load index");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch snapshot metadata (no truth) whenever snapshotId changes
  useEffect(() => {
    if (!snapshotId) return;
    let cancelled = false;
    setLoading(true);
    setReveal(null);
    setErrorMsg(null);
    fetchSnapshot(snapshotId)
      .then((snap) => {
        if (!cancelled) setSnapshot(snap);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Failed to load snapshot");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [snapshotId]);

  // Run stateless /api/compare whenever constraints or snapshot change (discard obsolete responses)
  const runCompare = useCallback(async () => {
    if (!snapshot) return;
    const seq = ++reqSeqRef.current;
    try {
      const resp = await postCompare({
        snapshotId: snapshot.snapshotId,
        incumbentGround,
        incumbentHour,
        allowedGroundIds: allowedGrounds,
        allowedSlotsByVenue,
        simulatedOfflineIds: simulateOutage ? ["site_1434"] : [],
        checkAlternateReference: checkAltRef,
        accessConfirmed,
        clientRequestId: `ui-${seq}`,
      });
      if (seq === reqSeqRef.current) {
        setCompare(resp);
        setLoading(false);
        setErrorMsg(null);
      }
    } catch (err) {
      if (seq === reqSeqRef.current) {
        setErrorMsg(err instanceof Error ? err.message : "Compare failed");
        setLoading(false);
      }
    }
  }, [
    snapshot,
    incumbentGround,
    incumbentHour,
    allowedGrounds,
    allowedSlotsByVenue,
    simulateOutage,
    checkAltRef,
    accessConfirmed,
  ]);

  useEffect(() => {
    void runCompare();
  }, [runCompare]);

  const handleToggleGround = (venueId: string) => {
    setAllowedGrounds((prev) =>
      prev.includes(venueId) ? prev.filter((id) => id !== venueId) : [...prev, venueId]
    );
  };

  const handleToggleSlot = (venueId: string, hour: number) => {
    setAllowedSlotsByVenue((prev) => {
      const cur = prev[venueId] ?? [...ALL_SLOTS];
      const next = cur.includes(hour) ? cur.filter((h) => h !== hour) : [...cur, hour].sort();
      return { ...prev, [venueId]: next };
    });
  };

  const handleReset = () => {
    setIncumbentGround("pitampura");
    setIncumbentHour(11);
    setAllowedGrounds(["pitampura", "ashok_vihar_mdcsc", "rohini_s14"]);
    setAllowedSlotsByVenue({
      pitampura: [11, 12, 13],
      ashok_vihar_mdcsc: [11, 12, 13],
      rohini_s14: [11, 12, 13],
    });
    setSimulateOutage(false);
    setCheckAltRef(false);
    setAccessConfirmed(false);
    setSelectedStationId("site_1434");
    setReveal(null);
  };

  const handleReveal = async () => {
    if (!snapshot) return;
    try {
      const data = await fetchReveal(snapshot.snapshotId);
      setReveal(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to reveal outcomes");
    }
  };

  const handleCopyNote = async () => {
    if (!compare) return;
    try {
      await navigator.clipboard.writeText(compare.shareNote);
      setCopiedNote(true);
      setTimeout(() => setCopiedNote(false), 1800);
    } catch {
      setCopiedNote(false);
    }
  };

  const selectedOpt = compare?.options.find(
    (o) => o.venueId === compare.action.venueId && o.slotHour === compare.action.slotHour
  );
  const offline = compare?.links.some((l) => l.stationId === "site_1434" && l.simulatedOffline);
  const bannerTone =
    compare?.eligibility === "UNSUPPORTED" || offline
      ? "headline-banner--danger"
      : compare?.recommendationState === "TIE_SHARED_MONITOR" ||
        compare?.recommendationState === "UNSTABLE_REFERENCE_HOLD"
      ? "headline-banner--warn"
      : "";

  const incumbentOpt = compare?.options.find(
    (o) => o.venueId === incumbentGround && o.slotHour === incumbentHour
  );

  // Compute revealed actuals comparison ONLY after user clicked Reveal
  const revealSummary = (() => {
    if (!reveal || !compare) return null;
    const byKey = new Map(reveal.actuals.map((a) => [`${a.stationId}::${a.slotHour}`, a]));
    const chosenActual = byKey.get(`${compare.action.stationId}::${compare.action.slotHour}`);
    const incActual = incumbentOpt
      ? byKey.get(`${incumbentOpt.stationId}::${incumbentOpt.slotHour}`)
      : undefined;

    const eligibleActuals = compare.options
      .filter((o) => o.eligible)
      .map((o) => ({
        opt: o,
        actual: byKey.get(`${o.stationId}::${o.slotHour}`),
      }))
      .filter((x) => x.actual?.valueUgm3 !== null && x.actual?.valueUgm3 !== undefined);

    const bestHindsight = eligibleActuals.sort(
      (a, b) => (a.actual!.valueUgm3 ?? 9999) - (b.actual!.valueUgm3 ?? 9999)
    )[0];

    return { chosenActual, incActual, bestHindsight };
  })();

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-group">
          <h1 className="brand-title">Overcast XI</h1>
          <span className="brand-kicker">Clear Air Window · NW Delhi</span>
          <span className="pill-badge pill-badge--amber">
            {snapshot?.validationMode ?? "REPLAY"} ·{" "}
            {accessConfirmed ? "CONFIRMED WINDOW" : "ASSUMED ACCESS"}
          </span>
        </div>

        <div className="topbar-controls">
          <label htmlFor="date-select" className="sr-only">
            Select morning snapshot date
          </label>
          <select
            id="date-select"
            className="select-input"
            value={snapshotId}
            onChange={(e) => setSnapshotId(e.target.value)}
          >
            {indexItems.map((item) => (
              <option key={item.snapshotId} value={item.snapshotId}>
                {item.dateIst} · 09:00 IST ({item.headlineTag})
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`btn ${reducedMotion ? "btn--active" : ""}`}
            aria-pressed={reducedMotion}
            onClick={() => setReducedMotion((v) => !v)}
          >
            {reducedMotion ? "Motion: off" : "Reduced motion"}
          </button>

          <button type="button" className="btn" aria-haspopup="dialog" disabled={!compare} onClick={() => setEvidenceOpen(true)}>
            Evidence
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="pill-badge pill-badge--danger" role="alert">
          {errorMsg}
        </div>
      )}

      {snapshot && compare ? (
        <>
          <section className={`headline-banner ${bannerTone}`} aria-live="polite">
            <div>
              <div className="headline-meta">
                {snapshot.dateIst} · ISSUE 09:00 IST · CUTOFF {snapshot.modelInputCutoff.slice(11, 16)}{" "}
                IST · REQ <span className="mono">{compare.requestId.slice(0, 12)}</span>
              </div>
              <h2 className="headline-title">{compare.headline}</h2>
              <p className="headline-sub">{compare.reasonSummary}</p>
            </div>
            <div className="headline-actions">
              <button type="button" className="btn btn--primary" onClick={handleCopyNote}>
                {copiedNote ? "Copied practice note" : "Copy practice note"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setWhyOpen((v) => !v)}
                aria-expanded={whyOpen}
                aria-controls={whyOpen ? "why" : undefined}
                onKeyDown={(e) => { if (e.key === "Escape") setWhyOpen(false); }}
              >
                {whyOpen ? "Hide WHY" : "WHY?"}
              </button>
            </div>
          </section>

          {whyOpen && (
            <section id="why" className="card" aria-label="Evidence details for current recommendation">
              <div className="card-label">EVIDENCE AUDIT FOR CURRENT ACTION</div>
              <div className="why-drawer">
                <div>
                  <strong>Selected plan:</strong> {compare.action.venueName} at{" "}
                  {String(compare.action.slotHour).padStart(2, "0")}:00–
                  {String(compare.action.slotHour + 1).padStart(2, "0")}:00 IST
                </div>
                <div>
                  <strong>Reference monitor:</strong> {compare.action.stationName} (
                  {selectedOpt?.distanceKm.toFixed(2) ?? "—"} km straight-line) ·{" "}
                  <strong>Latest obs:</strong>{" "}
                  {selectedOpt?.latestObsValueUgm3 !== null &&
                  selectedOpt?.latestObsValueUgm3 !== undefined
                    ? `${selectedOpt.latestObsValueUgm3.toFixed(1)} µg/m³ (${selectedOpt.latestObsAgeMin} min old, ended ${selectedOpt.latestObsIntervalEnd?.slice(11, 16)} IST)`
                    : "Unavailable"}
                </div>
                <div>
                  <strong>Model estimate ({snapshot.modelVersion}):</strong>{" "}
                  {selectedOpt?.pointEstimate !== null && selectedOpt?.pointEstimate !== undefined
                    ? `${selectedOpt.pointEstimate.toFixed(1)} µg/m³ (80% band: ${selectedOpt.q10?.toFixed(1) ?? "—"}–${selectedOpt.q90?.toFixed(1) ?? "—"})`
                    : "Unsupported"}
                </div>
                <div className="mono" style={{ fontSize: "0.75rem", color: "#c2beb2" }}>
                  Request {compare.requestId.slice(0, 12)} · Reason codes: {compare.statusReasonCodes.join(", ") || "NONE"} | Screen: T=
                  {compare.calibrationThresholdT.toFixed(1)} + {compare.practicalMarginUgm3.toFixed(1)}{" "}
                  µg/m³
                </div>
              </div>
            </section>
          )}

          <main className="main-grid">
            <section className="decision-panel" aria-label="Captain comparison and constraints">
              {/* Planned session & Equal 2-way comparison */}
              <div className="card">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 8,
                  }}
                >
                  <div>
                    <div className="card-label">CURRENT PLAN</div>
                    <div className="choice-value">
                      {incumbentOpt?.venueName.split(",")[0] ?? incumbentGround} ·{" "}
                      {String(incumbentHour).padStart(2, "0")}:00 IST
                    </div>
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.8rem" }}>
                    <input
                      type="checkbox"
                      checked={accessConfirmed}
                      onChange={(e) => setAccessConfirmed(e.target.checked)}
                    />
                    Confirm block access
                  </label>
                </div>

                <div className="choice-pair">
                  <div
                    className={`choice-card ${
                      compare.action.venueId === incumbentGround &&
                      compare.action.slotHour !== incumbentHour
                        ? "choice-card--winner"
                        : ""
                    }`}
                  >
                    <div className="card-label">CHANGE TIME</div>
                    {compare.bestChangeTime ? (
                      <>
                        <div className="choice-value">
                          {String(compare.bestChangeTime.slotHour).padStart(2, "0")}:00 IST
                        </div>
                        <div className="choice-detail">
                          Est. {compare.bestChangeTime.pointEstimate?.toFixed(1) ?? "—"} µg/m³
                          <br />Gain vs {incumbentHour}:00 · {compare.bestChangeTime.estimatedGainVsIncumbent?.toFixed(1) ?? "—"}
                        </div>
                        <div className="choice-detail">
                          {compare.bestChangeTime.stationName.split(",")[0]} ·{" "}
                          {compare.bestChangeTime.distanceKm.toFixed(2)} km
                        </div>
                      </>
                    ) : (
                      <div className="choice-detail">Unavailable under current constraints.</div>
                    )}
                  </div>

                  <div
                    className={`choice-card ${
                      compare.action.venueId !== incumbentGround ? "choice-card--winner" : ""
                    }`}
                  >
                    <div className="card-label">CHANGE GROUND</div>
                    {compare.bestChangeGround ? (
                      <>
                        <div className="choice-value">
                          {compare.bestChangeGround.venueName.split(",")[0]}
                        </div>
                        <div className="choice-detail">
                          {compare.bestChangeGround.sharedMonitorWith.includes(incumbentGround)
                            ? "Shares monitor at this hour (tie)"
                            : `Est. ${compare.bestChangeGround.pointEstimate?.toFixed(1) ?? "—"} µg/m³ · Gain ${compare.bestChangeGround.estimatedGainVsIncumbent?.toFixed(1) ?? "—"}`}
                        </div>
                        <div className="choice-detail">
                          {compare.bestChangeGround.stationName.split(",")[0]} ·{" "}
                          {compare.bestChangeGround.distanceKm.toFixed(2)} km
                        </div>
                      </>
                    ) : (
                      <div className="choice-detail">Unavailable under current constraints.</div>
                    )}
                  </div>
                </div>
              </div>

              {/* Interactive Judge Stress & Sensitivity Controls */}
              <div className="card">
                <div className="card-label">JUDGE CONTROLS & SENSITIVITY</div>
                <div className="judge-controls">
                  <button
                    type="button"
                    className={`btn ${checkAltRef ? "btn--amber" : ""}`}
                    aria-pressed={checkAltRef}
                    onClick={() => setCheckAltRef((v) => !v)}
                  >
                    {checkAltRef ? "Alt station: ON (1420)" : "Check another station"}
                  </button>

                  <button
                    type="button"
                    className={`btn ${simulateOutage ? "outage" : ""}`}
                    aria-pressed={simulateOutage}
                    onClick={() => setSimulateOutage((v) => !v)}
                  >
                    {simulateOutage ? "Wazirpur outage: ON" : "Simulate Wazirpur outage"}
                  </button>

                  <button type="button" className="btn" onClick={handleReset}>
                    Reset
                  </button>

                  <button type="button" className="btn btn--primary" onClick={handleReveal}>
                    Reveal later readings
                  </button>
                </div>

                {compare.alternateReferenceSummary && (
                  <p className="choice-detail" style={{ marginTop: 8, marginBottom: 0 }}>
                    <strong>Sensitivity:</strong> {compare.alternateReferenceSummary.note}
                  </p>
                )}
              </div>

              {/* Separate Hindsight Replay Box (ONLY visible after explicit click) */}
              {reveal && revealSummary && (
                <div className="reveal-box" aria-live="polite">
                  <div className="card-label">REPLAY HINDSIGHT ACTUALS (SEPARATE /reveal ENDPOINT)</div>
                  <div className="choice-detail" style={{ marginBottom: 6 }}>
                    <strong>Current plan ({incumbentOpt?.venueName.split(",")[0]} {incumbentHour}:00):</strong>{" "}
                    {revealSummary.incActual?.valueUgm3 ?? "—"} µg/m³ ·{" "}
                    <strong>Chosen ({compare.action.venueName.split(",")[0]} {compare.action.slotHour}:00):</strong>{" "}
                    {revealSummary.chosenActual?.valueUgm3 ?? "—"} µg/m³
                    {revealSummary.bestHindsight && (
                      <>
                        {" "}
                        · <strong>Best hindsight eligible:</strong>{" "}
                        {revealSummary.bestHindsight.opt.venueName.split(",")[0]}{" "}
                        {revealSummary.bestHindsight.opt.slotHour}:00 (
                        {revealSummary.bestHindsight.actual?.valueUgm3} µg/m³)
                      </>
                    )}
                  </div>
                  <div className="choice-detail" style={{ fontSize: "0.75rem" }}>
                    {reveal.disclaimer}
                  </div>
                </div>
              )}

              {/* Ground x Time Matrix (all in DOM, keyboard accessible) */}
              <div className="card">
                <div className="card-label" style={{ textTransform: "none" }}>
                  AVAILABILITY · Monitor estimates (µg/m³)
                </div>
                <div className="choice-detail">Select a cell to set the plan. Amber underline marks your plan, mint border marks the server action.</div>
                <div style={{ overflowX: "auto" }}>
                  <table className="matrix-table">
                    <thead>
                      <tr>
                        <th>Ground</th>
                        {ALL_SLOTS.map((hr) => (
                          <th key={hr}>{hr}:00</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {snapshot.eligibleGrounds.map((ground) => {
                        const groundEnabled = allowedGrounds.includes(ground.venueId);
                        return (
                          <tr key={ground.venueId}>
                            <td>
                              <label style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
                                <input
                                  type="checkbox"
                                  checked={groundEnabled}
                                  onChange={() => handleToggleGround(ground.venueId)}
                                />
                                <span>
                                  <strong>{ground.name.split(",")[0]}</strong>
                                  <br />
                                  <span className="choice-detail">
                                    {ground.primaryStationName.split(",")[0]} (
                                    {ground.primaryDistanceKm.toFixed(2)} km)
                                  </span>
                                </span>
                              </label>
                            </td>
                            {ALL_SLOTS.map((hr) => {
                              const opt = compare.options.find(
                                (o) => o.venueId === ground.venueId && o.slotHour === hr
                              );
                              const slotAllowed =
                                groundEnabled &&
                                (allowedSlotsByVenue[ground.venueId] ?? [...ALL_SLOTS]).includes(
                                  hr
                                );
                              const isSelected =
                                compare.action.venueId === ground.venueId &&
                                compare.action.slotHour === hr;
                              return (
                                <td key={hr}>
                                  <button
                                    type="button"
                                    aria-label={`${ground.name}, ${hr}:00, ${opt?.pointEstimate?.toFixed(1) ?? "—"} µg/m³, ${opt?.state ?? "Unavailable"}${isSelected ? ", selected action" : ""}`}
                                    aria-disabled={!opt?.eligible}
                                    aria-pressed={ground.venueId === incumbentGround && hr === incumbentHour}
                                    className={`matrix-cell-btn ${
                                      isSelected ? "matrix-cell-btn--selected" : ""
                                    } ${!opt?.eligible || !opt?.supported ? "matrix-cell-btn--disabled" : ""}`}
                                    onClick={() => {
                                      if (opt?.eligible) {
                                        setIncumbentGround(ground.venueId);
                                        setIncumbentHour(hr);
                                      }
                                    }}
                                  >
                                    <span className="mono">
                                      {opt?.pointEstimate !== null &&
                                      opt?.pointEstimate !== undefined
                                        ? `${opt.pointEstimate.toFixed(0)} µg/m³`
                                        : opt?.state ?? "—"}
                                    </span>
                                    <span style={{ fontSize: "0.7rem", color: "#c2beb2" }}>
                                      {opt?.state}
                                    </span>
                                  </button>
                                  <label
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: 4,
                                      fontSize: "0.7rem",
                                      marginTop: 3,
                                    }}
                                  >
                                    <input
                                      type="checkbox"
                                      aria-label={`Allow ${ground.name} at ${hr}:00`}
                                      checked={slotAllowed}
                                      disabled={!groundEnabled}
                                      onChange={() => handleToggleSlot(ground.venueId, hr)}
                                    />
                                    allow
                                  </label>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
            <button className="btn map-toggle" aria-expanded={mapOpen} aria-controls="proxy-map"
              onClick={() => setMapOpen((open) => !open)}>
              {mapOpen ? "Hide" : "Show"} monitor map
            </button>
            <section id="proxy-map" data-open={mapOpen} className="map-panel" aria-label="North-west Delhi station and ground map">
              <div className="map-toolbar">
                <div>
                  <strong>North-west Delhi proxy links</strong>{" "}
                  <span className="choice-detail">
                    (station readings only — not pitch-level air)
                  </span>
                </div>
                <span className="choice-detail">
                  {offline ? "Wazirpur · simulated offline" : "Select Wazirpur to trace shared links or a ground to set your plan."}
                </span>
                <span className="pill-badge">
                  {compare.uniqueStationHours.length} unique station-hours
                </span>
                <button
                  type="button"
                  className={`btn ${forcePlot ? "btn--active" : ""}`}
                  onClick={() => setForcePlot((v) => !v)}
                >
                  {forcePlot ? "Map view" : "Plot view"}
                </button>
              </div>

              <div className="map-canvas-wrap">
                <DelhiMap
                  snapshot={snapshot}
                  compare={compare}
                  selectedStationId={selectedStationId}
                  reducedMotion={reducedMotion}
                  forcePlot={forcePlot}
                  onSelectStation={setSelectedStationId}
                  onSelectVenue={setIncumbentGround}
                />
              </div>

              <div className="map-legend">
                <div className="legend-items">
                  <span>
                    <span className="legend-swatch legend-swatch--station" />
                    CPCB monitor
                  </span>
                  <span>
                    <span className="legend-swatch legend-swatch--ground" />
                    DDA sports complex
                  </span>
                  <span className="line-key">Active link</span>
                  {compare.links.some((l) => l.isAlternateReference) && <span className="line-key alternate">Alternate</span>}
                  {offline && <span className="line-key outage">Wazirpur · simulated offline</span>}
                </div>
                <span>{snapshot.attribution.split("Venue references:")[0]}</span>
              </div>
            </section>

          </main>

          <footer className="morning" aria-label="Morning sequence in IST">
            <span><b>{snapshot.modelInputCutoff.slice(11, 16)}</b>Cutoff</span>
            <span><b>09:00</b>Issue</span>
            <span><b>11:00 / 12:00 / 13:00</b>Practice windows</span>
            <span><b>10:00</b>Recheck</span>
          </footer>

          <EvidenceDrawer
            open={evidenceOpen}
            onClose={() => setEvidenceOpen(false)}
            evaluation={evaluation}
            snapshot={snapshot}
          />
        </>
      ) : (
        <div className="card" aria-busy="true">
          {loading ? "Loading 09:00 IST replay snapshot..." : "Select a valid snapshot."}
        </div>
      )}
    </div>
  );
};
