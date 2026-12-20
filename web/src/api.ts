import type {
  CompareRequest,
  CompareResponse,
  RevealResponse,
  Snapshot,
  SnapshotIndex,
  SystemTelemetry,
} from "@overcast-xi/shared";

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "/api";

export interface CompareResultWithMeta {
  data: CompareResponse;
  cacheStatus: string;
  handlerMs: string;
}

export interface SpatialTestBundle {
  schemaVersion: string;
  primaryDirection: string;
  fullYear2024: {
    hiddenStationId: string;
    hiddenStationName: string;
    standInStationId: string;
    standInStationName: string;
    separationKm: number;
    totalDays: number;
    matchedTriadDays: number;
    missingTriadDays: number;
    medianAbsDiffUgm3: number;
    p90AbsDiffUgm3: number;
    preferredHourAgreementPct: number;
    agreementDays: number;
    meanRealisedRegretOnHiddenUgm3: number;
    p90RealisedRegretOnHiddenUgm3: number;
    exactTieDaysHidden: number;
    exactTieDaysStandIn: number;
    note: string;
  };
  novDec2024: Record<string, unknown>;
  december2024: Record<string, unknown>;
}

export interface EvaluationBundle {
  schemaVersion: string;
  specHash: string;
  spec: {
    selectedMethod: string;
    strongestSimpleRule: string;
    thresholdT: number | null;
    practicalMargin: number;
    highConcCutoffTrain75Pct: number;
  };
  octoberSelection: {
    strongestSimpleRule: string;
    mlCandidate: string;
    mlPromoted: boolean;
    selectedMethod: string;
    scores: Record<string, Record<string, unknown>>;
  };
  novemberCalibration: {
    method: string;
    nScorableNovDays: number;
    rankK: number;
    thresholdT: number | null;
    withheld: boolean;
  };
  decemberHoldout: Record<string, Record<string, unknown>>;
  decemberDailyComparison: {
    selectedCalibrated: Array<{
      date: string;
      chosenOption: string;
      chosenTrueUgm3: number;
      incumbentTrueUgm3: number;
      oracleTrueUgm3: number;
      regretUgm3: number;
      unchangedRegretUgm3: number;
      realisedGainUgm3: number;
    }>;
    strongestSimple: Array<{
      date: string;
      chosenOption: string;
      chosenTrueUgm3: number;
      incumbentTrueUgm3: number;
      oracleTrueUgm3: number;
      regretUgm3: number;
      unchangedRegretUgm3: number;
      realisedGainUgm3: number;
    }>;
  };
  delaySensitivity: Record<string, Record<string, unknown>>;
  operationalMaskSummary: Record<string, unknown>;
}

const MAX_INFLIGHT = 3;
let inFlight = 0;
const waitQueue: Array<() => void> = [];

async function queuedFetch(url: string, init?: RequestInit): Promise<Response> {
  if (inFlight >= MAX_INFLIGHT) {
    await new Promise<void>((resolve) => waitQueue.push(resolve));
  }
  inFlight += 1;
  try {
    const delays = [350, 800];
    let resp = await fetch(url, init);
    for (let attempt = 0; attempt < delays.length && (resp.status === 503 || resp.status === 429); attempt += 1) {
      await new Promise<void>((r) => setTimeout(r, delays[attempt]));
      resp = await fetch(url, init);
    }
    return resp;
  } finally {
    inFlight -= 1;
    const next = waitQueue.shift();
    if (next) next();
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await queuedFetch(url, init);
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`HTTP ${resp.status}: ${text}`);
  }
  return (await resp.json()) as T;
}

export function fetchSnapshotIndex(): Promise<SnapshotIndex> {
  return fetchJson<SnapshotIndex>(`${API_BASE}/snapshots`);
}

export function fetchSnapshot(snapshotId: string): Promise<Snapshot> {
  return fetchJson<Snapshot>(`${API_BASE}/snapshots/${encodeURIComponent(snapshotId)}`);
}

export async function postCompare(req: CompareRequest): Promise<CompareResultWithMeta> {
  const resp = await queuedFetch(`${API_BASE}/compare`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(req),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`HTTP ${resp.status}: ${text}`);
  }
  const data = (await resp.json()) as CompareResponse;
  return {
    data,
    cacheStatus: resp.headers.get("x-overcast-cache") ?? "MISS",
    handlerMs: resp.headers.get("x-overcast-handler-ms") ?? "—",
  };
}

export function fetchReveal(snapshotId: string): Promise<RevealResponse> {
  return fetchJson<RevealResponse>(`${API_BASE}/reveal/${encodeURIComponent(snapshotId)}`);
}

