import { uiText } from '../shared/localization'
import { isTaskRow } from '../shared/taskChatIndex'
import { useBotTasks } from './useTaskChats'
import { chatWorking } from '../shared/kanbanCards'
import { windowHidden, onVisibilityChange, offVisibilityChange } from '../windowVisibility'
import { threadMeta } from '../threadViews'
import {useChatMenu} from './SessionMenu'
import {shortcutRows} from '../sessionPage'
import {useProfileResults} from './sessionDirectory'
import {useBotDirectory} from './botDirectory'
import {mergeSession,ordinaryChat,primaryChat} from '../shared/sessionVisibility'
import { composerMessage } from '../shared/backgroundText'
import {useEffect,useMemo,useState} from 'react'
import {ListChecks,History,CornerDownRight,Pin,MinusCircle,MessageCircle} from 'lucide-react'
import {get,modal,pref,selectBot,sessionDirectoryScope,useHQ,type Preferences} from '../store'
import {cardsFor,cardId} from '../shared/chatCards'
import {cardChoices,decisionState,expiresAt} from '../shared/cardActions'
import {dismissedTools} from '../shared/questions'
import {keyFor,millis,storedId} from '../shared/identity'
import type {Bot,Thread} from '../shared/types'
import {placement,placements,shortcuts,underBot} from '../shared/chatPlacement'
import {useSessionChanges} from '../sessionChanges'
import {sessionListMarks,type SessionRow} from '../sessionActions'
import {keyboardContext,Row,Select,type Action} from './ui'

