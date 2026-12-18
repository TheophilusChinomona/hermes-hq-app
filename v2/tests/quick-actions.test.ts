import assert from 'node:assert/strict'
import test from 'node:test'
import {createAction,jobKey,quickReply,quickRows,readQuickBoard,removePage,reposition,routineIssue,verifiedLink} from '../src/shared/quickActions'
test('quick actions keep unavailable items, order, page ownership and collapsed sections',()=>{
 const a=createAction('open-chat','main','jasper','a')
 const b=createAction('new-chat','main','atlas','b')
 const reserved={...a,id:'future',kind:'unreleased',pageId:'later',extra:{optional:true}}
 const group={...createAction('section','main','atlas','s'),collapsed:true}
 const board=readQuickBoard({pages:[{id:'later',name:'Later'}],tiles:[a,group,reserved,b]})
 assert.deepEqual(quickRows(board,'main').map(i=>i.id),['a','s'])
 assert.deepEqual(quickRows(board,'main',true).map(i=>i.id),['a','s','b'])
 assert.equal(reposition(board,'a','future'),board)
 assert.deepEqual(quickRows(reposition(board,'b','a'),'main').map(i=>i.id),['b','a','s'])
 assert.deepEqual(quickRows(removePage(board,'later'),'main',true)[2],{...reserved,pageId:'main'})
 assert.deepEqual(board.tiles[2],reserved)
 assert.equal(removePage(board,'main'),board)
})
test('keep unknown records for repair and never run a partial or malformed routine',()=>{
 const a={...createAction('routine','main','jasper','a'),steps:[null,{id:'ok',kind:'send',bot:'atlas'}]}
 const b={...createAction('link','main','jasper','b'),gatewayId:123}
 const board=readQuickBoard({tiles:[a,b,b]})
 assert.deepEqual(board.tiles.map(t=>t.unreadable),[a,b])
 assert.deepEqual(readQuickBoard(board),board)
})
test('an inline answer ends at the next user turn and never falls through to a different chat message',()=>{
 const answer={id:'a',run:'run1',at:1}
 const request={id:'a',role:'user',text:'hi',time:1} as const
 const reply={id:'r',role:'assistant',text:'hello',time:2} as const
 const other={...reply,id:'r2',text:'other'}
 assert.equal(quickReply([request,reply,{...request,id:'b'},other],answer),reply)
 assert.equal(quickReply([other],answer),undefined)
 assert.equal(quickReply([request,{...other,run:'run2'}],answer),undefined)
})
test('a routine validates every step before running, with no implicit Bot or command fallback',()=>{
 const send={kind:'send',id:'send',message:'Audit the plan',bot:'jasper'}
 const open={kind:'open-chat',id:'open',bot:'atlas'}
 const names=['jasper','atlas']
 assert.equal(routineIssue([send,open],names),undefined)
 assert.match(routineIssue([send,open],['jasper'])!,/Step 2/)
 assert.match(routineIssue([send,send],names)!,/unique/)
 assert.match(routineIssue([open,send],names)!,/last/)
 assert.match(routineIssue([{...send,kind:'slash-command',command:'/one\n/two'}],names)!,/single/)
 assert.equal(jobKey({...send,job:'atlas|job-1'}),undefined)
 assert.deepEqual(jobKey({...send,job:'jasper|job-1'}),{profile:'jasper',id:'job-1'})
 assert.equal(verifiedLink('https://example.org/abc'),'https://example.org/abc')
 for(const sample of ['https://user:pass@example.org','file:///demo','javascript:1','hqbot-workspace://open/owner'])assert.equal(verifiedLink(sample),undefined)
})
