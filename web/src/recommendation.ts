import type {CompareResponse,SaveDecisionInput,LiveGroundSlot,LiveTelemetryResponse} from '@overcast-xi/shared'
import type {Planner} from './usePlanner'
export function verdict(d:LiveTelemetryResponse,b:LiveGroundSlot){
 const base=d.groundSlots.find(x=>x.venueId===b.venueId&&x.slotHour===11)?.pm25Ugm3
 const delta=base!=null&&b.pm25Ugm3!=null?Number((b.pm25Ugm3-base).toFixed(2)):null
 return {headline:(b.slotHour===11?'Start at ':'Wait until ')+b.slotHour+':00',gain:delta===null?'':(delta<0?'−':delta>0?'+':'')+Math.abs(delta)+' µg/m³ · CAMS model'}
}
export function recommendation(p:Planner,c:CompareResponse|null,id:string):SaveDecisionInput|undefined{
 const live=p.dataMode==='live',d=p.liveData,b=d?.bestSlot
 const slot=live?b:c?.action
 if(!slot||(!live&&!c))return
 const {venueId,venueName,slotHour}=slot
 const route=p.routes[venueId]
 const pm25Ugm3=live?b?.pm25Ugm3??null:c!.options.find(x=>x.venueId===venueId&&x.slotHour===slotHour)?.pointEstimate??null
 const headline=live&&b&&d?verdict(d,b).headline+' · '+venueName:c!.headline
 const whatsappMessage=live?['Practice · '+b!.slotHour+':00 IST · '+venueName, 'Call: '+verdict(d!,b!).headline, 'CAMS model · PM2.5 '+(pm25Ugm3??'—')+' µg/m³',route&&p.origin.label+' · '+route.distanceKm.toFixed(1)+' km · '+Math.ceil(route.durationMin)+' min'].filter(Boolean).join('\n'):c!.shareNote
 return {mode:live?'LIVE_MODELLED':'REPLAY',snapshotId:live?null:id,requestId:live?d!.requestId:c!.requestId,venueId,venueName,slotHour,headline:headline.slice(0,240),pm25Ugm3,originLabel:p.origin.label,routeDistanceKm:route?.distanceKm??null,routeDurationMin:route?.durationMin??null,whatsappMessage:whatsappMessage.slice(0,1200),rsvps:[],status:'DISPATCHED'}
}