// Only hold a chat in Needs you while its question can still be answered.
async function pendingChoice(t:Thread){
 const rows=t.rows
 const dismissed=dismissedTools(rows)
 for(let i=rows.length-1;i>=0;i--){
  const row=rows[i]
  if(row.questionDismissed || dismissed.has(row))continue
  for(const card of cardsFor(row)){
   if(card.readOnly||!['ask','draft','clarify','order','proactive'].includes(card.kind)||!cardChoices(card).length)continue
   if(!decisionState(card,await cardId(card),rows.slice(i+1),t.queued.filter(composerMessage).map(q=>q.text)))return expiresAt(card)
  }
 }
 return 0
}
const decisions = new WeakMap<Thread['rows'], { queued: Thread['queued']; until: number; value: Promise<number> }>()
function needsChoice(t: Thread) {
 if (t.readonly || t.archived) return 0
 // A request can remain in the snapshot after its explicit gateway deadline.
 // Do not turn that retained control record into an infinite attention claim.
 const now = Date.now()
 const until = Math.max(0, ...t.prompts.map(q => q.expiresAt ?? Infinity).filter(until => until > now))
 if (until) return until
 const hit = decisions.get(t.rows)
 if (hit && hit.queued === t.queued && hit.until > Date.now()) return hit.value
 const rows = t.rows
 const entry = { queued: t.queued, until: Infinity, value: pendingChoice(t) }
 decisions.set(rows, entry)
 void entry.value.then(until => {
   entry.until = until || Infinity
 }, () => { if (decisions.get(rows) === entry) decisions.delete(rows) })
 return entry.value
}
export async function awaitingChoice(t: Thread) {
 return (await needsChoice(t)) > Date.now()
}
const EMPTY_KEYS: Set<string> = new Set()
export function useAttention(profile?:string, enabled = true){
 const [keys,apply]=useState<Set<string>>(()=>EMPTY_KEYS)
 useEffect(()=>{
  if (!enabled) return
  let version=0
  let soon: ReturnType<typeof setTimeout> | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  const run=()=>{
   clearTimeout(soon)
   clearTimeout(expiry)
   soon=undefined
   const id=++version
   if (windowHidden()) return
   const items=Object.entries(get().threads).filter(([,t])=>!profile||profile===t.profile)
   void Promise.all(items.map(async([key,t])=>({key,until:await needsChoice(t)}))).then(results=>{
     if(id!==version)return
     const set=new Set<string>()
     let next=Infinity
     for (const {key,until} of results) {
       if (until > Date.now()) set.add(key)
       if (until) next = Math.min(next, until)
     }
     if (Number.isFinite(next)) expiry=setTimeout(run,Math.max(1,Math.min(next-Date.now()+1,2147483647)))
     apply(prev=>prev.size===set.size&&[...prev].every(k=>set.has(k))?prev:set)
   }).catch(()=>{})
  }
  // A continuous stream must not keep pushing a decision off the end
  // of a debounce window. All lists share the same settled row result.
  const schedule=()=>{soon ??= setTimeout(run,140)}
  schedule()
  const off=useHQ.subscribe((s,old)=>{
   if(soon || windowHidden() || threadMeta(s)===threadMeta(old))return
   const entries=Object.entries(s.threads)
   if(entries.length!==Object.keys(old.threads).length || entries.some(([key,t])=>{
    const prior=old.threads[key]
    return (!profile || t.profile===profile || prior?.profile===profile) && t!==prior &&
      (!prior || t.profile!==prior.profile || t.rows!==prior.rows || t.queued!==prior.queued ||
       t.prompts!==prior.prompts || t.readonly!==prior.readonly || t.archived!==prior.archived)
   }))schedule()
  })
  onVisibilityChange(run)
  return ()=>{version++;off();clearTimeout(soon);clearTimeout(expiry);offVisibilityChange(run)}
 },[profile, enabled])
 return enabled ? keys : EMPTY_KEYS
}
export function ChatPlacement(){
 const p=useHQ(s=>s.prefs)
 return <>
 <Row right={<Select label={uiText("Pinned Bots")} value={p.pinnedLook} change={v=>pref({pinnedLook:v==='rows'?'rows':'faces'})} options={[['faces',uiText("Faces")],['rows',uiText("Rows")]]}/>}>{uiText("Pinned Bots")}</Row>
 <Row right={<Select label={uiText("Chats under Bots")} value={placement(p.chatsUnder)} change={v=>pref({chatsUnder:v})} options={placements}/>}
  detail={uiText("Applies to rows. Each Bot can have its own choice.")}>{uiText("Chats under Bots")}</Row></>
}
export function chatModeMenu(bot:Pick<Bot,'id'|'name'|'pinned'>,p:Pick<Preferences,'botChats'>):Action{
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
 const botChat=useHQ(s=>s.prefs.botChats[bot.id])
 const chatsUnder=useHQ(s=>s.prefs.chatsUnder)
 const savedShortcuts=useHQ(s=>s.prefs.sessionPrefs.botChatShortcuts)
 const mode=placement(botChat??chatsUnder)
 const ids=useMemo(
  ()=>shortcuts(savedShortcuts).filter(r=>r.profile===bot.id).map(r=>r.id),
  [savedShortcuts,bot.id],
 )
 return mode!=='off'||ids.length>0 ? <Children bot={bot} mode={mode} ids={ids}/> : null
}
function Children({bot,mode,ids}:{bot:Bot;mode:string;ids:string[]}){
 const menu=useChatMenu()
 const profile=bot.id
 const {pending,version}=useSessionChanges()
 const unread=useHQ(s=>s.sideUnread.get(profile))
 const tasks=useBotTasks(profile)
 const selected=useHQ(s=>s.noChat ? undefined : s.key)
 const online=useHQ(s=>s.status==='online')
 const threads=useHQ(threadMeta)
 const cards=useHQ(s=>s.chatCards)
 const needs=useAttention(profile,online)
 const owner=sessionDirectoryScope(profile)
 const listed=useBotDirectory(profile,online,bot.lastActive,true)
 const profiles=useMemo(()=>[profile],[profile])
 // Saved shortcuts can be older than the first page. Look up only those.
 const missing=useMemo(()=>{
   const present=new Set(listed?.rows.map(storedId))
   return listed?ids.filter(id=>!present.has(id)):[]
 },[listed,ids])
 const older=useProfileResults(profiles,(profile,signal)=>shortcutRows(profile,missing,[],listed?.cursor,signal),
   [owner,profile,missing.join('\0')],[version],online&&missing.length>0,{id:'shortcuts:'+owner+missing.join('\0'),domain:'sessions',retainKey:'shortcuts:'+owner})
 const found=older.value?.results.get(profile)
 const page=useMemo(()=>listed&&{
   rows:[...listed.rows,...(found??[]).filter(row=>missing.includes(storedId(row)!))],more:listed.more},[listed,found,missing])
 const {rows,shown,more}=useMemo(()=>{
   if(!page)return {rows:new Map<string,SessionRow>(),shown:[],more:0}
   const marks=sessionListMarks(profile)
   const map=new Map<string,SessionRow>()
   const mainSid=threads[keyFor(profile)]?.sid
   for(const row of page.rows){
     const sid=storedId(row)
     if(!sid||primaryChat(row,bot.session,mainSid)||pending.some(p=>p.profile===profile&&p.sid===sid))continue
     map.set(sid,mergeSession(map.get(sid),row))
   }
   // A task link supplies the title and route, never an extra slot under the bot.
   for(const task of tasks??[]){
     const sid=task.id
     const row=map.get(sid)
     if(mode==='off'||primaryChat(task,bot.session,mainSid)||threads[keyFor(profile,sid)]?.archived||
        (row&&!ordinaryChat(row))||pending.some(p=>p.profile===profile&&p.sid===sid)){
       map.delete(sid)
       continue
     }
     map.set(sid,task)
   }
   const list=underBot([...map].filter(([id,r])=>ordinaryChat(r)&&ordinaryChat({id,source:threads[keyFor(profile,id)]?.source||marks[id]?.source})).map(([sid,row])=>{
     const key=keyFor(profile,sid),thread=threads[key]
     const task=isTaskRow(row)
     return {sid,task,name:row.title||'Untitled chat',time:(task&&thread?.rows.at(-1)?.time)||millis(row.last_active_at??row.started_at),
      running:!!(row.running||thread?.running||chatWorking(cards,thread,sid,row.id,row.session_id)),unread:!!(unread?.has(sid)||thread?.unread||(row.unread??marks[sid]?.unread)),
      pinned:!!(row.pinned??marks[sid]?.pinned),attention:needs.has(key)}
   }),mode,ids)
   return {rows:map,...list}
 },[page,profile,bot.session,threads,pending,cards,needs,mode,ids,tasks,unread])
 if(!page)return null
 return <BotChatRows label={bot.name} shown={shown} more={more} partial={page.more&&mode!=='off'}
   selected={sid=>selected===keyFor(profile,sid)} open={sid=>void selectBot(profile,sid)} history={()=>modal('sessions',profile)}
   context={(e,c)=>menu.open(e,bot,{...rows.get(c.sid)!,running:c.running,unread:c.unread,pinned:c.pinned},shortcutAction(bot,c.sid))}>
   {menu.view}
 </BotChatRows>
}

