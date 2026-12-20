import { z } from "zod";

export const EvidenceStateSchema = z.enum([
  "REPLAY",
  "OBSERVED",
  "ESTIMATED",
  "SIMULATED",
  "UNAVAILABLE",
]);
export type EvidenceState = z.infer<typeof EvidenceStateSchema>;

export const ReasonCodeSchema = z.enum([
  "SHARED_MONITOR",
  "ACCESS_UNCONFIRMED",
  "INSUFFICIENT_HISTORY",
  "STALE",
  "OUT_OF_WINDOW",
  "AMBIGUOUS_SENSOR",
  "UNSTABLE_REFERENCE",
  "NO_CLEAR_GAIN",
  "OUTAGE_SIMULATED",
  "DISTANCE_EXCEEDED",
  "CLEAR_GAIN",
]);
export type ReasonCode = z.infer<typeof ReasonCodeSchema>;

export const RecommendationStateSchema = z.enum([
  "SWITCH_RECOMMENDED",
  "KEEP_INCUMBENT",
  "NO_CLEAR_REASON",
  "TIE_SHARED_MONITOR",
  "INSUFFICIENT_EVIDENCE",
  "UNSTABLE_REFERENCE_HOLD",
  "DESCRIPTIVE_ONLY",
]);
export type RecommendationState = z.infer<typeof RecommendationStateSchema>;

export const StationInfoSchema = z.object({
  stationId: z.string().min(1).max(64),
  stationName: z.string().min(1).max(200),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  isCore: z.boolean(),
});
export type StationInfo = z.infer<typeof StationInfoSchema>;

export const RunnerUpRefSchema = z.object({
  stationId: z.string().min(1).max(64),
  stationName: z.string().min(1).max(200),
  distanceKm: z.number().nonnegative(),
});
export type RunnerUpRef = z.infer<typeof RunnerUpRefSchema>;

export const EligibleGroundSchema = z.object({
  venueId: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  hindiName: z.string().min(1).max(200),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  primaryStationId: z.string().min(1).max(64),
  primaryStationName: z.string().min(1).max(200),
  primaryDistanceKm: z.number().nonnegative(),
  runnerUpStations: z.array(RunnerUpRefSchema),
  ddaSourceUrl: z.string().url(),
  publishedWindowNote: z.string(),
  excludedWeekdays: z.array(z.number().int().min(0).max(6)),
  operationalAllowedHours: z.array(z.number().int().min(0).max(23)),
});
export type EligibleGround = z.infer<typeof EligibleGroundSchema>;

export const ObservationRecordSchema = z.object({
  stationId: z.string().min(1).max(64),
  stationName: z.string(),
  intervalStart: z.string(),
  intervalEnd: z.string(),
  availableAt: z.string(),
  actuallyReceivedAt: z.string().nullable(),
  ageMin: z.number().nullable(),
  valueUgm3: z.number().nullable(),
  units: z.string(),
  qa: z.string(),
  state: EvidenceStateSchema,
  eligibleAsOfIssue: z.boolean(),
});
export type ObservationRecord = z.infer<typeof ObservationRecordSchema>;

export const CandidateForecastSchema = z.object({
  stationId: z.string().min(1).max(64),
  slotHour: z.number().int().min(0).max(23),
  slotStart: z.string(),
  slotEnd: z.string(),
  leadHours: z.number().int().nonnegative().nullable(),
  pointEstimate: z.number().nullable(),
  q10: z.number().nullable(),
  q50: z.number().nullable(),
  q90: z.number().nullable(),
  baselineValue: z.number().nullable(),
  baselineMethod: z.string(),
  selectedMethod: z.string(),
  stationDependencies: z.array(z.string()),
  flags: z.array(z.string()),
  status: EvidenceStateSchema,
});
export type CandidateForecast = z.infer<typeof CandidateForecastSchema>;

export const SnapshotSchema = z.object({
  schemaVersion: z.string(),
  snapshotId: z.string().min(1).max(128),
  city: z.string(),
  dateIst: z.string(),
  weekdayIst: z.number().int().min(0).max(6),
  issueIst: z.string(),
  issueUtc: z.string(),
  timezone: z.literal("Asia/Kolkata"),
  availableByRule: z.boolean(),
  validationMode: z.enum(["REPLAY", "LIVE"]),
  splitLabel: z.enum(["DEV_OCT_ILLUSTRATIVE", "CALIBRATION_NOV", "HOLDOUT_DEC"]),
  sourceDigest: z.string(),
  historicalRetrievalDate: z.string(),
  modelVersion: z.string(),
  policyVersion: z.string(),
  mappingVersion: z.string(),
  supportedIssue: z.boolean(),
  modelInputCutoff: z.string(),
  accessSource: z.string(),
  approvedWindow: z.string(),
  aliasResolution: z.string(),
  calibrationThresholdT: z.number().nonnegative(),
  practicalMarginUgm3: z.number().nonnegative(),
  distanceGateKm: z.number().positive(),
  freshnessGateMin: z.number().positive(),
  attribution: z.string(),
  stations: z.array(StationInfoSchema),
  eligibleGrounds: z.array(EligibleGroundSchema),
  observations: z.array(ObservationRecordSchema),
  candidates: z.array(CandidateForecastSchema),
});
export type Snapshot = z.infer<typeof SnapshotSchema>;

export const SnapshotIndexItemSchema = z.object({
  snapshotId: z.string(),
  dateIst: z.string(),
  issueIst: z.string(),
  splitLabel: z.enum(["DEV_OCT_ILLUSTRATIVE", "CALIBRATION_NOV", "HOLDOUT_DEC"]),
  supportedIssue: z.boolean(),
  operationalDayOpenAll: z.boolean(),
  availableByRule: z.boolean(),
  headlineTag: z.string(),
});
export type SnapshotIndexItem = z.infer<typeof SnapshotIndexItemSchema>;

export const SnapshotIndexSchema = z.object({
  schemaVersion: z.string(),
  city: z.string(),
  attribution: z.string(),
  snapshots: z.array(SnapshotIndexItemSchema),
});
export type SnapshotIndex = z.infer<typeof SnapshotIndexSchema>;

export const CompareRequestSchema = z
  .object({
    snapshotId: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[a-zA-Z0-9_-]+$/),
    incumbentGround: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9_-]+$/),
    incumbentHour: z.number().int().refine((h) => [11, 12, 13].includes(h), {
      message: "incumbentHour must be 11, 12, or 13",
    }),
    allowedGroundIds: z
      .array(
        z
          .string()
          .min(1)
          .max(64)
          .regex(/^[a-zA-Z0-9_-]+$/)
      )
      .max(10),
    allowedSlotsByVenue: z
      .record(
        z.string().regex(/^[a-zA-Z0-9_-]+$/),
        z.array(z.number().int().min(0).max(23)).max(12)
      )
      .optional(),
    simulatedOfflineIds: z
      .array(
        z
          .string()
          .min(1)
          .max(64)
          .regex(/^[a-zA-Z0-9_-]+$/)
      )
      .max(16)
      .optional()
      .default([]),
    checkAlternateReference: z.boolean().optional().default(false),
    accessConfirmed: z.boolean().optional().default(false),
    clientRequestId: z.string().max(64).optional(),
  })
  .strict();
