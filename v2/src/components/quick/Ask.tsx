import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import {useEffect,useRef,useState} from 'react'
import {ArrowUp,Mic,Square} from 'lucide-react'
import {get,quickSend,selectBot,set,showInlineAsk,useHQ} from '../../store'
import {record,type Recording} from '../../voice'
import {useLiveTool} from '../../liveTools'
import {quickReply,type QuickAction} from '../../shared/quickActions'
import {errorText,keyFor} from '../../shared/identity'
import {canUseMicrophone} from '../../shared/availability'
import {Button,Dialog} from '../ui'
import {GroupFace} from '../Sidebar'
import {verifyDelivery,verifyFavorite} from './launch'
export function Ask({a,close}:{a:QuickAction;close?:()=>void}){
 const profile=a.bot||''
 const panel=useRef<HTMLDivElement>(null)
 useEffect(()=>panel.current?showInlineAsk(a.id,panel.current):undefined,[a.id,profile])
 const owner=useHQ(s=>s.bots.find(b=>b.id===profile&&!b.hidden&&!b.members))
 const available=useHQ(s=>s.status==='online'&&!s.host?.readOnly)&&!!owner
 const [openChat,open]=useState(a.kind==='quick-ask'&&a.flag!==false)
 const sending=useRef(false)
 const voice=useHQ(s=>canUseMicrophone(s.host,s.prefs))
 const draft=useHQ(s=>s.quickDrafts?.[a.id])
 const text=draft?.profile===profile?draft.text:a.message||''
 function input(value:string|((text:string)=>string)){
   set(s=>{
    const existing=s.quickDrafts?.[a.id]
    return {quickDrafts:{...s.quickDrafts,[a.id]:{profile,text:typeof value==='string'?value:value(existing?.profile===profile?existing.text:a.message||'')}}}
   })
 }
 const [error,fail]=useState(''),[busy,wait]=useState(false),[recording,listen]=useState(false)
 const capture=useRef<Recording|undefined>(undefined)
 const attempt=useRef(0)
 const saved=useHQ(s=>s.quickReplies?.[a.id])
 const answer=saved?.profile===profile?saved:undefined
 const chat=useHQ(s=>s.threads[keyFor(profile)])
 const row=answer && chat?.sid===answer.sid ? quickReply(chat.rows,answer) : undefined
 function cancel(){
   attempt.current++
   capture.current?.stop(true)
   capture.current=undefined
   listen(false)
 }
 useLiveTool('microphone',recording,cancel)
 useEffect(()=>()=>{attempt.current++;capture.current?.stop(true)},[])
 async function mic(){
   if(capture.current){capture.current.stop();return}
   if(recording){cancel();return}
   const n=++attempt.current
   fail('')
   listen(true)
   try{
     verifyFavorite(a)
     const rec=await record(profile)
     if(n!==attempt.current){rec.stop(true);await rec.done;return}
     capture.current=rec
     const transcript=await rec.done
     if(n===attempt.current && transcript)input(t=>[t,transcript].filter(Boolean).join(' '))
   }catch(e){if(n===attempt.current)fail(errorText(e))}
   finally{if(n===attempt.current){capture.current=undefined;listen(false)}}
 }
 const submit=async()=>{
   if(!text.trim()||sending.current||recording||!available)return
   const question=text.trim()
   const active=panel.current
   sending.current=true
   fail('')
   wait(true)
   try{
     const verify=()=>{
       if(!active?.isConnected)throw Error('Quick Ask closed.')
       verifyFavorite(a)
       verifyDelivery(profile)
     }
     verify()
     const sent=await quickSend(profile,question,false,a.id,undefined,verify)
     const latest=get().quickDrafts?.[a.id]
     if(!latest||latest.profile===profile&&latest.text===text)input('')
     if(openChat&&active?.isConnected&&get().workspace?.page==='quick-actions'){
       close?.()
       await selectBot(profile,sent.sid)
     }
   }catch(e){fail(errorText(e))}
   finally{sending.current=false;wait(false)}
 }
 const content=<div className="qa-ask" ref={panel}>
   {owner&&<div className="qa-buttons"><GroupFace bot={owner} size={22}/><strong>{owner.name}</strong></div>}
   {answer&&<div className="qa-answer">
      <small>{answer.question}</small>
      <div role="status">{row?.text || (chat?.prompts.length?'Needs your answer':chat?.running?'Waiting for a reply…':'Open the chat to review the response.')}</div>
      <div className="qa-buttons">
        <button className="link" onClick={()=>{close?.();void selectBot(profile,answer.sid)}}>{uiText("Open chat")}</button>
        <button className="link" onClick={()=>{const next={...get().quickReplies};delete next[a.id];set({quickReplies:next})}}>{uiText("Clear result")}</button>
      </div>
   </div>}
   <div className="qa-buttons">
    <textarea aria-label={'Question for '+(owner?.name||profile)} data-focus value={text} onChange={e=>input(e.target.value)} placeholder={uiText("Ask a question")} disabled={busy}
     onKeyDown={e=>{if(!e.nativeEvent.isComposing && e.key==='Enter' && !e.shiftKey){e.preventDefault();void submit()}}}/>
    {voice&&<Button icon={recording?Square:Mic} plain label={recording?'Finish dictation':'Dictate question'} disabled={busy || !available} onClick={()=>void mic()}/>}
    <Button icon={ArrowUp} label={uiText("Ask Bot")} disabled={busy||!text.trim()||recording||!available} onClick={()=>void submit()}/>
   </div>
   {close&&<label className="qa-toggle"><input type="checkbox" disabled={busy} checked={openChat}
     onChange={e=>open(e.target.checked)}/>{uiText("Open chat after sending")}</label>}
   {error&&<p role="alert" className="error">{errorWords(error)}</p>}
 </div>
 return close?<Dialog label={uiText("Quick Ask")} className="qa-dialog" onClose={close} header>
   <div className="dialog-body">{content}</div>
 </Dialog>:content
}
