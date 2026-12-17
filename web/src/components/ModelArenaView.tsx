import {useState} from 'react'
import type {EvaluationBundle} from '../api'

const methods=[
 ['unchanged','Unchanged','Keep Pitampura at 11:00 regardless of the forecast.'],
 ['A','Rule A','Carry the last available concentration forward to every slot.'],
 ['B','Rule B','Use the median for the same hour over the previous 21 days.'],
 ['C','Rule C','Add the median paired change over 21 days to the latest reading.'],
 ['R','Rule R','Fit ridge regression to causal lag features with an L2 penalty.'],
 ['D_raw','Model D Raw','Rank options by the XGBoost median prediction without a gain screen.'],
 ['E_raw','Model E Spatial','Test the effect of including neighbouring station features.'],
 ['selected_calibrated_margin5','Calibrated D','Switch only if the estimated improvement exceeds the November threshold plus the practical margin.']
]
const fmt=(v:unknown)=>typeof v==='number'?v.toFixed(1):'—'
export function ModelArenaView({evaluation:e,reducedMotion}:{evaluation:EvaluationBundle,reducedMotion:boolean}){
 const [stage,setStage]=useState(0)
 const [selected,select]=useState(7)
 const dec=e.decemberHoldout,nov=e.novemberCalibration
 const rows=methods.map(([key,name,logic])=>({key,name,logic,d:dec[key],o:e.octoberSelection.scores[key]??e.octoberSelection.scores[key.replace('_raw','')]}))
 const current=rows[selected],cal=rows[7].d
 const stages=[
 ['Ingest 60m','At 09:00 IST, the 60-minute publication delay limits inputs to intervals ending by 08:00. Later readings stay sealed.'],
 ['Distance & Age|Gates','Check monitor distance and observation freshness before ranking the three grounds. December has '+cal?.scorableDays+' scorable mornings.'],
 ['Shared Dedupe','Pitampura and Ashok Vihar share Wazirpur. Nine venue slots represent six unique station-hours.'],
 ['XGBoost|q10/q50/q90','Rank by q50 and retain q10–q90 for uncertainty. Raw December MAE was '+fmt(rows[5].d?.pm25MaeUgm3)+' µg/m³.'],
 ['Nov Conformal|Screen T='+fmt(nov.thresholdT),'Rank '+nov.rankK+' across '+nov.nScorableNovDays+' November mornings sets the gain threshold. Add '+e.spec.practicalMargin+' µg/m³ before switching.'],
 ['Captain Verdict',cal?.switches+' December switches, '+cal?.harmfulSwitches+' harmful. Keeping the incumbent still incurred '+fmt(cal?.meanRegretUgm3)+' µg/m³ mean regret.']
 ]
 const xmax=Math.ceil(Math.max(20,...rows.map(r=>Number(r.d?.pm25MaeUgm3??0)))/20)*20
 const ymax=Math.ceil(Math.max(10,...rows.map(r=>Number(r.d?.meanRegretUgm3??0)))/10)*10
 const points=rows.map(({d})=>({x:d?.pm25MaeUgm3==null?585:58+460*Number(d.pm25MaeUgm3)/xmax,y:245-210*Number(d?.meanRegretUgm3)/ymax}))
 const a=points[5],b=points[7]
 return <section className="panel-card arena controls">
 <h2>From morning readings to a practice decision</h2>
 <div className="pipeline"><svg viewBox="0 0 1080 86">
 <path d="M80 43H1000" stroke="#42778d" strokeWidth="2"/>
 {!reducedMotion&&stages.slice(1).map((_,i)=><circle key={i} r="3" fill="#34D399"><animateMotion dur="1.6s" repeatCount="indefinite" path={`M${80+i*180} 43h180`}/></circle>)}
 {stages.map(([title],i)=><g key={title} transform={`translate(${i*180} 6)`} role="button" tabIndex={0} aria-pressed={stage===i} onClick={()=>setStage(i)} onKeyDown={ev=>{if(['Enter',' '].includes(ev.key))setStage(i)}}>
 <rect width="154" height="74" rx="9" stroke={stage===i?'#34D399':'#264963'} fill={stage===i?'#103731':'#101c28'}/>
 <text x="77" y="19" fill="#67dfbc">{i+1}.</text>
 {title.split('|').map((line,j)=><text key={line} x="77" y={40+j*17}>{line}</text>)}</g>)}
 </svg></div>
 <p>{stages[stage][1]}</p>
 <h2>December accuracy vs decision regret</h2>
 <div className="arena-body">
 <svg viewBox="0 0 620 304" aria-label="December MAE versus mean regret, lower is better">
 <rect x="58" y="140" width="230" height="105" fill="#103731"/>
 <text x="173" y="161" fill="#6ee7b7">Decision-Useful Zone</text>
 {[0,1,2,3,4].map(i=><g key={i}>
 <path d={`M58 ${245-i*52.5}h460 M${58+i*115} 35v210`} stroke="#547087" opacity=".36"/>
 <text x={58+i*115} y="267">{i*xmax/4}</text><text x="39" y={249-i*52.5}>{i*ymax/4}</text></g>)}
 <text x="585" y="267">N/A</text><text x="286" y="294">PM2.5 MAE (µg/m³)</text><text transform="translate(13 141) rotate(-90)">Mean regret (µg/m³)</text>
 <defs><marker id="tip" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#34D399"/></marker></defs>
 {Number.isFinite(a.y+b.y)&&<path d={`M${a.x} ${a.y} Q${a.x+90} ${(a.y+b.y)/2} ${b.x+10} ${b.y+4}`} fill="none" stroke="#34D399" strokeWidth="2" markerEnd="url(#tip)"/>}
 {points.map(({x,y},i)=>{
   if(!Number.isFinite(y))return null
   const dx=i===3?-9:i===5?4:i===6?12:0
   const dy=i===6?16:-12
   return <g key={i} onMouseEnter={()=>select(i)} onClick={()=>select(i)}>
 <title>{rows[i].name}</title><circle cx={x} cy={y} r={selected===i?10:7} fill={selected===i?'#34D399':'#f59e0b'} stroke="#09121a"/>
 <text x={x+dx} y={y+dy}>{i+1}</text></g>})}
 </svg>
 <div><div className="model-list">{rows.map(({name},i)=><button key={name} onMouseEnter={()=>select(i)} onFocus={()=>select(i)} onClick={()=>select(i)} aria-pressed={selected===i}>{i+1}. {name}</button>)}</div>
 <h3>{current.name}</h3><p>{current.logic}</p>
 <table><thead><tr>{['Split','MAE','Regret','Switches','Harmful'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{[current.o,current.d].map((r,i)=><tr key={i}><td>{i?'Dec':'Oct'}</td><td>{fmt(r?.pm25MaeUgm3)}</td><td>{fmt(r?.meanRegretUgm3)}</td><td>{String(r?.switches??'—')}</td><td>{String(r?.harmfulSwitches??'—')}</td></tr>)}</tbody></table>
 <small>MAE and regret in µg/m³. A dash indicates unavailable results.</small>
 <p className="text-mint">Raw D → Calibrated D · {String(cal?.harmfulSwitches)} harmful switches under Dec drift</p>
 </div></div></section>
}
