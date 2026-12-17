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
import { DelhiMap, short } from "./components/DelhiMap.js";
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
  const [allowedSlotsByVenue, setAllowedSlotsByVenue] = useState<
    Record<string, number[]>
  >({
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
  const [reducedMotion, setReducedMotion] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  const [copiedNote, setCopiedNote] = useState<boolean>(false);

  const revealSeq = useRef(0);
  const reqSeqRef = useRef<number>(0);

  // Initial load: snapshot index + evaluation summary
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [idx, ev] = await Promise.all([
          fetchSnapshotIndex(),
          fetchEvaluation().catch(() => null),
        ]);
        if (cancelled) return;
        setIndexItems(idx.snapshots);
        setEvaluation(ev);
        const preferred =
          idx.snapshots.find((s) => s.snapshotId === DEFAULT_SNAPSHOT_ID) ??
          idx.snapshots.find(
            (s) => s.splitLabel === "HOLDOUT_DEC" && s.supportedIssue,
          ) ??
          idx.snapshots[0];
        if (preferred) setSnapshotId(preferred.snapshotId);
      } catch (err) {
        if (!cancelled)
          setErrorMsg(
            err instanceof Error ? err.message : "Failed to load index",
          );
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
    setSnapshot(null);
    setCompare(null);
    reqSeqRef.current++;
    revealSeq.current++;
    setReveal(null);
    setErrorMsg(null);
    fetchSnapshot(snapshotId)
      .then((snap) => {
        if (!cancelled) setSnapshot(snap);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error ? err.message : "Failed to load snapshot",
          );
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

  const handleToggleSlot = (venueId: string, hour: number) => {
    setAllowedSlotsByVenue((prev) => {
      const cur = prev[venueId] ?? [...ALL_SLOTS];
      const next = cur.includes(hour)
        ? cur.filter((h) => h !== hour)
        : [...cur, hour].sort();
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
    revealSeq.current++;
    setReveal(null);
  };

  const [view, mode] = useState("3D"),
    [notice, warn] = useState(""),
    [trace, focusTie] = useState(false),
    [collapsed, collapse] = useState(false),
    [hour, seek] = useState(11);
  const fail = useCallback(() => {
    mode("SVG Plot");
    warn("Map unavailable, showing schematic");
  }, []);
  const [manual, showNote] = useState(false);
  const copyTimer = useRef<number>(0);
  async function copy() {
    try {
      await navigator.clipboard.writeText(compare!.shareNote);
      setCopiedNote(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedNote(false), 1600);
    } catch {
      showNote(true);
    }
  }
  const c = compare,
    s = snapshot;
  if (!s || !c || loading)
    return <main role="status">{errorMsg || "Loading Delhi replay…"}</main>;
  const opt = (id: string, h: number) =>
    c.options.find((o) => o.venueId === id && o.slotHour === h);
  const scale = Math.max(
    1,
    ...c.options.map((o) => o.q90 ?? 0),
    ...(reveal?.actuals.map((o) => o.valueUgm3 ?? 0) ?? []),
  );
  const active = opt(incumbentGround, incumbentHour);
  const options = [c.bestChangeTime, c.bestChangeGround];
  const stress = simulateOutage || checkAltRef || trace;
  const dates = ["5 Dec · Holdout", "26 Dec · Big Drop", "17 Oct · Dev"];
  return (
    <div className={reducedMotion ? "still" : ""}>
      <div className="compact glass">
        <strong>
          OVERCAST XI · Delhi
          <br />
          {c.headline}
        </strong>
        <button onClick={() => collapse(!collapsed)} aria-expanded={!collapsed}>
          {collapsed ? "Show" : "Hide"} map
        </button>
      </div>
      <section className={"scene " + (collapsed ? "closed" : "")}>
        <DelhiMap
          snapshot={s}
          compare={c}
          hour={hour}
          view={view}
          trace={trace}
          reducedMotion={reducedMotion}
          fail={fail}
          select={setIncumbentGround}
        />
        {notice && <small role="status">{notice}</small>}
      </section>
      <div className="hud">
        <header className="topbar glass">
          <strong className="brand">OVERCAST XI · Delhi</strong>
          {["12-05", "12-26", "10-17"].map((date, i) => {
            const item = indexItems.find((x) => x.dateIst.endsWith(date));
            return (
              <button
                key={date}
                disabled={!item}
                aria-pressed={snapshotId === item?.snapshotId}
                onClick={() => item && setSnapshotId(item.snapshotId)}
              >
                {dates[i]}
              </button>
            );
          })}
          <select
            aria-label="Replay date"
            value={snapshotId}
            onChange={(e) => setSnapshotId(e.target.value)}
          >
            {indexItems.map((x) => (
              <option key={x.snapshotId} value={x.snapshotId}>
                {x.dateIst}
              </option>
            ))}
          </select>
          <em title={s.accessSource}>
            REPLAY · {accessConfirmed ? "CONFIRMED" : "ASSUMED"} ACCESS
          </em>
          <button onClick={() => setEvidenceOpen(true)}>Evidence</button>
          <div role="radiogroup" aria-label="Map view">
            {["3D", "2D", "SVG Plot"].map((v) => (
              <label key={v}>
                <input
                  type="radio"
                  name="view"
                  checked={view === v}
                  onChange={() => {
                    mode(v);
                    warn("");
                  }}
                />
                {v}
              </label>
            ))}
          </div>
          <button
            aria-pressed={reducedMotion}
            onClick={() => setReducedMotion(!reducedMotion)}
          >
            Reduced Motion
          </button>
        </header>
        <article className="hero glass">
          <small>
            RECOMMENDATION · ISSUED 09:00
            <br />
            REQ {c.requestId}
          </small>
          {stress && <em>STRESS</em>}
          <h1>{c.headline}</h1>
          <p>{c.reasonSummary}</p>
          {errorMsg && <strong role="alert">{errorMsg}</strong>}
          <div className="pair">
            {options.map((o, i) => {
              const gain = o?.estimatedGainVsIncumbent;
              return (
                <section
                  key={i}
                  className={
                    o &&
                    c.action.venueId === o.venueId &&
                    c.action.slotHour === o.slotHour
                      ? "chosen"
                      : ""
                  }
                >
                  <strong>{i ? "Change Ground" : "Change Time"}</strong>
                  <b>
                    {gain == null
                      ? "—"
                      : (gain > 0 ? "+" : "") + gain.toFixed(1)}
                  </b>
                  {o ? (
                    <>
                      {short(o.venueId)} · {o.slotHour}:00
                      <svg viewBox="0 0 140 20" aria-label={"Median " + o.q50}>
                        <rect
                          width="140"
                          height="4"
                          y="8"
                          rx="2"
                          fill="#ffffff20"
                        />
                        {o.q10 != null && o.q90 != null && o.q50 != null && (
                          <>
                            <rect
                              x={(139 * o.q10) / scale}
                              width={(139 * (o.q90 - o.q10)) / scale}
                              y="6"
                              height="8"
                              fill="#4ee1b266"
                            />
                            <rect
                              x={(138 * o.q50) / scale}
                              y="3"
                              width="2"
                              height="14"
                              fill="ivory"
                            />
                          </>
                        )}
                      </svg>
                      <small>
                        Q10 {o.q10?.toFixed(0) ?? "—"} · Q90{" "}
                        {o.q90?.toFixed(0) ?? "—"}
                      </small>
                    </>
                  ) : (
                    "Unavailable"
                  )}
                </section>
              );
            })}
          </div>
          <p>Estimated gain in PM2.5 (µg/m³) · Higher is better</p>
          <button className="primary" onClick={copy}>
            {copiedNote ? "Copied" : "Copy Note"}
          </button>{" "}
          <button aria-expanded={whyOpen} onClick={() => setWhyOpen(!whyOpen)}>
            WHY? {whyOpen ? "−" : "+"}
          </button>
          {manual && (
            <textarea
              readOnly
              onFocus={(e) => e.target.select()}
              aria-label="Copy note manually"
              value={c.shareNote}
            />
          )}
          {whyOpen && (
            <section>
              <ul>
                <li>
                  {active?.stationName} · {active?.distanceKm.toFixed(2)} km
                </li>
                <li>
                  Latest {active?.latestObsValueUgm3 ?? "—"} µg/m³ ·{" "}
                  {active?.latestObsAgeMin ?? "—"} min old
                </li>
                <li>
                  Calibration T {c.calibrationThresholdT} · margin{" "}
                  {c.practicalMarginUgm3}
                </li>
                <li>
                  {c.statusReasonCodes.join(" · ").replaceAll("_", " ") ||
                    c.recommendationState}
                </li>
              </ul>
              <small>{c.attribution}</small>
            </section>
          )}
          {checkAltRef && <p>{c.alternateReferenceSummary?.note}</p>}
          <hr />
          <button
            onClick={async () => {
              if (reveal) {
                revealSeq.current++;
                setReveal(null);
                return;
              }
              try {
                const seq = ++revealSeq.current;
                const data = await fetchReveal(s.snapshotId);
                if (seq !== revealSeq.current) return;
                setReveal(data);
                console.info({ revealed: true, snapshotId: s.snapshotId });
              } catch {
                setErrorMsg("Later readings unavailable");
              }
            }}
          >
            {reveal ? "Hide" : "Reveal"} Later Readings
          </button>
          {reveal?.snapshotId === s.snapshotId && (
            <>
              <p>
                <b>Estimated</b> / Actual · {short(incumbentGround)}
              </p>
              {ALL_SLOTS.map((h) => {
                const o = opt(incumbentGround, h),
                  a = reveal.actuals.find(
                    (r) => r.stationId === o?.stationId && r.slotHour === h,
                  )?.valueUgm3;
                return (
                  <p key={h}>
                    {h}:00 · {o?.q50 ?? "—"} / {a ?? "—"}
                    {[o?.q50, a].map((v, i) => (
                      <i
                        className="bar"
                        key={i}
                        style={{ width: (100 * (v ?? 0)) / scale + "%" }}
                      />
                    ))}
                  </p>
                );
              })}
              {reveal.disclaimer}
            </>
          )}
        </article>
        <aside className="rail glass">
          <h2>Captain’s pick</h2>
          <p>Choose your starting plan. Use × to exclude.</p>
          <div className="matrix">
            <small>GROUND</small>
            {ALL_SLOTS.map((h) => (
              <small key={h}>{h}:00</small>
            ))}
            {s.eligibleGrounds.map(({ venueId: id }) => (
              <React.Fragment key={id}>
                <small>{short(id)}</small>
                {ALL_SLOTS.map((h) => {
                  const allowed = allowedSlotsByVenue[id]?.includes(h),
                    value = opt(id, h)?.q50;
                  const name = short(id) + " " + h + ":00";
                  return (
                    <div
                      className={
                        "cell " +
                        (incumbentGround === id && incumbentHour === h
                          ? "current"
                          : "")
                      }
                      key={h}
                      style={{
                        background: allowed
                          ? "rgba(78,225,178," +
                            (0.06 + 0.25 * (1 - (value ?? scale) / scale)) +
                            ")"
                          : "#eb6f7520",
                      }}
                    >
                      <button
                        disabled={!allowed}
                        aria-label={
                          name + " estimate " + (value ?? "unavailable")
                        }
                        onClick={() => {
                          setIncumbentGround(id);
                          setIncumbentHour(h);
                          seek(h);
                        }}
                      >
                        {value?.toFixed(0) ?? "—"}
                      </button>
                      <button
                        aria-label={(allowed ? "Exclude " : "Allow ") + name}
                        onClick={() => handleToggleSlot(id, h)}
                      >
                        {allowed ? "×" : "+"}
                      </button>
                    </div>
                  );
                })}
              </React.Fragment>
            ))}
          </div>
          <p>Median PM2.5 · µg/m³ · Lower is better</p>
          <hr />
          <h2>Judge stress tests</h2>
          <button
            aria-pressed={trace}
            onClick={() => {
              focusTie(!trace);
              setSimulateOutage(false);
            }}
          >
            Trace Wazirpur Tie
          </button>
          <button
            aria-pressed={checkAltRef}
            onClick={() => setCheckAltRef(!checkAltRef)}
          >
            Check Alt Station 1420
          </button>
          <button
            className="danger"
            aria-pressed={simulateOutage}
            onClick={() => {
              setSimulateOutage(!simulateOutage);
              focusTie(false);
            }}
          >
            Simulate Outage
          </button>
          <footer>
            <label>
              <input
                type="checkbox"
                checked={accessConfirmed}
                onChange={(e) => setAccessConfirmed(e.target.checked)}
              />{" "}
              Confirm block access
            </label>
            <button
              onClick={() => {
                handleReset();
                focusTie(false);
                seek(11);
              }}
            >
              Reset
            </button>
          </footer>
        </aside>
        <section className="scrubber glass">
          <div className="track">
            <span>
              08:00
              <br />
              Cutoff
            </span>
            <span>
              09:00
              <br />
              Issue
            </span>
            <span>
              10:00
              <br />
              Recheck
            </span>
            {ALL_SLOTS.map((h) => (
              <button
                key={h}
                aria-pressed={h === hour}
                onClick={() => seek(h)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                    const next = Math.max(
                      11,
                      Math.min(13, h + (e.key === "ArrowRight" ? 1 : -1)),
                    );
                    seek(next);
                    e.currentTarget.parentElement
                      ?.querySelectorAll("button")
                      [next - 11].focus();
                  }
                }}
              >
                {h}:00
              </button>
            ))}
          </div>
          <div className="attrib">
            <a href="https://www.openstreetmap.org/copyright">
              © OpenStreetMap
            </a>{" "}
            · <a href="https://openfreemap.org/">OpenFreeMap</a> ·{" "}
            <a href="https://xkdr.org/">XKDR CPCB</a> ·{" "}
            <a href={s.eligibleGrounds[0]?.ddaSourceUrl}>DDA</a> · Approx. 3D
            heights
          </div>
        </section>
      </div>
      <EvidenceDrawer
        open={evidenceOpen}
        evaluation={evaluation}
        snapshot={s}
        onClose={() => setEvidenceOpen(false)}
      />
    </div>
  );
};
