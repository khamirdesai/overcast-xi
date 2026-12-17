import { createHash } from "node:crypto";
import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
} from "@aws-sdk/client-dynamodb";
import { PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";

export interface RawStationReading {
  stationId: string;
  intervalStartUtc: string;
  intervalEndUtc: string;
  valueUgm3: number;
  unit: string;
  qaFlag: string;
}

export interface UpstreamFetchResult {
  cityId: string;
  issueUtc: string;
  readings: RawStationReading[];
  upstreamRequests: number;
}

export interface UpstreamProvider {
  fetchRecentReadings(cityId: string, issueUtc: string): Promise<UpstreamFetchResult>;
}

export interface SnapshotObjectWriter {
  putSnapshotIfAbsent(key: string, bodyJson: string, digest: string): Promise<{ written: boolean }>;
}

export interface CityPointerRecord {
  cityId: string;
  issueEpoch: number;
  issueUtc: string;
  snapshotId: string;
  snapshotKey: string;
  sourceDigest: string;
  updatedAtUtc: string;
  degraded: boolean;
}

export interface CityPointerStore {
  getPointer(cityId: string): Promise<CityPointerRecord | null>;
  advancePointerMonotonic(record: CityPointerRecord): Promise<{ advanced: boolean; reason: string }>;
}

export class S3ConditionalSnapshotWriter implements SnapshotObjectWriter {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string
  ) {}

  async putSnapshotIfAbsent(
    key: string,
    bodyJson: string,
    digest: string
  ): Promise<{ written: boolean }> {
    if (!key.startsWith("snapshots/")) {
      throw new Error(`Invalid snapshot write prefix: ${key}`);
    }
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: bodyJson,
          ContentType: "application/json; charset=utf-8",
          IfNoneMatch: "*",
          Metadata: { "source-digest": digest },
        })
      );
      return { written: true };
    } catch (err) {
      if (
        err instanceof S3ServiceException &&
        (err.name === "PreconditionFailed" || err.$metadata?.httpStatusCode === 412)
      ) {
        return { written: false };
      }
      throw err;
    }
  }
}

export class DynamoCityPointerStore implements CityPointerStore {
  constructor(
    private readonly client: DynamoDBClient,
    private readonly tableName: string
  ) {}

  async getPointer(cityId: string): Promise<CityPointerRecord | null> {
    const resp = await this.client.send(
      new GetItemCommand({
        TableName: this.tableName,
        Key: { cityId: { S: cityId } },
      })
    );
    if (!resp.Item) return null;
    return {
      cityId: resp.Item.cityId.S ?? cityId,
      issueEpoch: Number(resp.Item.issueEpoch.N ?? 0),
      issueUtc: resp.Item.issueUtc.S ?? "",
      snapshotId: resp.Item.snapshotId.S ?? "",
      snapshotKey: resp.Item.snapshotKey.S ?? "",
      sourceDigest: resp.Item.sourceDigest.S ?? "",
      updatedAtUtc: resp.Item.updatedAtUtc.S ?? "",
      degraded: Boolean(resp.Item.degraded?.BOOL),
    };
  }

  async advancePointerMonotonic(
    record: CityPointerRecord
  ): Promise<{ advanced: boolean; reason: string }> {
    try {
      await this.client.send(
        new PutItemCommand({
          TableName: this.tableName,
          Item: {
            cityId: { S: record.cityId },
            issueEpoch: { N: String(record.issueEpoch) },
            issueUtc: { S: record.issueUtc },
            snapshotId: { S: record.snapshotId },
            snapshotKey: { S: record.snapshotKey },
            sourceDigest: { S: record.sourceDigest },
            updatedAtUtc: { S: record.updatedAtUtc },
            degraded: { BOOL: record.degraded },
          },
          ConditionExpression:
            "attribute_not_exists(issueEpoch) OR issueEpoch < :newIssueEpoch",
          ExpressionAttributeValues: {
            ":newIssueEpoch": { N: String(record.issueEpoch) },
          },
        })
      );
      return { advanced: true, reason: "CAS_ADVANCED" };
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) {
        return { advanced: false, reason: "STALE_ISSUE_REJECTED_BY_CAS" };
      }
      throw err;
    }
  }
}

