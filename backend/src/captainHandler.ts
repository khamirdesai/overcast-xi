import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import {
  CaptainAuthRequestSchema,
  CaptainAuthResponseSchema,
  CaptainProfileSchema,
  CaptainProfileUpdateSchema,
  RsvpSubmitSchema,
  SaveDecisionInputSchema,
  SavedDecisionRecordSchema,
  type CaptainProfile,
  type CaptainProfileUpdate,
  type SavedDecisionRecord,
  type SquadRsvp,
} from "@overcast-xi/shared";
import { telemetry } from "./compareHandler.js";

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());
const LOCAL_SESSION_KEY =
  process.env.CAPTAIN_SESSION_SECRET ?? "overcast-xi-local-session-hmac-2026";
const DEMO_CAPTAIN_ID = "captain_stephens_xi";
const DEMO_EMAIL = "arjun@stephensxi.in";

interface StoredUser {
  profile: CaptainProfile;
  passwordHash: string;
}

export interface CaptainStore {
  getUserByEmail(email: string): Promise<StoredUser | null>;
  getUserById(captainId: string): Promise<StoredUser | null>;
  putUser(user: StoredUser, createOnly?: boolean): Promise<void>;
  listDecisions(captainId: string): Promise<SavedDecisionRecord[]>;
  putDecision(record: SavedDecisionRecord): Promise<void>;
  deleteDecision(captainId: string, decisionId: string): Promise<boolean>;
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const digest = scryptSync(password, salt, 32).toString("hex");
  return `${salt}:${digest}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const candidate = scryptSync(password, salt, 32);
  const target = Buffer.from(hex, "hex");
  return candidate.length === target.length && timingSafeEqual(candidate, target);
}

function buildDemoUser(): StoredUser {
  const now = new Date().toISOString();
  return {
    profile: {
      captainId: DEMO_CAPTAIN_ID,
      name: "Arjun Sharma",
      email: DEMO_EMAIL,
      teamName: "St. Stephen's XI",
      homeGround: "pitampura",
      defaultSlotHour: 11,
      defaultOriginId: "du_north",
      squadSize: 14,
      bookedGrounds: ["pitampura", "ashok_vihar_mdcsc", "rohini_s14"],
      createdAtUtc: now,
      updatedAtUtc: now,
    },
    passwordHash: hashPassword("demo-captain-2026"),
  };
}

export class LocalCaptainStore implements CaptainStore {
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  private async readState(): Promise<{
    users: Record<string, StoredUser>;
    emailIndex: Record<string, string>;
    decisions: Record<string, SavedDecisionRecord[]>;
  }> {
    try {
      const raw = await readFile(this.filePath, "utf-8");
      const parsed = JSON.parse(raw) as {
        users?: Record<string, StoredUser>;
        emailIndex?: Record<string, string>;
        decisions?: Record<string, SavedDecisionRecord[]>;
      };
      const users = parsed.users ?? {};
      const emailIndex = parsed.emailIndex ?? {};
      const decisions = parsed.decisions ?? {};
      if (!users[DEMO_CAPTAIN_ID]) {
        const demo = buildDemoUser();
        users[DEMO_CAPTAIN_ID] = demo;
        emailIndex[DEMO_EMAIL] = DEMO_CAPTAIN_ID;
      }
      return { users, emailIndex, decisions };
    } catch {
      const demo = buildDemoUser();
      return {
        users: { [DEMO_CAPTAIN_ID]: demo },
        emailIndex: { [DEMO_EMAIL]: DEMO_CAPTAIN_ID },
        decisions: { [DEMO_CAPTAIN_ID]: [] },
      };
    }
  }

  private async commitState(
    mutator: (state: {
      users: Record<string, StoredUser>;
      emailIndex: Record<string, string>;
      decisions: Record<string, SavedDecisionRecord[]>;
    }) => void
  ): Promise<void> {
    const task = this.writeQueue.then(async () => {
      const state = await this.readState();
      mutator(state);
      await mkdir(dirname(this.filePath), { recursive: true });
      await writeFile(this.filePath, JSON.stringify(state, null, 2), "utf-8");
    });
    this.writeQueue = task.catch(() => undefined);
    return task;
  }

  async getUserByEmail(email: string): Promise<StoredUser | null> {
    const state = await this.readState();
    const cid = state.emailIndex[email.toLowerCase()];
    return cid ? state.users[cid] ?? null : null;
  }

  async getUserById(captainId: string): Promise<StoredUser | null> {
    const state = await this.readState();
    return state.users[captainId] ?? null;
  }

  async putUser(user: StoredUser, createOnly = false): Promise<void> {
    await this.commitState((state) => {
      const email = user.profile.email.toLowerCase();
      if (createOnly && state.emailIndex[email]) {
        throw new Error("EMAIL_EXISTS");
      }
      state.users[user.profile.captainId] = user;
      state.emailIndex[email] = user.profile.captainId;
    });
  }

  async listDecisions(captainId: string): Promise<SavedDecisionRecord[]> {
    const state = await this.readState();
    return [...(state.decisions[captainId] ?? [])].sort((a, b) =>
      b.createdAtIst.localeCompare(a.createdAtIst)
    );
  }

  async putDecision(record: SavedDecisionRecord): Promise<void> {
    await this.commitState((state) => {
      const existing = state.decisions[record.captainId] ?? [];
      state.decisions[record.captainId] = [record, ...existing.filter((d) => d.decisionId !== record.decisionId)].slice(
        0,
        50
      );
    });
  }

  async deleteDecision(captainId: string, decisionId: string): Promise<boolean> {
    let removed = false;
    await this.commitState((state) => {
      const existing = state.decisions[captainId] ?? [];
      const next = existing.filter((d) => d.decisionId !== decisionId);
      removed = next.length !== existing.length;
      state.decisions[captainId] = next;
    });
    return removed;
  }
}

export class DynamoCaptainStore implements CaptainStore {
  constructor(
    private readonly client: DynamoDBClient,
    private readonly tableName: string
  ) {}

  async getUserByEmail(email: string): Promise<StoredUser | null> {
    const lookup = await this.client.send(
      new GetItemCommand({
        TableName: this.tableName,
        Key: {
          pk: { S: `EMAIL#${email.toLowerCase()}` },
          sk: { S: "ALIAS" },
        },
      })
    );
    const cid = lookup.Item?.captainId?.S;
    return cid ? this.getUserById(cid) : null;
  }

  async getUserById(captainId: string): Promise<StoredUser | null> {
    const resp = await this.client.send(
      new GetItemCommand({
        TableName: this.tableName,
        Key: {
          pk: { S: `CAPTAIN#${captainId}` },
          sk: { S: "PROFILE" },
        },
      })
    );
    if (!resp.Item?.payload?.S) {
      if (captainId === DEMO_CAPTAIN_ID) {
        const demo = buildDemoUser();
        await this.putUser(demo, false).catch(() => null);
        return demo;
      }
      return null;
    }
    return JSON.parse(resp.Item.payload.S) as StoredUser;
  }

  async putUser(user: StoredUser, createOnly = false): Promise<void> {
    if (createOnly) {
      try {
        await this.client.send(
          new PutItemCommand({
            TableName: this.tableName,
            Item: {
              pk: { S: `EMAIL#${user.profile.email.toLowerCase()}` },
              sk: { S: "ALIAS" },
              captainId: { S: user.profile.captainId },
            },
            ConditionExpression: "attribute_not_exists(pk)",
          })
        );
      } catch (err) {
        if ((err as { name?: string })?.name === "ConditionalCheckFailedException") {
          throw new Error("EMAIL_EXISTS");
        }
        throw err;
      }
    } else {
      await this.client.send(
        new PutItemCommand({
          TableName: this.tableName,
          Item: {
            pk: { S: `EMAIL#${user.profile.email.toLowerCase()}` },
            sk: { S: "ALIAS" },
            captainId: { S: user.profile.captainId },
          },
        })
      );
    }

    await this.client.send(
      new PutItemCommand({
        TableName: this.tableName,
        Item: {
          pk: { S: `CAPTAIN#${user.profile.captainId}` },
          sk: { S: "PROFILE" },
          payload: { S: JSON.stringify(user) },
        },
      })
    );
  }

  async listDecisions(captainId: string): Promise<SavedDecisionRecord[]> {
    const resp = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: {
          ":pk": { S: `CAPTAIN#${captainId}` },
          ":prefix": { S: "DECISION#" },
        },
        ScanIndexForward: false,
        Limit: 50,
      })
    );
    return (resp.Items ?? [])
      .map((item) => item.payload?.S)
      .filter((raw): raw is string => Boolean(raw))
      .map((raw) => SavedDecisionRecordSchema.parse(JSON.parse(raw)));
  }

  async putDecision(record: SavedDecisionRecord): Promise<void> {
    await this.client.send(
      new PutItemCommand({
        TableName: this.tableName,
        Item: {
          pk: { S: `CAPTAIN#${record.captainId}` },
          sk: { S: `DECISION#${record.createdAtIst}#${record.decisionId}` },
          payload: { S: JSON.stringify(record) },
        },
      })
    );
  }

  async deleteDecision(captainId: string, decisionId: string): Promise<boolean> {
    const items = await this.listDecisions(captainId);
    const match = items.find((d) => d.decisionId === decisionId);
    if (!match) return false;
    await this.client.send(
      new DeleteItemCommand({
        TableName: this.tableName,
        Key: {
          pk: { S: `CAPTAIN#${captainId}` },
          sk: { S: `DECISION#${match.createdAtIst}#${match.decisionId}` },
        },
      })
    );
    return true;
  }
}