export function fetchEvaluation(): Promise<EvaluationBundle> {
  return fetchJson<EvaluationBundle>(`${API_BASE}/evaluation`);
}

export function fetchSpatialTest(): Promise<SpatialTestBundle> {
  return fetchJson<SpatialTestBundle>(`${API_BASE}/spatial`);
}

export function fetchSystemTelemetry(): Promise<SystemTelemetry> {
  return fetchJson<SystemTelemetry>(`${API_BASE}/system`);
}

import type { LiveTelemetryResponse, RouteResponse } from "@overcast-xi/shared";

export function fetchLiveTelemetry(): Promise<LiveTelemetryResponse> {
  return fetchJson(`${API_BASE}/live`);
}

export function fetchDrivingRoute(fromLon:number, fromLat:number, toVenue:string, originLabel:string): Promise<RouteResponse> {
  const query = new URLSearchParams({fromLon:String(fromLon),fromLat:String(fromLat),toVenue,originLabel});
  return fetchJson(`${API_BASE}/route?${query}`);
}

import type {CaptainAuthRequest,CaptainAuthResponse,CaptainProfile,CaptainProfileUpdate,SavedDecisionRecord,SaveDecisionInput,CoachQuestionRequest,CoachAnswerResponse} from '@overcast-xi/shared'
function request<T>(path:string,method:string,token?:string,data?:unknown){
 return fetchJson<T>(API_BASE+path,{method,headers:{...(token&&{Authorization:'Bearer '+token}),...(!!data&&{'Content-Type':'application/json'})},body:JSON.stringify(data)})
}
export const captainAuth=(req:CaptainAuthRequest)=>request<CaptainAuthResponse>('/captain/auth','POST',undefined,req)
export const fetchCaptainProfile=(token:string)=>request<CaptainProfile>('/captain/profile','GET',token)
export const updateCaptainProfile=(token:string,patch:CaptainProfileUpdate)=>request<CaptainProfile>('/captain/profile','PUT',token,patch)
export const fetchSavedDecisions=(token:string)=>request<{decisions:SavedDecisionRecord[]}>('/captain/decisions','GET',token)
export const saveDecision=(token:string,input:SaveDecisionInput)=>request<SavedDecisionRecord>('/captain/decisions','POST',token,input)
export const deleteDecision=(token:string,id:string)=>request<{deleted:string}>('/captain/decisions/'+encodeURIComponent(id),'DELETE',token)
export const askCaptainCoach=(req:CoachQuestionRequest)=>request<CoachAnswerResponse>('/coach','POST',undefined,req)

import type { RsvpSubmit } from '@overcast-xi/shared'
export function submitSquadRsvp(token:string, decisionId:string, rsvp:RsvpSubmit):Promise<SavedDecisionRecord>{
  return request('/captain/decisions/'+encodeURIComponent(decisionId)+'/rsvp','POST',token,rsvp)
}

import type {
  AgentRunRequest,
  AgentRunResponse,
  SnsSubscribeResponse,
  VoiceRequest,
  VoiceResponse,
} from "@overcast-xi/shared";

export const synthesizeVoice = (req: VoiceRequest): Promise<VoiceResponse> =>
  request<VoiceResponse>("/voice", "POST", undefined, req);

export const runAgentMission = (req: AgentRunRequest): Promise<AgentRunResponse> =>
  request<AgentRunResponse>("/agent/run", "POST", undefined, req);

export const fetchAgentRuns = (): Promise<{ runs: AgentRunResponse[]; requestId: string }> =>
  request<{ runs: AgentRunResponse[]; requestId: string }>("/agent/runs", "GET");

export const subscribeSquadAlerts = (email: string): Promise<SnsSubscribeResponse> =>
  request<SnsSubscribeResponse>("/agent/subscribe", "POST", undefined, { email });

import type {
  ActivityProfileId,
  ChaosActionRequest,
  EngineeringStatus,
  GeocodeResponse,
  GlobalExploreResponse,
  IamDenyProbeResult,
  StampedeResult,
  SwarmCheckinRequest,
  SwarmDashboardResponse,
  SwarmPolicyCheckRequest,
  SwarmWaveRequest,
  CedarPolicyDecision,
} from "@overcast-xi/shared";

export const searchPlaces = (q: string): Promise<GeocodeResponse> =>
  fetchJson<GeocodeResponse>(`${API_BASE}/geocode?${new URLSearchParams({ q })}`);

