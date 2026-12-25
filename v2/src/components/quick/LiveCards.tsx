import { uiText } from '../../shared/localization'
import {useRef,useState} from 'react'
import {navigate,settings,set,useHQ} from '../../store'
import {jobKey,type QuickAction} from '../../shared/quickActions'
import {errorText,keyFor} from '../../shared/identity'
import {lastShownMessage} from '../../shared/chatPreview'
import {safeSummary,savedSession} from './savedSession'
import {Activity} from './Activity'
import {tileName} from '../../shared/tiles'
import {canUseMicrophone} from '../../shared/availability'
import {Feedback,useResource} from '../ui'
import {GroupFace} from '../Sidebar'
import {TileFace} from '../TilePreview'
import {ProactivityCard} from './ProactivityCard'
import {Ask} from './Ask'
import {TaskCard} from './TaskCard'
import {NeedsJobs} from './NeedsJobs'
import {UpcomingJobs} from './UpcomingJobs'
import {Peek} from './Peek'
import {runStep,targetRoom,verifyFavorite} from './launch'
import {visibleFavoriteTile} from './targets'

type Props={a:QuickAction; tick:number;refresh:()=>void;launch:(item:QuickAction)=>void;preview?:boolean}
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
 const rows=(value||[]).filter(j=>bound?j.job_id===bound.id:j.enabled!==false)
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
   {!!value&&!rows.length&&<small>{bound?'Job unavailable.':'No jobs scheduled.'}</small>}
   {rows.map(j=><div className="qa-job" key={j.job_id}>
    <strong>{j.name}</strong>
    <small>{[j.state||'Scheduled',j.next_run_at?new Date(j.next_run_at).toLocaleString():j.schedule].filter(Boolean).join(' · ')}</small>
    {writable && (review===j.job_id+'|'+(j.name||j.job_id)?<div className="qa-buttons">
     <button className="secondary" disabled={running} onClick={()=>ask('')}>{uiText("Cancel")}</button>
     <button className="primary" disabled={running} onClick={()=>void run(j.job_id,j.name||j.job_id)}>{uiText("Confirm run")}</button>
    </div>:<button className="link" disabled={running} onClick={()=>ask(j.job_id+'|'+(j.name||j.job_id))}>{uiText("Run now")}</button>)}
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
export function LiveCards(props:Props){
 switch(props.a.kind){
   case 'inline-ask':return <Ask a={props.a}/>
   case 'tasks':case 'goal':case 'add-task':return <TaskCard {...props}/>
   case 'job-card':return !props.a.job?<UpcomingJobs {...props}/>:<Jobs key={JSON.stringify([props.a.bot,props.a.job])} {...props}/>
   case 'dashboard-tile':return <Tile {...props}/>
   case 'kanban':return <Kanban key={JSON.stringify([props.a.bot,props.a.boardSlug])} {...props}/>
   case 'usage':return <Usage key={JSON.stringify([props.a.bot,props.a.days])} {...props}/>
   case 'gateway-status':case 'active-runs':case 'approvals':return <Activity a={props.a}/>
   case 'needs-you':return <><Activity a={props.a}/><NeedsJobs {...props}/><TaskCard {...props}/></>
   case 'live-peek':return <Peek a={props.a}/>
   case 'proactivity':return <ProactivityCard key={props.a.bot} a={props.a} tick={props.tick} preview={props.preview}/>
   case 'chat-session':return <SessionCard key={JSON.stringify([props.a.bot,props.a.sessionId])} {...props}/>
   case 'group-chat':case 'bot-card':return <Status {...props}/>
 }
 return null
}
