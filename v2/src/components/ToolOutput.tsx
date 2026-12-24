import { uiText } from '../shared/localization'
import {StepCapture} from './DisplayHistory'
import {ScreenSteps} from './ScreenSteps'
import {useRef,useState} from 'react'
import {ChevronDown,Copy} from 'lucide-react'
import {errorText} from '../shared/identity'
import {short} from '../shared/messages'
import type {Message} from '../shared/types'
import {localPage,outputLimit,outputPageSize} from '../shared/toolOutput'
import {get,toast} from '../store'
import {Button,Spinner,copy,useResource} from './ui'

const partial='Only a preview was recorded. The full output is unavailable.'
async function fullOutput(call:Message){
 if(call.outputToken)return (await window.hq.call('toolOutput',{token:call.outputToken,full:true})).text
 if(call.partialOutput||call.result?.endsWith('… (truncated)'))throw Error(partial)
 return call.result||''
}
async function copyIfCurrent(read:()=>Promise<string>){
 const key=get().key
 const reply=get().reply?.key
 try{
  const value=await read()
  if(get().key!==key||get().reply?.key!==reply)return
  await copy(value)
 }catch(e){toast(e)}
}
export function CopySteps({rows,notes=[]}:{rows:Message[];notes?:Message[]}){
 const [busy,working]=useState(false)
 async function all(){
  if(busy)return
  working(true)
  await copyIfCurrent(async()=>{
    const pieces:string[]=[]
    let size=0
    for(const m of [...notes,...rows].sort((a,b)=>a.time-b.time)){
      if(m.args?.endsWith('… (truncated)'))throw Error('A step’s input is incomplete. Copy the steps individually.')
      const block=[m.name||m.text,m.args,await fullOutput(m)].filter(Boolean).join('\n')
      size+=new TextEncoder().encode(block).byteLength+2
      if(size>outputLimit)throw Error('These steps are too large to copy together. Copy them individually.')
      pieces.push(block)
    }
    return pieces.join('\n\n')
  })
  working(false)
 }
 return <button type="button" className="copy-steps" disabled={busy} onClick={()=>void all()}>
   {busy?<Spinner/>:<Copy size={13}/>} {uiText("Copy all steps")}
 </button>
}

export function ToolValue({label,value,call}:{label:'Input'|'Output';value:string;call?:Message}){
 const [offsets,go]=useState([0])
 const [copying,working]=useState(false)
 const offset=offsets.at(-1)!
 const pre=useRef<HTMLPreElement>(null)
 const token=call?.outputToken
 const {value:page,error,loading,reload}=useResource(async()=>token?
   window.hq.call('toolOutput',{token,offset}):localPage(value,offset),[token,value,offset])
 const partialValue=!token&&(call?.partialOutput||value.endsWith('… (truncated)'))
 const pages=page?.total?Math.ceil(page.total/outputPageSize):undefined
 const count=page?.total?.toLocaleString()
 const text=page?.text??(!offset&&!loading?value:'')
 function turn(offsets:number[]){
   go(offsets)
   pre.current?.scrollTo(0,0)
 }
 return <div className="tool-value">
   <div>
     <small>{uiText(label)}{count&&(page?.next||offset)?' · '+count+' characters':''}</small>
     <Button plain icon={Copy} size={14} label={'Copy '+label.toLowerCase()} disabled={copying||!!partialValue}
       onClick={async()=>{
         working(true)
         await copyIfCurrent(async()=>call?fullOutput(call):value)
         working(false)
       }}/>
   </div>
   {loading&&<small role="status">{uiText("Loading")} {label.toLowerCase()}…</small>}
   {error&&<p role="alert">{errorText(error)} <button className="link" onClick={reload}>{uiText("Retry")}</button></p>}
   {partialValue&&<small role="status">{partial}</small>}
   {text&&<pre tabIndex={0} ref={pre} role="region" aria-label={uiText(label)}>{text}</pre>}
   {(offset>0||page?.next!=null)&&<div className="output-pager" role="group" aria-label={label+' pages'}>
     <button className="link" type="button" disabled={!offset||loading} onClick={()=>turn(offsets.slice(0,-1))}>{uiText("Previous")}</button>
     <span aria-live="polite">{uiText("Page")} {offsets.length}{pages&&pages>=offsets.length?' of '+pages:''}</span>
     <button className="link" type="button" disabled={loading||page?.next==null} onClick={()=>page?.next!=null&&turn([...offsets,page.next])}>{uiText("Next")}</button>
   </div>}
 </div>
}

export function StepDisclosure({call:m}:{call:Message}){
 const [open,set]=useState(false)
 return <details data-mid={m.id} onToggle={e=>set(e.currentTarget.open)}>
    <summary>
      {m.name||m.text}
      {m.outcomeUnknown?" · " + uiText("Outcome unknown"):m.toolFailed?" " + uiText("· Failed"):m.stopped?" " + uiText("· Stopped"):m.outcomeUnavailable?" " + uiText("· Result unavailable"):''}
      <span>{short(m.args??m.result??'',52)}</span>
      <ChevronDown size={13}/>
    </summary>
    {open&&<>
      {m.outcomeUnknown&&<small role="status">{uiText("It may have gone through. Check the app before trying again.")}</small>}
      {m.outputWarning&&<small role="status">{m.outputWarning}</small>}
      {m.screenCapture&&<StepCapture token={m.screenCapture}/>}
      <ScreenSteps call={m}/>
      {m.args&&<ToolValue label="Input" value={m.args}/>}
      {(m.result||m.outputToken||m.partialOutput)&&<ToolValue key={m.outputToken||m.id} label="Output" value={m.result||''} call={m}/>}
      {m.outcomeUnavailable&&<small>{uiText("This gateway supplied the step without its result. Check the original before trying again.")}</small>}
      {!m.outcomeUnavailable&&!m.args&&!m.result&&!m.outputToken&&!m.partialOutput&&!m.stopped&&!m.toolFailed&&<small>{m.pending?uiText("Running…"):uiText("Completed")}</small>}
    </>}
 </details>
}
