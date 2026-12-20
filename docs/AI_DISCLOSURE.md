# Overcast XI — AI Tool Disclosure

In accordance with the WeMakeDevs × AWS Winter Hacks rules, all AI tools used during the event window (Dec 17–20, 2026) and their exact roles are disclosed below:

1. **Google Antigravity (Planning & Systems Engineering Agent)**
   - Designed and implemented the CPCB data pipeline (`pipeline/`), frozen Zod API contracts (`shared/`), isolated TypeScript Lambda handlers (`backend/src/resilience.ts`, `backend/src/swarmHandler.ts`, `backend/src/cedarGuard.ts`, `backend/src/netsDecision.ts`, `backend/src/netsHandler.ts` — `"Before You Leave"` shareable `/nets/{id}` practice card, Singleflight, Bulkhead, 3-state Circuit Breakers, gated Chaos injection, DynamoDB L2 SWR cache, SHA-256 audit ledger, SSM/KMS/Secrets/SQS/X-Ray swarm hub, fail-closed AWS Verified Permissions Cedar guard with 5 policies), 16-service AWS CDK stack (`infra/lib/overcast-xi-stack.ts`), zero-login `/judge` Captain hero & evidence drawer (`web/src/components/WinterPracticeCard.tsx`, `web/src/components/JudgeTourOverlay.tsx`), TypeScript test suites (`80/80` Vitest across `13` files), and live browser/AWS verification.
2. **OpenAI Codex CLI (`codex-cli 0.178.0`, model `gpt-6.3-astra`)**
   - Used for UI implementation, visual engineering, strategic alignment audits (`xhigh` reasoning), creative director video review, HyperFrames demo compositions, and the real-world MapLibre satellite + OpenStreetMap 3D buildings drone backdrop (`web/src/video/realWorldMapBackdrop.ts`), transparent Three.js volumetric weather shaders (`web/src/video/weather3DScene.ts`), and frosted-glass broadcast HUD (`web/src/video/broadcastTemplates.ts`).
3. **Anthropic Claude Code CLI (`claude -p --tools ""`)**
   - Used as an independent skeptical reviewer and spatial choreography advisor on sanitized text prompts (zero tools, zero credentials, zero file access). Surfaced the November-to-December exchangeability break, `08:00 IST` hour-boundary test case (implemented in `tests/test_pipeline.py`), and 3D map layer separation rules.

All final code, experimental runs, tests, AWS deployments, and Git commits were verified and authored locally by `Eartherai`.
