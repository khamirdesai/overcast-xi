import React, { useEffect, useRef, useState } from "react";
import {
  Clapperboard,
  Download,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { GlobalExploreResponse, VoiceLanguage } from "@overcast-xi/shared";
import { fetchGlobalExplore, searchPlaces, synthesizeVoice } from "../api.js";
import { renderBroadcastFrame, TEMPLATE_META } from "../video/broadcastTemplates.js";
import {
  disposeRealWorldBackdrop,
  onRealWorldIdle,
  prepareRealWorldBackdrop,
  syncRealWorldFrame,
} from "../video/realWorldMapBackdrop.js";
import { exportBroadcastVideo } from "../video/videoExporter.js";
import {
  type BroadcastTemplateId,
  type BroadcastVideoSpec,
  buildNarrationScript,
  pickTemplateForQuestion,
  resolveWeatherMood,
  type VideoAspect,
  WEATHER_MOOD_LABELS,
  type WeatherMood,
} from "../video/videoTypes.js";

interface Props {
  initialSpec: BroadcastVideoSpec;
  onClose: () => void;
}

const TEMPLATE_ORDER: BroadcastTemplateId[] = [
  "CLEAN_WINDOW_BROADCAST",
  "CITY_VERSUS_DUEL",
  "POLLUTION_FORENSICS",
  "ML_DL_MODEL_ARENA",
  "SQUAD_DISPATCH_ALERT",
];

const MOOD_ORDER: WeatherMood[] = [
  "AUTO",
  "HAZE_POLLUTION",
  "CLEAR",
  "WIND_FLOW",
  "RAIN_STORM",
  "SNOWFALL",
];

export const BroadcastVideoModal: React.FC<Props> = ({ initialSpec, onClose }) => {
  const [spec, setSpec] = useState<BroadcastVideoSpec>(initialSpec);
  const [aspect, setAspect] = useState<VideoAspect>("16:9");
  const [playing, setPlaying] = useState<boolean>(true);
  const [muted, setMuted] = useState<boolean>(false);
  const [durationSec, setDurationSec] = useState<number>(12);
  const [tSec, setTSec] = useState<number>(0);
  const [questionInput, setQuestionInput] = useState<string>("");
  const [voiceLoading, setVoiceLoading] = useState<boolean>(false);
  const [exportPct, setExportPct] = useState<number | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const specRef = useRef<BroadcastVideoSpec>(spec);
  const durRef = useRef<number>(durationSec);
  const tRef = useRef<number>(tSec);
  const exportActive = useRef(false);
  specRef.current = spec;
  durRef.current = durationSec;
  tRef.current = tSec;

  const width = aspect === "16:9" ? 1280 : 720;
  const height = aspect === "16:9" ? 720 : 1280;
  const exporting = exportPct !== null;
  const pausedTime = playing ? null : tSec;

  useEffect(() => () => {
    if (!exportActive.current) disposeRealWorldBackdrop();
  }, []);

  // Only the exporter may move the shared maps while encoding. A late tile
  // or voice response must never jump the export back to the preview clock.
  useEffect(() => {
    if (exporting) return;
    let cancelled = false;
    void prepareRealWorldBackdrop(specRef.current, width, height).then(() => {
      if (cancelled || exportActive.current) return;
      const ctx = canvasRef.current?.getContext("2d");
      if (ctx) renderBroadcastFrame(ctx, tRef.current, durRef.current, specRef.current, width, height);
    });
    return () => { cancelled = true; };
  }, [spec.exploreData, spec.compareData, spec.templateId, spec.weatherMood, spec.userQuestion, width, height, exporting]);

  // Ensure compareData exists whenever CITY_VERSUS_DUEL is active
  useEffect(() => {
    if (spec.templateId !== "CITY_VERSUS_DUEL" || spec.compareData) return;
    let cancelled = false;
    const isSydney = spec.exploreData.place.name.toLowerCase().includes("sydney");
    const fallbackTarget = isSydney
      ? { name: "Mumbai", country: "India", latitude: 19.076, longitude: 72.8777 }
      : { name: "Sydney", country: "Australia", latitude: -33.8688, longitude: 151.2093 };

    void fetchGlobalExplore({
      lat: fallbackTarget.latitude,
      lon: fallbackTarget.longitude,
      name: fallbackTarget.name,
      country: fallbackTarget.country,
      activity: spec.exploreData.activity,
    })
      .then((cmp) => {
        if (cancelled) return;
        setSpec((prev) => {
          const nextBase = { ...prev, compareData: cmp, audioBase64: null };
          return { ...nextBase, narrationScript: buildNarrationScript(nextBase) };
        });
      })
      .catch(() => {
        // Fallback to WHO guideline comparison built into template
      });
    return () => {
      cancelled = true;
    };
  }, [spec.templateId, spec.compareData, spec.exploreData]);

  // Synthesize synchronized Amazon Polly narration when script/language lacks cached audio
  useEffect(() => {
    let cancelled = false;
    if (spec.audioBase64) return;
    setVoiceLoading(true);
    void synthesizeVoice({
      text: spec.narrationScript.slice(0, 620),
      voiceId: spec.language === "hi-IN" ? "Kajal" : "Arjun",
      language: spec.language,
    })
      .then((v) => {
        if (cancelled) return;
        if (v.audioBase64) {
          setSpec((prev) => ({ ...prev, audioBase64: v.audioBase64 ?? null }));
        }
      })
      .catch(() => {
        // Visual timeline continues smoothly even if voice is unreachable
      })
      .finally(() => {
        if (!cancelled) setVoiceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [spec.narrationScript, spec.language, spec.audioBase64]);

  // Bind HTMLAudioElement when audioBase64 arrives
  useEffect(() => {
    audioElRef.current?.pause();
    audioElRef.current = null;
    if (!spec.audioBase64) return;
    const audio = new Audio(`data:audio/mpeg;base64,${spec.audioBase64}`);
    audio.muted = muted;
    audioElRef.current = audio;
    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 1) {
        setDurationSec(Math.max(12, Math.min(22, Math.ceil(audio.duration + 0.5))));
      }
    };
    if (playing) {
      audio.currentTime = Math.min(tRef.current, audio.duration || 0);
      void audio.play().catch(() => {
        // Ignore browser autoplay gate
      });
    }
    return () => {
      audio.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.audioBase64]);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.muted = muted;
    }
  }, [muted]);

  // A paused preview also needs the new camera frame after a seek.
  useEffect(() => {
    if (exporting) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (pausedTime !== null) {
      let cancelled = false;
      const repaint = () => {
        if (!cancelled && !exportActive.current)
          renderBroadcastFrame(ctx, pausedTime, durationSec, spec, width, height);
      };
      void syncRealWorldFrame(spec, pausedTime, durationSec, width, height).then(repaint);
      const unsubscribe = onRealWorldIdle(repaint);
      return () => {
        cancelled = true;
        unsubscribe();
      };
    }
    renderBroadcastFrame(ctx, tRef.current, durRef.current, specRef.current, width, height);

    let raf = 0;
    let lastNow = performance.now();

    const tick = (now: number) => {
      if (exportActive.current) return;
      const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;
      let nextT = tRef.current + dt;
      if (nextT >= durRef.current) {
        nextT = durRef.current;
        tRef.current = nextT;
        setTSec(nextT);
        renderBroadcastFrame(ctx, nextT, durRef.current, specRef.current, width, height);
        setPlaying(false);
        return;
      }
      tRef.current = nextT;
      setTSec(nextT);
      renderBroadcastFrame(ctx, nextT, durRef.current, specRef.current, width, height);
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pausedTime, spec, durationSec, width, height, exporting]);

  function togglePlay() {
    if (playing) {
      audioElRef.current?.pause();
      setPlaying(false);
      return;
    }
    const restart = tRef.current >= durRef.current - 0.08;
    const startAt = restart ? 0 : tRef.current;
    if (restart) setTSec(0);
    tRef.current = startAt;
    if (audioElRef.current) {
      audioElRef.current.currentTime = startAt;
      void audioElRef.current.play().catch(() => {});
    }
    setPlaying(true);
  }

  function scrubTo(nextT: number) {
    tRef.current = nextT;
    setTSec(nextT);
    if (audioElRef.current) {
      audioElRef.current.currentTime = nextT;
    }
  }

  function selectTemplate(templateId: BroadcastTemplateId) {
    setExportNote(null);
    setTSec(0);
    tRef.current = 0;
    setSpec((prev) => {
      const nextBase = { ...prev, templateId, audioBase64: null };
      return { ...nextBase, narrationScript: buildNarrationScript(nextBase) };
    });
    setPlaying(true);
  }

  function selectLanguage(language: VoiceLanguage) {
    setExportNote(null);
    setTSec(0);
    tRef.current = 0;
    setSpec((prev) => {
      const nextBase = { ...prev, language, audioBase64: null };
      return { ...nextBase, narrationScript: buildNarrationScript(nextBase) };
    });
    setPlaying(true);
  }

  async function handleRegenerateFromQuestion(e: React.FormEvent) {
    e.preventDefault();
    const q = questionInput.trim();
    if (!q) return;
    setQuestionInput("");
    setExportNote(null);

    const cmpMatch = /compare\s+([a-z\s]{2,24}?)\s+(?:vs|and|with)\s+([a-z\s]{2,24})/i.exec(q);
    let nextExplore = spec.exploreData;
    let nextCompare = spec.compareData ?? null;

    if (cmpMatch) {
      try {
        const [g1, g2] = await Promise.all([
          searchPlaces(cmpMatch[1].trim()),
          searchPlaces(cmpMatch[2].trim()),
        ]);
        const p1 = g1.places[0];
        const p2 = g2.places[0];
        if (p1 && p2) {
          const [e1, e2] = await Promise.all([
            fetchGlobalExplore({
              lat: p1.latitude,
              lon: p1.longitude,
              name: p1.name,
              country: p1.country,
              activity: spec.exploreData.activity,
            }),
            fetchGlobalExplore({
              lat: p2.latitude,
              lon: p2.longitude,
              name: p2.name,
              country: p2.country,
              activity: spec.exploreData.activity,
            }),
          ]);
          nextExplore = e1;
          nextCompare = e2;
        }
      } catch {
        // Keep current explore/compare cities if search fails
      }
    }

    const templateId = pickTemplateForQuestion(q, Boolean(cmpMatch));
    const language: VoiceLanguage = /\bhindi|हिन्दी/.test(q.toLowerCase()) ? "hi-IN" : spec.language;
    const nextBase: Omit<BroadcastVideoSpec, "narrationScript"> = {
      templateId,
      userQuestion: q,
      language,
      exploreData: nextExplore,
      compareData: nextCompare,
      squadHeadline: spec.squadHeadline,
      audioBase64: null,
    };
    setTSec(0);
    tRef.current = 0;
    setSpec({ ...nextBase, narrationScript: buildNarrationScript(nextBase) });
    setPlaying(true);
  }

  async function handleExportVideo() {
    if (exportPct !== null) return;
    exportActive.current = true;
    setPlaying(false);
    audioElRef.current?.pause();
    setExportNote(null);
    setExportPct(1);
    try {
      const res = await exportBroadcastVideo(
        specRef.current,
        aspect,
        durRef.current,
        specRef.current.audioBase64,
        (pct) => setExportPct(pct)
      );
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement("a");
      const slug = spec.exploreData.place.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-");
      a.href = url;
      a.download = `overcast-xi-${slug}-${aspect === "9:16" ? "reels" : "16x9"}.${res.ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setExportNote(
        `Exported ${Math.round(res.blob.size / 1024)} KB .${res.ext.toUpperCase()} (${res.engine})`
      );
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : "Export failed");
    } finally {
      exportActive.current = false;
      if (!canvasRef.current) disposeRealWorldBackdrop();
      setExportPct(null);
    }
  }

  return (
    <div
      className="bvid-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Overcast XI Parametric Broadcast Video Studio"
    >
      <div className="bvid-modal">
        <header className="bvid-hdr">
          <div className="bvid-title-wrap">
            <span className="bvid-live-dot" />
            <div>
              <strong>
                <Clapperboard size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
                Parametric Broadcast Video Studio · {spec.exploreData.place.name}
              </strong>
              <small className="mono">
                {TEMPLATE_META[spec.templateId].badge} · 3D LIVE: {resolveWeatherMood(spec)} · {aspect} · Amazon Polly ({spec.language})
                {voiceLoading ? " · Synthesizing Audio…" : ""}
              </small>
            </div>
          </div>
          <div className="bvid-hdr-actions">
            <div className="segmented-control" role="group" aria-label="Video aspect ratio" inert={exporting}>
              {(["16:9", "9:16"] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-pressed={aspect === a}
                  className={`seg-btn ${aspect === a ? "seg-btn--active" : ""}`}
                  onClick={() => setAspect(a)}
                >
                  {a === "16:9" ? "16:9 Wide" : "9:16 Reels"}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="theater-btn"
              disabled={exporting}
              onClick={() => selectLanguage(spec.language === "en-IN" ? "hi-IN" : "en-IN")}
            >
              {spec.language === "en-IN" ? "EN (Arjun)" : "हिन्दी (Kajal)"}
            </button>
            <button
              type="button"
              className="bvid-close-btn"
              aria-label="Close Video Studio"
              onClick={() => {
                audioElRef.current?.pause();
                onClose();
              }}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Template Selector Strip + 3D Weather Simulation Moods */}
        <div className="bvid-toolbar-stack" inert={exporting}>
          <div className="bvid-templates" role="toolbar" aria-label="Broadcast video templates">
            {TEMPLATE_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={spec.templateId === id}
                className={`explore-chip ${spec.templateId === id ? "is-active" : ""}`}
                onClick={() => selectTemplate(id)}
              >
                {TEMPLATE_META[id].title}
              </button>
            ))}
          </div>
          <div className="bvid-moods" role="toolbar" aria-label="3D weather simulation atmosphere">
            <span className="mono bvid-mood-lbl">3D ATMOSPHERE:</span>
            {MOOD_ORDER.map((m) => {
              const active = (spec.weatherMood ?? "AUTO") === m;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  className={`explore-chip ${active ? "is-active" : ""}`}
                  onClick={() => setSpec((prev) => ({ ...prev, weatherMood: m }))}
                >
                  {WEATHER_MOOD_LABELS[m]}
                </button>
              );
            })}
          </div>
        </div>

        {/* 60 FPS Canvas Stage */}
        <div className={`bvid-stage ${aspect === "9:16" ? "is-portrait" : ""}`}>
          <canvas ref={canvasRef} width={width} height={height} className="bvid-canvas" />
        </div>

        {/* Playback Controls + Question Prompt + Export MP4 */}
        <div className="bvid-controls" inert={exporting}>
          <div className="bvid-scrub-row">
            <button type="button" className="theater-btn theater-btn--solid" onClick={togglePlay}>
              {playing ? <Pause size={14} /> : <Play size={14} />}
              <span>{playing ? "Pause" : "Play"}</span>
            </button>
            <button
              type="button"
              className="theater-btn"
              aria-label="Restart video"
              onClick={() => {
                scrubTo(0);
                setPlaying(true);
              }}
            >
              <RotateCcw size={14} />
            </button>
            <input
              type="range"
              aria-label="Video timeline scrubber"
              min={0}
              max={durationSec}
              step={0.05}
              value={tSec}
              onChange={(e) => {
                setPlaying(false);
                audioElRef.current?.pause();
                scrubTo(Number(e.target.value));
              }}
            />
            <span className="mono bvid-clock">
              {tSec.toFixed(1)}s / {durationSec.toFixed(0)}s
            </span>
            <button
              type="button"
              className="theater-btn"
              aria-label={muted ? "Unmute narration" : "Mute narration"}
              onClick={() => setMuted((m) => !m)}
            >
              {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>
            <button
              type="button"
              className="theater-btn theater-btn--solid"
              disabled={exportPct !== null}
              onClick={() => void handleExportVideo()}
            >
              <Download size={14} />
              <span>
                {exportPct !== null ? `Rendering ${exportPct}%…` : "Download MP4 Video"}
              </span>
            </button>
          </div>

          {exportNote && <div className="bvid-export-note mono">{exportNote}</div>}

          <form className="bvid-prompt-row" onSubmit={(e) => void handleRegenerateFromQuestion(e)}>
            <Sparkles size={14} style={{ color: "#146C43", flex: "none" }} />
            <input
              type="text"
              aria-label="Ask a question to generate custom data video"
              placeholder='Ask any question (e.g. "Why is the air hazy?", "Compare Mumbai vs Sydney", "Model winner?")…'
              value={questionInput}
              onChange={(e) => setQuestionInput(e.target.value)}
            />
            <button
              type="submit"
              className="theater-btn theater-btn--solid"
              disabled={!questionInput.trim()}
            >
              Regenerate Video
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
