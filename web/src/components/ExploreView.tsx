import React, { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Baby,
  Bike,
  Bookmark,
  CalendarPlus,
  Clapperboard,
  Cpu,
  Flame,
  HeartPulse,
  Layers,
  MapPin,
  Navigation,
  Pause,
  Search,
  Sparkles,
  Trophy,
  UserCheck,
  Volume2,
  Wind,
} from "lucide-react";
import type {
  ActivityProfileId,
  GeoPlace,
  GlobalExploreResponse,
  VoiceLanguage,
} from "@overcast-xi/shared";
import { fetchGlobalExplore, searchPlaces, synthesizeVoice } from "../api.js";
import { type BroadcastVideoSpec, buildNarrationScript } from "../video/videoTypes.js";

interface Props {
  place: GeoPlace;
  activity: ActivityProfileId;
  exploreData: GlobalExploreResponse | null;
  loading: boolean;
  onSelectPlace: (place: GeoPlace) => void;
  onSelectActivity: (activity: ActivityProfileId) => void;
  onGoAgents: () => void;
  onGoMap: () => void;
  onWatchVideo?: (spec: BroadcastVideoSpec) => void;
}

const SAVED_CITIES_KEY = "overcast_saved_cities_v1";

const QUICK_CITIES: GeoPlace[] = [
  { name: "New Delhi", admin1: "Delhi", country: "India", latitude: 28.6139, longitude: 77.209 },
  { name: "Mumbai", admin1: "Maharashtra", country: "India", latitude: 19.076, longitude: 72.8777 },
  { name: "Bengaluru", admin1: "Karnataka", country: "India", latitude: 12.9716, longitude: 77.5946 },
  { name: "Surat", admin1: "Gujarat", country: "India", latitude: 21.1702, longitude: 72.8311 },
  { name: "Sydney", admin1: "New South Wales", country: "Australia", latitude: -33.8688, longitude: 151.2093 },
  { name: "London", admin1: "England", country: "United Kingdom", latitude: 51.5072, longitude: -0.1276 },
  { name: "New York", admin1: "New York", country: "United States", latitude: 40.7128, longitude: -74.006 },
  { name: "Tokyo", admin1: "Tokyo", country: "Japan", latitude: 35.6762, longitude: 139.6503 },
];

const ACTIVITIES: Array<{
  id: ActivityProfileId;
  label: string;
  sub: string;
  Icon: React.FC<{ size?: number }>;
}> = [
  { id: "running", label: "Running & Cycling", sub: "Endurance", Icon: Activity },
  { id: "team_sports", label: "Team Sports", sub: "Squad play", Icon: Trophy },
  { id: "kids_play", label: "Kids & School", sub: "Playtime", Icon: Baby },
  { id: "senior_walk", label: "Senior Walk", sub: "Low-exertion", Icon: UserCheck },
  { id: "commute", label: "Outdoor Commute", sub: "Transit", Icon: Bike },
  { id: "asthma_care", label: "Asthma / Sensitive", sub: "Strict limit", Icon: HeartPulse },
];

function suitColor(s: "BEST" | "GOOD" | "CAUTION" | "AVOID"): string {
  if (s === "BEST") return "#146C43";
  if (s === "GOOD") return "#4D9A72";
  if (s === "CAUTION") return "#C2591A";
  return "#B91C1C";
}

function paradigmLabel(p: string): string {
  if (p === "ML_GBDT") return "ML · GBDT";
  if (p === "DL_LSTM_CNN") return "DL · BiLSTM-CNN";
  if (p === "DL_TRANSFORMER") return "DL · Transformer";
  if (p === "HYBRID_PINN") return "Hybrid · PINN ODE";
  if (p === "ML_LINEAR") return "ML · Online Ridge";
  return "ML · Extra-Trees";
}

function inversionLabel(state?: string): string {
  if (state === "TRAPPED_INVERSION") return "Trapped Inversion";
  if (state === "ACTIVE_VENTILATION") return "Active Ventilation";
  return "Moderate Mixing";
}

