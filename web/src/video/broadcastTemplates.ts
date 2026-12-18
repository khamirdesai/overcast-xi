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
    subtitle: "Side-by-side aerial comparison",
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
    subtitle: "City dispatch arcs & AWS SNS/SFN",
    badge: "DISPATCH",
    accent: "#5DE9DD",
  },
};

type Reading = number | null | undefined;
type Datum = [label: string, value: string, fraction?: number, tint?: string];
type Word = { text: string; width: number; index: number };
type Line = { words: Word[]; width: number };

const white = "#f8fbff";
const muted = "#cad8e7";
const mint = "#65f3ac";
const sans = '"Figtree", "Helvetica Neue", Arial, sans-serif';
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const ease = (value: number) => 1 - (1 - clamp(value)) ** 3;
const fmt = (v: Reading, unit = "") => v == null ? "—" : String(v) + unit;
const hour = (v: number) => String(v).padStart(2, "0") + ":00";
const slot = (b?: BroadcastVideoSpec["exploreData"]["bestWindow"]) =>
  b?.avgPm25 == null ? "—" : hour(b.startHour) + "–" + hour(b.endHour);
const font = (size: number, weight: number) => `${weight} ${size}px ${sans}`;

// Use the exact advances used to paint words, including the space for the active
// word's highlight. An oversized single token gets its own fitted line.
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, gap: number) {
  const lines: Line[] = [];
  const tokens = text.match(/\S+/gu) ?? [];
  tokens.forEach((text,index) => {
    const advance = Math.min(width,ctx.measureText(text).width);
    let line = lines[lines.length-1];
    if (!line || line.width + gap + advance > width) {
      line = {words:[],width:0};
      lines.push(line);
    }
    if (line.words.length) line.width += gap;
    line.words.push({text,width:advance,index});
    line.width += advance;
  });
  return { lines, count:tokens.length };
}

