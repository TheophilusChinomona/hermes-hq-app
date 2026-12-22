import { uiText } from '../../shared/localization'
import {useEffect,useRef,useState} from 'react'
import {get,loadMain,modal,navigate,settings,selectBot,set,useHQ} from '../../store'
import {jobKey,type QuickAction} from '../../shared/quickActions'
import {errorText,keyFor} from '../../shared/identity'
import {lastShownMessage} from '../../shared/chatPreview'
import {safeSummary,savedSession} from './savedSession'
import {computerCall} from '../../shared/notifications'
import {Activity} from './Activity'
import {tileName} from '../../shared/tiles'
import {canUseMicrophone} from '../../shared/availability'
import {atLeast,usageLabel} from '../../shared/checkins'
import {cardsFor} from '../../shared/chatCards'
import {Feedback,useResource} from '../ui'
import {GroupFace} from '../Sidebar'
import {TileFace} from '../TilePreview'
import {ResultCards} from '../ResultCards'
import {Ask} from './Ask'
import {TaskCard} from './TaskCard'
import {runStep,targetRoom,verifyFavorite} from './launch'
import {visibleFavoriteTile} from './targets'

type Props={a:QuickAction; tick:number;refresh:()=>void;launch:(item:QuickAction)=>void}
const truncate=(v:string)=>v.length>145?v.slice(0,144)+'…':v
function Jobs({a,tick,refresh}:Props){
 const bound=a.job?jobKey(a):undefined
 const profile=bound?.profile||a.bot||'default'
 const online=useHQ(s=>s.status==='online')
 const {value,error,loading,reload}=useResource(async()=>{
   if(!online)return []
   const result=await window.hq.rpc(profile,'cron.manage',{action:'list',include_disabled:true})
   if(result.success===false||result.error)throw Error(result.error||'Could not read scheduled jobs.')
   return result.jobs||[]
 },[profile,tick,online])
 const [review,ask]=useState(''),[running,wait]=useState(false),[info,say]=useState('')
 const pending=useRef(false)
 const writable=useHQ(s=>s.status==='online' && !s.host?.readOnly)
 const rows=(value||[]).filter(j=>bound?j.job_id===bound.id:a.kind==='needs-you'?j.state==='error':j.enabled!==false)
  .sort((l,r)=>(l.next_run_at||'z').localeCompare(r.next_run_at||'z')).slice(0,4)
 async function run(id:string,name:string){
  if(pending.current||!writable||review!==id+'|'+name)return
  pending.current=true
  wait(true);say('')
  try{say(await runStep({kind:'run-job',id,job:profile+'|'+id,bot:profile,jobName:name},profile,false,()=>verifyFavorite(a)));refresh()}
  catch(e){say(errorText(e))}
  finally{pending.current=false;wait(false);ask('')}
 }
 if(!online)return <small>{uiText("Reconnect for job status.")}</small>
 return <>
   {!value&&<Feedback loading={loading} error={error} reload={reload}/>}
   {!!value&&!rows.length&&<small>{bound?'Job unavailable.':a.kind==='needs-you'?'No failed jobs.':'No jobs scheduled.'}</small>}
   {rows.map(j=><div className="qa-job" key={j.job_id}>
    <strong>{j.name}</strong>
    <small>{[j.state||'Scheduled',j.next_run_at?new Date(j.next_run_at).toLocaleString():j.schedule].filter(Boolean).join(' · ')}</small>
    {writable && (review===j.job_id+'|'+(j.name||j.job_id)?<div className="qa-buttons">
     <button className="secondary" disabled={running} onClick={()=>ask('')}>{uiText("Cancel")}</button>
     <button className="primary" disabled={running} onClick={()=>void run(j.job_id,j.name||j.job_id)}>{uiText("Confirm run")}</button>
    </div>:<button className="link" disabled={running} onClick={()=>ask(j.job_id+'|'+(j.name||j.job_id))}>{a.kind==='needs-you'?'Retry job':uiText("Run now")}</button>)}
   </div>)}
   {info&&<small role="status">{info}</small>}
   <button className="link" onClick={()=>navigate('jobs',profile)}>{uiText("Open Jobs")}</button>
 </>
}
function Tile({a,tick,launch}:Props){
 const {value,loading,error,reload}=useResource(()=>window.hq.call('tiles',{action:'list'}),[tick],true)
 const pin=useHQ(s=>value?.pins.find(p=>p.id===a.pin&&visibleFavoriteTile(p,s.bots,s.prefs.hiddenArtifacts)))
 const show=useHQ(s=>!!pin&&!!value && s.prefs.tilePreviews.includes(value.previewKeys[pin.id]))
 if(!value)return <Feedback error={error} loading={loading} reload={reload}/>
 if(!pin)return <small>{uiText("Tile unavailable. Choose another in Edit.")}</small>
 return <><button className="qa-tile" onClick={()=>launch(a)}><TileFace pin={pin} show={show}/>{tileName(pin)}</button>
 {!show && pin.kind!=='link' && <button className="link" onClick={()=>launch(a)}>{uiText("Review preview in Tiles")}</button>}</>
}
function Kanban({a,tick}:Props){
 const profile=a.bot||'default'
 const {value,loading,error,reload}=useResource(()=>window.hq.call('agentBoard',{profile,board:a.boardSlug||undefined}),[tick,profile,a.boardSlug],true)
 if(!value)return <Feedback error={error} loading={loading} reload={reload}/>
 if(a.boardSlug && value.board!==a.boardSlug)return <small>{uiText("Board unavailable. Choose a different board.")}</small>
 const tasks=value.tasks.filter(t=>!a.columnStatus||a.columnStatus===t.status)
 const counts=new Map<string,number>()
 for(const task of tasks)counts.set(task.status,(counts.get(task.status)||0)+1)
 return <><small>{value.boards.find(b=>b.slug===value.board)?.name||value.board} · {tasks.length}{value.more?'+':''} cards</small>
 <small>{[...counts].map(([k,v])=>k+' '+v).join(' · ')}</small>
 {tasks.slice(0,4).map(t=><p key={t.id}>{t.title}</p>)}
 <button className="link" onClick={()=>{set({quickBoardTarget:{profile,board:value.board,column:a.columnStatus}});navigate('board',profile)}}>{uiText("Open Kanban")}</button></>
}
function Usage({a,tick}:Props){
 const days=a.days||7,profile=a.bot||'default'
 const {value,error,loading,reload}=useResource(()=>window.hq.call('agentUsage',{profile,days}),[tick,days,profile],true)
 if(!value)return <Feedback loading={loading} error={error} reload={reload}/>
 const {total,daily}=value
 const tokens=total.input+total.output
 const max=Math.max(1,...daily.map(d=>d.input+d.output))
 return <><strong>{tokens.toLocaleString()} {uiText("tokens")}</strong>
 <small>{days} days · {total.sessions} chats · {Number.isFinite(total.estimate)?'$'+total.estimate.toFixed(2)+' estimated':'No cost estimate'}</small>
 {!!daily.length && <div role="img" aria-label={'Daily tokens for '+days+' days'} className="qa-chart">
 {daily.map(day=><span title={day.day+' · '+(day.input+day.output)} key={day.day} style={{height:Math.max(2,(day.input+day.output)/max*100)+'%'}}/>)}</div>}
 <button className="link" onClick={()=>settings('Usage',profile)}>{uiText("Open Usage")}</button></>
}