function downloadGlobalIcs(data: GlobalExploreResponse) {
  const now = new Date();
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, "");
  const startH = String(data.bestWindow.startHour).padStart(2, "0");
  const endH = String(data.bestWindow.endHour).padStart(2, "0");
  const uid = `overcast-${data.place.name.toLowerCase().replace(/[^a-z0-9]/g, "")}-${ymd}@overcast-xi`;
  const stamp = now.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Overcast XI//Global Clean Air//EN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${ymd}T${startH}0000`,
    `DTEND:${ymd}T${endH}0000`,
    `SUMMARY:Clean-Air ${data.activityLabel} · ${data.place.name}`,
    `LOCATION:${data.place.name}, ${data.place.country}`,
    `DESCRIPTION:${data.bestWindow.headline} — ${data.bestWindow.advice}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ];
  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `overcast-${data.place.name.toLowerCase().replace(/\s+/g, "-")}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const ExploreView: React.FC<Props> = ({
  place,
  activity,
  exploreData,
  loading,
  onSelectPlace,
  onSelectActivity,
  onGoAgents,
  onGoMap,
  onWatchVideo,
}) => {
  const [query, setQuery] = useState<string>("");
  const [results, setResults] = useState<GeoPlace[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [locNotice, setLocNotice] = useState<string | null>(null);
  const [hoverHour, setHoverHour] = useState<number | null>(null);
  const [dayTab, setDayTab] = useState<0 | 1>(0);
  const [voiceLang, setVoiceLang] = useState<VoiceLanguage>("en-IN");
  const [voiceBusy, setVoiceBusy] = useState<boolean>(false);
  const [speaking, setSpeaking] = useState<boolean>(false);
  const [savedCities, setSavedCities] = useState<GeoPlace[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_CITIES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as GeoPlace[];
      return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
    } catch {
      return [];
    }
  });
  const [compareCityName, setCompareCityName] = useState<string>("");
  const [compareData, setCompareData] = useState<GlobalExploreResponse | null>(null);
  const [compareBusy, setCompareBusy] = useState<boolean>(false);
  const audioElRef = React.useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!compareCityName) {
      setCompareData(null);
      return;
    }
    const target = QUICK_CITIES.find((c) => c.name === compareCityName);
    if (!target) return;
    let cancelled = false;
    setCompareBusy(true);
    fetchGlobalExplore({
      lat: target.latitude,
      lon: target.longitude,
      name: target.name,
      country: target.country,
      activity,
    })
      .then((res) => {
        if (!cancelled) setCompareData(res);
      })
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setCompareBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [compareCityName, activity]);

  const isSaved = savedCities.some(
    (c) => c.name === place.name && Math.abs(c.latitude - place.latitude) < 0.08
  );

  function toggleSaveCity() {
    const next = isSaved
      ? savedCities.filter((c) => !(c.name === place.name && Math.abs(c.latitude - place.latitude) < 0.08))
      : [place, ...savedCities].slice(0, 8);
    setSavedCities(next);
    try {
      localStorage.setItem(SAVED_CITIES_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setLocNotice(null);
    try {
      const resp = await searchPlaces(query.trim());
      setResults(resp.places);
      if (resp.places[0]) {
        onSelectPlace(resp.places[0]);
      } else {
        setLocNotice(`No matching city found for "${query.trim()}".`);
      }
    } catch {
      setLocNotice("City search temporarily unavailable.");
    } finally {
      setSearching(false);
    }
  }

  function handleUseGps() {
    if (!navigator.geolocation) {
      setLocNotice("Location services are unavailable in this browser.");
      return;
    }
    setLocNotice("Locating you…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocNotice(null);
        setResults([]);
        onSelectPlace({
          name: "My Location",
          country: "GPS",
          latitude: Number(coords.latitude.toFixed(4)),
          longitude: Number(coords.longitude.toFixed(4)),
        });
      },
      () => setLocNotice("Location permission declined. Search or pick any city below."),
      { timeout: 8000 }
    );
  }

  function handleLaunchCustomVideo() {
    if (!exploreData || !onWatchVideo) return;
    const isDuel = Boolean(compareCityName && compareData);
    const templateId = isDuel ? "CITY_VERSUS_DUEL" : "CLEAN_WINDOW_BROADCAST";
    const userQuestion = isDuel
      ? `Compare ${exploreData.place.name} vs ${compareData!.place.name}`
      : `When is the cleanest window for ${exploreData.activityLabel} in ${exploreData.place.name}?`;
    const base: Omit<BroadcastVideoSpec, "narrationScript"> = {
      templateId,
      userQuestion,
      language: voiceLang,
      exploreData,
      compareData: isDuel ? compareData : null,
      audioBase64: null,
    };
    onWatchVideo({ ...base, narrationScript: buildNarrationScript(base) });
  }

  async function handleSpeakBrief() {
    if (speaking) {
      audioElRef.current?.pause();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    if (!exploreData) return;
    setVoiceBusy(true);
    try {
      const { bestWindow: bw, current: cur } = exploreData;
      const ensembleNote = exploreData.aiEnsemble
        ? ` Six ML and DL models show ${exploreData.aiEnsemble.consensusPct} percent consensus.`
        : "";
      const briefText =
        voiceLang === "hi-IN"
          ? `${exploreData.place.name} में ${exploreData.activityLabel} के लिए सबसे स्वच्छ समय ${bw.startHour} से ${bw.endHour} बजे तक है। अनुमानित पीएम 2.5 स्तर ${bw.avgPm25 ?? "उपलब्ध नहीं"} है, जो दिन के सबसे खराब घंटे से ${bw.exposureReductionPct} प्रतिशत कम है।`
          : `Overcast Clean Air update for ${exploreData.place.name}. Best window for ${exploreData.activityLabel} is ${bw.startHour} hundred to ${bw.endHour} hundred hours, averaging ${bw.avgPm25 ?? "unavailable"} micrograms PM2.5 — ${bw.exposureReductionPct} percent cleaner than peak hour. Current air is ${cur.category}.${ensembleNote}`;

      const v = await synthesizeVoice({
        text: briefText,
        voiceId: voiceLang === "hi-IN" ? "Kajal" : "Arjun",
        language: voiceLang,
      });
      if (v.audioBase64) {
        const audio = new Audio(`data:audio/mpeg;base64,${v.audioBase64}`);
        audioElRef.current = audio;
        audio.onplay = () => setSpeaking(true);
        audio.onended = () => setSpeaking(false);
        audio.onpause = () => setSpeaking(false);
        audio.play().catch(() => setSpeaking(false));
      } else if ("speechSynthesis" in window) {
        const u = new SpeechSynthesisUtterance(briefText);
        u.onstart = () => setSpeaking(true);
        u.onend = () => setSpeaking(false);
        window.speechSynthesis.speak(u);
      }
    } finally {
      setVoiceBusy(false);
    }
  }

  const all48 = exploreData?.hourly48?.length ? exploreData.hourly48 : exploreData?.hourly ?? [];
  const hasTomorrow = all48.some((s) => (s.dayOffset ?? 0) === 1);
  const slots = all48.filter((s) => (s.dayOffset ?? 0) === (hasTomorrow ? dayTab : 0));
  const maxPm = Math.max(40, ...slots.map((s) => s.pm25 ?? 0));
  const hoveredSlot =
    hoverHour != null
      ? slots.find((s) => s.hourLocal === hoverHour)
      : slots.find((s) => s.hourLocal === exploreData?.bestWindow.startHour) ?? slots[0];

  const ensemble = exploreData?.aiEnsemble;
  const maxBand = ensemble ? Math.max(20, ensemble.q90 * 1.15) : 100;

  return (
    <main className="edition explore-page">
      {/* User-First Hero */}
      <section className="explore-hero">
        <span className="tag">
          <i /> GLOBAL CLEAN AIR WINDOW · 48H MULTI-POLLUTANT · ~45 KM GLOBAL CAMS GRID
        </span>
        <h1>
          Know the cleanest hours to go outside — <em>anywhere on Earth</em>.
        </h1>
        <p>
          Search any city worldwide. Overcast scores 48-hour PM2.5, NO₂, O₃, UV, and boundary-layer inputs (~45 km global CAMS grid) with six experimental forecast estimators.
        </p>

        {/* Global Search + GPS */}
        <form className="explore-search-bar" onSubmit={handleSearch}>
          <div className="explore-input-wrap">
            <Search size={16} />
            <input
              type="search"
              aria-label="Search any city worldwide"
              placeholder="Search any city (e.g., Mumbai, Sydney, London, Surat, Tokyo)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button type="submit" className="theater-btn theater-btn--solid" disabled={searching}>
            <span>{searching ? "Searching…" : "Find Clean Air"}</span>
          </button>
          <button type="button" className="theater-btn" onClick={handleUseGps}>
            <Navigation size={14} />
            <span>Use My Location</span>
          </button>
        </form>

        {results.length > 1 && (
          <div className="explore-results" role="region" aria-label="Matching cities">
            {results.map((r, idx) => (
              <button
                key={`${r.name}-${r.latitude}-${idx}`}
                type="button"
                className={`explore-chip ${r.name === place.name && Math.abs(r.latitude - place.latitude) < 0.05 ? "is-active" : ""}`}
                onClick={() => {
                  onSelectPlace(r);
                  setResults([]);
                }}
              >
                <MapPin size={12} />
                <span>
                  {r.name}
                  {r.admin1 ? `, ${r.admin1}` : ""} · {r.country}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Saved Cities + Quick Global Cities */}
        <div className="explore-chips" aria-label="Popular and saved cities">
          {savedCities.map((c) => {
            const active = c.name === place.name && Math.abs(c.latitude - place.latitude) < 0.1;
            return (
              <button
                key={`saved-${c.name}`}
                type="button"
                className={`explore-chip explore-chip--saved ${active ? "is-active" : ""}`}
                onClick={() => {
                  setResults([]);
                  onSelectPlace(c);
                }}
              >
                ★ {c.name}
              </button>
            );
          })}
          {QUICK_CITIES.filter(
            (q) => !savedCities.some((s) => s.name === q.name && Math.abs(s.latitude - q.latitude) < 0.1)
          ).map((c) => {
            const active = c.name === place.name && Math.abs(c.latitude - place.latitude) < 0.1;
            return (
              <button
                key={c.name}
                type="button"
                className={`explore-chip ${active ? "is-active" : ""}`}
                onClick={() => {
                  setResults([]);
                  onSelectPlace(c);
                }}
              >
                {c.name}
              </button>
            );
          })}
        </div>
        {locNotice && <p className="explore-notice">{locNotice}</p>}
      </section>

      {/* 6 Activity Selector Pills */}
      <section className="explore-activities" aria-label="Choose outdoor activity">
        {ACTIVITIES.map(({ id, label, sub, Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={activity === id}
            className={`activity-pill ${activity === id ? "is-active" : ""}`}
            onClick={() => onSelectActivity(id)}
          >
            <Icon size={16} />
            <div>
              <strong>{label}</strong>
              <span>{sub}</span>
            </div>
          </button>
        ))}
      </section>

      {/* Hero Recommendation + Multi-Pollutant + PBL Strip */}
      <section className="panel-card explore-decision-card">
        <div className="explore-decision-top">
          <div>
            <span className="mono-tag">
              {place.name.toUpperCase()} ({place.country}) ·{" "}
              {exploreData?.activityLabel?.toUpperCase() ?? activity.toUpperCase()}
              {exploreData?.current.dominantPollutant
                ? ` · DOMINANT: ${exploreData.current.dominantPollutant}`
                : ""}
            </span>
            <h2>
              {loading
                ? `Checking 48-hour clean air for ${place.name}…`
                : exploreData?.bestWindow.headline ?? `Cleanest window for ${place.name}`}
            </h2>
            <p className="explore-advice">
              {exploreData?.bestWindow.advice ??
                "Evaluating local 48h multi-pollutant PM2.5 and planetary boundary-layer dispersion."}
            </p>
          </div>

          <div className="explore-voice-box">
            {exploreData && exploreData.bestWindow.exposureReductionPct > 0 && (
              <span className="explore-saving-pill mono">
                −{exploreData.bestWindow.exposureReductionPct}% PM2.5 vs worst hour
              </span>
            )}
            <div className="explore-voice-row">
              <button
                type="button"
                className="theater-btn"
                aria-pressed={isSaved}
                onClick={toggleSaveCity}
              >
                <Bookmark size={14} />
                <span>{isSaved ? "Saved ★" : "Save City"}</span>
              </button>
              <select
                aria-label="Briefing language"
                className="agent-voice-select"
                value={voiceLang}
                onChange={(e) => setVoiceLang(e.target.value as VoiceLanguage)}
              >
                <option value="en-IN">English</option>
                <option value="hi-IN">हिन्दी</option>
              </select>
              <button
                type="button"
                className="theater-btn theater-btn--solid"
                disabled={voiceBusy || !exploreData}
                onClick={handleSpeakBrief}
              >
                {speaking ? <Pause size={14} /> : <Volume2 size={14} />}
                <span>{speaking ? "Pause Voice" : "Hear AI Voice Brief"}</span>
              </button>
              {exploreData && onWatchVideo && (
                <button
                  type="button"
                  className="theater-btn theater-btn--solid"
                  onClick={handleLaunchCustomVideo}
                >
                  <Clapperboard size={14} />
                  <span>Watch Custom Video Brief</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Core 4 Telemetry Cards */}
        <div className="explore-stats-grid">
          <div className="explore-stat">
            <span>Current PM2.5</span>
            <strong className="mono">
              {exploreData?.current.pm25 != null ? `${exploreData.current.pm25} µg/m³` : "—"}
            </strong>
            <small>
              {exploreData?.current.category ?? "Loading"}
              {exploreData?.current.whoRatio != null ? ` · ${exploreData.current.whoRatio}× WHO` : ""}
            </small>
          </div>
          <div className="explore-stat">
            <span>US AQI · EU AQI</span>
            <strong className="mono">
              {exploreData?.current.usAqi ?? "—"}
              {exploreData?.current.europeanAqi != null ? ` · ${exploreData.current.europeanAqi}` : ""}
            </strong>
            <small>EPA / EEA live scale</small>
          </div>
          <div className="explore-stat">
            <span>Wind &amp; PBL Ceiling</span>
            <strong className="mono">
              <Wind size={13} />{" "}
              {exploreData?.current.windKmh != null ? `${exploreData.current.windKmh} km/h` : "—"}
            </strong>
            <small>
              {exploreData?.current.boundaryLayerM != null
                ? `${exploreData.current.boundaryLayerM}m PBL · ${inversionLabel(exploreData.current.inversionState)}`
                : exploreData?.current.tempC != null
                ? `${exploreData.current.tempC}°C`
                : "Live weather"}
            </small>
          </div>
          <div className="explore-stat">
            <span>Visibility &amp; UV</span>
            <strong className="mono">
              {exploreData?.current.visibilityKm != null ? `${exploreData.current.visibilityKm} km` : "—"}
            </strong>
            <small>
              UV {exploreData?.current.uvIndex ?? "—"}
              {exploreData?.current.humidityPct != null ? ` · RH ${exploreData.current.humidityPct}%` : ""}
            </small>
          </div>
        </div>

        {/* Real Atmospheric Chemistry & Physics Strip */}
        {exploreData && (
          <div className="explore-chem-strip mono" aria-label="Real-time atmospheric chemistry">
            <span>PM10: <b>{exploreData.current.pm10 ?? "—"}</b> µg/m³</span>
            <span>NO₂: <b>{exploreData.current.no2 ?? "—"}</b> µg/m³</span>
            <span>O₃: <b>{exploreData.current.o3 ?? "—"}</b> µg/m³</span>
            <span>SO₂: <b>{exploreData.current.so2 ?? "—"}</b> µg/m³</span>
            <span>CO: <b>{exploreData.current.co ?? "—"}</b> µg/m³</span>
            <span>Dust: <b>{exploreData.current.dust ?? "—"}</b> µg/m³</span>
            <span>AOD 550nm: <b>{exploreData.current.aod550 ?? "—"}</b></span>
            <span>CH₄: <b>{exploreData.current.methaneUgm3 ?? "—"}</b> µg/m³</span>
            <span>Elev: <b>{exploreData.current.elevationM ?? "—"}</b> m</span>
            <span>Pressure: <b>{exploreData.current.pressureHpa ?? "—"}</b> hPa</span>
          </div>
        )}

        <div className="explore-cta-row">
          <button type="button" className="theater-btn" onClick={onGoAgents}>
            <Sparkles size={14} />
            <span>Coordinate Squad / Send AWS SNS &amp; Voice Call</span>
            <ArrowRight size={14} />
          </button>
          <button type="button" className="theater-btn" onClick={onGoMap}>
            <MapPin size={14} />
            <span>Open 3D Air Map &amp; Places →</span>
          </button>
          {exploreData && onWatchVideo && (
            <button type="button" className="theater-btn" onClick={handleLaunchCustomVideo}>
              <Clapperboard size={14} />
              <span>Export Custom Video (.mp4)</span>
            </button>
          )}
          {exploreData && (
            <button
              type="button"
              className="theater-btn"
              onClick={() => downloadGlobalIcs(exploreData)}
            >
              <CalendarPlus size={14} />
              <span>Add Best Window (.ics)</span>
            </button>
          )}
          <select
            aria-label="Compare with another city"
            className="agent-voice-select"
            value={compareCityName}
            onChange={(e) => setCompareCityName(e.target.value)}
          >
            <option value="">Compare with another city…</option>
            {QUICK_CITIES.filter((c) => c.name !== place.name).map((c) => (
              <option key={c.name} value={c.name}>
                Compare vs {c.name}
              </option>
            ))}
          </select>
        </div>

        {/* Side-by-Side City Compare */}
        {compareCityName && (
          <div className="compare-city-box" aria-label="Side-by-side city comparison">
            <div className="compare-city-hdr">
              <strong className="mono">
                <Layers size={13} /> LIVE CITY COMPARISON · {place.name.toUpperCase()} vs {compareCityName.toUpperCase()}
              </strong>
              <button
                type="button"
                className="explore-chip"
                onClick={() => setCompareCityName("")}
              >
                Close
              </button>
            </div>
            {compareBusy ? (
              <p className="explore-advice">Fetching 48h CAMS + 6-model ensemble for {compareCityName}…</p>
            ) : (
              exploreData &&
              compareData && (
                <div className="compare-city-grid">
                  {[exploreData, compareData].map((cityResp) => {
                    const other = cityResp === exploreData ? compareData : exploreData;
                    const curWin =
                      (cityResp.bestWindow.avgPm25 ?? 999) <= (other.bestWindow.avgPm25 ?? 999);
                    return (
                      <article
                        key={cityResp.place.name}
                        className={`compare-city-card ${curWin ? "is-cleaner" : ""}`}
                      >
                        <header>
                          <strong>
                            {cityResp.place.name}, {cityResp.place.country}
                          </strong>
                          {curWin && <span className="explore-saving-pill mono">CLEANER WINDOW</span>}
                        </header>
                        <div className="compare-city-metrics mono">
                          <span>Now: <b>{cityResp.current.pm25 ?? "—"} µg/m³</b> ({cityResp.current.category})</span>
                          <span>Best: <b>{cityResp.bestWindow.startHour}:00–{cityResp.bestWindow.endHour}:00</b> ({cityResp.bestWindow.avgPm25 ?? "—"} µg/m³)</span>
                          <span>PBL: <b>{cityResp.current.boundaryLayerM ?? "—"} m</b> · {inversionLabel(cityResp.current.inversionState)}</span>
                          <span>6-Model AI: <b>{cityResp.aiEnsemble?.consensusPm25 ?? "—"} µg/m³</b> ({cityResp.aiEnsemble?.consensusPct ?? "—"}% agree)</span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )
            )}
          </div>
        )}
      </section>

      {/* Physiological 60-Min Lung Dose & Protection */}
      {exploreData?.lungDose && (
        <section className="panel-card explore-dose-card" aria-label="60-minute physiological lung dose">
          <div className="explore-chart-hdr">
            <div>
              <span className="mono-tag">
                PHYSIOLOGICAL INHALED DOSE (60 MIN) · VENTILATION {exploreData.lungDose.ventilationLMin} L/MIN
              </span>
              <h2>Inhaled PM2.5 Lung Load &amp; Protection</h2>
              <p>{exploreData.lungDose.note}</p>
            </div>
            {exploreData.lungDose.berkeleyEarthCigEqDay != null && (
              <div className="explore-hover-pill mono">
                <strong>≈ {exploreData.lungDose.berkeleyEarthCigEqDay} cig/day eq</strong>
                <span>Berkeley Earth 22 µg/m³ scale</span>
              </div>
            )}
          </div>

          <div className="dose-metrics-grid">
            <div className="dose-tile dose-tile--warn">
              <span>Worst Hour Dose</span>
              <strong className="mono">{exploreData.lungDose.doseWorstHourUg ?? "—"} µg</strong>
              <small>Unprotected peak hour</small>
            </div>
            <div className="dose-tile">
              <span>Right Now</span>
              <strong className="mono">{exploreData.lungDose.doseNowUg ?? "—"} µg</strong>
              <small>Current ambient 60m load</small>
            </div>
            <div className="dose-tile dose-tile--good">
              <span>Cleanest Window</span>
              <strong className="mono">{exploreData.lungDose.doseBestWindowUg ?? "—"} µg</strong>
              <small>
                {exploreData.lungDose.microgramsSavedUg != null
                  ? `Saves ${exploreData.lungDose.microgramsSavedUg} µg vs worst`
                  : "Best 2h window"}
              </small>
            </div>
            <div className="dose-tile">
              <span>With N95 Respirator</span>
              <strong className="mono">{exploreData.lungDose.n95ProtectedDoseUg ?? "—"} µg</strong>
              <small>95% particle filtration</small>
            </div>
          </div>
        </section>
      )}

      {/* Source Attribution + 72h Trend + NASA EONET Live Hazard Watch */}
      {(exploreData?.sourceFingerprint || exploreData?.history72 || exploreData?.nasaHazards) && (
        <section className="explore-science-grid" aria-label="Pollution source attribution and satellite watch">
          <article className="panel-card explore-science-card">
            <span className="mono-tag">
              SOURCE ATTRIBUTION FINGERPRINT · FINE FRACTION {exploreData.sourceFingerprint?.fineFractionPct ?? "—"}%
            </span>
            <h2>{exploreData.sourceFingerprint?.primaryDiagnosis ?? "Atmospheric Source Breakdown"}</h2>
            <p className="explore-advice">
              {exploreData.sourceFingerprint?.explanation ??
                "Combustion, crustal dust, and secondary photochemical aerosols scored from live ratios."}
            </p>

            {exploreData.sourceFingerprint?.breakdown && (
              <div className="source-bars">
                {exploreData.sourceFingerprint.breakdown.map((b) => (
                  <div key={b.source} className="source-bar-item">
                    <div className="source-bar-hdr">
                      <strong>{b.source}</strong>
                      <span className="mono">{b.sharePct}%</span>
                    </div>
                    <div className="ai-attn-track">
                      <div className="ai-attn-fill" style={{ width: `${Math.min(100, b.sharePct)}%` }} />
                    </div>
                    <small>{b.evidence}</small>
                  </div>
                ))}
              </div>
            )}

            {exploreData.history72 && exploreData.history72.points.length > 2 && (() => {
              const pts = exploreData.history72.points;
              const vals = pts.map((p) => p.pm25 ?? exploreData.history72?.avgPm25 ?? 15);
              const hi = Math.max(15, ...vals);
              const poly = vals
                .map((v, idx) => {
                  const x = Math.round((idx / Math.max(1, vals.length - 1)) * 420);
                  const y = Math.round(58 - (v / hi) * 48);
                  return `${x},${y}`;
                })
                .join(" ");
              const anom = exploreData.history72.anomalyPct;
              return (
                <div className="history72-box">
                  <div className="history72-hdr mono">
                    <span>PAST 72H TREND · AVG {exploreData.history72.avgPm25 ?? "—"} µg/m³ (MIN {exploreData.history72.minPm25 ?? "—"} / MAX {exploreData.history72.maxPm25 ?? "—"})</span>
                    {anom != null && (
                      <b style={{ color: anom > 10 ? "#C2591A" : "#146C43" }}>
                        {anom >= 0 ? `+${anom}%` : `${anom}%`} vs 72h avg
                      </b>
                    )}
                  </div>
                  <svg viewBox="0 0 420 66" className="history72-svg" role="img" aria-label="72 hour PM2.5 trend sparkline">
                    <polyline fill="none" stroke="#146C43" strokeWidth="2.5" strokeLinejoin="round" points={poly} />
                  </svg>
                </div>
              );
            })()}
          </article>

          <article className="panel-card explore-science-card" aria-label="NASA EONET live hazard watch">
            <span className="mono-tag">
              <Flame size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
              NASA EARTH OBSERVATORY (EONET) · LIVE SATELLITE HAZARD WATCH
            </span>
            <h2>Nearby Wildfires, Dust &amp; Smoke Plumes</h2>
            <p className="explore-advice">
              Cross-checking active NASA EONET open Earth-observing events (last 14 days) against {place.name}&apos;s wind corridor.
            </p>
            {exploreData.nasaHazards && exploreData.nasaHazards.length > 0 ? (
              <ul className="nasa-hazard-list">
                {exploreData.nasaHazards.map((h) => (
                  <li key={h.id} className="nasa-hazard-item">
                    <div>
                      <strong>{h.title}</strong>
                      <small className="mono">
                        {h.category} · {Math.round(h.distanceKm)} km away · {h.dateIso.slice(0, 10)}
                      </small>
                    </div>
                    {h.link && (
                      <a href={h.link} target="_blank" rel="noreferrer" className="explore-chip">
                        NASA EONET →
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="nasa-clear-box">
                <strong className="mono">ALL CLEAR WITHIN REGIONAL CORRIDOR</strong>
                <p>
                  No active NASA EONET wildfires, severe dust storms, or volcanic smoke events detected near {place.name} in the past 14 days.
                </p>
              </div>
            )}
          </article>
        </section>
      )}

      {/* Live 6-Model ML + DL Forecasting Arena */}
      {ensemble && (
        <section className="panel-card explore-ai-card" aria-label="Live 6-model ML and Deep Learning ensemble">
          <div className="explore-chart-hdr">
            <div>
              <span className="mono-tag">
                SIX EXPERIMENTAL FORECAST ESTIMATORS · 72H HISTORICAL COMPARISON
              </span>
              <h2>
                <Cpu size={18} style={{ verticalAlign: "middle", marginRight: 6 }} />
                Six Experimental Forecast Estimators
              </h2>
              <p>
                Compares 6 lightweight estimators over the 48-hour ~45 km global CAMS forecast and 72-hour historical comparison.
              </p>
            </div>
            <div className="explore-hover-pill mono">
              <strong>Consensus {ensemble.consensusPm25} µg/m³</strong>
              <span>{ensemble.consensusPct}% agreement</span>
              <b style={{ color: ensemble.conformalSafe ? "#146C43" : "#C2591A" }}>
                {ensemble.conformalSafe ? "BELOW DAILY GATE" : "ELEVATED PLUME"}
              </b>
            </div>
          </div>

          <div className="ai-models-grid">
            {ensemble.models.map((m) => {
              const leftPct = Math.min(85, Math.max(4, (m.q10 / maxBand) * 100));
              const widthPct = Math.max(8, ((m.q90 - m.q10) / maxBand) * 100);
              const pointPct = Math.min(96, Math.max(6, (m.predictedPm25 / maxBand) * 100));
              return (
                <article key={m.modelId} className={`ai-model-card ${m.bestInCity ? "is-winner" : ""}`}>
                  <header>
                    <span className="ai-paradigm-badge mono">{paradigmLabel(m.paradigm)}</span>
                    {m.bestInCity ? (
                      <span className="ai-winner-badge mono">72h CITY WINNER ★</span>
                    ) : (
                      <span className="mono">{Math.round(m.weight * 100)}% wt · {m.latencyMs} ms</span>
                    )}
                  </header>
                  <strong>{m.name}</strong>
                  <div className="ai-model-num mono">
                    <b>{m.predictedPm25} µg/m³</b>
                    <small>q10–q90: {m.q10}–{m.q90}</small>
                  </div>
                  <div className="ai-band-track" aria-hidden="true">
                    <span
                      className="ai-band-range"
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    />
                    <span className="ai-band-dot" style={{ left: `${pointPct}%` }} />
                  </div>
                  {m.backtestMae != null && (
                    <div className="ai-backtest-line mono">
                      72h Backtest: MAE {m.backtestMae} · RMSE {m.backtestRmse ?? "—"}
                      {m.skillVsPersistencePct != null
                        ? ` (${m.skillVsPersistencePct >= 0 ? "+" : ""}${m.skillVsPersistencePct}% vs persistence)`
                        : ""}
                    </div>
                  )}
                  <p>{m.summary}</p>
                </article>
              );
            })}
          </div>

          <div className="ai-attention-box">
            <div className="mono" style={{ fontSize: 11, color: "var(--sub)", marginBottom: 8 }}>
              TFT MULTI-HEAD ATTENTION · LIVE PHYSICAL DRIVER ATTRIBUTION
            </div>
            <div className="ai-attention-bars">
              {ensemble.attentionDrivers.map((d) => (
                <div key={d.feature} className="ai-attn-row">
                  <span className="ai-attn-lbl">{d.feature}</span>
                  <div className="ai-attn-track">
                    <div
                      className={`ai-attn-fill ${d.direction === "DISPERSING_PM" ? "is-good" : d.direction === "INCREASING_PM" ? "is-warn" : ""}`}
                      style={{ width: `${d.weightPct}%` }}
                    />
                  </div>
                  <strong className="mono">{d.weightPct}%</strong>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Interactive 24h / 48h Clean-Air Timeline */}
      {slots.length > 0 && (
        <section className="panel-card explore-chart-card" aria-label="48-hour clean air timeline">
          <div className="explore-chart-hdr">
            <div>
              <h2>{dayTab === 0 ? "Today · 24-Hour Clean-Air Window" : "Tomorrow · 24–48h Forecast Window"}</h2>
              <p>Hover or tap any hour to inspect PM2.5, boundary-layer height, wind, and suitability.</p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              {hasTomorrow && (
                <div className="segmented-control" role="group" aria-label="Forecast day">
                  <button
                    type="button"
                    aria-pressed={dayTab === 0}
                    className={`seg-btn ${dayTab === 0 ? "seg-btn--active" : ""}`}
                    onClick={() => {
                      setDayTab(0);
                      setHoverHour(null);
                    }}
                  >
                    Today (0–24h)
                  </button>
                  <button
                    type="button"
                    aria-pressed={dayTab === 1}
                    className={`seg-btn ${dayTab === 1 ? "seg-btn--active" : ""}`}
                    onClick={() => {
                      setDayTab(1);
                      setHoverHour(null);
                    }}
                  >
                    Tomorrow (24–48h)
                  </button>
                </div>
              )}
              {hoveredSlot && (
                <div className="explore-hover-pill mono">
                  <strong>{hoveredSlot.timeLabel}</strong>
                  <span>{hoveredSlot.pm25 ?? "—"} µg/m³</span>
                  {hoveredSlot.boundaryLayerM != null && <span>PBL {hoveredSlot.boundaryLayerM}m</span>}
                  <span>AQI {hoveredSlot.usAqi ?? "—"}</span>
                  <span>{hoveredSlot.tempC != null ? `${hoveredSlot.tempC}°C` : "—"}</span>
                  <b style={{ color: suitColor(hoveredSlot.suitability) }}>
                    {hoveredSlot.suitability}
                  </b>
                </div>
              )}
            </div>
          </div>

          <div className="explore-svg-wrap">
            <svg viewBox="0 0 820 200" className="explore-svg" role="img" aria-label="Hourly PM2.5 bar chart">
              {slots.map((s, idx) => {
                const bw = 28;
                const gap = 5;
                const x = 18 + idx * (bw + gap);
                const hPx = s.pm25 != null ? Math.max(10, Math.round((s.pm25 / maxPm) * 138)) : 12;
                const y = 160 - hPx;
                const inBest =
                  dayTab === 0 &&
                  exploreData != null &&
                  s.hourLocal >= exploreData.bestWindow.startHour &&
                  s.hourLocal < exploreData.bestWindow.endHour;
                const isHov = hoveredSlot?.hourLocal === s.hourLocal;
                return (
                  <g
                    key={`${dayTab}-${s.hourLocal}`}
                    tabIndex={0}
                    role="button"
                    aria-label={`${s.timeLabel}: ${s.pm25 ?? "unavailable"} µg/m³, ${s.suitability}`}
                    onMouseEnter={() => setHoverHour(s.hourLocal)}
                    onFocus={() => setHoverHour(s.hourLocal)}
                    onClick={() => setHoverHour(s.hourLocal)}
                    style={{ cursor: "pointer" }}
                  >
                    {inBest && (
                      <rect
                        x={x - 2}
                        y={10}
                        width={bw + 4}
                        height={154}
                        rx={6}
                        fill="#146C43"
                        fillOpacity="0.1"
                      />
                    )}
                    <rect
                      x={x}
                      y={y}
                      width={bw}
                      height={hPx}
                      rx={5}
                      fill={suitColor(s.suitability)}
                      opacity={isHov || inBest ? 1 : 0.72}
                      stroke={isHov ? "#111614" : "none"}
                      strokeWidth={1.5}
                    />
                    {idx % 3 === 0 && (
                      <text x={x + bw / 2} y={182} textAnchor="middle" className="t-tiny" fill="#4E5852">
                        {s.timeLabel}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </section>
      )}

      {/* Practical Tailored Guidance */}
      <section className="explore-guidance-grid" aria-label="Personalized clean-air guidance">
        {(exploreData?.guidance ?? []).map((tip, i) => (
          <article key={i} className="panel-card explore-guide-card">
            <span className="mono">0{i + 1} · ACTION GUIDANCE</span>
            <p>{tip}</p>
          </article>
        ))}
      </section>
    </main>
  );
};
