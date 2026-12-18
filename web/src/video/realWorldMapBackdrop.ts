import maplibregl, { type LayerSpecification, type StyleSpecification } from "maplibre-gl";
import { resolveWeatherMood, type BroadcastVideoSpec, type ResolvedWeatherMood } from "./videoTypes";

type Place = BroadcastVideoSpec["exploreData"]["place"];
type Slot = "primary" | "compare";

interface Grade {
  saturation: number;
  min: number;
  max: number;
  contrast: number;
  hue: number;
  roofs: string;
  towers: string;
  roads: string;
  sky: string;
  horizon: string;
  fog: string;
}

const grades: Record<ResolvedWeatherMood, Grade> = {
  CLEAR: {
    saturation: .17, min: .025, max: 1, contrast: .12, hue: 0,
    roofs: "#e5dac7", towers: "#aac4d4", roads: "#fff0bb",
    sky: "#3684bd", horizon: "#ffe9cc", fog: "#d3e3ec",
  },
  WIND_FLOW: {
    saturation: .12, min: .03, max: .98, contrast: .16, hue: 6,
    roofs: "#d9e4d9", towers: "#91bfce", roads: "#adfff1",
    sky: "#2786aa", horizon: "#cbf5fa", fog: "#c1dfe4",
  },
  HAZE_POLLUTION: {
    saturation: -.23, min: .07, max: .88, contrast: -.06, hue: -18,
    roofs: "#dfba91", towers: "#bf967c", roads: "#ffe197",
    sky: "#a98277", horizon: "#ffce90", fog: "#e3ac77",
  },
  RAIN_STORM: {
    saturation: -.49, min: .02, max: .62, contrast: .17, hue: 16,
    roofs: "#8095a8", towers: "#506881", roads: "#b8ddff",
    sky: "#14213b", horizon: "#899eb8", fog: "#60748c",
  },
  SNOWFALL: {
    saturation: -.73, min: .23, max: 1, contrast: .13, hue: 12,
    roofs: "#f1f7fc", towers: "#b6cde2", roads: "#edffff",
    sky: "#6c90bd", horizon: "#ecf8ff", fog: "#d4e5fa",
  },
};

function labels(kind: "place" | "water" | "river"): LayerSpecification {
  const water = kind !== "place";
  return {
    id: kind+"-labels",
    type: "symbol", source: "omt", "source-layer": water ? "water_name" : "place",
    filter: ["==", ["geometry-type"], kind === "river" ? "LineString" : "Point"],
    layout: {
      "symbol-placement": kind === "river" ? "line-center" : "point",
      "text-field": ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]],
      "text-font": ["Noto Sans Bold"],
      "text-transform": "uppercase",
      "text-size": ["interpolate", ["linear"], ["zoom"], 11, 12, 16, 16],
      "text-letter-spacing": .12, "text-padding": 24,
      "text-pitch-alignment": "viewport", "text-rotation-alignment": "viewport",
    },
    paint: {
      "text-color": water ? "#bbecff" : "#ffffff",
      "text-halo-color": "#0c1826", "text-halo-width": 1.8,
    },
  };
}

function styleFor(mood: ResolvedWeatherMood): StyleSpecification {
  const g = grades[mood];
  return {
    version: 8, transition: { duration: 0, delay: 0 },
    sources: {
      "esri-sat": {
        type: "raster", tileSize: 256, maxzoom: 18,
        tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      },
      omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    light: { anchor: "map", position: [1.4, 215, 38], intensity: .36 },
    layers: [
      {
        id: "sat-base", type: "raster", source: "esri-sat",
        paint: {
          "raster-saturation": g.saturation, "raster-contrast": g.contrast,
          "raster-brightness-max": g.max, "raster-brightness-min": g.min,
          "raster-hue-rotate": g.hue, "raster-fade-duration": 0,
        },
      },
      {
        id: "roads-glow", type: "line", source: "omt", "source-layer": "transportation",
        filter: ["in", "class", "motorway", "trunk", "primary", "secondary"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": g.roads, "line-opacity": .49, "line-blur": 1.3,
          "line-width": ["interpolate", ["linear"], ["zoom"], 11, .9, 16, 4.5],
        },
      },
      {
        id: "real-3d-buildings", type: "fill-extrusion", source: "omt", "source-layer": "building",
        filter: ["!=", "hide_3d", true],
        paint: {
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 14],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": .72, "fill-extrusion-vertical-gradient": true,
          "fill-extrusion-color": ["interpolate", ["linear"],
            ["coalesce", ["get", "render_height"], 14], 8, g.roofs, 90, g.towers],
        },
      },
      labels("river"), labels("water"), labels("place"),
    ],
  };
}

