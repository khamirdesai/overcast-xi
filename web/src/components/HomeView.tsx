import { ArrowUpRight, Clock3, RadioTower, Send, Users } from 'lucide-react'
import type { WorkspaceTab } from '../App'
import type { LiveTelemetryResponse } from '@overcast-xi/shared'

const stories = [
  [Clock3,'09:00 Plan','Compare three grounds and three practice hours.','planner'],
  [RadioTower,'Proxy Check','See why two grounds can share one reading.','holdout'],
  [Send,'Squad Dispatch','Send the call from the captain’s desk.','agents'],
  [Users,'Player RSVP','Review the evidence behind the invitation.','holdout']
] as const

export function HomeView({go,data}:{go:(tab:WorkspaceTab)=>void,data:LiveTelemetryResponse|null}){
  const station=data?.stations.find(s=>s.currentPm25!=null)
  return <main className="home edition">
    <div className="eyeline">
      <span className="tag"><i/> LIVE · NW DELHI AIR TWIN</span>
      {data&&station&&<span className="mono">{data.fallbackUsed?'Fallback · ':''}CAMS · {station.stationName.split(',')[0]} · PM2.5 {station.currentPm25?.toFixed(1)} µg/m³ · Wind {data.weather.windSpeedKmh??'—'} km/h</span>}
    </div>
    <h1>Would changing our <em>hour</em> help more than changing our <em>ground?</em></h1>
    <p>Compare Delhi’s air and travel times, choose a cricket practice slot and get the squad’s replies.</p>
    <div className="actions">
      <button className="solid" onClick={()=>go('agents')}>Launch Voice &amp; Task Agents →</button>
      <button onClick={()=>go('explore')}>Global Clean Air Explore</button>
      <button onClick={()=>go('planner')}>Open 3D Practice Studio</button>
    </div>
    <div className="proof">{[['68,210','CPCB rows'],['28/31','Dec holdout'],['0','harmful switches'],['1.60–2.60','km links']].map(([n,label])=><div key={label}><strong>{n}</strong> {label}</div>)}</div>
    <div className="stories">{stories.map(([Icon,title,body,tab],i)=><button key={title} onClick={()=>go(tab)}>
      <span><Icon size={19}/> 0{i+1} <ArrowUpRight size={17}/></span>
      <strong>{title}</strong>{body}
    </button>)}</div>
  </main>
}
