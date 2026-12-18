# Overcast XI — AI Tool Disclosure

In accordance with the WeMakeDevs × AWS Winter Hacks rules, all AI tools used during the event window (Dec 17–18, 2026) and their exact roles are disclosed below:

1. **Google Antigravity (Planning & Systems Engineering Agent)**
   - Designed and implemented the CPCB data pipeline (`pipeline/`), frozen Zod API contracts (`shared/`), isolated TypeScript Lambda handlers and core distributed systems resilience (`backend/src/resilience.ts` — Singleflight coalescing, Bulkhead semaphore, 3-state Circuit Breakers, Chaos injection, DynamoDB L2 SWR cache, and SHA-256 hash-chained audit ledger), AWS CDK stack (`infra/lib/overcast-xi-stack.ts`), Python/TypeScript test suites (`26/26` Vitest + pytest), and live browser/AWS verification.
2. **OpenAI Codex CLI (`codex-cli 0.178.0`, model `gpt-6.3-astra`)**
   - Used for UI implementation and visual engineering across `web/` (`HomeView`, `ExploreView`, `Team & Voice` phone desk, `RulesView`, MapLibre 3D air-quality dispersion scenes, `Platform` control plane, `JevCopilot`), HyperFrames demo compositions, and the real-world MapLibre satellite + OpenStreetMap 3D buildings drone backdrop (`web/src/video/realWorldMapBackdrop.ts`), transparent Three.js volumetric snowfall/rain/haze/wind weather shaders (`web/src/video/weather3DScene.ts`), and frosted-glass broadcast HUD (`web/src/video/broadcastTemplates.ts`).
3. **Anthropic Claude Code CLI (`claude -p --tools ""`)**
   - Used as an independent skeptical reviewer and spatial choreography advisor on sanitized text prompts (zero tools, zero credentials, zero file access). Surfaced the November-to-December exchangeability break, `08:00 IST` hour-boundary test case (implemented in `tests/test_pipeline.py`), and 3D map layer separation rules.

All final code, experimental runs, tests, AWS deployments, and Git commits were verified and authored locally by `Eartherai`.