export type CompareRequest = z.infer<typeof CompareRequestSchema>;

export const EvaluatedOptionSchema = z.object({
  venueId: z.string(),
  venueName: z.string(),
  slotHour: z.number().int(),
  slotStart: z.string(),
  slotEnd: z.string(),
  stationId: z.string(),
  stationName: z.string(),
  distanceKm: z.number(),
  latestObsAgeMin: z.number().nullable(),
  latestObsValueUgm3: z.number().nullable(),
  latestObsIntervalEnd: z.string().nullable(),
  pointEstimate: z.number().nullable(),
  q10: z.number().nullable(),
  q50: z.number().nullable(),
  q90: z.number().nullable(),
  baselineValue: z.number().nullable(),
  changeKind: z.enum(["INCUMBENT", "CHANGE_TIME", "CHANGE_GROUND", "TWO_CHANGE", "FORBIDDEN"]),
  eligible: z.boolean(),
  supported: z.boolean(),
  state: EvidenceStateSchema,
  reasonCodes: z.array(ReasonCodeSchema),
  estimatedGainVsIncumbent: z.number().nullable(),
  sharedMonitorWith: z.array(z.string()),
});
export type EvaluatedOption = z.infer<typeof EvaluatedOptionSchema>;

export const EvidenceLinkSchema = z.object({
  venueId: z.string(),
  stationId: z.string(),
  distanceKm: z.number(),
  active: z.boolean(),
  stale: z.boolean(),
  simulatedOffline: z.boolean(),
  isAlternateReference: z.boolean(),
});
export type EvidenceLink = z.infer<typeof EvidenceLinkSchema>;

export const CompareResponseSchema = z.object({
  requestId: z.string(),
  clientRequestId: z.string().nullable(),
  snapshotId: z.string(),
  cacheKey: z.string(),
  mode: z.enum(["REPLAY", "LIVE"]),
  eligibility: z.enum(["ELIGIBLE", "DEGRADED", "UNSUPPORTED"]),
  confidenceAllowed: z.boolean(),
  recommendationState: RecommendationStateSchema,
  headline: z.string(),
  reasonSummary: z.string(),
  action: z.object({
    venueId: z.string(),
    venueName: z.string(),
    slotHour: z.number().int(),
    slotStart: z.string(),
    slotEnd: z.string(),
    stationId: z.string(),
    stationName: z.string(),
  }),
  bestChangeTime: EvaluatedOptionSchema.nullable(),
  bestChangeGround: EvaluatedOptionSchema.nullable(),
  estimatedGain: z.number().nullable(),
  calibrationThresholdT: z.number(),
  practicalMarginUgm3: z.number(),
  statusReasonCodes: z.array(ReasonCodeSchema),
  uniqueStationHours: z.array(
    z.object({
      stationId: z.string(),
      slotHour: z.number().int(),
      venueIds: z.array(z.string()),
    })
  ),
  affectedOptions: z.array(z.string()),
  options: z.array(EvaluatedOptionSchema),
  links: z.array(EvidenceLinkSchema),
  alternateReferenceSummary: z
    .object({
      checked: z.boolean(),
      stationId: z.string(),
      stationName: z.string(),
      distanceKm: z.number(),
      primaryEstimateUgm3: z.number().nullable(),
      alternateEstimateUgm3: z.number().nullable(),
      flipsOrdering: z.boolean(),
      note: z.string(),
    })
    .nullable(),
  attribution: z.string(),
  shareNote: z.string(),
});
export type CompareResponse = z.infer<typeof CompareResponseSchema>;

export const OutcomeRowSchema = z.object({
  stationId: z.string(),
  stationName: z.string(),
  slotHour: z.number().int(),
  intervalStart: z.string(),
  intervalEnd: z.string(),
  valueUgm3: z.number().nullable(),
  unit: z.string(),
  qaFlag: z.string(),
  source: z.string(),
});
export type OutcomeRow = z.infer<typeof OutcomeRowSchema>;

export const HourlyStationPointSchema = z.object({
  stationId: z.string(),
  hourIst: z.number().int().min(0).max(23),
  valueUgm3: z.number().nullable(),
  sourceState: z.enum(["OBSERVED", "MISSING"]),
});
export type HourlyStationPoint = z.infer<typeof HourlyStationPointSchema>;

export const RevealResponseSchema = z.object({
  requestId: z.string(),
  snapshotId: z.string(),
  mode: z.literal("REPLAY"),
  dateIst: z.string(),
  actuals: z.array(OutcomeRowSchema),
  hourlyTimeline: z.array(HourlyStationPointSchema).optional(),
  attribution: z.string(),
  disclaimer: z.string(),
});
export type RevealResponse = z.infer<typeof RevealResponseSchema>;

export const LiveStationReadingSchema = z.object({
  stationId: z.string(),
  stationName: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  currentPm25: z.number().nullable(),
  currentPm10: z.number().nullable(),
});
export type LiveStationReading = z.infer<typeof LiveStationReadingSchema>;

export const LiveGroundSlotSchema = z.object({
  venueId: z.string(),
  venueName: z.string(),
  slotHour: z.number().int().min(0).max(23),
  stationId: z.string(),
  stationName: z.string(),
  pm25Ugm3: z.number().nullable(),
  deltaVsIncumbent: z.number().nullable(),
});
export type LiveGroundSlot = z.infer<typeof LiveGroundSlotSchema>;

export const LiveHourlyCurvePointSchema = z.object({
  stationId: z.string(),
  hourIst: z.number().int().min(0).max(23),
  pm25Ugm3: z.number().nullable(),
});
export type LiveHourlyCurvePoint = z.infer<typeof LiveHourlyCurvePointSchema>;

export const LiveTelemetryResponseSchema = z.object({
  requestId: z.string(),
  mode: z.literal("LIVE_MODELLED"),
  fetchedAtIst: z.string(),
  sourceAttribution: z.string(),
  weather: z.object({
    tempC: z.number().nullable(),
    windSpeedKmh: z.number().nullable(),
    windDirDeg: z.number().nullable(),
  }),
  stations: z.array(LiveStationReadingSchema),
  groundSlots: z.array(LiveGroundSlotSchema),
  hourlyCurve: z.array(LiveHourlyCurvePointSchema),
  bestSlot: LiveGroundSlotSchema.nullable(),
  fallbackUsed: z.boolean(),
  cacheStatus: z.enum(["HIT", "MISS", "FALLBACK"]),
});
export type LiveTelemetryResponse = z.infer<typeof LiveTelemetryResponseSchema>;

