import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {RoomControls} from '../electron/roomControls'
import {decisionAllowed,decisionCard,groupDecision,roomPause,roomContext} from '../src/shared/rooms'
import type {Hermes} from '../electron/gateway'
import type {RoomEvent} from '../vendor/hermes/gateway-contract.generated'
const approval={kind:'approval',member_id:'s',task_id:'agenda',execution_generation:1,approval:{command:'Review agenda',request_id:'q',choices:['once','deny']}}
const log=(...parts:[string,Record<string,string>][])=>parts.map(([kind,payload])=>({kind,payload}) as RoomEvent)
const id='studio'
function actions(){
 const room={room_id:id,name:'Studio',revision:4,members:[{member_id:'s',profile:'writer'},{member_id:'r',profile:'helper',target:{kind:'peer'}}]}
 const driver={pending_actions:[approval] as unknown[],working:false,routing_modes:['everyone','lead']}
 const methods=['groups.approve','groups.continue','groups.context','groups.retry','groups.disband']
 const calls:{method:string;params:Record<string,unknown>}[]=[]
 const client={request:async(method:string,params:Record<string,unknown>)=>{
   calls.push({method,params})
   switch(method){
    case 'groups.capabilities':return {methods}
    case 'groups.state':return {room,driver_status:driver,context:roomContext()}
    case 'groups.approve':return {approved:true,result:{}}
    case 'groups.context':return {context:params}
    case 'groups.retry':return {retried:true}
    case 'config.get':return {value:'manual'}
   }
   throw Error('Unexpected call '+method)
 }}
 return {driver,methods,calls,actions:new RoomControls({client:()=>client} as unknown as Hermes)}
}
test('only offered, unexpired, reviewable approvals can allow once',()=>{
 const review=groupDecision(approval)!
 assert.equal(decisionAllowed(review,'once'),true)
 for(const choice of ['always','session','retry','discard'])assert.equal(decisionAllowed(review,choice),false)
 assert.equal(decisionAllowed({...review,command:''},'once'),false)
 assert.equal(decisionAllowed({...review,command:''},'deny'),true)
 assert.equal(decisionAllowed({...review,expires:20},'once',20),false)
 assert.equal(decisionAllowed({...review,choices:['deny']},'once'),false)
 assert.equal(decisionAllowed({...review,request:''},'deny'),false)
 for(const generation of [0,true,'1',1.1,-1])assert.equal(groupDecision({...approval,execution_generation:generation}),undefined)
 for(const choices of [[],true,'once',[42]])assert.equal(groupDecision({...approval,approval:{choices}}),undefined)
})
test('fresh state, permissions and one operation per group guard the exact command',async()=>{
 const {actions:svc,driver,methods,calls}=actions()
 const q={id,action:'respond',choice:'once',review:groupDecision(approval)!} as const
 for(const next of [{...approval,execution_generation:2},{...approval,approval:{...approval.approval,command:'Changed'}},{...approval,member_id:'x'}]){
   driver.pending_actions=[next]
   await assert.rejects(svc.perform(q),/changed/)
 }
 driver.pending_actions=[approval]
 methods.shift()
 await assert.rejects(svc.perform(q),/offer/)
 methods.push('groups.approve')
 const first=svc.perform(q)
 await assert.rejects(svc.perform(q),/Wait/)
 await first
 assert.equal(calls.filter(c=>c.method==='groups.approve').length,1)
})
test('group policy edits are scoped to local seats and checked against the previous value',async()=>{
 const {actions:svc,calls}=actions()
 await assert.rejects(svc.perform({id,action:'policy',member:'r',profile:'helper'}))
 await assert.rejects(svc.perform({id,action:'policy',member:'s',profile:'helper'}))
 await assert.rejects(svc.perform({id,action:'policy',member:'s',profile:'writer',value:'off',expected:'smart'}))
 assert.deepEqual(calls.filter(c=>c.method.startsWith('config.')).map(c=>c.method),['config.get'])
})
test('context rejects stale text, unknown lead, unsupported modes, oversized UTF-8 notes and disband during work',async()=>{
 const {actions:svc,calls,driver}=actions()
 const q={id,action:'context',revision:4,before:roomContext(),context:roomContext()} as const
 await assert.rejects(svc.perform({...q,before:{...q.before,notes:'older'}}))
 for(const next of [{routing:'auto' as const},{notes:'🎨'.repeat(1025)},{purpose:'n'.repeat(501)},{routing:'lead' as const,lead_member_id:'old'}])
   await assert.rejects(svc.perform({...q,context:{...q.context,...next}}))
 await assert.rejects(svc.perform({id,action:'disband',revision:4,name:'Studio',last:0}))
 driver.pending_actions=[]
 driver.working=true
 await assert.rejects(svc.perform({id,action:'disband',revision:4,name:'Studio',last:0}))
 assert.equal(calls.some(c=>c.method==='groups.disband'||c.method==='groups.context'),false)
 const saved=await svc.perform({...q,context:{...q.context,purpose:' One   two ',routing:'lead',lead_member_id:'s'}})
 assert.equal(saved.context?.purpose,'One two')
})
test('later user messages, stops, resumed or settled discussions clear a previous pause',()=>{
 const bounded=log(['room.activity',{status:'bounded',discussion_event_id:'first'}])
 assert.equal(roomPause(bounded),'first')
 for(const kind of ['message.user','room.stop_requested','discussion.continued','room.continued','room.activity'])
   assert.equal(roomPause([...bounded,...log([kind,{status:'settled'}])]),undefined)
})
test('a group request that needs a choice of jobs can only be denied from the group',()=>{
 const ask=(extra:object)=>groupDecision({...approval,approval:{...(approval as {approval?:object}).approval,...extra}})!
 const jobs=ask({kind:'schedule',description:'Schedule 2 jobs',jobs:[{index:1,name:'Morning brief',summary:'daily'},{index:2,name:'Water the plants',summary:'weekly'}]})
 assert.equal(jobs.elsewhere,'jobs')
 assert.equal(decisionAllowed(jobs,'once'),false)
 assert.equal(decisionAllowed(jobs,'deny'),true)
 for(const extra of [{kind:'purchase'},{kind:'schedule',description:'Schedule 2 jobs',jobs:'all'}]){
  const review=ask(extra)
  assert.equal(review.elsewhere,'unclear')
  assert.equal(decisionAllowed(review,'once'),false)
 }
 assert.equal('elsewhere' in groupDecision(approval)!,false)
 assert.equal('elsewhere' in ask({kind:'command'}),false)
})
test('a job list on the group row prevents blanket approval and binds the reviewed decision',async()=>{
 const jobs=[{index:1,name:'Morning brief',summary:'Monday'}]
 const outer={...approval,jobs}
 const review=groupDecision(outer)!
 assert.equal(review.elsewhere,'jobs')
 assert.equal(decisionAllowed(review,'once'),false)
 assert.equal(decisionAllowed(review,'deny'),true)
 for(const jobs of [true,[],[null]]){
  const invalid=groupDecision({...approval,jobs})!
  assert.equal(decisionAllowed(invalid,'once'),false)
  assert.equal(decisionAllowed(invalid,'deny'),true)
 }
 assert.equal(decisionAllowed(groupDecision({...approval,jobs:null})!,'once'),true)
 const onlyAllow=groupDecision({...outer,approval:{...approval.approval,choices:['once']}})!
 assert.equal(decisionAllowed(onlyAllow,'deny'),false)
 assert.equal(decisionAllowed(onlyAllow,'once'),false)
 const {actions:svc,driver,calls}=actions()
 driver.pending_actions=[outer]
 await assert.rejects(svc.perform({id,action:'respond',choice:'once',review}),/changed/)
 const both={...outer,approval:{...approval.approval,kind:'schedule',jobs}}
 driver.pending_actions=[{...both,jobs:[{...jobs[0],summary:'Friday'}]}]
 await assert.rejects(svc.perform({id,action:'respond',choice:'deny',review:groupDecision(both)!}),/changed/)
 assert.equal(calls.some(c=>c.method==='groups.approve'),false)
 driver.pending_actions=[outer]
 await svc.perform({id,action:'respond',choice:'deny',review})
 assert.deepEqual(calls.filter(c=>c.method==='groups.approve').map(c=>c.params.choice),['deny'])
})
test('a group request carries the facts and schedule title a chat shows, and a changed fact is a changed request',async()=>{
 const ask=(extra:object)=>({...approval,approval:{...approval.approval,...extra}})
 assert.equal(groupDecision(approval)!.facts,undefined)
 const place=ask({why:'Matches `git push`',runs_on:'ssh',boundary:{availability:'verified'},effect:{action:'send',recipients:['ivy@example.com']}})
 const {card,title,schedule}=decisionCard(groupDecision(place)!)!
 assert.deepEqual([card.place?.name,card.why,card.effect?.recipients,title,schedule],['ssh','Matches `git push`',['ivy@example.com'],undefined,false])
 const job=ask({kind:'schedule',command:'<cron_create> (schedule approval)',description:'Every morning: water report',jobs:[{index:1,name:'Water report',summary:'daily'}]})
 const shown=decisionCard(groupDecision(job)!)!
 assert.deepEqual([shown.title,shown.schedule],['Schedule this job?',true])
 const {actions:svc,driver}=actions()
 driver.pending_actions=[ask({runs_on:'device'})]
 await assert.rejects(svc.perform({id,action:'respond',choice:'once',review:groupDecision(ask({runs_on:'docker'}))!}),/changed/)
 driver.pending_actions=[place]
 await svc.perform({id,action:'respond',choice:'once',review:groupDecision(place)!})
})
