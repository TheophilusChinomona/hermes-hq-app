import {strict as assert} from 'node:assert'
import test from 'node:test'
import type {CanonicalSnapshot} from '../vendor/hermes/gateway-contract.generated'
import type {GatewayClient} from '../vendor/hermes/node/gateway-client'
import {createOwnedChat} from '../electron/ownedChat'
import {taskChats} from '../electron/taskChat'
import {normalizeTask,normalizeTaskList,taskChatTarget,taskRequest,taskWatcher} from '../src/shared/tasks'
import {allowsRead} from '../src/shared/readOnly'

const request={profile:'jasper',id:'task-718',bot:'atlas',rev:3}
const task=normalizeTask({id:request.id,rev:request.rev,who:'together',bot:'atlas',title:'Choose the proof',notes:'The short edition.'})
const hidden={title:'Task: Choose the proof · task-7',request_id:'req1',hidden:true,follow_profile_config:true} as const
const empty={
  session_id:'fresh',stored_session_id:'fresh',message_count:0,revision:4,execution_generation:5,
  messages:[], running:false,info:{profile_name:'atlas',title:null}
} as unknown as CanonicalSnapshot
const confirmation={...empty,revision:5,info:{...empty.info,title:hidden.title}}
const receipt={session_id:'fresh',operation:'sidebar',hidden:true,title:hidden.title,revision:5}
const unavailable='gateway does not support these session options: hidden'

function gateway(results:unknown[]) {
  const calls:{method:string;params:Record<string,unknown>}[]=[]
  const client={
    async request(method:string,params:Record<string,unknown>) {
      calls.push({method,params})
      const result=results.shift()
      if (result instanceof Error) throw result
      return result
    },
  } as unknown as Pick<GatewayClient,'request'>
  return {calls,create:(check=()=>{})=>createOwnedChat(client,'atlas',hidden,check)}
}

test('the installed gateway path saves the hidden flag and task or group title atomically before attachment',async()=>{
  const {calls,create}=gateway([Error(unavailable),empty,receipt,confirmation])
  assert.deepEqual(await create(),confirmation)
  assert.deepEqual(calls.map(c=>c.method),['session.create','session.create','session.mutate','session.resume'])
  assert.deepEqual(calls[1].params,{follow_profile_config:true,request_id:'req1'})
  assert.deepEqual(calls[2].params.payload,{title:hidden.title,hidden:true})
  assert.equal(calls[2].params.expected_revision,4)
  assert.equal(calls[2].params.expected_generation,5)
  assert.equal(calls[3].params.omit_messages,true)
  const direct=gateway([confirmation])
  assert.deepEqual(await direct.create(),confirmation)
  assert.equal(direct.calls.length,1)
})

test('lost create receipts, populated sessions and mismatched metadata cannot start a task or room turn',async()=>{
  for (const problem of ['connection lost','deadline exceeded','gateway does not support these session options: hidden, title']) {
    const probe=gateway([Error(problem)])
    await assert.rejects(probe.create())
    assert.equal(probe.calls.length,1)
  }
  for(const result of [{message_count:1},{running:true},{messages:[{role:'user'}]},{pending:[{}]},
    {info:{title:'Main chat'}},{info:{profile_name:'someone-else'}},{info:{archived:true}},{info:{hidden:false}}]) {
    await assert.rejects(gateway([{...confirmation,...result}]).create(),/confirmed/)
  }
  for(const wrong of [{hidden:false},{revision:null},{session_id:'other'},{title:'Another task'}])
    await assert.rejects(gateway([Error(unavailable),empty,{...receipt,...wrong},confirmation]).create(),/confirmed/)
  for(const wrong of [{session_id:'other'},{revision:6},{execution_generation:6},{info:{title:'Renamed'}}])
    await assert.rejects(gateway([Error(unavailable),empty,receipt,{...confirmation,...wrong}]).create(),/confirmed/)
  const beforeBind=gateway([Error(unavailable),empty,receipt,confirmation])
  let stage=0
  await assert.rejects(beforeBind.create(()=>{if(++stage===2)throw Error('account switched')}),/switched/)
  assert.equal(beforeBind.calls.length,2)
})

test('task links stay bound to one assignment, fail closed on a gateway switch and cannot be written in read-only mode',async()=>{
  assert(!allowsRead('taskChat',request))
  let owner='one'
  const linked={...task,rev:4,chat:{profile:'atlas',session_id:'fresh'}}
  const service={
    owner:()=>owner,
    list:async()=>normalizeTaskList({tasks:[task],rev:4}),
    create:async()=>confirmation,
    link:async()=>linked,
  }
  assert.deepEqual(await taskChats(service)(request),linked)
  for(const invalid of [{bot:'jasper'},{rev:4},{id:'different'},{rev:-1}])
    await assert.rejects(taskChats({...service,create:async()=>assert.fail('No create')})({...request,...invalid}),/changed/)
  for(const result of [{tasks:[{...task,status:'done'}]},{tasks:[task,task]},{tasks:[task],settings:{enabled:false}}])
    await assert.rejects(taskChats({...service,list:async()=>normalizeTaskList({rev:4,...result})})(request),/changed/)
  await assert.rejects(taskChats({...service,create:async()=>{owner='two';return confirmation},
    link:async()=>assert.fail('No write after switching owners')})(request),/changed/)
  await assert.rejects(taskChats({...service,link:async()=>({...linked,chat:{profile:'other',session_id:'fresh'}})})(request),/changed/)
  assert.equal(normalizeTask({...linked,bot:'different'}).chat,undefined)
  assert.equal(normalizeTask({...linked,who:'me',bot:null}).chat?.session_id,'fresh')
  assert.equal(normalizeTask(linked).chat?.session_id,'fresh')
})

