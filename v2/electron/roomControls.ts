import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {Hermes} from './gateway'
import type * as W from '../vendor/hermes/gateway-contract.generated'
import {approvalModes,availableLead,byteCount,decisionAllowed,groupDecision,purposeOf,roomContext,roomPause,type RoomRequest,type RoomResult} from '../src/shared/rooms'
import {localMemberProfile,string} from '../src/shared/identity'

const changed='This group changed. Refresh and review it again.'
export class RoomControls{
 private pending=new Set<string>()
 constructor(private hermes:Pick<Hermes,'client'>){}
 async perform(q:RoomRequest):Promise<RoomResult>{
  const room_id=q.id
  if(!room_id||typeof room_id!=='string'||room_id.length>256)throw Error('Choose a group.')
  const client=this.hermes.client('default')
  const writing=q.action!=='policy'||q.value!==undefined
  if(writing&&this.pending.has(room_id))throw Error('Wait for the previous group change.')
  if(writing)this.pending.add(room_id)
  try{
    const [state,features]=await Promise.all([
     client.request<W.GroupsStateResult>('groups.state',{room_id}),
     client.request<W.GroupsCapabilitiesResult>('groups.capabilities',{}),
    ])
    const {room,driver_status:driver}=state
    if(!room||room.disbanded_at||room.room_id!==room_id||this.hermes.client('default')!==client)throw Error(changed)
    const requireMethod=(method:string)=>{
     if(!features.methods?.includes(method))throw Error('This gateway doesn’t offer that group action.')
     if(client!==this.hermes.client('default'))throw Error(changed)
    }
    switch(q.action){
     case 'respond':{
      const item=(driver?.pending_actions??[]).map(groupDecision).find(v=>v&&isDeepStrictEqual(v,q.review))
      if(!item||!decisionAllowed(item,q.choice)||q.revision!==undefined&&room.revision!==q.revision)throw Error(changed)
      const target={room_id,member_id:item.member,task_id:item.task,execution_generation:item.generation}
      if(q.choice==='once'||q.choice==='deny'){
        requireMethod('groups.approve')
        if(room.members.filter(m=>(m.member_id||m.profile)===item.member).length!==1)throw Error(changed)
        const response=await client.request<W.GroupsApproveResult>('groups.approve',{...target,choice:q.choice,request_id:item.request})
        if(response.approved===false&&q.choice==='once')throw Error(changed)
      }else if(q.choice==='retry'||q.choice==='discard'){
        requireMethod('groups.'+q.choice)
        const response=await client.request<{retried?:boolean;discarded?:boolean}>('groups.'+q.choice,target)
        if(response.retried===false||response.discarded===false)throw Error(changed)
      }else throw Error(changed)
      return {}
     }
     case 'continue':{
      requireMethod('groups.continue')
      if(!q.discussion||driver?.working||driver?.blocked||driver?.pending_actions?.length)throw Error(changed)
      let pause=roomPause([],driver)
      if(pause&&pause!==q.discussion)throw Error(changed)
      const latest=room.latest_seq??0
      // A cached driver pause can outlive Stop or a continuation elsewhere.
      if(!pause||latest>0){
        const log=await client.request<W.GroupsLogResult>('groups.log',{room_id,since_seq:Math.max(0,latest-180),limit:180})
        if(log.has_more||log.events.some(e=>e.room_id&&e.room_id!==room_id))throw Error(changed)
        pause=roomPause(log.events,driver)
      }
      if(pause!==q.discussion||client!==this.hermes.client('default'))throw Error(changed)
      const r=await client.request<W.GroupsContinueResult>('groups.continue',{room_id,discussion_event_id:pause})
      if(r.continued===false)throw Error(changed)
      return {}
     }
     case 'policy':{
       const member=room.members.find(m=>(m.member_id||m.profile)===q.member && m.profile===q.profile)
       if(!member || !q.profile || localMemberProfile(member)!==q.profile)throw Error(changed)
       const bot=this.hermes.client(q.profile)
       const key='approvals.mode'
       const before=await bot.request<{value?:unknown}>('config.get',{key})
       const mode=string(before.value).trim().toLowerCase()||'manual'
       if(!approvalModes.includes(mode))throw Error('Review the custom policy in Bot settings.')
       if(!writing)return {mode}
       if(mode!==q.expected||!q.value||!approvalModes.includes(q.value)||bot!==this.hermes.client(q.profile)||client!==this.hermes.client('default'))throw Error(changed)
       const result=await bot.request<{value?:unknown;ok?:boolean}>('config.set',{key,value:q.value})
       if(result.ok===false||result.value!==undefined&&result.value!==q.value)throw Error(changed)
       const check=await bot.request<{value?:unknown}>('config.get',{key})
       if(check.value!==q.value)throw Error('The Bot did not confirm this approval mode. Refresh and check its settings.')
       return {mode:q.value}
     }
     case 'context':{
       requireMethod('groups.context')
       if(room.revision!==q.revision||!isDeepStrictEqual(roomContext(state.context),roomContext(q.before)))throw Error(changed)
       const context=roomContext(q.context)
       context.purpose=purposeOf(context.purpose)
       if(Array.from(context.purpose).length>500||byteCount(context.notes)>4096)throw Error('Shorten the purpose or notes.')
       const allowed=driver?.routing_modes??[]
       if(!allowed.includes(context.routing!)&&!(context.routing==='everyone'&&!allowed.length))throw Error('Choose a supported routing mode.')
       if(context.routing==='lead'&&!availableLead(room.members,context.lead_member_id,features.seatable_profiles))throw Error(changed)
       const result=await client.request<W.GroupsContextResult>('groups.context',{room_id,event_id:randomUUID(),purpose:context.purpose,
          notes:context.notes,...(allowed.length?{routing:context.routing}:{}),...(context.routing==='lead'?{lead_member_id:context.lead_member_id}:{})})
       if(!result.context)throw Error('The group did not confirm this context. Refresh before saving again.')
       return {context:roomContext(result.context)}
     }
     case 'disband':{
       requireMethod('groups.disband')
       if(q.name!==room.name||q.revision!==room.revision||q.last!==(room.latest_seq??0)||
          driver?.working||driver?.pending_actions?.length||driver?.blocked)throw Error(changed)
       const result=await client.request<W.GroupsDisbandResult>('groups.disband',{room_id,cancel_id:randomUUID()})
       if(result.tombstone?.room_id!==room_id)throw Error('Refresh to confirm whether this group closed.')
       return {closed:true}
     }
     default:throw Error('Unknown group action.')
    }
  }finally{if(writing)this.pending.delete(room_id)}
 }
}