export const RouteResponseSchema = z.object({
  originLabel: z.string(),
  originLon: z.number(),
  originLat: z.number(),
  venueId: z.string(),
  distanceKm: z.number().nonnegative(),
  durationMin: z.number().nonnegative(),
  geometry: z.array(z.tuple([z.number(), z.number()])),
  source: z.enum(["OSRM_LIVE", "PRECOMPUTED_OSM_ROAD"]),
});
export type RouteResponse = z.infer<typeof RouteResponseSchema>;

export { CITY_PACKS, CityPackSpecSchema, type CityPackSpec } from "./cityPacks.js";
import { CityPackSpecSchema } from "./cityPacks.js";

export const RequestTraceEntrySchema = z.object({
  timestampUtc: z.string(),
  requestId: z.string(),
  route: z.string(),
  snapshotId: z.string().nullable(),
  cacheKey: z.string().nullable(),
  cacheStatus: z.enum(["HIT", "MISS", "BYPASS"]),
  status: z.number().int(),
  handlerMs: z.number(),
  uniqueEvidenceCount: z.number().int().nullable(),
  recommendationState: z.string().nullable(),
  reasonCodes: z.array(z.string()),
});
export type RequestTraceEntry = z.infer<typeof RequestTraceEntrySchema>;

export const AuditLedgerEntrySchema = z.object({
  index: z.number().int().nonnegative(),
  timestampUtc: z.string(),
  requestId: z.string(),
  snapshotId: z.string().nullable(),
  recommendationState: z.string().nullable(),
  prevHash: z.string(),
  entryHash: z.string(),
});
export type AuditLedgerEntry = z.infer<typeof AuditLedgerEntrySchema>;

export const AuditLedgerSnapshotSchema = z.object({
  verified: z.boolean(),
  chainLength: z.number().int().nonnegative(),
  headHash: z.string(),
  genesisHash: z.string(),
  tamperedIndex: z.number().int().nullable(),
  entries: z.array(AuditLedgerEntrySchema),
});
export type AuditLedgerSnapshot = z.infer<typeof AuditLedgerSnapshotSchema>;

export const SystemTelemetrySchema = z.object({
  schemaVersion: z.string(),
  service: z.string(),
  uptimeSec: z.number().nonnegative(),
  mode: z.enum(["LOCAL_REPLAY", "AWS_SERVERLESS"]),
  region: z.string(),
  totalRequests: z.number().int().nonnegative(),
  compareRequests: z.number().int().nonnegative(),
  cacheHits: z.number().int().nonnegative(),
  cacheMisses: z.number().int().nonnegative(),
  cacheHitRatePct: z.number().nonnegative(),
  cacheEntries: z.number().int().nonnegative(),
  cacheCapacity: z.number().int().positive(),
  latencyP50Ms: z.number().nonnegative(),
  latencyP95Ms: z.number().nonnegative(),
  upstreamCallsPerViewerRequest: z.literal(0),
  cityPacks: z.array(CityPackSpecSchema),
  iamIsolation: z.array(
    z.object({
      roleName: z.string(),
      allowedPrefixes: z.array(z.string()),
      deniedPrefixes: z.array(z.string()),
      purpose: z.string(),
    })
  ),
  ingestionSpec: z.object({
    schedule: z.string(),
    enabledInReplayMode: z.boolean(),
    upstreamFormula: z.string(),
    pointerStore: z.string(),
    conditionalWriteCondition: z.string(),
    dlqRetentionDays: z.number().int(),
  }),
  recentTraces: z.array(RequestTraceEntrySchema),
  auditLedger: AuditLedgerSnapshotSchema.optional(),
});
export type SystemTelemetry = z.infer<typeof SystemTelemetrySchema>;

export const CaptainProfileSchema = z.object({
  captainId: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  email: z.string().email().max(120),
  teamName: z.string().min(1).max(80),
  homeGround: z.string().min(1).max(64),
  defaultSlotHour: z.number().int().refine((h) => [11, 12, 13].includes(h), {
    message: "defaultSlotHour must be 11, 12, or 13",
  }),
  defaultOriginId: z.string().min(1).max(64),
  squadSize: z.number().int().min(1).max(40),
  bookedGrounds: z.array(z.string().min(1).max(64)).max(10),
  createdAtUtc: z.string(),
  updatedAtUtc: z.string(),
});
export type CaptainProfile = z.infer<typeof CaptainProfileSchema>;

export const CaptainAuthRequestSchema = z.object({
  action: z.enum(["demo", "login", "register"]),
  email: z.string().email().max(120).optional(),
  password: z.string().min(6).max(120).optional(),
  name: z.string().min(1).max(80).optional(),
  teamName: z.string().min(1).max(80).optional(),
});
export type CaptainAuthRequest = z.infer<typeof CaptainAuthRequestSchema>;

export const CaptainAuthResponseSchema = z.object({
  token: z.string().min(1),
  captain: CaptainProfileSchema,
  authMode: z.enum(["LOCAL_HMAC_SESSION", "AWS_COGNITO_JWT"]),
});
export type CaptainAuthResponse = z.infer<typeof CaptainAuthResponseSchema>;

export const CaptainProfileUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  teamName: z.string().min(1).max(80).optional(),
  homeGround: z.string().min(1).max(64).optional(),
  defaultSlotHour: z
    .number()
    .int()
    .refine((h) => [11, 12, 13].includes(h))
    .optional(),
  defaultOriginId: z.string().min(1).max(64).optional(),
  squadSize: z.number().int().min(1).max(40).optional(),
  bookedGrounds: z.array(z.string().min(1).max(64)).max(10).optional(),
});
export type CaptainProfileUpdate = z.infer<typeof CaptainProfileUpdateSchema>;

export const SquadRsvpSchema = z.object({
  playerId: z.string().min(1).max(64),
  playerName: z.string().min(1).max(80),
  role: z.string().min(1).max(60),
  originLabel: z.string().min(1).max(80),
  status: z.enum(["GOING", "LATE", "NEED_RIDE"]),
  respondedAtIst: z.string(),
});
export type SquadRsvp = z.infer<typeof SquadRsvpSchema>;

export const RsvpSubmitSchema = z.object({
  playerId: z.string().min(1).max(64),
  playerName: z.string().min(1).max(80),
  role: z.string().min(1).max(60),
  originLabel: z.string().min(1).max(80),
  status: z.enum(["GOING", "LATE", "NEED_RIDE"]),
});
export type RsvpSubmit = z.infer<typeof RsvpSubmitSchema>;

