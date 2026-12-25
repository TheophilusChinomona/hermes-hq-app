import { uiText } from '../shared/localization'
import { windowHidden } from '../windowVisibility'
import { useChatVisibility } from './useChatVisibility'
import {createContext,useContext,useEffect,useRef,useState} from 'react'
import {ArrowLeft,MessageSquareReply,Plus} from 'lucide-react'
import type {Thread,Message} from '../shared/types'
import {anchoredAt,threadBody,threadsFor} from '../shared/threads'
import {get,loadChat,selectBot,set,toast,update,useHQ,type Preferences} from '../store'
import {available,busyDestination,latestAnchor,mainFor,moveToThread,noteSeen,returnNote,setLink,startThread,viewThread,waitInMain} from '../sideThreads'
import {emptyThread,short} from '../shared/messages'
import {messageWords} from '../shared/voiceMemo'
import {keyFor} from '../shared/identity'
import {cleanPreviewText} from '../hq/bot-preview'
import type {Action} from './ui'
import {noMarkers,type Placement} from './historyData'
import {threadPreview} from '../shared/threadPreview'
import {ThreadPreview} from './ThreadPreview'
import './Threads.css'
import {threadActivity,threadStaleAfter} from '../shared/threadActivity'

function useThreadActivity(thread:Thread|undefined,created?:number){
 const [now,tick]=useState(Date.now)
 const activity=threadActivity(thread,created,Math.max(now,Date.now()))
 useEffect(()=>{
  if(!activity.working)return
  const deadline=activity.lastActivity+threadStaleAfter
  const timer=window.setTimeout(()=>tick(Date.now()),Math.max(0,deadline-Date.now()))
  return ()=>window.clearTimeout(timer)
 },[activity.working,activity.lastActivity])
 return activity
}

