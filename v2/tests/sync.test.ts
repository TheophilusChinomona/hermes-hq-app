import assert from 'node:assert/strict'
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
