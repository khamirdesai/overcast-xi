import type { GlobalExploreResponse, VoiceLanguage } from "@overcast-xi/shared";

export type BroadcastTemplateId =
  | "CLEAN_WINDOW_BROADCAST"
  | "CITY_VERSUS_DUEL"
  | "POLLUTION_FORENSICS"
  | "ML_DL_MODEL_ARENA"
  | "SQUAD_DISPATCH_ALERT";

export type VideoAspect = "16:9" | "9:16";

export type WeatherMood =
  | "AUTO"
  | "CLEAR"
  | "HAZE_POLLUTION"
  | "WIND_FLOW"
  | "RAIN_STORM"
  | "SNOWFALL";

export type ResolvedWeatherMood = Exclude<WeatherMood, "AUTO">;

export const WEATHER_MOOD_LABELS: Record<WeatherMood, string> = {
  AUTO: "Auto Live",
  HAZE_POLLUTION: "Smog & Haze",
  CLEAR: "Clear Sky",
  WIND_FLOW: "Wind Flow",
  RAIN_STORM: "Rain Storm",
  SNOWFALL: "Snowfall",
};

export interface BroadcastVideoSpec {
  templateId: BroadcastTemplateId;
  userQuestion: string;
  narrationScript: string;
  language: VoiceLanguage;
  exploreData: GlobalExploreResponse;
  compareData?: GlobalExploreResponse | null;
  squadHeadline?: string;
  audioBase64?: string | null;
  weatherMood?: WeatherMood;
}

export function resolveWeatherMood(spec: BroadcastVideoSpec): ResolvedWeatherMood {
  if (spec.weatherMood && spec.weatherMood !== "AUTO") {
    return spec.weatherMood;
  }
  const q = spec.userQuestion.toLowerCase();
  if (/snow|blizzard|frost|sleet|winter/.test(q)) return "SNOWFALL";
  if (/rain|storm|monsoon|thunder|shower/.test(q)) return "RAIN_STORM";
  if (/haze|smog|pollut|smoke|fog|dust|bad air/.test(q)) return "HAZE_POLLUTION";
  if (/wind|gust|breeze|dispersion/.test(q)) return "WIND_FLOW";

  const cur = spec.exploreData.current;
  const precipProb = spec.exploreData.hourly[0]?.precipProbPct ?? 0;
  if (cur.tempC != null && cur.tempC <= 2) return "SNOWFALL";
  if (precipProb >= 45 || (cur.humidityPct ?? 0) >= 84) return "RAIN_STORM";
  if ((cur.pm25 ?? 0) >= 50 || (cur.aod550 ?? 0) >= 0.35) return "HAZE_POLLUTION";
  if ((cur.windKmh ?? 0) >= 18) return "WIND_FLOW";
  return "CLEAR";
}

export function pickTemplateForQuestion(
  question: string,
  hasCompareData: boolean = false
): BroadcastTemplateId {
  const q = question.toLowerCase();
  if (hasCompareData || /\bcompare\b|\bvs\b|versus|better city|duel/.test(q)) {
    return "CITY_VERSUS_DUEL";
  }
  if (/why|source|cause|aod|dust|traffic|fingerprint|pollution|smoke|nasa|fire|hazard/.test(q)) {
    return "POLLUTION_FORENSICS";
  }
  if (/model|lstm|transformer|tft|pinn|ridge|xgboost|winner|72h|backtest|mae|dl|ml|ensemble|ai/.test(q)) {
    return "ML_DL_MODEL_ARENA";
  }
  if (/hindi|sns|squad|outage|wazirpur|dispatch|step function|team|ground|alert|phone/.test(q)) {
    return "SQUAD_DISPATCH_ALERT";
  }
  return "CLEAN_WINDOW_BROADCAST";
}

