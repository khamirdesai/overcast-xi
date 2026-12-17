import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { CompareResponse, Snapshot } from "@overcast-xi/shared";
import { CoordinatePlotFallback } from "./CoordinatePlotFallback.js";

interface Props {
  snapshot: Snapshot;
  compare: CompareResponse;
  selectedStationId: string | null;
  reducedMotion: boolean;
  forcePlot: boolean;
  onSelectStation: (stationId: string) => void;
  onSelectVenue: (venueId: string) => void;
}

function buildLocalGridGeoJson(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  // 0.01 deg WGS84 graticule inside NW Delhi pilot bounds (zero guessed roads)
  for (let lat = 28.66; lat <= 28.755; lat += 0.01) {
    features.push({
      type: "Feature",
      properties: {},
      geometry: {
        type: "LineString",
        coordinates: [
          [77.10, Number(lat.toFixed(4))],
          [77.20, Number(lat.toFixed(4))],
        ],
      },
    });
  }
  for (let lon = 77.10; lon <= 77.205; lon += 0.01) {
    features.push({
      type: "Feature",
      properties: {},
      geometry: {
        type: "LineString",
        coordinates: [
          [Number(lon.toFixed(4)), 28.66],
          [Number(lon.toFixed(4)), 28.75],
        ],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

function buildLinksGeoJson(snapshot: Snapshot, compare: CompareResponse): GeoJSON.FeatureCollection {
  const groundById = new Map(snapshot.eligibleGrounds.map((g) => [g.venueId, g]));
  const stationById = new Map(snapshot.stations.map((s) => [s.stationId, s]));
  const features: GeoJSON.Feature[] = [];
  for (const link of compare.links) {
    const g = groundById.get(link.venueId);
    const s = stationById.get(link.stationId);
    if (!g || !s) continue;
    features.push({
      type: "Feature",
      properties: {
        venueId: link.venueId,
        stationId: link.stationId,
        label: `${link.distanceKm.toFixed(2)} km`,
        active: link.active && !link.stale,
        shared: link.stationId === "site_1434" && ["pitampura", "ashok_vihar_mdcsc"].includes(link.venueId),
        simulatedOffline: link.simulatedOffline,
        isAlternate: link.isAlternateReference,
      },
      geometry: {
        type: "LineString",
        coordinates: [
          [g.longitude, g.latitude],
          [s.longitude, s.latitude],
        ],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

export const DelhiMap: React.FC<Props> = ({
  snapshot,
  compare,
  selectedStationId,
  reducedMotion,
  forcePlot,
  onSelectStation,
  onSelectVenue,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const [webglFailed, setWebglFailed] = useState(false);
  const [pitched, setPitched] = useState(false);
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    setPulse(0);
  }, [forcePlot, webglFailed, reducedMotion, compare]);
  useEffect(() => {
    if (!pulse) return;
    const timer = window.setTimeout(() => setPulse(0), 1000);
    return () => window.clearTimeout(timer);
  }, [pulse]);
  const shared = ["pitampura", "ashok_vihar_mdcsc"].every((venueId) =>
    compare.links.some((l) => l.venueId === venueId && l.stationId === "site_1434" &&
      l.active && !l.stale && !l.simulatedOffline && !l.isAlternateReference)
  );
  const selectStation = React.useCallback((id: string) => {
    onSelectStation(id);
    if (id === "site_1434" && shared && !reducedMotion &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setPulse((n) => n + 1);
    }
  }, [shared, reducedMotion, onSelectStation]);

  useEffect(() => {
    if (forcePlot || webglFailed || !containerRef.current) return;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        center: [77.149, 28.702],
        zoom: 12.2,
        minZoom: 10,
        maxZoom: 14.8,
        maxBounds: [[77.02, 28.58], [77.28, 28.83]],

        pitch: 0,
        bearing: 0,
        attributionControl: false,
        style: {
          version: 8,
          sources: {
            graticule: {
              type: "geojson",
              data: buildLocalGridGeoJson(),
            },
            links: {
              type: "geojson",
              data: buildLinksGeoJson(snapshot, compare),
            },
          },
          layers: [
            {
              id: "bg",
              type: "background",
              paint: { "background-color": "#0b1b21" },
            },
            {
              id: "graticule-lines",
              type: "line",
              source: "graticule",
              paint: {
                "line-color": "rgba(245, 241, 230, 0.08)",
                "line-width": 1,
              },
            },
            {
              id: "evidence-links-solid",
              type: "line",
              source: "links",
              filter: ["all", ["==", ["get", "simulatedOffline"], false], ["==", ["get", "isAlternate"], false]],
              paint: {
                "line-color": ["case", ["get", "active"], "#4ee1b2", "#91aaa5"],
                "line-width": 2.4,
                "line-opacity": 0.9,
              },
            },
            {
              id: "shared-pulse",
              type: "line",
              source: "links",
              filter: ["all", ["get", "shared"], ["get", "active"], ["!", ["get", "simulatedOffline"]], ["!", ["get", "isAlternate"]]],
              paint: {
                "line-color": "#4ee1b2",
                "line-opacity": 0,
                "line-width": 14,
                "line-opacity-transition": { duration: 0 },
              },
            },
            {
              id: "evidence-links-dashed",
              type: "line",
              source: "links",
              filter: ["any", ["==", ["get", "simulatedOffline"], true], ["==", ["get", "isAlternate"], true]],
              paint: {
                "line-color": [
                  "case",
                  ["==", ["get", "simulatedOffline"], true],
                  "#eb6f75",
                  "#e39e3b",
                ],
                "line-width": 2.2,
                "line-dasharray": [3, 2],
              },
            },
          ],
        },
      });

      map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-left");
      map.on("error", () => {
        setWebglFailed(true);
      });
      mapRef.current = map;
    } catch {
      setWebglFailed(true);
      return;
    }

    const observer = new ResizeObserver(() => {
      map.resize();
      if (map.getContainer().clientWidth && !map.getPitch()) {
        map.fitBounds([[77.110, 28.666], [77.190, 28.738]], {
          padding: { top: 36, bottom: 42, left: 32, right: 44 },
          duration: 0,
          maxZoom: 12.4,
        });
      }
    });
    observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [forcePlot, webglFailed]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !pulse || !shared || reducedMotion) return;
    const pref = window.matchMedia("(prefers-reduced-motion: reduce)");
    const start = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const t = pref.matches ? 1 : Math.min(1, (now - start) / 950);
      if (map.getLayer("shared-pulse")) {
        map.setPaintProperty("shared-pulse", "line-opacity", 0.65 * Math.sin(Math.PI * t));
      }
      if (t < 1) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      if (mapRef.current === map && map.getLayer("shared-pulse")) {
        map.setPaintProperty("shared-pulse", "line-opacity", 0);
      }
    };
  }, [pulse, shared, reducedMotion, forcePlot, webglFailed]);

  // Sync GeoJSON links and DOM markers when compare/snapshot/selection changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || forcePlot || webglFailed) return;

    const updateLayers = () => {
      const src = map.getSource("links") as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(buildLinksGeoJson(snapshot, compare));
      }
    };

    if (map.getSource("links")) {
      updateLayers();
    } else {
      map.once("load", updateLayers);
    }

    const focused = markersRef.current.find((m) => m.getElement() === document.activeElement)
      ?.getElement().dataset.id;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    const obsByStation = new Map(snapshot.observations.map((o) => [o.stationId, o]));

    // Station markers (amber indexed squares)
    for (const st of snapshot.stations) {
      if (!["site_1434", "site_1420", "site_1430", "site_125"].includes(st.stationId)) continue;
      const obs = obsByStation.get(st.stationId);
      const simOff = compare.links.some(
        (l) => l.stationId === st.stationId && l.simulatedOffline
      );
      const isSelected = selectedStationId === st.stationId;
      const el = document.createElement("button");
      el.type = "button";
      el.dataset.id = st.stationId;
      el.setAttribute("aria-pressed", String(isSelected));
      if (simOff) el.className = "outage";
      el.setAttribute(
        "aria-label",
        `Station ${st.stationName}, ${simOff ? "simulated offline" : obs?.valueUgm3 ?? "stale"}`
      );
      const isEastEdge = st.stationId === "site_1420";
      el.style.cssText =
        `display:flex;align-items:center;gap:6px;background:transparent;border:none;padding:0;cursor:pointer;${
          isEastEdge ? "flex-direction:row-reverse;" : ""
        }`;
      const sq = document.createElement("span");
      sq.style.cssText = `width:14px;height:14px;display:inline-block;background:${
        simOff ? "#eb6f75" : "#e39e3b"
      };border:2px solid ${isSelected ? "#4ee1b2" : "#0b1b21"};`;
      const lbl = document.createElement("span");
      lbl.style.cssText =
        "background:rgba(11,27,33,0.9);color:#f8cc82;padding:2px 6px;border-radius:4px;font-size:11px;font-family:IBM Plex Mono,monospace;border:1px solid rgba(245,241,230,0.2);white-space:nowrap;";
      const shortName = st.stationName.split(",")[0];
      lbl.textContent = simOff
        ? `${shortName} (OFF)`
        : obs?.valueUgm3 !== null && obs?.valueUgm3 !== undefined
        ? `${shortName} · ${Math.round(obs.valueUgm3)}`
        : `${shortName} (STALE)`;

      el.appendChild(sq);
      el.appendChild(lbl);
      el.addEventListener("click", () => {
        selectStation(st.stationId);
        if (!reducedMotion && st.stationId !== "site_1434") {
          map.easeTo({ center: [st.longitude, st.latitude], pitch: 38, duration: 700 });
          setPitched(true);
        }
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: isEastEdge ? "right" : st.stationId === "site_1434" ? "bottom-left" : "left",
        offset: isEastEdge ? [7, 4] : st.stationId === "site_1434" ? [-7, 4] : [-7, 0],
      })
        .setLngLat([st.longitude, st.latitude])
        .addTo(map);
      markersRef.current.push(marker);
    }

    // Ground markers (mint cricket-oval symbols)
    for (const g of snapshot.eligibleGrounds) {
      const isChosen = compare.action.venueId === g.venueId;
      const el = document.createElement("button");
      el.type = "button";
      el.dataset.id = g.venueId;
      el.setAttribute("aria-label", `Ground ${g.name}`);
      el.style.cssText =
        "display:flex;align-items:center;gap:6px;background:transparent;border:none;padding:0;cursor:pointer;";
      const oval = document.createElement("span");
      oval.style.cssText = `width:20px;height:14px;border-radius:50%;display:inline-block;background:#102925;border:${
        isChosen ? "2.5px" : "1.8px"
      } solid ${isChosen ? "#4ee1b2" : "#8df0d0"};`;
      const lbl = document.createElement("span");
      lbl.style.cssText =
        "background:rgba(16,41,37,0.92);color:#f5f1e6;padding:2px 6px;border-radius:4px;font-size:11.5px;font-weight:600;border:1px solid rgba(78,225,178,0.35);white-space:nowrap;";
      lbl.textContent =
        g.venueId === "pitampura"
          ? "Pitampura"
          : g.venueId === "rohini_s14"
          ? "Rohini Sec 14"
          : "Ashok Vihar (MDCSC)";

      el.style.flexDirection = "row-reverse";
      el.appendChild(oval);
      el.appendChild(lbl);
      el.addEventListener("click", () => {
        onSelectVenue(g.venueId);
        if (!reducedMotion) {
          map.easeTo({ center: [g.longitude, g.latitude], pitch: 38, duration: 700 });
          setPitched(true);
        }
      });

      const marker = new maplibregl.Marker({ element: el, anchor: "right", offset: [10, 0] })
        .setLngLat([g.longitude, g.latitude])
        .addTo(map);
      markersRef.current.push(marker);
    }
    if (focused) {
      markersRef.current.find((m) => m.getElement().dataset.id === focused)?.getElement().focus({ preventScroll: true });
    }
    return () => { map.off("load", updateLayers); };
  }, [snapshot, compare, selectedStationId, reducedMotion, forcePlot, webglFailed, selectStation, onSelectVenue]);

  const resetNorthUp = () => {
    setPitched(false);
    if (mapRef.current) {
      mapRef.current.easeTo({
        center: [77.149, 28.702],
        pitch: 0,
        bearing: 0,
        duration: reducedMotion ? 0 : 650,
      });
    }
  };

  if (forcePlot || webglFailed) {
    return (
      <>
        {webglFailed && !forcePlot && <span className="fallback-note" role="status">WebGL unavailable · Coordinate plot</span>}
        <CoordinatePlotFallback
          snapshot={snapshot}
          compare={compare}
          selectedStationId={selectedStationId}
          pulse={shared && !reducedMotion ? pulse : 0}
          onSelectStation={selectStation}
          onSelectVenue={onSelectVenue}
        />
      </>
    );
  }

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <div ref={containerRef} style={{ width: "100%", height: "100%" }} />
      {pitched && (
        <button
          type="button"
          className="btn"
          onClick={resetNorthUp}
          style={{ position: "absolute", top: 10, right: 10, zIndex: 5 }}
        >
          Reset north-up
        </button>
      )}
    </div>
  );
};
