import type {BotDeliveryListResult,ProcessEntry} from '../../vendor/hermes/gateway-contract.generated'
import type {Message,Thread} from './types'
import {millis,record,string} from './identity'
import {responseText} from './conversationText'
import {scrubCredentials} from './transcript'

const clean=(value:unknown,max=1500)=>scrubCredentials(responseText(string(value))).trim().slice(0,max)
const statusWords:Record<string,string>={
 queued:'Queued',claimed:'Picked up',working:'Working',waiting_on_you:'Waiting for you',failed:'Failed',
}
const reasons:Record<string,string>={
 cancelled:'Cancelled',unknown_outcome:'Outcome unknown',provider_auth_or_access:'Provider denied access',
 provider_quota_limit:'Provider out of credits',provider_rate_limit:'Provider rate limit',provider_server_error:'Provider unavailable',
 missing_config:'No model configured',model_unavailable:'Model unavailable',context_overflow:'Context limit reached',
 runtime_offline:'Teammate offline',queued_expired:'Never picked up',delivery_timeout:'Timed out',agent_blocked:'Blocked',
}

export type TeammateWait={id:string;key:string;target:string;name:string;detail:string;state:string;time:number;attention:boolean;preview:string}
export function teammateRows(list:BotDeliveryListResult,profile:string,now:number):TeammateWait[]{
 if(list?.sender!==profile||!Array.isArray(list.deliveries))return []
 const seen=new Set<string>()
 return list.deliveries.slice(0,256).flatMap(row=>{
   if(!row)return []
   const id=string(row.delivery_id).trim()
   const target=string(row.target).trim()
   const state=string(row.state),time=millis(row.since)
   if(!id||id.length>512||seen.has(id)||!target||target.length>256||target===profile||!Object.hasOwn(statusWords,state)||
     time>0&&now-time>=86400000)return []
   seen.add(id)
   const reason=string(row.reason)
   const detail=state==='waiting_on_you'?(row.waiting_on==='clarify'?'Question for you':'Approval needed'):
      state==='failed'&&Object.hasOwn(reasons,reason)?reasons[reason]:statusWords[state]
   return [{id,key:JSON.stringify([profile,'delivery',id,state]),target,name:clean(row.target_handle,100)||target,detail,state,time,
      attention:state==='waiting_on_you'||state==='failed'&&reason!=='cancelled',preview:clean(row.preview)}]
 }).sort((a,b)=>Number(b.attention)-Number(a.attention))
}
export function rememberDismissals(previous:string[]|undefined,items:string[]){
 const prior=Array.isArray(previous)?previous.filter(s=>typeof s==='string'&&s.length<=2048&&!items.includes(s)):[]
 return [...new Set([...prior,...items])].slice(-256)
}
export function workTitle(value: unknown) {
 const command=clean(value,4096)
 const title=command.split('\n').find(line=>/^#\s/.test(line))?.slice(2)||command.split('\n')[0]
 return title?.slice(0,100)
}
export function workRows(rows:ProcessEntry[]|undefined){
 const seen=new Set<string>()
 return (Array.isArray(rows)?rows:[]).slice(-100).flatMap(row=>{
  const id=string(row?.session_id)
  if(!id||id.length>512||seen.has(id)||row.status!=='running'||row.session_scoped===false)return []
  seen.add(id)
  const command=clean(row.command,4096)
  const tail=clean(string(row.output_tail||row.output_preview).slice(-12000),12000)
  const title=workTitle(command)||'Background command'
  const watching=(Array.isArray(row.watch_patterns)?row.watch_patterns:[]).slice(0,20).map(word=>clean(word,200)).filter(Boolean)
  return [{id,title:title.slice(0,100),command,fullCommand:clean(row.command,100_000),tail,folder:clean(row.cwd),pid:row.pid,started:row.started_epoch??row.started_at,
    watching,watchHit:clean(row.watch_hit,200),
    seconds:typeof row.uptime_seconds==='number'&&row.uptime_seconds>=0?Math.floor(row.uptime_seconds):undefined}]
 })
}

export function progressCard(t:Thread){
 if(!t.sid||!t.todos||!Array.isArray(t.todos.todos))return
 const meta=record(t.todos)
 const steps=t.todos.todos.flatMap(value=>{
   const row=record(value)
   const title=clean(row.content||row.step||row.title||row.text)
   return title?[{title,state:string(row.status),note:clean(row.note||row.notes)}]:[]
 })
 const notes=clean(meta.markdown||meta.notes,16000).split('\n').filter(line=>{
   const item=/^\s*[-*]\s+\[[ xX]\]\s+(.+)$/.exec(line)
   return !item||!steps.some(step=>step.title===item[1].trim())
 }).join('\n').trim()
 const summary=clean(meta.summary,3000)
 if(!steps.length&&!notes&&!summary)return
 // Only include the steps of the identified turn. Never use the newest
 // assistant message or a matching clock time as a substitute for a run ID.
 const run=t.todoRun||string(meta.admission_id)
 const timeline:Message[]=run?t.rows.filter(row=>row.run===run&&(row.role==='tool'||row.commentary)&&!row.pending):[]
 const done=steps.filter(row=>row.state==='completed').length
 const active=steps.find(row=>row.state==='in_progress')
 return {id:JSON.stringify([t.profile,t.sid,run||null]),steps,done,notes,summary,active,run,timeline,revision:t.todos.revision,
  updated:millis(meta.updatedAt||meta.updated_at),key:JSON.stringify([t.profile,'progress',t.sid,run,t.todos.revision])}
}
