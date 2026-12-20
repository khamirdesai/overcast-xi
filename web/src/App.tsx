import {RulesView} from './components/RulesView'
import {LiveDemoView} from './components/LiveDemoView'
import {VoiceAgentStudio} from './components/VoiceAgentStudio'
import {ExploreView} from './components/ExploreView'
import {JevCopilot} from './components/JevCopilot'
import {useCaptain} from './useCaptain'
import {CaptainDrawer} from './components/CaptainDrawer'
import {CoachDrawer} from './components/CoachDrawer'
import {CAMPUS_ORIGINS} from './data/delhiRoutes'
import {recommendation} from './recommendation'
import {usePlanner} from './usePlanner'
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Calendar, CloudSun, MapPin } from "lucide-react";
import type {
  ActivityProfileId,
  CompareResponse,
  GeoPlace,
  GlobalExploreResponse,
  RevealResponse,
  Snapshot,
  SnapshotIndexItem,
  SystemTelemetry,
} from "@overcast-xi/shared";
import {
  type EvaluationBundle,
  fetchEvaluation,
  fetchGlobalExplore,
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
import { SwarmDashboardView } from "./components/SwarmDashboardView.js";
import { BroadcastVideoModal } from "./components/BroadcastVideoModal.js";
import { JudgeTourOverlay } from "./components/JudgeTourOverlay.js";
import { WinterPracticeCard } from "./components/WinterPracticeCard.js";
import type { BroadcastVideoSpec } from "./video/videoTypes.js";

const DEFAULT_SNAPSHOT_ID = "delhi-2024-12-05-0900ist";
const ALL_SLOTS = [11, 12, 13] as const;

export type WorkspaceTab = "nets" | "explore" | "swarm" | "agents" | "planner" | "holdout" | "system";

function isJudgeEntryUrl(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.location.pathname === "/judge" ||
    window.location.pathname.startsWith("/judge/") ||
    window.location.search.includes("judge=1")
  );
}

const DEFAULT_PLACE: GeoPlace = {
  name: "New Delhi",
  admin1: "Delhi",
  country: "India",
  latitude: 28.6139,
  longitude: 77.209,
};