type Child = import('../shared/chatPlacement').SidebarChat
export function BotChatRows({label,shown,more,partial,selected,open,history,context,children}:{
 label:string; shown:Child[]; more:number; partial:boolean; selected?:(sid:string)=>boolean
 open:(sid:string)=>void; history:()=>void; context?:(e:React.MouseEvent<HTMLButtonElement>,c:Child)=>void; children?:React.ReactNode
}){
 if(!shown.length)return null
 return <div className="bot-children" role="group" aria-label={'Chats under '+label}>
  {children}
  {shown.map(c=><button type="button" key={c.sid} aria-current={selected?.(c.sid)}
    onKeyDown={context&&!c.task?keyboardContext:undefined}
    onContextMenu={context&&!c.task?e=>context(e,c):undefined}
    className={c.unread?'unread':''} title={c.name} onClick={()=>open(c.sid)}>
    {c.task&&<ListChecks size={14} aria-hidden="true"/>}
    {c.attention?<MessageCircle size={13} className="attention" aria-label={uiText("Needs you")}/>:c.pinned&&shown.length>1?<Pin size={12}/>:null}
    <span className="ellipsis">{c.name}</span>
    {c.task&&c.running&&<span role="img" aria-label={uiText("Working")}>…</span>}
    {c.task&&c.unread?<span className="unread-dot" role="img" aria-label={uiText("Unread")}/>:c.unread&&<span className="sr-only">{uiText("Unread")}</span>}
  </button>)}
  {(more>0||partial)&&<button onClick={history}>{partial?uiText("All chats"):more+' more'}</button>}
 </div>
}