let cachedStore: CaptainStore | null = null;

function getDefaultStore(): CaptainStore {
  if (cachedStore) return cachedStore;
  const tableName = process.env.CAPTAIN_TABLE_NAME;
  if (tableName) {
    cachedStore = new DynamoCaptainStore(
      new DynamoDBClient({ region: process.env.AWS_REGION ?? "ap-southeast-2" }),
      tableName
    );
  } else {
    const baseDataDir = process.env.LOCAL_DATA_DIR ?? resolve(process.cwd(), "data");
    cachedStore = new LocalCaptainStore(resolve(baseDataDir, ".local_state", "captains.json"));
  }
  return cachedStore;
}

function issueToken(captainId: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: captainId,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }),
    "utf-8"
  ).toString("base64url");
  const sig = createHmac("sha256", LOCAL_SESSION_KEY).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyToken(token: string | undefined): string | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", LOCAL_SESSION_KEY).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8")) as {
      sub?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp || parsed.exp < Date.now()) return null;
    return parsed.sub;
  } catch {
    return null;
  }
}

function extractToken(event: APIGatewayProxyEventV2): string | undefined {
  const headers = Object.fromEntries(
    Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  if (headers["x-captain-token"]) return headers["x-captain-token"];
  const auth = headers["authorization"];
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return undefined;
}

function nowIstIso(): string {
  const dt = new Date(Date.now() + 330 * 60 * 1000);
  return `${dt.toISOString().slice(0, 19)}+05:30`;
}

function corsHeaders(
  origin?: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  const allowOrigin =
    ALLOWED_ORIGINS.includes("*")
      ? "*"
      : origin && ALLOWED_ORIGINS.includes(origin)
      ? origin
      : ALLOWED_ORIGINS[0] ?? "*";
  return {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": allowOrigin,
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,authorization,x-captain-token",
    "access-control-expose-headers": "x-overcast-request-id,x-overcast-handler-ms",
    "cache-control": "no-store",
    ...extra,
  };
}

function jsonResponse(
  statusCode: number,
  body: unknown,
  origin?: string,
  extra: Record<string, string> = {}
): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: corsHeaders(origin, extra),
    body: JSON.stringify(body),
  };
}

