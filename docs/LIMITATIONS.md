# Overcast XI — Scope, Limitations & Methodological Notes

1. **Station Proxies Are Not Pitch-Level Air Measurements**
   - Nearest CPCB CAAQM monitors sit `1.60 km` to `2.60 km` (straight-line haversine, `R = 6,371 km`) from the three DDA complexes.
   - In the pre-declared spatial representativeness test (`site_1434` Wazirpur standing in for `site_1420` Ashok Vihar, `1.66 km` apart), the two monitors disagreed by a median of `13.75 µg/m³` (`p90 = 43.53 µg/m³`) across `338/366` matched 2024 triads and agreed on the preferred `11:00/12:00/13:00` hour `75.44%` of the time.

2. **No Medical Advice, Safety Claims, or Official AQI Translation**
   - Overcast XI compares relative proxy concentrations (`µg/m³`) across captain-approved slots. It never claims a slot is `"safe to play"`, never diagnoses respiratory risk, and never translates raw hourly PM2.5 into an official 24-hour AQI category.

3. **Dated DDA Practice Rules vs. Live Bookings**
   - The DDA venue rules (Pitampura `09:00–15:00` excl. Mon; Rohini Sec 14 `11:00–14:00` excl. Mon; Ashok Vihar MDCSC 3h block `09:00–16:00` excl. Wed) are dated public references and do not verify current bookings, closures, fees, or travel times. Live availability defaults to unconfirmed until the user checks `Confirm block access`.

4. **Honest Negative Result Under Winter Regime Shift**
   - Model `D` (pooled direct XGBoost quantiles) beat simple rules on October (`4.3` vs `9.4 µg/m³` mean regret, `90.2%` 80%-band coverage).
   - November's severe winter smog shifted residual scales upward, yielding a conservative rank-27 calibration allowance of `T = 122.79 µg/m³`. Under December drift (where 80% coverage fell to `58.0%`), calibrated `D` made `0/28` switches (`0` harmful, `27` missed useful switches, `66.3 µg/m³` mean regret). Meanwhile, post-hoc Rule `B` (21-day trailing same-hour median) achieved `2.6 µg/m³` mean regret (`28` switches, `1` harmful) despite `134.2 µg/m³` MAE. Per pre-registration, December was run once and never re-tuned.

5. **Historical Replay vs. Live Ingestion**
   - All verified comparisons in this release run in `REPLAY` mode against 2024 XKDR CPCB snapshots with simulated `60 min` (plus `0 min` / `120 min` sensitivity) publication delays. Upstream XKDR data already harmonized units to `µg/m³` and removed negative sentinels; independent QA boundary tests (`tests/test_pipeline.py`) verify our ingestion parser rejects bad units, negative values, conflicting duplicates, and `08:00` hour-boundary leakage.
   - Live mode requires an authorised OpenAQ v3 credential, active sensor-stream disambiguation (Ashok Vihar and Wazirpur list multiple historical feeds), and cross-provider distribution validation before running live model inference.
