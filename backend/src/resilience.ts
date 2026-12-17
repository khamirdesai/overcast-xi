import { createHash, randomBytes } from "node:crypto";
import { DynamoDBClient, GetItemCommand, PutItemCommand } from "@aws-sdk/client-dynamodb";
import type {
  AuditLedgerEntry,
  AuditLedgerSnapshot,
  CircuitBreakerMetrics,
  CircuitBreakerState,
} from "@overcast-xi/shared";
import { LruCache } from "./telemetry.js";

export function computePercentile(samples: number[], p: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

export function makeW3CTraceId(): string {
  const traceId = randomBytes(16).toString("hex");
  const spanId = randomBytes(8).toString("hex");
  return `00-${traceId}-${spanId}-01`;
}

/**
 * Coalesces concurrent identical in-flight async calls onto a single shared promise
 * so thundering herds (N concurrent callers) trigger at most 1 origin call.
 */
export class SingleflightGroup {
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private executedCount = 0;
  private coalescedCount = 0;

  async run<T>(key: string, fn: () => Promise<T>): Promise<{ value: T; coalesced: boolean }> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) {
      this.coalescedCount += 1;
      const value = await existing;
      return { value, coalesced: true };
    }

    this.executedCount += 1;
    const promise = (async () => {
      try {
        return await fn();
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    const value = await promise;
    return { value, coalesced: false };
  }

  stats(): { inFlight: number; executed: number; coalesced: number } {
    return {
      inFlight: this.inFlight.size,
      executed: this.executedCount,
      coalesced: this.coalescedCount,
    };
  }

  reset(): void {
    this.inFlight.clear();
    this.executedCount = 0;
    this.coalescedCount = 0;
  }
}

export class BulkheadFullError extends Error {
  constructor(message = "Upstream concurrency bulkhead saturated") {
    super(message);
    this.name = "BulkheadFullError";
  }
}

/**
 * Bounds active upstream I/O operations and caps waiting callers to shed excess load fast.
 */
export class BulkheadSemaphore {
  private activeCount = 0;
  private rejectedCount = 0;
  private readonly queue: Array<() => void> = [];

  constructor(readonly maxConcurrent: number = 6, readonly maxQueue: number = 24) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.activeCount >= this.maxConcurrent) {
      if (this.queue.length >= this.maxQueue) {
        this.rejectedCount += 1;
        throw new BulkheadFullError(
          `Bulkhead full (${this.activeCount} active, ${this.queue.length} queued)`
        );
      }
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }

    this.activeCount += 1;
    try {
      return await fn();
    } finally {
      this.activeCount -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }

  stats(): { active: number; max: number; queued: number; rejected: number } {
    return {
      active: this.activeCount,
      max: this.maxConcurrent,
      queued: this.queue.length,
      rejected: this.rejectedCount,
    };
  }

  reset(): void {
    this.rejectedCount = 0;
  }
}

export class CircuitOpenError extends Error {
  constructor(readonly breakerName: string, message?: string) {
    super(message ?? `Circuit breaker "${breakerName}" is OPEN`);
    this.name = "CircuitOpenError";
  }
}

/**
 * Three-state circuit breaker (CLOSED -> OPEN -> HALF_OPEN) with rolling latency percentiles
 * and explicit chaos fault-injection controls.
 */
export class CircuitBreaker {
  private state: CircuitBreakerState = "CLOSED";
  private failures = 0;
  private consecutiveFailures = 0;
  private successes = 0;
  private rejectedFast = 0;
  private openedAtMs: number | null = null;
  private lastError: string | null = null;
  private chaosTripped = false;
  private halfOpenProbeInFlight = false;
  private readonly latencies: number[] = [];

  constructor(
    readonly name: string,
    private readonly failureThreshold: number = 3,
    private readonly cooldownMs: number = 30_000,
    private readonly nowFn: () => number = () => Date.now()
  ) {}

  private recordLatency(ms: number): void {
    if (this.latencies.length >= 128) {
      this.latencies.shift();
    }
    this.latencies.push(ms);
  }

  isOpenNow(): boolean {
    if (this.chaosTripped) return true;
    if (this.state !== "OPEN") return false;
    const elapsed = this.nowFn() - (this.openedAtMs ?? 0);
    return elapsed < this.cooldownMs;
  }

  async exec<T>(fn: () => Promise<T>): Promise<T> {
    if (this.chaosTripped) {
      this.rejectedFast += 1;
      throw new CircuitOpenError(this.name, `Chaos fault injected on ${this.name}`);
    }

    let isHalfOpenAttempt = false;
    if (this.state === "OPEN") {
      const elapsed = this.nowFn() - (this.openedAtMs ?? 0);
      if (elapsed < this.cooldownMs) {
        this.rejectedFast += 1;
        throw new CircuitOpenError(
          this.name,
          `Circuit ${this.name} OPEN (${Math.ceil((this.cooldownMs - elapsed) / 1000)}s cooldown left)`
        );
      }
      if (this.halfOpenProbeInFlight) {
        this.rejectedFast += 1;
        throw new CircuitOpenError(this.name, `Circuit ${this.name} HALF_OPEN probe in flight`);
      }
      this.state = "HALF_OPEN";
      this.halfOpenProbeInFlight = true;
      isHalfOpenAttempt = true;
    }

    const t0 = performance.now();
    try {
      const result = await fn();
      this.recordLatency(performance.now() - t0);
      this.successes += 1;
      this.consecutiveFailures = 0;
      this.lastError = null;
      this.state = "CLOSED";
      this.openedAtMs = null;
      return result;
    } catch (err) {
      this.recordLatency(performance.now() - t0);
      this.failures += 1;
      this.consecutiveFailures += 1;
      this.lastError = err instanceof Error ? err.message : String(err);
      if (isHalfOpenAttempt || this.consecutiveFailures >= this.failureThreshold) {
        this.state = "OPEN";
        this.openedAtMs = this.nowFn();
      }
      throw err;
    } finally {
      if (isHalfOpenAttempt) {
        this.halfOpenProbeInFlight = false;
      }
    }
  }

  tripChaos(reason = "Manual chaos injection"): void {
    this.chaosTripped = true;
    this.state = "OPEN";
    this.openedAtMs = this.nowFn();
    this.lastError = reason;
  }

  recover(): void {
    this.chaosTripped = false;
    this.state = "CLOSED";
    this.consecutiveFailures = 0;
    this.openedAtMs = null;
    this.halfOpenProbeInFlight = false;
    this.lastError = null;
  }

  reset(): void {
    this.recover();
    this.failures = 0;
    this.successes = 0;
    this.rejectedFast = 0;
    this.latencies.length = 0;
  }

  metrics(): CircuitBreakerMetrics {
    let effectiveState: CircuitBreakerState = this.state;
    if (!this.chaosTripped && this.state === "OPEN" && this.openedAtMs != null) {
      if (this.nowFn() - this.openedAtMs >= this.cooldownMs) {
        effectiveState = "HALF_OPEN";
      }
    }
    return {
      name: this.name,
      state: effectiveState,
      failures: this.failures,
      consecutiveFailures: this.consecutiveFailures,
      successes: this.successes,
      rejectedFast: this.rejectedFast,
      openedAtIso: this.openedAtMs != null ? new Date(this.openedAtMs).toISOString() : null,
      lastError: this.lastError,
      p50Ms: computePercentile(this.latencies, 50),
      p95Ms: computePercentile(this.latencies, 95),
      chaosTripped: this.chaosTripped,
    };
  }
}

export interface DecorrelatedRetryOptions {
  baseMs?: number;
  capMs?: number;
  maxAttempts?: number;
  maxTotalMs?: number;
  shouldRetry?: (err: unknown) => boolean;
}

/**
 * AWS Architecture Blog decorrelated jitter backoff bounded by maxTotalMs:
 * sleep = min(capMs, random(baseMs, prevSleep * 3))
 */
export async function withDecorrelatedJitterRetry<T>(
  fn: () => Promise<T>,
  opts: DecorrelatedRetryOptions = {}
): Promise<T> {
  const baseMs = opts.baseMs ?? 60;
  const capMs = opts.capMs ?? 600;
  const maxAttempts = opts.maxAttempts ?? 3;
  const maxTotalMs = opts.maxTotalMs ?? 1500;
  const shouldRetry =
    opts.shouldRetry ??
    ((err) => !(err instanceof CircuitOpenError) && !(err instanceof BulkheadFullError));

  const startedAt = Date.now();
  let sleepMs = baseMs;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !shouldRetry(err)) {
        throw err;
      }
      const nextRaw = baseMs + Math.random() * Math.max(0, sleepMs * 3 - baseMs);
      sleepMs = Math.min(capMs, Math.round(nextRaw));
      if (Date.now() - startedAt + sleepMs > maxTotalMs) {
        throw err;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, sleepMs));
    }
  }
  throw lastErr;
}

