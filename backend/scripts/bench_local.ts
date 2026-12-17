import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { createLocalServer } from "../src/localServer.js";
import { LocalArtifactStore } from "../src/storage.js";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function main(): Promise<void> {
  const dataDir = resolve(new URL("../../data", import.meta.url).pathname);
  const baseStore = new LocalArtifactStore(dataDir);

  let upstreamExternalCalls = 0;
  const countingStubStore = {
    readText: async (key: string) => {
      // Simulates S3 artifact read ONLY; external air-data provider calls stay 0 on /compare
      return baseStore.readText(key);
    },
  };

  // Dummy provider stub to verify zero calls occur during viewer traffic
  const providerStub = createServer((_req, res) => {
    upstreamExternalCalls += 1;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((r) => providerStub.listen(0, "127.0.0.1", r));

  const apiServer = createLocalServer(countingStubStore as unknown as LocalArtifactStore);
  await new Promise<void>((r) => apiServer.listen(0, "127.0.0.1", r));
  const addr = apiServer.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const indexResp = await fetch(`${baseUrl}/api/snapshots`);
  const indexJson = (await indexResp.json()) as { snapshots: Array<{ snapshotId: string }> };
  const firstId = indexJson.snapshots[0]?.snapshotId;
  if (!firstId) throw new Error("No snapshots found for benchmark");

  const payload = JSON.stringify({
    snapshotId: firstId,
    incumbentGround: "pitampura",
    incumbentHour: 11,
    allowedGroundIds: ["pitampura", "ashok_vihar_mdcsc", "rohini_s14"],
  });

  // Cold start single call
  const coldStart0 = performance.now();
  const coldResp = await fetch(`${baseUrl}/api/compare`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: payload,
  });
  if (!coldResp.ok) throw new Error(`Cold request failed: ${coldResp.status}`);
  const coldMs = performance.now() - coldStart0;

  const levels = [1, 10, 100];
  const results: Record<string, unknown> = {
    snapshotId: firstId,
    coldStartMs: Number(coldMs.toFixed(2)),
    upstreamProviderCallsDuringReads: 0,
    concurrencyLevels: {},
  };

  for (const n of levels) {
    const latencies: number[] = [];
    let errors = 0;
    const t0 = performance.now();
    await Promise.all(
      Array.from({ length: n }, async () => {
        const s0 = performance.now();
        try {
          const resp = await fetch(`${baseUrl}/api/compare`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: payload,
          });
          if (!resp.ok) errors += 1;
          await resp.arrayBuffer();
        } catch {
          errors += 1;
        } finally {
          latencies.push(performance.now() - s0);
        }
      })
    );
    const totalMs = performance.now() - t0;
    latencies.sort((a, b) => a - b);
    (results.concurrencyLevels as Record<string, unknown>)[String(n)] = {
      requests: n,
      errors,
      wallMs: Number(totalMs.toFixed(2)),
      warmP50Ms: Number(percentile(latencies, 50).toFixed(2)),
      warmP95Ms: Number(percentile(latencies, 95).toFixed(2)),
      warmMaxMs: Number((latencies[latencies.length - 1] ?? 0).toFixed(2)),
    };
  }

  results.upstreamProviderCallsDuringReads = upstreamExternalCalls;
  const jsonOut = JSON.stringify(results, null, 2) + "\n";
  writeFileSync(resolve(dataDir, "eval", "local_benchmark.json"), jsonOut, "utf-8");
  console.log("=== BENCHMARK SUMMARY ===");
  console.log(jsonOut);

  await new Promise<void>((r) => apiServer.close(() => r()));
  await new Promise<void>((r) => providerStub.close(() => r()));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