// Shared with the weather layer so map north and downwind stay aligned when seeking.
export function computeDronePose(place: Place, tSec: number, durationSec: number, portrait: boolean, duel: boolean) {
  const p = Math.max(0, Math.min(1, tSec / Math.max(.001, durationSec)));
  const u = .5 - .5 * Math.cos(Math.PI * p);
  const angle = Math.PI * (u - .5);
  const radius = duel ? .0018 : .0025;
  const center: [number, number] = [
    place.longitude + radius * Math.sin(angle),
    Math.max(-85.051128, Math.min(85.051128, place.latitude + radius * .5 * (Math.cos(angle) - 1))),
  ];
  return { center, bearing: -25 + 70*u, pitch: 66 + 7*u, zoom: portrait ? 13.6 + .7*u : 14.1 + .8*u };
}

interface View {
  map: maplibregl.Map;
  container: HTMLDivElement;
  place: Place;
  mood: ResolvedWeatherMood;
  styled: boolean;
  painted: boolean;
  bearing: number;
}

const views: Partial<Record<Slot, View>> = {};
let unavailable = false;

function removeView(slot: Slot) {
  const view = views[slot];
  if (!view) return;
  view.map.remove();
  view.container.remove();
  delete views[slot];
}

export function disposeRealWorldBackdrop() {
  removeView("primary");
  removeView("compare");
  unavailable = false;
}

// Paused previews have no animation loop to pick up tiles that arrive
// after the warmup deadline or after a seek into a new part of the city.
export function onRealWorldIdle(repaint: () => void) {
  const subscriptions = Object.values(views).map(view => view.map.on("idle", repaint));
  return () => subscriptions.forEach(subscription => subscription.unsubscribe());
}

function applySky(view: View) {
  const g = grades[view.mood];
  view.map.setSky({
    "sky-color": g.sky, "horizon-color": g.horizon, "fog-color": g.fog,
    "sky-horizon-blend": .64, "horizon-fog-blend": .55,
    "fog-ground-blend": view.mood === "HAZE_POLLUTION" ? .42 : .23,
  });
}

function ensureView(slot: Slot, place: Place, mood: ResolvedWeatherMood, width: number,
                    height: number, portrait: boolean, duel: boolean): View | undefined {
  const previous = views[slot];
  if (previous && previous.place.longitude === place.longitude && previous.place.latitude === place.latitude
    && previous.container.style.width === width+"px" && previous.container.style.height === height+"px") {
    if (previous.mood !== mood) {
      previous.mood = mood;
      if (previous.styled) {
        previous.map.setStyle(styleFor(mood));
        applySky(previous);
      }
    }
    return previous;
  }
  removeView(slot);
  const container = document.createElement("div");
  Object.assign(container.style, {
    position: "fixed", left: "-10000px", top: "0", pointerEvents: "none",
    width: width+"px", height: height+"px",
  });
  container.setAttribute("aria-hidden", "true");
  document.body.appendChild(container);
  const pose = computeDronePose(place, 0, 1, portrait, duel);
  try {
    const map = new maplibregl.Map({
      container, style: styleFor(mood), ...pose, pixelRatio: 1,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
      interactive: false, attributionControl: false, fadeDuration: 0, maxPitch: 80,
      trackResize: false,
    });
    const view: View = { map, container, place, mood, styled: false, painted: false, bearing: pose.bearing };
    views[slot] = view;
    map.once("style.load", () => {
      view.styled = true;
      if (view.mood !== mood) map.setStyle(styleFor(view.mood));
      applySky(view);
    });
    // A source can report loaded even when every request failed. Require real
    // imagery and a subsequent paint before exposing the preserved buffer.
    let imagery = false;
    map.on("sourcedata", event => {
      if (event.sourceId === "esri-sat" && event.tile?.state === "loaded") imagery = true;
    });
    map.on("render", () => { view.painted = imagery; });
    return view;
  } catch (error) {
    unavailable = true;
    container.remove();
    console.warn("Could not initialize the aerial map", error);
  }
}

