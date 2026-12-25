import {millis,record,string} from './identity'
import {approvalCard,isSchedule,scheduleTitle} from './approvalCard'
import type {RoomContext,RoomEvent,RoomMember} from '../../vendor/hermes/gateway-contract.generated'

// Reserve the whole reviewed roster, including departing members. An
// incoming profile can have the same name as a pre-existing ID or alias.
function roomKeys(profiles:string[],before:Record<string,string>,preferred:(profile:string)=>string,reserved:string[]){
 const used=new Set([...reserved,...Object.values(before).map(h=>h.toLowerCase())])
 return Object.fromEntries(profiles.map(profile=>{
   if(Object.hasOwn(before,profile)&&before[profile])return [profile,before[profile]]
   const base=preferred(profile)
   let key=base,n=1
   while(used.has(key.toLowerCase()))key=base.slice(0,96)+'-'+ ++n
   used.add(key.toLowerCase())
   return [profile,key]
 }))
}
export function roomHandles(profiles:string[],before:Record<string,string>={}){
 return roomKeys(profiles,before,p=>p==='default'?'hermes':p.toLowerCase(),['all','everyone','user'])
}
export function roomMemberIds(profiles:string[],before:Record<string,string>={}){
 return roomKeys(profiles,before,p=>p,[])
}

// A historical seat can outlive its Bot. Remote members are governed by
// the room authority and need not appear in the local profile registry.
export function availableLead(members:RoomMember[],id?:string,profiles?:string[]|null){
 if(!id)return false
 const matches=members.filter(m=>(m.member_id||m.profile)===id)
 if(matches.length!==1)return false
 const {profile,target}=matches[0]
 if(target&&target.kind!=='local')return true
 return !!profile&&(target?.profile==null||target.profile===profile)&&(!profiles||profiles.includes(profile))
}

export type GroupDecision={
 kind:'approval'|'retry'|'discard'
 task:string;member:string;generation:number;request:string
 run?:string;session?:string
 title:string;command:string;description:string;choices:string[];expires?:number
 /** Hermes cannot take a choice of jobs here, so only the Bot’s own chat can allow this. */
 elsewhere?:'jobs'|'unclear'
 /** What the request says besides its text, as Hermes sent it. The view reads it with approvalCard. */
 facts?:Record<string,unknown>
}
export type RoomRequest={id:string}&(
 | {action:'respond';review:GroupDecision;choice:'once'|'deny'|'retry'|'discard';revision?:number}
 | {action:'continue';discussion:string}
 | {action:'policy';member:string;profile:string;value?:string;expected?:string}
 | {action:'context';before:RoomContext;context:RoomContext;revision:number}
 | {action:'disband';revision:number;name:string;last:number}
)
export type RoomResult={mode?:string;context?:RoomContext;closed?:boolean}
const factKeys=['jobs','effect','why','runs_on','boundary']
/** The card a room request shows, read the way a chat reads it. */
export function decisionCard(item:GroupDecision){
 if(item.kind!=='approval'||!item.facts)return
 const card=approvalCard({...item.facts,description:item.description})
 return {card:{...card,unclear:undefined},title:scheduleTitle(card),schedule:isSchedule(card.kind)}
}
export function groupDecision(raw:unknown):GroupDecision|undefined{
 const row=record(raw),p=record(row.approval)
 const kind=row.kind,task=string(row.task_id),member=string(row.member_id),generation=row.execution_generation
 if((kind!=='approval'&&kind!=='retry'&&kind!=='discard')||!member||!task||typeof generation!=='number'||!Number.isSafeInteger(generation)||generation<1)return
 const request=string(row.request_id||p.request_id||p.prompt_id).trim()
 const opts=p.choices??row.choices
 if(opts!=null&&(!Array.isArray(opts)||!opts.length||opts.some(c=>typeof c!=='string'||!c)))return
 const choices:string[]=Array.isArray(opts)?opts:[]
 // groups.approve cannot name selected jobs. Keep both representations in the
 // review so a changed outer list invalidates even an unchanged nested card.
 const card=approvalCard({...p,jobs:p.jobs??row.jobs,description:p.description??row.description,approval_kind:p.approval_kind??p.kind})
 const elsewhere=kind!=='approval'?undefined:card.jobs?'jobs':card.unclear||row.jobs!=null?'unclear':undefined
 const facts=Object.fromEntries([...factKeys.map(key=>[key,p[key]]),['outerJobs',row.jobs],['approval_kind',p.approval_kind??p.kind]].filter(([,value])=>value!=null))
 const end=p.expires_at??p.deadline_at??row.expires_at??row.deadline_at
 const expires=end==null?undefined:millis(end)||(typeof end==='string'?Date.parse(end)||0:0)
 return {kind,task,member,generation,request,run:string(row.run_id??p.run_id),session:string(row.session_id??p.session_id),title:string(p.title??row.title),
  description:string(p.description??row.description),command:string(p.command??row.command),choices,expires,...(elsewhere?{elsewhere}:{}),
  ...(kind==='approval'&&Object.keys(facts).length?{facts}:{})}
}
export function decisionAllowed(item:GroupDecision,choice:string,now=Date.now()){
 if(item.expires!=null&&item.expires<=now)return false
 if(item.kind!=='approval')return item.kind===choice
 if(!item.request||item.choices.length&&!item.choices.includes(choice))return false
 return choice==='deny'||choice==='once'&&!item.elsewhere&&!!(item.command.trim()||item.description.trim())
}
// undefined leaves the driver's fallback intact. An empty string explicitly
// clears a prior discussion even when its clearing event is on an older page.
export function roomPauseSignal(events: RoomEvent[], prior?: string) {
 let id = prior
 for(const event of events){
   if(['message.user','message','room.stop_requested','discussion.continued','room.continued','room.disbanded'].includes(event.kind))id=''
   if(event.kind==='room.activity'){
     if(event.payload.status==='bounded')id=string(event.payload.discussion_event_id).trim()
     if(event.payload.status==='settled')id=''
   }
 }
 return id
}
export function roomPause(events:RoomEvent[],driver?:unknown,prior?:string){
 const status=record(driver)
 if(status.working||status.blocked||Array.isArray(status.pending_actions)&&status.pending_actions.length)return
 return (roomPauseSignal(events,prior) ?? string(status.bounded_discussion_event_id).trim()) || undefined
}
export function roomContext(raw?:RoomContext|null):RoomContext{
 return {purpose:string(raw?.purpose),notes:string(raw?.notes),routing:raw?.routing||'everyone',
   ...(raw?.routing==='lead'?{lead_member_id:string(raw.lead_member_id)}:{})}
}
export const purposeOf=(value:string)=>value.trim().replace(/\s+/g,' ')
export const byteCount=(value:string)=>new TextEncoder().encode(value).byteLength
export function groupActivityText(e:RoomEvent,who:string){
  switch(e.kind){
    case 'turn.settled':return who+(e.payload.passed?' passed':' replied')
    case 'turn.failed':return who+' couldn’t reply'
    case 'member.unavailable':return who+' was unavailable'
    case 'turn.cancelled':return who+' stopped'
    case 'room.stop_requested':return 'Stop requested'
    case 'room.continued':case 'discussion.continued':return 'Discussion continued'
    case 'room.activity':return e.payload.status==='bounded'?'Round limit reached':e.payload.status==='settled'?'Discussion finished':undefined
    case 'room.context_set':case 'room.context':case 'room.context_updated':return 'Shared context updated'
    case 'room.renamed':return 'Group renamed'
    case 'room.members_updated':return 'Members updated'
  }
}
export const approvalModes=['manual','smart','off']
