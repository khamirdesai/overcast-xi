import type {
  StyleSpecification,
  LayerSpecification,
  ExpressionSpecification,
} from "maplibre-gl";
const zoom = (
  a: number,
  b: number,
  c: number,
  d: number,
): ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], a, b, c, d];
const source = (layer: string, ...classes: string[]) => ({
  source: "omt",
  "source-layer": layer,
  ...(classes.length
    ? { filter: ["in", "class", ...classes] as ["in", string, ...string[]] }
    : {}),
});
const line = (
  id: string,
  color: string,
  width: ExpressionSpecification,
  ...classes: string[]
): LayerSpecification => ({
  id,
  type: "line",
  ...source("transportation", ...classes),
  paint: { "line-color": color, "line-width": width },
});
const pitch = source("landuse", "pitch");
function label(place: boolean): LayerSpecification {
  return {
    id: place ? "place-label" : "road-label",
    type: "symbol",
    ...(place
      ? source("place", "suburb", "neighbourhood", "quarter")
      : source(
          "transportation_name",
          "motorway",
          "trunk",
          "primary",
          "secondary",
        )),
    layout: {
      "symbol-placement": place ? "point" : "line",
      "text-field": [
        "coalesce",
        ["get", "name:en"],
        ["get", "name:latin"],
        ["get", "name"],
      ],
      "text-font": [place ? "Noto Sans Bold" : "Noto Sans Regular"],
      "text-size": place ? zoom(11, 11, 17, 14) : zoom(11, 10, 17, 12),
      "text-transform": place ? "uppercase" : "none",
      "text-letter-spacing": place ? 0.12 : 0,
    },
    paint: {
      "text-color": "#F5F1E6",
      "text-opacity": place ? 0.85 : 0.62,
      "text-halo-color": "#0A1922",
      "text-halo-width": place ? 1.5 : 1.2,
    },
  };
}
export function createOvercastMapStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    light: {
      anchor: "map",
      position: [1.2, 210, 35],
      color: "#F5F1E6",
      intensity: 0.25,
    },
    layers: [
      {
        id: "bg",
        type: "background",
        paint: { "background-color": "#0A1922" },
      },
      {
        id: "landcover-grass",
        type: "fill",
        ...source("landcover", "grass", "wood"),
        paint: { "fill-color": "#12312F", "fill-opacity": 0.55 },
      },
      {
        id: "park",
        type: "fill",
        ...source("park"),
        paint: { "fill-color": "#12312F", "fill-outline-color": "#1A4D43" },
      },
      {
        id: "landuse-pitch",
        type: "fill",
        ...pitch,
        paint: {
          "fill-color": "#1A4D43",
          "fill-opacity": zoom(12, 0.7, 15, 1),
        },
      },
      {
        id: "pitch-edge",
        type: "line",
        ...pitch,
        paint: {
          "line-color": "#4EE1B2",
          "line-width": zoom(12, 0.3, 16, 1.2),
          "line-opacity": 0.35,
        },
      },
      {
        id: "water",
        type: "fill",
        ...source("water"),
        paint: { "fill-color": "#081520" },
      },
      {
        id: "waterway",
        type: "line",
        ...source("waterway", "river", "canal", "drain"),
        paint: { "line-color": "#123446", "line-width": zoom(11, 0.6, 16, 3) },
      },
      line("road-minor", "#132634", zoom(13, 0.4, 17, 4), "minor", "service"),
      line(
        "road-tert/sec",
        "#183041",
        zoom(11, 0.5, 17, 7),
        "tertiary",
        "secondary",
      ),
      line(
        "road-primary",
        "#1E3A4E",
        zoom(11, 0.8, 17, 10),
        "primary",
        "trunk",
      ),
      line("road-motorway", "#25465C", zoom(11, 1.2, 17, 12), "motorway"),
      {
        id: "rail",
        type: "line",
        ...source("transportation", "rail"),
        paint: { "line-color": "#1C3442", "line-dasharray": [3, 3] },
      },
      {
        id: "bldg-flat",
        type: "fill",
        ...source("building"),
        minzoom: 13,
        filter: ["!has", "render_height"],
        paint: { "fill-color": "#132A36" },
      },
      {
        id: "bldg-3d",
        type: "fill-extrusion",
        ...source("building"),
        minzoom: 13,
        filter: ["all", ["has", "render_height"], ["!=", "hide_3d", true]],
        paint: {
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 0],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-color": [
            "interpolate",
            ["linear"],
            ["coalesce", ["get", "render_height"], 0],
            0,
            "#132A36",
            40,
            "#1C3B4B",
          ],
          "fill-extrusion-opacity": 0.92,
          "fill-extrusion-vertical-gradient": true,
        },
      },
      label(false),
      label(true),
    ],
  };
}
