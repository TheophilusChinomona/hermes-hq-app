import test from 'node:test'
import assert from 'node:assert/strict'
import {shortcuts,underBot,placement,type SidebarChat} from '../src/shared/chatPlacement'
import {projectKey,treeChats} from '../src/shared/projectChats'
const chat=(sid:string,time:number,opts:Partial<SidebarChat>={}):SidebarChat=>({sid,name:sid,time,attention:false,running:false,unread:false,pinned:false,...opts})
test('show selected chats even with automatic rows off; pinned, waiting, busy and unread have distinct ordering',()=>{
 const rows=[chat('a',1,{attention:true}),chat('b',3,{running:true}),chat('c',4,{unread:true}),chat('d',2,{pinned:true})]
 assert.equal(placement('recent:999'),'off')
 assert.equal(placement('recent:2'),'recent:2')
 assert.deepEqual(shortcuts([{profile:'x',id:'c'},false,{profile:'x',id:'c'},{profile:'y',id:'c'}]),[{profile:'x',id:'c'},{profile:'y',id:'c'}])
 assert.deepEqual(underBot(rows,'off',['c','c','missing']),{shown:[rows[2]],more:0})
 assert.deepEqual(underBot(rows,'active',[]).shown.map(r=>r.sid),['a','b','c'])
 assert.deepEqual(underBot(rows,'pinned',['a']).shown.map(r=>r.sid),['a','d'])
 assert.deepEqual(underBot(rows,'recent:1',[]).shown.map(r=>r.sid),['d','c'])
 assert.deepEqual(underBot(rows,'recent:1',['c']).shown.map(r=>r.sid),['c','d','b'])
 assert.equal(underBot(Array.from({length:6},(_,i)=>chat('s'+i,i,{pinned:true})),'pinned',[]).more,1)
})
test('HQ projects share only exact roots and deduplicate tree, shelf and preview references',()=>{
 const project={id:'1',slug:'book',name:'Book',created_at:1}
 assert.equal(projectKey({...project,primary_path:'/studio/book///'},'j'),'/studio/book')
 assert.equal(projectKey({...project,primary_path:'/'},'k'),'/')
 assert.notEqual(projectKey(project,'j'),projectKey(project,'k'))
 assert.deepEqual(treeChats({id:'test',label:'Sample',previewSessions:[{id:'a'}],shelfSessions:[{id:'a'},{id:'b'}]}),[{id:'a'},{id:'b'}])
})
