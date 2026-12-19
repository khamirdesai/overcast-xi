# Overcast XI — AI Tool Disclosure

In accordance with the WeMakeDevs × AWS Winter Hacks rules, all AI tools used during the event window (Dec 17–19, 2026) and their exact roles are disclosed below:

1. **Google Antigravity (Planning & Systems Engineering Agent)**
   - Designed and implemented the CPCB data pipeline (`pipeline/`), frozen Zod API contracts (`shared/`), isolated TypeScript Lambda handlers (`backend/src/resilience.ts`, `backend/src/swarmHandler.ts`, `backend/src/cedarGuard.ts` — Singleflight, Bulkhead, 3-state Circuit Breakers, Chaos injection, DynamoDB L2 SWR cache, SHA-256 audit ledger, SSM/KMS/Secrets/SQS/X-Ray swarm hub, fail-closed AWS Verified Permissions Cedar guard), 16-service AWS CDK stack (`infra/lib/overcast-xi-stack.ts`), zero-login `/judge` Live AWS Tour (`web/src/components/JudgeTourOverlay.tsx`), TypeScript test suites (`60/60` Vitest across 11 files), and live browser/AWS verification.
2. **OpenAI Codex CLI (`codex-cli 0.178.0`, model `gpt-6.3-astra`)**
   - Used for UI implementation and visual engineering across `web/` (`HomeView`, `ExploreView`, `SwarmDashboardView` animated 6-stage workflow DAG & exposure-shift chart, `Team & Voice` phone desk, `RulesView`, MapLibre 3D dispersion scenes, `Platform` control plane, `JevCopilot`), HyperFrames demo compositions, and the real-world MapLibre satellite + OpenStreetMap 3D buildings drone backdrop (`web/src/video/realWorldMapBackdrop.ts`), transparent Three.js volumetric weather shaders (`web/src/video/weather3DScene.ts`), and frosted-glass broadcast HUD (`web/src/video/broadcastTemplates.ts`).
3. **Anthropic Claude Code CLI (`claude -p --tools ""`)**
   - Used as an independent skeptical reviewer and spatial choreography advisor on sanitized text prompts (zero tools, zero credentials, zero file access). Surfaced the November-to-December exchangeability break, `08:00 IST` hour-boundary test case (implemented in `tests/test_pipeline.py`), and 3D map layer separation rules.

All final code, experimental runs, tests, AWS deployments, and Git commits were verified and authored locally by `Eartherai`.
