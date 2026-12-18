import test from 'node:test'
import assert from 'node:assert/strict'
import {ToolOutputs} from '../electron/toolOutputs'
import {GatewayHttpError,type HttpRequest} from '../electron/gatewayHttp'
import {localPage,outputPageSize} from '../src/shared/toolOutput'
import {activityPayload,providerWait} from '../src/shared/providerActivity'
import {emptyThread,eventIn} from '../src/shared/messages'

const text='a'.repeat(outputPageSize-1)+'😀'+'b'.repeat(outputPageSize)+'end'
const reference={profile:'atlas',schema:'tool.content.v1',session_id:'one',row_id:7,bytes:51200}
const row={role:'tool',row_id:7,display_payload_ref:reference}
test('local Unicode pages and copy retrieve the exact value without a server read',async()=>{
 const outputs=new ToolOutputs()
 const token=outputs.capture('atlas','one',{role:'tool'},text)!
 const first=await outputs.read({token})
 assert.equal(first.next,20000)
 assert.ok(first.text.endsWith('😀'))
 const middle=await outputs.read({token,offset:first.next})
 assert.equal(middle.next,40000)
 const last=await outputs.read({token,offset:middle.next})
 assert.equal(last.text,'end')
 assert.equal(last.next,undefined)
 assert.equal(first.text+middle.text+last.text,text)
 assert.equal((await outputs.read({token,full:true})).text,text)
 outputs.forget('atlas')
 await assert.rejects(outputs.read({token}),/no longer/)
 assert.throws(()=>localPage('one',4))
})
test('only an observed public row on this profile grants a read, even when the provider returns JSON',async()=>{
 let owner='a'
 const calls:HttpRequest[]=[]
 const outputs=new ToolOutputs(async q=>{
   calls.push(q)
   if(q.query)return {schema:'tool.preview.v1',content:'ok',offset:0,total_chars:10,next_offset:2}
   return {content:{summary:'ok'}}
 },()=>owner)
 outputs.ready('atlas',{version:1,history_path:'dispatch-performance.v1'})
 for(const change of [{role:'assistant'},{channel:'analysis'},{phase:'analysis'},{display_content:''},{display_kind:'hidden'},{display_metadata:{model_only:true}}])
    assert.equal(outputs.capture('atlas','one',{...row,...change},text),undefined)
 for(const change of [{session_id:'other'},{profile:'other'},{row_id:8},{row_id:-1},{bytes:-1}]){
   const token=outputs.capture('atlas','one',{...row,display_payload_ref:{...reference,...change}},'preview')!
   await assert.rejects(outputs.read({token}),/can’t load/)
 }
 assert.equal(calls.length,0)
 const token=outputs.capture('atlas','one',row,'preview')!
 assert.deepEqual(await outputs.read({token}),{text:'ok',offset:0,total:10,next:2})
 assert.equal(calls[0].path,'/api/plugins/dispatch-performance/sessions/one/messages/7/content/preview')
 assert.deepEqual(calls[0].query,{offset:'0',max_chars:'20000'})
 assert.equal((await outputs.read({token,full:true})).text,JSON.stringify({summary:'ok'},null,2))
 owner='b'
 await assert.rejects(outputs.read({token}),/no longer/)
 assert.equal(calls.length,2)
})
test('unavailable, expired, oversized and non-advancing output have explicit errors',async()=>{
 for(const [status,message] of [[404,/no longer/],[413,/too large/],[422,/as text/],[503,/can’t load/],[200,/invalid page/]] as const){
   const outputs=new ToolOutputs(async()=>{
    if(status!==200)throw new GatewayHttpError(status)
    return {schema:'tool.preview.v1',content:'ok',offset:0,total_chars:10,next_offset:0}
   })
   const token=outputs.capture('atlas','one',row,'partial')!
   await assert.rejects(outputs.read({token}),message)
 }
})
test('only explained provider waits and safe reasoning summaries reach the timeline',()=>{
 let chat=emptyThread('atlas')
 let seq=0
 const push=(type:string,p:Record<string,unknown>,now:number)=>{
   const payload=activityPayload(type,p)
   chat=eventIn(chat,{kind:'chat',profile:'atlas',sid:'one',run:'same',type,payload,seq:++seq},now)
 }
 push('message.start',{},1000)
 push('thinking.delta',{text:'⏳ Still waiting on the provider'},1100)
 assert.equal(chat.waitingReason,'Still waiting on the provider')
 push('thinking.delta',{text:'⠧ Working'},1200)
 assert.equal(chat.waitingReason,undefined)
 assert.equal(providerWait('Provider overloaded'),undefined)
 push('thinking.delta',{text:'⚠ Provider overloaded'},1300)
 push('reasoning.delta',{text:'INTERNAL-THOUGHT'},1500)
 assert.equal(chat.waitingReason,undefined)
 assert.deepEqual(activityPayload('reasoning.delta',{text:'private'}),{})
 push('reasoning.delta',{text:'more'},2000)
 push('reasoning.available',{text:'A brief summary.'},4500)
 for(let i=0;i<2;i++)push('status.update',{kind:'fallback',text:'Switched to fallback model.'},4501+i)
 push('status.update',{kind:'hidden',text:'private'},4510)
 push('message.complete',{text:'A public answer.'},5000)
 assert.equal(chat.rows.length,2)
 assert.equal(chat.rows[0].text,'Switched to fallback model.')
 assert.equal(chat.rows[1].thoughtSeconds,3)
 assert.equal(chat.rows[1].thought,'A brief summary.')
 assert.equal(chat.thinkingSince,undefined)
 assert.doesNotMatch(JSON.stringify(chat),/PRIVATE|INTERNAL-THOUGHT/i)
})