export const SavedDecisionRecordSchema = z.object({
  decisionId: z.string().min(1).max(80),
  captainId: z.string().min(1).max(64),
  createdAtIst: z.string(),
  mode: z.enum(["LIVE_MODELLED", "REPLAY"]),
  snapshotId: z.string().nullable(),
  requestId: z.string(),
  venueId: z.string(),
  venueName: z.string(),
  slotHour: z.number().int().min(0).max(23),
  headline: z.string().max(240),
  pm25Ugm3: z.number().nullable(),
  originLabel: z.string().max(100),
  routeDistanceKm: z.number().nullable(),
  routeDurationMin: z.number().nullable(),
  whatsappMessage: z.string().max(1200),
  status: z.enum(["DISPATCHED", "SAVED"]),
  rsvps: z.array(SquadRsvpSchema).optional().default([]),
});
export type SavedDecisionRecord = z.infer<typeof SavedDecisionRecordSchema>;

export const SaveDecisionInputSchema = SavedDecisionRecordSchema.omit({
  decisionId: true,
  captainId: true,
  createdAtIst: true,
});
export type SaveDecisionInput = z.infer<typeof SaveDecisionInputSchema>;

export const CoachQuestionRequestSchema = z.object({
  question: z.string().min(2).max(400),
  mode: z.enum(["LIVE_MODELLED", "REPLAY"]),
  snapshotId: z.string().nullable().optional(),
  venueId: z.string().min(1).max(64),
  slotHour: z.number().int().min(0).max(23),
  contextSummary: z.object({
    headline: z.string().max(240),
    reasonSummary: z.string().max(600),
    bestTimeSummary: z.string().max(200).optional(),
    bestGroundSummary: z.string().max(200).optional(),
    livePm25: z.number().nullable().optional(),
    routeSummary: z.string().max(200).optional(),
    stationReadings: z
      .array(
        z.object({
          name: z.string().max(80),
          pm25: z.number().nullable(),
        })
      )
      .max(8)
      .optional(),
  }),
});
export type CoachQuestionRequest = z.infer<typeof CoachQuestionRequestSchema>;

export const CoachAnswerResponseSchema = z.object({
  requestId: z.string(),
  answer: z.string(),
  bulletPoints: z.array(z.string()),
  whatsappDraft: z.string(),
  engine: z.enum(["AWS_BEDROCK_CONVERSE", "DETERMINISTIC_GROUNDED_LOCAL"]),
  modelId: z.string(),
  groundedDisclaimer: z.string(),
});
export type CoachAnswerResponse = z.infer<typeof CoachAnswerResponseSchema>;

export const VoiceIdSchema = z.enum(["Arjun", "Kiara", "Kajal"]);
export type VoiceId = z.infer<typeof VoiceIdSchema>;

export const VoiceLanguageSchema = z.enum(["en-IN", "hi-IN"]);
export type VoiceLanguage = z.infer<typeof VoiceLanguageSchema>;

export const VoiceRequestSchema = z.object({
  text: z.string().min(2).max(650),
  voiceId: VoiceIdSchema.optional().default("Arjun"),
  language: VoiceLanguageSchema.optional().default("en-IN"),
});
export type VoiceRequest = z.infer<typeof VoiceRequestSchema>;

export const VoiceResponseSchema = z.object({
  requestId: z.string(),
  voiceId: VoiceIdSchema,
  language: VoiceLanguageSchema.optional().default("en-IN"),
  engine: z.enum(["generative", "neural", "fallback"]),
  contentType: z.string(),
  audioBase64: z.string(),
  characters: z.number().int().nonnegative(),
  latencyMs: z.number().nonnegative(),
  cached: z.boolean(),
  source: z.enum(["AWS_POLLY_GENERATIVE", "AWS_POLLY_NEURAL", "UNAVAILABLE"]),
});
export type VoiceResponse = z.infer<typeof VoiceResponseSchema>;

export const SnsSubscribeRequestSchema = z.object({
  email: z.string().email().max(120),
});
export type SnsSubscribeRequest = z.infer<typeof SnsSubscribeRequestSchema>;

export const SnsSubscribeResponseSchema = z.object({
  requestId: z.string(),
  status: z.enum(["PENDING_CONFIRMATION", "LOCAL_SIMULATED"]),
  topicArn: z.string().nullable(),
  message: z.string(),
});
export type SnsSubscribeResponse = z.infer<typeof SnsSubscribeResponseSchema>;

export const AgentStepSchema = z.object({
  agentId: z.string(),
  agentName: z.string(),
  role: z.string(),
  toolName: z.string(),
  status: z.enum(["DONE", "WARN", "SKIPPED"]),
  durationMs: z.number().nonnegative(),
  summary: z.string(),
  metrics: z.array(z.string()),
  phoneAction: z.string(),
});
export type AgentStep = z.infer<typeof AgentStepSchema>;

export const OpenSourceModelVoteSchema = z.object({
  modelId: z.string(),
  family: z.string(),
  predictedPm25: z.number().nullable(),
  decMae: z.number().nullable(),
  decRegret: z.number().nullable(),
  harmfulSwitches: z.number().int().nullable(),
  verdict: z.string(),
  winner: z.boolean(),
});
export type OpenSourceModelVote = z.infer<typeof OpenSourceModelVoteSchema>;

export const AgentRunRequestSchema = z.object({
  prompt: z.string().min(2).max(500),
  mode: z.enum(["LIVE_MODELLED", "REPLAY"]).optional().default("REPLAY"),
  snapshotId: z.string().regex(/^[a-zA-Z0-9_-]+$/).optional().default("delhi-2024-12-05-0900ist"),
  incumbentGround: z.string().regex(/^[a-zA-Z0-9_-]+$/).optional().default("pitampura"),
  incumbentHour: z.number().int().refine((h) => [11, 12, 13].includes(h)).optional().default(11),
  simulateOutage: z.boolean().optional().default(false),
  traceTie: z.boolean().optional().default(false),
  voiceId: VoiceIdSchema.optional().default("Arjun"),
  language: VoiceLanguageSchema.optional().default("en-IN"),
  originLabel: z.string().max(100).optional().default("DU North Campus"),
  autoDispatch: z.boolean().optional().default(false),
  synthesizeVoice: z.boolean().optional().default(true),
  liveSummary: z
    .object({
      bestVenueId: z.string().optional(),
      bestVenueName: z.string().optional(),
      bestHour: z.number().int().optional(),
      pm25Ugm3: z.number().nullable().optional(),
      windKmh: z.number().nullable().optional(),
    })
    .optional(),
  globalContext: z
    .object({
      cityName: z.string().min(1).max(120),
      country: z.string().max(80).optional(),
      activityLabel: z.string().min(1).max(80),
      currentPm25: z.number().nullable().optional(),
      bestWindowStart: z.number().int().min(0).max(23),
      bestWindowEnd: z.number().int().min(0).max(24),
      bestWindowAvgPm25: z.number().nullable().optional(),
      exposureReductionPct: z.number().int().min(0).max(100).optional(),
      headline: z.string().min(1).max(240),
    })
    .optional(),
});
export type AgentRunRequest = z.infer<typeof AgentRunRequestSchema>;

