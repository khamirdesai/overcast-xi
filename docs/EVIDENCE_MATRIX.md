# Overcast XI — Requirement-to-Evidence Matrix

> **Legacy note:** The initial pre-deploy checklist below targeted `ap-south-1` before the project's assigned Region (`ap-southeast-2`) was configured. Live production runs in `ap-southeast-2` via `infra/lib/overcast-xi-stack.ts` (16 AWS services, Amazon Verified Permissions policy store `GYFcYUWDui9diiBGP2696R`, `80/80` backend Vitest tests across `13` files).

## Definition of Done Integrity Checks

| # | Check | Expected | Observed & Verified Evidence | Status |
|---|---|---|---|---|
| 1 | Reproduce chosen hour & distance within `50 m` | Agree with independent haversine & raw row | `tests/test_pipeline.py::test_dod_1_independent_distance_and_raw_hour_reproduction` PASSED | **PASS** |
| 2 | Collapse shared monitor-hours; keep distinct hours separate | `pitampura@11` & `ashok_vihar_mdcsc@11` tie (`0` gain); `pitampura@12` distinct | `backend/tests/engine.test.ts` DoD #2 PASSED (`6` unique station-hours) | **PASS** |
| 3 | Remove slot & ground; never select forbidden option | Strict mask recalculation | `backend/tests/engine.test.ts` DoD #3 PASSED + live UI test | **PASS** |
| 4 | Exact `120m` vs `121m` age & `3.00` vs `3.01 km` distance gates | `120m`/`3.00km` allowed; `121m`/`3.01km` rejected | `backend/tests/engine.test.ts` DoD #4 PASSED | **PASS** |
| 5 | Simulate shared station loss & one-tap restore | Disables links & dependent estimates; reset restores exact response | `backend/tests/engine.test.ts` DoD #5 PASSED + live UI test | **PASS** |
| 6 | Future-outcome mutation invariance | `09:00` predictions unchanged when `>=08:00` & future truth mutated `+500` | `tests/test_pipeline.py` (`test_dod_6` + `test_dod_6b`) PASSED | **PASS** |
| 7 | QA edge cases (conflicts, bad units, negatives, midnight, spikes, future) | Exact rejections & UTC midnight mapping | `tests/test_pipeline.py::test_dod_7_qa_edge_cases` PASSED | **PASS** |
| 8 | Drop tile/source access; keep accessible list/plot usable | Coordinate plot & DOM table work offline/without WebGL | `CoordinatePlotFallback.tsx` + live `Plot view` browser test PASSED | **PASS** |
| 9 | Deployed negative IAM test, CloudWatch trace & independent device | Real AWS `SimulatePrincipalPolicy` & CloudFront HTTPS check | IaC `Deny` rules verified in `engine.test.ts`; **cloud deploy blocked on expired AWS creds** | **LOCAL PASS / AWS PENDING** |
| 10 | Independent arithmetic crosscheck (`<= 0.01 µg/m³`) + local benchmark | Exact regret reproduction + `0` upstream calls | `tests/test_pipeline.py::test_dod_10` PASSED; `local_benchmark.json` `0` upstream calls | **PASS** |

## Owner-Gated External Actions (Not Executed Automatically)
- Refresh AWS temporary sandbox credentials (`aws login`) and deploy `OvercastXiStack` to `ap-south-1`.
- Run `bash infra/scripts/verify_iam_isolation.sh OvercastXiStack` against the live stack and test signed-out HTTPS access on a physical Android device.
- Push repository to public GitHub (`Eartherai`), record `< 3 min` MP4 demo video, upload to YouTube (public/unlisted), and submit on WeMakeDevs once before `2026-12-20 21:30 IST`.
