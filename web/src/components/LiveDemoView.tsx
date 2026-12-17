import { useState } from 'react'
import type {
  CompareResponse,
  RsvpSubmit,
  SaveDecisionInput,
  Snapshot,
} from '@overcast-xi/shared'
import type { EvaluationBundle } from '../api'
import type { useCaptain } from '../useCaptain'
import type { Planner } from '../usePlanner'
import { ModelPipelineTheater } from './ModelPipelineTheater'
import { shortGroundName } from './PlannerSidebar'
import { CalendarPlus, MessageCircle, RotateCcw } from 'lucide-react'

const players = [
 ['rohan','Rohan Verma','Opening Bowler','DU North Campus'],
 ['kabir','Kabir Malhotra','Wicketkeeper','Pitampura'],
 ['devansh','Devansh Nair','Spin','DTU Rohini'],
 ['aditya','Aditya Rao','Fast Bowler','Punjabi Bagh']
].map(([playerId,playerName,role,originLabel])=>({playerId,playerName,role,originLabel}))
const responses = {GOING:'Going',LATE:'10m Late',NEED_RIDE:'Need Ride'}
const steps=['Inspect 09:00 Call','Test Wazirpur Tie','Dispatch to 14 Players','Player RSVPs Live']
type Props={
 account:ReturnType<typeof useCaptain>
 planner:Planner
 draft?:SaveDecisionInput
 snapshot:Snapshot|null
 compare:CompareResponse|null
 evaluation:EvaluationBundle|null
 reducedMotion:boolean
 tie:boolean
 outage:boolean
 reason?:string|null
 coach:()=>void
 scenario:(mode:Planner['dataMode'],tie:boolean,outage:boolean)=>void
}
function travel(d?:SaveDecisionInput,round=false){
 if(d?.routeDistanceKm==null||d.routeDurationMin==null)return 'Route unavailable'
 return d.routeDistanceKm.toFixed(1)+' km · '+(round?Math.ceil(d.routeDurationMin):d.routeDurationMin.toFixed(1))+' min'
}
export function LiveDemoView({account:a,planner,draft,snapshot,compare,evaluation,reducedMotion,tie,outage,reason,coach,scenario}:Props){
 const [step,setStep]=useState(0)
 const [id,setId]=useState<string>()
 const active=a.decisions.find(d=>d.decisionId===id)
 const alert=active??draft
 const live=planner.dataMode==='live'
 const busy=a.authBusy||!a.captain
 function change(mode:Planner['dataMode'],trace=false,offline=false){
   setStep(trace?1:0)
   setId(undefined)
   scenario(mode,trace,offline)
 }
 async function send(){
   if(!draft||busy)return
   const record=await a.dispatchDecision(draft)
   if(record){setId(record.decisionId);setStep(3)}
   return record
 }
 async function respond(status:RsvpSubmit['status']){
   const decision=active??await send()
   if(decision)await a.submitRsvp(decision.decisionId,{...players[0],status})
 }
 function guide(i:number){
   if(i===1)return change('replay',!tie)
   setStep(i)
   document.getElementById(['call','','send','respond'][i])?.focus()
 }
 const statusFor=(id:string)=>active?.rsvps?.find(r=>r.playerId===id)?.status
 const route=planner.routes[alert?.venueId??'']
 return <main className="edition demo">
   <nav className="guide">{steps.map((s,i)=><button disabled={a.authBusy} key={s} aria-current={step===i?'step':undefined} onClick={()=>guide(i)}>{i+1}. {s}</button>)}
     <button disabled={a.authBusy} onClick={()=>change('live')}><RotateCcw size={14}/> Reset Demo</button>
   </nav>
   <div className="split">
    <section className="desk">
     <header><b><span className="seal">XI</span> {a.captain?.name||'Arjun Sharma'} · {a.captain?.teamName||"St. Stephen's XI"}</b>
      <div className="switch"><button disabled={a.authBusy} aria-pressed={live} onClick={()=>change('live')}>LIVE CAMS</button><button disabled={a.authBusy} aria-pressed={!live} onClick={()=>change('replay')}>REPLAY 2024</button></div>
     </header>
     <article id="call" tabIndex={-1}>
      <small>{live?(planner.liveData?.fallbackUsed?'CAMS FALLBACK':'CAMS · 11 KM MODEL'):'CPCB · 09:00 IST · '+draft?.snapshotId?.slice(6,16)}</small>
      <h2>{draft?draft.headline:live&&planner.failed?'CAMS unavailable. Try replay.':'Preparing the call…'}</h2>
      {draft&&<div className="mono">PM2.5 {draft.pm25Ugm3?.toFixed(1)??'—'} µg/m³ · {travel(draft)}</div>}
      {!live&&<p role="status">{outage?'Wazirpur offline · ':tie?'Pitampura and Ashok Vihar share site_1434. ':''}{reason}</p>}
      <div className="actions">
       <button disabled={a.authBusy} aria-pressed={!live&&tie} onClick={()=>change('replay',!tie)}>Test Wazirpur Tie</button>
       <button disabled={a.authBusy} className="danger" aria-pressed={!live&&outage} onClick={()=>change('replay',false,!outage)}>Simulate Outage</button>
       <button disabled={!draft} onClick={coach}>Ask AI Coach</button>
      </div>
     </article>
     <button id="send" className={'solid '+(step===2?'highlight':'')} disabled={!draft||busy} onClick={send}>Dispatch to 14 Players</button>
     {a.authError&&<div role="alert">{a.authError}</div>}
     <h3>Live squad attendance</h3>
     <div aria-live="polite">{players.map(p=>{
       const status=statusFor(p.playerId)
       return <div key={p.playerId} className="player"><b>{p.playerName}<small>{p.role}</small></b><span>{p.originLabel}</span><span className={'tag '+(status??'pending')}>{status?responses[status]:'Awaiting'}</span></div>
     })}</div>
    </section>
    <section className="phone">
     <header>09:00 <i/> 5G</header>
     <h3><MessageCircle size={18}/> Overcast XI</h3>Rohan Verma · DU North Campus
     <article>
      <small>{active?'DISPATCHED':'PREVIEW'} · {alert?.mode==='REPLAY'?'CPCB REPLAY':'CAMS MODEL'}</small>
      <h2>{alert?shortGroundName(alert.venueId)+' · '+alert.slotHour+':00':'Practice alert'}</h2>
      <p>{alert?.venueName}</p>
      <b className="mono">{route?.source==='OSRM_LIVE'?'OSRM':'Saved OSM'} · {travel(alert,true)}</b>
      <p>CPCB/CAMS proxy only — not pitch safety</p>
     </article>
     <p role="status">{active?'Your captain is collecting replies.':'Tap "Dispatch to 14 Players" on the left →'}</p>
     <div id="respond" tabIndex={-1} className={step===3?'highlight':''}>
      {(Object.keys(responses) as RsvpSubmit['status'][]).map(status=><button key={status} disabled={!alert||busy} aria-pressed={statusFor('rohan')===status} onClick={()=>respond(status)}>{responses[status]}</button>)}
     </div>
     <button disabled={!alert} onClick={()=>alert&&a.downloadIcs(alert)}><CalendarPlus size={16}/> Add to Calendar (.ics)</button>
    </section>
   </div>
   <div style={{marginTop:24}}>
     <ModelPipelineTheater
       compact
       mode={planner.dataMode}
       liveData={planner.liveData}
       snapshot={snapshot}
       compare={compare}
       evaluation={evaluation}
       tie={tie}
       outage={outage}
       reducedMotion={reducedMotion}
     />
   </div>
 </main>
}
