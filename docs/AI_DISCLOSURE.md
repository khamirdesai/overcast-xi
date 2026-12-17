# Overcast XI — AI Tool Disclosure

In accordance with the WeMakeDevs × AWS Winter Hacks rules, all AI tools used during the event window (Dec 17–20, 2026) and their exact roles are disclosed below:

1. **Google Antigravity (Planning & Engineering Agent)**
   - Designed and implemented the data ingestion pipeline (`pipeline/`), causal baselines and XGBoost quantile training/evaluation scripts, frozen Zod API contracts (`shared/`), isolated TypeScript Lambda handlers (`backend/`), AWS CDK/CloudFormation templates (`infra/`), Python/TypeScript verification suites, and documentation.
2. **OpenAI Codex CLI (`codex-cli 0.178.0`, model `gpt-6.3-astra`)**
   - Invoked in an isolated temporary directory containing ONLY `web/` and `shared/src/contracts.ts` (zero credentials, AWS configs, or raw data) to craft the responsive layout, accessibility, dynamic 3D PM2.5 extruded station towers, animated road route & vehicle choreography, Morning Simulation playbar, `ModeStrip` Live/Replay switcher, `CaptainDrawer`, `CoachDrawer`, `JudgeTourBar`, synced dispersion sparkline, and `ModelArenaView`. Diffs were reviewed line-by-line and integrated manually.
3. **Anthropic Claude Code CLI (`2.1.349`, tool-free `claude -p --tools ""`)**
   - Used as an independent skeptical reviewer and spatial choreography advisor on sanitized text prompts (zero tools, zero credentials, zero file access). Surfaced the November-to-December exchangeability break, `08:00 IST` hour-boundary test case (implemented in `tests/test_pipeline.py`), and 3D map layer separation rules.

All final code, experimental runs, tests, and commits were verified and authored locally by `Eartherai`.