// Only folded activity bundles need a lookup for their nested messages.
export const ThreadMarkers=createContext(noMarkers)
export const usePlacements=(row:string)=>useContext(ThreadMarkers).get(row)
const preview=(m?:Message)=>m && (short(cleanPreviewText(messageWords(m)),127)||m.files?.[0]?.name)
function Marker({item}:{item:Placement}){
 const {info:{key,link},newest}=item
 const pane=useHQ(s=>s.reply?.key===key)
 const thread=useHQ(s=>s.threads[key])
 const online=useHQ(s=>s.status==='online')
 const [visible,show]=useState(false)
 const marker=useRef<HTMLButtonElement>(null)
 const problem=thread?.error||thread?.rows.some(r=>r.delivery==='unknown'||r.delivery==='failed')
 const activity=useThreadActivity(thread,link.created)
 const open=!pane&&(newest||activity.working||!!problem)
 const rows=threadBody(thread?.rows??[],link.cut)
 const turn=rows.slice(Math.max(0,rows.findLastIndex(r=>r.role==='user')))
 const latest=rows.at(-1)
 const media=threadPreview(rows.find(m=>['user','assistant'].includes(m.role)&&!m.commentary))
 const fresh=link.unread||thread?.unread||(!pane&&!visible&&latest?.role==='assistant'&&!!latest.time&&latest.time>(link.seen??link.created??Infinity))
 const profile=useHQ(s=>s.active)
 const parent=useHQ(s=>s.key)
 const {visible:active}=useChatVisibility(parent)
 useEffect(()=>{
   const button=marker.current
   if(!button)return
   const observer=new IntersectionObserver(entries=>show(entries.some(e=>e.isIntersecting&&e.intersectionRatio>=0.55)),{threshold:[0,0.55]})
   observer.observe(button)
   return ()=>observer.disconnect()
 },[])
 useEffect(()=>{
   if(!active||!online||thread||!open||!visible||get().threads[key]||key!==keyFor(profile,link.sid))return
   // Catch up an inline preview only when its actual anchor is on screen.
   // The child remains independently addressable by its stored session ID.
   let draft=''
   try{draft=JSON.parse(localStorage.getItem('hq.draft:'+key)??'""')}catch{}
   set(s=>({threads:{...s.threads,[key]:{...emptyThread(profile,link.sid),sid:link.sid,draft}}}))
   void loadChat(key)
 },[online,active,open,visible,thread,key,link.sid,profile])
 useEffect(()=>{
   const seen=()=>{if(active&&visible&&open&&document.hasFocus()&&!windowHidden()&&latest&&!latest.pending)noteSeen(key)}
   seen()
   window.addEventListener('focus',seen)
   return ()=>window.removeEventListener('focus',seen)
 },[open,visible,latest,active,key])
 const status=problem?'Check reply':thread?.prompts.length?'Needs you':activity.stale?'Activity out of date':activity.working?'Working…':fresh?'Unread':undefined
 const name=thread?.title&&!/^Other chat$|^Thread ·|^Bot Chat(?: #\d+)?$/.test(thread.title)?thread.title:'Thread'
 return <button ref={marker} aria-label={uiText("Open reply thread")} aria-description={[status,media?.words].filter(Boolean).join(', ')||undefined}
   aria-expanded={pane} className={'thread-marker'+(open?' expanded':'')} onClick={()=>viewThread(item.info)}>
   <span><MessageSquareReply size={13}/><strong className="ellipsis">{name}</strong>
     {status&&<small className={problem?'error':'attention'}>{status}</small>}
     {!!rows.length&&<small>{rows.length} {rows.length===1?'message':'messages'}</small>}
   </span>
   {media&&<ThreadPreview preview={media}/>}
   {open&&turn.filter(m=>['user','assistant'].includes(m.role)&&!m.commentary&&!m.protectedTurn&&preview(m)).slice(-2).map(m=>
     <span key={m.id} className="thread-summary"><span className="ellipsis">{m.role==='user'?uiText("You ·") + " ":''}{preview(m)}</span></span>)}
 </button>
}
export function Markers({placements}:{placements:Placement[]}){
 return <>{placements.map(item=><Marker key={item.info.link.sid} item={item}/>)}</>
}
export function threadActions(t:Thread,p:Preferences):Action[]{
 if(!t.sid||t.profile.startsWith('room:'))return []
 const parent=mainFor(t)
 if(parent)return [{label:uiText("Back to parent chat"),icon:ArrowLeft,action:()=>void selectBot(t.profile,parent)}]
 const threads=threadsFor(p,t)
 const anchor=latestAnchor(t)
 if(!anchor&&!threads.length)return []
 const newer=[...threads].reverse()
 const sub:Action[]=newer.map(info=>{
   const {link,key}=info
   const child=get().threads[key]
   const origin=anchoredAt(t.rows,info.row)
   const name=(child?.title&&!/^Thread ·|^Other chat$/.test(child.title)?child.title:preview(origin))||'Earlier thread'
   const activity=threadActivity(child,link.created)
   const detail=child?.error?'Check reply':child?.prompts.length?'Needs you':activity.stale?'Activity out of date':activity.working?'Working…':link.unread||child?.unread?'Unread':child?.draft?'Draft':preview(child?.rows.at(-1))
   return {label:short(name,64),detail,icon:MessageSquareReply,action:()=>viewThread(info)}
 })
 if(anchor&&!t.readonly&&!t.archived&&!get().host?.readOnly)sub.unshift({label:uiText("New thread"),icon:Plus,action:()=>startThread(anchor,threads.some(i=>i.row===anchor.id))})
 return sub.length?[{icon:MessageSquareReply,label:'Threads'+(threads.length?' · '+threads.length:''),sub}]:[]
}
export function ThreadRoute({t,chatKey,canSend}:{t:Thread;chatKey:string;canSend:boolean}){
 const dest=busyDestination(t)
 const [moving,wait]=useState(false)
 const note=t.returning?returnNote(t):undefined
 useEffect(()=>{
   if(!t.returning)return
   const token=setTimeout(()=>update(chatKey,{returning:false}),6000)
   return ()=>clearTimeout(token)
 },[chatKey,t.returning])
 if(t.returning&&!t.running)return <div className="thread-route" role="status">
   <span>{uiText("Back in the main chat.")}{note?" " + uiText("Your next message will include a brief thread update."):''}</span>
   {note&&<button onClick={()=>{for(const ref of note.refs)setLink(ref,{pendingNote:false});update(chatKey,{returning:false})}}>{uiText("Skip update")}</button>}
 </div>
 if(!available(t)||(!dest&&(!canSend||t.queued.length>0)))return null
 return <div className="thread-route">
   {dest?<><span>{uiText("Sending in a thread while the main chat is busy")}</span>
     <button onClick={()=>waitInMain(chatKey)}>{uiText("Wait in main")}</button></>:
    <><span>{uiText("Next message will wait for this reply")}</span>
     <button disabled={moving} onClick={()=>{wait(true);void moveToThread(chatKey).catch(toast).finally(()=>wait(false))}}>{uiText("Send in a thread")}</button></>}
 </div>
}
