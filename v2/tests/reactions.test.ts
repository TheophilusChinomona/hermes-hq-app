import assert from 'node:assert/strict'
import {test} from 'node:test'
import {reactionChips,reactionList,rowReactions,tapbacks,reactionTarget} from '../src/shared/reactions'
import {toMessages} from '../src/shared/messages'
import type {Message,Thread} from '../src/shared/types'

test('native reaction order, newest per author, grouped count and accessibility names',()=>{
 const sample=[
  {author:'  User ',emoji:'❤️',at:9},
  {author:'Agent',emoji:'❤️',at:6},
  {author:'user',emoji:'👍',at:1},
  {author:' guest ',emoji:'‼️'},{author:'guest',emoji:'😂'},
  {author:'unknown',emoji:'n'.repeat(20)},{emoji:''},null,
 ]
 const members=rowReactions({display_metadata:JSON.stringify({reactions:sample})})
 assert.deepEqual(reactionChips(members,'Jasper'),[
   {emoji:'❤️',mine:true,authors:['you','Jasper']},{emoji:'😂',mine:false,authors:['guest']}])
 assert.equal(members.reaction,'❤️')
 assert.deepEqual(tapbacks.map(t=>t[0]),['❤️','👍','👎','😂','‼️','❓'])
 assert.deepEqual(rowReactions({display_metadata:{reactions:sample},reactions:[]}),{})
 assert.equal(reactionList(Array.from({length:510},(_,i)=>({author:'bot'+i,emoji:'👍'})))?.length,64)
 assert.deepEqual(reactionList([{emoji:'👍'}]),[{author:'user',emoji:'👍'}])
})
test('older metadata may carry a hidden instruction or reactions, and displayed rows keep only public information',()=>{
 const stored=[
  {row_id:11,role:'assistant',text:'private',display_metadata:'{"model_only":true}'},
  {row_id:12,role:'assistant',text:'Ready',display_metadata:'{"reactions":[{"author":"agent","emoji":"👍"}]}'},
 ]
 const rows=toMessages(stored as never)
 assert.equal(rows.length,1)
 assert.equal(rows[0].id,'row:12')
 assert.equal(rows[0].reactions?.[0].author,'agent')
 assert.equal(rows[0].reaction,undefined)
})
test('a reaction requires a durable row or the most recent matching role, never a room id or cached message',()=>{
 const first={id:'live-1',role:'assistant',text:'Old'} as Message
 const last={...first,id:'live-2'}
 const t={sid:'session',profile:'jasper',rows:[first,last]} as Thread
 assert.equal(reactionTarget(first,t),undefined)
 assert.deepEqual(reactionTarget(last,t),{newest_role:'assistant'})
 assert.deepEqual(reactionTarget({...first,reactionRow:18},t),{row_id:18})
 assert.equal(reactionTarget(last,{...t,cachedAt:5}),undefined)
 assert.equal(reactionTarget(last,{...t,profile:'room:studio'}),undefined)
})
