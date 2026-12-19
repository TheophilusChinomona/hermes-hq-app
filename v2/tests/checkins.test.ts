import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {atLeast,checkFields,fieldIssue,mergeStates,readStates,quiet,validateSettings,type CheckRequest} from '../src/shared/checkins'
import {checkOverview,checkStatus,checkins} from '../electron/checkins'
import {Suggestions} from '../electron/suggestions'
import {ticketResponse,responseJSON,type GatewayHttp} from '../electron/gatewayHttp'
import {pluginManager} from '../electron/plugins'
import {pluginOrigin} from '../src/shared/plugins'
import {allowsRead} from '../src/shared/readOnly'
import type {Hermes} from '../electron/gateway'

const cipher={isEncryptionAvailable:()=>true,encryptString:(v:string)=>Buffer.from(v).reverse(),decryptString:(v:Buffer)=>v.reverse().toString()}
const version='0.8.0-beta.3'
test('gateway services never accept another identity, another origin or an unreadable response',async()=>{
 const expected={profile_id:'/fixture/jasper',instance_id:'one',origin:'http://127.0.0.1:7582'}
 const endpoint={...expected,api_origin:expected.origin}
 const serialize=(patch:object={})=>JSON.stringify({type:'hello',protocol:1,endpoint:{...endpoint,...patch}})+'\n'+JSON.stringify({ok:true,id:1,ticket:'temporary'})
 assert.equal(ticketResponse(serialize(),expected),'temporary')
 for(const change of [{profile_id:'/other'},{instance_id:'two'},{api_origin:expected.origin+'/other'},{api_origin:'http://example.com:7582'}])assert.throws(()=>ticketResponse(serialize(change),expected),/changed/)
 assert.throws(()=>ticketResponse(serialize()+'\n{}',expected))
 assert.deepEqual(await responseJSON(Response.json({ok:true})),{ok:true})
 await assert.rejects(responseJSON(new Response('<html>')),/unreadable/)
 await assert.rejects(responseJSON(Response.json({secret:'hidden'}),3),/too much/)
 await assert.rejects(responseJSON(new Response('private upstream error',{status:403})),/cannot access/)
 assert.equal(allowsRead('checkins',{action:'overview'}),true)
 for(const action of ['change','now','retry','respond','other'])assert.equal(allowsRead('checkins',{action}),false)
 for(const action of ['undo','hide','sync'])assert.equal(allowsRead('deck',{action}),false)
 assert.equal(allowsRead('managePlugin',{action:'confirm'}),false)
})
test('check-ins honor plugin versions, newer schedules, overnight quiet time and the Bot boundary',async()=>{
 assert.equal(atLeast('0.8.0-beta.10',version),true)
 assert.equal(atLeast('0.8.0',version),true)
 assert.equal(atLeast('0.8.0-beta.1',version),false)
 assert.equal(atLeast('bad version',version),false)
 assert.equal(quiet('04:40','22:00','08:00'),true)
 assert.equal(quiet('08:00','22:00','08:00'),false)
 assert.equal(quiet('08:20','08:00','08:00'),false)
 const settings:Record<string,unknown>={quiet_end:'08:00',enabled:true}
 const current=checkStatus({version,settings})
 const verify=(changes:Record<string,boolean|string|string[]|number>)=>validateSettings({action:'change',profile:'default',version,changes,before:current.settings},current,['jasper'])
 assert.deepEqual(verify({watch_bots:['jasper'],skip_note:'Family',quiet_end:'09:00'}),{watch_bots:['jasper'],skip_note:'Family',quiet_end:'09:00'})
 const invalid:Parameters<typeof verify>[0][]=[{watch_bots:['other']},{quiet_end:'25:00'},{autonomy_mode:'post'},{gbrain_enabled:true},{max_context_loops:51},{runNow:true}]
 for(const change of invalid)assert.throws(()=>verify(change))
 const request:CheckRequest={action:'change',profile:'default',version,changes:{quiet_end:'09:00'},before:{quiet_end:'08:00'}}
 const writes:object[]=[]
 const service=checkins(async q=>{
   if(q.method==='PATCH'){writes.push(q.body!);Object.assign(settings,q.body);return {ok:true}}
   return {status:{version,settings}}
 },()=>['default','jasper'])
 assert.equal((await service(request)).status.settings.quiet_end,'09:00')
 await assert.rejects(service(request),/changed elsewhere/)
 assert.deepEqual(writes,[{quiet_end:'09:00'}])
 const data=checkOverview({status:{version,settings,budgets:{messages_used_today:2},inbox:{where:'page'}},
  loops:[{id:'q',title:'Open'},{id:'b',title:'Other',status:'resolved'}],
  pending_offers:[{id:'x',title:'Sent later',delivered_to:'chat'},{id:'f',title:'Ready',tier:2,draft_content:'do not expose this draft'}],
  deck_tasks:[{card_id:'z',status:'pending',title:'Suggestion'}]})
 assert.deepEqual(data.items.map(r=>r.title),['Ready','Suggestion','Open'])
 assert.equal(JSON.stringify(data).includes('do not expose'),false)
})
test('a missing state means pending only when a complete and valid list was returned',()=>{
 const full=readStates({states:{b:'expired'}})
 assert.deepEqual(mergeStates({a:'hidden',c:'started'},full),{b:'expired',c:'started'})
 const partial=readStates({states:Object.fromEntries(Array.from({length:500},(_,i)=>[String(i),'started']))})
 assert.equal(partial.complete,false)
 assert.equal(mergeStates({a:'hidden'},partial).a,'hidden')
 assert.equal(readStates({states:{a:'new'}}).complete,false)
 assert.throws(()=>readStates({}))
})
test('offline Hide survives restart, Undo removes pending work, and retrying confirmation never resends a Start',async t=>{
 const path=mkdtempSync(join(tmpdir(),'hq-suggestions-'))
 t.after(()=>rmSync(path,{recursive:true,force:true}))
 const states:Record<string,string>={}
 const writes:string[]=[]
 let fail=true
 const http:GatewayHttp=async q=>{
   if(q.path.endsWith('/status'))return {version}
   if(q.path.endsWith('/states'))return {states}
   if(q.method==='POST'){
    const id=q.path.split('/').at(-2)!
    writes.push(q.path)
    if(q.path.endsWith('/start')&&fail)throw Error('offline')
    states[id]=q.path.endsWith('/hide')?'hidden':'started'
   }
   return {ok:true}
 }
 const profile='jasper'
 const create=()=>new Suggestions(path,cipher,name=>'test/'+name,http)
 const service=create()
 const hidden=await service.apply({profile,id:'a',action:'hide'})
 assert.equal(hidden.canUndo,true)
 assert.equal((await create().apply({profile,action:'read'})).states.a,'hidden')
 await service.apply({profile,action:'undo',id:'a'})
 await service.apply({profile,action:'sync'})
 assert.deepEqual(writes,[])
 await service.apply({profile,action:'hide',id:'b'})
 await create().apply({profile,action:'sync'})
 assert.equal(states.b,'hidden')
 assert.equal((await create().apply({profile:'atlas',action:'read'})).states.b,undefined)
 let sent=0
 const submit=async()=>{sent++;return {status:'accepted',run:'one',sid:'main'}}
 states.a='started'
 await assert.rejects(service.start(profile,'a',submit),/already handled/)
 states.expired='expired'
 await assert.rejects(service.start(profile,'expired',submit),/expired/)
 assert.equal(sent,0)
 const r=await service.start(profile,'c',submit)
 assert.equal(r.run,'one')
 fail=false
 await create().apply({profile,action:'sync'})
 assert.equal(states.c,'started')
 await assert.rejects(service.start(profile,'c',submit),/already handled/)
 assert.equal(sent,1)
})
test('plugin installation requires an inspected commit and an unconsumed review owned by the same Bot',async()=>{
 const sha='abcd'.repeat(10)
 const calls:Record<string,unknown>[]=[]
 const manage=pluginManager({client:()=>({request:async(_m:string,p:Record<string,unknown>)=>{
  calls.push(p)
  if(p.action==='inspect')return {ok:true,agent:true,agent_name:'Example',sha}
  return {ok:true,restart_required:true}
 }})} as unknown as Hermes)
 for(const s of ['file:///tmp/unsafe','https://example.com/a','a/b/../c','git@a:b','u/r#v','/x/x'])assert.equal(pluginOrigin(s),undefined)
 const review=await manage({profile:'jasper',action:'inspect',source:'https://github.com/example/fixture'})
 assert.equal(review.outcome,'review')
 const confirm={profile:'jasper',action:'confirm',token:review.token!} as const
 await assert.rejects(manage({...confirm,profile:'atlas'}),/Review/)
 assert.equal(calls.length,1)
 assert.equal((await manage(confirm)).restart,true)
 assert.deepEqual(calls[1],{identifier:'example/fixture',action:'install',enable:true,inspected_sha:sha})
 await assert.rejects(manage(confirm),/Review/)
 assert.equal(calls.length,2)
})

test('the editor names the limit for a value the gateway would refuse',()=>{
 const nudges=checkFields.find(f=>f.key==='daily_message_budget')!
 assert.equal(fieldIssue(nudges,10),undefined)
 assert.match(fieldIssue(nudges,12)!,/Extra nudges a day must be a whole number from 0 to 10/)
 assert.ok(fieldIssue(nudges,1.5))
 const time=checkFields.find(f=>f.kind==='time')!
 assert.ok(fieldIssue(time,''))
 assert.equal(fieldIssue(time,'08:30'),undefined)
})