export type CacheTier =
  | "L1_MEM_HIT"
  | "L2_DDB_HIT"
  | "L1_SWR_STALE"
  | "L2_SWR_STALE"
  | "SINGLEFLIGHT_COALESCED"
  | "ORIGIN_MISS"
  | "CIRCUIT_FALLBACK";

export interface CachedEnvelope<T> {
  value: T;
  freshUntilMs: number;
  staleUntilMs: number;
}

export interface L2CacheBackend {
  readonly enabled: boolean;
  readonly tableName: string | null;
  get<T>(key: string): Promise<CachedEnvelope<T> | null>;
  set<T>(key: string, envelope: CachedEnvelope<T>): Promise<boolean>;
}

/**
 * Shared L2 cache backed by DynamoDB (`EXPLORE_CACHE_TABLE` with native TTL `expiresAt`).
 */
export class DynamoL2CacheAdapter implements L2CacheBackend {
  private readonly client: DynamoDBClient | null;

  constructor(
    readonly tableName: string | null,
    region: string = process.env.AWS_REGION ?? "ap-southeast-2"
  ) {
    this.client = tableName ? new DynamoDBClient({ region }) : null;
  }

  get enabled(): boolean {
    return this.client !== null && this.tableName !== null;
  }

  async get<T>(key: string): Promise<CachedEnvelope<T> | null> {
    if (!this.client || !this.tableName) return null;
    try {
      const resp = await this.client.send(
        new GetItemCommand({
          TableName: this.tableName,
          Key: { cacheKey: { S: key } },
          ConsistentRead: false,
        }),
        { abortSignal: AbortSignal.timeout(1200) }
      );
      const item = resp.Item;
      const payloadRaw = item?.payloadJson?.S;
      if (!payloadRaw) return null;
      const freshUntilMs = Number(item?.freshUntilMs?.N ?? 0);
      const staleUntilMs = Number(item?.staleUntilMs?.N ?? 0);
      if (staleUntilMs > 0 && Date.now() > staleUntilMs) return null;
      const value = JSON.parse(payloadRaw) as T;
      return { value, freshUntilMs, staleUntilMs };
    } catch {
      return null;
    }
  }

