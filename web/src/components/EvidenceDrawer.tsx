import React from "react";
import type { EvaluationBundle } from "../api.js";
import type { Snapshot } from "@overcast-xi/shared";

interface Props {
  open: boolean;
  onClose: () => void;
  evaluation: EvaluationBundle | null;
  snapshot: Snapshot;
}

export const EvidenceDrawer: React.FC<Props> = ({
  open,
  onClose,
  evaluation,
  snapshot,
}) => {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const previous = document.activeElement as HTMLElement;
    dialog.showModal();
    return () => {
      dialog.close();
      previous?.focus();
    };
  }, [open]);

  const [day, set] = React.useState(0);
  if (!open) return null;
  const daily = evaluation?.decemberDailyComparison;
  const rows = (daily?.selectedCalibrated ?? []).map((r) => ({
    date: r.date,
    values: [
      r.unchangedRegretUgm3,
      daily!.strongestSimple.find((v) => v.date === r.date)?.regretUgm3 ?? NaN,
      r.regretUgm3,
    ],
  }));
  const colors = ["#F5F1E6", "#E39E3B", "#4EE1B2"],
    names = ["Unchanged", "Rule B", "Calibrated D"];
  const scores = rows.map((r) => r.values[2]).sort((a, b) => a - b);
  const mean = (i: number) =>
    (rows.reduce((sum, r) => sum + r.values[i], 0) / rows.length).toFixed(1);
  const max =
    Math.ceil(
      Math.max(1, ...rows.flatMap((r) => r.values).filter(Number.isFinite)) / 4,
    ) * 4;
  const x = (i: number) => 56 + (i * 712) / Math.max(1, rows.length - 1),
    y = (v: number) => 292 - (v * 272) / max;
  const current = rows[day] ?? rows[0];
  return (
    <dialog
      id="evidence"
      ref={ref}
      className="glass"
      aria-labelledby="title"
      onCancel={onClose}
    >
      <button style={{ float: "right" }} onClick={onClose}>
        Close
      </button>
      <small>DELHI · DECEMBER 2024 HOLDOUT</small>
      <h1 id="title">Paired daily regret</h1>
      <p>
        Regret is the PM2.5 difference from the best eligible choice in
        hindsight. Lower is better.
      </p>
      {evaluation && current ? (
        <>
          <div className="tiles">
            {[
              ["Mean regret", mean(2)],
              [
                "P90 regret",
                scores[Math.ceil(scores.length * 0.9) - 1].toFixed(1),
              ],
              [
                "Oct winner / Nov T",
                evaluation.octoberSelection.selectedMethod +
                  " / " +
                  (evaluation.novemberCalibration.thresholdT ?? "—"),
              ],
              ["2024 spatial test", "75.4%"],
            ].map(([label, value]) => (
              <section key={label}>
                {label}
                <b>{value}</b>
              </section>
            ))}
          </div>
          <p>{rows.length} mornings · µg/m³</p>
          <div className="chart">
            <svg
              viewBox="0 0 800 330"
              role="slider"
              tabIndex={0}
              aria-label="Explore daily regret"
              aria-valuemin={1}
              aria-valuemax={rows.length}
              aria-valuenow={day + 1}
              aria-valuetext={
                current.date +
                " " +
                names.map((n, i) => n + " " + current.values[i]).join(", ")
              }
              onKeyDown={(e) => {
                if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                  e.preventDefault();
                  set(
                    Math.min(
                      rows.length - 1,
                      Math.max(0, day + (e.key === "ArrowRight" ? 1 : -1)),
                    ),
                  );
                }
              }}
            >
              {[0, 1, 2, 3, 4].map((i) => (
                <g key={i} transform={"translate(0 " + y((max * i) / 4) + ")"}>
                  <line
                    x1="56"
                    x2="768"
                    stroke="ivory"
                    opacity={i ? 0.12 : 0.35}
                  />
                  <text x="45" textAnchor="end">
                    {(max * i) / 4}
                  </text>
                </g>
              ))}
              {rows.map(({ values, date }, i) => (
                <g key={date}>
                  <line
                    x1={x(i)}
                    x2={x(i)}
                    y1={y(Math.max(...values))}
                    y2={y(Math.min(...values))}
                    stroke="ivory"
                    opacity=".18"
                  />
                  {i % 7 === 0 && (
                    <text x={x(i)} y="317" textAnchor="middle">
                      {date.slice(-2)} Dec
                    </text>
                  )}
                </g>
              ))}
              {colors.map((color, j) => (
                <g key={color}>
                  <polyline
                    fill="none"
                    stroke={color}
                    strokeWidth={1.5 + j * 0.4}
                    strokeDasharray={j ? undefined : "4 3"}
                    points={rows
                      .map((r, i) => x(i) + "," + y(r.values[j]))
                      .join(" ")}
                  />
                  {rows.map((r, i) => (
                    <circle
                      key={i}
                      cx={x(i)}
                      cy={y(r.values[j])}
                      r={day === i ? 5 : 3}
                      fill={color}
                      stroke="#0A1922"
                    />
                  ))}
                </g>
              ))}
              {rows.map((_, i) => (
                <rect
                  key={i}
                  x={x(i) - 13.5}
                  width="27"
                  height="300"
                  fill="ivory"
                  opacity={day === i ? 0.1 : 0}
                  onPointerEnter={() => set(i)}
                  onClick={() => set(i)}
                />
              ))}
            </svg>
            <div className="tip" role="tooltip">
              {current.date}{" "}
              {names.map((name, i) => (
                <span key={name} style={{ color: colors[i] }}>
                  {name} {current.values[i].toFixed(1)}
                </span>
              ))}
            </div>
          </div>
          <table className="sr">
            <caption>Daily regret in µg/m³</caption>
            <thead>
              <tr>
                <th>Date</th>
                {names.map((n) => (
                  <th key={n}>{n}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date}>
                  <th>{r.date}</th>
                  {r.values.map((v, i) => (
                    <td key={i}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <h2>December comparison</h2>
          <div className="methods">
            {["unchanged", "B", "selected_calibrated_margin5"].map((key, i) => {
              const m = evaluation.decemberHoldout[key];
              return (
                <section key={key}>
                  <strong style={{ color: colors[i] }}>{names[i]}</strong>
                  <b>{mean(i)} mean</b>
                  {String(m?.switches ?? "—")} switches ·{" "}
                  {String(m?.harmfulSwitches ?? "—")} harmful
                </section>
              );
            })}
          </div>
          <p>
            Rule B uses the 21-day same-hour median. Calibrated D applies the
            November screen. The spatial test measures hour agreement between
            Wazirpur and Ashok Vihar. Monitor readings are proxies for ground
            conditions.
          </p>
        </>
      ) : (
        <p>Evaluation unavailable</p>
      )}
    </dialog>
  );
};