function Peek({a}:Props){
 const t=useHQ(s=>Object.values(s.threads).find(chat=>
   (!a.bot||chat.profile===a.bot)&&chat.sid&&chat.running&&!chat.archived&&s.bots.some(b=>b.id===chat.profile&&!b.hidden&&!b.members)&&
   chat.rows.some(m=>m.pending&&(m.name?.startsWith('browser_')||computerCall(m.name||'')))))
 const profile=t?.profile
 const browser=t?.rows.some(m=>m.pending&&m.name?.startsWith('browser_'))
 const screen=t?.rows.some(m=>m.pending&&computerCall(m.name||''))
 const live=useHQ(s=>s.status==='online')
 if(!live||!profile||!t?.running||!browser&&!screen)return <small>{uiText("No live browser or screen activity.")}</small>
 async function open(){
  if(!profile)return
  await selectBot(profile,t?.sid)
  const state=get(),thread=state.threads[state.key]
  if(thread?.profile!==profile||thread.sid!==t?.sid||!thread.running||state.status!=='online')return
  if(screen && thread.rows.some(m=>m.pending&&computerCall(m.name||'')))modal('screen',profile)
  else if(browser && thread.rows.some(m=>m.pending&&m.name?.startsWith('browser_')))modal('watchBrowser',profile)
 }
 return <><strong>{screen?uiText("Computer"):uiText("Browser")} · @{profile}</strong>
   <button className="link" onClick={()=>void open()}>{uiText("Watch")}</button></>
}
function SessionCard({a,launch,tick}:Props){
 const profile=a.bot!,sid=a.sessionId!
 const bot=useHQ(s=>s.bots.find(b=>b.id===profile&&!b.members&&!b.hidden))
 const t=useHQ(s=>Object.values(s.threads).find(chat=>chat.profile===profile&&chat.sid===sid))
 const online=useHQ(s=>s.status==='online')
 const {value:row,loading,error,reload}=useResource(async()=>online?savedSession(profile,sid):undefined,[profile,sid,tick,online],true)
 if(!online)return <small>{uiText("Reconnect to verify this conversation.")}</small>
 if(!row&&(loading||error))return <Feedback error={error} loading={loading} reload={reload}/>
 if(!bot||!row)return <small>{uiText("This conversation is unavailable. Choose another in Edit.")}</small>
 const title=safeSummary(row.title)||safeSummary(a.sessionTitle)||'Chat'
 const branch=safeSummary(row.git_branch||t?.repoBranch)
 const preview=[lastShownMessage(t?.rows||[],true)?.text,row.last_reply,row.preview]
   .map(safeSummary).find(text=>text&&text!==title)
 return <>
   <div className="qa-buttons"><GroupFace bot={bot} size={24}/><strong>{bot.name} · @{profile}</strong></div>
   {title!==a.name&&<strong>{title}</strong>}
   {branch&&<small>Branch · {branch}</small>}
   {preview&&<p>{truncate(preview)}</p>}
   <button className="link" disabled={loading} onClick={()=>launch(a)}>{uiText("Open chat")}</button>
 </>
}
function Status({a,launch}:Props){
 const bots=useHQ(s=>s.bots),voice=useHQ(s=>canUseMicrophone(s.host,s.prefs))
 const writable=useHQ(s=>s.status==='online'&&!s.host?.readOnly)
 const b=a.kind==='group-chat'?targetRoom(a.roomKey):bots.find(b=>b.id===a.bot)
 const t=useHQ(s=>s.threads[keyFor(b?b.id:'')])
 if(!b)return <small>{uiText("Unavailable")}</small>
 return <><div className="qa-buttons"><GroupFace bot={b} size={28}/><strong>{b.name}</strong></div>
 {b.members && <small>{b.members.length} members</small>}
 <small>{t?.running?uiText("Working"):t?.prompts.length?uiText("Needs you"):t?.title||uiText("Chat")}</small>
 <p>{truncate(safeSummary(t?.rows.length?lastShownMessage(t.rows)?.text:b.preview))}</p>
 <div className="qa-buttons"><button className="link" onClick={()=>launch(a)}>{uiText("Open chat")}</button>
 {a.kind==='bot-card'&&writable&&<>
 <button className="link" onClick={()=>launch({...a,kind:'new-chat',message:undefined,project:undefined,projectId:undefined,flag:false})}>{uiText("New chat")}</button>
 {voice&&<><button className="link" onClick={()=>launch({...a,kind:'memo'})}>{uiText("Memo")}</button>
 <button className="link" onClick={()=>launch({...a,kind:'talk'})}>{uiText("Talk")}</button></>}
 </>}
 </div></>
}
function CheckIns({a,tick}:Props){
 const profile=a.bot||'default'
 const [change,again]=useState(0)
 const [busy,wait]=useState(false)
 const pending=useRef(false)
 const writable=useHQ(s=>s.status==='online'&&!s.host?.readOnly)
 const data=useResource(()=>window.hq.call('checkins',{profile,action:'overview'}),[profile,change,tick])
 const ready=data.value?.status
 async function run(action:'pause'|'now'){
   if(!ready||!writable||pending.current)return
   pending.current=true
   wait(true);fail('')
   try{
    verifyFavorite(a)
    await window.hq.call('checkins',action==='now'?{profile,action}:{profile,action:'change',version:ready.version,
       before:{paused_until:ready.settings.paused_until},changes:{paused_until:ready.paused?'':'tomorrow'}})
    again(n=>n+1)
   }catch(e){fail(errorText(e))}
   finally{pending.current=false;wait(false)}
 }
 const key=keyFor(profile)
 const t=useHQ(s=>s.threads[key])
 const [error,fail]=useState('')
 const item=t?.rows.findLast(m=>cardsFor(m).some(c=>c.kind==='proactive'))
 useEffect(()=>{if(!t)void loadMain(profile).catch(e=>fail(errorText(e)))},[profile,t])
 return <>{error&&<small role="alert">{error}</small>}
 {ready&&<><strong>@{profile} · {!ready.settings.enabled?uiText("Off"):ready.paused?uiText("Paused"):ready.pending+' open'}</strong>
 <small>{usageLabel(ready)} · {ready.summary||'No recent check-ins'}</small>
 {ready.settings.enabled&&<div className="qa-buttons"><button className="link" disabled={!writable||busy} onClick={()=>void run('now')}>{uiText("Check in now")}</button>
 {atLeast(ready.version,'0.8.0-beta.1')&&<button className="link" disabled={!writable||busy} onClick={()=>void run('pause')}>{ready.paused?uiText("Resume"):'Pause until tomorrow'}</button>}</div>}</>}
 <button className="link" onClick={()=>settings('Check-ins',profile)}>{data.error?'Set up check-ins':uiText("Check-in settings")}</button>
 {item && t ? <ResultCards source={item} cards={cardsFor(item).filter(c=>c.kind==='proactive')} chatKey={key}/>:<small>{t?.running?uiText("Checking…"):'No recent check-in suggestions.'}</small>}
 <button className="link" onClick={()=>void selectBot(profile)}>{uiText("Open conversation")}</button></>
}

export function LiveCards(props:Props){
 switch(props.a.kind){
   case 'inline-ask':return <Ask a={props.a}/>
   case 'tasks':case 'goal':case 'add-task':return <TaskCard {...props}/>
   case 'job-card':return <Jobs key={JSON.stringify([props.a.bot,props.a.job])} {...props}/>
   case 'dashboard-tile':return <Tile {...props}/>
   case 'kanban':return <Kanban key={JSON.stringify([props.a.bot,props.a.boardSlug])} {...props}/>
   case 'usage':return <Usage key={JSON.stringify([props.a.bot,props.a.days])} {...props}/>
   case 'gateway-status':case 'active-runs':case 'approvals':return <Activity a={props.a}/>
   case 'needs-you':return <><Activity a={props.a}/><TaskCard {...props}/><Jobs {...props}/></>
   case 'live-peek':return <Peek {...props}/>
   case 'proactivity':return <CheckIns key={props.a.bot} {...props}/>
   case 'chat-session':return <SessionCard key={JSON.stringify([props.a.bot,props.a.sessionId])} {...props}/>
   case 'group-chat':case 'bot-card':return <Status {...props}/>
 }
 return null
}