export const AgentRunResponseSchema = z.object({
  runId: z.string(),
  createdAtIst: z.string(),
  prompt: z.string(),
  mode: z.enum(["LIVE_MODELLED", "REPLAY"]),
  engine: z.string(),
  openSourceModelStack: z.array(z.string()),
  stepFunctionsExecutionArn: z.string().nullable(),
  snsMessageId: z.string().nullable().optional(),
  dynamoAuditId: z.string(),
  steps: z.array(AgentStepSchema),
  modelVotes: z.array(OpenSourceModelVoteSchema),
  finalHeadline: z.string(),
  recommendedVenueId: z.string(),
  recommendedSlotHour: z.number().int(),
  spokenBrief: z.string(),
  whatsappDraft: z.string(),
  decisionRecordId: z.string().nullable(),
  voice: VoiceResponseSchema.nullable(),
  totalMs: z.number().nonnegative(),
});
export type AgentRunResponse = z.infer<typeof AgentRunResponseSchema>;

export const ActivityProfileIdSchema = z.enum([
  "running",
  "team_sports",
  "kids_play",
  "senior_walk",
  "commute",
  "asthma_care",
]);
export type ActivityProfileId = z.infer<typeof ActivityProfileIdSchema>;

export const GeoPlaceSchema = z.object({
  name: z.string(),
  admin1: z.string().optional(),
  country: z.string(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timezone: z.string().optional(),
});
export type GeoPlace = z.infer<typeof GeoPlaceSchema>;

export const GeocodeResponseSchema = z.object({
  query: z.string(),
  places: z.array(GeoPlaceSchema),
});
export type GeocodeResponse = z.infer<typeof GeocodeResponseSchema>;

export const AiModelForecastSchema = z.object({
  modelId: z.string(),
  name: z.string(),
  paradigm: z.enum([
    "ML_GBDT",
    "DL_LSTM_CNN",
    "DL_TRANSFORMER",
    "HYBRID_PINN",
    "ML_LINEAR",
    "ML_ENSEMBLE",
  ]),
  predictedPm25: z.number(),
  q10: z.number(),
  q90: z.number(),
  weight: z.number().min(0).max(1),
  latencyMs: z.number().nonnegative(),
  summary: z.string(),
  backtestMae: z.number().nonnegative().optional(),
  backtestRmse: z.number().nonnegative().optional(),
  skillVsPersistencePct: z.number().optional(),
  bestInCity: z.boolean().optional(),
});
export type AiModelForecast = z.infer<typeof AiModelForecastSchema>;

export const AiAttentionWeightSchema = z.object({
  feature: z.string(),
  weightPct: z.number().min(0).max(100),
  direction: z.enum(["INCREASING_PM", "DISPERSING_PM", "NEUTRAL"]),
});
export type AiAttentionWeight = z.infer<typeof AiAttentionWeightSchema>;

export const History72PointSchema = z.object({
  label: z.string(),
  pm25: z.number().nullable(),
  aod550: z.number().nullable(),
});

export const History72Schema = z.object({
  avgPm25: z.number().nullable(),
  minPm25: z.number().nullable(),
  maxPm25: z.number().nullable(),
  anomalyPct: z.number().nullable(),
  points: z.array(History72PointSchema),
});

export const SourceBreakdownItemSchema = z.object({
  source: z.string(),
  sharePct: z.number().min(0).max(100),
  evidence: z.string(),
});

export const SourceFingerprintSchema = z.object({
  primaryDiagnosis: z.string(),
  explanation: z.string(),
  fineFractionPct: z.number().nullable(),
  aod550: z.number().nullable(),
  elevationM: z.number().nullable(),
  breakdown: z.array(SourceBreakdownItemSchema),
});

export const LungDoseSchema = z.object({
  ventilationLMin: z.number().positive(),
  doseNowUg: z.number().nullable(),
  doseWorstHourUg: z.number().nullable(),
  doseBestWindowUg: z.number().nullable(),
  microgramsSavedUg: z.number().nullable(),
  n95ProtectedDoseUg: z.number().nullable(),
  berkeleyEarthCigEqDay: z.number().nullable(),
  note: z.string(),
});

export const NasaHazardSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  distanceKm: z.number().nonnegative(),
  latitude: z.number(),
  longitude: z.number(),
  dateIso: z.string(),
  link: z.string().nullable(),
});

export const GlobalHourSlotSchema = z.object({
  hourLocal: z.number().int().min(0).max(23),
  dayOffset: z.number().int().min(0).max(1).optional().default(0),
  timeLabel: z.string(),
  pm25: z.number().nullable(),
  pm10: z.number().nullable(),
  no2: z.number().nullable().optional(),
  o3: z.number().nullable().optional(),
  dust: z.number().nullable().optional(),
  aod550: z.number().nullable().optional(),
  usAqi: z.number().nullable(),
  tempC: z.number().nullable(),
  humidityPct: z.number().nullable().optional(),
  windKmh: z.number().nullable(),
  windDirDeg: z.number().nullable().optional(),
  boundaryLayerM: z.number().nullable().optional(),
  visibilityKm: z.number().nullable().optional(),
  precipProbPct: z.number().nullable().optional(),
  uvIndex: z.number().nullable(),
  suitability: z.enum(["BEST", "GOOD", "CAUTION", "AVOID"]),
});
export type GlobalHourSlot = z.infer<typeof GlobalHourSlotSchema>;