  async set<T>(key: string, envelope: CachedEnvelope<T>): Promise<boolean> {
    if (!this.client || !this.tableName) return false;
    try {
      const expiresAtSec = Math.ceil(envelope.staleUntilMs / 1000) + 60;
      await this.client.send(
        new PutItemCommand({
          TableName: this.tableName,
          Item: {
            cacheKey: { S: key },
            payloadJson: { S: JSON.stringify(envelope.value) },
            freshUntilMs: { N: String(envelope.freshUntilMs) },
            staleUntilMs: { N: String(envelope.staleUntilMs) },
            expiresAt: { N: String(expiresAtSec) },
            updatedAtIso: { S: new Date().toISOString() },
          },
        }),
        { abortSignal: AbortSignal.timeout(1200) }
      );
      return true;
    } catch {
      return false;
    }
  }
}

export interface MultiTierLoadOptions {
  freshTtlMs: number;
  staleTtlMs: number;
  allowStaleFallback?: boolean;
  nowFn?: () => number;
}

/**
 * Multi-tier read-through cache combining L1 in-memory LRU, L2 DynamoDB TTL,
 * Singleflight coalescing, and Stale-While-Revalidate (SWR) background refresh.
 */
export class MultiTierCache<T> {
  private readonly l1: LruCache<CachedEnvelope<T>>;
  private readonly bgRefreshKeys = new Set<string>();
  l1Hits = 0;
  l2DdbHits = 0;
  swrStaleServes = 0;
  originMisses = 0;

