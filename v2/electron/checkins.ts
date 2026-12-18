import {record,string} from '../src/shared/identity'
import {checkFields,validateSettings,validDeckId,pluginName,
 type CheckItem,type CheckStatus,type CheckOverview,type CheckRequest,type CheckValue} from '../src/shared/checkins'
import type {GatewayHttp} from './gatewayHttp'
import {GatewayHttpError} from './gatewayHttp'

export const checkPath='/api/plugins/'+pluginName
const rows=(v:unknown)=>Array.isArray(v)?v.slice(0,500).map(record):[]
const words=(v:unknown)=>string(v).trim().slice(0,2048)
const int=(v:unknown,fallback=0)=>Number.isSafeInteger(v)?v as number:fallback
export function checkStatus(raw:unknown):CheckStatus{
 const r=record(raw),s=record(r.settings),counts=record(r.counts),b=record(r.budgets),inbox=record(r.inbox)
 if(!Object.keys(r).length||!r.version && !r.settings)throw Error('Check-ins returned an unreadable status.')
 const settings:Record<string,CheckValue>={}
 for(const field of checkFields){
  const value=s[field.key]
  settings[field.key]=Array.isArray(field.value)?rowsOfStrings(value):typeof value===typeof field.value?value as CheckValue:field.value
 }
 settings.enabled=typeof r.enabled==='boolean'?r.enabled:settings.enabled
 settings.autonomy_mode=words(r.autonomy_mode)||settings.autonomy_mode
 if(!s.checkin_time&&Number.isInteger(s.brief_hour))settings.checkin_time=String(s.brief_hour).padStart(2,'0')+':00'
 if(s.morning_checkin==null&&typeof s.daily_brief_enabled==='boolean')settings.morning_checkin=s.daily_brief_enabled
 settings.finds_go_to=words(s.finds_go_to)||words(inbox.where)||words(inbox.goes_to)||'chat'
 settings.paused_until=words(r.paused_until)||words(s.paused_until)
 settings.daily_message_budget=int(s.daily_message_budget,int(b.messages_limit_today,int(b.messages_limit_24h,int(b.offers_limit_24h,1))))
 const paused=Date.parse(settings.paused_until)>Date.now()
 const trouble=record(r.schedule_trouble)
 const slot=words(trouble.job)||['brief','midday','evening','radar'].find(k=>['degraded','unavailable'].includes(string(r[k+'_job'])))
 const disabled=trouble.kind==='unsupported'||!!slot&&r[slot+'_job']==='unavailable'
 const page=typeof inbox.to_chat==='boolean'?!inbox.to_chat:settings.finds_go_to!=='chat'
 const limit=page?b.offers_limit_today??b.offers_limit_24h:b.messages_limit_today??b.messages_limit_24h??s.daily_message_budget
 return {
  zone:words(r.timezone),version:words(r.version),settings,
  available:r.gbrain_available===true,paused,
  next:words(record(r.next_checkin).at),
  note:[words(inbox.note),words(record(r.missed_checkin).reason)].filter(Boolean).join(' · '),
  summary:words(record(r.last_check??r.last_sweep).summary),
  pending:int(counts.pending_tasks)+int(counts.open_loops)+int(counts.waiting_offers,int(counts.pending_offers)),
  budget:Number.isSafeInteger(limit)?Number(limit):undefined,metric:page?'suggestions':'nudges',
  used:page?int(b.offers_used_today,int(b.offers_used_24h)):int(b.messages_used_today,int(b.messages_used_24h)),
  problem:slot?disabled?'This gateway cannot schedule check-ins.':'The '+slot+' schedule needs attention.':'',
  retry:!disabled && slot?({brief:'checkin_time',morning:'checkin_time',midday:'midday_time',evening:'evening_time',radar:'live_radar_hours'} as Record<string,string>)[slot]:undefined
 }
}
function rowsOfStrings(value:unknown){return Array.isArray(value)?value.filter(x=>typeof x==='string').slice(0,300):[]}
export function checkOverview(payload:unknown):CheckOverview{
 const r=record(payload)
 const items:CheckItem[]=[],seen=new Set<string>()
 for(const [kind,source] of [['task',r.deck_tasks],['offer',r.pending_offers],['loop',r.loops]] as const){
  for(const row of rows(source)){
   const id=words(kind==='task'?row.card_id:row.id)
   const title=words(row.title)
   if(!title||!/^[a-z0-9_-]{1,128}$/i.test(id)||seen.has(kind+'|'+id))continue
   if(kind==='task'&&(row.status!=='pending'||!validDeckId(id)))continue
   if(kind==='loop'&&row.status && row.status!=='open')continue
   if(kind==='offer'&&(['ideas','checkin'].includes(string(row.delivered_to))||row.delivered_to==='chat'&&!row.said_at))continue
   seen.add(kind+'|'+id)
   items.push({kind,id,title,detail:words(row.why)||words(row.summary)||words(row.pitch)||words(row.detail),
    due:words(row.due_at),draft:!!words(row.draft_content),sent:row.delivered_to==='chat',urgent:int(row.tier)>=2})
  }
 }
 return {status:checkStatus(r.status??r),items:items.sort((a,b)=>Number(b.urgent)-Number(a.urgent)),
  history:rows(r.checkins).filter(h=>words(h.id)).slice(0,100).map(h=>({
   id:words(h.id),when:words(h.finished_at??h.started_at),slot:words(h.slot)||'manual',
   outcome:words(h.outcome),count:rowsOfStrings(h.card_ids).length
  }))}
}

