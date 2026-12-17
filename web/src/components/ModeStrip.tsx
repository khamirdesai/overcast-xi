import {Clock,LocateFixed} from 'lucide-react'
import {CAMPUS_ORIGINS} from '../data/delhiRoutes'
import {type Planner,venues,weatherText} from '../usePlanner'
import {shortGroundName} from './PlannerSidebar'

export function ModeStrip({planner:p,pick,hour}:{planner:Planner,pick:(id:string,h:number)=>void,hour:number}){
 const d=p.liveData,b=d?.bestSlot,live=p.dataMode==='live'
 return <>
 <section className="sidebar-section controls">
 <div className="choices modes">
 <button aria-pressed={live} onClick={()=>p.setMode('live')}><i/> LIVE · Autonomous</button>
 <button aria-pressed={!live} onClick={()=>p.setMode('replay')}><Clock size={13}/> REPLAY · 2024 CPCB</button>
 </div>
 {live&&<>
 <strong className="text-mint">LIVE MODELLED (Open-Meteo CAMS — not CPCB sensor)</strong>
 {p.failed&&<span role="alert">Live refresh unavailable. {d?'Showing last response.':'Try Replay.'}</span>}
 {d?<><small>{d.fallbackUsed?'Fallback · ':''}{d.fetchedAtIst} · {weatherText(d)}</small>
 {b&&<button className="recommend" onClick={()=>pick(b.venueId,b.slotHour)}>Recommended · {shortGroundName(b.venueId)} {b.slotHour}:00 · {b.pm25Ugm3?.toFixed(1)} µg/m³</button>}
 <div className="matrix"><b>PM2.5 µg/m³</b>{[11,12,13].map(h=><b key={h}>{h}:00</b>)}
 {venues.flatMap(v=>[<span key={v}>{shortGroundName(v)}</span>,...[11,12,13].map(h=><button key={v+h} aria-pressed={p.destination===v&&hour===h} onClick={()=>pick(v,h)}>{d.groundSlots.find(s=>s.venueId===v&&s.slotHour===h)?.pm25Ugm3?.toFixed(1)??'—'}</button>)])}</div>
 <b>Current modelled PM2.5 · µg/m³</b>
 <div className="readings">{d.stations.map(s=><span key={s.stationId}>{s.stationName.split(',')[0]} <b>{s.currentPm25?.toFixed(1)??'—'}</b></span>)}</div>
 <small>{d.sourceAttribution}</small></>:!p.failed&&'Loading CAMS…'}
 </>}
 </section>
 <section className="sidebar-section controls">
 <b>Team origin · {p.origin.label}</b>
 <div className="choices">{CAMPUS_ORIGINS.map(o=><button key={o.id} aria-pressed={o.id===p.origin.id} onClick={()=>p.choose(o)}>{o.shortLabel}</button>)}<button onClick={p.locate}><LocateFixed size={12}/> Locate Me</button></div>
 {p.notice}
 <div className="choices">{venues.map(v=>{
 const r=p.routes[v]
 return <button key={v} aria-pressed={p.destination===v} onClick={()=>p.select(v)}>{shortGroundName(v)}<br/>{r?<>{r.distanceKm.toFixed(1)} km · {r.durationMin.toFixed(1)}m<br/><small>{r.source==='OSRM_LIVE'?'OSRM live':'OSM saved'}</small></>:'—'}</button>
 })}</div>
 </section></>
}
