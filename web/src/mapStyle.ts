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

function labelLayer(place: boolean): LayerSpecification {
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
      "text-color": place ? "#E6ECF1" : "#9BB0BF",
      "text-opacity": place ? 0.86 : 0.72,
      "text-halo-color": "#08121A",
      "text-halo-width": place ? 1.8 : 1.3,
    },
  };
}

/**
 * Architectural dark-slate OpenFreeMap vector style for NW Delhi.
 * Excludes all political boundary layers and keeps missing building heights flat.
 */
export function createOvercastMapStyle(): StyleSpecification {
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
    layers: [
      {
        id: "bg",
        type: "background",
        paint: { "background-color": "#08121A" },
      },
      {
        id: "landcover-grass",
        type: "fill",
        ...src("landcover", "grass", "wood"),
        paint: { "fill-color": "#0F2928", "fill-opacity": 0.55 },
      },
      {
        id: "park",
        type: "fill",
        ...src("park"),
        paint: {
          "fill-color": "#102E2C",
          "fill-outline-color": "#1B4B44",
        },
      },
      {
        id: "landuse-pitch",
        type: "fill",
        ...src("landuse", "pitch", "track"),
        paint: {
          "fill-color": "#184C42",
          "fill-opacity": zoom(12, 0.75, 15, 0.95),
        },
      },
      {
        id: "pitch-edge",
        type: "line",
        ...src("landuse", "pitch", "track"),
        paint: {
          "line-color": "#34D399",
          "line-width": zoom(12, 0.5, 16, 1.4),
          "line-opacity": 0.45,
        },
      },
      {
        id: "water",
        type: "fill",
        ...src("water"),
        paint: { "fill-color": "#061018" },
      },
      {
        id: "waterway",
        type: "line",
        ...src("waterway", "river", "canal", "drain"),
        paint: {
          "line-color": "#103246",
          "line-width": zoom(11, 0.8, 16, 3.2),
        },
      },
      road("road-minor", "#112230", zoom(13, 0.45, 17, 3.8), "minor", "service"),
      road(
        "road-tert-sec",
        "#172D3E",
        zoom(11, 0.6, 17, 6.5),
        "tertiary",
        "secondary"
      ),
      road("road-primary", "#1F3D52", zoom(11, 0.9, 17, 9.5), "primary", "trunk"),
      road("road-motorway", "#284E68", zoom(11, 1.3, 17, 12), "motorway"),
      {
        id: "rail",
        type: "line",
        ...src("transportation", "rail"),
        paint: {
          "line-color": "#1E3849",
          "line-width": 1.2,
          "line-dasharray": [3, 3],
        },
      },
      {
        id: "bldg-flat",
        type: "fill",
        ...src("building"),
        minzoom: 13,
        filter: ["!has", "render_height"],
        paint: { "fill-color": "#10222E", "fill-opacity": 0.9 },
      },
      {
        id: "bldg-3d",
        type: "fill-extrusion",
        ...src("building"),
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
            "#112430",
            35,
            "#1C3B4D",
          ],
          "fill-extrusion-opacity": 0.9,
          "fill-extrusion-vertical-gradient": true,
        },
      },
      labelLayer(false),
      labelLayer(true),
    ],
  };
}