export const fetchGlobalExplore = (params: {
  lat: number;
  lon: number;
  name: string;
  country: string;
  activity: ActivityProfileId;
}): Promise<GlobalExploreResponse> =>
  fetchJson<GlobalExploreResponse>(
    `${API_BASE}/explore?${new URLSearchParams({
      lat: String(params.lat),
      lon: String(params.lon),
      name: params.name,
      country: params.country,
      activity: params.activity,
    })}`
  );

export const fetchEngineeringStatus = (): Promise<EngineeringStatus> =>
  fetchJson<EngineeringStatus>(`${API_BASE}/engineering/status`);

export const triggerEngineeringChaos = (body: ChaosActionRequest): Promise<EngineeringStatus> =>
  request<EngineeringStatus>("/engineering/chaos", "POST", undefined, body);

export const runStampedeTest = (city = "Mumbai"): Promise<StampedeResult> =>
  request<StampedeResult>("/engineering/stampede", "POST", undefined, { city });

export const probeLiveIamDeny = (): Promise<IamDenyProbeResult> =>
  fetchJson<IamDenyProbeResult>(`${API_BASE}/system/probe-iam-deny`);

export const fetchSwarmState = (params: {
  city: string;
  pm25?: number | null;
  pm25Window?: number | null;
  window?: string;
  reductionPct?: number;
}): Promise<SwarmDashboardResponse> => {
  const qs = new URLSearchParams({ city: params.city });
  if (params.pm25 != null) qs.set("pm25", String(params.pm25));
  if (params.pm25Window != null) qs.set("pm25Window", String(params.pm25Window));
  if (params.window) qs.set("window", params.window);
  if (params.reductionPct != null) qs.set("reductionPct", String(params.reductionPct));
  return fetchJson<SwarmDashboardResponse>(`${API_BASE}/swarm/state?${qs.toString()}`);
};

export const postSwarmWave = (body: SwarmWaveRequest): Promise<SwarmDashboardResponse> =>
  request<SwarmDashboardResponse>("/swarm/wave", "POST", undefined, body);

export const postSwarmCheckin = (body: SwarmCheckinRequest): Promise<SwarmDashboardResponse> =>
  request<SwarmDashboardResponse>("/swarm/checkin", "POST", undefined, body);

export interface SwarmPolicyCheckResponse {
  policy: CedarPolicyDecision;
  ssmConfig: { conformalThresholdUgM3: number; swarmFanoutLimit: number; source: string };
  policyStoreId: string;
}

export const postSwarmPolicyCheck = (
  body: SwarmPolicyCheckRequest
): Promise<SwarmPolicyCheckResponse> =>
  request<SwarmPolicyCheckResponse>("/swarm/policy-check", "POST", undefined, body);

import type {
  CancelNetsPlanRequest,
  CreateNetsPlanRequest,
  CreateNetsPlanResponse,
  NetsAuditSummaryResponse,
  NetsBriefResponse,
  NetsCommuteResponse,
  NetsForecastResponse,
  NetsPlanViewResponse,
  NetsWorkflowStatusResponse,
} from "@overcast-xi/shared";

export const fetchNetsForecast = (): Promise<NetsForecastResponse> =>
  fetchJson<NetsForecastResponse>(`${API_BASE}/nets/forecast`);

export const fetchNetsAudit = (): Promise<NetsAuditSummaryResponse> =>
  fetchJson<NetsAuditSummaryResponse>(`${API_BASE}/nets/audit`);

export const fetchNetsWorkflow = (planId: string): Promise<NetsWorkflowStatusResponse> =>
  fetchJson<NetsWorkflowStatusResponse>(`${API_BASE}/nets/${encodeURIComponent(planId)}/workflow`);

export const createNetsPlan = (body: CreateNetsPlanRequest): Promise<CreateNetsPlanResponse> =>
  request<CreateNetsPlanResponse>("/nets", "POST", undefined, body);

export const fetchNetsPlan = (planId: string): Promise<NetsPlanViewResponse> =>
  fetchJson<NetsPlanViewResponse>(`${API_BASE}/nets/${encodeURIComponent(planId)}`);

export const cancelNetsPlan = (
  planId: string,
  body: CancelNetsPlanRequest
): Promise<NetsPlanViewResponse> =>
  request<NetsPlanViewResponse>(`/nets/${encodeURIComponent(planId)}/cancel`, "POST", undefined, body);

export const generateNetsBrief = (planId: string): Promise<NetsBriefResponse> =>
  request<NetsBriefResponse>(`/nets/${encodeURIComponent(planId)}/brief`, "POST", undefined, {});

export const fetchNetsCommute = (origin: string): Promise<NetsCommuteResponse> =>
  fetchJson<NetsCommuteResponse>(`${API_BASE}/nets/commute?origin=${encodeURIComponent(origin)}`);
