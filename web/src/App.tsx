import {useCaptain} from './useCaptain'
import {CaptainDrawer} from './components/CaptainDrawer'
import {CoachDrawer} from './components/CoachDrawer'
import {JudgeTourBar} from './components/JudgeTourBar'
import {CAMPUS_ORIGINS} from './data/delhiRoutes'
import {recommendation} from './recommendation'
import {usePlanner} from './usePlanner'
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Activity, BarChart3, Calendar, Compass, Server, Sparkles } from "lucide-react";
import type {
  CompareResponse,
  RevealResponse,
  Snapshot,
  SnapshotIndexItem,
  SystemTelemetry,
} from "@overcast-xi/shared";
import {
  type EvaluationBundle,
  fetchEvaluation,
  fetchReveal,
  fetchSnapshot,
  fetchSnapshotIndex,
  fetchSpatialTest,
  fetchSystemTelemetry,
  postCompare,
  type SpatialTestBundle,
} from "./api.js";
import { DelhiMap, type MapMode } from "./components/DelhiMap.js";
import { HoldoutView } from "./components/HoldoutView.js";
import { PlannerSidebar } from "./components/PlannerSidebar.js";
import { SystemView } from "./components/SystemView.js";

const DEFAULT_SNAPSHOT_ID = "delhi-2024-12-05-0900ist";
const ALL_SLOTS = [11, 12, 13] as const;

type WorkspaceTab = "planner" | "holdout" | "system";

