import type {
  CompareRequest,
  CompareResponse,
  RevealResponse,
  Snapshot,
  SnapshotIndex,
} from "@overcast-xi/shared";

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "/api";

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

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, init);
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

export function postCompare(req: CompareRequest): Promise<CompareResponse> {
  return fetchJson<CompareResponse>(`${API_BASE}/compare`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(req),
  });
}

export function fetchReveal(snapshotId: string): Promise<RevealResponse> {
  return fetchJson<RevealResponse>(`${API_BASE}/reveal/${encodeURIComponent(snapshotId)}`);
}

export function fetchEvaluation(): Promise<EvaluationBundle> {
  return fetchJson<EvaluationBundle>(`${API_BASE}/evaluation`);
}
