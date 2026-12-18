import type { BroadcastTemplateId, BroadcastVideoSpec } from "./videoTypes";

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
    subtitle: "Hourly forecast and inhaled dose",
    badge: "CLEAN WINDOW",
    accent: "#65F3AC",
  },
  CITY_VERSUS_DUEL: {
    title: "City duel",
    subtitle: "Compare air quality and mixing depth",
    badge: "CITY DUEL",
    accent: "#7DDCFF",
  },
  POLLUTION_FORENSICS: {
    title: "Pollution forensics",
    subtitle: "Aerosol signals and source attribution",
    badge: "FORENSICS",
    accent: "#FFD082",
  },
  ML_DL_MODEL_ARENA: {
    title: "Model arena",
    subtitle: "Forecast ranges and local backtests",
    badge: "MODEL ARENA",
    accent: "#BFB0FF",
  },
  SQUAD_DISPATCH_ALERT: {
    title: "Squad dispatch",
    subtitle: "Alert routing and safety checks",
    badge: "DISPATCH",
    accent: "#5DE9DD",
  },
};

type Reading = number | null | undefined;
type Box = { x: number; y: number; w: number; h: number };
const white = "#F1FCF7",
  muted = "#AAC5BA",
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
  const portrait = height > width;
  const W = portrait ? 720 : 1280,
    H = portrait ? 1280 : 720;
  const p = durationSec > 0 ? clamp(tSec / durationSec) : 0;
  const time = p * Math.max(durationSec, 0);
  const beat = p < 0.22 ? 0 : p < 0.58 ? 1 : p < 0.84 ? 2 : 3;
  const cuts = [0, 0.22, 0.58, 0.84, 1];
  const phase = (p - cuts[beat]) / (cuts[beat + 1] - cuts[beat]);
  const reveal = ease(phase * 2);
  const pulse = 0.5 + 0.5 * Math.sin(time * 5);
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
  const city = place.name;
  const slot =
    b.avgPm25 == null ? "—" : hour(b.startHour) + " – " + hour(b.endHour);
  const headline = spec.squadHeadline?.trim() || b.headline || "—";
  const winner = ai?.models.find((m) => m.bestInCity);
  const area: Box = {
    x: 44,
    y: portrait ? 145 : 108,
    w: W - 88,
    h: portrait ? 900 : 442,
  };

  function rect(
    x: number,
    y: number,
    w: number,
    h: number,
    fill: string,
    r = 8,
    stroke?: string,
  ) {
    if (w <= 0 || h <= 0) return;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  function dot(x: number, y: number, r: number, color: string) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  function label(
    value: string,
    x: number,
    y: number,
    max: number,
    size = 22,
    color = white,
    align: CanvasTextAlign = "left",
    technical = false,
  ) {
    ctx.font = technical ? `600 ${size}px ${mono}` : `700 ${size}px ${sans}`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    const text = value.trim() || "—";
    const measured = ctx.measureText(text).width;
    if (measured > max)
      ctx.font = ctx.font.replace(
        /[\d.]+px/,
        `${Math.max(size * 0.68, (size * max) / measured)}px`,
      );
    ctx.fillText(text, x, y, max);
  }
  // Keep word boundaries for timed captions, including scripts with combining marks.
  function wrap(text: string, max: number, size: number) {
    ctx.font = `700 ${size}px ${sans}`;
    const lines: string[][] = [];
    for (const word of (text.trim() || "—").split(/\s+/)) {
      const last = lines.at(-1);
      if (!last || ctx.measureText([...last, word].join(" ")).width > max)
        lines.push([word]);
      else last.push(word);
    }
    return lines;
  }
  function center(
    box: Box,
    text: string,
    fraction: number,
    size: number,
    color = white,
    tech = false,
  ) {
    label(
      text,
      box.x + box.w / 2,
      box.y + box.h * fraction,
      box.w - 56,
      size,
      color,
      "center",
      tech,
    );
  }
  function paragraph(
    box: Box,
    text: string,
    mid: number,
    heightRatio: number,
    size: number,
    color = white,
  ) {
    const available = box.h * heightRatio;
    let lines = wrap(text, box.w - 64, size);
    while (size > 17 && lines.length * size * 1.3 > available) {
      size--;
      lines = wrap(text, box.w - 64, size);
    }
    const count = Math.max(1, Math.floor(available / (size * 1.3)));
    const page = Math.min(
      Math.ceil(lines.length / count) - 1,
      Math.floor(phase * Math.ceil(lines.length / count)),
    );
    const shown = lines.slice(page * count, (page + 1) * count);
    shown.forEach((line, i) =>
      center(
        box,
        line.join(" "),
        mid + ((i - (shown.length - 1) / 2) * size * 1.3) / box.h,
        size,
        color,
      ),
    );
  }
  function panel(box: Box, tint = accent) {
    const { x, y, w, h } = box;
    rect(x, y, w, h, "#10251FF2", 26, tint + "50");
    rect(x + 32, y, w * 0.17, 3, tint, 2);
  }
  function split(ratio = 0.5): [Box, Box] {
    const { x, y, w, h } = area;
    const first = ((portrait ? h : w) - 20) * ratio;
    return portrait
      ? [
          { x, y, w, h: first },
          { x, y: y + first + 20, w, h: h - first - 20 },
        ]
      : [
          { x, y, w: first, h },
          { x: x + first + 20, y, w: w - first - 20, h },
        ];
  }
  function glow(box: Box, text: string, y: number) {
    ctx.save();
    ctx.shadowColor = accent + "88";
    ctx.shadowBlur = 14 + 10 * pulse;
    rect(box.x + 26, box.y + box.h * y - 29, box.w - 52, 58, accent, 20);
    ctx.restore();
    center(box, text, y, 24, "#08110E");
  }
  function backdrop() {
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#08110E");
    bg.addColorStop(1, "#0F1E19");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#80FFCA17";
    for (let y = -100; y < H + 100; y += 22) {
      ctx.beginPath();
      for (let x = 0; x <= W + 8; x += 8)
        ctx.lineTo(
          x,
          y +
            42 * Math.sin(x / 148 + y / 150) +
            18 * Math.sin(x / 74 - y / 113 + time * 0.12),
        );
      ctx.stroke();
    }
    const speed = 14 + Math.max(0, current.windKmh ?? 0) * 2;
    for (let i = 0; i < 92; i++) {
      const x =
        ((i * 317 + time * speed * (0.5 + (i % 7) / 7)) % (W + 90)) - 90;
      const y = ((i * 173) % H) + 12 * Math.sin(i + time * 0.7);
      rect(x, y, 8 + (i % 5) * 5, 1.5, "#8CFFD54D");
    }
    const shade = ctx.createRadialGradient(W / 2, H / 2, 90, W / 2, H / 2, 760);
    shade.addColorStop(0, "#00000000");
    shade.addColorStop(1, "#00000080");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
  }
  function chrome() {
    const heading = "OVERCAST XI · LIVE VERIFIED DATA · " + badge;
    const pill = portrait ? 632 : 580;
    rect(44, 30, pill, 50, "#132922", 25, "#83FFD04D");
    dot(70, 55, 5 + 2 * pulse, mint);
    label(heading, 89, 55, pill - 65, 17, white, "left", true);
    label(
      `0${beat + 1} / 04    ${["LIVE AIR", "ANALYSIS", "EVIDENCE", "VERDICT"][beat]}`,
      W - 44,
      portrait ? 112 : 55,
      265,
      17,
      accent,
      "right",
      true,
    );
    if (beat > 0)
      label(
        city,
        portrait ? 44 : 650,
        portrait ? 112 : 55,
        portrait ? 340 : 300,
        21,
      );
    const size = portrait ? 28 : 27;
    const lines = wrap(
      spec.narrationScript.trim() || spec.userQuestion,
      W - 156,
      size,
    );
    const words = lines.flat();
    const cursor = Math.min(words.length - 1, Math.floor(p * words.length));
    const perPage = portrait ? 3 : 2;
    let index = 0;
    const active = lines.findIndex((line) => (index += line.length) > cursor);
    const start = Math.floor(active / perPage) * perPage;
    const shown = lines.slice(start, start + perPage);
    index = lines.slice(0, start).flat().length;
    const cy = H - (portrait ? 130 : 92);
    const ch = portrait ? 146 : 100;
    rect(44, cy - ch / 2, W - 88, ch, "#06100EED", 20, "#FFFFFF26");
    shown.forEach((line, i) => {
      const y = cy + (i - (shown.length - 1) / 2) * size * 1.35;
      ctx.font = `700 ${size}px ${sans}`;
      const space = ctx.measureText(" ").width;
      let x = Math.max(78, (W - ctx.measureText(line.join(" ")).width) / 2);
      for (const word of line) {
        const w = Math.min(W - 156, ctx.measureText(word).width);
        const on = index === cursor;
        if (on) rect(x - 4, y - size * 0.64, w + 8, size * 1.28, accent, 7);
        label(
          word,
          x,
          y - (on ? 2 : 0),
          w + 0.1,
          size,
          on ? "#08110E" : index < cursor ? white : muted,
        );
        x += w + space;
        index++;
      }
    });
    rect(44, H - 26, W - 88, 5, "#FFFFFF30");
    rect(44, H - 26, (W - 88) * p, 5, accent);
    dot(44 + (W - 88) * p, H - 23.5, 6, accent);
  }
  function opener() {
    const [location, stats] = split(0.54);
    const question = { ...area, y: area.y + area.h - 100, h: 100 };
    if (portrait) {
      location.h -= 65;
      stats.y -= 65;
      stats.h -= 55;
    } else {
      location.h -= 120;
      stats.h -= 120;
    }
    center(location, place.country.toUpperCase(), 0.2, 22, accent, true);
    paragraph(location, city, 0.52, 0.48, 80);
    center(location, d.activityLabel, 0.85, 25, muted);
    panel(stats);
    const rise = ease(phase * 4.5);
    center(stats, "US AQI", 0.16, 20, muted, true);
    center(
      stats,
      fmt(current.usAqi == null ? null : current.usAqi * rise, "", 0),
      0.45,
      122,
      accent,
    );
    center(stats, "PM2.5    " + fmt(current.pm25, " µg/m³"), 0.81, 32);
    rect(question.x, question.y, question.w, 100, "#19362F", 48, "#B9FFDB44");
    paragraph(question, spec.userQuestion, 0.5, 0.85, 30);
  }
  type Row = [string, Reading, string?];
  function bars(
    box: Box,
    title: string,
    rows: Row[],
    unit: string,
    footer?: string,
  ) {
    panel(box);
    center(box, title, 0.115, 24, accent);
    if (!rows.length) center(box, "—", 0.5, 36);
    const scale =
      unit === "%" ? 100 : Math.max(1, ...rows.map(([, value]) => value ?? 0));
    const step = (box.h * (footer ? 0.56 : 0.76)) / Math.max(1, rows.length);
    rows.forEach(([name, value, color], i) => {
      const x = box.x + 30,
        y = box.y + box.h * 0.2 + step * (i + 0.32);
      const width = box.w - 60;
      label(name, x, y, width * 0.72, Math.min(22, step * 0.4));
      label(
        fmt(value, unit),
        x + width,
        y,
        width * 0.26,
        19,
        color ?? white,
        "right",
        true,
      );
      rect(x, y + 18, width, 8, "#FFFFFF15");
      rect(
        x,
        y + 18,
        width * clamp((value ?? 0) / scale) * ease(phase * 1.65 - i * 0.075),
        8,
        color ?? accent,
      );
    });
    if (footer) glow(box, footer, 0.875);
  }
  function forecast() {
    panel(area);
    center(area, "24 HOURS   /   PM2.5 · µg/m³", 0.1, 21, muted, true);
    center(area, slot + "   ·   " + fmt(b.avgPm25, " µg/m³"), 0.235, 38, mint);
    const data = (d.hourly.length ? d.hourly : (d.hourly48 ?? [])).slice(0, 24);
    const peak = Math.max(1, ...data.map((s) => s.pm25 ?? 0));
    const dx = (area.w - 112) / 24,
      base = area.y + area.h * 0.84;
    const range = area.h * 0.45;
    for (const f of [0, 0.5, 1]) {
      rect(area.x + 64, base - f * range, area.w - 100, 1, "#FFFFFF22");
      label(
        fmt(peak * f),
        area.x + 55,
        base - f * range,
        45,
        15,
        muted,
        "right",
        true,
      );
    }
    for (let i = 0; i < 24; i++) {
      const s = data[i],
        x = area.x + 72 + i * dx;
      const h = s?.hourLocal ?? i;
      const best =
        b.avgPm25 != null &&
        (h - b.startHour + 24) % 24 < (b.endHour - b.startHour + 24) % 24;
      const height =
        range * clamp((s?.pm25 ?? 0) / peak) * ease((phase - i * 0.012) * 5.5 + 0.12);
      if (s?.pm25 == null)
        label("—", x + dx * 0.38, base - 10, dx, 15, muted, "center");
      else
        rect(x, base - height, dx * 0.76, height, best ? green : "#629C90", 5);
      if (i % 4 === 0)
        label(hour(h), x + dx * 0.38, base + 30, 68, 16, muted, "center", true);
    }
  }
  function duelResult() {
    const a = b.avgPm25,
      c = other?.bestWindow.avgPm25;
    if (a == null) return "—";
    if (!other) return fmt(a, " µg/m³") + "  /  WHO 24h reference 15";
    if (c == null) return "—";
    return a === c
      ? "Equal window averages"
      : "Winner · " + (a < c ? city : other.place.name);
  }
  function duel() {
    const boxes = split();
    boxes.forEach((box, i) => {
      const data = i ? other : d;
      const tint = i ? mint : accent;
      panel(box, tint);
      center(box, data?.place.name ?? "WHO 24h Guideline", 0.14, 34, tint);
      const rows: Row[] = [
        [
          data ? "Current PM2.5" : "24h PM2.5 reference",
          data ? data.current.pm25 : 15,
          " µg/m³",
        ],
        ["Cleanest window avg", data?.bestWindow.avgPm25, " µg/m³"],
        ["Mixing depth (PBL)", data?.current.boundaryLayerM, " m"],
        ["6-model consensus", data?.aiEnsemble?.consensusPct, "%"],
      ];
      rows.forEach(([name, v, unit], j) => {
        const y = box.y + box.h * (0.33 + 0.175 * j);
        rect(box.x + 28, y - 34, box.w - 56, 1, "#FFFFFF20");
        label(name, box.x + 30, y, box.w * 0.49, 21, muted);
        label(
          fmt(v, unit),
          box.x + box.w - 30,
          y,
          box.w * 0.38,
          24,
          tint,
          "right",
          true,
        );
      });
    });
  }
  function radar() {
    const [gauge, sources] = split(0.44);
    panel(gauge);
    center(gauge, "Aerosol fingerprint", 0.115, 25);
    const x = gauge.x + gauge.w / 2,
      y = gauge.y + gauge.h * 0.51;
    const radius = gauge.h * 0.266;
    for (const r of [0.45, 0.72, 1]) {
      ctx.beginPath();
      ctx.arc(x, y, radius * r, 0, 2 * Math.PI);
      ctx.strokeStyle = "#FFFFFF30";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const angle = 2 * Math.PI * phase;
    for (let i = 0; i < 35; i++) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, radius, angle - i * 0.025, angle - (i - 1) * 0.025);
      ctx.fillStyle = `rgba(255,208,130,${0.32 - i * 0.009})`;
      ctx.fill();
    }
    if (sf?.fineFractionPct != null) {
      ctx.beginPath();
      ctx.arc(
        x,
        y,
        radius,
        -Math.PI / 2,
        -Math.PI / 2 + ((Math.PI * 2 * sf.fineFractionPct) / 100) * reveal,
      );
      ctx.lineWidth = 8;
      ctx.strokeStyle = accent;
      ctx.stroke();
    }
    center(gauge, fmt(sf?.aod550 ?? current.aod550, "", 2), 0.47, 46);
    center(gauge, "AOD 550 nm", 0.59, 17, muted, true);
    center(
      gauge,
      "Fine fraction   " + fmt(sf?.fineFractionPct, "%"),
      0.89,
      22,
      accent,
    );
    bars(
      sources,
      "Source attribution",
      (sf?.breakdown ?? []).map((s) => [s.source, s.sharePct]),
      "%",
    );
  }
  function history() {
    panel(area);
    const points = d.history72?.points ?? [];
    center(
      area,
      "72h PM2.5   /   Mean " + fmt(d.history72?.avgPm25, " µg/m³"),
      0.11,
      29,
    );
    const peak = Math.max(1, ...points.map((s) => s.pm25 ?? 0));
    const span = area.w - 100;
    const left = area.x + 50,
      base = area.y + area.h * 0.67;
    for (let i = 0; i <= 4; i++)
      rect(left, base - i * area.h * 0.11, span, 1, "#FFFFFF20");
    if (!points.some((s) => s.pm25 != null)) center(area, "—", 0.45, 36);
    // Clip the path continuously and break at gaps instead of interpolating missing hours.
    ctx.save();
    ctx.beginPath();
    ctx.rect(left - 4, area.y, 4 + span * clamp(phase * 1.3), area.h);
    ctx.clip();
    ctx.beginPath();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    points.forEach((s, i) => {
      if (s.pm25 == null) return;
      const x = left + (span * i) / Math.max(1, points.length - 1),
        y = base - area.h * 0.44 * clamp(s.pm25 / peak);
      if (points[i - 1]?.pm25 == null) {
        ctx.moveTo(x, y);
        ctx.lineTo(x + 0.1, y);
      } else ctx.lineTo(x, y);
    });
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.restore();
    label("−72h", left, base + 22, 90, 16, muted);
    label("Now", left + span, base + 22, 90, 16, muted, "right");
    const hazard = d.nasaHazards?.[0];
    const info = hazard
      ? hazard.title + " · " + fmt(hazard.distanceKm, " km")
      : d.nasaHazards
        ? "0 nearby events"
        : "—";
    glow(area, "NASA EONET   /   " + info, 0.875);
    dot(area.x + 46, area.y + area.h * 0.875, 4 + 4 * pulse, "#123129");
  }
  function race() {
    panel(area);
    center(
      area,
      "6 models   /   Q10 – Q90   ·   PM2.5 µg/m³",
      0.095,
      23,
      accent,
    );
    const models = ai?.models.slice(0, 6) ?? [];
    if (!models.length) center(area, "—", 0.5, 38);
    const min = Math.min(0, ...models.flatMap((m) => [m.q10, m.predictedPm25]));
    const range =
      Math.max(1, ...models.flatMap((m) => [m.q90, m.predictedPm25])) - min;
    models.forEach((m, i) => {
      const y = area.y + area.h * (0.235 + i * 0.135);
      const left = area.x + (portrait ? 32 : area.w * 0.36);
      const right = area.x + area.w - (portrait ? 32 : 125);
      const tint = m.bestInCity ? mint : accent;
      const pos = (v: number) =>
        left +
        (((right - left) * (v - min)) / range) * ease(phase * 1.7 - i * 0.09);
      const baseline = y - (portrait ? 30 : 0);
      label(
        m.name,
        area.x + 30,
        baseline,
        area.w * (portrait ? 0.71 : 0.31),
        21,
        m.bestInCity ? mint : white,
      );
      label(
        fmt(m.predictedPm25),
        area.x + area.w - 30,
        baseline,
        88,
        21,
        tint,
        "right",
        true,
      );
      rect(left, y + (portrait ? 23 : 0) - 2, right - left, 4, "#FFFFFF22");
      const cy = y + (portrait ? 23 : 0);
      rect(pos(m.q10), cy - 8, pos(m.q90) - pos(m.q10), 16, tint + "88");
      dot(pos(m.predictedPm25), cy, 10, tint);
      dot(pos(m.predictedPm25), cy, 4, "#08110E");
    });
  }
  function dispatch() {
    const [message, flow] = split(0.46);
    panel(message);
    panel(flow);
    center(message, "SQUAD DISPATCH", 0.13, 20, accent, true);
    paragraph(message, headline, 0.51, 0.55, 34);
    center(message, city + "   /   " + slot, 0.88, 22, muted);
    const x = flow.x + 60,
      top = flow.y + flow.h * 0.18,
      dy = flow.h * 0.215;
    rect(x - 2, top, 4, 3 * dy, "#FFFFFF29");
    const progress = clamp(phase * 1.25) * 3;
    rect(x - 2, top, 4, dy * progress, accent);
    [
      "AWS Step Functions Express",
      "Amazon SNS",
      "DynamoDB",
      "Amazon Polly",
    ].forEach((name, i) => {
      const y = top + i * dy;
      dot(x, y, 17, i <= progress ? accent : "#33524A");
      label(String(i + 1), x, y, 24, 16, white, "center", true);
      label(name, x + 42, y, flow.w - 132, 25, i <= progress ? white : muted);
    });
    dot(x, top + progress * dy, 8 + 3 * pulse, white);
  }
  const guard = ai ? (ai.conformalSafe ? "PASS" : "HOLD") : "—";
  function insight() {
    switch (templateId) {
      case "CLEAN_WINDOW_BROADCAST":
        bars(
          area,
          "60-Min Lung Dose",
          [
            ["Worst Hour", dose?.doseWorstHourUg, "#FFAA81"],
            ["Right Now", dose?.doseNowUg, "#FFD082"],
            ["Best Window", dose?.doseBestWindowUg, green],
            ["N95", dose?.n95ProtectedDoseUg],
          ],
          " µg",
          "Saved   ·   " + fmt(dose?.microgramsSavedUg, " µg"),
        );
        break;
      case "POLLUTION_FORENSICS":
        history();
        break;
      case "CITY_VERSUS_DUEL":
        panel(area);
        center(
          area,
          "CLEANEST WINDOW   /   LOCAL TIME",
          0.13,
          21,
          accent,
          true,
        );
        paragraph(
          area,
          city + "   ·   " + slot + "   ·   " + fmt(b.avgPm25, " µg/m³"),
          0.34,
          0.22,
          34,
        );
        paragraph(
          area,
          other
            ? other.place.name +
                "   ·   " +
                (other.bestWindow.avgPm25 == null
                  ? "—"
                  : hour(other.bestWindow.startHour) +
                    " – " +
                    hour(other.bestWindow.endHour)) +
                "   ·   " +
                fmt(other.bestWindow.avgPm25, " µg/m³")
            : "WHO 24h Guideline   ·   15 µg/m³",
          0.58,
          0.22,
          34,
          muted,
        );
        glow(area, duelResult(), 0.83);
        break;
      case "ML_DL_MODEL_ARENA": {
        const [card, chart] = split(0.44);
        panel(card);
        center(card, "72h CITY WINNER ★", 0.16, 23, mint, true);
        paragraph(card, winner?.name ?? "—", 0.46, 0.36, 41);
        center(
          card,
          "MAE   " + fmt(winner?.backtestMae, "", 2),
          0.74,
          23,
          white,
          true,
        );
        center(
          card,
          "RMSE   " + fmt(winner?.backtestRmse, "", 2),
          0.86,
          23,
          white,
          true,
        );
        bars(
          chart,
          "TFT physical drivers",
          (ai?.attentionDrivers ?? []).map((a) => [
            a.feature,
            a.weightPct,
            a.direction === "DISPERSING_PM" ? mint : accent,
          ]),
          "%",
        );
        break;
      }
      case "SQUAD_DISPATCH_ALERT":
        panel(area);
        center(area, "CONFORMAL ZERO-HARM GUARDRAIL", 0.14, 23, accent, true);
        glow(area, guard, 0.35);
        center(
          area,
          "Q10 – Q90   /   " +
            (ai ? fmt(ai.q10) + " – " + fmt(ai.q90, " µg/m³") : "—"),
          0.56,
          27,
        );
        paragraph(area, b.advice, 0.78, 0.29, 28, muted);
        break;
    }
  }
  function verdict() {
    const conclusions: Record<BroadcastTemplateId, [string, string]> = {
      CLEAN_WINDOW_BROADCAST: [
        slot,
        d.activityLabel +
          "   ·   " +
          fmt(b.avgPm25, " µg/m³") +
          "   ·   Reduction vs peak " +
          fmt(
            b.avgPm25 == null || b.worstPm25 == null
              ? null
              : b.exposureReductionPct,
            "%",
          ),
      ],
      CITY_VERSUS_DUEL: [
        duelResult(),
        other
          ? "Lowest average PM2.5 during the best local window"
          : "The WHO reference is a daily average.",
      ],
      POLLUTION_FORENSICS: [
        sf?.primaryDiagnosis ?? "—",
        sf?.breakdown[0]
          ? sf.breakdown[0].source +
            "   ·   " +
            fmt(sf.breakdown[0].sharePct, "%")
          : "—",
      ],
      ML_DL_MODEL_ARENA: [
        winner?.name ?? "—",
        "72h city winner   ·   Consensus " + fmt(ai?.consensusPct, "%"),
      ],
      SQUAD_DISPATCH_ALERT: [
        headline,
        "Conformal zero-harm guardrail   ·   " + guard,
      ],
    };
    const [main, detail] = conclusions[templateId];
    panel(area);
    center(area, "VERDICT   /   " + city, 0.12, 23, accent, true);
    paragraph(area, main, 0.395, 0.38, 68);
    paragraph(area, detail, 0.7, 0.19, 29, mint);
    center(
      area,
      "Open-Meteo 120h CAMS + NASA EONET + AWS Step Functions",
      0.91,
      18,
      muted,
      true,
    );
  }
  ctx.save();
  try {
    ctx.setTransform(width / W, 0, 0, height / H, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.shadowColor = "transparent";
    ctx.filter = "none";
    ctx.setLineDash([]);
    backdrop();
    ctx.save();
    ctx.translate(0, 25 * (1 - ease(phase * 4)));
    ctx.globalAlpha = 0.25 + 0.75 * ease(phase * 5);
    if (beat === 0) opener();
    else if (beat === 1) {
      const primary: Record<BroadcastTemplateId, () => void> = {
        CLEAN_WINDOW_BROADCAST: forecast,
        CITY_VERSUS_DUEL: duel,
        POLLUTION_FORENSICS: radar,
        ML_DL_MODEL_ARENA: race,
        SQUAD_DISPATCH_ALERT: dispatch,
      };
      primary[templateId]();
    } else if (beat === 2) insight();
    else verdict();
    ctx.restore();
    chrome();
  } finally {
    ctx.restore();
  }
}
