import {useChatMenu} from './SessionMenu'
import {sessionPage} from '../sessionPage'
import {mergeSession,ordinaryChat,primaryChat} from '../shared/sessionVisibility'
import { composerMessage } from '../shared/backgroundText'
import {useEffect,useState} from 'react'
import {History,CornerDownRight,Pin,MinusCircle,MessageCircle} from 'lucide-react'
import {get,modal,pref,selectBot,useHQ,type Preferences} from '../store'
import {cardsFor,cardId} from '../shared/chatCards'
import {cardChoices,decisionState} from '../shared/cardActions'
import {dismissedTools} from '../shared/questions'
import {keyFor,millis,storedId} from '../shared/identity'
import type {Bot,Thread} from '../shared/types'
import {placement,placements,shortcuts,underBot} from '../shared/chatPlacement'
import {useSessionChanges} from '../sessionChanges'
import {sessionMarks,type SessionRow} from '../sessionActions'
import {keyboardContext,Row,Select,useResource,type Action} from './ui'

// Only hold a chat in Needs you while its question can still be answered.
export async function awaitingChoice(t:Thread){
 if(t.prompts.length)return true
 if(t.readonly||t.archived)return false
 const rows=t.rows
 const dismissed=dismissedTools(rows)
 for(let i=rows.length-1;i>=0;i--){
  const row=rows[i]
  if(row.questionDismissed || dismissed.has(row))continue
  for(const card of cardsFor(row)){
   if(card.readOnly||!['ask','draft','clarify','order','proactive'].includes(card.kind)||!cardChoices(card).length)continue
   if(!decisionState(card,await cardId(card),rows.slice(i+1),t.queued.filter(composerMessage).map(q=>q.text)))return true
  }
 }
 return false
}
export function useAttention(profile?:string){
 const threads=useHQ(s=>s.threads)
 const [keys,apply]=useState<Set<string>>(()=>new Set())
 useEffect(()=>{
  let alive=true
  const run=()=>{
   const items=Object.entries(threads).filter(([,t])=>!profile||profile===t.profile)
   void Promise.all(items.map(async([key,t])=>await awaitingChoice(t)?key:'')).then(ids=>{
     if(!alive)return
     const set=new Set(ids.filter(Boolean))
     apply(prev=>prev.size===set.size&&[...prev].every(k=>set.has(k))?prev:set)
   }).catch(()=>{})
  }
  const soon=setTimeout(run,140)
  const timer=setInterval(run,30000)
  return ()=>{alive=false;clearTimeout(soon);clearInterval(timer)}
 },[threads,profile])
 return keys
}
export function ChatPlacement(){
 const p=useHQ(s=>s.prefs)
 return <>
 <Row right={<Select label="Pinned Bots" value={p.pinnedLook} change={v=>pref({pinnedLook:v==='rows'?'rows':'faces'})} options={[['faces','Faces'],['rows','Rows']]}/>}>Pinned Bots</Row>
 <Row right={<Select label="Chats under Bots" value={placement(p.chatsUnder)} change={v=>pref({chatsUnder:v})} options={placements}/>}
  detail="Applies to rows. Each Bot can have its own choice.">Chats under Bots</Row></>
}
export function chatModeMenu(bot:Bot,p:Preferences):Action{
 const options:[string,string][]=[['','Same as all Bots'],...placements]
 return {label:'Chats under '+bot.name,icon:History,sub:options.map(([v,label])=>({
   label,checked:(p.botChats[bot.id]??'')===v,action:()=>{
    const next={...get().prefs.botChats}
    if(v)next[bot.id]=v;else delete next[bot.id]
    pref({botChats:next,...(bot.pinned&&v&&v!=='off'?{pinnedLook:'rows'}:{})})
   }
 }))}
}
export function shortcutAction(bot:Bot,id:string):Action{
 const isHere=(r:{profile:string;id:string})=>r.profile===bot.id&&r.id===id
 const shown=shortcuts(get().prefs.sessionPrefs.botChatShortcuts).some(isHere)
 return {label:(shown?'Remove from under ':'Show under ')+bot.name,icon:shown?MinusCircle:CornerDownRight,action:()=>{
   const p=get().prefs
   const saved=shortcuts(p.sessionPrefs.botChatShortcuts).filter(r=>!isHere(r))
   if(!shown)saved.push({profile:bot.id,id})
   pref({sessionPrefs:{...p.sessionPrefs,botChatShortcuts:saved},...(bot.pinned&&!shown?{pinnedLook:'rows'}:{})})
 }}
}
export function BotChats({bot}:{bot:Bot}){
 const prefs=useHQ(s=>s.prefs)
 const mode=placement(prefs.botChats[bot.id]??prefs.chatsUnder)
 const ids=shortcuts(prefs.sessionPrefs.botChatShortcuts).filter(r=>r.profile===bot.id).map(r=>r.id)
 if(mode==='off'&&!ids.length)return null
 return <Children bot={bot} mode={mode} ids={ids}/>
}
function Children({bot,mode,ids}:{bot:Bot;mode:string;ids:string[]}){
 const menu=useChatMenu()
 const profile=bot.id
 const {pending,version}=useSessionChanges()
 const selected=useHQ(s=>s.noChat ? undefined : s.key)
 const online=useHQ(s=>s.status==='online')
 const threads=useHQ(s=>s.threads)
 const needs=useAttention(profile)
 const directory=useResource(async()=>{
   if(!online)return
   const [stored,live]=await Promise.all([sessionPage({profile}),window.hq.call('sessions',{profile,scope:'live'}).catch(()=>({sessions:[]}))])
   const rows=[...stored.sessions,...live.sessions]
   const more=!!stored.next_cursor
   for(const id of ids.filter(sid=>!rows.some(r=>storedId(r)===sid)).slice(0,20)){
     const result=await window.hq.call('sessions',{profile,query:id}).catch(()=>undefined)
     rows.push(...(result?.sessions??[]).filter(r=>storedId(r)===id))
   }
   return {rows,more}
 },[profile,version,online,JSON.stringify(ids),bot.lastActive],true)
 if(!online||!directory.value)return null
 const marks=sessionMarks(profile)
 const rows=new Map<string,SessionRow>()
 for(const row of directory.value.rows){
   const sid=storedId(row)
   if(!sid||primaryChat(row,bot.session,threads[keyFor(profile)]?.sid)||pending.some(p=>p.profile===profile&&p.sid===sid))continue
   rows.set(sid,mergeSession(rows.get(sid),row))
 }
 const {shown,more}=underBot([...rows].filter(([id,r])=>ordinaryChat(r)&&ordinaryChat({id,source:threads[keyFor(profile,id)]?.source||marks[id]?.source})).map(([sid,row])=>{
   const key=keyFor(profile,sid),thread=threads[key]
   return {sid,name:row.title||'Untitled chat',time:millis(row.last_active_at??row.started_at),
    running:!!(row.running||thread?.running),unread:!!(row.unread??marks[sid]?.unread),
    pinned:!!(row.pinned??marks[sid]?.pinned),attention:!!thread?.prompts.length||needs.has(key)}
 }),mode,ids)
 if(!shown.length)return null
 return <div className="bot-children" role="group" aria-label={'Chats under '+bot.name}>
  {menu.view}
  {shown.map(c=><button type="button" key={c.sid} aria-current={selected===keyFor(profile,c.sid)}
    onKeyDown={keyboardContext}
    onContextMenu={e=>menu.open(e,bot,{...rows.get(c.sid)!,running:c.running,unread:c.unread,pinned:c.pinned},shortcutAction(bot,c.sid))}
    className={c.unread?'unread':''} title={c.name} onClick={()=>void selectBot(profile,c.sid)}>
    {c.attention?<MessageCircle size={13} className="attention" aria-label="Needs you"/>:c.pinned&&shown.length>1?<Pin size={12}/>:null}
    <span className="ellipsis">{c.name}</span>
    {c.unread&&<span className="sr-only">Unread</span>}
  </button>)}
  {(more>0||directory.value.more)&&mode!=='off'&&<button onClick={()=>modal('sessions',profile)}>{directory.value.more?'All chats':more+' more'}</button>}
 </div>
}
