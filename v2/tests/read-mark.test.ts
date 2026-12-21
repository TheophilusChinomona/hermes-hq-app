import assert from 'node:assert/strict'
import {test} from 'node:test'
import {gatewayReadMark} from '../electron/readMark'
import type {GatewayHttp} from '../electron/gatewayHttp'
import {readChoice} from '../src/shared/readMark'
import {allowsRead} from '../src/shared/readOnly'
const owner={profile:'jasper',sid:'jasper-main'}
const row={profile:owner.profile,id:owner.sid,last_read_at:0,last_active:30,runtime_revision:11,runtime_generation:3}
const verify=async()=>owner.sid
test('read sync drops an offline read on new activity, scopes writes, and never edits an ambiguous or unsupported chat',async()=>{
 const changes:Parameters<GatewayHttp>[0][]=[]
 const service:GatewayHttp=async q=>{
   if(q.method==='PATCH'){changes.push(q);return {ok:true,session_id:row.id}}
   return row
 }
 const q={...owner,intent:{through:29999-1,unread:false}}
 assert.ok((await gatewayReadMark(service,q,verify)).moved)
 assert.equal(changes.length,0)
 q.intent.through=30000
 await assert.rejects(gatewayReadMark(service,q,async()=>'another-bot'))
 await assert.rejects(gatewayReadMark(service,{...q,profile:'other'},verify))
 assert.ok((await gatewayReadMark(async()=>({id:row.id,profile:row.profile}),q,verify)).unsupported)
 assert.equal(changes.length,0)
 assert.ok(allowsRead('readMark',owner))
 assert.ok(!allowsRead('readMark',q))
 assert.equal((await gatewayReadMark(service,q,verify)).watermark,30000)
 assert.equal(changes.length,1)
 const sent=changes[0]
 assert.equal(sent.profile,owner.profile)
 assert.equal(sent.path,'/api/sessions/jasper-main')
 assert.deepEqual(sent.body,{profile:row.profile,request_id:(sent.body as Record<string,string>).request_id,unread:false,expected_revision:11,expected_generation:3})
 await assert.rejects(gatewayReadMark(async p=>{if(p.method==='PATCH')throw Error('stale revision');return row},q,verify),/stale revision/)
})
test('an explicit unread differs from never read and an old watermark does not hide a later reply',()=>{
 assert.equal(readChoice({watermark:1000,activity:11000},11000,false,undefined,900),'read')
 assert.equal(readChoice({watermark:1000,activity:12000},11000,false,undefined,900),'unread')
 assert.equal(readChoice({watermark:0,activity:11000},11000,false,undefined,0),'unread')
 assert.equal(readChoice({watermark:-1,activity:10},10,false),undefined)
 assert.equal(readChoice({watermark:0,activity:10},10,false),'unread')
 assert.equal(readChoice({watermark:0,activity:10},10,true),undefined)
 assert.equal(readChoice({watermark:0,activity:10},10,false,0),undefined)
 assert.equal(readChoice({watermark:1000,activity:11000},11000,false),'unread')
 assert.equal(readChoice({watermark:11000,activity:10000},11000,false),'read')
})

test('hidden canonical Bot chats require ownership and both revision guards', async () => {
  const read = {...owner,intent:{through:30000,unread:false}}
  let writes=0
  const hidden:GatewayHttp=async q=>{
    if(q.method==='PATCH'){ writes++; return {ok:true} }
    return {...row,hidden:true}
  }
  await assert.rejects(gatewayReadMark(hidden,read,async()=> 'another'))
  await assert.rejects(gatewayReadMark(hidden,owner,async()=> 'another'))
  assert.ok((await gatewayReadMark(async()=>({...row, runtime_generation:undefined}),read,verify)).unsupported)
  assert.equal(writes,0)
  await gatewayReadMark(hidden,read,verify)
  assert.equal(writes,1)
})
