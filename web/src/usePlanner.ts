import {useState,useEffect,useRef} from 'react'
import type {LiveTelemetryResponse,RouteResponse} from '@overcast-xi/shared'
import {fetchDrivingRoute,fetchLiveTelemetry} from './api'
import {CAMPUS_ORIGINS,PRECOMPUTED_ROUTES} from './data/delhiRoutes'

export const venues=['pitampura','ashok_vihar_mdcsc','rohini_s14']
export function weatherText({weather:w}:LiveTelemetryResponse){
 const dir=w.windDirDeg==null?'':['N','NE','E','SE','S','SW','W','NW'][Math.round(w.windDirDeg/45)%8]
 return `${w.tempC?.toFixed(0)??'—'}°C · Wind ${w.windSpeedKmh?.toFixed(0)??'—'} km/h ${dir}`
}
type Origin=typeof CAMPUS_ORIGINS[number]
function offline(origin:Origin):Record<string,RouteResponse>{
 return Object.fromEntries(Object.entries(PRECOMPUTED_ROUTES[origin.id]??{}).map(([venueId,r])=>[venueId,{
 venueId,originLabel:origin.label,originLon:origin.lon,originLat:origin.lat,distanceKm:r.distanceKm,durationMin:r.durationMin,geometry:r.coordinates,source:'PRECOMPUTED_OSM_ROAD' as const
 }]))
}
export function usePlanner(){
 const [dataMode,setMode]=useState<'live'|'replay'>('live')
 const [liveData,setLive]=useState<LiveTelemetryResponse|null>(null)
 const [failed,setFailed]=useState(false)
 const [origin,setOrigin]=useState(CAMPUS_ORIGINS[0])
 const [destination,select]=useState(venues[0])
 const [routes,setRoutes]=useState(()=>offline(origin))
 const [notice,setNotice]=useState('')
 const gps=useRef(0)
 useEffect(()=>{
 let active=true
 const refresh=()=>fetchLiveTelemetry().then(d=>{if(active){setLive(d);setFailed(false)}}).catch(()=>{if(active)setFailed(true)})
 refresh()
 const id=setInterval(refresh,900000)
 return ()=>{active=false;clearInterval(id)}
 },[])
 function choose(o:Origin){
 gps.current++
 setOrigin(o);setRoutes(offline(o));setNotice('')
 }
 function locate(){
 const id=++gps.current
 const deny=()=>{if(id===gps.current)setNotice('Location unavailable. Choose a campus origin.')}
 if(!navigator.geolocation)return deny()
 setNotice('Finding your location…')
 navigator.geolocation.getCurrentPosition(({coords})=>{
 if(id===gps.current)choose({id:'gps',label:'GPS',shortLabel:'GPS',hubName:'GPS',lon:coords.longitude,lat:coords.latitude})
 },deny,{timeout:9000})
 }
 useEffect(()=>{
 let active=true
 for(const v of venues)fetchDrivingRoute(origin.lon,origin.lat,v,origin.label).then(r=>{
 if(!r.geometry?.length||r.geometry.length<2||r.venueId!==v)throw Error()
 if(active)setRoutes(prev=>({...prev,[v]:r}))
 }).catch(()=>{if(active&&origin.id==='gps')setNotice('Some GPS routes unavailable. Try a campus origin.')})
 return ()=>{active=false}
 },[origin])
 return {dataMode,setMode,liveData,failed,origin,choose,locate,notice,routes,destination,select}
}
export type Planner=ReturnType<typeof usePlanner>
