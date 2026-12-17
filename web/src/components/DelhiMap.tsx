import {useMemo} from 'react'
import {Play,Pause,Navigation,Volume2} from 'lucide-react'
import {type Planner,weatherText} from '../usePlanner'
import {type RevealResponse} from '@overcast-xi/shared'
import {synthesizeVoice} from '../api'
import {buildStationTowerGeoJson,LANDMARK_LABELS} from '../data/delhiLandmarks'
import {addScene,along,buildGlobalAtmosphereGeoJson,empty,interpolate,light,traffic,windParticles} from './scene'
import {getLandmarksForPlace,type GlobalPlaceLandmark} from '../data/globalLandmarks'
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Compass, Layers, Radio } from "lucide-react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { CompareResponse, GeoPlace, GlobalExploreResponse, Snapshot } from "@overcast-xi/shared";
import { createOvercastMapStyle } from "../mapStyle.js";
import { CoordinatePlotFallback } from "./CoordinatePlotFallback.js";
import { shortGroundName } from "./PlannerSidebar.js";

const CORE_MONITOR_IDS = ["site_1434", "site_1420", "site_1430", "site_125"] as const;
const NW_DELHI_CENTER: [number, number] = [77.149, 28.698];
export type MapMode = "3D" | "2D" | "Plot";

interface Props {
  planner:Planner;reveal:RevealResponse|null;onReveal:()=>void;
  snapshot: Snapshot;
  compare: CompareResponse;
  activeHour: number;
  mapMode: MapMode;
  traceTie: boolean;
  reducedMotion: boolean;
  selectedPlace?: GeoPlace;
  exploreData?: GlobalExploreResponse | null;
  focusLandmark?: { name: string; lat: number; lon: number } | null;
  onChangeMode: (mode: MapMode) => void;
  onSelectHour: (hr: number) => void;
  onSelectGround: (venueId: string) => void;
}

