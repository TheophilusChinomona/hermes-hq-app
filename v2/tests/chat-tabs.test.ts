import test from 'node:test'
import {strict as assert} from 'node:assert'
import {selectTabs,tabOrder,rememberTabs,dismissTab,type ChatTab} from '../src/shared/chatTabs'
const row=(id:string,at:number,fields:Partial<ChatTab>={}):ChatTab=>({id,title:id,at,needs:false,working:false,unread:false,pinned:false,...fields})
test('seven side chats prioritize the selected chat, work, requests, unread rows and pins over recent history',()=>{
 const all=Array.from({length:12},(_,i)=>row('other'+i,i+20))
 const state=tabOrder()
 const rows=[...all,row('selected',1),row('wait',5,{needs:true}),row('work',3,{working:true}),row('new',2,{unread:true}),row('pin',4,{pinned:true})]
 const first=selectTabs(rows,'selected',state)
 assert.deepEqual(first.tabs.map(r=>r.id),['work','new','other11','other10','wait','pin','selected'])
 rememberTabs(state,first)
 const now=rows.map(r=>({...r,working:r.id==='other10',unread:false}))
 const next=selectTabs(now,'other11',state)
 assert.deepEqual(next.tabs.map(r=>r.id),state.order)
 dismissTab(state,'wait')
 assert.ok(!selectTabs(now.map(r=>({...r,needs:false})),'pin',state).tabs.some(t=>t.id==='wait'))
 assert.ok(selectTabs(now,undefined,state).tabs.some(t=>t.id==='wait'))
})
test('an explicitly dismissed chat returns on selection or new activity without affecting other Bots',()=>{
 const left=tabOrder(),right=tabOrder()
 const chats=[row('shared-id',1)]
 dismissTab(left,'shared-id')
 assert.equal(selectTabs(chats,undefined,left).tabs.length,0)
 assert.equal(selectTabs(chats,undefined,right).tabs.length,1)
 rememberTabs(left,selectTabs(chats,'shared-id',left))
 assert.equal(selectTabs(chats,undefined,left).tabs.length,1)
})