export const App: React.FC = () => {
  const planner=usePlanner()
  const live=planner.dataMode==="live"
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() =>
    isJudgeEntryUrl() ? "nets" : "explore"
  );
  const [teamSubTab, setTeamSubTab] = useState<"swarm" | "desk">("swarm");
  const [selectedPlace, setSelectedPlace] = useState<GeoPlace>(DEFAULT_PLACE);
  const [selectedActivity, setSelectedActivity] = useState<ActivityProfileId>("running");
  const [exploreData, setExploreData] = useState<GlobalExploreResponse | null>(null);
  const [exploreLoading, setExploreLoading] = useState<boolean>(true);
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
  const [focusLandmark, setFocusLandmark] = useState<{ name: string; lat: number; lon: number } | null>(null);
  const [videoModalSpec, setVideoModalSpec] = useState<BroadcastVideoSpec | null>(null);
  const [judgeTourOpen, setJudgeTourOpen] = useState<boolean>(false);
  const [reducedMotion] = useState<boolean>(() =>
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
    if (!snapshot || snapshot.snapshotId!==snapshotId) return;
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
    snapshot, snapshotId,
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
    return ()=>{reqSeqRef.current++}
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
  useEffect(() => {
    let active = true;
    setExploreLoading(true);
    fetchGlobalExplore({
      lat: selectedPlace.latitude,
      lon: selectedPlace.longitude,
      name: selectedPlace.name,
      country: selectedPlace.country,
      activity: selectedActivity,
    })
      .then((res) => {
        if (active) {
          setExploreData(res);
          setExploreLoading(false);
        }
      })
      .catch(() => {
        if (active) setExploreLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedPlace, selectedActivity]);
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
  function navigate(tab:WorkspaceTab){
    setStep(-1)
    setActiveTab(tab)
    window.scrollTo(0,0)
  }
  const pages: Record<WorkspaceTab, string> = {
    nets: 'Before You Leave',
    explore: 'Explore',
    swarm: 'Swarm & Users',
    agents: 'Team & Voice',
    planner: '3D Map',
    holdout: 'Science',
    system: 'Platform',
  };
  return (
    <div className={`app-root ${reducedMotion ? "reduced-motion" : ""}`}>
      <header className="mast swarm-mast">
        <button className="wordmark" onClick={()=>navigate('nets')}><CloudSun/> Overcast XI</button>
        <nav aria-label="Primary workspaces">
          {(Object.keys(pages) as WorkspaceTab[]).map(tab=><button key={tab} aria-current={activeTab===tab?'page':undefined} onClick={()=>navigate(tab)}>{pages[tab]}</button>)}
        </nav>
        <div className="tools">
          <button
            type="button"
            className={`judge-nav-pill ${judgeTourOpen ? "judge-nav-pill--active" : ""}`}
            onClick={() => setJudgeTourOpen((v) => !v)}
            title="Zero-login 1-click live AWS verification tour"
          >
            Judge Tour
          </button>
          <button onClick={()=>navigate('explore')} title="Change active city">
            <MapPin size={12} style={{display:'inline',verticalAlign:'-2px',marginRight:4}}/>
            {selectedPlace.name}{exploreData?.current.pm25 != null ? ` · ${Math.round(exploreData.current.pm25)} µg` : ''}
          </button>
          <button onClick={()=>open('profile')}>{account.captain?.teamName||"St. Stephen's XI"}</button>
          {activeTab==='planner'&&!live&&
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

          }
        </div>
      </header>
      {activeTab === "nets" && (
        <WinterPracticeCard
          mode="captain"
          onOpenJudgeTour={() => setJudgeTourOpen(true)}
          onNavigateTab={navigate}
        />
      )}
      {activeTab==='explore'&&(
        <ExploreView
          place={selectedPlace}
          activity={selectedActivity}
          exploreData={exploreData}
          loading={exploreLoading}
          onSelectPlace={setSelectedPlace}
          onSelectActivity={setSelectedActivity}
          onGoAgents={()=>navigate('agents')}
          onGoMap={()=>navigate('planner')}
          onWatchVideo={(spec)=>setVideoModalSpec(spec)}
        />
      )}
      {activeTab === "swarm" && (
        <SwarmDashboardView
          key={`${selectedPlace.name}-${selectedPlace.latitude}-${selectedPlace.longitude}`}
          place={selectedPlace}
          exploreData={exploreData?.place.name === selectedPlace.name && exploreData.activity === selectedActivity ? exploreData : null}
          reducedMotion={reducedMotion}
          onGoExplore={() => navigate("explore")}
          onGoAgents={() => navigate("agents")}
        />
      )}
      {activeTab==='agents'&&(
        <div>
          <div className="subnav-bar">
            <button
              type="button"
              aria-pressed={teamSubTab==='swarm'}
              onClick={()=>setTeamSubTab('swarm')}
            >
              AI Voice &amp; Multi-Agent Swarm
            </button>
            <button
              type="button"
              aria-pressed={teamSubTab==='desk'}
              onClick={()=>setTeamSubTab('desk')}
            >
              Squad Dispatch &amp; Player iPhone Desk
            </button>
          </div>
          {teamSubTab==='swarm' ? (
            <VoiceAgentStudio
              account={account}
              planner={planner}
              snapshotId={snapshotId}
              draft={draft}
              selectedPlace={selectedPlace}
              selectedActivity={selectedActivity}
              exploreData={exploreData}
              reducedMotion={reducedMotion}
              onJump3D={()=>navigate('planner')}
            />
          ) : (
            <LiveDemoView
              account={account}
              planner={planner}
              draft={draft}
              snapshot={snapshot}
              compare={compare}
              evaluation={evaluation}
              reducedMotion={reducedMotion}
              tie={traceTie}
              outage={simulateOutage}
              coach={()=>open('coach')}
              reason={errorMsg||compare?.reasonSummary}
              scenario={(mode,tie,outage)=>{
                handleReset()
                planner.setMode(mode)
                planner.choose(CAMPUS_ORIGINS[0])
                setSnapshotId(DEFAULT_SNAPSHOT_ID)
                setTraceTie(tie)
                setSimulateOutage(outage)
                setCompare(null)
                setLoading(true)
              }}
            />
          )}
        </div>
      )}
      {(drawer==='profile'||drawer==='dispatch')&&<CaptainDrawer account={account} draft={draft} dispatch={drawer==='dispatch'} close={()=>open(null)}/>}
      {drawer==='coach'&&draft&&<CoachDrawer close={()=>open(null)} context={{
        mode:draft.mode,snapshotId:draft.snapshotId,venueId:draft.venueId,slotHour:draft.slotHour,
        contextSummary:{
          headline:draft.headline,reasonSummary:(live?draft.whatsappMessage:compare?.reasonSummary??'').slice(0,600),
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

              <section className="map-pane" aria-label="Global 3D spatial air quality map">
                <div className="mobile-map-bar">
                  <span className="mono-tag">{selectedPlace.name.toUpperCase()} · 3D AIR MAP</span>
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
                    selectedPlace={selectedPlace}
                    exploreData={exploreData}
                    focusLandmark={focusLandmark}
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
        <div>
          <HoldoutView
            reducedMotion={reducedMotion}
            evaluation={evaluation}
            spatial={spatial}
            mode={planner.dataMode}
            liveData={planner.liveData}
            snapshot={snapshot}
            compare={compare}
            tie={traceTie}
            outage={simulateOutage}
          />
          <RulesView />
        </div>
      )}

      {activeTab === "system" && (
        <SystemView telemetry={telemetry} onRefresh={refreshTelemetry} reducedMotion={reducedMotion} />
      )}

      <JevCopilot
        activeTab={activeTab}
        selectedPlace={selectedPlace}
        selectedActivity={selectedActivity}
        exploreData={exploreData}
        onNavigateTab={(t) => setActiveTab(t)}
        onSelectPlace={(p) => {
          setFocusLandmark(null);
          setSelectedPlace(p);
        }}
        onSelectActivity={(a) => setSelectedActivity(a)}
        onFocusLandmark={(lm) => setFocusLandmark(lm)}
        onOpenVideoBrief={(spec) => setVideoModalSpec(spec)}
      />
      {videoModalSpec && (
        <BroadcastVideoModal
          initialSpec={videoModalSpec}
          onClose={() => setVideoModalSpec(null)}
        />
      )}
      {judgeTourOpen && (
        <JudgeTourOverlay
          place={selectedPlace}
          activity={selectedActivity}
          exploreData={exploreData}
          onNavigateTab={(t) => navigate(t)}
          onOpenVideo={(spec) => setVideoModalSpec(spec)}
          onClose={() => setJudgeTourOpen(false)}
        />
      )}
    </div>
  );
};
