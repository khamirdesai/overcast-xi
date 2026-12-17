import {useState} from 'react'
import type {SaveDecisionInput} from '@overcast-xi/shared'
import type {useCaptain} from '../useCaptain'
import {venues} from '../usePlanner'
import {CAMPUS_ORIGINS} from '../data/delhiRoutes'
import {shortGroundName} from './PlannerSidebar'
import {Drawer,CopyBrief} from './Drawer'
const tabs=['Team Profile','Dispatches','Account']
export function CaptainDrawer({account:a,draft,dispatch,close}:{account:ReturnType<typeof useCaptain>,draft?:SaveDecisionInput,dispatch:boolean,close:()=>void}){
 const c=a.captain
 const [tab,select]=useState(dispatch?1:0)
 const [create,toggle]=useState(false)
 const [message,set]=useState('')
 const names=<><label>Name<input name="name" required maxLength={80} defaultValue={tab===0?c?.name:''}/></label><label>Team Name<input name="teamName" required maxLength={80} defaultValue={tab===0?c?.teamName:''}/></label></>
 return <Drawer title="Captain HQ" close={close}>
 <div className="choices">{tabs.map((t,i)=><button key={t} aria-pressed={tab===i} onClick={()=>{select(i);set('')}}>{t}</button>)}</div>
 {a.authError&&<span role="alert">{a.authError}</span>}
 <div role="status">{a.authBusy?'Syncing…':message}</div>
 {tab===0&&(c?<form key={c.captainId} onSubmit={async e=>{
 e.preventDefault();const f=new FormData(e.currentTarget)
 set(await a.saveProfile({name:String(f.get('name')),teamName:String(f.get('teamName')),homeGround:String(f.get('home')),defaultSlotHour:Number(f.get('hour')),defaultOriginId:String(f.get('origin')),squadSize:Number(f.get('size')),bookedGrounds:f.getAll('grounds').map(String)})?'Profile saved · Planner updated':'')
 }}>{names}
 <label>Home Ground<select name="home" defaultValue={c.homeGround}>{venues.map(v=><option key={v} value={v}>{shortGroundName(v)}</option>)}</select></label>
 <label>Default Slot<select name="hour" defaultValue={c.defaultSlotHour}>{[11,12,13].map(h=><option key={h} value={h}>{h}:00 IST</option>)}</select></label>
 <label>Default Origin<select name="origin" defaultValue={c.defaultOriginId}>{CAMPUS_ORIGINS.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
 <label>Squad Size<input name="size" type="number" required min={1} max={40} defaultValue={c.squadSize}/></label>
 <fieldset><legend>Booked Grounds</legend>{venues.map(v=><label key={v}><input type="checkbox" name="grounds" value={v} defaultChecked={c.bookedGrounds.includes(v)}/>{shortGroundName(v)}</label>)}</fieldset>
 <button className="mint" disabled={a.authBusy}>Save</button></form>:<button onClick={()=>select(2)}>Open Account</button>)}
 {tab===1&&<>
 <b>WhatsApp Brief</b>
 {draft?<><article>{draft.whatsappMessage}</article>
 <button className="mint" disabled={!c||a.authBusy} onClick={async()=>set(await a.dispatchDecision(draft)?'Dispatch saved. Share the brief in WhatsApp.':'')}>Dispatch &amp; Save</button>
 <div className="choices"><CopyBrief text={draft.whatsappMessage}/><button onClick={()=>a.downloadIcs(draft)}>Download .ics</button></div></>:'Waiting for recommendation…'}
 <b>Saved decisions</b>{!a.decisions.length&&'No dispatches yet.'}
 {a.decisions.map(d=><article key={d.decisionId}><small>{d.createdAtIst} · {d.mode}</small><h3>{d.venueName} · {d.slotHour}:00</h3>{d.headline}<p>requestId · {d.requestId}</p><div className="choices"><CopyBrief text={d.whatsappMessage}/><button onClick={()=>a.downloadIcs(d)}>Download .ics</button><button disabled={a.authBusy} onClick={()=>a.removeDecision(d.decisionId)}>Delete</button></div></article>)}</>}
 {tab===2&&<>
 {c&&<small>{c.email} · {a.authMode}</small>}
 <button disabled={a.authBusy} onClick={async()=>{if(await a.useDemo())select(0)}}>Switch to Demo Captain</button>
 <form key={String(create)} onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget),email=String(f.get('email')),password=String(f.get('password'))
 if(await (create?a.register(email,password,String(f.get('name')),String(f.get('teamName'))):a.login(email,password)))select(0)}}>
 {create&&names}
 <label>Email<input type="email" name="email" required maxLength={120}/></label>
 <label>Password<input type="password" name="password" minLength={6} maxLength={120} required/></label>
 <button disabled={a.authBusy} className="mint">{create?'Create Team Account':'Sign In'}</button></form>
 <button onClick={()=>toggle(!create)}>{create?'Sign In':'Create Team Account'}</button></>}
 </Drawer>
}
