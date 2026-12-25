import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {availableMode,busyMode,typedSend,oppositeMode} from '../src/shared/busyMode'
import {requestText} from '../src/shared/conversationText'
import {ConversationModes,correctReply,questionGuidance} from '../electron/conversationModes'
import type {Thread} from '../src/shared/types'
import type {GatewayClient} from '../vendor/hermes/node/gateway-client'
import type {CanonicalSnapshot} from '../vendor/hermes/gateway-contract.generated'

const base={sid:'studio',profile:'atlas',generation:7,running:true,modelSession:true,autoGuidance:true,files:[],prompts:[],queued:[],draft:'Make that three.'} as unknown as Thread
test('busy settings prefer a synced choice and a shortcut changes one plain message',()=>{
 assert.equal(busyMode({},'steer'),'steer')
 assert.equal(busyMode({'hqn.sendWhileBusy':'queue'},'auto'),'queue')
 assert.equal(busyMode({'hqn.sendWhileBusy':'garbage'},'auto'),'auto')
 assert.deepEqual([availableMode('auto',true),availableMode('queue',true),availableMode('auto',false)],['steer','queue','auto'])
 assert.equal(oppositeMode('queue'),'steer')
 assert.equal(oppositeMode('auto'),'queue')
 assert.equal(typedSend(base,'auto')?.steerGeneration,7)
 assert.equal(typedSend(base,'steer')?.steerGeneration,7)
 assert.equal(typedSend(base,'queue')?.steerGeneration,undefined)
 assert.equal(typedSend({...base,autoGuidance:false},'auto')?.mode,'steer')
 for(const change of [{quoted:{}},{draft:'/save'},{held:true},{links:['https://example.org']},{files:[{}]},{prompts:[{}]},{queued:[{}]},{profile:'room:first'},{modelSession:false}])
   assert.equal(typedSend({...base,...change} as Thread,'auto'),undefined)
})
test('summarizing skips live corrections without changing the chosen mode',()=>{
 for(const mode of ['auto','steer','queue'] as const){
   const thread={...base,compacting:true,draft:'https://example.org/print?size=a4'}
   assert.deepEqual(typedSend(thread,mode),{mode,steerGeneration:undefined})
   assert.equal(typedSend({...thread,compacting:false},mode)?.steerGeneration,mode==='queue'?undefined:7)
 }
})
function checkDecisionGuidance(model:string) {
 assert.match(model,/before each clarify call.*visible plain-text paragraph in chat.*40 characters.*what each option changes.*Then use clarify with only the short question.*choices/)
 assert.doesNotMatch(model,/blank line|start each question with/i)
}

const target={session_id:'studio',stored_session_id:'saved-studio',info:{desktop_protocol:'hermes-gateway-v1',profile_name:'atlas'},queue_held:false} as CanonicalSnapshot
test('Auto tags only this account and chat after a matching start in either order',()=>{
 const root=mkdtempSync(join(tmpdir(),'hq-guidance-'))
 try{
  let owner='first'
  const open=()=>{
    const m=new ConversationModes(root,()=>owner)
    m.attach('atlas',target)
    return m
  }
  // A chat that already received the old inline-question instructions must be updated once.
  const old = createHash('sha256').update(JSON.stringify([owner,'atlas','saved-studio','clarify-v1'])).digest('hex')
  writeFileSync(join(root,'auto-chats.json'),JSON.stringify([old]))
  const first=open()
  const text=(m:ConversationModes)=>m.prompt('atlas','studio','hello')!
  const short='[Hermes HQ Auto]\n\nhello'
  const long=text(first)
  assert.match(long.text,/delegate_task/)
  first.remember('atlas','studio','queued-1',short)
  assert.ok(open().matches('atlas','studio','queued-1',short))
  assert.ok(!open().matches('atlas','studio','queued-1',short+'!'))
  assert.ok(!open().matches('atlas','studio','queued-2',short))
  assert.ok(!open().matches('atlas','other','queued-1',short))
  assert.doesNotMatch(readFileSync(join(root,'auto-receipts.json'),'utf8'),/hello|studio|atlas|queued-1/)
  assert.match(long.text,/ask here before acting or delegating/)
  checkDecisionGuidance(long.text)
  assert.equal(first.prompt('atlas','studio','/save'),undefined)
  first.submitted('atlas','studio',long.scope,'queued','a')
  first.started('atlas','other','a')
  assert.equal(text(first).text,long.text)
  first.started('atlas','studio','a')
  assert.equal(text(open()).text,short)
  const receipt=readFileSync(join(root,'auto-chats.json'),'utf8')
  assert.doesNotMatch(receipt,/studio|atlas|hello|first/)
  owner='second'
  const second=open()
  assert.ok(!second.matches('atlas','studio','queued-1',short))
  assert.equal(text(second).text,long.text)
  second.started('atlas','studio','b')
  second.submitted('atlas','studio',text(second).scope,'queued','b')
  assert.equal(text(second).text,short)
  second.attach('atlas',{...target,queue_held:undefined})
  assert.equal(text(second),undefined)
 }finally{rmSync(root,{recursive:true,force:true})}
})
test('a waiting receipt blocks later steering even before the pending-queue event arrives', () => {
 for (const delivery of ['queued','unknown'] as const) for (const mode of ['auto','steer','queue'] as const) {
   const rows = [{id:'first',role:'user' as const,time:1,text:'First waiting message',delivery}]
   assert.equal(typedSend({...base,rows},mode),undefined)
 }
})

const ack={execution_generation:7,text:'correction'}
const refused={...ack,status:'rejected',delivered:false}
async function attempt(...responses:unknown[]){
 const methods:string[]=[]
 const client={async request(method:string,p:unknown){
    assert.deepEqual(p,{...ack,session_id:'studio'})
    methods.push(method)
    const value=responses.shift()
    if(value instanceof Error)throw value
    return value
 }} as unknown as GatewayClient
 const receipt=await correctReply(client,'studio','correction',7,()=>true)
 return [receipt?.status,...methods]
}
test('steer and queued submit are reserved for a definite refusal on the exact generation',async()=>{
 assert.deepEqual(await attempt({...ack,status:'redirected'}),['steered','session.redirect'])
 assert.deepEqual(await attempt({...ack,status:'queued'}),['scheduled','session.redirect'])
 assert.deepEqual(await attempt(refused,{...ack,status:'queued'}),['steered','session.redirect','session.steer'])
 assert.deepEqual(await attempt(refused,refused),[undefined,'session.redirect','session.steer'])
 for(const response of [{...ack,status:'rejected'},{...refused,execution_generation:8},{...refused,ref:{session_id:'other'}},{...refused,text:'wrong'},new Error('Connection lost'),null]){
    assert.deepEqual(await attempt(response),['unknown','session.redirect'])
    assert.deepEqual(await attempt(refused,response),['unknown','session.redirect','session.steer'])
 }
})

test('ordinary question guidance survives replay without enabling Auto or changing the visible text', () => {
 const send = {text:'Choose the wood.',files:[],profile:'atlas',id:'test',mode:'steer' as const}
 const model = questionGuidance(send)!
 checkDecisionGuidance(model)
 assert.doesNotMatch(model,/Hermes HQ Auto|delegate_task/)
 assert.equal(requestText(model),send.text)
 assert.equal(questionGuidance({...send, text:'/help'}),undefined)
 assert.equal(questionGuidance({...send, voice:true}),undefined)
 assert.equal(questionGuidance({...send, mode:undefined}),undefined)
 assert.equal(questionGuidance({...send, text:'x'.repeat(999999)}),undefined)
})
