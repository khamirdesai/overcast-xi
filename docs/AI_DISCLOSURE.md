# Overcast XI — AI Tool Disclosure

In accordance with the WeMakeDevs × AWS Winter Hacks rules, all AI tools used during the event window (Dec 17–20, 2026) and their exact roles are disclosed below:

1. **Google Antigravity (Planning & Engineering Agent)**
   - Designed and implemented the data ingestion pipeline (`pipeline/`), causal baselines and XGBoost quantile training/evaluation scripts, frozen Zod API contracts (`shared/`), isolated TypeScript Lambda handlers (`backend/`), AWS CDK/CloudFormation templates (`infra/`), Python/TypeScript verification suites, and documentation.
2. **OpenAI Codex CLI (`codex-cli 0.178.0`, model `gpt-6.3-astra`)**
   - Invoked in isolated temporary directories containing ONLY `web/`, `DESIGN.md`, and `shared/src/contracts.ts` (zero credentials, AWS configs, or raw data) to implement the editorial daylight design system, `HomeView`, `LiveDemoView` (Captain Desk + interactive Player iPhone RSVP loop), `RulesView`, dynamic 3D PM2.5 towers & Daylight/Night map theme, animated road route & vehicle choreography, `CaptainDrawer`, `CoachDrawer`, `JudgeTourBar`, and `ModelArenaView`. Diffs were reviewed line-by-line and integrated manually.
3. **Anthropic Claude Code CLI (`2.1.349`, tool-free `claude -p --tools ""`)**
   - Used as an independent skeptical reviewer and spatial choreography advisor on sanitized text prompts (zero tools, zero credentials, zero file access). Surfaced the November-to-December exchangeability break, `08:00 IST` hour-boundary test case (implemented in `tests/test_pipeline.py`), and 3D map layer separation rules.

All final code, experimental runs, tests, and commits were verified and authored locally by `Eartherai`.
