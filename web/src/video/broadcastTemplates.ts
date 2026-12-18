import {
  type BroadcastTemplateId,
  type BroadcastVideoSpec,
  resolveWeatherMood,
  WEATHER_MOOD_LABELS,
} from "./videoTypes";
import { renderWeather3DBackdrop } from "./weather3DScene";

export const TEMPLATE_META: Record<
  BroadcastTemplateId,
  {
    title: string;
    subtitle: string;
    badge: string;
    accent: string;
  }
> = {
  CLEAN_WINDOW_BROADCAST: {
    title: "Clean window",
    subtitle: "3D forecast & inhaled lung load",
    badge: "CLEAN WINDOW",
    accent: "#65F3AC",
  },
  CITY_VERSUS_DUEL: {
    title: "City duel",
    subtitle: "Twin 3D skyline comparison",
    badge: "CITY DUEL",
    accent: "#7DDCFF",
  },
  POLLUTION_FORENSICS: {
    title: "Pollution forensics",
    subtitle: "3D satellite scan & sources",
    badge: "FORENSICS",
    accent: "#FFD082",
  },
  ML_DL_MODEL_ARENA: {
    title: "Model arena",
    subtitle: "3D monoliths & 72h winner",
    badge: "MODEL ARENA",
    accent: "#BFB0FF",
  },
  SQUAD_DISPATCH_ALERT: {
    title: "Squad dispatch",
    subtitle: "3D turf arcs & AWS SNS/SFN",
    badge: "DISPATCH",
    accent: "#5DE9DD",
  },
};

type Reading = number | null | undefined;
type Box = { x: number; y: number; w: number; h: number };
const white = "#F5FFF9",
  muted = "#C3DBD0",
  green = "#22C55E",
  mint = "#65F3AC";
const mono = '"JetBrains Mono", ui-monospace, monospace';
const sans = '"Space Grotesk", system-ui, -apple-system, sans-serif';
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => 1 - (1 - clamp(v)) ** 3;
const fmt = (v: Reading, unit = "", digits = 1) =>
  v == null ? "—" : Number(v.toFixed(digits)) + unit;
const hour = (v: number) => String(v).padStart(2, "0") + ":00";