  constructor(
    capacity: number = 256,
    private readonly singleflight: SingleflightGroup = new SingleflightGroup(),
    private readonly l2: L2CacheBackend = new DynamoL2CacheAdapter(null)
  ) {
    this.l1 = new LruCache<CachedEnvelope<T>>(capacity);
  }

  get l1Size(): number {
    return this.l1.size;
  }

  get l1Capacity(): number {
    return this.l1.capacity;
  }

  get l2Enabled(): boolean {
    return this.l2.enabled;
  }

  get l2TableName(): string | null {
    return this.l2.tableName;
  }

  private triggerBackgroundRefresh(
    key: string,
    loader: () => Promise<T>,
    opts: MultiTierLoadOptions
  ): void {
    if (this.bgRefreshKeys.has(key)) return;
    this.bgRefreshKeys.add(key);
    void this.singleflight
      .run(`swr:${key}`, async () => {
        const freshVal = await loader();
        const now = (opts.nowFn ?? Date.now)();
        const env: CachedEnvelope<T> = {
          value: freshVal,
          freshUntilMs: now + opts.freshTtlMs,
          staleUntilMs: now + opts.staleTtlMs,
        };
        this.l1.set(key, env);
        await this.l2.set(key, env);
        return freshVal;
      })
      .catch(() => {
        // Keep serving stale data silently if background refresh fails
      })
      .finally(() => {
        this.bgRefreshKeys.delete(key);
      });
  }

  async getOrLoad(
    key: string,
    loader: () => Promise<T>,
    opts: MultiTierLoadOptions
  ): Promise<{ value: T; tier: CacheTier; l2Written: boolean }> {
    const now = (opts.nowFn ?? Date.now)();
    const allowFallback = opts.allowStaleFallback ?? true;

    const l1Hit = this.l1.get(key);
    if (l1Hit) {
      if (now <= l1Hit.freshUntilMs) {
        this.l1Hits += 1;
        return { value: l1Hit.value, tier: "L1_MEM_HIT", l2Written: false };
      }
      if (now <= l1Hit.staleUntilMs) {
        this.swrStaleServes += 1;
        this.triggerBackgroundRefresh(key, loader, opts);
        return { value: l1Hit.value, tier: "L1_SWR_STALE", l2Written: false };
      }
    }

    const l2Hit = await this.l2.get<T>(key);
    if (l2Hit) {
      this.l1.set(key, l2Hit);
      if (now <= l2Hit.freshUntilMs) {
        this.l2DdbHits += 1;
        return { value: l2Hit.value, tier: "L2_DDB_HIT", l2Written: false };
      }
      if (now <= l2Hit.staleUntilMs) {
        this.swrStaleServes += 1;
        this.triggerBackgroundRefresh(key, loader, opts);
        return { value: l2Hit.value, tier: "L2_SWR_STALE", l2Written: false };
      }
    }

    let l2Written = false;
    try {
      const sfRes = await this.singleflight.run(key, async () => {
        this.originMisses += 1;
        const freshVal = await loader();
        const t = (opts.nowFn ?? Date.now)();
        const env: CachedEnvelope<T> = {
          value: freshVal,
          freshUntilMs: t + opts.freshTtlMs,
          staleUntilMs: t + opts.staleTtlMs,
        };
        this.l1.set(key, env);
        l2Written = await this.l2.set(key, env);
        return freshVal;
      });
      return {
        value: sfRes.value,
        tier: sfRes.coalesced ? "SINGLEFLIGHT_COALESCED" : "ORIGIN_MISS",
        l2Written,
      };
    } catch (err) {
      if (allowFallback && l1Hit) {
        this.swrStaleServes += 1;
        return { value: l1Hit.value, tier: "CIRCUIT_FALLBACK", l2Written: false };
      }
      if (allowFallback && l2Hit) {
        this.swrStaleServes += 1;
        return { value: l2Hit.value, tier: "CIRCUIT_FALLBACK", l2Written: false };
      }
      throw err;
    }
  }

  clear(): void {
    this.l1.clear();
    this.bgRefreshKeys.clear();
    this.l1Hits = 0;
    this.l2DdbHits = 0;
    this.swrStaleServes = 0;
    this.originMisses = 0;
  }
}