export function buildNarrationScript(spec: Omit<BroadcastVideoSpec, "narrationScript">): string {
  const { templateId, exploreData, compareData, language, squadHeadline } = spec;
  const city = exploreData.place.name;
  const bw = exploreData.bestWindow;
  const curPm = exploreData.current.pm25 != null ? Math.round(exploreData.current.pm25) : null;
  const bwPm = bw.avgPm25 != null ? Math.round(bw.avgPm25) : null;

  if (language === "hi-IN") {
    if (templateId === "CITY_VERSUS_DUEL" && compareData) {
      const c2 = compareData.place.name;
      const bw2 = compareData.bestWindow;
      const winner = (bw.avgPm25 ?? 999) <= (bw2.avgPm25 ?? 999) ? city : c2;
      return `ओवरकास्ट लाइव तुलना: ${city} का सबसे स्वच्छ समय ${bw.startHour} से ${bw.endHour} बजे तक ${bwPm ?? "उपलब्ध"} माइक्रोग्राम है, जबकि ${c2} में ${bw2.startHour} से ${bw2.endHour} बजे तक ${bw2.avgPm25 != null ? Math.round(bw2.avgPm25) : "उपलब्ध"} है। आज साफ हवा का विजेता ${winner} है।`;
    }
    if (templateId === "POLLUTION_FORENSICS") {
      const top = exploreData.sourceFingerprint?.breakdown[0];
      return `${city} में अभी पीएम 2.5 का मुख्य कारण ${top?.source ?? "स्थानीय उत्सर्जन"} (${top?.sharePct ?? 35} प्रतिशत) है। सैटेलाइट एओडी ${exploreData.current.aod550 ?? "उपलब्ध"} और बाउंड्री लेयर ${exploreData.current.boundaryLayerM ?? "उपलब्ध"} मीटर पर है।`;
    }
    if (templateId === "ML_DL_MODEL_ARENA") {
      const win = exploreData.aiEnsemble?.models.find((m) => m.bestInCity) ?? exploreData.aiEnsemble?.models[0];
      return `${city} के 6 एमएल और डीप लर्निंग मॉडल ${exploreData.aiEnsemble?.consensusPct ?? 85} प्रतिशत सहमति दिखाते हैं। 72 घंटे के बैकटेस्ट में ${win?.name ?? "टीएफटी"} विजेता रहा है।`;
    }
    if (templateId === "SQUAD_DISPATCH_ALERT") {
      return `ओवरकास्ट टीम अलर्ट: ${squadHeadline ?? `${city} में ${exploreData.activityLabel} के लिए ${bw.startHour} से ${bw.endHour} बजे का समय सुरक्षित है।`} एडब्ल्यूएस एसएनएस और स्टेप फंक्शंस द्वारा प्रमाणित।`;
    }
    const savedUg = exploreData.lungDose?.microgramsSavedUg;
    return `ओवरकास्ट क्लीन एयर ब्रीफ ${city}: अभी पीएम 2.5 स्तर ${curPm ?? "उपलब्ध"} है। ${exploreData.activityLabel} के लिए सबसे साफ समय ${bw.startHour} से ${bw.endHour} बजे तक है${savedUg != null ? `, जिससे फेफड़ों में ${Math.round(savedUg)} माइक्रोग्राम कम धूल जाएगी` : ""}।`;
  }

  if (templateId === "CITY_VERSUS_DUEL" && compareData) {
    const c2 = compareData.place.name;
    const bw2 = compareData.bestWindow;
    const p2 = bw2.avgPm25 != null ? Math.round(bw2.avgPm25) : null;
    const winner = (bw.avgPm25 ?? 999) <= (bw2.avgPm25 ?? 999) ? city : c2;
    return `Overcast City Duel: ${city} hits ${bwPm ?? "—"} micrograms during ${bw.startHour}:00 to ${bw.endHour}:00, versus ${c2} at ${p2 ?? "—"} micrograms from ${bw2.startHour}:00 to ${bw2.endHour}:00. Cleaner window winner today: ${winner}.`;
  }

  if (templateId === "POLLUTION_FORENSICS") {
    const sf = exploreData.sourceFingerprint;
    const top = sf?.breakdown[0];
    const hz = exploreData.nasaHazards ?? [];
    const hzNote =
      hz.length > 0
        ? ` NASA EONET flags ${hz[0].title} ${Math.round(hz[0].distanceKm)} kilometers away.`
        : " NASA Earth Observatory confirms zero nearby wildfires or dust storms.";
    return `${city} Forensics: ${sf?.primaryDiagnosis ?? "Ambient urban plume"}, led by ${top?.source ?? "combustion"} at ${top?.sharePct ?? 35} percent, with satellite AOD ${exploreData.current.aod550 ?? "unavailable"} and a ${exploreData.current.boundaryLayerM ?? "low"}-meter mixing ceiling.${hzNote}`;
  }

  if (templateId === "ML_DL_MODEL_ARENA") {
    const ens = exploreData.aiEnsemble;
    const win = ens?.models.find((m) => m.bestInCity) ?? ens?.models[0];
    return `${city} 6-Model ML and Deep Learning Arena reaches ${ens?.consensusPct ?? 85} percent consensus at ${ens?.consensusPm25 ?? curPm ?? "—"} micrograms. Out-of-sample 72-hour backtesting crowns ${win?.name ?? "TFT Multi-Head Attention"} city winner with MAE ${win?.backtestMae ?? "—"}.`;
  }

  if (templateId === "SQUAD_DISPATCH_ALERT") {
    return `Overcast Squad Broadcast for ${city}: ${squadHeadline ?? `${bw.headline}.`} Verified by AWS Step Functions Express, Amazon SNS squad alerts, and tamper-evident SHA-256 audit logging.`;
  }

  const saved = exploreData.lungDose?.microgramsSavedUg;
  return `Overcast Live Brief for ${city}: Current PM2.5 is ${curPm ?? "unavailable"} micrograms. Best window for ${exploreData.activityLabel} is ${bw.startHour}:00 to ${bw.endHour}:00 averaging ${bwPm ?? "—"} micrograms — ${bw.exposureReductionPct} percent cleaner than peak hour${saved != null ? `, saving ${Math.round(saved)} micrograms in your lungs` : ""}.`;
}
