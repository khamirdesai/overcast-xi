import {useState,useEffect,useRef} from 'react'
import type {RsvpSubmit,CaptainAuthRequest,CaptainAuthResponse,CaptainProfileUpdate,SaveDecisionInput,SavedDecisionRecord} from '@overcast-xi/shared'
import * as api from './api'

const key='overcast_captain_token'
function downloadIcs(d:SaveDecisionInput|SavedDecisionRecord){
 const now=new Date()
 const day=d.snapshotId?.match(/\d{4}-\d\d-\d\d/)?.[0]??new Date(+now+19800000).toISOString().slice(0,10)
 const start=new Date(day+'T'+String(d.slotHour).padStart(2,'0')+':00:00+05:30')
 const stamp=(date:Date)=>date.toISOString().replace(/[-:]/g,'').split('.')[0]+'Z'
 const escapeText=(s:string)=>s.replace(/[\\;,]/g,'\\$&').replace(/\r\n?|\n/g,'\\n')
 const encoder=new TextEncoder()
 function fold(s:string){
 let out='',size=0
 for(const char of s){
 const n=encoder.encode(char).length
 if(size+n>75){out+='\r\n ';size=1}
 out+=char;size+=n
 }
 return out
 }
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Overcast XI//Practice//EN','BEGIN:VEVENT','UID:'+encodeURIComponent('decisionId'in d?d.decisionId:d.requestId)+'@overcast-xi','DTSTAMP:'+stamp(now),'DTSTART:'+stamp(start),'DURATION:PT1H','SUMMARY:'+escapeText('Practice · '+d.venueName),'LOCATION:'+escapeText(d.venueName),'DESCRIPTION:'+escapeText(d.whatsappMessage),'END:VEVENT','END:VCALENDAR','']
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([lines.map(fold).join('\r\n')],{type:'text/calendar;charset=utf-8'}))
 a.download='practice-'+day+'.ics';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}

export function useCaptain(){
 const [session,setSession]=useState<CaptainAuthResponse>()
 const [decisions,setDecisions]=useState<SavedDecisionRecord[]>([])
 const [authBusy,busy]=useState(true)
 const [authError,error]=useState('')
 const token=session?.token??''
 async function run(fn:()=>Promise<void>){
 busy(true);error('')
 try{await fn();return true}catch(e){error(String(e).slice(0,220));return false}finally{busy(false)}
 }
 async function activate(s:CaptainAuthResponse){
 setSession(s);setDecisions([])
 try{localStorage.setItem(key,s.token);localStorage.setItem(key+'_mode',s.authMode)}catch{}
 setDecisions((await api.fetchSavedDecisions(s.token)).decisions)
 }
 const auth=(req:CaptainAuthRequest)=>run(async()=>activate(await api.captainAuth(req)))
 const useDemo=()=>auth({action:'demo'})
 const started=useRef(false)
 useEffect(()=>{
 if(started.current)return
 started.current=true
 void run(async()=>{
 let saved='',mode=''
 try{saved=localStorage.getItem(key)??'';mode=localStorage.getItem(key+'_mode')??''}catch{}
 if(saved){
 const captain=await api.fetchCaptainProfile(saved).catch(e=>{
   if(/^HTTP (401|403)/.test(e.message)){
     try{localStorage.removeItem(key);localStorage.removeItem(key+'_mode')}catch{}
     return undefined
   }
   throw e
 })
 if(captain)return activate({captain,token:saved,authMode:mode==='AWS_COGNITO_JWT'?'AWS_COGNITO_JWT':'LOCAL_HMAC_SESSION'})
 }
 await activate(await api.captainAuth({action:'demo'}))
 })
 },[])
 async function persist(save:()=>Promise<SavedDecisionRecord>):Promise<SavedDecisionRecord|null>{
   let saved:SavedDecisionRecord|null=null
   await run(async()=>{
     const record=await save()
     saved=record
     setDecisions(prev=>[record,...prev.filter(d=>d.decisionId!==record.decisionId)])
   })
   return saved
 }
 return {captain:session?.captain,token,authMode:session?.authMode,decisions,authBusy,authError,useDemo,downloadIcs,
 login:(email:string,password:string)=>auth({action:'login',email,password}),
 register:(email:string,password:string,name:string,teamName:string)=>auth({action:'register',email,password,name,teamName}),
 saveProfile:(patch:CaptainProfileUpdate)=>run(async()=>{if(session)setSession({...session,captain:await api.updateCaptainProfile(token,patch)})}),
 dispatchDecision:(input:SaveDecisionInput)=>persist(()=>api.saveDecision(token,input)),
 submitRsvp:(id:string,rsvp:RsvpSubmit)=>persist(()=>api.submitSquadRsvp(token,id,rsvp)),
 removeDecision:(id:string)=>run(async()=>{await api.deleteDecision(token,id);setDecisions(prev=>prev.filter(d=>d.decisionId!==id))})
 }
}
