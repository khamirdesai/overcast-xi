import {useState} from 'react'
import type {CoachQuestionRequest,CoachAnswerResponse} from '@overcast-xi/shared'
import {askCaptainCoach} from '../api'
import {Drawer,CopyBrief} from './Drawer'
export function CoachDrawer({context,close}:{context:Omit<CoachQuestionRequest,'question'>,close:()=>void}){
 const [answer,set]=useState<CoachAnswerResponse>()
 const [busy,wait]=useState(false),[error,fail]=useState(false),[question,edit]=useState('')
 async function ask(q:string){
 wait(true);edit(q);fail(false);set(undefined)
 try{set(await askCaptainCoach({...context,question:q.trim()}))}catch{fail(true)}finally{wait(false)}
 }
 return <Drawer title="Overcast AI Coach" close={close}>
 <span className="engine">{answer?.engine==='AWS_BEDROCK_CONVERSE'?'AWS Bedrock · Nova Lite':'Policy Explainer · Grounded'}</span>
 <b>{context.contextSummary.headline}</b>
 {['Why did Ashok Vihar tie?','Should we wait until 13:00?','What if Wazirpur drops offline?','Draft squad WhatsApp brief'].map(q=><button key={q} disabled={busy} onClick={()=>ask(q)}>{q}</button>)}
 <form onSubmit={e=>{e.preventDefault();void ask(question)}}><input aria-label="Question" placeholder="Ask about this decision" maxLength={400} value={question} onChange={e=>edit(e.target.value)}/><button className="mint" disabled={busy||question.trim().length<2}>{busy?'Checking…':'Submit'}</button></form>
 {error&&<span role="alert">Coach unavailable. Try again.</span>}
 {answer&&<div aria-live="polite"><p>{answer.answer}</p><ul>{answer.bulletPoints.map((b,i)=><li key={i}>{b}</li>)}</ul><article>{answer.whatsappDraft}</article><CopyBrief text={answer.whatsappDraft}/><p>{answer.groundedDisclaimer}</p></div>}
 </Drawer>
}
