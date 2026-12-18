import {useEffect,useRef,useState} from 'react'
import {Check,Circle,Clock3,ClipboardList,Play,RefreshCw,Terminal,Users,X} from 'lucide-react'
import {progressCard,teammateRows,workRows,rememberDismissals,type TeammateWait} from '../shared/chatActivity'
import {canOpenAgent} from '../shared/availability'
import {errorText} from '../shared/identity'
import type {Thread} from '../shared/types'
import {get,loadChat,openAgent,pref,selectBot,useHQ} from '../store'
import {Button,Dialog,Row,Section,Spinner} from './ui'
import {StepDisclosure} from './ToolOutput'
import './workShelf.css'

type Card=NonNullable<ReturnType<typeof progressCard>>
type Job=ReturnType<typeof workRows>[number]
const count=(n:number,name:string)=>n+' '+name+(n===1?'':'s')
function dismiss(...keys:string[]){
 pref({dismissedActivity:rememberDismissals(get().prefs.dismissedActivity,keys)})
}
function ProgressView({t,initial,close}:{t:Thread;initial:Card;close:()=>void}){
 const [busy,working]=useState(false)
 const key=useHQ(s=>s.key)
 const current=progressCard(t)
 const same=current&&current.id===initial.id
 const p=current&&same?current:initial
 const canRead=useHQ(s=>s.status==='online')
 const [error,fail]=useState('')
 return <Dialog header label="Task progress" className="chat-work" onClose={close}
    footer={<>
     {same&&p.active&&<button className="secondary" onClick={()=>{dismiss(p.key);close()}}>Hide from chat</button>}
     <button className="primary" onClick={close}>Done</button>
    </>}>
  <div className="dialog-body">
    <Section title={p.steps.length?p.done+' of '+p.steps.length+' complete':'Progress'} action={
      <Button icon={RefreshCw} plain size={15} disabled={busy||!canRead||!!t.submitting||!same}
       label="Refresh progress" onClick={async()=>{
         if(get().threads[key]?.sid!==t.sid)return
         working(true)
         await loadChat(key,true)
         working(false)
         fail(get().threads[key]?.error||'')
       }}/>
    }>
      {!same&&<p role="status">This update has ended. Reopen progress to see the latest work.</p>}
      {busy&&<Spinner/>}{error&&<p role="alert">{error}</p>}
      {p.summary&&<p>{p.summary}</p>}
      {p.updated>0&&<small>Updated {new Date(p.updated).toLocaleString()}</small>}
      {p.steps.map((s,i)=><Row key={i} icon={s.state==='completed'?Check:s.state==='in_progress'?Play:Circle}
         detail={[s.state==='completed'?'Done':s.state==='in_progress'?'In progress':s.state==='cancelled'?'Cancelled':'Not started',s.note].filter(Boolean).join(' · ')}>
          {s.title}
       </Row>)}
    </Section>
    {p.notes&&<Section title="Notes"><p>{p.notes}</p></Section>}
    {!!p.timeline.length&&<Section title="Steps and notes">
      {p.timeline.map(m=>m.role==='tool'?<StepDisclosure key={m.id} call={m}/>:<p key={m.id}>{m.text}</p>)}
    </Section>}
    <small>Revision {p.revision}{p.run?' · Run '+p.run:''}</small>
  </div>
 </Dialog>
}

export function SavedProgress({t}:{t:Thread}){
 const [item,open]=useState<Card>()
 const p=progressCard(t)
 return <>
   {p&&<Section title="Tasks" action={<button className="link" onClick={()=>open(p)}>Progress details</button>}>
     {p.steps.length>0&&<small>{p.done} of {p.steps.length}</small>}
     {p.steps.map((step,i)=><Row key={i} icon={step.state==='completed'?Check:step.state==='in_progress'?Play:Clock3}
       className={step.state==='completed'?'task-done':''}>{step.title}</Row>)}
     {!p.steps.length&&<Row detail={p.summary||p.notes}>Task progress</Row>}
   </Section>}
   {item&&<ProgressView initial={item} t={t} close={()=>open(undefined)}/>}
 </>
}

