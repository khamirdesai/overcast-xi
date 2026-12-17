import maplibregl from 'maplibre-gl'
import {ARTERIAL_CORRIDORS} from '../data/delhiRoutes'
import {CRICKET_TURF_GEOJSON,LANDMARKS_3D_GEOJSON} from '../data/delhiLandmarks'

type Point=[number,number]
export function along(path:Point[]){
 const lengths=[0]
 for(let i=1;i<path.length;i++){
 const [x,y]=path[i], [a,b]=path[i-1]
 lengths.push(lengths[i-1]+Math.hypot((x-a)*Math.cos(y*Math.PI/180),y-b))
 }
 return (fraction:number):Point=>{
 const d=fraction*lengths[lengths.length-1]
 let lo=0,hi=path.length-1
 while(hi-lo>1){const mid=(lo+hi)>>1;if(lengths[mid]<d)lo=mid;else hi=mid}
 const t=(d-lengths[lo])/(lengths[hi]-lengths[lo]||1)
 const [x,y]=path[lo],[a,b]=path[hi]
 return [x+(a-x)*t,y+(b-y)*t]
 }
}
const roads=ARTERIAL_CORRIDORS.map(c=>along(c.coordinates))
export function traffic(time:number):GeoJSON.FeatureCollection{
 return {type:'FeatureCollection',features:roads.flatMap((sample,i)=>[0,1,2].map(j=>({
 type:'Feature' as const,properties:{color:j===1?'#65796D':'#94A3B8'},geometry:{type:'Point' as const,coordinates:sample((time/(54000+7000*i)+j/3+i*.17)%1)}
 })))}
}
export const empty:GeoJSON.FeatureCollection={type:'FeatureCollection',features:[]}
export function addScene(map:maplibregl.Map,day:boolean){
 for(const [source,data] of Object.entries({turf:CRICKET_TURF_GEOJSON,landmarks:LANDMARKS_3D_GEOJSON,towers:empty,rings:empty,traffic:traffic(0),route:empty}))
 map.addSource(source,{type:'geojson',data,lineMetrics:source==='route'})
 map.addLayer({id:'overcast-turf',source:'turf',type:'fill',paint:{'fill-color':['match',['get','kind'],'pitch','#FAD493','lake','#D7E2E4','#2E8B57']}})
 map.addLayer({id:'overcast-traffic',source:'traffic',type:'circle',paint:{'circle-color':['get','color'],'circle-radius':3,'circle-blur':.55,'circle-opacity':.85}})
 map.addLayer({id:'overcast-route-casing',source:'route',type:'line',paint:{'line-width':10,'line-color':day?'#FFFFFF':'#060B11'}})
 map.addLayer({id:'overcast-route-line',source:'route',type:'line',paint:{'line-width':4.5,'line-gradient':['interpolate',['linear'],['line-progress'],0,day?'#146C43':'#00E5FF',1,day?'#146C43':'#3DFFB0']}})
 map.addLayer({id:'overcast-route-dash',source:'route',type:'line',paint:{'line-width':1.8,'line-color':'#F2EFE9','line-dasharray':[3,5]}})
 map.addLayer({id:'overcast-pm25-rings',source:'rings',type:'circle',paint:{'circle-radius':21,'circle-blur':.65,'circle-color':['get','color'],'circle-opacity':.45,'circle-pitch-alignment':'map'}})
 for(const source of ['landmarks','towers'])map.addLayer({id:source==='towers'?'overcast-pm25-towers':'overcast-landmarks',source,type:'fill-extrusion',paint:{'fill-extrusion-color':day&&source==='landmarks'?'#CFC3AE':['get','color'],'fill-extrusion-height':['get','height'],'fill-extrusion-base':['coalesce',['get','base'],0]}})
}

export function interpolate(points:{hourIst:number,value:number|null}[],hour:number,fallback:number|null){
 let left,right
 for(const p of points){
 if(p.value==null)continue
 if(p.hourIst<=hour&&(!left||p.hourIst>left.hourIst))left=p
 if(p.hourIst>=hour&&(!right||p.hourIst<right.hourIst))right=p
 }
 if(!left||!right)return fallback
 return left.value!+(right.value!-left.value!)*(hour-left.hourIst)/(right.hourIst-left.hourIst||1)
}
export function light(hour:number){
 const t=hour<=9?(hour-6)/3:Math.min(1,(hour-9)/4.5)
 const [a,b]=hour<=9?[[255,179,107],[203,213,225]]:[[203,213,225],[234,244,255]]
 return {anchor:'map' as const,position:[1.5,90+(hour-6)*12,Math.max(18,78-(hour-6)*8)] as [number,number,number],color:'#'+a.map((v,i)=>Math.round(v+(b[i]-v)*t).toString(16).padStart(2,'0')).join(''),intensity:.48}
}
