# Overcast XI Design System

One visual language across the web application (`web/src/styles.css`), architectural daylight 3D map (`web/src/mapStyle.ts`), charts, and demo film.

## 1. Core Principles
1. **Editorial Daylight.** Warm sandstone paper (`#F7F5F0`), elevated crisp white sheets (`#FFFFFF`), soft ink (`#111614`), zero generic dark-neon clutter.
2. **One Accent: Pavilion Green (`#146C43`).** Pavilion Green marks primary calls to action, selected slots, driving routes, and verified checks. Semantic warmth/alert only: Terracotta (`#C2591A`) for shared/monitor warnings, Crimson (`#C81E3B`) for simulated outages and hard gate refusals.
3. **Truth Before Polish.** Live CAMS (`11 km` atmospheric model) and Historical Replay (`CPCB 2024`) wear visually distinct editorial chips (`#146C43` vs `#C2591A`) and never pretend monitor proxies equal pitch-level exposure.
4. **Visible At Once.** Above-the-fold clarity on both `1366×768` laptop and `360×800` phone, with calm transitions (`cubic-bezier(.2,.7,.2,1)`) respecting `prefers-reduced-motion`.

## 2. Palette
| Token | Hex | Role |
|---|---|---|
| `--bg` | `#F7F5F0` | Warm gallery sandstone page canvas |
| `--surface` | `#FFFFFF` | Primary elevated sheets & mobile cards |
| `--soft` | `#EFECE4` | Grouped panels, inputs, pills |
| `--line` | `#E3DFD5` | Subtle architectural hairlines |
| `--ink` | `#111614` | Primary headings & tabular numbers |
| `--sub` | `#4E5852` | Body & secondary metadata |
| `--mute` | `#76827B` | Hints, footnotes, axis ticks |
| `--green` | `#146C43` | Pavilion Green signature accent |
| `--green-soft` | `#E7F4ED` | Selected pills & verified chips |
| `--amber` | `#C2591A` | Terracotta semantic warning / CPCB monitor |
| `--amber-soft` | `#FDF0E6` | Replay badges & shared-monitor alerts |
| `--red` | `#C81E3B` | Outages, missing gates, failures |
| `--phone` | `#0B0E11` | Obsidian bezel for player smartphone preview |

## 3. Typography
- **Display Serif:** `Instrument Serif` (editorial headlines & hero question).
- **UI Sans:** `Figtree` (`400 / 500 / 600 / 700 / 800`, tabular numerals, tight tracking `-0.025em`).
- **Mono:** `JetBrains Mono` (`µg/m³`, `km`, `IST`, `requestId`, `specHash`).
