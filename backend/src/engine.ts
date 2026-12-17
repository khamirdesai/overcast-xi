import { createHash, randomUUID } from "node:crypto";
import {
  type CandidateForecast,
  type CompareRequest,
  CompareRequestSchema,
  type CompareResponse,
  type EligibleGround,
  type EvaluatedOption,
  type EvidenceLink,
  type ObservationRecord,
  type ReasonCode,
  type RecommendationState,
  type Snapshot,
} from "@overcast-xi/shared";

const VALID_SLOT_HOURS = [11, 12, 13] as const;

export class ValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

function buildCacheKey(req: CompareRequest, snapshot: Snapshot): string {
  const normalizedSlots: Record<string, number[]> = {};
  const groundIds = [...new Set(req.allowedGroundIds)].sort();
  for (const gid of groundIds) {
    const raw = req.allowedSlotsByVenue?.[gid] ?? [...VALID_SLOT_HOURS];
    normalizedSlots[gid] = [...new Set(raw)].sort((a, b) => a - b);
  }
  const canonical = JSON.stringify({
    snapshotId: snapshot.snapshotId,
    modelVersion: snapshot.modelVersion,
    policyVersion: snapshot.policyVersion,
    incumbentGround: req.incumbentGround,
    incumbentHour: req.incumbentHour,
    allowedGroundIds: groundIds,
    allowedSlotsByVenue: normalizedSlots,
    simulatedOfflineIds: [...new Set(req.simulatedOfflineIds ?? [])].sort(),
    checkAlternateReference: Boolean(req.checkAlternateReference),
    accessConfirmed: Boolean(req.accessConfirmed),
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 24);
}

function sortByTieBreaker(a: EvaluatedOption, b: EvaluatedOption): number {
  const ga = a.estimatedGainVsIncumbent ?? -Infinity;
  const gb = b.estimatedGainVsIncumbent ?? -Infinity;
  if (Math.abs(gb - ga) > 1e-9) {
    return gb - ga;
  }
  // Tie-breaker: same venue (CHANGE_TIME) before CHANGE_GROUND, then earliest start, then stable venueId
  const kindRank = (k: EvaluatedOption["changeKind"]) =>
    k === "INCUMBENT" ? 0 : k === "CHANGE_TIME" ? 1 : k === "CHANGE_GROUND" ? 2 : 3;
  const kr = kindRank(a.changeKind) - kindRank(b.changeKind);
  if (kr !== 0) return kr;
  if (a.slotHour !== b.slotHour) return a.slotHour - b.slotHour;
  return a.venueId.localeCompare(b.venueId);
}

export function evaluateComparison(
  snapshot: Snapshot,
  rawRequest: unknown,
  requestId: string = randomUUID()
): CompareResponse {
  const parsed = CompareRequestSchema.safeParse(rawRequest);
  if (!parsed.success) {
    throw new ValidationError(
      `Invalid compare request: ${parsed.error.issues.map((i) => i.message).join("; ")}`
    );
  }
  const req = parsed.data;

  const groundById = new Map<string, EligibleGround>();
  for (const g of snapshot.eligibleGrounds) {
    groundById.set(g.venueId, g);
  }

  if (!groundById.has(req.incumbentGround)) {
    throw new ValidationError(`Unknown incumbentGround: ${req.incumbentGround}`);
  }
  for (const gid of req.allowedGroundIds) {
    if (!groundById.has(gid)) {
      throw new ValidationError(`Unknown allowedGroundId: ${gid}`);
    }
  }

  const knownStationIds = new Set(snapshot.stations.map((s) => s.stationId));
  for (const sid of req.simulatedOfflineIds ?? []) {
    if (!knownStationIds.has(sid)) {
      throw new ValidationError(`Unknown simulatedOfflineId: ${sid}`);
    }
  }
  const offlineSet = new Set(req.simulatedOfflineIds ?? []);

  if (req.allowedSlotsByVenue) {
    for (const [vid, hours] of Object.entries(req.allowedSlotsByVenue)) {
      if (!groundById.has(vid)) {
        throw new ValidationError(`Unknown venue in allowedSlotsByVenue: ${vid}`);
      }
      for (const h of hours) {
        if (!VALID_SLOT_HOURS.includes(h as (typeof VALID_SLOT_HOURS)[number])) {
          throw new ValidationError(`Invalid slot hour ${h} for venue ${vid}`);
        }
      }
    }
  }

  const obsByStation = new Map<string, ObservationRecord>();
  for (const obs of snapshot.observations) {
    obsByStation.set(obs.stationId, obs);
  }

  const candByKey = new Map<string, CandidateForecast>();
  for (const c of snapshot.candidates) {
    candByKey.set(`${c.stationId}::${c.slotHour}`, c);
  }

  const allowedGroundSet = new Set(req.allowedGroundIds);
  const allowedSlotsFor = (venueId: string): Set<number> => {
    if (!allowedGroundSet.has(venueId)) return new Set();
    if (req.allowedSlotsByVenue && venueId in req.allowedSlotsByVenue) {
      return new Set(req.allowedSlotsByVenue[venueId]);
    }
    return new Set(VALID_SLOT_HOURS);
  };

  // Build matrix options across all grounds x [11, 12, 13]
  const options: EvaluatedOption[] = [];
  const stationOverrideByVenue = new Map<string, { stationId: string; stationName: string; distanceKm: number }>();

  const evalSinglePass = (overrideAshokWithRunnerUp: boolean): EvaluatedOption[] => {
    const out: EvaluatedOption[] = [];
    for (const ground of snapshot.eligibleGrounds) {
      let refStationId = ground.primaryStationId;
      let refStationName = ground.primaryStationName;
      let refDistanceKm = ground.primaryDistanceKm;
      if (
        overrideAshokWithRunnerUp &&
        ground.venueId === "ashok_vihar_mdcsc" &&
        ground.runnerUpStations.length > 0
      ) {
        refStationId = ground.runnerUpStations[0].stationId;
        refStationName = ground.runnerUpStations[0].stationName;
        refDistanceKm = ground.runnerUpStations[0].distanceKm;
      }
      if (!overrideAshokWithRunnerUp) {
        stationOverrideByVenue.set(ground.venueId, {
          stationId: refStationId,
          stationName: refStationName,
          distanceKm: refDistanceKm,
        });
      }

      const allowedSlots = allowedSlotsFor(ground.venueId);
      const obs = obsByStation.get(refStationId);
      const obsSimulatedOff = offlineSet.has(refStationId);
      const obsFresh =
        obs !== undefined &&
        obs.eligibleAsOfIssue &&
        obs.ageMin !== null &&
        obs.ageMin <= snapshot.freshnessGateMin &&
        obs.valueUgm3 !== null;
      const distOk = refDistanceKm <= snapshot.distanceGateKm;

      for (const slotHour of VALID_SLOT_HOURS) {
        const cand = candByKey.get(`${refStationId}::${slotHour}`);
        const isIncumbent =
          ground.venueId === req.incumbentGround && slotHour === req.incumbentHour;
        const changeKind: EvaluatedOption["changeKind"] = !allowedSlots.has(slotHour)
          ? "FORBIDDEN"
          : isIncumbent
          ? "INCUMBENT"
          : ground.venueId === req.incumbentGround
          ? "CHANGE_TIME"
          : slotHour === req.incumbentHour
          ? "CHANGE_GROUND"
          : "TWO_CHANGE";

        const depOffline =
          cand !== undefined &&
          cand.stationDependencies.some((dep) => offlineSet.has(dep));
        const reasonCodes: ReasonCode[] = [];
        if (!allowedSlots.has(slotHour)) reasonCodes.push("OUT_OF_WINDOW");
        if (!distOk) reasonCodes.push("DISTANCE_EXCEEDED");
        if (obsSimulatedOff || depOffline) reasonCodes.push("OUTAGE_SIMULATED");
        else if (!obsFresh) reasonCodes.push("STALE");
        if (!req.accessConfirmed) reasonCodes.push("ACCESS_UNCONFIRMED");

        const supported =
          distOk &&
          !obsSimulatedOff &&
          !depOffline &&
          obsFresh &&
          cand !== undefined &&
          cand.pointEstimate !== null &&
          cand.status !== "UNAVAILABLE";

        if (obsFresh && !obsSimulatedOff && !depOffline && (!cand || cand.pointEstimate === null)) {
          reasonCodes.push("INSUFFICIENT_HISTORY");
        }

        const state =
          obsSimulatedOff || depOffline
            ? "SIMULATED"
            : supported && cand
            ? cand.status
            : "UNAVAILABLE";

        const slotStart =
          cand?.slotStart ?? `${snapshot.dateIst}T${String(slotHour).padStart(2, "0")}:00:00+05:30`;
        const slotEnd =
          cand?.slotEnd ?? `${snapshot.dateIst}T${String(slotHour + 1).padStart(2, "0")}:00:00+05:30`;

        out.push({
          venueId: ground.venueId,
          venueName: ground.name,
          slotHour,
          slotStart,
          slotEnd,
          stationId: refStationId,
          stationName: refStationName,
          distanceKm: refDistanceKm,
          latestObsAgeMin: obsSimulatedOff ? null : obs?.ageMin ?? null,
          latestObsValueUgm3: obsSimulatedOff ? null : obs?.valueUgm3 ?? null,
          latestObsIntervalEnd: obsSimulatedOff ? null : obs?.intervalEnd ?? null,
          pointEstimate: supported && cand ? cand.pointEstimate : null,
          q10: supported && cand ? cand.q10 : null,
          q50: supported && cand ? cand.q50 : null,
          q90: supported && cand ? cand.q90 : null,
          baselineValue: supported && cand ? cand.baselineValue : null,
          changeKind,
          eligible: allowedSlots.has(slotHour),
          supported,
          state,
          reasonCodes: [...new Set(reasonCodes)],
          estimatedGainVsIncumbent: null,
          sharedMonitorWith: [],
        });
      }
    }

    // Annotate shared monitor-hours & gains vs incumbent
    const incumbentOpt = out.find(
      (o) => o.venueId === req.incumbentGround && o.slotHour === req.incumbentHour
    );
    const byStationHour = new Map<string, EvaluatedOption[]>();
    for (const o of out) {
      if (!o.eligible) continue;
      const key = `${o.stationId}::${o.slotHour}`;
      const list = byStationHour.get(key) ?? [];
      list.push(o);
      byStationHour.set(key, list);
    }

    for (const o of out) {
      const peers = byStationHour.get(`${o.stationId}::${o.slotHour}`) ?? [];
      if (peers.length > 1 && o.eligible) {
        o.sharedMonitorWith = peers.filter((p) => p.venueId !== o.venueId).map((p) => p.venueId);
        if (!o.reasonCodes.includes("SHARED_MONITOR")) {
          o.reasonCodes.push("SHARED_MONITOR");
        }
      }
      if (
        incumbentOpt &&
        incumbentOpt.eligible &&
        incumbentOpt.supported &&
        incumbentOpt.pointEstimate !== null &&
        o.eligible &&
        o.supported &&
        o.pointEstimate !== null
      ) {
        if (o.stationId === incumbentOpt.stationId && o.slotHour === incumbentOpt.slotHour) {
          o.estimatedGainVsIncumbent = 0;
        } else {
          o.estimatedGainVsIncumbent = Number(
            (incumbentOpt.pointEstimate - o.pointEstimate).toFixed(2)
          );
        }
      }
    }

    return out;
  };

  options.push(...evalSinglePass(false));
  const incumbentOpt = options.find(
    (o) => o.venueId === req.incumbentGround && o.slotHour === req.incumbentHour
  )!;

  // Build unique station-hours across eligible options
  const uniqueMap = new Map<string, { stationId: string; slotHour: number; venueIds: string[] }>();
  for (const o of options) {
    if (!o.eligible) continue;
    const key = `${o.stationId}::${o.slotHour}`;
    const entry = uniqueMap.get(key) ?? {
      stationId: o.stationId,
      slotHour: o.slotHour,
      venueIds: [],
    };
    entry.venueIds.push(o.venueId);
    uniqueMap.set(key, entry);
  }

  // Primary single-change challengers (CHANGE_TIME or CHANGE_GROUND), collapsed by unique (stationId, slotHour)
  const singleChangeSupported = options.filter(
    (o) =>
      o.eligible &&
      o.supported &&
      (o.changeKind === "CHANGE_TIME" || o.changeKind === "CHANGE_GROUND")
  );
  const distinctChallengers = singleChangeSupported.filter(
    (o) => !(o.stationId === incumbentOpt.stationId && o.slotHour === incumbentOpt.slotHour)
  );
  const sortedTime = singleChangeSupported
    .filter((o) => o.changeKind === "CHANGE_TIME")
    .sort(sortByTieBreaker);
  const sortedGround = singleChangeSupported
    .filter((o) => o.changeKind === "CHANGE_GROUND")
    .sort(sortByTieBreaker);

  const bestChangeTime = sortedTime[0] ?? null;
  const bestChangeGround = sortedGround[0] ?? null;
  const bestDistinct = [...distinctChallengers].sort(sortByTieBreaker)[0] ?? null;

  // Alternate reference check (Ashok Vihar runner-up site_1420 vs site_1434)
  let alternateReferenceSummary: CompareResponse["alternateReferenceSummary"] = null;
  const ashokGround = groundById.get("ashok_vihar_mdcsc");
  if (req.checkAlternateReference && ashokGround && ashokGround.runnerUpStations.length > 0) {
    const altRef = ashokGround.runnerUpStations[0];
    const altOptions = evalSinglePass(true);
    const altInc = altOptions.find(
      (o) => o.venueId === req.incumbentGround && o.slotHour === req.incumbentHour
    );
    const altDistinct = altOptions
      .filter(
        (o) =>
          o.eligible &&
          o.supported &&
          (o.changeKind === "CHANGE_TIME" || o.changeKind === "CHANGE_GROUND") &&
          altInc &&
          !(o.stationId === altInc.stationId && o.slotHour === altInc.slotHour)
      )
      .sort(sortByTieBreaker);
    const altBest = altDistinct[0] ?? null;
    const primaryBestId = bestDistinct ? `${bestDistinct.venueId}@${bestDistinct.slotHour}` : "none";
    const altBestId = altBest ? `${altBest.venueId}@${altBest.slotHour}` : "none";
    const flipsOrdering =
      primaryBestId !== altBestId ||
      (bestDistinct?.estimatedGainVsIncumbent ?? 0) *
        (altBest?.estimatedGainVsIncumbent ?? 0) <
        0;
    const primaryAshokOpt = options.find(
      (o) => o.venueId === "ashok_vihar_mdcsc" && o.slotHour === req.incumbentHour
    );
    const altAshokOpt = altOptions.find(
      (o) => o.venueId === "ashok_vihar_mdcsc" && o.slotHour === req.incumbentHour
    );
    alternateReferenceSummary = {
      checked: true,
      stationId: altRef.stationId,
      stationName: altRef.stationName,
      distanceKm: altRef.distanceKm,
      primaryEstimateUgm3: primaryAshokOpt?.pointEstimate ?? null,
      alternateEstimateUgm3: altAshokOpt?.pointEstimate ?? null,
      flipsOrdering,
      note: flipsOrdering
        ? `Alternate monitor ${altRef.stationName} (${altRef.distanceKm.toFixed(2)} km, within 0.25 km of primary) reverses/changes the top ordering (${primaryBestId} -> ${altBestId}). Confident switch suppressed.`
        : `Alternate monitor ${altRef.stationName} (${altRef.distanceKm.toFixed(2)} km) preserves the top ordering (${primaryBestId}).`,
    };
  }

  const defaultIntact =
    req.incumbentGround === "pitampura" &&
    req.incumbentHour === 11 &&
    offlineSet.size === 0 &&
    !req.checkAlternateReference &&
    snapshot.supportedIssue;

  let recommendationState: RecommendationState;
  let confidenceAllowed = defaultIntact;
  let actionOpt = incumbentOpt;
  let headline = "";
  let reasonSummary = "";
  const statusReasonCodes = new Set<ReasonCode>();
  if (!req.accessConfirmed) statusReasonCodes.add("ACCESS_UNCONFIRMED");
  if (offlineSet.size > 0) statusReasonCodes.add("OUTAGE_SIMULATED");

  // Check if Pitampura + Ashok Vihar share Wazirpur at the same hour
  for (const u of uniqueMap.values()) {
    if (u.venueIds.length > 1) {
      statusReasonCodes.add("SHARED_MONITOR");
    }
  }

  if (!incumbentOpt.eligible || !incumbentOpt.supported) {
    confidenceAllowed = false;
    recommendationState = "INSUFFICIENT_EVIDENCE";
    for (const rc of incumbentOpt.reasonCodes) statusReasonCodes.add(rc);
    if (!incumbentOpt.eligible) {
      headline = "Planned session is outside your allowed mask.";
      reasonSummary =
        "The selected incumbent ground or hour was excluded. Choose a valid plan within your confirmed practice window.";
    } else if (offlineSet.size > 0) {
      headline = "Simulated outage removes support for the current plan.";
      reasonSummary =
        "Removing the reference monitor disables estimates that depend on it. Restore the monitor or inspect another supported option.";
    } else {
      headline = "Insufficient current evidence for the current plan.";
      reasonSummary =
        "The reference monitor is stale (>120 min), beyond 3 km, or missing history. Recheck at the next hourly update.";
    }
  } else if (alternateReferenceSummary?.flipsOrdering) {
    confidenceAllowed = false;
    recommendationState = "UNSTABLE_REFERENCE_HOLD";
    statusReasonCodes.add("UNSTABLE_REFERENCE");
    headline = "Monitor sensitivity reverses the comparison — hold current plan.";
    reasonSummary = alternateReferenceSummary.note;
  } else if (!defaultIntact) {
    confidenceAllowed = false;
    recommendationState = "DESCRIPTIVE_ONLY";
    if (bestDistinct && (bestDistinct.estimatedGainVsIncumbent ?? 0) > 0) {
      actionOpt = incumbentOpt;
      headline = "Descriptive comparison only after interactive edits.";
      reasonSummary =
        `Confidence claims are suppressed outside the validated default policy. Best observed descriptive shift: ${bestDistinct.venueName} at ${bestDistinct.slotHour}:00 (${bestDistinct.estimatedGainVsIncumbent} µg/m³ lower estimate).`;
    } else {
      headline = "Descriptive comparison only — no lower proxy estimate found.";
      reasonSummary =
        "Confidence claims are suppressed outside the validated default policy; keeping current plan.";
    }
  } else if (
    distinctChallengers.length === 0 &&
    singleChangeSupported.some(
      (o) => o.stationId === incumbentOpt.stationId && o.slotHour === incumbentOpt.slotHour
    )
  ) {
    recommendationState = "TIE_SHARED_MONITOR";
    statusReasonCodes.add("SHARED_MONITOR");
    headline = "These two grounds share one monitor at this hour.";
    reasonSummary =
      `${incumbentOpt.stationName} supplies the same hourly reading for both complexes at ${incumbentOpt.slotHour}:00 IST. Pick by travel/access or compare a different hour.`;
  } else if (bestDistinct && bestDistinct.estimatedGainVsIncumbent !== null) {
    const requiredGain = snapshot.calibrationThresholdT + snapshot.practicalMarginUgm3;
    if (bestDistinct.estimatedGainVsIncumbent > requiredGain) {
      recommendationState = "SWITCH_RECOMMENDED";
      statusReasonCodes.add("CLEAR_GAIN");
      actionOpt = bestDistinct;
      headline =
        bestDistinct.changeKind === "CHANGE_TIME"
          ? `Shift to ${bestDistinct.slotHour}:00 IST at ${bestDistinct.venueName}.`
          : `Switch ground to ${bestDistinct.venueName} at ${bestDistinct.slotHour}:00 IST.`;
      reasonSummary =
        `Estimated ${bestDistinct.estimatedGainVsIncumbent.toFixed(1)} µg/m³ lower PM2.5 proxy than ${incumbentOpt.venueName} ${incumbentOpt.slotHour}:00, exceeding the calibrated screen (${snapshot.calibrationThresholdT.toFixed(1)} + ${snapshot.practicalMarginUgm3.toFixed(1)} µg/m³).`;
    } else {
      recommendationState = "NO_CLEAR_REASON";
      statusReasonCodes.add("NO_CLEAR_GAIN");
      actionOpt = incumbentOpt;
      headline = "No clear reason to change — keep current plan.";
      reasonSummary =
        `Largest estimated improvement is ${bestDistinct.estimatedGainVsIncumbent.toFixed(1)} µg/m³ (${bestDistinct.venueName} ${bestDistinct.slotHour}:00), below the calibrated ${requiredGain.toFixed(1)} µg/m³ bar.`;
    }
  } else {
    recommendationState = "INSUFFICIENT_EVIDENCE";
    statusReasonCodes.add("INSUFFICIENT_HISTORY");
    headline = "Insufficient current evidence to compare alternatives.";
    reasonSummary = "No eligible alternative monitor-hour survived freshness and distance gates.";
  }

  const affectedOptions = options
    .filter((o) => o.reasonCodes.includes("OUTAGE_SIMULATED"))
    .map((o) => `${o.venueId}@${o.slotHour}`);

  const links: EvidenceLink[] = snapshot.eligibleGrounds.map((ground) => {
    const obs = obsByStation.get(ground.primaryStationId);
    const simOff = offlineSet.has(ground.primaryStationId);
    const stale =
      !obs ||
      !obs.eligibleAsOfIssue ||
      obs.ageMin === null ||
      obs.ageMin > snapshot.freshnessGateMin;
    return {
      venueId: ground.venueId,
      stationId: ground.primaryStationId,
      distanceKm: ground.primaryDistanceKm,
      active: !simOff && !stale && ground.primaryDistanceKm <= snapshot.distanceGateKm,
      stale,
      simulatedOffline: simOff,
      isAlternateReference: false,
    };
  });

  if (req.checkAlternateReference && ashokGround && ashokGround.runnerUpStations.length > 0) {
    const alt = ashokGround.runnerUpStations[0];
    const obs = obsByStation.get(alt.stationId);
    const simOff = offlineSet.has(alt.stationId);
    const stale =
      !obs ||
      !obs.eligibleAsOfIssue ||
      obs.ageMin === null ||
      obs.ageMin > snapshot.freshnessGateMin;
    links.push({
      venueId: ashokGround.venueId,
      stationId: alt.stationId,
      distanceKm: alt.distanceKm,
      active: !simOff && !stale && alt.distanceKm <= snapshot.distanceGateKm,
      stale,
      simulatedOffline: simOff,
      isAlternateReference: true,
    });
  }

  const eligibility: CompareResponse["eligibility"] = !incumbentOpt.eligible || !incumbentOpt.supported
    ? "UNSUPPORTED"
    : offlineSet.size > 0 || options.some((o) => o.eligible && !o.supported)
    ? "DEGRADED"
    : "ELIGIBLE";

  const ageLabel =
    actionOpt.latestObsAgeMin !== null ? `${Math.round(actionOpt.latestObsAgeMin)} min old` : "age unavailable";
  const accessLabel = req.accessConfirmed
    ? "user-confirmed practice window"
    : "assumed practice window (confirm DDA block & closures manually)";
  const shareNote = [
    `Overcast XI [${snapshot.validationMode}] ${snapshot.dateIst} at 09:00 IST`,
    `Decision: ${actionOpt.venueName} at ${String(actionOpt.slotHour).padStart(2, "0")}:00-${String(actionOpt.slotHour + 1).padStart(2, "0")}:00 IST (${headline})`,
    `Reference monitor: ${actionOpt.stationName} (${actionOpt.distanceKm.toFixed(2)} km straight-line, ${ageLabel}, latest ${actionOpt.latestObsValueUgm3 !== null ? actionOpt.latestObsValueUgm3.toFixed(1) + " µg/m³" : "unavailable"})`,
    `Access: ${accessLabel}.`,
    `Limitation: Station proxy only — does not measure pitch-level air, book nets, or establish medical safety. Next recheck: 10:00 IST.`,
    `Source: ${snapshot.attribution}`,
  ].join(" | ");

  return {
    requestId,
    clientRequestId: req.clientRequestId ?? null,
    snapshotId: snapshot.snapshotId,
    cacheKey: buildCacheKey(req, snapshot),
    mode: snapshot.validationMode,
    eligibility,
    confidenceAllowed,
    recommendationState,
    headline,
    reasonSummary,
    action: {
      venueId: actionOpt.venueId,
      venueName: actionOpt.venueName,
      slotHour: actionOpt.slotHour,
      slotStart: actionOpt.slotStart,
      slotEnd: actionOpt.slotEnd,
      stationId: actionOpt.stationId,
      stationName: actionOpt.stationName,
    },
    bestChangeTime,
    bestChangeGround,
    estimatedGain: bestDistinct?.estimatedGainVsIncumbent ?? null,
    calibrationThresholdT: snapshot.calibrationThresholdT,
    practicalMarginUgm3: snapshot.practicalMarginUgm3,
    statusReasonCodes: [...statusReasonCodes],
    uniqueStationHours: [...uniqueMap.values()],
    affectedOptions,
    options,
    links,
    alternateReferenceSummary,
    attribution: snapshot.attribution,
    shareNote,
  };
}