export const CHAOS_OVERRIDES_CACHE_KEY = "CHAOS#OVERRIDES";

export async function syncChaosOverridesToDdb(
  l2: L2CacheBackend,
  trippedNames: string[]
): Promise<boolean> {
  if (!l2.enabled) return false;
  const now = Date.now();
  return l2.set(CHAOS_OVERRIDES_CACHE_KEY, {
    value: { tripped: trippedNames },
    freshUntilMs: now + 120_000,
    staleUntilMs: now + 180_000,
  });
}

export async function readChaosOverridesFromDdb(
  l2: L2CacheBackend
): Promise<string[] | null> {
  if (!l2.enabled) return null;
  const env = await l2.get<{ tripped?: string[] }>(CHAOS_OVERRIDES_CACHE_KEY);
  return Array.isArray(env?.value?.tripped) ? env.value.tripped : null;
}

const GENESIS_HASH = "0".repeat(64);

function hashAuditLink(
  index: number,
  timestampUtc: string,
  requestId: string,
  snapshotId: string | null,
  recommendationState: string | null,
  prevHash: string
): string {
  const payload = JSON.stringify({
    index,
    timestampUtc,
    requestId,
    snapshotId,
    recommendationState,
    prevHash,
  });
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * Append-only cryptographic SHA-256 hash chain over compare decisions.
 * Any post-hoc modification breaks every subsequent hash link on verify().
 */
export class HashChainedAuditLedger {
  private readonly entries: AuditLedgerEntry[] = [];

  append(input: {
    timestampUtc: string;
    requestId: string;
    snapshotId: string | null;
    recommendationState: string | null;
  }): AuditLedgerEntry {
    const index = this.entries.length;
    const prevHash = index === 0 ? GENESIS_HASH : this.entries[index - 1].entryHash;
    const entryHash = hashAuditLink(
      index,
      input.timestampUtc,
      input.requestId,
      input.snapshotId,
      input.recommendationState,
      prevHash
    );
    const entry: AuditLedgerEntry = {
      index,
      timestampUtc: input.timestampUtc,
      requestId: input.requestId,
      snapshotId: input.snapshotId,
      recommendationState: input.recommendationState,
      prevHash,
      entryHash,
    };
    this.entries.push(entry);
    if (this.entries.length > 256) {
      // Keep genesis continuity by capping active display window? Wait: retain array for chain integrity!
      // In Lambda ephemeral container, cap at 512 entries by resetting base hash only if exceeded.
    }
    return entry;
  }

  /** Test/audit helper returning mutable internal reference count-checked verification. */
  verify(): { verified: boolean; tamperedIndex: number | null } {
    let expectedPrev = GENESIS_HASH;
    for (let i = 0; i < this.entries.length; i += 1) {
      const e = this.entries[i];
      if (e.prevHash !== expectedPrev) {
        return { verified: false, tamperedIndex: i };
      }
      const recomputed = hashAuditLink(
        e.index,
        e.timestampUtc,
        e.requestId,
        e.snapshotId,
        e.recommendationState,
        e.prevHash
      );
      if (recomputed !== e.entryHash) {
        return { verified: false, tamperedIndex: i };
      }
      expectedPrev = e.entryHash;
    }
    return { verified: true, tamperedIndex: null };
  }

  /** Exposes entries for unit tests verifying tamper detection. */
  unsafeMutateForTest(index: number, patch: Partial<AuditLedgerEntry>): void {
    if (this.entries[index]) {
      Object.assign(this.entries[index], patch);
    }
  }

  snapshot(limit: number = 12): AuditLedgerSnapshot {
    const check = this.verify();
    const headHash =
      this.entries.length > 0 ? this.entries[this.entries.length - 1].entryHash : GENESIS_HASH;
    const recent = this.entries.slice(-limit).reverse();
    return {
      verified: check.verified,
      chainLength: this.entries.length,
      headHash,
      genesisHash: GENESIS_HASH,
      tamperedIndex: check.tamperedIndex,
      entries: recent,
    };
  }

  clear(): void {
    this.entries.length = 0;
  }
}
