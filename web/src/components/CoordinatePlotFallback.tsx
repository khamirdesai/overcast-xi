import React from "react";
import type { CompareResponse, Snapshot } from "@overcast-xi/shared";

interface Props {
  hour: number;
  pulse: number;
  snapshot: Snapshot;
  compare: CompareResponse;
  selectedStationId: string | null;
  onSelectStation: (stationId: string) => void;
  onSelectVenue: (venueId: string) => void;
}

const CENTER_LAT = 28.702;
const CENTER_LON = 77.148;
const COS_LAT = Math.cos((CENTER_LAT * Math.PI) / 180);
const KM_PER_DEG_LAT = 111.195;
const KM_PER_DEG_LON = 111.195 * COS_LAT;

const WIDTH = 720;
const HEIGHT = 520;
const SCALE_PX_PER_KM = 62; // ~11.6 km x 8.4 km local NW Delhi frame

function project(lat: number, lon: number): { x: number; y: number } {
  const dxKm = (lon - CENTER_LON) * KM_PER_DEG_LON;
  const dyKm = (lat - CENTER_LAT) * KM_PER_DEG_LAT;
  return {
    x: WIDTH / 2 + dxKm * SCALE_PX_PER_KM,
    y: HEIGHT / 2 - dyKm * SCALE_PX_PER_KM,
  };
}

