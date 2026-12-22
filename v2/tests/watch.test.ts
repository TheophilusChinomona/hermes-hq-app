import {test} from 'node:test'
import assert from 'node:assert/strict'
import {browserSessions,watchFrame,watchState,watchWire,browserChoice,profileSources,type WatchState} from '../src/shared/watch'

const id='f'.repeat(24)
test('browser activity is filtered by profile and session, including prior chats in a browser',()=>{
 const browsers=[
   {id,profile:'jasper',active:true,session_id:'last',session_ids:['first','last'],url:'https://studio.test/agenda'},
   {id:'a'.repeat(24),profile:'atlas',session_id:'first'},
   {id:'../../x',profile:'jasper',session_id:'first'},
 ]
 const data={schema:'dispatch-browser.list.v3',browsers}
 assert.equal(browserSessions(data,'jasper','first')?.[0].driver,'last')
 assert.equal(browserSessions(data,'jasper')?.length,1)
 assert.deepEqual(browserSessions(data,'jasper','other'),[])
 assert.deepEqual(browserSessions(data,'jasper',''),[])
 assert.equal(browserSessions({schema:'legacy',browsers},'jasper'),undefined)
})
test('only the current tab and lease can send input, including dialog answers',()=>{
 const packet={tab:'notes',tabs:[{id:'notes',title:'Notes'}],control:{state:'person',mine:true,epoch:3}}
 const active=watchState(packet)!
 const key={id:'a',action:'send',input:{type:'text',text:'sample'},epoch:3,tab:'notes'} as const
 assert.deepEqual(watchWire(key,active,false),{type:'text',text:'sample',epoch:3})
 assert.ok(!watchWire(key,active,true))
 for(const stale of [{owner:'bot'},{owner:'waiting'},{mine:false},{epoch:4},{tab:'errors'},{epoch:undefined}] as Partial<WatchState>[])
    assert.ok(!watchWire(key,{...active,...stale},false))
 const blocked=watchState({...packet,dialog:{kind:'prompt',id:1,message:'Title?'}})
 assert.ok(!watchWire(key,blocked,false))
 assert.ok(!watchWire({...key,input:{type:'answer',id:2,accept:true}},blocked,false))
 assert.ok(watchWire({...key,input:{type:'answer',id:1,accept:false}},blocked,false))
 assert.ok(!watchWire({...key,input:{type:'go',url:'file:///tmp/secret'}},active,false))
 assert.ok(!watchWire({...key,input:{type:'scroll',x:2,y:0}},active,false))
})
test('invalid frames, wrong profile choices and path-shaped Chrome sources are rejected',()=>{
 assert.ok(!watchFrame({seq:1,width:800,height:600,image:'data:image/svg+xml,test'}))
 assert.equal(watchFrame({seq:1,width:1280.5,height:719.25,image:'data:image/jpeg;base64,/9j/aA=='})?.width,1280.5)
 assert.equal(watchFrame({seq:1,width:1280.5,height:719.25,image:'data:image/jpeg;base64,/9j/aA=='})?.height,719.25)
 for(const bad of [0,-1,Number.NaN,Number.POSITIVE_INFINITY,18000])
  assert.ok(!watchFrame({seq:1,width:bad,height:600,image:'data:image/jpeg;base64,/9j/aA=='}))
 assert.ok(!browserChoice('jasper',{profile:'atlas',schema:'hermes-hq-browser.choice.v1'}))
 assert.deepEqual(profileSources({profiles:[{dir:'Profile 1'},{dir:'../Profile 2'},{dir:'/other'}]}).map(p=>p.id),['Profile 1'])
})