export function checkins(http:GatewayHttp,profiles:()=>string[]){
 const busy=new Set<string>()
 return async (q:CheckRequest):Promise<CheckOverview>=>{
   const {profile}=q
   const request=(action:string,method:'GET'|'POST'|'PATCH'='GET',body?:unknown)=>http({profile,path:checkPath+'/'+action,method,body,timeout:method==='GET'?25000:65000})
   async function load(){
    try{return checkOverview(await request('overview'))}
    catch(e){
      if(!(e instanceof GatewayHttpError&&e.status===404))throw e
      return checkOverview(await request('status'))
    }
   }
   if(q.action==='overview')return load()
   if(busy.has(profile))throw Error('Another check-in request is pending.')
   busy.add(profile)
   try{
     const current=await load()
     const status=current.status
     let reply:Record<string,unknown>
     switch(q.action){
      case 'change':{
       const fields=validateSettings(q,status,profiles())
       reply=await request('settings','PATCH',fields)
       break
      }
      case 'now':
       if(!status.settings.enabled)throw Error('Turn on check-ins first.')
       reply=await request('checkin','POST',{slot:'manual'})
       break
      case 'retry':
       if(!status.retry || !Object.hasOwn(status.settings,status.retry))throw Error('The schedule changed. Refresh first.')
       reply=await request('settings','PATCH',{[status.retry]:status.settings[status.retry]})
       break
      case 'respond':{
       const row=current.items.find(item=>item.kind===q.kind&&item.id===q.id&&item.title===q.title)
       if(!row || row.kind==='task'||typeof q.accept!=='boolean'||row.draft && q.accept)throw Error('Review this item again in the Bot’s chat.')
       reply=row.kind==='loop'?await request('loops/'+row.id,'PATCH',{status:q.accept?'resolved':'dropped'}):
        await request('offers/'+row.id+'/respond','POST',{action:q.accept?'accept':'dismiss'})
       break
      }
      default:throw Error('Unknown check-in action.')
     }
     if(reply.ok===false)throw Error('The gateway declined this check-in change. Refresh to check its status.')
     let next:CheckOverview
     try{next=await load()}catch{throw Error('The request was accepted. Refresh to check the result before trying again.')}
     if(q.action==='change')for(const [key,value] of Object.entries(q.changes)){
      const ok=key==='paused_until'?next.status.paused===(value==='tomorrow'):JSON.stringify(next.status.settings[key])===JSON.stringify(value)
      if(!ok)throw Error('The gateway did not confirm every setting. Refresh to review the result.')
     }
     return next
   }finally{busy.delete(profile)}
 }
}
