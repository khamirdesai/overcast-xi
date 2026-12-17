import React, { useState } from "react";
import {
  Activity,
  ArrowRight,
  Baby,
  Bike,
  HeartPulse,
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
import { searchPlaces, synthesizeVoice } from "../api.js";

interface Props {
  place: GeoPlace;
  activity: ActivityProfileId;
  exploreData: GlobalExploreResponse | null;
  loading: boolean;
  onSelectPlace: (place: GeoPlace) => void;
  onSelectActivity: (activity: ActivityProfileId) => void;
  onGoAgents: () => void;
  onGoMap: () => void;
}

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

export const ExploreView: React.FC<Props> = ({
  place,
  activity,
  exploreData,
  loading,
  onSelectPlace,
  onSelectActivity,
  onGoAgents,
  onGoMap,
}) => {
  const [query, setQuery] = useState<string>("");
  const [results, setResults] = useState<GeoPlace[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [locNotice, setLocNotice] = useState<string | null>(null);
  const [hoverHour, setHoverHour] = useState<number | null>(null);
  const [voiceLang, setVoiceLang] = useState<VoiceLanguage>("en-IN");
  const [voiceBusy, setVoiceBusy] = useState<boolean>(false);
  const [speaking, setSpeaking] = useState<boolean>(false);
  const audioElRef = React.useRef<HTMLAudioElement | null>(null);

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
      const briefText =
        voiceLang === "hi-IN"
          ? `${exploreData.place.name} में ${exploreData.activityLabel} के लिए सबसे स्वच्छ समय ${bw.startHour} से ${bw.endHour} बजे तक है। अनुमानित पीएम 2.5 स्तर ${bw.avgPm25 ?? "उपलब्ध नहीं"} है, जो दिन के सबसे खराब घंटे से ${bw.exposureReductionPct} प्रतिशत कम है।`
          : `Overcast Clean Air update for ${exploreData.place.name}. Best window for ${exploreData.activityLabel} is ${bw.startHour} hundred to ${bw.endHour} hundred hours, averaging ${bw.avgPm25 ?? "unavailable"} micrograms PM2.5 — ${bw.exposureReductionPct} percent cleaner than peak hour. Current air is ${cur.category}.`;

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

  const slots = exploreData?.hourly ?? [];
  const maxPm = Math.max(40, ...slots.map((s) => s.pm25 ?? 0));
  const hoveredSlot =
    hoverHour != null
      ? slots.find((s) => s.hourLocal === hoverHour)
      : slots.find((s) => s.hourLocal === exploreData?.bestWindow.startHour) ?? slots[0];

  return (
    <main className="edition explore-page">
      {/* User-First Hero */}
      <section className="explore-hero">
        <span className="tag">
          <i /> GLOBAL CLEAN AIR WINDOW · 24-HOUR ACTIVITY PLANNER
        </span>
        <h1>
          Know the cleanest hours to go outside — <em>anywhere on Earth</em>.
        </h1>
        <p>
          Pick any city and what you’re doing today. Overcast scores 24-hour PM2.5, UV, and wind dispersion in real time and delivers live voice briefings.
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

        {/* Quick Global Cities */}
        <div className="explore-chips" aria-label="Popular global cities">
          {QUICK_CITIES.map((c) => {
            const active =
              c.name === place.name && Math.abs(c.latitude - place.latitude) < 0.1;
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

      {/* Hero Recommendation + Current Conditions */}
      <section className="panel-card explore-decision-card">
        <div className="explore-decision-top">
          <div>
            <span className="mono-tag">
              {place.name.toUpperCase()} ({place.country}) · {exploreData?.activityLabel?.toUpperCase() ?? activity.toUpperCase()}
            </span>
            <h2>
              {loading
                ? `Checking 24-hour clean air for ${place.name}…`
                : exploreData?.bestWindow.headline ?? `Cleanest window for ${place.name}`}
            </h2>
            <p className="explore-advice">
              {exploreData?.bestWindow.advice ??
                "Evaluating local hourly PM2.5 and wind dispersion curves."}
            </p>
          </div>

          <div className="explore-voice-box">
            {exploreData && exploreData.bestWindow.exposureReductionPct > 0 && (
              <span className="explore-saving-pill mono">
                −{exploreData.bestWindow.exposureReductionPct}% PM2.5 vs worst hour
              </span>
            )}
            <div className="explore-voice-row">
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
            </div>
          </div>
        </div>

        {/* Live Telemetry Strip */}
        <div className="explore-stats-grid">
          <div className="explore-stat">
            <span>Current PM2.5</span>
            <strong className="mono">
              {exploreData?.current.pm25 != null ? `${exploreData.current.pm25} µg/m³` : "—"}
            </strong>
            <small>{exploreData?.current.category ?? "Loading"}</small>
          </div>
          <div className="explore-stat">
            <span>US AQI</span>
            <strong className="mono">{exploreData?.current.usAqi ?? "—"}</strong>
            <small>EPA scale</small>
          </div>
          <div className="explore-stat">
            <span>Wind Dispersion</span>
            <strong className="mono">
              <Wind size={13} />{" "}
              {exploreData?.current.windKmh != null ? `${exploreData.current.windKmh} km/h` : "—"}
            </strong>
            <small>
              {exploreData?.current.tempC != null ? `${exploreData.current.tempC}°C` : "Live weather"}
            </small>
          </div>
          <div className="explore-stat">
            <span>UV Index</span>
            <strong className="mono">{exploreData?.current.uvIndex ?? "—"}</strong>
            <small>Peak solar check</small>
          </div>
        </div>

        <div className="explore-cta-row">
          <button type="button" className="theater-btn" onClick={onGoAgents}>
            <Sparkles size={14} />
            <span>Coordinate Squad / Send AWS SNS &amp; Voice Call</span>
            <ArrowRight size={14} />
          </button>
          <button type="button" className="theater-btn" onClick={onGoMap}>
            <MapPin size={14} />
            <span>Open 3D Air Map &amp; Wind Twin →</span>
          </button>
        </div>
      </section>

      {/* Interactive 24-Hour Clean-Air Timeline */}
      {slots.length > 0 && (
        <section className="panel-card explore-chart-card" aria-label="24-hour clean air timeline">
          <div className="explore-chart-hdr">
            <div>
              <h2>24-Hour Clean-Air Window</h2>
              <p>Hover or tap any hour to compare PM2.5 and activity suitability.</p>
            </div>
            {hoveredSlot && (
              <div className="explore-hover-pill mono">
                <strong>{hoveredSlot.timeLabel}</strong>
                <span>{hoveredSlot.pm25 ?? "—"} µg/m³</span>
                <span>AQI {hoveredSlot.usAqi ?? "—"}</span>
                <span>{hoveredSlot.tempC != null ? `${hoveredSlot.tempC}°C` : "—"}</span>
                <b style={{ color: suitColor(hoveredSlot.suitability) }}>
                  {hoveredSlot.suitability}
                </b>
              </div>
            )}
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
                  exploreData != null &&
                  s.hourLocal >= exploreData.bestWindow.startHour &&
                  s.hourLocal < exploreData.bestWindow.endHour;
                const isHov = hoveredSlot?.hourLocal === s.hourLocal;
                return (
                  <g
                    key={s.hourLocal}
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
