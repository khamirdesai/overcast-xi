import React, { useEffect, useRef, useState } from "react";
import {
  Bot,
  Clapperboard,
  Mic,
  MicOff,
  Pause,
  Send,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import type {
  ActivityProfileId,
  GeoPlace,
  GlobalExploreResponse,
  VoiceLanguage,
} from "@overcast-xi/shared";
import type { WorkspaceTab } from "../App.js";
import {
  fetchGlobalExplore,
  runAgentMission,
  searchPlaces,
  synthesizeVoice,
} from "../api.js";
import { getLandmarksForPlace } from "../data/globalLandmarks.js";
import {
  type BroadcastVideoSpec,
  buildNarrationScript,
  pickTemplateForQuestion,
} from "../video/videoTypes.js";

interface Props {
  activeTab: WorkspaceTab;
  selectedPlace: GeoPlace;
  selectedActivity: ActivityProfileId;
  exploreData: GlobalExploreResponse | null;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onSelectPlace: (place: GeoPlace) => void;
  onSelectActivity: (activity: ActivityProfileId) => void;
  onFocusLandmark: (lm: { name: string; lat: number; lon: number } | null) => void;
  onOpenVideoBrief?: (spec: BroadcastVideoSpec) => void;
}

interface JevTurn {
  id: string;
  role: "user" | "jev";
  text: string;
  tools?: string[];
  videoSpec?: BroadcastVideoSpec | null;
}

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

const QUICK_PROMPTS = [
  "Make 15s Custom Video",
  "Why This Pollution?",
  "Lung Dose & 72h Winner",
  "Fly 3D: Marine Drive",
  "Explain 6 ML & DL Models",
  "Compare Mumbai vs Sydney",
  "Hindi Brief + AWS SNS",
];

function detectActivity(q: string): ActivityProfileId | null {
  if (/\bkid|child|school|play/.test(q)) return "kids_play";
  if (/\basthma|sensitive|elder|inhaler/.test(q)) return "asthma_care";
  if (/\bsenior|walk|elderly/.test(q)) return "senior_walk";
  if (/\bcommut|bike|transit|office/.test(q)) return "commute";
  if (/\bcricket|team|match|squad|sport/.test(q)) return "team_sports";
  if (/\brun|jog|cycl/.test(q)) return "running";
  return null;
}

export const JevCopilot: React.FC<Props> = ({
  selectedPlace,
  selectedActivity,
  exploreData,
  onNavigateTab,
  onSelectPlace,
  onSelectActivity,
  onFocusLandmark,
  onOpenVideoBrief,
}) => {
  const [open, setOpen] = useState<boolean>(false);
  const [input, setInput] = useState<string>("");
  const [language, setLanguage] = useState<VoiceLanguage>("en-IN");
  const [autoVoice, setAutoVoice] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [listening, setListening] = useState<boolean>(false);
  const [speaking, setSpeaking] = useState<boolean>(false);
  const [turns, setTurns] = useState<JevTurn[]>([
    {
      id: "jev-welcome",
      role: "jev",
      text: "Hi, I’m JEV — your Overcast XI AI Co-Pilot. Ask me to fly the 3D map to any landmark, compare global cities, explain the 6 live ML/DL models, or trigger AWS Step Functions + Hindi Polly briefs.",
      tools: ["✓ context(global + aws)"],
    },
  ]);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const recogRef = useRef<SpeechRecognitionLike | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [turns, open]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      recogRef.current?.stop();
    };
  }, []);

  function stopSpeaking() {
    audioRef.current?.pause();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }

  async function speakText(text: string, lang: VoiceLanguage) {
    stopSpeaking();
    try {
      const v = await synthesizeVoice({
        text: text.slice(0, 620),
        voiceId: lang === "hi-IN" ? "Kajal" : "Arjun",
        language: lang,
      });
      if (v.audioBase64) {
        const audio = new Audio(`data:audio/mpeg;base64,${v.audioBase64}`);
        audioRef.current = audio;
        audio.onplay = () => setSpeaking(true);
        audio.onended = () => setSpeaking(false);
        audio.onpause = () => setSpeaking(false);
        await audio.play().catch(() => setSpeaking(false));
        return;
      }
    } catch {
      // Fall through gracefully if Polly unavailable
    }
    if ("speechSynthesis" in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.onstart = () => setSpeaking(true);
      u.onend = () => setSpeaking(false);
      window.speechSynthesis.speak(u);
    }
  }

  async function handleCommand(rawPrompt: string) {
    const prompt = rawPrompt.trim();
    if (!prompt || busy) return;
    setBusy(true);
    setOpen(true);
    setInput("");
    const q = prompt.toLowerCase();
    const replyLang: VoiceLanguage = /\bhindi|हिन्दी|hi-in/.test(q) ? "hi-IN" : language;
    setTurns((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text: prompt }]);

    const tools: string[] = [];
    let reply = "";
    let customAudioB64 = "";
    let compareVideoPair: { primary: GlobalExploreResponse; other: GlobalExploreResponse } | null = null;
    let squadVideoHeadline: string | undefined;

    try {
      // 1. Compare two cities
      const cmpMatch = /compare\s+([a-z\s]{2,24}?)\s+(?:vs|and|with)\s+([a-z\s]{2,24})/i.exec(prompt);
      if (cmpMatch) {
        const c1Name = cmpMatch[1].trim();
        const c2Name = cmpMatch[2].trim();
        const [g1, g2] = await Promise.all([searchPlaces(c1Name), searchPlaces(c2Name)]);
        const p1 = g1.places[0];
        const p2 = g2.places[0];
        if (p1 && p2) {
          const [e1, e2] = await Promise.all([
            fetchGlobalExplore({
              lat: p1.latitude,
              lon: p1.longitude,
              name: p1.name,
              country: p1.country,
              activity: selectedActivity,
            }),
            fetchGlobalExplore({
              lat: p2.latitude,
              lon: p2.longitude,
              name: p2.name,
              country: p2.country,
              activity: selectedActivity,
            }),
          ]);
          tools.push(`✓ explore("${p1.name}")`, `✓ explore("${p2.name}")`);
          compareVideoPair = { primary: e1, other: e2 };
          const winner =
            (e1.bestWindow.avgPm25 ?? 999) <= (e2.bestWindow.avgPm25 ?? 999) ? e1 : e2;
          reply = `${p1.name} best window is ${e1.bestWindow.startHour}:00–${e1.bestWindow.endHour}:00 (${e1.bestWindow.avgPm25 ?? "—"} µg/m³, PBL ${e1.current.boundaryLayerM ?? "—"}m), while ${p2.name} is ${e2.bestWindow.startHour}:00–${e2.bestWindow.endHour}:00 (${e2.bestWindow.avgPm25 ?? "—"} µg/m³). Winner for cleaner air: ${winner.place.name}.`;
        }
      }

      // 2. Wazirpur Outage / Shared Monitor / AWS Step Functions + SNS Hindi Dispatch
      if (!reply && /outage|failover|wazirpur|hindi|sns|dispatch|squad|step function/.test(q)) {
        const isOutage = /outage|offline|failover/.test(q);
        const res = await runAgentMission({
          prompt,
          mode: "REPLAY",
          snapshotId: "delhi-2024-12-05-0900ist",
          incumbentGround: "pitampura",
          incumbentHour: 11,
          simulateOutage: isOutage,
          traceTie: false,
          originLabel: "DU North Campus",
          autoDispatch: false,
          synthesizeVoice: true,
          language: replyLang,
          voiceId: replyLang === "hi-IN" ? "Kajal" : "Arjun",
          globalContext:
            exploreData && !isOutage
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
        tools.push(
          "✓ aws_sfn_express",
          res.snsMessageId ? `✓ aws_sns(${res.snsMessageId.slice(0, 8)})` : "✓ ddb_audit",
          `✓ polly("${replyLang}")`
        );
        customAudioB64 = res.voice?.audioBase64 ?? "";
        squadVideoHeadline = res.spokenBrief.slice(0, 120);
        reply = res.spokenBrief;
      }

      // 2b. Source Attribution & Satellite AOD
      if (!reply && /why|source|cause|aod|dust|traffic|fingerprint|pollution|smoke/.test(q)) {
        const sf = exploreData?.sourceFingerprint;
        if (sf && exploreData) {
          tools.push("✓ source_fingerprint", "✓ cams_satellite_aod");
          const top = sf.breakdown[0];
          const second = sf.breakdown[1];
          reply = `${exploreData.place.name}: ${sf.primaryDiagnosis}. Top driver is ${top?.source ?? "combustion"} (${top?.sharePct ?? "—"}%), followed by ${second?.source ?? "regional dust"} (${second?.sharePct ?? "—"}%). Fine fraction PM2.5/PM10 is ${sf.fineFractionPct ?? "—"}%, satellite AOD is ${exploreData.current.aod550 ?? "—"}, CH4 is ${exploreData.current.methaneUgm3 ?? "—"} µg/m³, at ${exploreData.current.elevationM ?? "—"} m elevation.`;
        } else {
          reply = "Pick or search any city on Explore to compute its satellite AOD & pollution source fingerprint.";
        }
      }

      // 2c. Physiological 60-Min Lung Dose & Protection (optionally + 72h Winner / NASA EONET)
      if (!reply && /lung|dose|breath|mask|n95|cigarette|inhale|microgram/.test(q)) {
        const ld = exploreData?.lungDose;
        if (ld && exploreData) {
          tools.push("✓ lung_dose_calc");
          let extra = "";
          if (/72h|winner|backtest|nasa/.test(q)) {
            tools.push("✓ live_72h_backtest", "✓ nasa_eonet");
            const winner = exploreData.aiEnsemble?.models.find((m) => m.bestInCity) ?? exploreData.aiEnsemble?.models[0];
            const hz = exploreData.nasaHazards ?? [];
            const hzText = hz.length > 0 ? `${hz.length} NASA EONET hazard(s) nearby (${hz[0].title}).` : "0 nearby NASA EONET hazards.";
            if (winner) {
              extra = ` 72h city winner is ${winner.name} (MAE ${winner.backtestMae ?? "—"} µg/m³, ${winner.skillVsPersistencePct != null ? `${winner.skillVsPersistencePct >= 0 ? "+" : ""}${winner.skillVsPersistencePct}% vs persistence` : ""}); ${hzText}`;
            }
          }
          reply = `For ${exploreData.activityLabel} in ${exploreData.place.name} (${ld.ventilationLMin} L/min ventilation), 60 min outdoors inhales ${ld.doseNowUg ?? "—"} µg right now vs ${ld.doseBestWindowUg ?? "—"} µg during your cleanest window (${ld.microgramsSavedUg ?? 0} µg saved vs worst hour ${ld.doseWorstHourUg ?? "—"} µg). An N95 respirator drops that load to ${ld.n95ProtectedDoseUg ?? "—"} µg (Berkeley Earth ≈ ${ld.berkeleyEarthCigEqDay ?? "—"} cig/day).${extra}`;
        } else {
          reply = "Select an activity and city on Explore first to compute your 60-minute lung dose.";
        }
      }

      // 2d. 72h Out-of-Sample Winner + NASA EONET Live Hazards
      if (!reply && /nasa|fire|wildfire|hazard|backtest|winner|mae|history|72h/.test(q)) {
        if (exploreData) {
          tools.push("✓ live_72h_backtest", "✓ nasa_eonet");
          const winner = exploreData.aiEnsemble?.models.find((m) => m.bestInCity) ?? exploreData.aiEnsemble?.models[0];
          const hz = exploreData.nasaHazards ?? [];
          const hzText =
            hz.length > 0
              ? `NASA EONET detects ${hz.length} active event(s) near ${exploreData.place.name}, closest: ${hz[0].title} (${Math.round(hz[0].distanceKm)} km).`
              : `NASA EONET reports 0 active wildfire, dust, or volcanic events near ${exploreData.place.name} in the last 14 days.`;
          const btText = winner
            ? `72h causal city winner is ${winner.name} (MAE ${winner.backtestMae ?? "—"} µg/m³, RMSE ${winner.backtestRmse ?? "—"}, ${winner.skillVsPersistencePct != null ? `${winner.skillVsPersistencePct >= 0 ? "+" : ""}${winner.skillVsPersistencePct}% vs persistence` : ""}).`
            : "";
          const h72Text = exploreData.history72
            ? `Past 72h avg was ${exploreData.history72.avgPm25 ?? "—"} µg/m³.`
            : "";
          reply = `${btText} ${h72Text} ${hzText}`.trim();
        } else {
          reply = "Open any city on Explore to inspect its 72-hour rolling backtest winner and NASA EONET hazard feed.";
        }
      }

      // 3. Explain live 6 ML & DL models + TFT attention
      if (!reply && /model|lstm|transformer|pinn|ridge|xgboost|dl|ml|ensemble|explain/.test(q)) {
        const ens = exploreData?.aiEnsemble;
        if (ens && exploreData) {
          tools.push(`✓ ml_dl_ensemble(${ens.models.length} models)`, `✓ tft_attention`);
          const gbdt = ens.models.find((m) => m.paradigm === "ML_GBDT");
          const lstm = ens.models.find((m) => m.paradigm === "DL_LSTM_CNN");
          const tft = ens.models.find((m) => m.paradigm === "DL_TRANSFORMER");
          const pinn = ens.models.find((m) => m.paradigm === "HYBRID_PINN");
          const topDriver = ens.attentionDrivers[0];
          reply = `Across ${ens.models.length} live estimators for ${exploreData.place.name}: XGBoost GBDT predicts ${gbdt?.predictedPm25} µg/m³, BiLSTM-CNN predicts ${lstm?.predictedPm25}, TFT Attention predicts ${tft?.predictedPm25}, and PINN Dispersion ODE predicts ${pinn?.predictedPm25}. Consensus is ${ens.consensusPm25} µg/m³ (${ens.consensusPct}% agreement), driven primarily by ${topDriver?.feature} (${topDriver?.weightPct}%).`;
        } else {
          reply = "Loading the 6-model ML & Deep Learning ensemble — select any city on Explore first.";
        }
      }

      // 4. Fly 3D / Landmark navigation
      if (!reply && /\b3d\b|\bfly\b|\bmap\b|marine drive|bkc|opera house|shibuya|central park|hyde park|india gate|pitampura|cubbon/.test(q)) {
        const allKnown = [
          ...getLandmarksForPlace(selectedPlace),
          ...getLandmarksForPlace({ name: "Mumbai", country: "India", latitude: 19.076, longitude: 72.8777 }),
          ...getLandmarksForPlace({ name: "Sydney", country: "Australia", latitude: -33.8688, longitude: 151.2093 }),
          ...getLandmarksForPlace({ name: "Tokyo", country: "Japan", latitude: 35.6762, longitude: 139.6503 }),
          ...getLandmarksForPlace({ name: "New York", country: "United States", latitude: 40.7128, longitude: -74.006 }),
          ...getLandmarksForPlace({ name: "London", country: "United Kingdom", latitude: 51.5072, longitude: -0.1276 }),
          ...getLandmarksForPlace({ name: "New Delhi", country: "India", latitude: 28.6139, longitude: 77.209 }),
        ];
        const lmHit = allKnown.find((l) => q.includes(l.name.toLowerCase()));
        if (lmHit) {
          // Ensure parent city matches if landmark belongs to Mumbai, etc.
          if (lmHit.id.startsWith("bom-")) {
            onSelectPlace({ name: "Mumbai", admin1: "Maharashtra", country: "India", latitude: 19.076, longitude: 72.8777 });
          } else if (lmHit.id.startsWith("syd-")) {
            onSelectPlace({ name: "Sydney", admin1: "New South Wales", country: "Australia", latitude: -33.8688, longitude: 151.2093 });
          } else if (lmHit.id.startsWith("tyo-")) {
            onSelectPlace({ name: "Tokyo", admin1: "Tokyo", country: "Japan", latitude: 35.6762, longitude: 139.6503 });
          }
          onFocusLandmark({ name: lmHit.name, lat: lmHit.lat, lon: lmHit.lon });
          onNavigateTab("planner");
          tools.push(`✓ fly_3d_map("${lmHit.name}")`);
          reply = `Flying the 3D atmospheric twin to ${lmHit.name} with extruded buildings, volumetric PM2.5 plumes, and live wind streams.`;
        } else {
          const cityMatch = /\b(?:to|in)\s+([a-z\s]{2,26})/i.exec(prompt);
          if (cityMatch) {
            const g = await searchPlaces(cityMatch[1].trim());
            if (g.places[0]) {
              onSelectPlace(g.places[0]);
              onFocusLandmark(null);
              onNavigateTab("planner");
              tools.push(`✓ fly_3d_city("${g.places[0].name}")`);
              reply = `Flew 3D Air Map to ${g.places[0].name}, ${g.places[0].country} with live CAMS wind streams and extruded plumes.`;
            }
          }
          if (!reply) {
            onNavigateTab("planner");
            tools.push(`✓ open_tab("3D Map")`);
            reply = `Opened 3D Air Map for ${selectedPlace.name}. Click any 3D landmark chip above the map or toggle between Global 3D and NW Delhi Pilot.`;
          }
        }
      }

      // 5. Tab shortcuts
      if (!reply && /science|holdout|benchmark/.test(q)) {
        onNavigateTab("holdout");
        tools.push(`✓ open_tab("Science")`);
        reply = "Opened Science & Sealed December Holdout (68,210 CPCB rows, conformal gate T = 122.79 + 5.0 µg/m³, 0 harmful switches).";
      } else if (!reply && /platform|cloudwatch|aws|system/.test(q)) {
        onNavigateTab("system");
        tools.push(`✓ open_tab("Platform")`);
        reply = "Opened AWS Serverless Platform Telemetry & CloudWatch Ops Dashboard links in ap-southeast-2.";
      } else if (!reply && /team|voice studio|phone/.test(q)) {
        onNavigateTab("agents");
        tools.push(`✓ open_tab("Team & Voice")`);
        reply = "Opened Team & Voice Multi-Agent Studio synced to your current city.";
      }

      // 5b. Direct custom broadcast video request
      const wantsDirectVideo = /\bvideo\b|\breel\b|\bclip\b|\bshort\b|\bbroadcast\b/.test(q);
      if (!reply && wantsDirectVideo && exploreData) {
        tools.push("✓ parametric_video_studio", "✓ mediabunny_mp4");
        reply = `Generated custom 15s animated broadcast video for ${exploreData.place.name} with synced Amazon Polly voiceover and live data cards.`;
      }

      // 6. General city + activity exploration fallback
      if (!reply) {
        const nextAct = detectActivity(q) ?? selectedActivity;
        if (nextAct !== selectedActivity) {
          onSelectActivity(nextAct);
          tools.push(`✓ activity("${nextAct}")`);
        }
        const cleanedCity = prompt
          .replace(/\b(check|find|show|air|quality|for|kids|asthma|running|walking|commute|in|clean|window|please|make|video|custom|15s)\b/gi, "")
          .trim();
        let targetPlace = selectedPlace;
        if (cleanedCity.length >= 2) {
          const g = await searchPlaces(cleanedCity);
          if (g.places[0]) {
            targetPlace = g.places[0];
            onSelectPlace(targetPlace);
          }
        }
        const data = await fetchGlobalExplore({
          lat: targetPlace.latitude,
          lon: targetPlace.longitude,
          name: targetPlace.name,
          country: targetPlace.country,
          activity: nextAct,
        });
        onNavigateTab("explore");
        tools.push(`✓ explore("${data.place.name}")`, `✓ ml_dl(${data.aiEnsemble?.models.length ?? 6})`);
        reply = `${data.place.name} (${data.activityLabel}): Best clean-air window is ${data.bestWindow.startHour}:00–${data.bestWindow.endHour}:00 at ${data.bestWindow.avgPm25 ?? "—"} µg/m³ (${data.bestWindow.exposureReductionPct}% cleaner than peak). Boundary layer is ${data.current.boundaryLayerM ?? "—"} m; 6-model ML/DL consensus is ${data.aiEnsemble?.consensusPm25 ?? "—"} µg/m³.`;
      }
    } catch (err) {
      reply = err instanceof Error ? `Co-pilot note: ${err.message}` : "Unable to complete action right now.";
    } finally {
      setBusy(false);
    }

    const baseExplore = compareVideoPair?.primary ?? exploreData;
    let builtVideoSpec: BroadcastVideoSpec | null = null;
    if (baseExplore) {
      const tpl = pickTemplateForQuestion(prompt, Boolean(compareVideoPair));
      const specBase: Omit<BroadcastVideoSpec, "narrationScript"> = {
        templateId: tpl,
        userQuestion: prompt,
        language: replyLang,
        exploreData: baseExplore,
        compareData: compareVideoPair?.other ?? null,
        squadHeadline: squadVideoHeadline,
        audioBase64: customAudioB64 || null,
      };
      builtVideoSpec = {
        ...specBase,
        narrationScript: buildNarrationScript(specBase),
      };
      if (/\bvideo\b|\breel\b|\bclip\b|\bshort\b|\bbroadcast\b/.test(q) && onOpenVideoBrief) {
        onOpenVideoBrief(builtVideoSpec);
      }
    }

    setTurns((prev) => [
      ...prev,
      { id: `j-${Date.now()}`, role: "jev", text: reply, tools, videoSpec: builtVideoSpec },
    ]);

    if (autoVoice && reply) {
      if (customAudioB64) {
        stopSpeaking();
        const audio = new Audio(`data:audio/mpeg;base64,${customAudioB64}`);
        audioRef.current = audio;
        audio.onplay = () => setSpeaking(true);
        audio.onended = () => setSpeaking(false);
        audio.onpause = () => setSpeaking(false);
        void audio.play().catch(() => setSpeaking(false));
      } else {
        await speakText(reply, replyLang);
      }
    }
  }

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
      setOpen(true);
      setTurns((prev) => [
        ...prev,
        {
          id: `j-mic-${Date.now()}`,
          role: "jev",
          text: "Browser microphone capture isn't available in this preview — type any command or tap a quick chip below!",
        },
      ]);
      return;
    }
    const rec = new Ctor();
    rec.lang = language;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    recogRef.current = rec;
    setListening(true);
    rec.onresult = (ev) => {
      const spoken = ev.results?.[0]?.[0]?.transcript?.trim();
      if (spoken) void handleCommand(spoken);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  return (
    <div className="jev-root" aria-live="polite">
      {open && (
        <section className="jev-drawer" aria-label="JEV Autonomous AI Co-Pilot">
          <header className="jev-hdr">
            <div className="jev-title">
              <span className={`jev-badge-dot ${speaking || busy ? "is-live" : ""}`} />
              <div>
                <strong>JEV · Autonomous Co-Pilot</strong>
                <small className="mono">
                  {busy ? "Executing tools…" : speaking ? `Speaking AWS Polly (${language})` : `Synced · ${selectedPlace.name}`}
                </small>
              </div>
            </div>
            <div className="jev-hdr-actions">
              <button
                type="button"
                className="jev-mini-btn mono"
                onClick={() => setLanguage((l) => (l === "en-IN" ? "hi-IN" : "en-IN"))}
              >
                {language === "en-IN" ? "EN" : "हिन्दी"}
              </button>
              <button
                type="button"
                className={`jev-mini-btn mono ${autoVoice ? "is-on" : ""}`}
                onClick={() => {
                  if (speaking) stopSpeaking();
                  setAutoVoice((v) => !v);
                }}
              >
                <Volume2 size={12} /> {autoVoice ? "Voice" : "Mute"}
              </button>
              <button
                type="button"
                className="jev-mini-btn"
                aria-label="Close JEV Co-Pilot"
                onClick={() => setOpen(false)}
              >
                <X size={14} />
              </button>
            </div>
          </header>

          {speaking && (
            <div className="jev-speaking-bar">
              <span className="mono">Amazon Polly Live Audio</span>
              <button type="button" className="jev-mini-btn" onClick={stopSpeaking}>
                <Pause size={11} /> Stop
              </button>
            </div>
          )}

          <div ref={threadRef} className="jev-thread">
            {turns.map((t) => (
              <div key={t.id} className={`jev-msg jev-msg--${t.role}`}>
                {t.tools && t.tools.length > 0 && (
                  <div className="jev-tools">
                    {t.tools.map((tl) => (
                      <span key={tl} className="mono">{tl}</span>
                    ))}
                  </div>
                )}
                <p>{t.text}</p>
                {t.role === "jev" && t.videoSpec && onOpenVideoBrief && (
                  <button
                    type="button"
                    className="jev-video-btn mono"
                    onClick={() => onOpenVideoBrief(t.videoSpec!)}
                  >
                    <Clapperboard size={12} />
                    <span>▶ Watch Custom 15s Video</span>
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="jev-quick-chips">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                className="jev-chip"
                disabled={busy}
                onClick={() => void handleCommand(qp)}
              >
                {qp}
              </button>
            ))}
          </div>

          <form
            className="jev-input-row"
            onSubmit={(e) => {
              e.preventDefault();
              void handleCommand(input);
            }}
          >
            <button
              type="button"
              className={`jev-icon-btn ${listening ? "is-listening" : ""}`}
              aria-label="Speak to JEV"
              onClick={toggleMic}
            >
              {listening ? <MicOff size={15} /> : <Mic size={15} />}
            </button>
            <input
              type="text"
              aria-label="Ask JEV AI Co-Pilot"
              placeholder="Ask JEV: Fly 3D, compare cities, explain models…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button
              type="submit"
              className="jev-icon-btn jev-icon-btn--send"
              aria-label="Send command to JEV"
              disabled={busy || !input.trim()}
            >
              <Send size={14} />
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        className={`jev-orb ${open ? "is-open" : ""} ${speaking || busy ? "is-active" : ""}`}
        aria-label="Open JEV AI Co-Pilot"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="jev-orb-ring" aria-hidden="true" />
        <Bot size={20} />
        <span className="jev-orb-lbl mono">
          <Sparkles size={11} /> JEV AI
        </span>
      </button>
    </div>
  );
};