export async function runWithBoundedRetry<T>(
  fn: () => Promise<T>,
  maxAttempts: number = 3,
  sleepFn: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<{ result: T; attempts: number }> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await fn();
      return { result, attempts: attempt };
    } catch (err) {
      lastErr = err;
      const status = (err as { statusCode?: number }).statusCode;
      const retryable = status === undefined || status === 429 || status >= 500;
      if (!retryable || attempt === maxAttempts) break;
      const jitterMs = Math.floor(Math.random() * 150);
      await sleepFn(250 * 2 ** (attempt - 1) + jitterMs);
    }
  }
  throw lastErr;
}

export interface IngestRunSummary {
  status: "ADVANCED" | "IDEMPOTENT_SKIP" | "RETAINED_LAST_VALID";
  cityId: string;
  issueUtc: string;
  snapshotId: string;
  snapshotKey: string;
  sourceDigest: string;
  pointerResult: string;
  objectWritten: boolean;
  attempts: number;
  upstreamRequests: number;
  degraded: boolean;
}

export async function runScheduledIngest(params: {
  cityId: string;
  issueUtc: string;
  provider: UpstreamProvider;
  objectWriter: SnapshotObjectWriter;
  pointerStore: CityPointerStore;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<IngestRunSummary> {
  const { cityId, issueUtc, provider, objectWriter, pointerStore, sleepFn } = params;
  const issueEpoch = Date.parse(issueUtc);
  if (!Number.isFinite(issueEpoch)) {
    throw new Error(`Invalid issueUtc: ${issueUtc}`);
  }

  let fetchRes: UpstreamFetchResult;
  let attempts = 0;
  try {
    const retried = await runWithBoundedRetry(
      () => provider.fetchRecentReadings(cityId, issueUtc),
      3,
      sleepFn
    );
    fetchRes = retried.result;
    attempts = retried.attempts;
  } catch {
    // On total provider failure, retain previous valid city pointer with original timestamp
    const existing = await pointerStore.getPointer(cityId);
    console.log(
      JSON.stringify({
        service: "overcast-xi-ingest",
        cityId,
        issueUtc,
        status: "RETAINED_LAST_VALID",
        retainedSnapshotId: existing?.snapshotId ?? null,
      })
    );
    return {
      status: "RETAINED_LAST_VALID",
      cityId,
      issueUtc: existing?.issueUtc ?? issueUtc,
      snapshotId: existing?.snapshotId ?? "none",
      snapshotKey: existing?.snapshotKey ?? "",
      sourceDigest: existing?.sourceDigest ?? "",
      pointerResult: "PROVIDER_FAILED_RETAINED_PREVIOUS",
      objectWritten: false,
      attempts: 3,
      upstreamRequests: 0,
      degraded: true,
    };
  }

  const canonicalPayload = {
    schemaVersion: "1.0.0",
    cityId,
    issueUtc,
    issueEpoch,
    observations: [...fetchRes.readings].sort((a, b) =>
      `${a.stationId}:${a.intervalStartUtc}`.localeCompare(`${b.stationId}:${b.intervalStartUtc}`)
    ),
  };
  const bodyJson = JSON.stringify(canonicalPayload, null, 2) + "\n";
  const sourceDigest = createHash("sha256").update(bodyJson).digest("hex").slice(0, 16);
  const snapshotId = `${cityId}-${issueUtc.slice(0, 13).replace(/[:T]/g, "")}-${sourceDigest}`;
  const snapshotKey = `snapshots/live/${snapshotId}.json`;

  const { written } = await objectWriter.putSnapshotIfAbsent(snapshotKey, bodyJson, sourceDigest);
  const degraded = fetchRes.readings.length < 4;
  const cas = await pointerStore.advancePointerMonotonic({
    cityId,
    issueEpoch,
    issueUtc,
    snapshotId,
    snapshotKey,
    sourceDigest,
    updatedAtUtc: new Date().toISOString(),
    degraded,
  });

  const status: IngestRunSummary["status"] =
    cas.advanced && written ? "ADVANCED" : "IDEMPOTENT_SKIP";

  console.log(
    JSON.stringify({
      service: "overcast-xi-ingest",
      cityId,
      issueUtc,
      snapshotId,
      sourceDigest,
      pointerResult: cas.reason,
      objectWritten: written,
      upstreamRequests: fetchRes.upstreamRequests,
      status,
    })
  );

  return {
    status,
    cityId,
    issueUtc,
    snapshotId,
    snapshotKey,
    sourceDigest,
    pointerResult: cas.reason,
    objectWritten: written,
    attempts,
    upstreamRequests: fetchRes.upstreamRequests,
    degraded,
  };
}

export async function handler(event: { time?: string; cityId?: string }): Promise<IngestRunSummary> {
  if (process.env.ENABLE_LIVE_INGEST !== "true") {
    throw new Error("Live ingestion is disabled in replay mode (ENABLE_LIVE_INGEST != true).");
  }
  const region = process.env.AWS_REGION ?? "ap-southeast-2";
  const bucket = process.env.DATA_BUCKET_NAME;
  const tableName = process.env.CITY_POINTER_TABLE;
  if (!bucket || !tableName) {
    throw new Error("DATA_BUCKET_NAME and CITY_POINTER_TABLE are required for live ingest.");
  }

  const s3 = new S3Client({ region });
  const ddb = new DynamoDBClient({ region });
  const stations = [
    { id: "site_1434", lat: 28.699793, lon: 77.165453 },
    { id: "site_1420", lat: 28.695381, lon: 77.181665 },
    { id: "site_1430", lat: 28.732528, lon: 77.11992 },
    { id: "site_125", lat: 28.674045, lon: 77.131023 },
  ];

  const openMeteoCamsProvider: UpstreamProvider = {
    async fetchRecentReadings(_cityId, issueUtc) {
      const lats = stations.map((s) => s.lat).join(",");
      const lons = stations.map((s) => s.lon).join(",");
      const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lats}&longitude=${lons}&current=pm2_5&timezone=UTC`;
      const resp = await fetch(url);
      if (!resp.ok) {
        throw new Error(`Open-Meteo HTTP ${resp.status}`);
      }
      const json = (await resp.json()) as Array<{ current?: { pm2_5?: number } }>;
      const issueMs = Date.parse(issueUtc);
      const intervalEndUtc = new Date(Number.isFinite(issueMs) ? issueMs : Date.now()).toISOString();
      const intervalStartUtc = new Date(
        (Number.isFinite(issueMs) ? issueMs : Date.now()) - 3600_000
      ).toISOString();
      const readings: RawStationReading[] = stations
        .map((st, idx) => {
          const val = json[idx]?.current?.pm2_5;
          if (typeof val !== "number" || !Number.isFinite(val)) return null;
          return {
            stationId: st.id,
            intervalStartUtc,
            intervalEndUtc,
            valueUgm3: Number(val.toFixed(1)),
            unit: "ug/m3",
            qaFlag: "OPEN_METEO_CAMS_11KM",
          };
        })
        .filter((r): r is RawStationReading => r !== null);
      return {
        cityId: "delhi-nw",
        issueUtc,
        readings,
        upstreamRequests: 1,
      };
    },
  };

  return runScheduledIngest({
    cityId: event.cityId ?? "delhi-nw",
    issueUtc: event.time ?? new Date().toISOString(),
    provider: openMeteoCamsProvider,
    objectWriter: new S3ConditionalSnapshotWriter(s3, bucket),
    pointerStore: new DynamoCityPointerStore(ddb, tableName),
  });
}