export const GlobalExploreResponseSchema = z.object({
  requestId: z.string(),
  place: GeoPlaceSchema,
  activity: ActivityProfileIdSchema,
  activityLabel: z.string(),
  fetchedAtIso: z.string(),
  current: z.object({
    pm25: z.number().nullable(),
    pm10: z.number().nullable(),
    no2: z.number().nullable().optional(),
    o3: z.number().nullable().optional(),
    so2: z.number().nullable().optional(),
    co: z.number().nullable().optional(),
    dust: z.number().nullable().optional(),
    aod550: z.number().nullable().optional(),
    methaneUgm3: z.number().nullable().optional(),
    elevationM: z.number().nullable().optional(),
    usAqi: z.number().nullable(),
    europeanAqi: z.number().nullable().optional(),
    tempC: z.number().nullable(),
    apparentTempC: z.number().nullable().optional(),
    humidityPct: z.number().nullable().optional(),
    windKmh: z.number().nullable(),
    windGustsKmh: z.number().nullable().optional(),
    windDirDeg: z.number().nullable(),
    pressureHpa: z.number().nullable().optional(),
    boundaryLayerM: z.number().nullable().optional(),
    visibilityKm: z.number().nullable().optional(),
    uvIndex: z.number().nullable(),
    category: z.string(),
    dominantPollutant: z.string().optional(),
    whoRatio: z.number().nullable().optional(),
    inversionState: z
      .enum(["TRAPPED_INVERSION", "MODERATE_MIXING", "ACTIVE_VENTILATION"])
      .optional(),
  }),
  bestWindow: z.object({
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(0).max(23),
    avgPm25: z.number().nullable(),
    worstHour: z.number().int().min(0).max(23),
    worstPm25: z.number().nullable(),
    exposureReductionPct: z.number(),
    headline: z.string(),
    advice: z.string(),
  }),
  hourly: z.array(GlobalHourSlotSchema),
  hourly48: z.array(GlobalHourSlotSchema).optional(),
  history72: History72Schema.optional(),
  sourceFingerprint: SourceFingerprintSchema.optional(),
  lungDose: LungDoseSchema.optional(),
  nasaHazards: z.array(NasaHazardSchema).optional(),
  aiEnsemble: z
    .object({
      consensusPm25: z.number(),
      q10: z.number(),
      q90: z.number(),
      consensusPct: z.number().min(0).max(100),
      conformalSafe: z.boolean(),
      models: z.array(AiModelForecastSchema),
      attentionDrivers: z.array(AiAttentionWeightSchema),
    })
    .optional(),
  guidance: z.array(z.string()),
  cacheStatus: z.enum(["HIT", "MISS", "FALLBACK"]),
  sourceAttribution: z.string(),
});
export type GlobalExploreResponse = z.infer<typeof GlobalExploreResponseSchema>;

export const CircuitBreakerStateSchema = z.enum(["CLOSED", "OPEN", "HALF_OPEN"]);
export type CircuitBreakerState = z.infer<typeof CircuitBreakerStateSchema>;

export const CircuitBreakerMetricsSchema = z.object({
  name: z.string(),
  state: CircuitBreakerStateSchema,
  failures: z.number().int().nonnegative(),
  consecutiveFailures: z.number().int().nonnegative(),
  successes: z.number().int().nonnegative(),
  rejectedFast: z.number().int().nonnegative(),
  openedAtIso: z.string().nullable(),
  lastError: z.string().nullable(),
  p50Ms: z.number().nonnegative(),
  p95Ms: z.number().nonnegative(),
  chaosTripped: z.boolean(),
});
export type CircuitBreakerMetrics = z.infer<typeof CircuitBreakerMetricsSchema>;

export const EngineeringStatusSchema = z.object({
  runtimeMode: z.string(),
  region: z.string(),
  l1CacheEntries: z.number().int().nonnegative(),
  l1CacheCapacity: z.number().int().positive(),
  l1Hits: z.number().int().nonnegative(),
  l2DdbHits: z.number().int().nonnegative(),
  l2DdbEnabled: z.boolean(),
  l2DdbTableName: z.string().nullable(),
  swrStaleServes: z.number().int().nonnegative(),
  originMisses: z.number().int().nonnegative(),
  singleflightCoalesced: z.number().int().nonnegative(),
  singleflightInFlight: z.number().int().nonnegative(),
  bulkheadActive: z.number().int().nonnegative(),
  bulkheadMax: z.number().int().positive(),
  bulkheadRejected: z.number().int().nonnegative(),
  breakers: z.array(CircuitBreakerMetricsSchema),
  updatedAtIso: z.string(),
});
export type EngineeringStatus = z.infer<typeof EngineeringStatusSchema>;

export const ChaosTargetSchema = z.enum([
  "open-meteo-aq",
  "open-meteo-weather",
  "nasa-eonet",
  "osrm-routing",
]);
export type ChaosTarget = z.infer<typeof ChaosTargetSchema>;

export const ChaosActionRequestSchema = z.object({
  action: z.enum(["TRIP", "RECOVER", "RESET_ALL"]),
  target: ChaosTargetSchema.optional(),
});
export type ChaosActionRequest = z.infer<typeof ChaosActionRequestSchema>;

export const StampedeResultSchema = z.object({
  city: z.string(),
  concurrency: z.number().int().positive(),
  actualUpstreamCalls: z.number().int().nonnegative(),
  coalescedCalls: z.number().int().nonnegative(),
  offloadPct: z.number().nonnegative(),
  p50Ms: z.number().nonnegative(),
  p95Ms: z.number().nonnegative(),
  p99Ms: z.number().nonnegative(),
  totalWallMs: z.number().nonnegative(),
  cacheTier: z.string(),
  l2Written: z.boolean(),
});
export type StampedeResult = z.infer<typeof StampedeResultSchema>;

export const IamDenyProbeResultSchema = z.object({
  enforced: z.boolean(),
  mode: z.enum(["AWS_IAM_LIVE", "LOCAL_PREFIX_GUARD"]),
  targetBucket: z.string(),
  targetKey: z.string(),
  awsErrorCode: z.string(),
  httpStatus: z.number().int(),
  awsRequestId: z.string().nullable(),
  latencyMs: z.number().nonnegative(),
  proofMessage: z.string(),
  probedAtIso: z.string(),
});
export type IamDenyProbeResult = z.infer<typeof IamDenyProbeResultSchema>;

// ─── Multi-User Swarm Agents & Live Visual Workflow Contracts ──────────────

export const SwarmCohortIdSchema = z.enum([
  "runners",
  "schools",
  "squads",
  "clinic",
  "commuters",
  "sensors",
]);
export type SwarmCohortId = z.infer<typeof SwarmCohortIdSchema>;

export const SwarmCohortStateSchema = z.object({
  id: SwarmCohortIdSchema,
  name: z.string(),
  icon: z.string(),
  roleLabel: z.string(),
  activeUsers: z.number().int().nonnegative(),
  protectedUsers: z.number().int().nonnegative(),
  targetWindowLabel: z.string(),
  avgPm25Now: z.number().nonnegative(),
  avgPm25Window: z.number().nonnegative(),
  exposureSavedPct: z.number().min(0).max(100),
  lungDoseSavedUgPerUser: z.number().nonnegative(),
  totalCommunitySavedMg: z.number().nonnegative(),
  status: z.enum(["MONITORING", "DISPATCHED", "PROTECTED"]),
  lastActionNote: z.string(),
  updatedAt: z.string(),
});
export type SwarmCohortState = z.infer<typeof SwarmCohortStateSchema>;

