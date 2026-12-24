import assert from 'node:assert/strict'
import {dismissTeammates,teammateDismissalsKey,teammateDismissed} from '../src/shared/teammateDismissals'
import test from 'node:test'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {PreferenceSync,reconcile} from '../electron/sync'
import {hiddenHQ,hiddenLocal,mergeDocument,syncPrefix} from '../src/shared/sync'
import {outgoing} from '../src/sync'
import type {Preferences} from '../src/store'
import type {GatewayClient} from '../vendor/hermes/node/gateway-client'

test('HQ envelopes merge changes without resurrecting removed entries or exposing unrelated fields',()=>{
 const merged=mergeDocument('hidden',['A','B'],['B','C'],['A','D'])
 assert.deepEqual(merged,['D','C'])
 const order=mergeDocument('bots',{pinOrder:['a','b']},{pinOrder:['b','a']},{pinOrder:['a','b','c']})
 assert.deepEqual(order,{pinOrder:['b','a','c']})
 const pages=mergeDocument('favorites',{tiles:[{id:'old'}]}, {tiles:[{id:'mine'}]},{tiles:[{id:'old'},{id:'theirs'}]})
 assert.deepEqual(pages,{tiles:[{id:'theirs'},{id:'mine'}]})
 assert.deepEqual(mergeDocument('sessions',{projectBots:{a:'x',b:'xx'}},{projectBots:{a:'y'}},{projectBots:{a:'x',b:'xx',c:'z'}}),{projectBots:{a:'y',c:'z'}})
 assert.equal(hiddenHQ('["jasper","/test"]'),'jasper\u001f/test')
 assert.equal(hiddenLocal('jasper\u001f/test'),'["jasper","/test"]')
 const prior={'hqn.appearance':{at:10,v:{s:'dark'}},'hq.test.other':{at:9,v:{s:'retained'}}}
 const result=reconcile('settings',{'hqn.appearance':'light','apiKey':'secret'}, {'hqn.appearance':'dark'},{at:20,v:1,data:prior},2)
 assert.deepEqual(result.merged,{'hqn.appearance':'light'})
 assert.deepEqual(result.update,{v:1,at:21,by:'HQ Bot on Mac',data:{...prior,'hqn.appearance':{at:21,v:{s:'light'}}}})
 assert.throws(()=>reconcile('settings',{},undefined,{at:2,v:2,data:{}},0))
 assert.throws(()=>reconcile('settings',{'hqn.appearance':'x'.repeat(62000)},undefined,undefined,0))
 const locked=outgoing({synced:['settings'],theme:'system',toolLayout:'rows',fileChanges:'hidden',appearance:{'hqn.attachmentLimitMb':5,'hqn.workingRing':false,'hqn.botMessageColour.{account}.password':'private'},snippets:[{text:'Secret'}],notifications:false} as unknown as Preferences)
 assert.doesNotMatch(JSON.stringify(locked),/private|Secret|notification|password|attachmentLimit/)
})
test('a prompt saved by HQ and an edit on Mac keep native IDs, title, text and dates only',()=>{
 const key='hq.prompts.library'
 const item={id:'77cde12c-0489-42e8-af51-dafa60120994',title:'Text',text:'Test',updated:1234}
 const before={v:1,at:1,data:{[key]:{at:1,v:{d:Buffer.from(JSON.stringify([{...item,id:item.id.toUpperCase()}])).toString('base64')}}}}
 const initial=reconcile('library',{[key]:[]},undefined,before,13)
 assert.deepEqual(initial.merged,{[key]:[item]})
 assert.equal(initial.update,undefined)
 const after=reconcile('library',{[key]:[{...item,text:'Changed',favorite:true}]},initial.merged,before,14)
 assert.deepEqual(after.merged,{[key]:[{...item,text:'Changed'}]})
 const read=reconcile('library',{[key]:[]},undefined,after.update,16)
 assert.deepEqual(read.merged,after.merged)
})
test('a concurrent write rebases on the latest revision, survives restart and never follows another owner',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'hq-sync-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const cipher={isEncryptionAvailable:()=>true,encryptString:(plain:string)=>Buffer.from(plain).reverse(),decryptString:(data:Buffer)=>Buffer.from(data).reverse().toString()}
 const key=syncPrefix+'hidden'
 let owner='Example',revision=1,attempts=0,compatible=true
 let hidden={at:1,v:1,data:['remote']}
 const primary={request:async(method:string,q:Record<string,any>)=>{
   if(method==='profiles.list')return {profiles:[{name:'default',ui_meta:{[key]:hidden},ui_meta_revisions:compatible?{[key]:revision}:undefined}]}
   assert.equal(method,'profiles.configure')
   assert.deepEqual(q.ui_meta_expected_revisions,{[key]:revision})
   revision++
   attempts++
   if(attempts===1){
    hidden={...hidden,at:2,data:['remote','concurrent']}
    return {applied:{ui_meta:false,ui_meta_conflicts:{[key]:true}}}
   }
   hidden=q.ui_meta[key]
   return {applied:{ui_meta:true}}
 }} as unknown as GatewayClient
 const start=()=>new PreferenceSync(dir,cipher,()=>owner,()=>primary)
 const first=await start().perform({data:{hidden:['here']}})
 assert.deepEqual(first.data.hidden,['remote','concurrent','here'])
 assert.equal(attempts,2)
 const again=await start().perform({data:first.data})
 assert.deepEqual(again.data,first.data)
 assert.equal(attempts,2)
 owner='Another'
 await assert.rejects(start().perform({data:first.data}),/identity/)
 owner='Example'
 compatible=false
 await assert.rejects(start().perform({data:{hidden:[]}}),/safely sync/)
 assert.equal(attempts,2)
})
test('sync follows the explicit default profile when renamed and refuses ambiguous owners',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'hq-default-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const cipher={isEncryptionAvailable:()=>true,encryptString:(s:string)=>Buffer.from(s),decryptString:(b:Buffer)=>b.toString()}
 const key=syncPrefix+'hidden'
 const profile=(name:string,is_default:boolean)=>({name,is_default,ui_meta_revisions:{[key]:4}})
 let profiles=[profile('other',false),profile('studio',true)]
 const writes:string[]=[]
 const client={request:async(method:string,q:Record<string,unknown>)=>{
   if(method==='profiles.list')return {profiles}
   assert.equal(method,'profiles.configure')
   assert.deepEqual(q.ui_meta_expected_revisions,{[key]:4})
   writes.push(String(q.name))
   return {applied:{ui_meta:true}}
 }} as unknown as GatewayClient
 const sync=new PreferenceSync(dir,cipher,()=> 'owner',()=>client)
 await sync.perform({data:{hidden:['one']}})
 profiles.push(profile('second',true))
 await assert.rejects(sync.perform({data:{hidden:['two']}}),/safely sync/)
 profiles.push(profile('default',false))
 await sync.perform({data:{hidden:['three']}})
 assert.deepEqual(writes,['studio','default'])
})
test('concurrent model choices keep provider-specific rows, case-sensitive model names and at most three recents',()=>{
 const recent='dispatch.chat.recentModels|{account}', star='hermes.desktop.favorite-models|{account}'
 const choice=(provider:string,id:string)=>({provider,id,name:id})
 const a=choice('north','Studio'),b=choice('south','Studio'),c=choice('north','studio')
 const remote={[recent]:[b,c,choice('NORTH','Studio')],[star]:['NORTH::Studio','south::Studio']}
 const local={[recent]:[a],[star]:['north::Studio','north::studio']}
 const result=mergeDocument('settings',{},local,remote) as Record<string,unknown>
 assert.deepEqual(result[recent],[a,b,c])
 assert.deepEqual(result[star],['north::Studio','south::Studio','north::studio'])
 const fourth=choice('west','Studio')
 const next=mergeDocument('settings',{[recent]:[a]},{[recent]:[fourth,a]},{[recent]:[b,c,a]})
 assert.deepEqual(next,{[recent]:[fourth,a,b]})
})
test('first contact respects gateway null tombstones, leaves unset defaults alone, and preserves bots rowOrder null',()=>{
 const existing={v:1,at:10,data:{'hq.chat.toolCallStyle':{at:10,v:null},'hqn.appearance':{at:10,v:{s:'dark'}},'hqn.workingRing':{at:10,v:{b:true}}}}
 const local={'hq.chat.toolCallStyle':'line','hq.chat.toolCallsAfterReply':'keep','hq.chat.fileChanges':'folded','hq.chat.showFileChanges':true,'hq.voice.sendOnRelease':true,'hqn.appearance':'light'}
 const first=reconcile('settings',local,undefined,existing,20)
 assert.equal(first.update,undefined)
 assert.equal((first.merged as Record<string,unknown>)['hq.chat.toolCallStyle'],undefined)
 assert.equal((first.merged as Record<string,unknown>)['hqn.appearance'],'dark')
 const tomb={'hqn.appearance':{at:15,v:null},'hqn.workingRing':{at:10,v:{b:true}}}
 const second=reconcile('settings',{'hqn.appearance':'dark'},undefined,{v:1,at:15,data:tomb},20)
 assert.equal(second.update,undefined)
 assert.equal((second.merged as Record<string,unknown>)['hqn.appearance'],undefined)
 const bots=reconcile('bots',{pinOrder:[],rowOrder:null},undefined,{v:1,at:5,data:{pinOrder:['jasper'],rowOrder:null}},10)
 assert.deepEqual(bots.merged,{pinOrder:['jasper'],rowOrder:null})
 assert.equal(bots.update,undefined)
})

