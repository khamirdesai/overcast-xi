# Overcast XI — Demo Video Shot List (< 180s) & Builder Center Outline

**Target Duration:** `165 seconds` (strictly `< 180s`)  
**Demo Snapshot:** `2024-12-05` at `09:00 IST` (held-out Thursday replay, non-closure day)

## Timed Shot List

1. **`0–15s` — The Morning Decision**
   - *Screen:* Initial desktop view (`2024-12-05`, `REPLAY · ASSUMED ACCESS` badge, `Pitampura Sports Complex · 11:00 IST`).
   - *Narration:* "It's nine in Delhi. Our cricket team has one hour of nets inside a three-hour block. Should we switch grounds, switch hours, or stay put?"
2. **`15–30s` — Answer, Age & Distance**
   - *Screen:* Click `WHY?` drawer to show `Wazirpur, Delhi - DPCC` (`1.60 km`, `89.0 µg/m³`, `60 min` old, ended `08:00 IST`, `D` estimate `114.7 µg/m³`, 80% band `74.7–170.1`).
   - *Narration:* "Overcast XI checks straight-line distance and freshness first — Wazirpur reported at 8 AM, 60 minutes before our call, and recommends holding our 11 AM plan."
3. **`30–55s` — Two Grounds, One Monitor (+ Runner-Up Sensitivity)**
   - *Screen:* Tap `Wazirpur` on the map (both Pitampura `1.60 km` and Ashok Vihar MDCSC `1.78 km` pulse together). Then toggle `Check another station` to display `site_1420` (`Ashok Vihar`, `1.93 km`).
   - *Narration:* "Both Pitampura and Ashok Vihar rely on Wazirpur at 11 AM — moving grounds gives zero new evidence. Checking Ashok Vihar's runner-up station 150 meters farther away shifts the ranking, so Overcast XI flags sensitivity."
4. **`55–80s` — Constraints & AWS Lambda Trace**
   - *Screen:* Uncheck `allow` on Pitampura `12:00`, highlight `REQ` ID in the banner, and show the matching structured JSON log / Lambda trace in CloudWatch (or local handler log + `infra/template.yaml` IAM isolation).
   - *Narration:* "Removing an inaccessible slot calls our stateless Compare Lambda on AWS HTTP API — isolated by IAM so it can read snapshots but is explicitly denied from reading future outcomes."
5. **`80–106s` — Outage Simulation & Restore**
   - *Screen:* Click `Simulate Wazirpur outage` (danger banner + dashed links + `Rohini Sec 14` fallback), then click `Reset`.
   - *Narration:* "Simulating a Wazirpur outage removes every link and model estimate that depends on it; one tap restores the exact snapshot."
6. **`106–132s` — Honest Hindsight Reveal**
   - *Screen:* Click `Reveal later readings` (fetches `/api/reveal/delhi-2024-12-05-0900ist`). Show Pitampura `11:00` measured `85 µg/m³` vs `13:00` `58 µg/m³` and Rohini `13:00` `50 µg/m³`.
   - *Narration:* "Only on explicit reveal do we unlock measured afternoon readings: Wazirpur dropped from 85 to 58 by 1 PM, showing why conservative screening missed useful late-morning dispersion."
7. **`132–155s` — Sealed December Holdout & Spatial Audit**
   - *Screen:* Open `Evidence` dialog (`28/31` scorable December mornings, `T = 122.79 µg/m³`, `D` calibrated `66.3 µg/m³` vs post-hoc Rule `B` `2.6 µg/m³`, `Wazirpur → Ashok Vihar` `75.4%` hour agreement).
   - *Narration:* "Across 28 held-out December mornings, November's severe smog set a high threshold so calibrated ML stayed silent — while simple Rule B captured the morning drop. Full-year spatial checks show nearby stations still disagree 25% of the time on best hour."
8. **`155–165s` — Copyable Note & Closing**
   - *Screen:* Click `Copy practice note`, show `Plot view` fallback, and point to the date selector.
   - *Narration:* "Captains get one deterministic note with age, distance, and clear proxy limits — ready in under 30 seconds."

## 5-Slide Evidence Deck Outline
1. **The Question**: Changing hour vs changing ground at 09:00 IST in NW Delhi.
2. **One Monitor, Two Grounds**: Verified haversine crosswalk (`1.60 km`, `1.78 km`, `2.60 km`) & `site_1420` sensitivity.
3. **Architecture**: CloudFront OAC + HTTP API + IAM-separated Compare vs Reveal Lambdas (`< $0.50` / 1,000 visits).
4. **Sealed December Holdout**: Honest negative result (`T = 122.79 µg/m³`, `0` harmful switches, Rule `B` `2.6 µg/m³` regret) + `338/366` spatial proxy test.
5. **Integrity & Verification**: `5/5` Python DoD tests, `6/6` TypeScript engine/IAM tests, zero-WebGL fallback, live mobile & desktop checks.
