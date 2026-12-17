import { useEffect, useRef, useState } from "react";
import gl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { createOvercastMapStyle } from "../mapStyle";
import { CoordinatePlotFallback } from "./CoordinatePlotFallback";
import type { CompareResponse, Snapshot } from "@overcast-xi/shared";

type Props = {
  snapshot: Snapshot;
  compare: CompareResponse;
  hour: number;
  trace: boolean;
  view: string;
  reducedMotion: boolean;
  fail: () => void;
  select: (id: string) => void;
};
const center: [number, number] = [77.149, 28.702];
const coords = (p: {
  longitude: number;
  latitude: number;
}): [number, number] => [p.longitude, p.latitude];
export const short = (id: string) =>
  id === "pitampura"
    ? "Pitampura"
    : id === "rohini_s14"
      ? "Rohini S14"
      : "Ashok Vihar";
export function DelhiMap(p: Props) {
  const {
    snapshot: s,
    compare: c,
    hour,
    trace,
    view,
    reducedMotion: rm,
    fail,
    select,
  } = p;
  const host = useRef<HTMLDivElement>(null),
    overlay = useRef<HTMLDivElement>(null);
  const [map, ready] = useState<gl.Map>(),
    [station, pick] = useState("");
  const svg = view === "SVG Plot";
  useEffect(() => {
    if (svg) return;
    let m: gl.Map;
    try {
      m = new gl.Map({
        container: host.current!,
        style: createOvercastMapStyle(),
        center,
        zoom: 12.6,
        pitch: rm || view === "2D" ? 0 : 46,
        bearing: rm || view === "2D" ? 0 : -14,
        maxBounds: [
          [77.05, 28.63],
          [77.24, 28.78],
        ],
        minZoom: 11,
        maxZoom: 17,
        maxPitch: 65,
        attributionControl: false,
        cooperativeGestures: innerWidth <= 1023,
      });
    } catch {
      fail();
      return;
    }
    let errors: number[] = [];
    m.on("error", (e) => {
      if (
        "tile" in e ||
        "sourceId" in e ||
        /tiles.openfreemap|webgl/i.test(e.error.message)
      ) {
        const now = Date.now();
        errors = errors.filter((t) => now - t < 10000);
        errors.push(now);
        if (errors.length >= 3 || !("tile" in e)) fail();
      }
    });
    m.on("webglcontextlost", fail);
    m.on("load", () => ready(m));
    const observer = new ResizeObserver(() => m.resize());
    observer.observe(host.current!);
    return () => {
      observer.disconnect();
      m.remove();
      ready(undefined);
    };
  }, [svg, fail]);
  const waz = s.stations.find((t) => t.stationId === "site_1434");
  useEffect(() => {
    if (!map || svg) return;
    const three = view === "3D" && !rm;
    map.setLayoutProperty("bldg-3d", "visibility", three ? "visible" : "none");
    map.setFilter("bldg-flat", three ? ["!has", "render_height"] : null);
    const camera = {
      center: trace && waz ? coords(waz) : center,
      zoom: trace ? 13.4 : 12.6,
      pitch: three ? 46 : 0,
      bearing: three ? -14 : 0,
    };
    if (rm) map.jumpTo(camera);
    else if (trace) map.flyTo({ ...camera, duration: 1200, curve: 1.4 });
    else map.easeTo({ ...camera, duration: 600 });
  }, [map, svg, trace, waz, view, rm]);
  const links = c.links.flatMap((l) => {
    const g = s.eligibleGrounds.find((g) => g.venueId === l.venueId),
      t = s.stations.find((t) => t.stationId === l.stationId);
    return g && t ? [{ ...l, g, t }] : [];
  });
  useEffect(() => {
    if (!map || svg) return;
    map.addSource("measure", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: links.map((l, id) => ({
          type: "Feature",
          id,
          properties: {
            kind: l.simulatedOffline
              ? "offline"
              : l.isAlternateReference
                ? "alt"
                : "normal",
            shared: l.stationId === "site_1434" && !l.simulatedOffline,
          },
          geometry: {
            type: "LineString",
            coordinates: [coords(l.g), coords(l.t)],
          },
        })),
      },
    });
    const colors = { normal: "#4EE1B2", alt: "#E39E3B", offline: "#EB6F75" };
    for (const [id, color] of Object.entries(colors))
      map.addLayer(
        {
          id,
          type: "line",
          source: "measure",
          filter: ["==", "kind", id],
          paint: {
            "line-width": 1.8,
            "line-color": color,
            "line-opacity": 0.9,
            "line-dasharray": id === "normal" ? [1, 2] : [5, 3],
          },
        },
        "road-label",
      );
    let frame = 0;
    if (trace && !rm) {
      map.addLayer(
        {
          id: "pulse",
          type: "line",
          source: "measure",
          filter: ["==", "shared", true],
          paint: {
            "line-width": 7,
            "line-color": colors.normal,
            "line-opacity-transition": { duration: 0 },
          },
        },
        "road-label",
      );
      const tick = (t: number) => {
        map.setPaintProperty(
          "pulse",
          "line-opacity",
          0.32 + 0.3 * Math.sin(t / 220),
        );
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }
    return () => {
      cancelAnimationFrame(frame);
      if (!map.getContainer().isConnected || !map.style) return;
      for (const id of [...Object.keys(colors), "pulse"])
        if (map.getLayer(id)) map.removeLayer(id);
      map.removeSource("measure");
    };
  }, [map, svg, c, s, trace, rm]);
  const stations = s.stations.filter(
    (t) => links.some((l) => l.t === t) || t.stationId === "site_1420",
  );
  const positions = [
    ...stations.map(coords),
    ...s.eligibleGrounds.map(coords),
    ...links.map(({ g, t }): [number, number] => [
      (g.longitude + t.longitude) / 2,
      (g.latitude + t.latitude) / 2,
    ]),
  ];
  useEffect(() => {
    if (!map || svg) return;
    function layout() {
      const root = overlay.current;
      if (!root || !map || root.children.length !== positions.length) return;
      const mobile = root.clientWidth < 1024;
      const left = mobile ? 4 : root.clientWidth < 1280 ? 360 : 400,
        right =
          root.clientWidth - (mobile ? 4 : root.clientWidth < 1280 ? 292 : 320);
      const points = positions.map((p) => map.project(p));
      const boxes = points
        .slice(0, stations.length + s.eligibleGrounds.length)
        .map(({ x, y }) => [x - 10, y - 10, x + 10, y + 10]);
      Array.from(root.children).forEach((node, i) => {
        const el = node as HTMLElement,
          { x, y } = points[i],
          tag = el.lastElementChild as HTMLElement;
        el.style.transform = "translate(" + x + "px," + y + "px)";
        const w = tag.offsetWidth,
          h = tag.offsetHeight,
          mid = el.classList.contains("distance");
        const reverse = el.classList.contains("reverse");
        const offsets = mid
          ? [[-w / 2, -h / 2]]
          : reverse
            ? [
                [-w - 15, -h / 2],
                [15, -h / 2],
              ]
            : [
                [15, -h / 2],
                [-w - 15, -h / 2],
              ];
        for (const dy of [1, -1, 2, -2, 3, -3])
          offsets.push([-w / 2, dy * (h + 5) - h / 2]);
        if (x < 0 || x > root.clientWidth || y < 0 || y > root.clientHeight) {
          tag.style.visibility = "hidden";
          return;
        }
        for (const [dx, dy] of offsets) {
          const a = Math.max(left, Math.min(right - w, x + dx)),
            b = y + dy;
          if (
            b < (mobile ? 2 : 78) ||
            b + h > root.clientHeight - (mobile ? 2 : 100) ||
            boxes.some(
              ([l, t, r, d]) =>
                a < r + 2 && a + w > l - 2 && b < d + 2 && b + h > t - 2,
            )
          )
            continue;
          tag.style.left = a - x + "px";
          tag.style.top = dy + "px";
          boxes.push([a, b, a + w, b + h]);
          return;
        }
        tag.style.visibility = "hidden";
      });
    }
    const draw = () => {
      overlay.current
        ?.querySelectorAll("span")
        .forEach((n) => (n.style.visibility = ""));
      layout();
    };
    draw();
    map.on("move", draw);
    map.on("resize", draw);
    return () => {
      map.off("move", draw);
      map.off("resize", draw);
    };
  }, [map, svg, s, c, hour]);
  if (svg)
    return (
      <div className="plot">
        <CoordinatePlotFallback
          snapshot={s}
          compare={c}
          hour={hour}
          pulse={trace && !rm ? 1 : 0}
          selectedStationId={station}
          onSelectStation={pick}
          onSelectVenue={select}
        />
      </div>
    );
  return (
    <>
      <div id="map" ref={host} />
      {map && (
        <div className="overlay" ref={overlay}>
          {stations.map((t) => {
            const off = links.some((l) => l.t === t && l.simulatedOffline),
              obs = s.observations.find((o) => o.stationId === t.stationId);
            return (
              <button
                key={t.stationId}
                className={
                  "pin radar " +
                  (off ? "off " : "") +
                  (t.stationId === "site_1420" ? "reverse" : "")
                }
                aria-pressed={station === t.stationId}
                onClick={() => pick(t.stationId)}
              >
                <i>{off ? "×" : "◎"}</i>
                <span>
                  {t.stationName.split(",")[0]}
                  <b>
                    {off
                      ? "Offline"
                      : (obs?.valueUgm3?.toFixed(0) ?? "—") + " obs"}
                  </b>
                </span>
              </button>
            );
          })}
          {s.eligibleGrounds.map((g) => (
            <button
              key={g.venueId}
              className="pin reverse"
              onClick={() => select(g.venueId)}
            >
              <i />
              <span>
                {short(g.venueId)}
                <b>
                  {hour}:00 ·{" "}
                  {c.options
                    .find((o) => o.venueId === g.venueId && o.slotHour === hour)
                    ?.q50?.toFixed(0) ?? "—"}
                </b>
              </span>
            </button>
          ))}
          {links.map((l, i) => (
            <div key={i} className="distance">
              <span>{l.distanceKm.toFixed(2)} km</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
