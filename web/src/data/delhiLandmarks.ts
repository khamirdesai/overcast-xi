// Famous NW Delhi 3D architectural landmarks & DDA cricket stadium bowls
// rendered via MapLibre fill-extrusion + turf layers at exact WGS84 coordinates.

function makeCircleRing(
  lon: number,
  lat: number,
  radiusMetersX: number,
  radiusMetersY: number = radiusMetersX,
  segments: number = 20,
  rotationDeg: number = 0
): Array<[number, number]> {
  const metersPerLat = 111320;
  const metersPerLon = 111320 * Math.cos((lat * Math.PI) / 180);
  const rot = (rotationDeg * Math.PI) / 180;
  const ring: Array<[number, number]> = [];
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * 2 * Math.PI;
    const dx = radiusMetersX * Math.cos(theta);
    const dy = radiusMetersY * Math.sin(theta);
    const rx = dx * Math.cos(rot) - dy * Math.sin(rot);
    const ry = dx * Math.sin(rot) + dy * Math.cos(rot);
    ring.push([
      Number((lon + rx / metersPerLon).toFixed(6)),
      Number((lat + ry / metersPerLat).toFixed(6)),
    ]);
  }
  return ring;
}

function makeOctagon(lon: number, lat: number, radiusMeters: number): Array<[number, number]> {
  return makeCircleRing(lon, lat, radiusMeters, radiusMeters, 8, 22.5);
}

function makeRingBand(
  lon: number,
  lat: number,
  outerRx: number,
  outerRy: number,
  innerRx: number,
  innerRy: number,
  rotationDeg: number = 0
): Array<Array<[number, number]>> {
  const outer = makeCircleRing(lon, lat, outerRx, outerRy, 28, rotationDeg);
  const inner = makeCircleRing(lon, lat, innerRx, innerRy, 28, rotationDeg).reverse();
  return [outer, inner];
}

export interface LandmarkLabelPoint {
  id: string;
  name: string;
  subtitle: string;
  lon: number;
  lat: number;
  kind: "tower" | "park" | "campus";
}

export const LANDMARK_LABELS: LandmarkLabelPoint[] = [
  {
    id: "pitampura_tv_tower",
    name: "Pitampura TV Tower",
    subtitle: "235m iconic spire",
    lon: 77.152,
    lat: 28.6989,
    kind: "tower",
  },
  {
    id: "japanese_park",
    name: "Japanese Park",
    subtitle: "Swarn Jayanti Lake",
    lon: 77.1145,
    lat: 28.7168,
    kind: "park",
  },
  {
    id: "du_north_campus",
    name: "DU North Campus",
    subtitle: "Origin Hub",
    lon: 77.2115,
    lat: 28.6882,
    kind: "campus",
  },
];

export const LANDMARKS_3D_GEOJSON: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [
    // 1. Pitampura TV Tower (235m multi-tier architectural prism at 77.1520, 28.6989)
    {
      type: "Feature",
      properties: { name: "Pitampura TV Tower Podium", height: 28, base: 0, color: "#334155", opacity: 0.92 },
      geometry: { type: "Polygon", coordinates: [makeOctagon(77.152, 28.6989, 54)] },
    },
    {
      type: "Feature",
      properties: { name: "Pitampura TV Tower Shaft", height: 168, base: 28, color: "#64748B", opacity: 0.94 },
      geometry: { type: "Polygon", coordinates: [makeOctagon(77.152, 28.6989, 26)] },
    },
    {
      type: "Feature",
      properties: { name: "Pitampura TV Tower Observation Pod", height: 196, base: 168, color: "#38BDF8", opacity: 0.96 },
      geometry: { type: "Polygon", coordinates: [makeOctagon(77.152, 28.6989, 44)] },
    },
    {
      type: "Feature",
      properties: { name: "Pitampura TV Tower Spire", height: 235, base: 196, color: "#E2E8F0", opacity: 0.98 },
      geometry: { type: "Polygon", coordinates: [makeOctagon(77.152, 28.6989, 10)] },
    },

    // 2. Swarn Jayanti / Japanese Park Lake & Pavilion (77.1145, 28.7168)
    {
      type: "Feature",
      properties: { name: "Japanese Park Central Pavilion", height: 26, base: 0, color: "#2DD4BF", opacity: 0.86 },
      geometry: { type: "Polygon", coordinates: [makeOctagon(77.1145, 28.7168, 38)] },
    },

    // 3. DU North Campus Viceregal Clock Tower (77.2115, 28.6882)
    {
      type: "Feature",
      properties: { name: "DU North Campus Base", height: 24, base: 0, color: "#475569", opacity: 0.9 },
      geometry: { type: "Polygon", coordinates: [makeOctagon(77.2115, 28.6882, 48)] },
    },
    {
      type: "Feature",
      properties: { name: "DU North Campus Spire", height: 64, base: 24, color: "#FBBF24", opacity: 0.92 },
      geometry: { type: "Polygon", coordinates: [makeOctagon(77.2115, 28.6882, 18)] },
    },

    // 4. Three DDA Cricket Stadium Bowls (terraced outer concrete stand rings)
    {
      type: "Feature",
      properties: { name: "Pitampura Cricket Stadium Bowl", height: 18, base: 0, color: "#1E293B", opacity: 0.9 },
      geometry: { type: "Polygon", coordinates: makeRingBand(77.14935, 28.697242, 130, 105, 92, 74, -14) },
    },
    {
      type: "Feature",
      properties: { name: "MDCSC Ashok Vihar Bowl", height: 18, base: 0, color: "#1E293B", opacity: 0.9 },
      geometry: { type: "Polygon", coordinates: makeRingBand(77.16695, 28.683828, 135, 108, 95, 76, 18) },
    },
    {
      type: "Feature",
      properties: { name: "Rohini Sec 14 Stadium Bowl", height: 18, base: 0, color: "#1E293B", opacity: 0.9 },
      geometry: { type: "Polygon", coordinates: makeRingBand(77.1295, 28.710689, 130, 104, 92, 73, 6) },
    },
  ],
};

