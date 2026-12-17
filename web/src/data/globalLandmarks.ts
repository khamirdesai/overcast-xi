import type { GeoPlace } from "@overcast-xi/shared";

export interface GlobalPlaceLandmark {
  id: string;
  name: string;
  lat: number;
  lon: number;
  kind: "waterfront" | "park" | "hub" | "corridor";
  pmFactor: number;
}

const CURATED_LANDMARKS: Record<string, GlobalPlaceLandmark[]> = {
  mumbai: [
    { id: "bom-marine", name: "Marine Drive", lat: 18.9432, lon: 72.8235, kind: "waterfront", pmFactor: 0.84 },
    { id: "bom-bkc", name: "BKC Financial Hub", lat: 19.0668, lon: 72.8682, kind: "hub", pmFactor: 1.08 },
    { id: "bom-juhu", name: "Juhu Beachfront", lat: 19.0988, lon: 72.8264, kind: "waterfront", pmFactor: 0.82 },
    { id: "bom-powai", name: "Powai Lakefront", lat: 19.1264, lon: 72.905, kind: "park", pmFactor: 0.92 },
  ],
  "new delhi": [
    { id: "del-india-gate", name: "India Gate Lawn", lat: 28.6129, lon: 77.2295, kind: "park", pmFactor: 0.95 },
    { id: "del-cp", name: "Connaught Place", lat: 28.6315, lon: 77.2167, kind: "hub", pmFactor: 1.06 },
    { id: "del-pitampura", name: "Pitampura TV Tower", lat: 28.6989, lon: 77.1319, kind: "corridor", pmFactor: 1.1 },
    { id: "del-lodhi", name: "Lodhi Gardens", lat: 28.5931, lon: 77.2197, kind: "park", pmFactor: 0.88 },
  ],
  sydney: [
    { id: "syd-opera", name: "Sydney Opera House", lat: -33.8568, lon: 151.2153, kind: "waterfront", pmFactor: 0.85 },
    { id: "syd-barangaroo", name: "Barangaroo Reserve", lat: -33.8586, lon: 151.2016, kind: "park", pmFactor: 0.88 },
    { id: "syd-bondi", name: "Bondi Coastal Walk", lat: -33.8908, lon: 151.2743, kind: "waterfront", pmFactor: 0.78 },
    { id: "syd-cbd", name: "CBD Wynyard Corridor", lat: -33.866, lon: 151.2065, kind: "hub", pmFactor: 1.08 },
  ],
  london: [
    { id: "lon-hyde", name: "Hyde Park Serpentine", lat: 51.5073, lon: -0.1657, kind: "park", pmFactor: 0.86 },
    { id: "lon-southbank", name: "Thames South Bank", lat: 51.5055, lon: -0.1149, kind: "waterfront", pmFactor: 0.94 },
    { id: "lon-canary", name: "Canary Wharf", lat: 51.5054, lon: -0.0235, kind: "hub", pmFactor: 1.05 },
    { id: "lon-hampstead", name: "Hampstead Heath", lat: 51.5608, lon: -0.163, kind: "park", pmFactor: 0.8 },
  ],
  "new york": [
    { id: "nyc-central", name: "Central Park Loop", lat: 40.7812, lon: -73.9665, kind: "park", pmFactor: 0.85 },
    { id: "nyc-hudson", name: "Hudson River Greenway", lat: 40.7308, lon: -74.0112, kind: "waterfront", pmFactor: 0.83 },
    { id: "nyc-midtown", name: "Midtown Fifth Ave", lat: 40.7549, lon: -73.984, kind: "hub", pmFactor: 1.1 },
    { id: "nyc-brooklyn", name: "Brooklyn Bridge Park", lat: 40.7003, lon: -73.9967, kind: "waterfront", pmFactor: 0.89 },
  ],
  tokyo: [
    { id: "tyo-imperial", name: "Imperial Palace Loop", lat: 35.6852, lon: 139.7528, kind: "park", pmFactor: 0.86 },
    { id: "tyo-shibuya", name: "Shibuya Crossing", lat: 35.6595, lon: 139.7004, kind: "hub", pmFactor: 1.08 },
    { id: "tyo-odaiba", name: "Odaiba Waterfront", lat: 35.6275, lon: 139.7764, kind: "waterfront", pmFactor: 0.82 },
    { id: "tyo-yoyogi", name: "Yoyogi Forest Track", lat: 35.6717, lon: 139.6949, kind: "park", pmFactor: 0.84 },
  ],
  bengaluru: [
    { id: "blr-cubbon", name: "Cubbon Park", lat: 12.9764, lon: 77.5929, kind: "park", pmFactor: 0.85 },
    { id: "blr-hebbal", name: "Hebbal Lake", lat: 13.045, lon: 77.5896, kind: "waterfront", pmFactor: 0.92 },
    { id: "blr-indira", name: "Indiranagar 100ft Rd", lat: 12.9784, lon: 77.6408, kind: "hub", pmFactor: 1.08 },
    { id: "blr-lalbagh", name: "Lalbagh Botanical", lat: 12.9507, lon: 77.5848, kind: "park", pmFactor: 0.86 },
  ],
  surat: [
    { id: "srt-tapi", name: "Tapi Riverfront", lat: 21.1959, lon: 72.815, kind: "waterfront", pmFactor: 0.89 },
    { id: "srt-vesu", name: "Vesu Canal Walkway", lat: 21.1422, lon: 72.7712, kind: "park", pmFactor: 0.86 },
    { id: "srt-dumas", name: "Dumas Coastal Breeze", lat: 21.0846, lon: 72.7104, kind: "waterfront", pmFactor: 0.78 },
    { id: "srt-ring", name: "Ring Road Textile Hub", lat: 21.1862, lon: 72.8421, kind: "corridor", pmFactor: 1.1 },
  ],
};

export function getLandmarksForPlace(place: GeoPlace): GlobalPlaceLandmark[] {
  const key = place.name.trim().toLowerCase();
  const direct = CURATED_LANDMARKS[key];
  if (direct) return direct;

  // Match nearby curated landmark set within ~0.45 deg
  for (const list of Object.values(CURATED_LANDMARKS)) {
    const first = list[0];
    if (
      first &&
      Math.abs(first.lat - place.latitude) < 0.45 &&
      Math.abs(first.lon - place.longitude) < 0.45
    ) {
      return list;
    }
  }

  // Synthesize 4 geometric neighborhood dispersion zones around any city on Earth
  return [
    {
      id: "sec-center",
      name: `${place.name} Center`,
      lat: place.latitude,
      lon: place.longitude,
      kind: "hub",
      pmFactor: 1.05,
    },
    {
      id: "sec-park",
      name: `${place.name} Greenbelt`,
      lat: Number((place.latitude + 0.018).toFixed(4)),
      lon: Number((place.longitude - 0.016).toFixed(4)),
      kind: "park",
      pmFactor: 0.86,
    },
    {
      id: "sec-corridor",
      name: `${place.name} Arterial Ring`,
      lat: Number((place.latitude - 0.015).toFixed(4)),
      lon: Number((place.longitude + 0.02).toFixed(4)),
      kind: "corridor",
      pmFactor: 1.12,
    },
    {
      id: "sec-breeze",
      name: `${place.name} Breezeway`,
      lat: Number((place.latitude + 0.012).toFixed(4)),
      lon: Number((place.longitude + 0.018).toFixed(4)),
      kind: "waterfront",
      pmFactor: 0.89,
    },
  ];
}