function buildLinksGeoJson(
  snapshot: Snapshot,
  compare: CompareResponse
): GeoJSON.FeatureCollection {
  const groundById = new Map(snapshot.eligibleGrounds.map((g) => [g.venueId, g]));
  const stationById = new Map(snapshot.stations.map((s) => [s.stationId, s]));
  const features: GeoJSON.Feature[] = [];

  for (const link of compare.links) {
    const g = groundById.get(link.venueId);
    const s = stationById.get(link.stationId);
    if (!g || !s) continue;
    features.push({
      type: "Feature",
      properties: {
        id: `${link.venueId}-${link.stationId}`,
        label: `${link.distanceKm.toFixed(2)} km`,
        active: link.active && !link.stale,
        shared:
          link.stationId === "site_1434" &&
          (link.venueId === "pitampura" || link.venueId === "ashok_vihar_mdcsc"),
        simulatedOffline: link.simulatedOffline,
        isAlternate: link.isAlternateReference,
      },
      geometry: {
        type: "LineString",
        coordinates: [
          [g.longitude, g.latitude],
          [s.longitude, s.latitude],
        ],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

function buildLinkMidpointsGeoJson(
  snapshot: Snapshot,
  compare: CompareResponse
): GeoJSON.FeatureCollection {
  const groundById = new Map(snapshot.eligibleGrounds.map((g) => [g.venueId, g]));
  const stationById = new Map(snapshot.stations.map((s) => [s.stationId, s]));
  const features: GeoJSON.Feature[] = [];
  for (const link of compare.links) {
    const g = groundById.get(link.venueId);
    const s = stationById.get(link.stationId);
    if (!g || !s) continue;
    features.push({
      type: "Feature",
      properties: {
        label: `${link.distanceKm.toFixed(2)} km`,
        simulatedOffline: link.simulatedOffline,
        isAlternate: link.isAlternateReference,
      },
      geometry: {
        type: "Point",
        coordinates: [(g.longitude + s.longitude) / 2, (g.latitude + s.latitude) / 2],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

const codes:Record<string,string>={site_1434:'WZP',site_1430:'RHN',site_1420:'AVH',site_125:'PJB',pitampura:'PIT',ashok_vihar_mdcsc:'MDCSC',rohini_s14:'RHN'}

const FLYOVER_WAYPOINTS=[
 {title:'1. DU North Campus Origin',center:[77.2115,28.6882] as [number,number],zoom:13.4,pitch:54,bearing:-25,note:'Squad departure hub heading northwest along Ring Road toward DDA grounds.'},
 {title:'2. Pitampura 235m TV Tower',center:[77.14935,28.697242] as [number,number],zoom:14.1,pitch:60,bearing:28,note:'Incumbent ground at 11:00 IST — linked 1.60 km northeast to Wazirpur monitor.'},
 {title:'3. Wazirpur CPCB Hub (site_1434)',center:[77.165453,28.699793] as [number,number],zoom:14.0,pitch:58,bearing:85,note:'Shared single reference station proving why Pitampura and Ashok Vihar tie.'},
 {title:'4. Rohini Sec 14 Corridor',center:[77.1295,28.710689] as [number,number],zoom:13.8,pitch:56,bearing:135,note:'Independent station site_1430 checked against the 127.8 µg/m³ conformal gate.'},
] as const;

function MorningChart({points,hour}:{points:{stationId:string,hourIst:number,value:number|null}[],hour:number}){
 const series=['site_1434','site_1430'].map(id=>Array.from({length:9},(_,i)=>points.find(p=>p.stationId===id&&p.hourIst===i+6)?.value))
 const values=series.flat().filter((v):v is number=>v!=null)
 const low=Math.min(...values),range=Math.max(1,Math.max(...values)-low)
 return <div className="morning">
 <div>06:00 <span>Wazirpur</span><span>Rohini</span>14:00 IST</div>
 {values.length?<svg viewBox="0 0 400 38" preserveAspectRatio="none" role="img" aria-label="Hourly PM2.5 from 06:00 to 14:00 IST">
 {series.map((row,j)=><path key={j} fill="none" stroke={j?'#146C43':'#C2591A'} strokeWidth="2" d={row.map((v,i)=>v==null?'':(row[i-1]==null?'M':'L')+(i*50)+' '+(34-30*(v-low)/range)).join(' ')}/>)}
 <path stroke="#111614" d={'M'+(hour-6)*50+' 0v38'}/></svg>:<small>Hourly data unavailable until loaded or revealed</small>}
 </div>
}
export const DelhiMap: React.FC<Props> = ({
  snapshot,
  compare:replay,planner,reveal,onReveal,
  activeHour,
  mapMode,
  traceTie,
  reducedMotion,
  selectedPlace,
  exploreData,
  focusLandmark,
  onChangeMode,
  onSelectHour,
  onSelectGround,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [flyoverIdx, setFlyoverIdx] = useState<number>(-1);
  const [voiceNarration, setVoiceNarration] = useState<boolean>(false);
  const flyAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeGeoPlace = exploreData?.place ?? selectedPlace;
  const isOutsideDelhi = Boolean(
    activeGeoPlace &&
      (Math.abs(activeGeoPlace.latitude - 28.698) > 0.25 ||
        Math.abs(activeGeoPlace.longitude - 77.149) > 0.25)
  );
  const [worldScope, setWorldScope] = useState<"global" | "delhi">(() =>
    isOutsideDelhi ? "global" : "delhi"
  );
  const [show3DBuildings, setShow3DBuildings] = useState<boolean>(true);
  const [showAirPlume, setShowAirPlume] = useState<boolean>(true);
  const [showWindStreams, setShowWindStreams] = useState<boolean>(true);
  const [activeLandmarkId, setActiveLandmarkId] = useState<string | null>(null);
  const [globalSimHour, setGlobalSimHour] = useState<number>(() => new Date().getHours());
  const [globalPlaying, setGlobalPlaying] = useState<boolean>(false);
  const globalBadgeLabelRef = useRef<HTMLSpanElement | null>(null);
  const landmarkChipRefs = useRef<Array<{ lm: GlobalPlaceLandmark; el: HTMLButtonElement }>>([]);
  const globalLandmarks = useMemo<GlobalPlaceLandmark[]>(
    () => (activeGeoPlace ? getLandmarksForPlace(activeGeoPlace) : []),
    [activeGeoPlace?.name, activeGeoPlace?.latitude, activeGeoPlace?.longitude]
  );
  const windDegRef = useRef<number>(295);
  const windCenterRef = useRef<[number, number]>(NW_DELHI_CENTER);
  const globalMarkerRef = useRef<maplibregl.Marker | null>(null);
  const landmarkMarkersRef = useRef<maplibregl.Marker[]>([]);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const tileErrorsRef = useRef<number[]>([]);

  const [selectedStationId, setSelectedStationId] = useState<string | null>("site_1434");
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [pulseCount, setPulseCount] = useState<number>(0);

 const [narrowMobile,narrow]=useState(window.innerWidth<=520)
 useEffect(()=>{
 const resize=()=>narrow(window.innerWidth<=520)
 window.addEventListener('resize',resize)
 return()=>window.removeEventListener('resize',resize)
 },[])
 const [mapTheme,setMapTheme]=useState<"day"|"night">("day")
 const day=mapTheme==="day"
 const [ready,setReady]=useState<maplibregl.Map|null>(null)
 const [simHour,setHour]=useState(9)
 const [playing,play]=useState(false)
 const [tour,orbit]=useState(false)
 const {dataMode,liveData,origin,destination,routes}=planner
 const globalDaySlots = useMemo(() => {
   const src = exploreData?.hourly48?.filter((s) => (s.dayOffset ?? 0) === 0);
   return src?.length ? src : exploreData?.hourly ?? [];
 }, [exploreData]);
 const activeGlobalSlot =
   worldScope === "global" && globalDaySlots.length > 0
     ? globalDaySlots.find((s) => s.hourLocal === globalSimHour) ??
       globalDaySlots[globalSimHour % globalDaySlots.length]
     : null;

 useEffect(() => {
   if (!globalPlaying || worldScope !== "global") return;
   const id = window.setInterval(() => {
     setGlobalSimHour((h) => (h + 1) % 24);
   }, 750);
   return () => window.clearInterval(id);
 }, [globalPlaying, worldScope]);

 windDegRef.current =
   worldScope === "global" && exploreData
     ? activeGlobalSlot?.windDirDeg ?? exploreData.current.windDirDeg ?? 295
     : liveData?.weather.windDirDeg ?? 295;
 windCenterRef.current =
   worldScope === "global" && activeGeoPlace
     ? [activeGeoPlace.longitude, activeGeoPlace.latitude]
     : NW_DELHI_CENTER;
 useEffect(() => {
   setWorldScope(isOutsideDelhi ? "global" : "delhi");
 }, [activeGeoPlace?.name, activeGeoPlace?.latitude, activeGeoPlace?.longitude, isOutsideDelhi]);
 const live=dataMode==='live'
 const route=routes[destination]
 const labels=useRef(new Map<string,HTMLSpanElement>())
 const compare=useMemo(()=>live?{
 ...replay,
 links:snapshot.eligibleGrounds.map(g=>({venueId:g.venueId,stationId:g.primaryStationId,distanceKm:g.primaryDistanceKm,active:true,stale:false,simulatedOffline:false,isAlternateReference:false})),
 action:{...replay.action,venueId:liveData?.bestSlot?.venueId??replay.action.venueId,stationId:liveData?.bestSlot?.stationId??replay.action.stationId},
 options:replay.options.map(o=>{
 const val=liveData?.groundSlots.find(s=>s.venueId===o.venueId&&s.slotHour===o.slotHour)?.pm25Ugm3??null
 return {...o,pointEstimate:val,q50:val}
 })
 }:replay,[live,replay,snapshot,liveData])
 const stations=useMemo(()=>snapshot.stations.filter(s=>s.isCore).map(s=>{
 const id=s.stationId
 const obs=snapshot.observations.find(o=>o.stationId===id)?.valueUgm3??null
 const current=liveData?.stations.find(o=>o.stationId===id)?.currentPm25??null
 const curve=live?liveData?.hourlyCurve.map(o=>({...o,value:o.pm25Ugm3})):reveal?.hourlyTimeline?.map(o=>({...o,value:o.valueUgm3}))
 const valueUgm3=!live&&simHour===9?obs:interpolate(curve?.filter(o=>o.stationId===id)??[],simHour,live?current:obs)
 return {...s,valueUgm3}
 }),[snapshot,live,liveData,reveal,simHour])
 useEffect(()=>{play(false);setHour(9)},[dataMode,snapshot])
 useEffect(()=>{
 if(!playing)return
 const timer=window.setInterval(()=>setHour(h=>Math.min(14,h+1/60)),65)
 return ()=>clearInterval(timer)
 },[playing])
 useEffect(()=>{if(simHour>=14)play(false)},[simHour])
 const togglePlay=()=>{
 if(!playing){
 if(!live&&!reveal)onReveal()
 if(simHour===9||simHour>=14)setHour(6)
 }
 play(!playing)
 }
 const minutes=Math.round(simHour*60)
 const clock=[Math.floor(minutes/60),minutes%60].map(v=>String(v).padStart(2,'0')).join(':')
  const wazirpurShared = ["pitampura", "ashok_vihar_mdcsc"].every((vid) =>
    compare.links.some(
      (l) =>
        l.venueId === vid &&
        l.stationId === "site_1434" &&
        l.active &&
        !l.stale &&
        !l.simulatedOffline &&
        !l.isAlternateReference
    )
  );

  const triggerPulse = useCallback(() => {
    if (!reducedMotion && wazirpurShared) {
      setPulseCount((n) => n + 1);
    }
  }, [reducedMotion, wazirpurShared]);

  // Initialize MapLibre over real OpenFreeMap NW Delhi vector tiles
  useEffect(() => {
    if (mapMode === "Plot" || !hostRef.current) return;

    let map: maplibregl.Map;
    try {
      const mobile = window.innerWidth <= 720;
      map = new maplibregl.Map({
        container: hostRef.current,
        style: createOvercastMapStyle(mapTheme),
        center: NW_DELHI_CENTER,
        zoom: mobile ? 12.1 : 12.7,
        minZoom: 9,
        maxZoom: 16.5,
        maxPitch: 60,
        
        pitch: reducedMotion || mapMode === "2D" ? 0 : 52,
        bearing: reducedMotion || mapMode === "2D" ? 0 : -14,
        cooperativeGestures: mobile,
        attributionControl: false,
      });
    } catch {
      setFallbackReason("WebGL unavailable — showing offline WGS84 plot");
      onChangeMode("Plot");
      return;
    }

    map.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" }), "bottom-left");

    const fitPilotBounds = () => {
      const mobile = window.innerWidth <= 720;
      map.fitBounds(
        [
          [77.108, 28.668],
          [77.219, 28.753],
        ],
        {
          padding: mobile
            ? { top: 46, bottom: 26, left: 30, right: 30 }
            : { top: 54, bottom: 160, left: 86, right: 86 },
          duration: 0,
          maxZoom: mobile ? 11.7 : 12.6,
        }
      );
    };

    map.on("load", () => {
      if (mapRef.current !== map || !(map as unknown as { style?: unknown }).style) return;
      fitPilotBounds();
      addScene(map,day)
      setReady(map)
      if (!map.getSource("overcast-links")) {
        map.addSource("overcast-links", {
          type: "geojson",
          data: buildLinksGeoJson(snapshot, compare),
        });
        map.addSource("overcast-midpoints", {
          type: "geojson",
          data: buildLinkMidpointsGeoJson(snapshot, compare),
        });

        map.addLayer({
          id: "overcast-links-pulse",
          type: "line",
          source: "overcast-links",
          filter: [
            "all",
            ["==", ["get", "shared"], true],
            ["==", ["get", "active"], true],
            ["==", ["get", "simulatedOffline"], false],
            ["==", ["get", "isAlternate"], false],
          ],
          paint: {
            "line-color": day ? "#146C43" : "#34D399",
            "line-width": 12,
            "line-opacity": 0,
          },
        });

        map.addLayer({
          id: "overcast-links",
          type: "line",
          source: "overcast-links",
          filter: [
            "all",
            ["==", ["get", "simulatedOffline"], false],
            ["==", ["get", "isAlternate"], false],
          ],
          paint: {
            "line-color": ["case", ["get", "active"], day ? "#146C43" : "#34D399", "#647A8A"],
            "line-dasharray":[2,1.6],"line-width": 2.4,
            "line-opacity": 0.92,
          },
        });

        map.addLayer({
          id: "overcast-links-dashed",
          type: "line",
          source: "overcast-links",
          filter: [
            "any",
            ["==", ["get", "simulatedOffline"], true],
            ["==", ["get", "isAlternate"], true],
          ],
          paint: {
            "line-color": [
              "case",
              ["==", ["get", "simulatedOffline"], true],
              day ? "#C81E3B" : "#F43F5E",
              day ? "#C2591A" : "#F59E0B",
            ],
            "line-width": 2.2,
            "line-dasharray": [3, 2],
          },
        });

        map.addLayer({
          id: "overcast-distance-labels",
          type: "symbol",
          source: "overcast-midpoints",
          layout: {
            "text-field": ["get", "label"],
            "text-font": ["Noto Sans Regular"],
            "text-size": 10.5,
            "text-allow-overlap": true,
          },
          paint: {
            "text-color": [
              "case",
              ["==", ["get", "simulatedOffline"], true],
              day ? "#C81E3B" : "#FDA4AF",
              ["==", ["get", "isAlternate"], true],
              day ? "#943C0B" : "#FCD34D",
              day ? "#111614" : "#F2EFE9",
            ],
            "text-halo-color": day ? "#FFFFFF" : "#08121A",
            "text-halo-width": 2,
          },
        });
      }
    });

    map.on("error", () => {
 if(mapRef.current!==map)return;
      const now = Date.now();
      tileErrorsRef.current = tileErrorsRef.current.filter((t) => now - t < 10_000);
      tileErrorsRef.current.push(now);
      if (tileErrorsRef.current.length >= 10) {
        setFallbackReason("Vector tiles unreachable — showing offline WGS84 plot");
        onChangeMode("Plot");
      }
    });

    let lastWidth = hostRef.current.clientWidth;
    const ro = new ResizeObserver(() => {
      if(mapRef.current!==map)return;map.resize();
      const nextWidth = hostRef.current?.clientWidth ?? lastWidth;
      if (Math.abs(nextWidth - lastWidth) > 40) {
        lastWidth = nextWidth;
        if (map.isStyleLoaded()) fitPilotBounds();
      }
    });
    ro.observe(hostRef.current);
    mapRef.current = map;

    return () => {
      setReady(null);tileErrorsRef.current=[];ro.disconnect();
      globalMarkerRef.current?.remove();
      globalMarkerRef.current = null;
      landmarkMarkersRef.current.forEach((m) => m.remove());
      landmarkMarkersRef.current = [];
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      mapRef.current = null;
      map.remove();
    };
  }, [mapMode === "Plot", mapTheme]);

  // Sync 3D vs 2D camera & buildings layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapMode === "Plot") return;

    const applyMode = () => {
      if (mapRef.current !== map || !(map as unknown as { style?: unknown }).style) return;
      const is3D = mapMode === "3D" && !reducedMotion;
      for(const id of ["overcast-pm25-towers","overcast-landmarks"])map.setLayoutProperty(id,"visibility",mapMode==="3D"?"visible":"none");
      if(map.getLayer("overcast-distance-labels"))map.setLayoutProperty("overcast-distance-labels","visibility",narrowMobile?"none":"visible");
 if (map.getLayer("bldg-3d")) {
        map.setLayoutProperty("bldg-3d", "visibility", mapMode === "3D" ? "visible" : "none");
      }
      if (map.getLayer("bldg-flat")) {
        map.setFilter(
          "bldg-flat",
          mapMode === "3D" ? ["!has", "render_height"] : ["!=", "$id", "__never__"]
        );
      }
      map.easeTo({
        pitch: is3D ? 52 : 0,
        bearing: is3D ? -14 : 0,
        duration: reducedMotion ? 0 : 600,
      });
    };

    if(ready===map)applyMode();
  }, [ready,mapMode, reducedMotion, narrowMobile]);

  // Sync GeoJSON sources & collision-free DOM markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapMode === "Plot") return;

    const syncSources = () => {
      if (mapRef.current !== map || !(map as unknown as { style?: unknown }).style) return;
      const linksSrc = map.getSource("overcast-links") as maplibregl.GeoJSONSource | undefined;
      if (linksSrc) linksSrc.setData(buildLinksGeoJson(snapshot, compare));
      const midSrc = map.getSource("overcast-midpoints") as maplibregl.GeoJSONSource | undefined;
      if (midSrc) midSrc.setData(buildLinkMidpointsGeoJson(snapshot, compare));
    };

    if(ready===map)syncSources();
 labels.current.clear()

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    const obsByStation = new Map(snapshot.observations.map((o) => [o.stationId, o]));
    labels.current.clear();

    // 1. Monitoring stations (amber square beacon)
    for (const st of snapshot.stations) {
      if (!CORE_MONITOR_IDS.includes(st.stationId as (typeof CORE_MONITOR_IDS)[number])) continue;
      if(narrowMobile&&['site_125','site_1420'].includes(st.stationId)&&!compare.links.some(l=>l.stationId===st.stationId&&l.isAlternateReference))continue
      const obs = obsByStation.get(st.stationId);
      const simOff = compare.links.some(
        (l) => l.stationId === st.stationId && l.simulatedOffline
      );
      const isSelected = selectedStationId === st.stationId;
      const isEastRev = st.stationId === "site_125" || (st.stationId === "site_1420" && narrowMobile);
      const isWazirpur = st.stationId === "site_1434";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `map-pin map-pin--station ${simOff ? "map-pin--offline" : ""} ${
        isSelected ? "map-pin--selected" : ""
      } ${isEastRev ? "map-pin--rev" : ""}`;
      btn.setAttribute(
        "aria-label",
        `Monitor ${st.stationName}, ${simOff ? "simulated offline" : obs?.valueUgm3 ?? "stale"}`
      );

      const dot = document.createElement("span");
      dot.className = "pin-square";
      const text = document.createElement("span");
      text.className = "pin-label pin-label--station";
      const name = narrowMobile?codes[st.stationId]:st.stationName.split(",")[0];
      text.textContent = simOff
        ? `${name} · OFF`
        : obs?.valueUgm3 != null
        ? `${name} · ${Math.round(obs.valueUgm3)} obs`
        : `${name} · STALE`;

      labels.current.set(st.stationId,text);btn.append(dot, text);
      btn.addEventListener("click", () => {
        setSelectedStationId(st.stationId);
        if (isWazirpur) triggerPulse();
        map.easeTo({
          center: [st.longitude, st.latitude],
          pitch: mapMode === "3D" && !reducedMotion ? 45 : 0,
          duration: reducedMotion ? 0 : 750,
        });
      });

      const marker = new maplibregl.Marker({
        element: btn,
        anchor: isEastRev ? "right" : isWazirpur ? "bottom-left" : "left",
        offset: isEastRev ? [7, 4] : isWazirpur ? [-7, -2] : [-7, 0],
      })
        .setLngLat([st.longitude, st.latitude])
        .addTo(map);
      markersRef.current.push(marker);
    }

    // 2. DDA Cricket Complexes (mint cricket-oval pin)
    for (const g of snapshot.eligibleGrounds) {
      const opt = compare.options.find(
        (o) => o.venueId === g.venueId && o.slotHour === activeHour
      );
      const isAction = compare.action.venueId === g.venueId;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `map-pin map-pin--ground ${isAction ? "map-pin--selected" : ""}`;
      btn.setAttribute("aria-label", `Ground ${g.name}`);

      const oval = document.createElement("span");
      oval.className = "pin-oval";
      const text = document.createElement("span");
      text.className = "pin-label pin-label--ground";
      const est = opt?.pointEstimate != null ? ` · ${Math.round(opt.pointEstimate)}` : "";
      text.textContent = narrowMobile?codes[g.venueId]:`${shortGroundName(g.venueId)}${est}`;

      btn.append(oval, text);
      btn.addEventListener("click", () => {
        onSelectGround(g.venueId);
        map.easeTo({
          center: [g.longitude, g.latitude],
          pitch: mapMode === "3D" && !reducedMotion ? 45 : 0,
          duration: reducedMotion ? 0 : 750,
        });
      });

      const marker = new maplibregl.Marker({
        element: btn,
        anchor: "right",
        offset: [9, 0],
      })
        .setLngLat([g.longitude, g.latitude])
        .addTo(map);
      markersRef.current.push(marker);
    }
  }, [narrowMobile,ready,snapshot, compare, activeHour, selectedStationId, mapMode, reducedMotion, onSelectGround, triggerPulse]);

 useEffect(()=>{
 const map=mapRef.current
 if(!map||ready!==map||mapMode==='Plot')return
 if (mapRef.current !== map || !(map as unknown as { style?: unknown }).style) return;
 const towers=buildStationTowerGeoJson(stations,selectedStationId,day)
 map.getSource<maplibregl.GeoJSONSource>('towers')?.setData(towers)
 map.getSource<maplibregl.GeoJSONSource>('rings')?.setData({type:'FeatureCollection',features:stations.map((s,i)=>({type:'Feature',properties:towers.features[i].properties,geometry:{type:'Point',coordinates:[s.longitude,s.latitude]}}))})
 map.setLight(light(simHour))
 for(const s of stations){
 const label=labels.current.get(s.stationId)
 if(!label||compare.links.some(l=>l.stationId===s.stationId&&l.simulatedOffline))continue
 label.textContent=(narrowMobile?codes[s.stationId]:s.stationName.split(',')[0])+' · '+(s.valueUgm3?.toFixed(0)??'—')
 label.parentElement?.setAttribute('aria-label',label.textContent+' µg/m³')
 }
 },[ready,stations,selectedStationId,simHour,mapMode,compare,activeHour,reducedMotion,onSelectGround])
 useEffect(()=>{
 const map=mapRef.current
 if(!map||ready!==map||mapMode==='Plot')return
 if (mapRef.current !== map || !(map as unknown as { style?: unknown }).style) return;
 const activeRouteCoords=route?.geometry
 map.getSource<maplibregl.GeoJSONSource>('route')?.setData(activeRouteCoords?{type:'LineString',coordinates:activeRouteCoords}:empty)
 const tags:maplibregl.Marker[]=[]
 function tag(point:[number,number],title:string,offset:number,kind=''){
 const el=document.createElement('span')
 el.className='geo-tag '+kind
 el.textContent=title
 const marker=new maplibregl.Marker({element:el,offset:[0,offset]}).setLngLat(point).addTo(map!)
 tags.push(marker)
 return marker
 }
 for(const l of LANDMARK_LABELS) {
  if (origin.id === 'du_north' && l.id === 'du_north_campus') continue
  tag([l.lon,l.lat],l.kind==='tower'?l.name+' · 235m':l.name,-34)
 }
 tag([origin.lon,origin.lat],'Origin · '+origin.shortLabel,18,'origin')
 const sample=activeRouteCoords&&along(activeRouteCoords)
 const van=sample&&tag(sample(.38),route.durationMin.toFixed(1)+'m · '+route.distanceKm.toFixed(1)+'km',-18,'van')
 let frame=0,last=-100
 const dashSeq: number[][] = [
  [0, 3.6, 3.2],
  [0.8, 3.6, 2.4],
  [1.6, 3.6, 1.6],
  [2.4, 3.6, 0.8],
  [3.2, 3.6, 0],
 ]
 let dashIdx = 0
 const animate=(now:number)=>{
 if (mapRef.current !== map || !(map as unknown as { style?: unknown }).style) return;
 if(sample&&van)van.setLngLat(sample(((now+9500)%26000)/26000))
 if(now-last>55){
 map.getSource<maplibregl.GeoJSONSource>('traffic')?.setData(traffic(now))
 map.getSource<maplibregl.GeoJSONSource>('wind')?.setData(windParticles(now, windDegRef.current, windCenterRef.current))
 if (map.getLayer('overcast-pm25-rings')) {
  map.setPaintProperty('overcast-pm25-rings','circle-radius',23+6*Math.sin(now/440))
 }
 if (map.getLayer('overcast-route-dash')) {
  dashIdx = (dashIdx + 1) % dashSeq.length
  map.setPaintProperty('overcast-route-dash', 'line-dasharray', dashSeq[dashIdx])
 }
 last=now
 }
 frame=requestAnimationFrame(animate)
 }
 if(!reducedMotion)frame=requestAnimationFrame(animate)
 return ()=>{cancelAnimationFrame(frame);tags.forEach(t=>t.remove())}
 },[ready,route,origin,mapMode,reducedMotion])
 useEffect(()=>{
 if(reducedMotion||mapMode==='Plot'){orbit(false);return}
 const map=mapRef.current
 if(!map||ready!==map||!tour)return
 const start=performance.now(),bearing=map.getBearing()
 let frame=0
 const tick=(now:number)=>{
 if(mapRef.current!==map)return
 map.jumpTo({bearing:bearing+(now-start)*.006})
 frame=requestAnimationFrame(tick)
 }
 frame=requestAnimationFrame(tick)
 return ()=>cancelAnimationFrame(frame)
 },[tour,ready,mapMode,reducedMotion])

 useEffect(() => {
   const map = mapRef.current;
   if (flyoverIdx < 0 || mapMode === "Plot" || !map || ready !== map) return;
   const wp = FLYOVER_WAYPOINTS[flyoverIdx % FLYOVER_WAYPOINTS.length];
   map.flyTo({
     center: wp.center,
     zoom: wp.zoom,
     pitch: mapMode === "3D" && !reducedMotion ? wp.pitch : 0,
     bearing: wp.bearing,
     duration: reducedMotion ? 0 : 1600,
   });
   if (voiceNarration) {
     void synthesizeVoice({ text: `${wp.title}. ${wp.note}`, voiceId: "Arjun", language: "en-IN" }).then((v) => {
       if (!v.audioBase64) return;
       flyAudioRef.current?.pause();
       const a = new Audio(`data:audio/mpeg;base64,${v.audioBase64}`);
       flyAudioRef.current = a;
       a.play().catch(() => null);
     });
   }
   if (reducedMotion) return;
   const timer = window.setTimeout(() => {
     setFlyoverIdx((i) => (i < 0 ? -1 : (i + 1) % FLYOVER_WAYPOINTS.length));
   }, 4800);
   return () => window.clearTimeout(timer);
 }, [flyoverIdx, mapMode, ready, reducedMotion, voiceNarration]);
  // Camera fly + dual-link pulse when Trace Wazirpur Tie toggles on
  useEffect(() => {
    const map = mapRef.current;
    if (!map || ready!==map || !traceTie || mapMode === "Plot") return;
    const wazirpur = snapshot.stations.find((s) => s.stationId === "site_1434");
    if (wazirpur) {
      map.flyTo({
        center: [wazirpur.longitude - 0.004, wazirpur.latitude - 0.003],
        zoom: 13.5,
        pitch: mapMode === "3D" && !reducedMotion ? 46 : 0,
        duration: reducedMotion ? 0 : 900,
      });
    }
    triggerPulse();
  }, [ready, traceTie, mapMode, snapshot, reducedMotion, triggerPulse]);

  // Run Wazirpur shared-link pulse animation
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !pulseCount || reducedMotion || mapMode === "Plot") return;
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      if (mapRef.current !== map || !(map as unknown as { style?: unknown }).style) return;
      const t = Math.min(1, (now - start) / 1000);
      if (map.getLayer("overcast-links-pulse")) {
        map.setPaintProperty(
          "overcast-links-pulse",
          "line-opacity",
          0.65 * Math.sin(Math.PI * t)
        );
      }
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      if (mapRef.current !== map || !(map as unknown as { style?: unknown }).style) return;
 if (
        map.getLayer("overcast-links-pulse")
      ) {
        map.setPaintProperty("overcast-links-pulse", "line-opacity", 0);
      }
    };
  }, [pulseCount, reducedMotion, mapMode]);

  // Fly MapLibre 3D camera + pulsing beacon + volumetric plume/towers to global searched city
  useEffect(() => {
    const map = mapRef.current;
    globalMarkerRef.current?.remove();
    globalMarkerRef.current = null;
    landmarkMarkersRef.current.forEach((m) => m.remove());
    landmarkMarkersRef.current = [];
    if (!map || ready !== map || mapMode === "Plot") return;

    const heatSrc = map.getSource("global-plume-heat") as maplibregl.GeoJSONSource | undefined;
    const towerSrc = map.getSource("global-plume-towers") as maplibregl.GeoJSONSource | undefined;

    if (worldScope !== "global" || !activeGeoPlace) {
      if (heatSrc) heatSrc.setData(empty);
      if (towerSrc) towerSrc.setData(empty);
      landmarkChipRefs.current = [];
      globalBadgeLabelRef.current = null;
      map.fitBounds(
        [
          [77.108, 28.668],
          [77.219, 28.753],
        ],
        {
          padding: window.innerWidth <= 720
            ? { top: 46, bottom: 26, left: 30, right: 30 }
            : { top: 54, bottom: 160, left: 86, right: 86 },
          duration: reducedMotion ? 0 : 750,
          maxZoom: window.innerWidth <= 720 ? 11.7 : 12.6,
        }
      );
      return;
    }

    const pmNum = activeGlobalSlot?.pm25 ?? exploreData?.current.pm25 ?? 28;
    const atmo = buildGlobalAtmosphereGeoJson(
      [activeGeoPlace.longitude, activeGeoPlace.latitude],
      pmNum,
      activeGlobalSlot?.windDirDeg ?? exploreData?.current.windDirDeg ?? 295,
      activeGlobalSlot?.boundaryLayerM ?? exploreData?.current.boundaryLayerM ?? 450,
      globalLandmarks
    );
    if (heatSrc) heatSrc.setData(atmo.heat);
    if (towerSrc) towerSrc.setData(atmo.towers);

    const startHr = exploreData ? String(exploreData.bestWindow.startHour).padStart(2, "0") : "—";
    const endHr = exploreData ? String(exploreData.bestWindow.endHour).padStart(2, "0") : "—";
    const pmVal = `${Math.round(pmNum)} µg/m³`;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "map-pin map-pin--ground map-pin--selected";
    btn.setAttribute("aria-label", `${activeGeoPlace.name} clean air beacon`);
    const oval = document.createElement("span");
    oval.className = "pin-oval";
    const label = document.createElement("span");
    label.className = "pin-label pin-label--ground";
    label.textContent = exploreData
      ? `${activeGeoPlace.name} · ${pmVal} · Best ${startHr}:00–${endHr}:00`
      : activeGeoPlace.name;
    globalBadgeLabelRef.current = label;
    btn.append(oval, label);

    globalMarkerRef.current = new maplibregl.Marker({
      element: btn,
      anchor: "bottom",
      offset: [0, -8],
    })
      .setLngLat([activeGeoPlace.longitude, activeGeoPlace.latitude])
      .addTo(map);

    const chips: Array<{ lm: GlobalPlaceLandmark; el: HTMLButtonElement }> = [];
    for (const lm of globalLandmarks) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "geo-tag";
      chip.textContent = `${lm.name} · ${Math.round(pmNum * lm.pmFactor)}`;
      chip.addEventListener("click", () => {
        setActiveLandmarkId(lm.id);
        map.flyTo({
          center: [lm.lon, lm.lat],
          zoom: 14.3,
          pitch: mapMode === "3D" && !reducedMotion ? 62 : 0,
          bearing: mapMode === "3D" && !reducedMotion ? -16 : 0,
          duration: reducedMotion ? 0 : 1000,
        });
      });
      const mk = new maplibregl.Marker({ element: chip, anchor: "bottom", offset: [0, -6] })
        .setLngLat([lm.lon, lm.lat])
        .addTo(map);
      landmarkMarkersRef.current.push(mk);
      chips.push({ lm, el: chip });
    }
    landmarkChipRefs.current = chips;

    map.flyTo({
      center: focusLandmark ? [focusLandmark.lon, focusLandmark.lat] : [activeGeoPlace.longitude, activeGeoPlace.latitude],
      zoom: focusLandmark ? 14.3 : 13.8,
      pitch: mapMode === "3D" && !reducedMotion ? 60 : 0,
      bearing: mapMode === "3D" && !reducedMotion ? -22 : 0,
      duration: reducedMotion ? 0 : 1200,
    });

    return () => {
      globalMarkerRef.current?.remove();
      globalMarkerRef.current = null;
      globalBadgeLabelRef.current = null;
      landmarkChipRefs.current = [];
      landmarkMarkersRef.current.forEach((m) => m.remove());
      landmarkMarkersRef.current = [];
    };
  }, [
    ready,
    mapMode,
    worldScope,
    reducedMotion,
    activeGeoPlace?.name,
    activeGeoPlace?.latitude,
    activeGeoPlace?.longitude,
    globalLandmarks,
    focusLandmark?.name,
    focusLandmark?.lat,
    focusLandmark?.lon,
  ]);

  // Smoothly animate 24h global dispersion towers, heatmap, beacon readouts, light & sky on scrub
  useEffect(() => {
    const map = mapRef.current;
    if (!map || ready !== map || mapMode === "Plot" || worldScope !== "global" || !activeGeoPlace) return;
    const pmNum = activeGlobalSlot?.pm25 ?? exploreData?.current.pm25 ?? 28;
    const pblM = activeGlobalSlot?.boundaryLayerM ?? exploreData?.current.boundaryLayerM ?? 450;
    const wDir = activeGlobalSlot?.windDirDeg ?? exploreData?.current.windDirDeg ?? 295;
    const atmo = buildGlobalAtmosphereGeoJson(
      [activeGeoPlace.longitude, activeGeoPlace.latitude],
      pmNum,
      wDir,
      pblM,
      globalLandmarks
    );
    (map.getSource("global-plume-heat") as maplibregl.GeoJSONSource | undefined)?.setData(atmo.heat);
    (map.getSource("global-plume-towers") as maplibregl.GeoJSONSource | undefined)?.setData(atmo.towers);
    map.setLight(light(globalSimHour));
    if (globalBadgeLabelRef.current) {
      const startHr = exploreData ? String(exploreData.bestWindow.startHour).padStart(2, "0") : "—";
      const endHr = exploreData ? String(exploreData.bestWindow.endHour).padStart(2, "0") : "—";
      const hrLabel = String(globalSimHour).padStart(2, "0");
      globalBadgeLabelRef.current.textContent = exploreData
        ? `${activeGeoPlace.name} · ${hrLabel}:00 · ${Math.round(pmNum)} µg/m³ · Best ${startHr}:00–${endHr}:00`
        : activeGeoPlace.name;
    }
    for (const item of landmarkChipRefs.current) {
      item.el.textContent = `${item.lm.name} · ${Math.round(pmNum * item.lm.pmFactor)}`;
    }
  }, [
    ready,
    mapMode,
    worldScope,
    globalSimHour,
    activeGlobalSlot,
    activeGeoPlace?.name,
    activeGeoPlace?.latitude,
    activeGeoPlace?.longitude,
    exploreData,
    globalLandmarks,
  ]);

  // Sync blended 3D layers & atmospheric sky haze
  useEffect(() => {
    const map = mapRef.current;
    if (!map || ready !== map || mapMode === "Plot") return;
    if (map.getLayer("bldg-3d")) {
      map.setLayoutProperty(
        "bldg-3d",
        "visibility",
        mapMode === "3D" && show3DBuildings ? "visible" : "none"
      );
    }
    if (map.getLayer("overcast-global-heat")) {
      map.setLayoutProperty(
        "overcast-global-heat",
        "visibility",
        worldScope === "global" && showAirPlume ? "visible" : "none"
      );
    }
    if (map.getLayer("overcast-global-towers")) {
      map.setLayoutProperty(
        "overcast-global-towers",
        "visibility",
        worldScope === "global" && mapMode === "3D" && showAirPlume ? "visible" : "none"
      );
    }
    if (map.getLayer("overcast-wind-streams")) {
      map.setLayoutProperty(
        "overcast-wind-streams",
        "visibility",
        showWindStreams ? "visible" : "none"
      );
    }
    const pm =
      worldScope === "global"
        ? activeGlobalSlot?.pm25 ?? exploreData?.current.pm25 ?? 28
        : exploreData?.current.pm25 ?? 28;
    if (typeof (map as unknown as { setSky?: (sky: Record<string, unknown>) => void }).setSky === "function") {
      try {
        const horizon = day
          ? pm >= 85
            ? "#E6CDB8"
            : pm <= 22
            ? "#DCEEE4"
            : "#F2EFE4"
          : "#13293D";
        const fog = day ? (pm >= 85 ? "#DFC4AD" : "#EAE6DC") : "#0A1726";
        map.setSky({
          "sky-color": day ? "#C8E2D7" : "#07111D",
          "horizon-color": horizon,
          "fog-color": fog,
          "sky-horizon-blend": 0.65,
          "horizon-fog-blend": 0.72,
          "fog-ground-blend": 0.48,
        });
      } catch {
        // Ignore if MapLibre sky method unavailable in older contexts
      }
    }
  }, [
    ready,
    mapMode,
    mapTheme,
    day,
    worldScope,
    show3DBuildings,
    showAirPlume,
    showWindStreams,
    exploreData?.current.pm25,
    activeGlobalSlot?.pm25,
  ]);

  const resetCamera = () => {
    const map = mapRef.current;
    if (!map) return;
    setActiveLandmarkId(null);
    if (worldScope === "global" && activeGeoPlace) {
      map.easeTo({
        center: [activeGeoPlace.longitude, activeGeoPlace.latitude],
        zoom: 13.8,
        pitch: mapMode === "3D" && !reducedMotion ? 60 : 0,
        bearing: mapMode === "3D" && !reducedMotion ? -22 : 0,
        duration: reducedMotion ? 0 : 650,
      });
      return;
    }
    map.easeTo({
      center: NW_DELHI_CENTER,
      zoom: window.innerWidth <= 720 ? 12.1 : 12.7,
      pitch: mapMode === "3D" && !reducedMotion ? 52 : 0,
      bearing: 0,
      duration: reducedMotion ? 0 : 650,
    });
  };

  return (
    <div className="map-stage">
      {isOutsideDelhi && activeGeoPlace && (
        <div className="map-scope-bar">
          <span className="map-status-pill">
            <Radio size={13} className="text-mint" />
            <span>
              {worldScope === "global" && exploreData
                ? `${exploreData.place.name} (${exploreData.place.country}) · ${exploreData.current.pm25} µg/m³ · Wind ${exploreData.current.windKmh} km/h`
                : "NW Delhi CPCB Pilot · 4 Stations"}
            </span>
          </span>
          <div className="segmented-control" role="group" aria-label="3D Map city scope">
            <button
              type="button"
              aria-pressed={worldScope === "global"}
              className={`seg-btn ${worldScope === "global" ? "seg-btn--active" : ""}`}
              onClick={() => {
                setFlyoverIdx(-1);
                setFallbackReason(null);
                if (mapMode === "Plot") onChangeMode("3D");
                setWorldScope("global");
              }}
            >
              {activeGeoPlace.name} (Global 3D)
            </button>
            <button
              type="button"
              aria-pressed={worldScope === "delhi"}
              className={`seg-btn ${worldScope === "delhi" ? "seg-btn--active" : ""}`}
              onClick={() => setWorldScope("delhi")}
            >
              NW Delhi CPCB Pilot
            </button>
          </div>
        </div>
      )}

      {activeGeoPlace && mapMode !== "Plot" && (
        <div className="map-places-strip">
          {worldScope === "global" && (
            <div className="map-places-pills" aria-label="3D places quick fly">
              <span className="mono" style={{ fontSize: 10.5, color: "var(--sub)" }}>3D PLACES:</span>
              {globalLandmarks.map((lm) => (
                <button
                  key={lm.id}
                  type="button"
                  className={`explore-chip ${activeLandmarkId === lm.id ? "is-active" : ""}`}
                  onClick={() => {
                    setActiveLandmarkId(lm.id);
                    mapRef.current?.flyTo({
                      center: [lm.lon, lm.lat],
                      zoom: 14.3,
                      pitch: mapMode === "3D" && !reducedMotion ? 62 : 0,
                      bearing: mapMode === "3D" && !reducedMotion ? -16 : 0,
                      duration: reducedMotion ? 0 : 1000,
                    });
                  }}
                >
                  {lm.name}
                </button>
              ))}
            </div>
          )}
          <div className="map-places-pills" aria-label="3D layer toggles">
            <button
              type="button"
              aria-pressed={show3DBuildings}
              className={`explore-chip ${show3DBuildings ? "is-active" : ""}`}
              onClick={() => setShow3DBuildings((v) => !v)}
            >
              3D Buildings
            </button>
            <button
              type="button"
              aria-pressed={showAirPlume}
              className={`explore-chip ${showAirPlume ? "is-active" : ""}`}
              onClick={() => setShowAirPlume((v) => !v)}
            >
              Air Plume
            </button>
            <button
              type="button"
              aria-pressed={showWindStreams}
              className={`explore-chip ${showWindStreams ? "is-active" : ""}`}
              onClick={() => setShowWindStreams((v) => !v)}
            >
              Wind Streams
            </button>
            <button
              type="button"
              aria-pressed={tour}
              disabled={reducedMotion}
              className={`explore-chip ${tour ? "is-active" : ""}`}
              onClick={() => orbit((v) => !v)}
            >
              {tour ? "Stop 360° Orbit" : "360° Orbit"}
            </button>
          </div>
        </div>
      )}

      <div className="map-viewport-wrap">
      {mapMode === "Plot" ? (
        <CoordinatePlotFallback
          pulse={pulseCount}
          hour={activeHour}
          snapshot={{...snapshot,observations:snapshot.observations.map(o=>({...o,valueUgm3:stations.find(s=>s.stationId===o.stationId)?.valueUgm3??null}))}}
          compare={compare}
          selectedStationId={selectedStationId}
          onSelectStation={(id) => {
            setSelectedStationId(id);
            if (id === "site_1434") triggerPulse();
          }}
          onSelectVenue={onSelectGround}
        />
      ) : (
        <div ref={hostRef} className="maplibre-host" />
      )}

      {/* Minimal Top-Left Map Status Pill */}
      <div className="map-hud-tl">
        <span className="map-status-pill">
          <Radio size={13} className="text-mint" />
          <span>
            {worldScope === "global" && exploreData
              ? `${exploreData.place.name} (${exploreData.place.country}) · ${exploreData.current.pm25} µg/m³ · Wind ${exploreData.current.windKmh} km/h`
              : live
              ? liveData
                ? weatherText(liveData)
                : "CAMS model"
              : reveal
              ? "CPCB replay"
              : compare.uniqueStationHours.length + " unique station-hours · Issue readings"}
          </span>
        </span>
        {fallbackReason && <span className="map-status-pill map-status-pill--warn">{fallbackReason}</span>}
        {flyoverIdx >= 0 && (
          <div className="flyover-card" role="status">
            <strong>{FLYOVER_WAYPOINTS[flyoverIdx % FLYOVER_WAYPOINTS.length].title}</strong>
            <p>{FLYOVER_WAYPOINTS[flyoverIdx % FLYOVER_WAYPOINTS.length].note}</p>
            <div className="flyover-actions">
              <button
                type="button"
                aria-pressed={voiceNarration}
                onClick={() => setVoiceNarration((v) => !v)}
              >
                <Volume2 size={12} /> {voiceNarration ? "Polly On" : "Polly Voice"}
              </button>
              <button
                type="button"
                onClick={() => setFlyoverIdx((i) => (i + 1) % FLYOVER_WAYPOINTS.length)}
              >
                Next Stop →
              </button>
              <button
                type="button"
                onClick={() => {
                  flyAudioRef.current?.pause();
                  setFlyoverIdx(-1);
                }}
              >
                Stop
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Minimal Top-Right Mode Switcher + North-Up Reset */}
      <div className="map-hud-tr">
        <div className="segmented-control">
          {(["day","night"] as const).map(t=><button key={t} aria-pressed={mapTheme===t} className={mapTheme===t?"seg-btn seg-btn--active":"seg-btn"} onClick={()=>setMapTheme(t)}>{t==="day"?"Day":"Night"}</button>)}
        </div>
        <div className="segmented-control" role="radiogroup" aria-label="Map projection mode">
          {(["3D", "2D", "Plot"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mapMode === m}
              className={`seg-btn ${mapMode === m ? "seg-btn--active" : ""}`}
              onClick={() => {
                setFallbackReason(null);
                onChangeMode(m);
              }}
            >
              {m === "3D" && <Layers size={12} />}
              <span>{m}</span>
            </button>
          ))}
        </div>

        {mapMode !== "Plot" && (
          <>
            <button
              type="button"
              className="icon-pill-btn"
              aria-pressed={flyoverIdx >= 0}
              onClick={() => {
                orbit(false);
                if (flyoverIdx >= 0) {
                  flyAudioRef.current?.pause();
                  setFlyoverIdx(-1);
                } else {
                  setWorldScope("delhi");
                  setFlyoverIdx(0);
                }
              }}
            >
              <Navigation size={13} />
              <span>{flyoverIdx >= 0 ? "Stop Flyover" : "Agent 3D Flyover"}</span>
            </button>
            <button
              type="button"
              className="icon-pill-btn"
              title="Reset north-up view"
              aria-label="Reset north-up view"
              onClick={()=>{flyAudioRef.current?.pause();setFlyoverIdx(-1);orbit(false);resetCamera()}}
            >
              <Compass size={14} />
              <span>Reset</span>
            </button>
          </>
        )}
      </div>

      {/* Bottom Morning Timeline Dock + Attribution */}
      <div className="map-hud-bottom">
        {worldScope === "global" && globalDaySlots.length > 0 ? (
          <div className="scrub controls" role="group" aria-label="Global 24-hour 3D dispersion scrubber">
            <button type="button" onClick={() => setGlobalPlaying((p) => !p)}>
              {globalPlaying ? <Pause size={12} /> : <Play size={12} />}
              {globalPlaying ? "Pause 24h" : "Play 24h Dispersion"}
            </button>
            <input
              aria-label="Global 24h dispersion hour"
              type="range"
              min={0}
              max={23}
              value={globalSimHour}
              onChange={(e) => {
                setGlobalPlaying(false);
                setGlobalSimHour(Number(e.target.value));
              }}
            />
            <b className="mono">
              {String(globalSimHour).padStart(2, "0")}:00 ·{" "}
              {Math.round(activeGlobalSlot?.pm25 ?? exploreData?.current.pm25 ?? 0)} µg/m³ · PBL{" "}
              {Math.round(activeGlobalSlot?.boundaryLayerM ?? exploreData?.current.boundaryLayerM ?? 450)}m
            </b>
            <button type="button" disabled={reducedMotion || mapMode === "Plot"} aria-pressed={tour} onClick={() => orbit(!tour)}>
              {tour ? "Stop Orbit" : "360° Orbit"}
            </button>
          </div>
        ) : (
          <>
            {mapMode!=='Plot'&&<span className="map-status-pill"><b style={{color:'#146C43'}}>Road route</b> · <b className="text-mint">Proxy beam</b> · Traffic (illustrative)</span>}
            <MorningChart hour={simHour} points={(live?liveData?.hourlyCurve.map(o=>({...o,value:o.pm25Ugm3})):reveal?.hourlyTimeline?.map(o=>({...o,value:o.valueUgm3})))?.filter(o=>!compare.links.some(l=>l.stationId===o.stationId&&l.simulatedOffline))??[]}/>
            <div className="scrub controls">
              <button type="button" onClick={togglePlay}>{playing?<Pause size={12}/>:<Play size={12}/>}{playing?'Pause':'Play Morning'}</button>
              <input aria-label="Morning time IST" type="range" min={360} max={840} value={minutes} onChange={e=>{play(false);setHour(+e.target.value/60)}}/>
              <b>{clock} IST</b>
              <button type="button" disabled={reducedMotion||mapMode==='Plot'} aria-pressed={tour} onClick={()=>orbit(!tour)}>Tour</button>
            </div>
          </>
        )}
        <div className="timeline-dock" role="group" aria-label="Morning decision sequence">
          <div className="timeline-step">
            <span className="mono-time">{snapshot.modelInputCutoff.slice(11, 16)}</span>
            <span className="timeline-lbl">Cutoff</span>
          </div>
          <span className="timeline-sep" />
          <div className="timeline-step">
            <span className="mono-time">09:00</span>
            <span className="timeline-lbl">Issue</span>
          </div>
          <span className="timeline-sep" />
          <div className="timeline-slots">
            {[11, 12, 13].map((hr) => (
              <button
                key={hr}
                type="button"
                className={`slot-chip ${activeHour === hr ? "slot-chip--active" : ""}`}
                aria-pressed={activeHour === hr}
                onClick={() => {play(false);setHour(hr);onSelectHour(hr)}}
              >
                {hr}:00
              </button>
            ))}
          </div>
          <span className="timeline-sep" />
          <div className="timeline-step timeline-step--recheck">
            <span className="mono-time">10:00</span>
            <span className="timeline-lbl">Recheck</span>
          </div>
        </div>

        <div className="map-attrib">
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            © OpenStreetMap
          </a>
          {" · "}
          <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">
            OpenFreeMap
          </a>
          {" · "}
          <a href="https://airquality.xkdr.org/" target="_blank" rel="noreferrer">
            XKDR CPCB (CC BY 4.0)
          </a>
          {" · DDA · Approx. 3D heights"}
        </div>
      </div>
      </div>
    </div>
  );
};