export const CRICKET_TURF_GEOJSON: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [
    // Crisp Japanese Park lagoon highlight
    {
      type: "Feature",
      properties: { kind: "lake" },
      geometry: { type: "Polygon", coordinates: [makeCircleRing(77.1145, 28.7168, 220, 145, 24, 22)] },
    },
    // Emerald cricket outfields
    {
      type: "Feature",
      properties: { kind: "turf", venueId: "pitampura" },
      geometry: { type: "Polygon", coordinates: [makeCircleRing(77.14935, 28.697242, 92, 74, 28, -14)] },
    },
    {
      type: "Feature",
      properties: { kind: "turf", venueId: "ashok_vihar_mdcsc" },
      geometry: { type: "Polygon", coordinates: [makeCircleRing(77.16695, 28.683828, 95, 76, 28, 18)] },
    },
    {
      type: "Feature",
      properties: { kind: "turf", venueId: "rohini_s14" },
      geometry: { type: "Polygon", coordinates: [makeCircleRing(77.1295, 28.710689, 92, 73, 28, 6)] },
    },
    // Central 22-yard cricket pitch strips
    {
      type: "Feature",
      properties: { kind: "pitch" },
      geometry: { type: "Polygon", coordinates: [makeCircleRing(77.14935, 28.697242, 6, 18, 8, -14)] },
    },
    {
      type: "Feature",
      properties: { kind: "pitch" },
      geometry: { type: "Polygon", coordinates: [makeCircleRing(77.16695, 28.683828, 6, 18, 8, 18)] },
    },
    {
      type: "Feature",
      properties: { kind: "pitch" },
      geometry: { type: "Polygon", coordinates: [makeCircleRing(77.1295, 28.710689, 6, 18, 8, 6)] },
    },
  ],
};

/** Helper to construct octagonal 3D extruded prism geometry for any CPCB station tower */
export function buildStationTowerGeoJson(
  stations: Array<{
    stationId: string;
    stationName: string;
    longitude: number;
    latitude: number;
    valueUgm3: number | null;
    isCore: boolean;
  }>,
  selectedStationId: string | null, day=true
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const s of stations) {
    if (!s.isCore) continue;
    const val = s.valueUgm3 ?? 60;
    const heightM = Math.round(Math.max(42, Math.min(225, 11.2 * Math.sqrt(val))));
    const color =
      s.valueUgm3 == null
        ? "#64748B"
        : val < 90
        ? "#10B981"
        : val < 180
        ? "#F59E0B"
        : val < 260
        ? "#FB7185"
        : "#F43F5E";
    features.push({
      type: "Feature",
      properties: {
        stationId: s.stationId,
        stationName: s.stationName,
        valueUgm3: s.valueUgm3,
        height: heightM,
        color: day && s.valueUgm3 != null ? val < 90 ? "#2F6B3A" : val < 180 ? "#C2591A" : "#C81E3B" : color,
        selected: s.stationId === selectedStationId,
      },
      geometry: {
        type: "Polygon",
        coordinates: [makeOctagon(s.longitude, s.latitude, s.stationId === selectedStationId ? 105 : 85)],
      },
    });
  }
  return { type: "FeatureCollection", features };
}