test('session lists use profile plus the stored chat ID and never publish question text',()=>{
 const a={profile:'ivy',id:'same'}, b={profile:'oak',id:'same'}
 const thread={profile:'ivy',storedId:'same',parentId:'main',startedAt:1}
 const other={...thread,profile:'oak'}
 const base={botChatShortcuts:[a,b],botThreads:[thread,other]}
 const local={botChatShortcuts:[b],botThreads:[other]}
 const remote={botChatShortcuts:[a,b,{profile:'new',id:'same'}],botThreads:[{...thread,anchorRow:3},{...other,anchorRow:4}]}
 assert.deepEqual(mergeDocument('sessions',base,local,remote),{botChatShortcuts:[b,{profile:'new',id:'same'}],botThreads:[{...other,anchorRow:4}]})
 const digest='c'.repeat(64), peer='d'.repeat(64)
 const merged=reconcile('sessions',{questionDismissals:['private question',digest]},undefined,{v:1,at:2,data:{questionDismissals:[peer]}},4)
 assert.deepEqual(merged.merged,{questionDismissals:[peer,digest]})
 assert.doesNotMatch(JSON.stringify(merged),/private question/)
})

test('sync leaves native date records intact during unrelated edits',()=>{
 const tag={at:3,v:{t:1777111111.5}}
 const nested={at:5,v:{o:{tags:{a:[tag.v]}}}}
 const raw={at:8,v:1,data:{'hqn.composerStyle':tag,'hqn.head.style':nested,'hqn.appearance':{at:7,v:{s:'dark'}}}}
 const result=reconcile('settings',{'hqn.appearance':'light','hqn.composerStyle':'old'}, {'hqn.appearance':'dark'},raw,10)
 assert.deepEqual(result.update?.data, {...raw.data,'hqn.appearance':{at:10,v:{s:'light'}}})
})

