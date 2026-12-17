import { z } from "zod";

export const CityPackSpecSchema = z.object({
  cityId: z.string(),
  displayName: z.string(),
  timezone: z.string(),
  bounds: z.tuple([
    z.tuple([z.number(), z.number()]),
    z.tuple([z.number(), z.number()]),
  ]),
  center: z.tuple([z.number(), z.number()]),
  status: z.enum(["VERIFIED_PILOT", "ONBOARDING_GATED"]),
  mappingVersion: z.string(),
  policyVersion: z.string(),
  distanceGateKm: z.number(),
  freshnessGateMin: z.number(),
  venueCount: z.number().int(),
  coreStationCount: z.number().int(),
  onboardingRequirements: z.array(z.string()),
  attribution: z.string(),
});

export type CityPackSpec = z.infer<typeof CityPackSpecSchema>;

export const CITY_PACKS: readonly CityPackSpec[] = [
  {
    cityId: "delhi-nw",
    displayName: "North-West Delhi (Pilot)",
    timezone: "Asia/Kolkata",
    bounds: [
      [77.05, 28.63],
      [77.24, 28.78],
    ],
    center: [77.149, 28.702],
    status: "VERIFIED_PILOT",
    mappingVersion: "v1-2024-xkdr-cpcb",
    policyVersion: "v1-calibrated-2024",
    distanceGateKm: 3.0,
    freshnessGateMin: 120,
    venueCount: 3,
    coreStationCount: 4,
    onboardingRequirements: [
      "Verified station-to-venue geodesic crosswalk (<= 3.0 km)",
      "2024 hourly QA audit & active sensor alias resolution",
      "Locked temporal split holdout & calibration threshold",
    ],
    attribution:
      "XKDR India Air Quality Database (CC BY 4.0) · CPCB CAAQM · Delhi Development Authority",
  },
  {
    cityId: "city-pack-template",
    displayName: "Next City Pack (Gated)",
    timezone: "Asia/Kolkata",
    bounds: [
      [72.8, 18.9],
      [73.0, 19.2],
    ],
    center: [72.877, 19.076],
    status: "ONBOARDING_GATED",
    mappingVersion: "unverified",
    policyVersion: "unverified",
    distanceGateKm: 3.0,
    freshnessGateMin: 120,
    venueCount: 0,
    coreStationCount: 0,
    onboardingRequirements: [
      "Requires independent station crosswalk + 90%+ coverage audit",
      "Requires separate out-of-time calibration & holdout verification",
      "Never shares weights or calibration thresholds across cities",
    ],
    attribution: "Pending city-pack verification",
  },
];
