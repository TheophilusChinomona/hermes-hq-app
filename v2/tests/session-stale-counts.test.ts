import {test} from 'node:test'
import assert from 'node:assert/strict'
import {checkListed,reviewStamp} from '../src/shared/sessionReview'
import {actionPayload,checkSessionEdit} from '../electron/sessionHistory'
import type {CanonicalSnapshot,CanonicalSessionListRow} from '../vendor/hermes/gateway-contract.generated'

// Shapes read from a real gateway. The list names the storage ('local'), the
// snapshot names the surface that created the chat ('gui'). A snapshot that
// carries the history counts rows archived by a compaction, and its activity
// time can be a few seconds older than the list's.
const at=1000
function chat(count:number,archived=0,older=0){
 const row:CanonicalSessionListRow={session_id:'side',id:'side',title:'Long review',source:'local',message_count:count,running:false,last_active_at:at,started_at:100}
 const snap={session_id:'side',revision:9,execution_generation:2,running:false,message_count:count+archived,
  messages:archived?Array.from({length:count+archived},(_,i)=>({role:'user',row_id:i+1,archived:i<archived})):[],
  info:{source:'gui',title:'Long review',profile_name:'studio',last_active_at:at-older}} as unknown as CanonicalSnapshot
 return {row,snap,listed:reviewStamp(row)}
}
const cases={
 'source local in the list, gui in the snapshot':chat(12),
 '92 listed, 154 in the snapshot with 62 archived':chat(92,62),
 '261 listed, 870 in the snapshot with 609 archived':chat(261,609),
 'a snapshot activity time 27 seconds older':chat(12,0,27),
}
const actions=['pin','unpin','read','unread','archive','prepareDelete'] as const
for(const [name,{row,snap,listed}] of Object.entries(cases))test(name+' blocks no change, on any retry',()=>{
 for(let retry=0;retry<2;retry++){
  for(const action of actions){
   checkListed(listed,row,action)
   assert.doesNotThrow(()=>actionPayload({action,sid:'side',profile:'studio',listed},snap),action)
  }
  // Rename, the committed delete and rewind.
  assert.doesNotThrow(()=>checkSessionEdit({profile:'studio',sid:'side',listed},snap))
  assert.doesNotThrow(()=>actionPayload({action:'delete',sid:'side',profile:'studio',revision:9,generation:2},snap))
 }
})
test('a chat that really gained messages is still refused before delete, archive, rename or rewind',()=>{
 for(const [before,after] of [[chat(92,62),chat(94,62)],[chat(12),chat(13)]]){
  for(const action of ['archive','prepareDelete'] as const){
   assert.throws(()=>checkListed(before.listed,after.row,action),/changed/,action)
   assert.throws(()=>actionPayload({action,sid:'side',profile:'studio',listed:before.listed},after.snap),/changed/,action)
  }
  assert.throws(()=>checkSessionEdit({profile:'studio',sid:'side',listed:before.listed},after.snap),/changed/)
 }
 const {snap}=chat(12)
 for(const action of ['delete','rewind'] as const){
  assert.throws(()=>actionPayload({action,sid:'side',profile:'studio',revision:8,generation:2,row:1},snap),/changed/)
  assert.throws(()=>actionPayload({action,sid:'side',profile:'studio',revision:9,generation:1,row:1},snap),/changed/)
 }
})
test('pin, unpin, read and unread ignore what the chat has done since it was listed',()=>{
 const {row,snap,listed}=chat(12)
 for(const change of [{message_count:240},{last_active_at:at+900},{title:'Renamed'},{source:'tui'}])
  for(const action of ['pin','unpin','read','unread'] as const){
   checkListed(listed,{...row,...change},action)
   actionPayload({action,sid:'side',profile:'studio',listed},{...snap,message_count:240})
  }
})
test('only pinning is allowed while the chat works, and protected chats stay protected',()=>{
 const {row,snap,listed}=chat(12)
 const busy={...snap,running:true,prompts:[{}]} as unknown as CanonicalSnapshot
 for(const action of ['pin','unpin'] as const){
  checkListed(listed,{...row,running:true},action)
  actionPayload({action,sid:'side',profile:'studio',listed},busy)
 }
 for(const action of ['read','unread','archive','prepareDelete'] as const){
  assert.throws(()=>checkListed(listed,{...row,running:true},action))
  assert.throws(()=>actionPayload({action,sid:'side',profile:'studio',listed},busy))
 }
 for(const action of ['pin','unpin','read','unread'] as const){
  assert.throws(()=>checkListed(listed,{...row,source:'kanban'},action))
  assert.throws(()=>actionPayload({action,sid:'side',profile:'studio',listed},{...snap,info:{...snap.info,task_id:'t'}} as CanonicalSnapshot))
  assert.throws(()=>actionPayload({action,sid:'side',profile:'studio',listed},{...snap,info:{...snap.info,profile_name:'other'}}))
 }
})