function Teammates({rows,stale,close}:{rows:TeammateWait[];stale:boolean;close:()=>void}){
 const bots=useHQ(s=>s.bots)
 function hide(items:TeammateWait[]){
   dismiss(...items.map(r=>r.key))
   if(items.length===rows.length)close()
 }
 return <Dialog header label="Waiting on teammates" className="chat-work" onClose={close}
   footer={<>
      {rows.length>1&&<button className="secondary" onClick={()=>hide(rows)}>Dismiss all</button>}
      <button className="primary" onClick={close}>Done</button>
   </>}>
   <div className="dialog-body">
    {stale&&<p role="status">Couldn’t refresh. Showing the last known status.</p>}
    {!rows.length&&<p>Nothing waiting.</p>}
    {rows.map(row=>{
      const bot=bots.find(b=>!b.members&&!b.hidden&&b.id===row.target)??
        bots.find(b=>!b.members&&!b.hidden&&b.id.toLowerCase()===row.target.toLowerCase())
      const name=bot?.name||row.name
      return <Section key={row.id} title={name} action={<Button icon={X} label={'Dismiss '+name} size={15} plain onClick={()=>hide([row])}/>}>
        <Row detail={row.preview} right={<button className="secondary" aria-label={'Open '+name} disabled={!bot}
         onClick={()=>{if(bot){close();void selectBot(bot.id)}}}>Open chat</button>}>
          {row.detail}
        </Row>
        {row.time>0&&<small>Updated {new Date(row.time).toLocaleString()}</small>}
      </Section>
    })}
    <small>Dismissal hides this status. If the status changes it appears again. Nothing is resent automatically.</small>
   </div>
 </Dialog>
}

function Background({jobs,stale,close,refresh,t,sid}:{jobs:Job[];stale:boolean;close:()=>void;refresh:()=>void;t:Thread;sid:string}){
 const [confirm,ask]=useState<Job>()
 const [busy,working]=useState(false)
 const [error,fail]=useState('')
 const allowed=useHQ(s=>!s.host?.readOnly&&s.status==='online')
 const activity=useHQ(s=>canOpenAgent(s.host,'activity'))
 const live=confirm&&jobs.find(j=>j.id===confirm.id&&j.started===confirm.started&&j.pid===confirm.pid&&j.command===confirm.command)
 async function stop(){
   if(!live||busy||!allowed||stale||t.readonly)return
   working(true)
   fail('')
   try{
     const list=await window.hq.rpc(t.profile,'process.list',{session_id:sid})
     const job=workRows(list.processes).find(j=>j.id===live.id)
     const current=get().threads[get().key]
     if(!job||current?.profile!==t.profile||current.sid!==sid||job.started!==live.started||job.pid!==live.pid||job.command!==live.command)
       throw Error('The task changed or finished. Check the latest list.')
     const result=await window.hq.rpc(t.profile,'process.kill',{session_id:sid,process_id:live.id})
     if(!['killed','already_exited'].includes(result.status))throw Error('Couldn’t confirm the stop. Check activity before trying again.')
     ask(undefined)
   }catch(e){fail(errorText(e))}
   finally{working(false);refresh()}
 }
 return <Dialog header label="Background tasks" className="chat-work" onClose={close}
   footer={<>
     {activity&&<button className="secondary" onClick={()=>{close();openAgent('activity',undefined,t.profile)}}>View activity</button>}
     <button className="primary" onClick={close}>Done</button>
   </>}>
  <div className="dialog-body">
    {stale&&<p role="status">Couldn’t refresh. Showing the last known tasks.</p>}
    {error&&<p role="alert">{error}</p>}
    {!jobs.length&&<p>No tasks running.</p>}
    {jobs.map(job=><Section key={job.id} title={job.title}>
      <small>{[job.folder,job.pid?'PID '+job.pid:'',job.seconds!=null?'Running for '+job.seconds+'s':'Running'].filter(Boolean).join(' · ')}</small>
      {job.command!==job.title&&<pre>{job.command}</pre>}
      {job.tail?<pre tabIndex={0}>{job.tail}</pre>:<p>No output yet.</p>}
      {live?.id===job.id?<div role="alertdialog" aria-label="Stop this task?">
        <p>Stop this task? Any unsaved work in this process may be lost.</p>
        <div className="work-buttons">
          <button className="secondary" disabled={busy} onClick={()=>ask(undefined)}>Cancel</button>
          <button className="primary" disabled={!allowed||busy||stale||!!t.readonly} onClick={()=>void stop()}>Confirm stop</button>
        </div>
      </div>:<button className="link" disabled={!allowed||busy||stale||!!t.readonly} onClick={()=>ask(job)}>Stop task</button>}
    </Section>)}
  </div>
 </Dialog>
}

