import React from "react";
import type { EvaluationBundle } from "../api.js";
import type { Snapshot } from "@overcast-xi/shared";

interface Props {
  open: boolean;
  onClose: () => void;
  evaluation: EvaluationBundle | null;
  snapshot: Snapshot;
}

export const EvidenceDrawer: React.FC<Props> = ({ open, onClose, evaluation, snapshot }) => {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  if (!open) return null;

  const dec = evaluation?.decemberHoldout ?? {};
  const methods = [
    ["unchanged", "Unchanged (Pitampura 11:00)"],
    ["A", "Rule A (Persistence)"],
    ["B", "Rule B (21-day same-hour median)"],
    ["C", "Rule C (L + 21-day paired change)"],
    ["R", "Rule R (Ridge on causal lags)"],
    ["D_raw", "Model D (XGBoost q50, ungated)"],
    ["E_raw", "Model E (Spatial neighbor ablation)"],
    ["selected_calibrated_margin5", "Selected method + November screen"],
  ];

  return (
    <dialog ref={ref} onCancel={onClose}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="evidence-modal-title"
    >
      <div className="modal-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div>
            <div className="card-label">SEALED 2024 EVIDENCE & LIMITATIONS</div>
            <h2 id="evidence-modal-title" style={{ margin: 0, fontSize: "1.25rem" }}>
              Holdout Evaluation & Spatial Proxy Audit
            </h2>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        {evaluation ? (
          <div className="stats-grid">
            <div className="stat-tile">
              <div className="card-label">October selection</div>
              <div className="choice-value">{evaluation.octoberSelection.selectedMethod}</div>
              <div className="choice-detail">
                Strongest simple rule · {evaluation.octoberSelection.strongestSimpleRule}
              </div>
            </div>
            <div className="stat-tile">
              <div className="card-label">November calibration</div>
              <div className="choice-value">
                T = {evaluation.novemberCalibration.thresholdT ?? "—"} µg/m³
              </div>
              <div className="choice-detail">
                k = {evaluation.novemberCalibration.rankK} of {evaluation.novemberCalibration.nScorableNovDays}
                {" "}· Margin {evaluation.spec.practicalMargin} µg/m³
              </div>
            </div>
            <div className="stat-tile">
              <div className="card-label">December · Pitampura</div>
              <div className="choice-value">
                {String(evaluation.operationalMaskSummary?.scorablePitampuraOpenDays ?? "—")} scorable open days
              </div>
            </div>
            <div className="stat-tile">
              <div className="card-label">2024 spatial audit · Wazirpur and Ashok Vihar</div>
              <div className="choice-value">75.4% hour agreement</div>
              <div className="choice-detail">
                1.66 km apart · 338/366 triads · median difference 13.75 µg/m³ (p90 43.53)
              </div>
            </div>
          </div>
        ) : <p role="status">Evaluation unavailable</p>}

        <div className="card">
          <div className="card-label">December 2024 sealed holdout</div>
          <div tabIndex={0} role="region" aria-label="Holdout results" style={{ overflowX: "auto" }}>
            <table className="matrix-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Scorable</th>
                  <th>Switches (Harmful)</th>
                  <th>Mean Regret (µg/m³)</th>
                  <th>PM2.5 MAE (µg/m³)</th>
                </tr>
              </thead>
              <tbody>
                {methods.map(([key, label]) => {
                  const row = dec[key];
                  if (!row) return null;
                  return (
                    <tr key={key}>
                      <td>{label}</td>
                      <td className="mono">
                        {String(row.scorableDays)}/{String(row.expectedDays)}
                      </td>
                      <td className="mono">
                        {String(row.switches)} ({String(row.harmfulSwitches)})
                      </td>
                      <td className="mono">{String(row.meanRegretUgm3 ?? "—")}</td>
                      <td className="mono">{String(row.pm25MaeUgm3 ?? "—")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="choice-detail">
            Regret measures the gap from the best eligible option in hindsight.
            MAE measures absolute prediction error at the monitor.
            {evaluation?.novemberCalibration.thresholdT !== null &&
            evaluation?.novemberCalibration.thresholdT !== undefined
              ? ` Under November's severe smog screen (T = ${evaluation.novemberCalibration.thresholdT} µg/m³), calibrated ${evaluation.octoberSelection.selectedMethod} withheld switches in December (0 harmful switches), while Rule ${evaluation.octoberSelection.strongestSimpleRule} captured the morning dispersion drop with 2.63 µg/m³ mean regret.`
              : ""}
          </p>
        </div>

        <div className="card">
          <div className="card-label">SNAPSHOT METADATA & ATTRIBUTION</div>
          <div className="choice-detail mono">
            snapshotId={snapshot.snapshotId} | model={snapshot.modelVersion} | policy=
            {snapshot.policyVersion} | mapping={snapshot.mappingVersion} | specHash=
            {evaluation?.specHash.slice(0, 12) ?? "—"}
          </div>
          <p className="choice-detail" style={{ marginBottom: 0 }}>
            {snapshot.attribution}
          </p>
        </div>
      </div>
    </dialog>
  );
};
