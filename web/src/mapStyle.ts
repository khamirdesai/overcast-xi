import type {
  ExpressionSpecification,
  LayerSpecification,
  StyleSpecification,
} from "maplibre-gl";

const zoom = (
  a: number,
  b: number,
  c: number,
  d: number
): ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], a, b, c, d];

const src = (layer: string, ...classes: string[]) => ({
  source: "omt",
  "source-layer": layer,
  ...(classes.length
    ? { filter: ["in", "class", ...classes] as ["in", string, ...string[]] }
    : {}),
});

const road = (
  id: string,
  color: string,
  width: ExpressionSpecification,
  ...classes: string[]
): LayerSpecification => ({
  id,
  type: "line",
  ...src("transportation", ...classes),
  layout: { "line-cap": "round", "line-join": "round" },
  paint: { "line-color": color, "line-width": width },
});

function labelLayer(place: boolean, day:boolean): LayerSpecification {
  return {
    id: place ? "place-label" : "road-label",
    type: "symbol",
    ...(place
      ? src("place", "suburb", "neighbourhood", "quarter")
      : src("transportation_name", "motorway", "trunk", "primary", "secondary")),
    layout: {
      "symbol-placement": place ? "point" : "line",
      "text-field": [
        "coalesce",
        ["get", "name:en"],
        ["get", "name:latin"],
        ["get", "name"],
      ],
      "text-font": [place ? "Noto Sans Bold" : "Noto Sans Regular"],
      "text-size": place ? zoom(11, 11, 16, 13.5) : zoom(12, 9.5, 16, 11.5),
      "text-transform": place ? "uppercase" : "none",
      "text-letter-spacing": place ? 0.14 : 0.02,
      "text-padding": place ? 14 : 6,
    },
    paint: {
      "text-color": day ? "#1F2924" : place ? "#E6ECF1" : "#9BB0BF",
      "text-opacity": 1,
      "text-halo-color": day ? "#FAF8F3" : "#0A1118",
      "text-halo-width": place ? 1.8 : 1.3,
    },
  };
}

/**
 * Architectural OpenFreeMap vector style for NW Delhi.
 * Excludes all political boundary layers and keeps missing building heights flat.
 */
export function createOvercastMapStyle(theme:"day"|"night"="day"): StyleSpecification {
  const day=theme==="day"
  return {
    version: 8,
    sources: {
      omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    light: {
      anchor: "map",
      position: [1.3, 215, 38],
      color: "#F2EFE9",
      intensity: 0.28,
    },
    sky: {
      "sky-color": day ? "#CFE5DC" : "#07111D",
      "horizon-color": day ? "#F3EFE4" : "#13293D",
      "fog-color": day ? "#EAE6DC" : "#0A1726",
      "sky-horizon-blend": 0.65,
      "horizon-fog-blend": 0.72,
      "fog-ground-blend": 0.48,
    },
    layers: [
      {
        id: "bg",
        type: "background",
        paint: { "background-color": day ? "#EFECE4" : "#0A1118" },
      },
      {
        id: "landcover-grass",
        type: "fill",
        ...src("landcover", "grass", "wood"),
        paint: { "fill-color": day ? "#D8E6DC" : "#0F2928", "fill-opacity": 0.55 },
      },
      {
        id: "park",
        type: "fill",
        ...src("park"),
        paint: {
          "fill-color": day ? "#D8E6DC" : "#0D2524",
          "fill-outline-color": day ? "#D8E6DC" : "#1B4B44",
        },
      },
      {
        id: "landuse-pitch",
        type: "fill",
        ...src("landuse", "pitch", "track"),
        paint: {
          "fill-color": day ? "#2E8B57" : "#14483D",
          "fill-opacity": zoom(12, 0.75, 15, 0.95),
        },
      },
      {
        id: "pitch-edge",
        type: "line",
        ...src("landuse", "pitch", "track"),
        paint: {
          "line-color": day ? "#2E8B57" : "#34D399",
          "line-width": zoom(12, 0.5, 16, 1.4),
          "line-opacity": 0.45,
        },
      },
      {
        id: "water",
        type: "fill",
        ...src("water"),
        paint: { "fill-color": day ? "#D7E2E4" : "#061018" },
      },
      {
        id: "waterway",
        type: "line",
        ...src("waterway", "river", "canal", "drain"),
        paint: {
          "line-color": day ? "#D7E2E4" : "#103246",
          "line-width": zoom(11, 0.8, 16, 3.2),
        },
      },
      ...(day ? [
        road("minor-edge","#D5CFC3",zoom(13,1.1,17,5),"minor","service"),
        road("secondary-edge","#D5CFC3",zoom(11,1.2,17,7.7),"tertiary","secondary"),
        road("primary-edge","#D5CFC3",zoom(11,1.6,17,11),"primary","trunk"),
        road("motorway-edge","#D5CFC3",zoom(11,2,17,13.5),"motorway")
      ] : []),
      road("road-minor", day ? "#FFFFFF" : "#0F202C", zoom(13, 0.45, 17, 3.8), "minor", "service"),
      road(
        "road-tert-sec",
        day ? "#FFFFFF" : "#172D3E",
        zoom(11, 0.6, 17, 6.5),
        "tertiary",
        "secondary"
      ),
      road("road-primary", day ? "#FFFFFF" : "#1B364B", zoom(11, 0.9, 17, 9.5), "primary", "trunk"),
      road("road-motorway", day ? "#FFFFFF" : "#264963", zoom(11, 1.3, 17, 12), "motorway"),
      {
        id: "rail",
        type: "line",
        ...src("transportation", "rail"),
        paint: {
          "line-color": day ? "#A69E91" : "#1E3849",
          "line-width": 1.2,
          "line-dasharray": [3, 3],
        },
      },
      {
        id: "bldg-flat",
        type: "fill",
        ...src("building"),
        minzoom: 12,
        filter: ["==", "hide_3d", true],
        paint: { "fill-color": day ? "#E4DCCB" : "#10222E", "fill-opacity": 0.75 },
      },
      {
        id: "bldg-3d",
        type: "fill-extrusion",
        ...src("building"),
        minzoom: 11.8,
        filter: ["!=", "hide_3d", true],
        paint: {
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 11],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-color": [
            "interpolate",
            ["linear"],
            ["coalesce", ["get", "render_height"], 11],
            0,
            day ? "#EAE3D5" : "#122334",
            22,
            day ? "#CFD5CC" : "#1E4059",
            55,
            day ? "#9BB2A7" : "#315C78",
          ],
          "fill-extrusion-opacity": 0.92,
          "fill-extrusion-vertical-gradient": true,
        },
      },
      labelLayer(false,day),
      labelLayer(true,day),
    ],
  };
}