export const SwarmWorkflowNodeTelemetrySchema = z.object({
  id: z.string(),
  label: z.string(),
  awsService: z.string(),
  status: z.enum(["HEALTHY", "ACTIVE", "DEGRADED"]),
  latencyMs: z.number().nonnegative(),
  throughputLabel: z.string(),
  detail: z.string(),
});
export type SwarmWorkflowNodeTelemetry = z.infer<typeof SwarmWorkflowNodeTelemetrySchema>;

export const CedarPolicyDecisionSchema = z.object({
  decision: z.enum(["ALLOW", "DENY"]),
  engine: z.enum([
    "AWS_VERIFIED_PERMISSIONS_LIVE",
    "AWS_VERIFIED_PERMISSIONS_ERROR",
    "LOCAL_CEDAR_FALLBACK",
  ]),
  policyStoreId: z.string(),
  action: z.string(),
  determiningPolicies: z.array(z.string()),
  reason: z.string(),
  latencyMs: z.number().nonnegative(),
  evaluatedAtUtc: z.string(),
  errorCode: z.string().optional(),
  context: z.record(z.string(), z.union([z.number(), z.boolean()])),
});
export type CedarPolicyDecision = z.infer<typeof CedarPolicyDecisionSchema>;

export const SwarmPolicyCheckRequestSchema = z.object({
  city: z.string().min(1).max(80).default("New Delhi"),
  cohortCount: z.number().int().min(0).max(50),
  pm25Now: z.number().min(0).max(1200).default(220),
  publishSns: z.boolean().optional().default(false),
  overrideAuthorized: z.boolean().optional().default(false),
  principalId: z.string().min(1).max(80).optional(),
  action: z.enum(["DispatchSwarmWave", "RecordCheckin"]).optional().default("DispatchSwarmWave"),
});
export type SwarmPolicyCheckRequest = z.infer<typeof SwarmPolicyCheckRequestSchema>;

export const SwarmWaveRecordSchema = z.object({
  waveId: z.string(),
  city: z.string(),
  timestampUtc: z.string(),
  totalUsersReached: z.number().int().nonnegative(),
  cohortsTriggered: z.number().int().nonnegative(),
  totalDoseSavedMg: z.number().nonnegative(),
  stepFunctionExecutionId: z.string(),
  sqsMessagesSent: z.number().int().nonnegative(),
  snsPublished: z.boolean(),
  xrayTraceId: z.string().nullable(),
  hmacSignature: z.string(),
  kmsEncrypted: z.boolean(),
  ssmThresholdUgM3: z.number().nonnegative(),
  durationMs: z.number().nonnegative(),
  summary: z.string(),
  cedarDecision: CedarPolicyDecisionSchema.optional(),
});
export type SwarmWaveRecord = z.infer<typeof SwarmWaveRecordSchema>;

export const SwarmDashboardResponseSchema = z.object({
  city: z.string(),
  liveMode: z.enum(["AWS_LIVE", "LOCAL_SIM"]),
  xrayTraceId: z.string().nullable(),
  awsServicesActive: z.array(z.string()),
  ssmConfig: z.object({
    conformalThresholdUgM3: z.number().nonnegative(),
    swarmFanoutLimit: z.number().int().positive(),
    source: z.enum(["AWS_SSM_LIVE", "DEFAULT_FALLBACK"]),
  }),
  kmsAuditSeal: z.object({
    keyAlias: z.string(),
    secretSource: z.enum(["AWS_SECRETS_MANAGER_LIVE", "LOCAL_FALLBACK"]),
    verified: z.boolean(),
  }),
  sqsTelemetry: z.object({
    queueName: z.string(),
    approxMessages: z.number().int().nonnegative(),
    totalDispatched: z.number().int().nonnegative(),
  }),
  cedarPolicy: z
    .object({
      policyStoreId: z.string(),
      engine: z.enum([
        "AWS_VERIFIED_PERMISSIONS_LIVE",
        "AWS_VERIFIED_PERMISSIONS_ERROR",
        "LOCAL_CEDAR_FALLBACK",
      ]),
      mode: z.literal("FAIL_CLOSED"),
      policiesLoaded: z.array(z.string()),
      lastDecision: CedarPolicyDecisionSchema.nullable(),
    })
    .optional(),
  summary: z.object({
    totalActiveUsers: z.number().int().nonnegative(),
    totalProtectedToday: z.number().int().nonnegative(),
    totalCommunityDoseSavedMg: z.number().nonnegative(),
    activeAgentsOnline: z.number().int().nonnegative(),
    wavesExecuted: z.number().int().nonnegative(),
  }),
  cohorts: z.array(SwarmCohortStateSchema),
  workflowNodes: z.array(SwarmWorkflowNodeTelemetrySchema),
  recentWaves: z.array(SwarmWaveRecordSchema),
});
export type SwarmDashboardResponse = z.infer<typeof SwarmDashboardResponseSchema>;

export const SwarmWaveRequestSchema = z.object({
  city: z.string().min(1).max(80).default("New Delhi"),
  pm25Now: z.number().min(0).max(1200).optional(),
  pm25Window: z.number().min(0).max(1200).optional(),
  windowLabel: z.string().min(3).max(40).optional(),
  reductionPct: z.number().min(0).max(99).optional(),
  cohortIds: z.array(SwarmCohortIdSchema).max(6).optional(),
  publishSns: z.boolean().optional().default(true),
});
export type SwarmWaveRequest = z.infer<typeof SwarmWaveRequestSchema>;

export const SwarmCheckinRequestSchema = z.object({
  city: z.string().min(1).max(80).default("New Delhi"),
  cohortId: SwarmCohortIdSchema,
  displayName: z.string().min(1).max(60).optional(),
  pm25Now: z.number().min(0).max(1200).optional(),
  pm25Window: z.number().min(0).max(1200).optional(),
  windowLabel: z.string().min(3).max(40).optional(),
});
export type SwarmCheckinRequest = z.infer<typeof SwarmCheckinRequestSchema>;

// ─── Before You Leave — Shareable Delhi Winter Practice Card Contracts ──────

export const NetsPlanStateSchema = z.enum([
  "PROVISIONAL",
  "HOLD",
  "CALLED_OFF",
  "EXPIRED",
]);
export type NetsPlanState = z.infer<typeof NetsPlanStateSchema>;

export const NetsReasonCodeSchema = z.enum([
  "BELOW_TEAM_LIMIT",
  "TEAM_LIMIT_REACHED",
  "FORECAST_MISSING",
  "FORECAST_STALE",
  "FORECAST_FUTURE_SKEW",
  "CAPTAIN_CANCELLED",
  "SLOT_ELAPSED",
  "POLICY_DENIED",
  "POLICY_UNAVAILABLE",
]);
export type NetsReasonCode = z.infer<typeof NetsReasonCodeSchema>;

