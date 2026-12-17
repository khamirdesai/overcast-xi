import {useEffect,useRef,useState,type ReactNode} from 'react'
import {X} from 'lucide-react'
export function Drawer({title,close,children}:{title:string,close:()=>void,children:ReactNode}){
 const ref=useRef<HTMLDialogElement>(null)
 useEffect(()=>{const el=ref.current!;el.showModal();return()=>el.close()},[])
 return <dialog ref={ref} aria-label={title} className="drawer" onCancel={close} onClick={e=>{if(e.target===ref.current)close()}}>
 <section><header><h2>{title}</h2><button aria-label="Close" onClick={close}><X size={16}/></button></header>{children}</section></dialog>
}
export function CopyBrief({text}:{text:string}){
 const [status,set]=useState('')
 useEffect(()=>{if(status){const id=setTimeout(()=>set(''),2000);return()=>clearTimeout(id)}},[status])
 return <button type="button" aria-live="polite" onClick={async()=>{try{await navigator.clipboard.writeText(text);set('Copied')}catch{set('Select and copy manually')}}}>{status||'Copy Brief'}</button>
}