export function renderBroadcastFrame(
  ctx: CanvasRenderingContext2D,
  tSec: number,
  durationSec: number,
  spec: BroadcastVideoSpec,
  width: number,
  height: number,
): void {
  if (width <= 0 || height <= 0) return;

  // 1. Render full-bleed 3D Three.js city + live volumetric weather (snow, rain, haze, wind, clouds)
  renderWeather3DBackdrop(ctx, tSec, durationSec, spec, width, height);

  const portrait = height > width;
  const W = portrait ? 720 : 1280,
    H = portrait ? 1280 : 720;
  const p = durationSec > 0 ? clamp(tSec / durationSec) : 0;
  const beat = p < 0.22 ? 0 : p < 0.58 ? 1 : p < 0.84 ? 2 : 3;
  const cuts = [0, 0.22, 0.58, 0.84, 1];
  const phase = (p - cuts[beat]) / (cuts[beat + 1] - cuts[beat]);

  const { templateId, exploreData: d, compareData: other } = spec;
  const {
    place,
    current,
    bestWindow: b,
    aiEnsemble: ai,
    sourceFingerprint: sf,
    lungDose: dose,
  } = d;
  const { accent, badge } = TEMPLATE_META[templateId];
  const resolvedMood = resolveWeatherMood(spec);
  const moodLabel = WEATHER_MOOD_LABELS[resolvedMood].toUpperCase();
  const city = place.name;
  const slot =
    b.avgPm25 == null ? "—" : hour(b.startHour) + " – " + hour(b.endHour);
  const headline = spec.squadHeadline?.trim() || b.headline || "—";
  const winner = ai?.models.find((m) => m.bestInCity);

  function rect(
    x: number,
    y: number,
    w: number,
    h: number,
    fill: string,
    r = 12,
    stroke?: string,
  ) {
    if (w <= 0 || h <= 0) return;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
  }

  function dot(x: number, y: number, r: number, color: string) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function glassCard(box: Box, tint = accent) {
    rect(box.x, box.y, box.w, box.h, "rgba(7, 15, 13, 0.62)", 18, "rgba(255, 255, 255, 0.2)");
    rect(box.x + 20, box.y, Math.min(92, box.w * 0.28), 3, tint, 2);
  }

  function label(
    text: string,
    x: number,
    y: number,
    maxW: number,
    size: number,
    color = white,
    align: CanvasTextAlign = "left",
    isMono = false,
  ) {
    ctx.save();
    ctx.font = `${isMono ? 600 : 700} ${size}px ${isMono ? mono : sans}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
    ctx.shadowBlur = 8;
    let out = text;
    if (ctx.measureText(out).width > maxW) {
      while (out.length > 1 && ctx.measureText(out + "…").width > maxW) {
        out = out.slice(0, -1);
      }
      out += "…";
    }
    ctx.fillText(out, x, y);
    ctx.restore();
  }

  function wrap(text: string, maxW: number, size: number): string[][] {
    ctx.font = `700 ${size}px ${sans}`;
    const lines: string[][] = [];
    let currentLine: string[] = [];
    let lineWidth = 0;
    const space = ctx.measureText(" ").width;
    for (const word of text.trim().split(/\s+/)) {
      if (!word) continue;
      const w = ctx.measureText(word).width;
      if (currentLine.length && lineWidth + space + w > maxW) {
        lines.push(currentLine);
        currentLine = [word];
        lineWidth = w;
      } else {
        currentLine.push(word);
        lineWidth += (currentLine.length > 1 ? space : 0) + w;
      }
    }
    if (currentLine.length) lines.push(currentLine);
    return lines;
  }

  function paragraph(
    box: Box,
    text: string,
    cyRatio: number,
    maxRatio: number,
    size: number,
    color = white,
  ) {
    let px = size;
    let lines = wrap(text, box.w - 44, px);
    while (lines.length * px * 1.25 > box.h * maxRatio && px > 15) {
      px -= 2;
      lines = wrap(text, box.w - 44, px);
    }
    const maxLines = Math.max(1, Math.floor((box.h * maxRatio) / (px * 1.25)));
    lines = lines.slice(0, maxLines);
    const startY = box.y + box.h * cyRatio - ((lines.length - 1) * px * 1.25) / 2;
    lines.forEach((words, idx) => {
      label(words.join(" "), box.x + box.w / 2, startY + idx * px * 1.25, box.w - 40, px, color, "center");
    });
  }

  function drawChrome() {
    // Subtle top/bottom vignette gradients so floating HUD stays razor-sharp over bright sky or snow
    const topV = ctx.createLinearGradient(0, 0, 0, 120);
    topV.addColorStop(0, "rgba(6, 12, 10, 0.72)");
    topV.addColorStop(1, "rgba(6, 12, 10, 0)");
    ctx.fillStyle = topV;
    ctx.fillRect(0, 0, W, 120);

    const botV = ctx.createLinearGradient(0, H - 190, 0, H);
    botV.addColorStop(0, "rgba(6, 12, 10, 0)");
    botV.addColorStop(1, "rgba(6, 12, 10, 0.84)");
    ctx.fillStyle = botV;
    ctx.fillRect(0, H - 190, W, 190);

    // Top-left live weather & template badge
    const pillW = portrait ? 450 : 620;
    rect(34, 24, pillW, 40, "rgba(8, 22, 18, 0.72)", 20, "rgba(101, 243, 172, 0.42)");
    dot(54, 44, 5.5, 0.5 + 0.5 * Math.sin(tSec * 6) > 0.45 ? accent : muted);
    label(
      `OVERCAST XI 3D · ${moodLabel} · ${badge}`,
      70,
      44,
      pillW - 50,
      14.5,
      white,
      "left",
      true,
    );

    // Top-right compact live weather pill (Temp, Wind, PBL, PM2.5)
    const wxText = `${fmt(current.tempC, "°C", 0)} · ${fmt(current.windKmh, " km/h", 0)} · PBL ${fmt(current.boundaryLayerM, "m", 0)} · PM2.5 ${fmt(current.pm25, "", 0)}`;
    if (!portrait) {
      rect(W - 470, 24, 436, 40, "rgba(8, 22, 18, 0.68)", 20, "rgba(255, 255, 255, 0.2)");
      label(wxText, W - 52, 44, 404, 14, accent, "right", true);
    } else {
      rect(34, 72, W - 68, 34, "rgba(8, 22, 18, 0.68)", 17, "rgba(255, 255, 255, 0.2)");
      label(`${city} · ${wxText}`, W / 2, 89, W - 96, 13.5, accent, "center", true);
    }

    // Bottom karaoke subtitle strip (slimmer so 3D city fills upper ~78% of screen)
    const size = portrait ? 23 : 22;
    const lines = wrap(spec.narrationScript.trim() || spec.userQuestion, W - 124, size);
    const words = lines.flat();
    const cursor = Math.min(words.length - 1, Math.floor(p * Math.max(1, words.length)));
    const perPage = portrait ? 3 : 2;
    let index = 0;
    const active = Math.max(0, lines.findIndex((line) => (index += line.length) > cursor));
    const start = Math.floor(active / perPage) * perPage;
    const shown = lines.slice(start, start + perPage);
    index = lines.slice(0, start).flat().length;
    const ch = portrait ? 114 : 78;
    const cy = H - (portrait ? 96 : 74);
    rect(34, cy - ch / 2, W - 68, ch, "rgba(6, 13, 11, 0.76)", 16, "rgba(255, 255, 255, 0.18)");
    shown.forEach((line, i) => {
      const y = cy + (i - (shown.length - 1) / 2) * size * 1.28;
      ctx.font = `700 ${size}px ${sans}`;
      const space = ctx.measureText(" ").width;
      let x = Math.max(60, (W - ctx.measureText(line.join(" ")).width) / 2);
      for (const word of line) {
        const w = Math.min(W - 120, ctx.measureText(word).width);
        const on = index === cursor;
        if (on) rect(x - 4, y - size * 0.62, w + 8, size * 1.24, accent, 6);
        label(
          word,
          x,
          y,
          w + 1,
          size,
          on ? "#08110E" : index < cursor ? white : muted,
        );
        x += w + space;
        index += 1;
      }
    });

    // Progress timeline rail
    rect(34, H - 22, W - 68, 4.5, "rgba(255,255,255,0.25)", 2);
    rect(34, H - 22, (W - 68) * p, 4.5, accent, 2);
    dot(34 + (W - 68) * p, H - 19.75, 5.5, accent);
  }

  // Beat 0: Floating City Title Lockup + Question Pill (center stays open for 3D skyline & weather!)
  function drawOpener() {
    const heroBox: Box = portrait
      ? { x: 40, y: 128, w: W - 80, h: 250 }
      : { x: 44, y: 92, w: 510, h: 230 };
    glassCard(heroBox);
    label(`${place.country.toUpperCase()} · ${moodLabel}`, heroBox.x + 26, heroBox.y + 34, heroBox.w - 52, 16, accent, "left", true);
    label(city, heroBox.x + 26, heroBox.y + 92, heroBox.w - 52, portrait ? 56 : 52, white);
    label(d.activityLabel, heroBox.x + 26, heroBox.y + 144, heroBox.w - 52, 20, muted);
    label(
      `US AQI ${fmt(current.usAqi, "", 0)}  ·  PM2.5 ${fmt(current.pm25, " µg/m³")}`,
      heroBox.x + 26,
      heroBox.y + 190,
      heroBox.w - 52,
      24,
      mint,
      "left",
      true,
    );

    const qBox: Box = portrait
      ? { x: 40, y: H - 270, w: W - 80, h: 92 }
      : { x: W - 560, y: 92, w: 516, h: 126 };
    glassCard(qBox, mint);
    paragraph(qBox, spec.userQuestion, 0.52, 0.78, 22, white);
  }

  // Beat 1 & Beat 2: Compact Corner/Side Floating Telemetry Cards over the 3D Skyline + 3D Bars/Monoliths
  function drawFloatingStats(isDeepBeat: boolean) {
    if (templateId === "CITY_VERSUS_DUEL") {
      const leftBox: Box = portrait
        ? { x: 36, y: 124, w: W - 72, h: 210 }
        : { x: 40, y: 88, w: 420, h: 245 };
      const rightBox: Box = portrait
        ? { x: 36, y: 350, w: W - 72, h: 210 }
        : { x: W - 460, y: 88, w: 420, h: 245 };
      [
        { box: leftBox, data: d, tint: accent, fallbackName: city },
        { box: rightBox, data: other, tint: mint, fallbackName: "WHO 24h Ref" },
      ].forEach(({ box, data, tint, fallbackName }) => {
        glassCard(box, tint);
        label(data?.place.name ?? fallbackName, box.x + 24, box.y + 34, box.w - 48, 28, tint);
        const rows: Array<[string, Reading, string]> = isDeepBeat
          ? [
              ["Mixing Depth (PBL)", data?.current.boundaryLayerM, " m"],
              ["Wind Speed", data?.current.windKmh, " km/h"],
              ["6-Model Consensus", data?.aiEnsemble?.consensusPct, "%"],
            ]
          : [
              ["Current PM2.5", data ? data.current.pm25 : 15, " µg/m³"],
              ["Cleanest Window", data?.bestWindow.avgPm25, " µg/m³"],
              ["Window Hours", null, ""],
            ];
        rows.forEach(([k, v, u], idx) => {
          const ry = box.y + 84 + idx * 52;
          label(k, box.x + 24, ry, box.w * 0.52, 17, muted);
          const valStr =
            k === "Window Hours" && data
              ? `${hour(data.bestWindow.startHour)}–${hour(data.bestWindow.endHour)}`
              : fmt(v, u);
          label(valStr, box.x + box.w - 24, ry, box.w * 0.42, 20, tint, "right", true);
        });
      });
      return;
    }

    const cardBox: Box = portrait
      ? { x: 36, y: 124, w: W - 72, h: 270 }
      : { x: 40, y: 88, w: 465, h: 292 };
    glassCard(cardBox);

    if (templateId === "CLEAN_WINDOW_BROADCAST") {
      if (!isDeepBeat) {
        label("3D CLEANEST WINDOW", cardBox.x + 24, cardBox.y + 32, cardBox.w - 48, 15, accent, "left", true);
        label(slot, cardBox.x + 24, cardBox.y + 82, cardBox.w - 48, 42, white);
        label(
          `Avg ${fmt(b.avgPm25, " µg/m³")}  ·  −${b.exposureReductionPct}% vs peak ${hour(b.worstHour)}`,
          cardBox.x + 24,
          cardBox.y + 132,
          cardBox.w - 48,
          18,
          mint,
          "left",
          true,
        );
        paragraph({ ...cardBox, y: cardBox.y + 150, h: cardBox.h - 156 }, b.advice, 0.5, 0.85, 17, muted);
      } else {
        label("60-MIN INHALED LUNG DOSE", cardBox.x + 24, cardBox.y + 32, cardBox.w - 48, 15, accent, "left", true);
        const rows: Array<[string, Reading, string, string]> = [
          ["Worst Hour", dose?.doseWorstHourUg, " µg", "#FDBA74"],
          ["Right Now", dose?.doseNowUg, " µg", "#93C5FD"],
          ["Cleanest Window", dose?.doseBestWindowUg, " µg", green],
          ["With N95 Mask", dose?.n95ProtectedDoseUg, " µg", mint],
        ];
        const peak = Math.max(10, dose?.doseWorstHourUg ?? 100);
        rows.forEach(([k, v, u, col], idx) => {
          const ry = cardBox.y + 78 + idx * 50;
          label(k, cardBox.x + 24, ry, 180, 16, muted);
          label(fmt(v, u), cardBox.x + cardBox.w - 24, ry, 120, 17, white, "right", true);
          rect(cardBox.x + 24, ry + 16, cardBox.w - 48, 8, "rgba(255,255,255,0.16)", 4);
          if (v != null) {
            rect(cardBox.x + 24, ry + 16, (cardBox.w - 48) * clamp(v / peak) * ease(phase * 3), 8, col, 4);
          }
        });
      }
      return;
    }

    if (templateId === "POLLUTION_FORENSICS") {
      if (!isDeepBeat) {
        label("SATELLITE & SOURCE FINGERPRINT", cardBox.x + 24, cardBox.y + 32, cardBox.w - 48, 15, accent, "left", true);
        label(`AOD ${fmt(sf?.aod550 ?? current.aod550, "", 2)} · Fine ${fmt(sf?.fineFractionPct, "%", 0)}`, cardBox.x + 24, cardBox.y + 74, cardBox.w - 48, 28, white);
        (sf?.breakdown ?? []).slice(0, 4).forEach((item, idx) => {
          const ry = cardBox.y + 116 + idx * 42;
          label(item.source, cardBox.x + 24, ry, cardBox.w * 0.68, 15, muted);
          label(`${item.sharePct}%`, cardBox.x + cardBox.w - 24, ry, 68, 16, accent, "right", true);
          rect(cardBox.x + 24, ry + 14, cardBox.w - 48, 6, "rgba(255,255,255,0.16)", 3);
          rect(cardBox.x + 24, ry + 14, ((cardBox.w - 48) * item.sharePct) / 100, 6, accent, 3);
        });
      } else {
        label("72H HISTORY & NASA EONET WATCH", cardBox.x + 24, cardBox.y + 32, cardBox.w - 48, 15, accent, "left", true);
        const h72 = d.history72;
        label(
          `72h Avg ${fmt(h72?.avgPm25, " µg/m³")} · Anomaly ${h72?.anomalyPct != null ? (h72.anomalyPct >= 0 ? "+" : "") + h72.anomalyPct + "%" : "—"}`,
          cardBox.x + 24,
          cardBox.y + 76,
          cardBox.w - 48,
          20,
          white,
          "left",
          true,
        );
        const hz = d.nasaHazards?.[0];
        label(
          hz ? `NASA EONET: ${hz.title} (${Math.round(hz.distanceKm)} km)` : "NASA EONET: Regional corridor clear",
          cardBox.x + 24,
          cardBox.y + 122,
          cardBox.w - 48,
          17,
          hz ? "#FDBA74" : mint,
        );
        paragraph({ ...cardBox, y: cardBox.y + 148, h: cardBox.h - 156 }, sf?.explanation ?? b.advice, 0.5, 0.85, 16, muted);
      }
      return;
    }

    if (templateId === "ML_DL_MODEL_ARENA") {
      if (!isDeepBeat) {
        label("3D 6-MODEL ENSEMBLE RACE", cardBox.x + 24, cardBox.y + 32, cardBox.w - 48, 15, accent, "left", true);
        (ai?.models ?? []).slice(0, 6).forEach((m, idx) => {
          const ry = cardBox.y + 68 + idx * 36;
          label(`${m.bestInCity ? "★ " : ""}${m.name}`, cardBox.x + 24, ry, cardBox.w * 0.62, 15, m.bestInCity ? mint : white);
          label(
            `${fmt(m.predictedPm25, " µg")}${m.backtestMae != null ? ` · MAE ${m.backtestMae}` : ""}`,
            cardBox.x + cardBox.w - 24,
            ry,
            cardBox.w * 0.36,
            14,
            m.bestInCity ? mint : accent,
            "right",
            true,
          );
        });
      } else {
        label("72H WINNER & TFT DRIVERS", cardBox.x + 24, cardBox.y + 32, cardBox.w - 48, 15, accent, "left", true);
        label(winner?.name ?? "Ensemble Consensus", cardBox.x + 24, cardBox.y + 72, cardBox.w - 48, 24, mint);
        (ai?.attentionDrivers ?? []).slice(0, 4).forEach((drv, idx) => {
          const ry = cardBox.y + 114 + idx * 40;
          label(drv.feature, cardBox.x + 24, ry, cardBox.w * 0.7, 15, muted);
          label(`${drv.weightPct}%`, cardBox.x + cardBox.w - 24, ry, 68, 15, accent, "right", true);
          rect(cardBox.x + 24, ry + 14, cardBox.w - 48, 6, "rgba(255,255,255,0.16)", 3);
          rect(cardBox.x + 24, ry + 14, ((cardBox.w - 48) * drv.weightPct) / 100, 6, drv.direction === "DISPERSING_PM" ? mint : accent, 3);
        });
      }
      return;
    }

    // SQUAD_DISPATCH_ALERT
    label("AWS STEP FUNCTIONS + SNS + POLLY", cardBox.x + 24, cardBox.y + 32, cardBox.w - 48, 15, accent, "left", true);
    label(
      ai?.conformalSafe ? "CONFORMAL SAFE GATE · ACTIVE" : "ELEVATED PLUME ALERT",
      cardBox.x + 24,
      cardBox.y + 78,
      cardBox.w - 48,
      24,
      ai?.conformalSafe ? green : "#FDBA74",
    );
    paragraph({ ...cardBox, y: cardBox.y + 106, h: cardBox.h - 120 }, headline, 0.45, 0.85, 20, white);
  }

  // Beat 3: Clean Floating Verdict Banner (still showing 3D skyline underneath!)
  function drawVerdict() {
    const vBox: Box = portrait
      ? { x: 40, y: 126, w: W - 80, h: 250 }
      : { x: W / 2 - 340, y: 88, w: 680, h: 224 };
    glassCard(vBox);
    label(`VERDICT · ${city.toUpperCase()}`, vBox.x + 24, vBox.y + 34, vBox.w - 48, 15, accent, "left", true);
    const titleStr =
      templateId === "CITY_VERSUS_DUEL" && other
        ? `Winner · ${(b.avgPm25 ?? 999) <= (other.bestWindow.avgPm25 ?? 999) ? city : other.place.name}`
        : templateId === "ML_DL_MODEL_ARENA"
        ? `Best Model · ${winner?.name ?? "TFT Attention"}`
        : `Clean Window · ${slot}`;
    label(titleStr, vBox.x + 24, vBox.y + 92, vBox.w - 48, 38, white);
    const subStr =
      templateId === "POLLUTION_FORENSICS"
        ? `${sf?.primaryDiagnosis ?? "Trapped Plume"} · AOD ${fmt(sf?.aod550 ?? current.aod550, "", 2)}`
        : `Saved Lung Dose ${fmt(dose?.microgramsSavedUg, " µg")} · 6-Model Consensus ${fmt(ai?.consensusPct, "%", 0)}`;
    label(subStr, vBox.x + 24, vBox.y + 148, vBox.w - 48, 18, mint, "left", true);
    label(
      "Open-Meteo 120h CAMS + NASA EONET + AWS Step Functions",
      vBox.x + 24,
      vBox.y + 190,
      vBox.w - 48,
      13.5,
      muted,
      "left",
      true,
    );
  }

  ctx.save();
  try {
    ctx.setTransform(width / W, 0, 0, height / H, 0, 0);
    drawChrome();
    ctx.globalAlpha = 0.2 + 0.8 * ease(phase * 4);
    if (beat === 0) drawOpener();
    else if (beat === 1) drawFloatingStats(false);
    else if (beat === 2) drawFloatingStats(true);
    else drawVerdict();
  } finally {
    ctx.restore();
  }
}
