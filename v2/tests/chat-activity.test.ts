import test from 'node:test'
import assert from 'node:assert/strict'
import {progressCard,rememberDismissals,teammateRows,workRows} from '../src/shared/chatActivity'
import {emptyThread,toMessages} from '../src/shared/messages'
import {chunks} from '../src/shared/chat-steps'
import type {BotDeliveryRow,TranscriptMessage} from '../vendor/hermes/gateway-contract.generated'

test('teammate receipts expire and dismissed states reappear only when changed',()=>{
 const now=Date.now()
 const row:BotDeliveryRow={delivery_id:'id',target:'scout',target_handle:'scout',state:'working',preview:'Preparing',since:now/1000}
 const source={sender:'atlas',deliveries:[row,row,{...row,delivery_id:'old',since:(now-86400000)/1000}]}
 assert.deepEqual(teammateRows(source,'scout',now),[])
 const visible=teammateRows(source,'atlas',now)
 assert.equal(visible.length,1)
 const dismissed=rememberDismissals(undefined,[visible[0].key])
 assert.equal(visible[0].attention,false)
 row.state='waiting_on_you'
 row.waiting_on='clarify'
 const changed=teammateRows(source,'atlas',now)[0]
 assert.equal(changed.detail,'Question for you')
 assert.equal(changed.attention,true)
 assert.equal(dismissed.includes(changed.key),false)
 row.state='failed'
 row.reason='unknown_outcome'
 assert.equal(teammateRows(source,'atlas',now)[0].detail,'Outcome unknown')
 assert.equal(rememberDismissals(dismissed,Array.from({length:320},(_,i)=>String(i))).length,256)
})
test('running work excludes foreign sessions and exited commands',()=>{
 const entry={session_id:'p2',status:'running',command:'# Updating the catalog\nconvert pages'}
 const tasks=workRows([entry,{...entry,session_id:'p1',session_scoped:false},{...entry,session_id:'p3',status:'exited'}])
 assert.equal(tasks.length,1)
 assert.equal(tasks[0].title,'Updating the catalog')
})
test('stored steps resolve to a single recorded run and notes do not duplicate checklists',()=>{
 const session={...emptyThread('atlas'),sid:'file',todos:{revision:2,admission_id:'work-1',
   markdown:'- [ ] Print\nUse matte stock.',todos:[{content:'Print',status:'in_progress'}]},
   rows:toMessages(['work-1','work-2'].map((id,i)=>({role:'tool',row_id:i+1,admission_id:id,name:'read_file',text:id} as TranscriptMessage)))}
 const card=progressCard(session)!
 assert.equal(card.notes,'Use matte stock.')
 assert.deepEqual(card.timeline.map(r=>r.result),['work-1'])
 assert.equal(progressCard({...session,todos:{revision:2,todos:session.todos.todos}})?.timeline.length,0)
})
test('helper reports and their original steps keep their order across hydration',()=>{
 const rows=toMessages([
   {row_id:45,role:'user',display_kind:'async_delegation_complete',text:'First report',timestamp:14},
   {row_id:46,role:'tool',name:'read_file',text:'First detail',timestamp:15},
   {row_id:47,role:'user',display_kind:'async_delegation_complete',text:'Second report',timestamp:16},
   {row_id:48,role:'assistant',text:'Ready.',timestamp:17},
 ] as TranscriptMessage[])
 const groups=chunks(rows,true).groups
 assert.equal(groups.length,2)
 assert.deepEqual(groups[0].activity?.map(g=>g.id),['row:45','row:46','row:47'])
 assert.equal(groups[0].activity?.[1].tools?.[0].result,'First detail')
 assert.equal(chunks(rows,true,undefined,{reveal:true}).groups.length,4)
})