let captionCache: { text: string; width: number; layout: ReturnType<typeof wrap> } | undefined;
let frost: CanvasRenderingContext2D | null | undefined;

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
  const W = portrait ? 720 : 1280;
  const H = portrait ? 1280 : 720;
  const p = durationSec > 0 ? clamp(tSec / durationSec) : 0;
  const cuts = [0,.22,.58,.84,1];
  const beat = p < cuts[1] ? 0 : p < cuts[2] ? 1 : p < cuts[3] ? 2 : 3;
  const phase = (p-cuts[beat])/(cuts[beat+1]-cuts[beat]);
  const {templateId, exploreData: data, compareData: other} = spec;
  const {current, place, bestWindow: best, aiEnsemble: ai, sourceFingerprint: sources, lungDose: dose} = data;
  const {badge,accent} = TEMPLATE_META[templateId];
  const mood = WEATHER_MOOD_LABELS[resolveWeatherMood(spec)];
  const winner = ai?.models.find(m=>m.bestInCity);
  const unit = " µg/m³";
  const margin = 32;
  const left = margin + 22;
  const top = portrait ? 139 : 89;
  const cardWidth = portrait ? W-2*margin : 396;
  const inner = cardWidth-44;
  const cardHeight = portrait ? 222 : 194;
  const middle = (W-2*margin-16)/2;

  function pill(x: number, y: number, w: number, h: number, radius: number, fill: string | CanvasGradient) {
    if (w <= 0 || h <= 0) return;
    ctx.beginPath();
    ctx.roundRect(x,y,w,h,radius);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function glass(x: number, y: number, w: number, h: number, radius = 23) {
    const shade = ctx.createLinearGradient(x,y,x+w*.16,y+h);
    shade.addColorStop(0,"rgba(23,38,57,.72)");
    shade.addColorStop(1,"rgba(5,14,28,.85)");
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x,y,w,h,radius);
    ctx.clip();
    if (frost) {
      const fx = frost.canvas.width/W, fy = frost.canvas.height/H;
      ctx.drawImage(frost.canvas,x*fx,y*fy,w*fx,h*fy,x,y,w,h);
    }
    ctx.fillStyle = shade;
    ctx.fillRect(x,y,w,h);
    ctx.restore();
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function label(value: string, x: number, y: number, width: number, size: number,
                 color = white, weight = 600, align: CanvasTextAlign = "left") {
    ctx.font = font(size,weight);
    const measured = ctx.measureText(value).width;
    if (measured > width) ctx.font = font(Math.max(14,Math.floor(size*width/measured)),weight);
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(value,x,y,width);
  }

  function paragraph(value: string, centerY: number, maxLines: number, size = portrait ? 21 : 17) {
    ctx.font = font(size,500);
    const {lines} = wrap(ctx,value,inner,ctx.measureText(" ").width);
    const pages = Math.ceil(lines.length/maxLines);
    const offset = Math.min(pages-1,Math.floor(phase*pages))*maxLines;
    const shown = lines.slice(offset,offset+maxLines);
    shown.forEach((line,i)=>{
      label(line.words.map(w=>w.text).join(" "),left,centerY+(i-(shown.length-1)/2)*size*1.36,inner,size,muted,500);
    });
  }

  function chrome() {
    const y = portrait ? 33 : 26;
    const brandW = portrait ? 362 : 329;
    glass(margin,y,brandW,44);
    // Stacked horizon mark.
    for (let i=0;i<3;i++) pill(margin+17+i*3,y+14+i*6,23-i*5,3,2,accent);
    label("OVERCAST XI",margin+54,y+22,120,16,white,700);
    pill(margin+178,y+13,1,18,1,"rgba(255,255,255,.32)");
    label(badge,margin+195,y+22,brandW-206,14,accent,700);
    const wx = portrait ? margin : W-542;
    const wy = portrait ? y+54 : y;
    const ww = portrait ? W-2*margin : 510;
    glass(wx,wy,ww,portrait ? 38 : 44);
    label(`${fmt(current.tempC,"°C")}    ·    ${fmt(current.windKmh," km/h")}    ·    PBL ${fmt(current.boundaryLayerM," m")}    ·    PM2.5 ${fmt(current.pm25,unit)}`,
      wx+ww/2,wy+(portrait ? 19 : 22),ww-30,portrait ? 18 : 16,white,500,"center");
    const moodWidth = portrait ? 230 : 182;
    const mx = portrait ? W-margin-moodWidth : wx-14-moodWidth;
    glass(mx,y,moodWidth,44);
    pill(mx+18,y+18,8,8,4,accent);
    label(mood,mx+38,y+22,moodWidth-50,portrait ? 18 : 16);
  }

  function captions() {
    const text = spec.narrationScript.trim() || spec.userQuestion;
    const size = portrait ? 28 : 24;
    const maxWidth = portrait ? W-120 : W-230;
    const gap = 13;
    ctx.font = font(size,600);
    if (captionCache?.text !== text || captionCache.width !== maxWidth) {
      captionCache = { text,width:maxWidth,layout:wrap(ctx,text,maxWidth,gap) };
    }
    const {lines,count} = captionCache.layout;
    const cursor = Math.min(count-1, Math.floor(p*count));
    const active = lines.findIndex(line=>line.words[line.words.length-1].index >= cursor);
    const perPage = portrait ? 3 : 2;
    const start = Math.floor(Math.max(0,active)/perPage)*perPage;
    const page = lines.slice(start,start+perPage);
    const leading = portrait ? 46 : 39;
    const bottom = H-(portrait ? 55 : 37);
    const h = page.length*leading+17;
    const w = 54 + Math.max(0,...page.map(line=>line.width));
    if (page.length) glass((W-w)/2,bottom-h,w,h,24);
    page.forEach((line,i)=>{
      let x = (W-line.width)/2;
      const y = bottom-h+8.5+leading*(i+.5);
      for (const word of line.words) {
        const on = word.index === cursor;
        if (on) pill(x-5,y-leading*.445,word.width+10,leading*.89,9,accent);
        ctx.fillStyle = on ? "#071626" : word.index < cursor ? white : muted;
        ctx.textAlign = "left";
        ctx.fillText(word.text,x,y,word.width);
        x += word.width+gap;
      }
    });
    const ry = H-(portrait ? 32 : 19);
    pill(margin,ry,W-margin*2,3,2,"rgba(255,255,255,.26)");
    pill(margin,ry,(W-margin*2)*p,3,2,accent);
  }

  function title(text: string) {
    label(text,left,top+28,inner,portrait ? 17 : 14,accent,700);
  }

  function headline(value: string, size = portrait ? 44 : 35) {
    label(value,left,top+(portrait ? 78 : 70),inner,size,white,600);
  }

  function rows(items: Datum[]) {
    if (!items.length) {
      label("No readings available",left,top+105,inner,20,muted);
      return;
    }
    const step = Math.min(portrait ? 42 : 36,(cardHeight-57)/items.length);
    const size = Math.min(portrait ? 20 : 17,step*.68);
    items.forEach(([name,value,ratio,tint=accent],i)=>{
      const y = top+46+(i+.5)*step;
      const valueW = inner*(items.length>4 ? .51 : .42);
      label(name,left,y,inner-valueW-14,size,white,500);
      label(value,left+inner,y,valueW,size,tint,600,"right");
      if (ratio != null) {
        pill(left,y+step*.39,inner,3,2,"rgba(255,255,255,.14)");
        pill(left,y+step*.39,inner*clamp(ratio)*ease(phase*4),3,2,tint);
      }
    });
  }

  function duel() {
    const w = portrait ? middle : 321;
    [data,other].forEach((entry,i)=>{
      const x = i ? W-margin-w : margin;
      const tint = i ? mint : accent;
      glass(x,top,w,cardHeight);
      label(entry?.place.name ?? "Comparison unavailable",x+19,top+32,w-38,25,tint);
      const items: Datum[] = beat === 1 ? [
        ["Now",fmt(entry?.current.pm25,unit)],
        ["Best average",fmt(entry?.bestWindow.avgPm25,unit)],
        ["Local time",slot(entry?.bestWindow)],
      ] : [
        ["Mixing depth",fmt(entry?.current.boundaryLayerM," m")],
        ["Wind",fmt(entry?.current.windKmh," km/h")],
        ["Consensus",fmt(entry?.aiEnsemble?.consensusPct,"%")],
      ];
      items.forEach(([name,value],j)=>{
        const y = top+79+j*(portrait ? 51 : 42);
        label(name,x+19,y,w*.39,17,muted,500);
        label(value,x+w-19,y,w*.61-46,18,white,600,"right");
      });
    });
  }

  function splitLabels() {
    if (templateId !== "CITY_VERSUS_DUEL" || !other) return;
    const y = portrait ? H-235 : H-185;
    const size = portrait ? 20 : 17;
    const names = [place.name, other.place.name];
    ctx.font = font(size,700);
    const w = Math.min(W/2-2*margin,Math.max(...names.map(n=>ctx.measureText(n).width))+64);
    names.forEach((name,i) => {
      const x = W*(i ? .75 : .25);
      const color = i ? mint : accent;
      glass(x-w/2,y,w,38,19);
      pill(x-w/2+15,y+15,8,8,4,color);
      label(name,x+6,y+19,w-48,size,white,700,"center");
    });
  }


  function story() {
    if (templateId === "CITY_VERSUS_DUEL" && (beat === 1 || beat === 2)) {
      duel();
      return;
    }
    glass(margin,top,cardWidth,cardHeight);
    const detailY = top+(portrait ? 127 : 109);
    const bodyY = top+(portrait ? 172 : 151);
    const dispatch = spec.squadHeadline?.trim() || best.headline;
    if (beat === 0) {
      title([place.country,data.activityLabel].filter(Boolean).join("   /   "));
      headline(place.name,portrait ? 49 : 41);
      label(`US AQI ${fmt(current.usAqi)}   ·   PM2.5 ${fmt(current.pm25,unit)}`,left,detailY,inner,portrait ? 20 : 17,accent);
      paragraph(spec.userQuestion,bodyY,2);
      return;
    }
    if (beat === 3) {
      if (templateId === "CITY_VERSUS_DUEL") {
        const a = best.avgPm25, b = other?.bestWindow.avgPm25;
        const valid = a != null && b != null;
        const cleaner = valid && b < a ? other : data;
        title("LOWEST WINDOW AVERAGE");
        headline(!valid ? "Comparison unavailable" : a === b ? "Equal averages" : cleaner?.place.name ?? "—");
        paragraph(`${place.name}   ${fmt(a,unit)}   /   ${other?.place.name ?? "—"}   ${fmt(b,unit)}`,bodyY-7,3);
      } else if (templateId === "ML_DL_MODEL_ARENA") {
        title("72-HOUR BACKTEST   /   "+place.name);
        headline(winner?.name ?? "No winner reported");
        paragraph(`MAE ${fmt(winner?.backtestMae,unit)}   ·   Consensus ${fmt(ai?.consensusPct,"%")}`,bodyY-9,2);
      } else if (templateId === "POLLUTION_FORENSICS") {
        title("SOURCE DIAGNOSIS   /   "+place.name);
        headline(sources?.breakdown[0]?.source ?? "Source unavailable");
        paragraph(sources?.primaryDiagnosis ?? best.advice,bodyY-8,3);
      } else {
        title("CLEANEST WINDOW   /   "+place.name);
        headline(slot(best));
        paragraph(templateId === "SQUAD_DISPATCH_ALERT" ? dispatch :
          `Average ${fmt(best.avgPm25,unit)}   ·   Inhaled dose saved ${fmt(dose?.microgramsSavedUg," µg")}`,bodyY-9,3);
      }
      return;
    }
    const deep = beat === 2;
    if (templateId === "CLEAN_WINDOW_BROADCAST") {
      if (deep) {
        title("INHALED DOSE   /   60 MINUTES");
        const peak = Math.max(.001,dose?.doseWorstHourUg ?? 0,dose?.doseNowUg ?? 0,dose?.doseBestWindowUg ?? 0);
        const doseRow = (name: string, v: Reading, tint: string): Datum =>
          [name,fmt(v," µg"),v == null ? undefined : v/peak,tint];
        rows([doseRow("Worst hour",dose?.doseWorstHourUg,"#ffc190"),
          doseRow("Right now",dose?.doseNowUg,"#96daff"),
          doseRow("Cleanest window",dose?.doseBestWindowUg,mint),
          doseRow("With N95",dose?.n95ProtectedDoseUg,mint)]);
      } else {
        title("CLEANEST WINDOW   /   "+place.name);
        headline(slot(best));
        label(`${fmt(best.avgPm25,unit)}   ·   ${best.exposureReductionPct}% below peak`,left,detailY,inner,portrait ? 20 : 17,accent);
        paragraph(best.advice,bodyY,2);
      }
    } else if (templateId === "POLLUTION_FORENSICS") {
      if (deep) {
        const hazard = data.nasaHazards?.[0];
        title("72-HOUR HISTORY   /   NASA EONET");
        headline(fmt(data.history72?.avgPm25,unit));
        label("PM2.5 anomaly   "+fmt(data.history72?.anomalyPct,"%"),left,detailY,inner,18,accent);
        paragraph(hazard ? `${hazard.title}   ·   ${fmt(hazard.distanceKm," km")}` :
          data.nasaHazards ? "No nearby events reported" : "Event data unavailable",bodyY,2);
      } else {
        title(`AOD ${fmt(sources?.aod550 ?? current.aod550)}   /   Fine fraction ${fmt(sources?.fineFractionPct,"%")}`);
        rows((sources?.breakdown ?? []).slice(0,4).map(item=>
          [item.source,fmt(item.sharePct,"%"),item.sharePct/100]));
      }
    } else if (templateId === "ML_DL_MODEL_ARENA") {
      if (deep) {
        title("FORECAST DRIVERS   /   "+place.name);
        rows((ai?.attentionDrivers ?? []).slice(0,4).map(driver=>
          [driver.feature,fmt(driver.weightPct,"%"),driver.weightPct/100,driver.direction==="DISPERSING_PM" ? mint : accent]));
      } else {
        title("PM2.5 FORECAST   /   MAE   (µg/m³)");
        rows((ai?.models ?? []).slice(0,6).map(model=>
          [model.name,fmt(model.predictedPm25)+"   /   "+fmt(model.backtestMae),undefined,model.bestInCity ? mint : accent]));
      }
    } else {
      title(deep ? "STEP FUNCTIONS   /   AMAZON SNS" : "SQUAD ALERT   /   "+place.name);
      headline(deep ? slot(best) : !ai ? "Status unavailable" : ai.conformalSafe ? "Safety gate passed" : "Elevated plume alert");
      paragraph(deep ? best.advice : dispatch,bodyY-10,3);
    }
  }

  ctx.save();
  try {
    ctx.setTransform(1,0,0,1,0,0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";
    ctx.filter = "none";
    ctx.imageSmoothingEnabled = true;
    renderWeather3DBackdrop(ctx,tSec,durationSec,spec,width,height);
    // One small, downsampled copy of the pristine scene supplies every glass
    // surface. No per-card blur filters, CPU readbacks or caption feedback.
    if (frost === undefined && typeof document !== "undefined") {
      frost = document.createElement("canvas").getContext("2d");
    }
    if (frost) {
      if (frost.canvas.width !== W/10 || frost.canvas.height !== H/10) {
        frost.canvas.width = W/10;
        frost.canvas.height = H/10;
      }
      frost.drawImage(ctx.canvas,0,0,width,height,0,0,W/10,H/10);
    }
    ctx.setTransform(width/W,0,0,height/H,0,0);
    ctx.textBaseline = "middle";
    const vignette = ctx.createLinearGradient(0,0,0,H);
    vignette.addColorStop(0,"rgba(4,13,29,.32)");
    vignette.addColorStop(.28,"rgba(4,13,29,0)");
    vignette.addColorStop(.72,"rgba(4,13,29,0)");
    vignette.addColorStop(1,"rgba(2,9,20,.62)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0,0,W,H);
    chrome();
    splitLabels();
    captions();
    ctx.save();
    ctx.shadowBlur = 4;
    ctx.shadowColor = "#020b15";
    label("Imagery © Esri  ·  OpenFreeMap  ·  © OpenStreetMap contributors",
      W/2,H-(portrait ? 15 : 8),W-2*margin,portrait ? 14 : 12,white,500,"center");
    ctx.restore();
    const enter = ease(phase*6);
    ctx.globalAlpha = .66+.34*enter;
    ctx.translate(0,8*(1-enter));
    story();
  } finally {
    ctx.restore();
  }
}