export const App: React.FC = () => {
  const planner=usePlanner()
  const live=planner.dataMode==="live"
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("planner");
  const [indexItems, setIndexItems] = useState<SnapshotIndexItem[]>([]);
  const [snapshotId, setSnapshotId] = useState<string>(DEFAULT_SNAPSHOT_ID);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [compare, setCompare] = useState<CompareResponse | null>(null);
  const [cacheStatus, setCacheStatus] = useState<string>("MISS");
  const [handlerMs, setHandlerMs] = useState<string>("—");
  const [reveal, setReveal] = useState<RevealResponse | null>(null);
  const [evaluation, setEvaluation] = useState<EvaluationBundle | null>(null);
  const [spatial, setSpatial] = useState<SpatialTestBundle | null>(null);
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  // Interactive decision constraints & what-if scenarios
  const [incumbentGround, setIncumbentGround] = useState<string>("pitampura");
  const [incumbentHour, setIncumbentHour] = useState<number>(11);
  const [allowedGrounds] = useState<string[]>([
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
  const [traceTie, setTraceTie] = useState<boolean>(false);

  // Map & motion state
  const [mapMode, setMapMode] = useState<MapMode>("3D");
  const [activeHour, setActiveHour] = useState<number>(11);
  const [mobileMapOpen, setMobileMapOpen] = useState<boolean>(true);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );

  const reqSeqRef = useRef<number>(0);
  const revealSeqRef = useRef<number>(0);

  const refreshTelemetry = useCallback(() => {
    fetchSystemTelemetry()
      .then(setTelemetry)
      .catch(() => null);
  }, []);

  // Initial load: snapshot index, evaluation summary, spatial test, and telemetry
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchSnapshotIndex(),
      fetchEvaluation().catch(() => null),
      fetchSpatialTest().catch(() => null),
      fetchSystemTelemetry().catch(() => null),
    ])
      .then(([idx, ev, sp, tel]) => {
        if (cancelled) return;
        setIndexItems(idx.snapshots);
        setEvaluation(ev);
        setSpatial(sp);
        setTelemetry(tel);
        const preferred =
          idx.snapshots.find((s) => s.snapshotId === DEFAULT_SNAPSHOT_ID) ??
          idx.snapshots.find((s) => s.splitLabel === "HOLDOUT_DEC" && s.supportedIssue) ??
          idx.snapshots[0];
        if (preferred) setSnapshotId(preferred.snapshotId);
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : "Failed to load index");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load snapshot (causal inputs only — zero truth)
  useEffect(() => {
    if (!snapshotId) return;
    let cancelled = false;
    setLoading(true);
    revealSeqRef.current++;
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

  // Run stateless /api/compare with obsolete request-ID discarding
  const runCompare = useCallback(async () => {
    if (!snapshot) return;
    const seq = ++reqSeqRef.current;
    try {
      const effectiveGrounds = allowedGrounds.filter(
        (gid) => (allowedSlotsByVenue[gid]?.length ?? 0) > 0
      );
      const res = await postCompare({
        snapshotId: snapshot.snapshotId,
        incumbentGround,
        incumbentHour,
        allowedGroundIds: effectiveGrounds.length > 0 ? effectiveGrounds : [incumbentGround],
        allowedSlotsByVenue,
        simulatedOfflineIds: simulateOutage ? ["site_1434"] : [],
        checkAlternateReference: checkAltRef,
        accessConfirmed,
        clientRequestId: `ui-${seq}`,
      });
      if (seq === reqSeqRef.current) {
        setCompare(res.data);
        setCacheStatus(res.cacheStatus);
        setHandlerMs(res.handlerMs);
        setLoading(false);
        setErrorMsg(null);
        refreshTelemetry();
      }
    } catch (err) {
      if (seq === reqSeqRef.current) {
        setErrorMsg(err instanceof Error ? err.message : "Comparison request failed");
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
    refreshTelemetry,
  ]);

  useEffect(() => {
    void runCompare();
  }, [runCompare]);

  useEffect(() => {
    if (activeTab === "system") {
      refreshTelemetry();
    }
  }, [activeTab, refreshTelemetry]);

  const handleToggleSlot = (venueId: string, hour: number) => {
    setAllowedSlotsByVenue((prev) => {
      const cur = prev[venueId] ?? [...ALL_SLOTS];
      const next = cur.includes(hour) ? cur.filter((h) => h !== hour) : [...cur, hour].sort();
      return { ...prev, [venueId]: next };
    });
  };

  const handleReset = () => {
    planner.select("pitampura");
    setIncumbentGround("pitampura");
    setIncumbentHour(11);
    setActiveHour(11);
    setAllowedSlotsByVenue({
      pitampura: [11, 12, 13],
      ashok_vihar_mdcsc: [11, 12, 13],
      rohini_s14: [11, 12, 13],
    });
    setSimulateOutage(false);
    setCheckAltRef(false);
    setAccessConfirmed(false);
    setTraceTie(false);
    revealSeqRef.current++;
    setReveal(null);
  };

  const handleToggleReveal = async () => {
    if (!snapshot) return;
    if (reveal) {
      revealSeqRef.current++;
      setReveal(null);
      return;
    }
    const seq = ++revealSeqRef.current;
    try {
      const data = await fetchReveal(snapshot.snapshotId);
      if (seq === revealSeqRef.current) {
        setReveal(data);
      }
    } catch {
      if(seq===revealSeqRef.current)setErrorMsg("Later readings unavailable for this snapshot");
    }
  };

  const account=useCaptain()
  const [drawer,open]=useState<'profile'|'dispatch'|'coach'|null>(null)
  const [step,setStep]=useState(-1)
  const draft=recommendation(planner,loading||errorMsg?null:compare,snapshotId)
  useEffect(()=>{
    const c=account.captain
    if(!c||step>=0)return
    const origin=CAMPUS_ORIGINS.find(o=>o.id===c.defaultOriginId)
    if(origin)planner.choose(origin)
    planner.select(c.homeGround)
    setIncumbentGround(c.homeGround)
    setIncumbentHour(c.defaultSlotHour)
    setActiveHour(c.defaultSlotHour)
    setAllowedSlotsByVenue(Object.fromEntries(allowedGrounds.map(v=>[v,!c.bookedGrounds.length||c.bookedGrounds.includes(v)?[...ALL_SLOTS]:[]])))
  },[account.captain])
  function tour(n:number){
    setStep(n)
    if(n<0)return
    setActiveTab(n===4?'holdout':'planner')
    if(n===4)return
    handleReset()
    planner.setMode(n===0?'live':'replay')
    setMapMode('3D')
    setMobileMapOpen(true)
    setSnapshotId(n===3?'delhi-2024-12-26-0900ist':DEFAULT_SNAPSHOT_ID)
    setTraceTie(n===1)
    setSimulateOutage(n===2)
  }
  const curatedDates = [
    { suffix: "12-05", label: "5 Dec" },
    { suffix: "12-26", label: "26 Dec" },
    { suffix: "10-17", label: "17 Oct" },
  ];

  return (
    <div className={`app-root ${reducedMotion ? "reduced-motion" : ""}`}>
      {/* Top 52px Architectural Bar */}
      <header className="app-topbar">
        <div className="topbar-left">
          <div className="brand-mark">
            <span className="brand-dot" />
            <span className="brand-name">OVERCAST XI</span>
          </div>
          <span className="region-pill">NW Delhi · Pilot</span>
        </div>

        <nav className="topbar-nav" aria-label="Primary workspaces">
          <button
            type="button"
            className={`nav-tab ${activeTab === "planner" ? "nav-tab--active" : ""}`}
            onClick={() => setActiveTab("planner")}
          >
            <Compass size={14} />
            <span>Practice Planner</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === "holdout" ? "nav-tab--active" : ""}`}
            onClick={() => setActiveTab("holdout")}
          >
            <BarChart3 size={14} />
            <span>Models & Holdout</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === "system" ? "nav-tab--active" : ""}`}
            onClick={() => setActiveTab("system")}
          >
            <Server size={14} />
            <span>System & AWS</span>
          </button>
        </nav>

        <div className="topbar-right">
          <button className="icon-btn" onClick={()=>tour(0)}>Judge Tour</button>
          <button className="icon-btn team-chip" onClick={()=>open('profile')}><span>{account.captain?.teamName||'Captain'}</span></button>
          {!live&&<><div className="date-pills" role="group" aria-label="Curated morning snapshots">
            {curatedDates.map((cd) => {
              const item = indexItems.find((x) => x.dateIst.endsWith(cd.suffix));
              return (
                <button
                  key={cd.suffix}
                  type="button"
                  disabled={!item}
                  className={`date-pill ${snapshotId === item?.snapshotId ? "date-pill--active" : ""}`}
                  onClick={() => item && setSnapshotId(item.snapshotId)}
                >
                  {cd.label}
                </button>
              );
            })}
          </div>

          <div className="date-select-wrap">
            <Calendar size={13} className="select-icon" />
            <select
              aria-label="Replay date"
              className="date-select"
              value={snapshotId}
              onChange={(e) => setSnapshotId(e.target.value)}
            >
              {indexItems.map((item) => (
                <option key={item.snapshotId} value={item.snapshotId}>
                  {item.dateIst} · {item.headlineTag}
                </option>
              ))}
            </select>
          </div>

          <span
            className="replay-badge"
            title={snapshot?.accessSource ?? "Historical replay with assumed practice block"}
          >
            REPLAY · {accessConfirmed ? "CONFIRMED" : "ASSUMED"}
          </span></>}

          <button
            type="button"
            className={`icon-btn ${reducedMotion ? "icon-btn--active" : ""}`}
            aria-pressed={reducedMotion}
            title="Toggle reduced motion"
            onClick={() => setReducedMotion((v) => !v)}
          >
            <Sparkles size={14} />
            <span className="hide-sm">Reduced Motion</span>
          </button>
        </div>
      </header>

      {step>=0&&<JudgeTourBar step={step} go={tour} system={()=>setActiveTab('system')}/>}
      {(drawer==='profile'||drawer==='dispatch')&&<CaptainDrawer account={account} draft={draft} dispatch={drawer==='dispatch'} close={()=>open(null)}/>}
      {drawer==='coach'&&draft&&compare&&<CoachDrawer close={()=>open(null)} context={{
        mode:draft.mode,snapshotId:draft.snapshotId,venueId:draft.venueId,slotHour:draft.slotHour,
        contextSummary:{
          headline:draft.headline,reasonSummary:(live?draft.whatsappMessage:compare.reasonSummary).slice(0,600),
          livePm25:live?draft.pm25Ugm3:null,
          routeSummary:draft.routeDistanceKm==null?undefined: draft.originLabel+' · '+draft.routeDistanceKm+' km · '+draft.routeDurationMin+' min',
          stationReadings:live?planner.liveData?.stations.slice(0,8).map(s=>({name:s.stationName.slice(0,80),pm25:s.currentPm25})):snapshot?.stations.filter(s=>s.isCore).slice(0,8).map(s=>({name:s.stationName.slice(0,80),pm25:simulateOutage&&s.stationId==='site_1434'?null:snapshot.observations.find(o=>o.stationId===s.stationId)?.valueUgm3??null}))
        }
      }}/>}
      {activeTab === "planner" && (
        <div className="planner-workspace">
          {snapshot && compare && !loading ? (
            <>
              <PlannerSidebar dispatch={()=>open('dispatch')} coach={()=>open('coach')} planner={planner} activeHour={activeHour}
                snapshot={snapshot}
                compare={compare}
                cacheStatus={cacheStatus}
                handlerMs={handlerMs}
                reveal={reveal}
                incumbentGround={incumbentGround}
                incumbentHour={incumbentHour}
                allowedSlotsByVenue={allowedSlotsByVenue}
                accessConfirmed={accessConfirmed}
                traceTie={traceTie}
                checkAltRef={checkAltRef}
                simulateOutage={simulateOutage}
                errorMsg={errorMsg}
                onSelectPlan={(vid, hr) => {
                  planner.select(vid);
                  setIncumbentGround(vid);
                  setIncumbentHour(hr);
                  setActiveHour(hr);
                }}
                onToggleSlot={handleToggleSlot}
                onToggleAccessConfirmed={setAccessConfirmed}
                onToggleTraceTie={() => setTraceTie((v) => !v)}
                onToggleAltRef={() => setCheckAltRef((v) => !v)}
                onToggleOutage={() => setSimulateOutage((v) => !v)}
                onReset={handleReset}
                onToggleReveal={handleToggleReveal}
              />

              <section className="map-pane" aria-label="North-west Delhi 3D spatial map">
                <div className="mobile-map-bar">
                  <span className="mono-tag">NW DELHI PROXY MAP</span>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => setMobileMapOpen((v) => !v)}
                  >
                    <Activity size={13} />
                    <span>{mobileMapOpen ? "Hide map" : "Show map"}</span>
                  </button>
                </div>
                <div className={`map-pane-inner ${mobileMapOpen ? "" : "map-pane-inner--closed"}`}>
                  <DelhiMap planner={planner} reveal={reveal} onReveal={handleToggleReveal}
                    snapshot={snapshot}
                    compare={compare}
                    activeHour={activeHour}
                    mapMode={mapMode}
                    traceTie={!live&&traceTie}
                    reducedMotion={reducedMotion}
                    onChangeMode={setMapMode}
                    onSelectHour={(hr) => {
                      setActiveHour(hr);
                      setIncumbentHour(hr);
                    }}
                    onSelectGround={(vid) => {
                      planner.select(vid);
                      setIncumbentGround(vid);
                    }}
                  />
                </div>
              </section>
            </>
          ) : (
            <div className="loading-pane" role="status">
              {errorMsg ?? "Loading 09:00 IST Delhi replay snapshot…"}
            </div>
          )}
        </div>
      )}

      {activeTab === "holdout" && (
        <HoldoutView reducedMotion={reducedMotion} evaluation={evaluation} spatial={spatial} />
      )}

      {activeTab === "system" && (
        <SystemView telemetry={telemetry} onRefresh={refreshTelemetry} />
      )}
    </div>
  );
};