test('task chat requests keep visible notes and step assignments in the editable request',()=>{
  const request=taskRequest({...task,steps:[{id:'a',title:'Write notes',who:'me',done:true},{id:'b',title:'Review proof',who:'bot',done:false}]})
  assert.match(request,/ask me which parts/)
  assert.match(request,/The short edition\./)
  assert.match(request,/\[x\] Write notes \(me\)\n- \[ \] Review proof \(you\)/)
  assert.match(request,/\(Task id task-718\)$/)
  assert.match(taskRequest({...task,who:'bot'}),/^Please start on this now/)
})

test('a personal task names its own list watcher and never substitutes its creator for a missing watcher', () => {
  const {tasks:[mine], sections} = normalizeTaskList({
    rev:4, tasks:[{...task,who:undefined,bot:null,section:'proofs',created_by:'jasper',source:{profile:'jasper'}}],
    sections:[{id:'other',name:'Other',bot:'jasper'}, {id:'proofs',name:'Proofs',bot:'atlas'}],
  })
  const target = (t: typeof mine) => taskChatTarget(t, () => true, sections)
  assert.equal(taskWatcher(mine, sections), 'atlas')
  assert.equal(target(mine), 'atlas')
  assert.equal(taskChatTarget(mine, id => id !== 'atlas', sections), undefined)
  assert.equal(target({...mine,section:'missing'}), 'jasper')
  assert.equal(taskWatcher({...mine,status:'done'},sections), undefined)
  for (const who of ['bot','together'] as const)
    assert.equal(target({...mine,who,bot:'jasper'}), 'jasper')
  assert.equal(target(normalizeTask({...mine,who:null,chat:{profile:'jasper',session_id:'saved'}})), 'jasper')
  assert.match(taskRequest(mine, false, true), /^Can you help me with this task/)
})

test('a watcher must still match the reviewed task list when opening a new chat', async () => {
  const mine = {...task,who:'me' as const,bot:null,section:'proofs',created_by:'atlas'}
  const linked = {...mine,rev:4,chat:{profile:'atlas',session_id:'fresh'}}
  let watcher: string | undefined = 'atlas'
  let created = 0
  const open = taskChats({
    owner:()=>'one',
    list:async()=>normalizeTaskList({tasks:[mine],rev:4,sections:[{id:'proofs',name:'Proofs',bot:watcher}]}),
    create:async()=>{ created++; return confirmation },
    link:async link=>{ assert.equal(link.watcher,'atlas'); return linked },
  })
  const reviewed = {...request,watcher}
  await assert.rejects(open(request), /changed/)
  watcher = 'jasper'
  await assert.rejects(open(reviewed), /changed/)
  watcher = undefined // The creator is still Atlas, but the reviewed watcher is gone.
  await assert.rejects(open(reviewed), /changed/)
  assert.equal(created, 0)
  watcher = 'atlas'
  assert.deepEqual(await open(reviewed), linked)
  assert.equal(created, 1)
})

test('the task index exposes only linked conversations in their owning profile',async()=>{
  const {taskChatIndex}=await import('../src/shared/taskChatIndex')
  const list=normalizeTaskList({rev:5,tasks:[
    {id:'a',rev:1,title:'Proof',who:'bot',bot:'ivy',chat:{profile:'ivy',session_id:'proof'}},
    {id:'b',rev:2,title:'Notes',who:'me',status:'done',chat:{profile:'otto',session_id:'proof'}},
    {id:'c',rev:3,title:'Reassigned',who:'bot',bot:'ivy',chat:{profile:'otto',session_id:'old'}},
    {id:'d',rev:4,title:'No chat',who:'me'},
    {id:'e',rev:5,title:'Duplicate',who:'bot',bot:'ivy',chat:{profile:'ivy',session_id:'proof'}},
    {id:'f',rev:6,title:'Scheduled',who:'bot',bot:'ivy',chat:{profile:'ivy',session_id:'cron_test'}},
  ]})
  const index=taskChatIndex(list)
  assert.deepEqual(index.get('ivy')?.map(r=>[r.title,r.id]),[['Task: Proof','proof']])
  assert.deepEqual(index.get('otto')?.map(r=>[r.title,r.id,r.done]),[['Task: Notes','proof',true]])
  assert.equal(taskChatIndex({...list,enabled:false}).size,0)
  assert(allowsRead('taskChatIndex',undefined))
})