export const NetsForecastSlotSchema = z.object({
  dateIst: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotHour: z.union([z.literal(11), z.literal(13)]),
  slotKey: z.string(),
  scheduledAtIst: z.string(),
  labelIst: z.string(),
  forecastPm25: z.number().nonnegative().nullable(),
});
export type NetsForecastSlot = z.infer<typeof NetsForecastSlotSchema>;

export const NetsForecastResponseSchema = z.object({
  venueId: z.literal("pitampura"),
  venueName: z.string(),
  source: z.string(),
  resolutionNote: z.string(),
  fetchedAtIso: z.string().nullable(),
  fresh: z.boolean(),
  ageMinutes: z.number().nullable(),
  staleThresholdMinutes: z.number().int().positive(),
  slots: z.array(NetsForecastSlotSchema),
});
export type NetsForecastResponse = z.infer<typeof NetsForecastResponseSchema>;

export const CreateNetsPlanRequestSchema = z.object({
  venueId: z.literal("pitampura").default("pitampura"),
  dateIst: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotHour: z.union([z.literal(11), z.literal(13)]),
  teamLimitUgm3: z.number().finite().min(10).max(600),
  clientRequestId: z.string().uuid(),
});
export type CreateNetsPlanRequest = z.infer<typeof CreateNetsPlanRequestSchema>;

export const NetsPlanViewResponseSchema = z.object({
  planId: z.string(),
  sharePath: z.string(),
  venueId: z.literal("pitampura"),
  venueName: z.string(),
  dateIst: z.string(),
  slotHour: z.union([z.literal(11), z.literal(13)]),
  scheduledAtIst: z.string(),
  labelIst: z.string(),
  teamLimitUgm3: z.number(),
  forecastPm25: z.number().nullable(),
  source: z.string(),
  resolutionNote: z.string(),
  forecastFetchedAtIso: z.string().nullable(),
  forecastFresh: z.boolean(),
  verifiedAtIso: z.string(),
  state: NetsPlanStateSchema,
  reason: NetsReasonCodeSchema,
  reasonText: z.string(),
  revision: z.number().int().positive(),
  cedarDecision: z.enum(["ALLOW", "DENY"]),
  cedarEngine: z.enum([
    "AWS_VERIFIED_PERMISSIONS_LIVE",
    "AWS_VERIFIED_PERMISSIONS_ERROR",
    "LOCAL_CEDAR_FALLBACK",
  ]),
  cedarPolicyStoreId: z.string(),
  cedarDeterminingPolicies: z.array(z.string()),
  cedarDeterminingPolicyNames: z.array(z.string()).optional(),
  cedarLatencyMs: z.number().nonnegative(),
  workflowExecutionArn: z.string().nullable().optional(),
  workflowStatus: z
    .enum([
      "RUNNING",
      "WAITING_FOR_CAPTAIN",
      "SUCCEEDED",
      "FAILED",
      "LOCAL_SIM",
      "NOT_STARTED",
    ])
    .optional(),
  schedulerName: z.string().nullable().optional(),
  schedulerStatus: z
    .enum(["ARMED", "DISARMED_ON_CANCEL", "SKIPPED", "NONE"])
    .optional(),
  cancelledAtIso: z.string().nullable().optional(),
});
export type NetsPlanViewResponse = z.infer<typeof NetsPlanViewResponseSchema>;

export const CreateNetsPlanResponseSchema = NetsPlanViewResponseSchema.extend({
  cancelToken: z.string(),
});
export type CreateNetsPlanResponse = z.infer<typeof CreateNetsPlanResponseSchema>;

export const CancelNetsPlanRequestSchema = z.object({
  cancelToken: z.string().min(10).max(200),
  expectedRevision: z.number().int().positive().optional(),
});
export type CancelNetsPlanRequest = z.infer<typeof CancelNetsPlanRequestSchema>;

export const NetsWorkflowStepSchema = z.object({
  id: z.string(),
  label: z.string(),
  status: z.enum(["COMPLETED", "WAITING", "ACTIVE", "PENDING", "FAILED"]),
  detail: z.string().optional(),
  timestampIso: z.string().nullable().optional(),
});
export type NetsWorkflowStep = z.infer<typeof NetsWorkflowStepSchema>;

export const NetsWorkflowStatusResponseSchema = z.object({
  planId: z.string(),
  executionArn: z.string().nullable(),
  stateMachineName: z.string(),
  status: z.enum([
    "RUNNING",
    "WAITING_FOR_CAPTAIN",
    "SUCCEEDED",
    "FAILED",
    "LOCAL_SIM",
    "NOT_STARTED",
  ]),
  waitingForTaskToken: z.boolean(),
  steps: z.array(NetsWorkflowStepSchema),
  auditSealed: z.boolean(),
  auditDigest: z.string().nullable(),
  updatedAtIso: z.string(),
});
export type NetsWorkflowStatusResponse = z.infer<typeof NetsWorkflowStatusResponseSchema>;

export const NetsAuditSummaryResponseSchema = z.object({
  totalEvaluations: z.number().int().nonnegative(),
  allowCount: z.number().int().nonnegative(),
  denyCount: z.number().int().nonnegative(),
  plansCreated: z.number().int().nonnegative(),
  plansCalledOff: z.number().int().nonnegative(),
  workflowsCompleted: z.number().int().nonnegative(),
  policyStoreId: z.string(),
  policiesCount: z.number().int().positive(),
  updatedAtIso: z.string(),
});
export type NetsAuditSummaryResponse = z.infer<typeof NetsAuditSummaryResponseSchema>;

export const NetsBriefResponseSchema = z.object({
  planId: z.string(),
  engine: z.enum(["AWS_BEDROCK_MANTLE_LIVE", "DETERMINISTIC_GROUNDED_FALLBACK"]),
  modelId: z.string(),
  groundingVerified: z.boolean(),
  rejectedHallucination: z.boolean(),
  latencyMs: z.number().nonnegative(),
  generatedAtIso: z.string(),
  whatsappEn: z.string(),
  whatsappHi: z.string(),
  parentNoteEn: z.string(),
});
export type NetsBriefResponse = z.infer<typeof NetsBriefResponseSchema>;

export const NetsCommuteResponseSchema = z.object({
  engine: z.enum(["AWS_LOCATION_LIVE", "FALLBACK"]),
  originQuery: z.string(),
  originTitle: z.string(),
  venueName: z.string(),
  distanceKm: z.number().nonnegative(),
  durationMin: z.number().positive(),
  pm25Ugm3: z.number().nonnegative(),
  roundTripCommuteDoseUg: z.number().nonnegative(),
  n95CommuteDoseUg: z.number().nonnegative(),
  latencyMs: z.number().nonnegative(),
});
export type NetsCommuteResponse = z.infer<typeof NetsCommuteResponseSchema>;