function mapsFor(spec: BroadcastVideoSpec, width: number, height: number): View[] {
  if (unavailable || typeof document === "undefined" || !(width >= 2 && height >= 1)) return [];
  const compare = spec.templateId === "CITY_VERSUS_DUEL" && spec.compareData?.place;
  const mood = resolveWeatherMood(spec);
  const split = compare ? Math.floor(width/2) : width;
  if (!compare) removeView("compare");
  const first = ensureView("primary", spec.exploreData.place, mood, split, height, height > width, !!compare);
  if (!first) return [];
  if (!compare) return [first];
  const second = ensureView("compare", compare, mood, width-split, height, height > width, true);
  return second ? [first, second] : [];
}

function move(view: View, tSec: number, durationSec: number, portrait: boolean, duel: boolean) {
  const pose = computeDronePose(view.place, tSec, durationSec, portrait, duel);
  if (view.bearing === pose.bearing) return;
  view.bearing = pose.bearing;
  view.map.jumpTo(pose);
  view.map.triggerRepaint();
}

function waitForPaint(view: View, warmup: boolean): Promise<void> {
  const { map } = view;
  return new Promise(resolve => {
    let raf = 0;
    const finish = () => {
      clearTimeout(timeout);
      cancelAnimationFrame(raf);
      map.off("render", rendered);
      map.off("idle", finish);
      map.off("remove", finish);
      resolve();
    };
    const rendered = () => {
      if (!warmup || (view.painted && map.loaded() && map.areTilesLoaded())) finish();
    };
    const redraw = () => {
      try {
        map.redraw();
      } catch {
        // Context loss must not strand the encoder on a missing render.
        view.painted = false;
      }
    };
    const timeout = setTimeout(() => {
      // Background tabs can throttle animation frames. Use MapLibre's public
      // synchronous redraw only when the normal frame never arrived.
      if (!warmup && view.styled) redraw();
      finish();
    }, warmup ? 4500 : 120);
    map.on("render", rendered);
    map.on("idle", finish);
    map.on("remove", finish);
    if (view.styled) map.triggerRepaint();
    if (!warmup) {
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() => {
          if (view.styled && map.loaded()) redraw();
        });
      });
    }
  });
}

export async function prepareRealWorldBackdrop(spec: BroadcastVideoSpec, width: number, height: number): Promise<void> {
  const maps = mapsFor(spec, width, height);
  await Promise.all(maps.map(view => {
    move(view, 0, 1, height > width, maps.length === 2);
    return waitForPaint(view, true);
  }));
}

export async function syncRealWorldFrame(
  spec: BroadcastVideoSpec, tSec: number, durationSec: number, width: number, height: number
): Promise<void> {
  const maps = mapsFor(spec, width, height);
  await Promise.all(maps.map(view => {
    move(view, tSec, durationSec, height > width, maps.length === 2);
    return waitForPaint(view, false);
  }));
}

export function drawRealWorldBackdrop(
  ctx: CanvasRenderingContext2D, tSec: number, durationSec: number,
  spec: BroadcastVideoSpec, width: number, height: number
): boolean {
  const maps = mapsFor(spec, width, height);
  if (!maps.length) return false;
  const duel = maps.length === 2;
  for (const view of maps) move(view, tSec, durationSec, height > width, duel);
  if (maps.some(({map, painted}) => !painted || !map.getCanvas().width || !map.getCanvas().height)) return false;
  const split = duel ? Math.floor(width/2) : width;
  // Transparent tile gaps must never contain the previous frame's HUD.
  ctx.fillStyle = "#213942";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(maps[0].map.getCanvas(), 0, 0, split, height);
  if (duel) {
    ctx.drawImage(maps[1].map.getCanvas(), split, 0, width-split, height);
    ctx.save();
    ctx.shadowColor = "#87eeff";
    ctx.shadowBlur = 14;
    ctx.fillStyle = "rgba(206,252,255,.84)";
    ctx.fillRect(split-1, 0, 2, height);
    ctx.restore();
  }
  return true;
}