export async function handleCaptainEvent(
  event: APIGatewayProxyEventV2,
  storeOverride?: CaptainStore
): Promise<APIGatewayProxyResultV2> {
  const startedMs = Date.now();
  const requestId = event.requestContext?.requestId || randomUUID();
  const method = event.requestContext?.http?.method ?? "GET";
  const path = event.rawPath ?? "/";
  const origin = event.headers?.origin;

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(origin), body: "" };
  }

  const store = storeOverride ?? getDefaultStore();
  const authMode = process.env.CAPTAIN_USER_POOL_ID ? "AWS_COGNITO_JWT" : "LOCAL_HMAC_SESSION";

  try {
    // 1. POST /api/captain/auth (demo | login | register)
    if (method === "POST" && (path === "/api/captain/auth" || path === "/captain/auth")) {
      const rawJson = JSON.parse(event.body ?? "{}");
      const req = CaptainAuthRequestSchema.safeParse(rawJson);
      if (!req.success) {
        return jsonResponse(
          400,
          { error: req.error.issues.map((i) => i.message).join("; "), requestId },
          origin
        );
      }

      let user: StoredUser | null = null;
      if (req.data.action === "demo") {
        user = (await store.getUserById(DEMO_CAPTAIN_ID)) ?? buildDemoUser();
        if (!(await store.getUserById(DEMO_CAPTAIN_ID))) {
          await store.putUser(user, false);
        }
      } else if (req.data.action === "login") {
        if (!req.data.email || !req.data.password) {
          return jsonResponse(400, { error: "Email and password required", requestId }, origin);
        }
        user = await store.getUserByEmail(req.data.email.toLowerCase());
        if (!user || !verifyPassword(req.data.password, user.passwordHash)) {
          return jsonResponse(401, { error: "Invalid email or password", requestId }, origin);
        }
      } else if (req.data.action === "register") {
        if (!req.data.email || !req.data.password || !req.data.name) {
          return jsonResponse(
            400,
            { error: "Name, email, and 6+ character password are required", requestId },
            origin
          );
        }
        const now = new Date().toISOString();
        const cid = `captain_${randomUUID().slice(0, 10)}`;
        const created: StoredUser = {
          profile: CaptainProfileSchema.parse({
            captainId: cid,
            name: req.data.name.trim(),
            email: req.data.email.trim().toLowerCase(),
            teamName: (req.data.teamName ?? `${req.data.name.trim().split(" ")[0]}'s XI`).slice(0, 80),
            homeGround: "pitampura",
            defaultSlotHour: 11,
            defaultOriginId: "du_north",
            squadSize: 12,
            bookedGrounds: ["pitampura", "ashok_vihar_mdcsc", "rohini_s14"],
            createdAtUtc: now,
            updatedAtUtc: now,
          }),
          passwordHash: hashPassword(req.data.password),
        };
        try {
          await store.putUser(created, true);
        } catch (err) {
          if (err instanceof Error && err.message === "EMAIL_EXISTS") {
            return jsonResponse(409, { error: "An account already exists for that email", requestId }, origin);
          }
          throw err;
        }
        user = created;
      }

      if (!user) {
        return jsonResponse(400, { error: "Unsupported auth action", requestId }, origin);
      }

      const token = issueToken(user.profile.captainId);
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "POST /captain/auth",
        snapshotId: null,
        cacheKey: user.profile.captainId,
        cacheStatus: "BYPASS",
        status: 200,
        handlerMs,
        uniqueEvidenceCount: null,
        recommendationState: req.data.action.toUpperCase(),
        reasonCodes: [],
      });
      return jsonResponse(
        200,
        CaptainAuthResponseSchema.parse({ token, captain: user.profile, authMode }),
        origin,
        { "x-overcast-request-id": requestId, "x-overcast-handler-ms": String(handlerMs) }
      );
    }

    // Verify bearer session for protected captain endpoints
    const captainId = verifyToken(extractToken(event));
    if (!captainId) {
      return jsonResponse(401, { error: "Captain session missing or expired", requestId }, origin);
    }

    const user = await store.getUserById(captainId);
    if (!user) {
      return jsonResponse(404, { error: "Captain profile not found", requestId }, origin);
    }

    // 2. GET /api/captain/profile
    if (method === "GET" && (path === "/api/captain/profile" || path === "/captain/profile")) {
      return jsonResponse(200, user.profile, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-handler-ms": String(Date.now() - startedMs),
      });
    }

    // 3. PUT /api/captain/profile
    if (method === "PUT" && (path === "/api/captain/profile" || path === "/captain/profile")) {
      const parsed = CaptainProfileUpdateSchema.safeParse(JSON.parse(event.body ?? "{}"));
      if (!parsed.success) {
        return jsonResponse(
          400,
          { error: parsed.error.issues.map((i) => i.message).join("; "), requestId },
          origin
        );
      }
      const patch: CaptainProfileUpdate = parsed.data;
      const updatedProfile = CaptainProfileSchema.parse({
        ...user.profile,
        ...patch,
        updatedAtUtc: new Date().toISOString(),
      });
      await store.putUser({ ...user, profile: updatedProfile }, false);
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "PUT /captain/profile",
        snapshotId: null,
        cacheKey: updatedProfile.captainId,
        cacheStatus: "BYPASS",
        status: 200,
        handlerMs,
        uniqueEvidenceCount: updatedProfile.bookedGrounds.length,
        recommendationState: updatedProfile.homeGround,
        reasonCodes: [],
      });
      return jsonResponse(200, updatedProfile, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    // 4. GET /api/captain/decisions
    if (method === "GET" && (path === "/api/captain/decisions" || path === "/captain/decisions")) {
      const decisions = await store.listDecisions(captainId);
      return jsonResponse(200, { decisions }, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-handler-ms": String(Date.now() - startedMs),
      });
    }

    // 5. POST /api/captain/decisions
    if (method === "POST" && (path === "/api/captain/decisions" || path === "/captain/decisions")) {
      const parsed = SaveDecisionInputSchema.safeParse(JSON.parse(event.body ?? "{}"));
      if (!parsed.success) {
        return jsonResponse(
          400,
          { error: parsed.error.issues.map((i) => i.message).join("; "), requestId },
          origin
        );
      }
      const record = SavedDecisionRecordSchema.parse({
        ...parsed.data,
        rsvps: parsed.data.rsvps ?? [],
        decisionId: `dec_${randomUUID().slice(0, 10)}`,
        captainId,
        createdAtIst: nowIstIso(),
      });
      await store.putDecision(record);
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "POST /captain/decisions",
        snapshotId: record.snapshotId,
        cacheKey: record.decisionId,
        cacheStatus: "BYPASS",
        status: 201,
        handlerMs,
        uniqueEvidenceCount: null,
        recommendationState: `${record.venueId}@${record.slotHour}`,
        reasonCodes: [],
      });
      return jsonResponse(201, record, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    // 5b. POST /api/captain/decisions/{decisionId}/rsvp
    if (
      method === "POST" &&
      (path.startsWith("/api/captain/decisions/") || path.startsWith("/captain/decisions/")) &&
      path.endsWith("/rsvp")
    ) {
      const parts = path.split("/").filter(Boolean);
      const decisionId = parts[parts.length - 2] ?? "";
      if (!/^[a-zA-Z0-9_-]+$/.test(decisionId)) {
        return jsonResponse(400, { error: "Invalid decisionId", requestId }, origin);
      }
      const parsedRsvp = RsvpSubmitSchema.safeParse(JSON.parse(event.body ?? "{}"));
      if (!parsedRsvp.success) {
        return jsonResponse(
          400,
          { error: parsedRsvp.error.issues.map((i) => i.message).join("; "), requestId },
          origin
        );
      }
      const decisions = await store.listDecisions(captainId);
      const target = decisions.find((d) => d.decisionId === decisionId);
      if (!target) {
        return jsonResponse(404, { error: "Saved decision not found", requestId }, origin);
      }
      const entry: SquadRsvp = {
        ...parsedRsvp.data,
        respondedAtIst: nowIstIso(),
      };
      const existingRsvps = target.rsvps ?? [];
      const nextRsvps = [
        entry,
        ...existingRsvps.filter((r) => r.playerId !== entry.playerId),
      ];
      const updated = SavedDecisionRecordSchema.parse({ ...target, rsvps: nextRsvps });
      await store.putDecision(updated);
      const handlerMs = Date.now() - startedMs;
      telemetry.record({
        timestampUtc: new Date().toISOString(),
        requestId,
        route: "POST /captain/rsvp",
        snapshotId: updated.snapshotId,
        cacheKey: `${updated.decisionId}:${entry.playerId}`,
        cacheStatus: "BYPASS",
        status: 200,
        handlerMs,
        uniqueEvidenceCount: nextRsvps.length,
        recommendationState: entry.status,
        reasonCodes: [],
      });
      return jsonResponse(200, updated, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-handler-ms": String(handlerMs),
      });
    }

    // 6. DELETE /api/captain/decisions/{decisionId}
    if (
      method === "DELETE" &&
      (path.startsWith("/api/captain/decisions/") || path.startsWith("/captain/decisions/"))
    ) {
      const decisionId = path.split("/").pop() ?? "";
      if (!/^[a-zA-Z0-9_-]+$/.test(decisionId)) {
        return jsonResponse(400, { error: "Invalid decisionId", requestId }, origin);
      }
      const removed = await store.deleteDecision(captainId, decisionId);
      if (!removed) {
        return jsonResponse(404, { error: "Saved decision not found", requestId }, origin);
      }
      return jsonResponse(200, { deleted: decisionId, requestId }, origin, {
        "x-overcast-request-id": requestId,
        "x-overcast-handler-ms": String(Date.now() - startedMs),
      });
    }

    return jsonResponse(404, { error: "Captain route not found", requestId }, origin);
  } catch (err) {
    return jsonResponse(
      500,
      { error: err instanceof Error ? err.message : "Captain handler error", requestId },
      origin
    );
  }
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> =>
  handleCaptainEvent(event);