const unsupported=(e:unknown)=>/method not found|unknown method|-32601|not supported/i.test(errorText(e))

export function WorkShelf({t,sid,chatKey}:{t:Thread;sid:string;chatKey:string}){
 const online=useHQ(s=>s.status==='online')&&!t.cachedAt&&!t.error
 const dismissed=useHQ(s=>s.prefs.dismissedActivity)
 const profile=t.profile
 const [waits,list]=useState<TeammateWait[]>([])
 const [tasks,show]=useState<Job[]>([])
 const [waitStale,waitError]=useState(false)
 const [jobsStale,jobError]=useState(false)
 const [refresh,poll]=useState(0)
 const [dialog,open]=useState<'mates'|'processes'|Card>()
 const unavailable=useRef(new Set<string>())
 const main=!t.requested
 useEffect(()=>{
   if(!online)return
   let gone=false
   const timers=new Map<string,number>()
   async function read(kind:'mates'|'jobs'){
     if(gone||unavailable.current.has(kind)||document.hidden)return
     let again=kind==='mates'||t.running
     try{
       if(kind==='mates'){
         const rows=await window.hq.rpc(profile,'bot_delivery.list',{})
         if(gone)return
         list(teammateRows(rows,profile,Date.now()))
         waitError(false)
       }else{
         const rows=await window.hq.rpc(profile,'process.list',{session_id:sid})
         if(gone)return
         const current=workRows(rows.processes)
         show(current)
         again=again||current.length>0
         jobError(false)
       }
     }catch(e){
       if(gone)return
       if(unsupported(e)){unavailable.current.add(kind);return}
       if(kind==='mates')waitError(true)
       else {jobError(true);again=true}
     }
     if(!gone&&again)timers.set(kind,window.setTimeout(()=>void read(kind),5000))
   }
   const resume=()=>{
     if(main)void read('mates')
     void read('jobs')
   }
   const changed=()=>poll(v=>v+1)
   document.addEventListener('visibilitychange',changed)
   resume()
   return ()=>{
     gone=true
     document.removeEventListener('visibilitychange',changed)
     timers.forEach(timer=>window.clearTimeout(timer))
   }
 },[main,sid,profile,online,t.running,refresh,chatKey])
 const rows=waits.filter(row=>!Array.isArray(dismissed)||!dismissed.includes(row.key))
 const p=progressCard(t)
 const showProgress=p?.active&&(!Array.isArray(dismissed)||!dismissed.includes(p.key))
 if(!rows.length&&!tasks.length&&!dialog&&!showProgress)return null
 const close=()=>open(undefined)
 return <div className="work-shelf" role="group" aria-label="Chat activity">
    {!!rows.length&&<button onClick={()=>open('mates')} aria-label={'Waiting on teammates, '+rows.length}>
      <Users size={14}/><span className="ellipsis">{rows.some(r=>r.attention)?'Needs you · '+rows.filter(r=>r.attention).length:count(rows.length,'teammate')}</span>
    </button>}
    {!!tasks.length&&<button onClick={()=>open('processes')} aria-label={'Background tasks, '+tasks.length}>
      <Terminal size={14}/><span className="ellipsis">{count(tasks.length,'task')} running</span>
    </button>}
    {showProgress&&p&&<button onClick={()=>open(p)} aria-label="Task progress">
      <ClipboardList size={14}/><span className="ellipsis">{p.done} of {p.steps.length} · {p.active?.title}</span>
    </button>}
    {dialog==='mates'?<Teammates rows={rows} stale={waitStale||!online} close={close}/>:
     dialog==='processes'?<Background jobs={tasks} stale={jobsStale||!online} t={t} sid={sid} close={close} refresh={()=>poll(v=>v+1)}/>:
     dialog&&<ProgressView t={t} initial={dialog} close={close}/>}
 </div>
}