test('teammate dismissals from two devices merge, use the phone wire format, and return when the state changes',()=>{
 const phone={v:1,at:10,data:{[teammateDismissalsKey]:{at:10,v:{o:{one:{o:{state:{s:'failed'},at:{n:100}}},both:{o:{state:{s:'failed'},at:{n:300}}}}}}}}
 const mine=dismissTeammates(undefined,[{id:'two',state:'working'},{id:'both',state:'working'}],200000)
 const {merged,update}=reconcile('settings',{[teammateDismissalsKey]:mine},undefined,phone,20)
 const known=(merged as Record<string,unknown>)[teammateDismissalsKey]
 assert.deepEqual(known,{one:{state:'failed',at:100},two:{state:'working',at:200},both:{state:'failed',at:300}})
 const wire=(update?.data as Record<string,{v:{o:Record<string,unknown>}}>)[teammateDismissalsKey].v.o
 assert.deepEqual(wire.two,{o:{state:{s:'working'},at:{n:200}}})
 // After a shared baseline, both devices add one.
 const base={[teammateDismissalsKey]:known}
 const next=mergeDocument('settings',base,{[teammateDismissalsKey]:dismissTeammates(known,[{id:'mac',state:'failed'}],400000)},
   {[teammateDismissalsKey]:dismissTeammates(known,[{id:'phone',state:'failed'}],400000)}) as Record<string,Record<string,unknown>>
 assert.deepEqual(Object.keys(next[teammateDismissalsKey]).sort(),['both','mac','one','phone','two'])
 assert.equal(teammateDismissed(known,{id:'two',state:'working'}),true)
 assert.equal(teammateDismissed(known,{id:'two',state:'waiting_on_you'}),false)
 assert.equal(teammateDismissed(undefined,{id:'two',state:'working'}),false)
 const many=dismissTeammates(known,Array.from({length:300},(_,i)=>({id:'n'+i,state:'failed'})),900000)
 assert.equal(Object.keys(many).length,256)
 assert.equal(Object.hasOwn(many,'one'),false)
})