export const CoordinatePlotFallback: React.FC<Props> = ({
  pulse,
  hour,
  snapshot,
  compare,
  selectedStationId,
  onSelectStation,
  onSelectVenue,
}) => {
  const stationById = new Map(snapshot.stations.map((s) => [s.stationId, s]));
  const groundById = new Map(
    snapshot.eligibleGrounds.map((g) => [g.venueId, g]),
  );
  const obsByStation = new Map(
    snapshot.observations.map((o) => [o.stationId, o]),
  );

  // Only plot core NW Delhi stations inside or near the bounded frame
  const visibleStations = snapshot.stations.filter((s) =>
    ["site_1434", "site_1420", "site_1430", "site_125"].includes(s.stationId),
  );

  // Build 1 km grid lines centered on frame
  const gridX = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map(
    (km) => WIDTH / 2 + km * SCALE_PX_PER_KM,
  );
  const gridY = [-3, -2, -1, 0, 1, 2, 3].map(
    (km) => HEIGHT / 2 - km * SCALE_PX_PER_KM,
  );

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        background: "#0A1922",
      }}
    >
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="group"
        aria-label="North-up WGS84 coordinate plot of north-west Delhi DDA grounds and CPCB monitoring stations with straight-line measurement links"
        style={{ width: "100%", height: "100%", display: "block" }}
      >
        {/* Background */}
        <rect x={0} y={0} width={WIDTH} height={HEIGHT} fill="#0A1922" />

        {/* 1 km WGS84 local coordinate grid */}
        {gridX.map((x, idx) => (
          <line
            key={`gx-${idx}`}
            x1={x}
            y1={0}
            x2={x}
            y2={HEIGHT}
            stroke="rgba(245, 241, 230, 0.08)"
            strokeWidth={1}
          />
        ))}
        {gridY.map((y, idx) => (
          <line
            key={`gy-${idx}`}
            x1={0}
            y1={y}
            x2={WIDTH}
            y2={y}
            stroke="rgba(245, 241, 230, 0.08)"
            strokeWidth={1}
          />
        ))}

        {/* Straight-line measurement links */}
        {compare.links.map((link) => {
          const g = groundById.get(link.venueId);
          const s = stationById.get(link.stationId);
          if (!g || !s) return null;
          const pG = project(g.latitude, g.longitude);
          const pS = project(s.latitude, s.longitude);
          const midX = (pG.x + pS.x) / 2;
          const midY = (pG.y + pS.y) / 2;
          const isHighlighted =
            selectedStationId === link.stationId ||
            compare.action.stationId === link.stationId;
          const strokeColor = link.simulatedOffline
            ? "#eb6f75"
            : link.isAlternateReference
              ? "#e39e3b"
              : link.active && !link.stale
                ? "#4ee1b2"
                : "rgba(245, 241, 230, 0.55)";

          return (
            <g
              key={`${link.venueId}-${link.stationId}-${link.isAlternateReference}`}
            >
              <line
                x1={pG.x}
                y1={pG.y}
                x2={pS.x}
                y2={pS.y}
                stroke={strokeColor}
                strokeWidth={isHighlighted ? 2.5 : 1.75}
                strokeDasharray={
                  link.simulatedOffline ||
                  link.stale ||
                  link.isAlternateReference
                    ? "6 5"
                    : undefined
                }
              />
              {pulse > 0 &&
                !link.simulatedOffline &&
                link.stationId === "site_1434" &&
                !link.isAlternateReference &&
                ["pitampura", "ashok_vihar_mdcsc"].includes(link.venueId) && (
                  <line
                    key={pulse}
                    className="shared-pulse"
                    x1={pS.x}
                    y1={pS.y}
                    x2={pG.x}
                    y2={pG.y}
                  />
                )}
              <rect
                x={midX - 27}
                y={midY - 10}
                width={54}
                height={18}
                rx={4}
                fill="#0A1922"
                stroke="rgba(245, 241, 230, 0.25)"
              />
              <text
                x={midX}
                y={midY + 3}
                textAnchor="middle"
                fill={link.simulatedOffline ? "#f7a6aa" : "#f5f1e6"}
                fontSize={10.5}
                fontFamily="IBM Plex Mono, monospace"
              >
                {link.distanceKm.toFixed(2)} km
              </text>
            </g>
          );
        })}

        {/* CPCB monitoring stations (amber indexed squares) */}
        {visibleStations.map((st) => {
          const pos = project(st.latitude, st.longitude);
          const obs = obsByStation.get(st.stationId);
          const simOff = compare.links.some(
            (l) => l.stationId === st.stationId && l.simulatedOffline,
          );
          const isSelected = selectedStationId === st.stationId;
          const wazirpur = st.stationId === "site_1434";
          const shortName = st.stationName.split(",")[0];
          const valText = simOff
            ? "SIMULATED OFF"
            : obs?.valueUgm3 !== null && obs?.valueUgm3 !== undefined
              ? `${Math.round(obs.valueUgm3)} µg/m³`
              : "STALE";

          return (
            <g
              key={st.stationId}
              role="button"
              tabIndex={0}
              aria-pressed={isSelected}
              aria-label={`Station ${st.stationName}, ${valText}`}
              onClick={() => onSelectStation(st.stationId)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectStation(st.stationId);
                }
              }}
              style={{ cursor: "pointer" }}
            >
              <circle cx={pos.x} cy={pos.y} r={26} fill="transparent" />
              <rect
                x={pos.x - 8}
                y={pos.y - 8}
                width={16}
                height={16}
                fill={simOff ? "#eb6f75" : "#e39e3b"}
                strokeDasharray={simOff ? "4 2" : undefined}
                stroke={simOff ? "#ffc0c3" : isSelected ? "#4ee1b2" : "#0A1922"}
                strokeWidth={isSelected ? 2.5 : 1.5}
              />
              <text
                textAnchor="start"
                x={wazirpur ? pos.x - 4 : pos.x + 13}
                y={wazirpur ? pos.y - 25 : pos.y - 2}
                fill="#f8cc82"
                fontSize={12}
                fontWeight={700}
                fontFamily="Inter, sans-serif"
              >
                {shortName}
              </text>
              <text
                textAnchor="start"
                x={wazirpur ? pos.x - 4 : pos.x + 13}
                y={wazirpur ? pos.y - 11 : pos.y + 12}
                fill="#c2beb2"
                fontSize={10.5}
                fontFamily="IBM Plex Mono, monospace"
              >
                {valText}
              </text>
            </g>
          );
        })}

        {/* DDA sports grounds (original cricket-oval mint symbols) */}
        {snapshot.eligibleGrounds.map((g) => {
          const pos = project(g.latitude, g.longitude);
          const isChosen = compare.action.venueId === g.venueId;
          const shortLabel =
            g.venueId === "pitampura"
              ? "Pitampura"
              : g.venueId === "rohini_s14"
                ? "Rohini Sec 14"
                : "Ashok Vihar (MDCSC)";

          return (
            <g
              key={g.venueId}
              role="button"
              tabIndex={0}
              aria-label={`Ground ${g.name}`}
              onClick={() => onSelectVenue(g.venueId)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectVenue(g.venueId);
                }
              }}
              style={{ cursor: "pointer" }}
            >
              <circle cx={pos.x} cy={pos.y} r={26} fill="transparent" />
              {/* Outer oval + inner pitch rectangle */}
              <ellipse
                cx={pos.x}
                cy={pos.y}
                rx={12}
                ry={9}
                fill="#0f2d28"
                stroke={isChosen ? "#4ee1b2" : "#8df0d0"}
                strokeWidth={isChosen ? 2.8 : 1.8}
              />
              <rect
                x={pos.x - 1.5}
                y={pos.y - 4.5}
                width={3}
                height={9}
                fill="#4ee1b2"
                rx={1}
              />
              <text
                x={pos.x < 115 ? pos.x + 15 : pos.x - 15}
                y={pos.y + 3}
                textAnchor={pos.x < 115 ? "start" : "end"}
                fill="#f5f1e6"
                fontSize={12}
                fontWeight={isChosen ? 700 : 600}
                fontFamily="Inter, sans-serif"
              >
                {shortLabel}
              </text>
              <text
                x={pos.x < 115 ? pos.x + 15 : pos.x - 15}
                y={pos.y + 16}
                textAnchor={pos.x < 115 ? "start" : "end"}
                fill="#9ab5b0"
                fontSize={10}
                fontFamily="Inter, sans-serif"
              >
                {hour}:00 ·{" "}
                {compare.options
                  .find((o) => o.venueId === g.venueId && o.slotHour === hour)
                  ?.q50?.toFixed(0) ?? "—"}
              </text>
            </g>
          );
        })}

        {/* North arrow */}
        <g transform={`translate(${WIDTH - 48}, 36)`}>
          <circle
            cx={0}
            cy={0}
            r={18}
            fill="#132c31"
            stroke="rgba(245,241,230,0.3)"
          />
          <path d="M0 -11 L5 7 L0 3 L-5 7 Z" fill="#f5f1e6" />
          <text
            x={0}
            y={-14}
            textAnchor="middle"
            fill="#f5f1e6"
            fontSize={10}
            fontWeight={700}
            fontFamily="IBM Plex Mono, monospace"
          >
            N
          </text>
        </g>

        {/* 1 km scale bar */}
        <g transform={`translate(24, ${HEIGHT - 28})`}>
          <line
            x1={0}
            y1={0}
            x2={SCALE_PX_PER_KM}
            y2={0}
            stroke="#f5f1e6"
            strokeWidth={2.5}
          />
          <line x1={0} y1={-5} x2={0} y2={5} stroke="#f5f1e6" strokeWidth={2} />
          <line
            x1={SCALE_PX_PER_KM}
            y1={-5}
            x2={SCALE_PX_PER_KM}
            y2={5}
            stroke="#f5f1e6"
            strokeWidth={2}
          />
          <text
            x={SCALE_PX_PER_KM + 8}
            y={4}
            fill="#f5f1e6"
            fontSize={11}
            fontFamily="IBM Plex Mono, monospace"
          >
            1 km (WGS84 north-up, straight-line links)
          </text>
        </g>
      </svg>
      <div className="legend">
        <b>Oval · Ground</b> <em>Square · Monitor</em>{" "}
        {pulse > 0 ? "Pulse · Shared" : ""} <strong>Dashed red · Outage</strong>
      </div>
    </div>
  );
};
