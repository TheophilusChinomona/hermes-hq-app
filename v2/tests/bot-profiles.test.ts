import assert from 'node:assert/strict'
import test from 'node:test'
import {suggestHandle,handleIssue} from '../src/shared/botHandle'
import {cropBox,centeredPortrait} from '../src/avatar'
import {Profiles} from '../electron/profiles'
import type {GatewayClient} from '../vendor/hermes/node/gateway-client'

test('handle suggestions reserve suffix space and match the gateway rules',()=>{
 for(const bad of ['','.foo','_hidden','bad/separator','has.dot','résumé','Test','default','root','hermes','test','a'.repeat(65)])assert.ok(handleIssue(bad,[]),bad)
 assert.ok(!handleIssue('studio_1-two',[]))
 assert.ok(handleIssue('studio',['Studio']))
 const full='x'.repeat(64)
 const duplicate=suggestHandle('Name',[full],full)
 assert.equal(duplicate,'x'.repeat(62)+'-2')
 assert.equal(suggestHandle('Same title',['same-title']),'same-title-2')
 assert.notEqual(suggestHandle('root',[]),'root')
})
test('cropping moves within the source aspect ratio and keeps a square at zoom limits',()=>{
 assert.deepEqual(cropBox(800,400,centeredPortrait),{dim:400,left:200,top:0})
 assert.deepEqual(cropBox(400,800,{zoom:2,x:0,y:100}),{dim:200,left:0,top:600})
 assert.deepEqual(cropBox(400,800,{zoom:50,x:100,y:-100}),{dim:100,left:300,top:0})
})
test('primary, changed, busy and mismatched profile confirmations fail before deletion',async()=>{
 const studio={name:'studio',display_name:'Studio',path:'/work/studio',ui_meta_revisions:{'hermes-bots':4}}
 const main={name:'base',display_name:'Base',is_default:true,path:'/work/base'}
 let change={}
 const api=new Profiles(()=>({request:async()=>({profiles:[main,{...studio,...change}]})} as unknown as GatewayClient))
 await api.list()
 const valid={profile:'studio',displayName:'Studio',confirmation:'studio'}
 assert.equal(await api.canRemove(valid),true)
 for(const wrong of [{confirmation:'BASE'},{displayName:'Other'},{profile:'base',confirmation:'base',displayName:'Base'},{profile:'default',confirmation:'default'}])
    await assert.rejects(api.canRemove({...valid,...wrong}))
 for(const patched of [{is_default:true},{path:'/other'},{ui_meta_revisions:{'hermes-bots':7}},{canonical_session:{running:true}}]){
    change=patched
    await assert.rejects(api.canRemove(valid))
 }
})
test('retrying a failed upload skips creation and metadata, the independent copy uses clone_from only once',async()=>{
 const rows=[{name:'jasper',path:'/demo/jasper'}]
 const writes:string[]=[]
 let attempt=0
 const client={request:async(method:string,p:Record<string,unknown>)=>{
  if(method==='profiles.list')return {profiles:rows}
  writes.push(method)
  if(method==='profiles.create'){
    assert.equal(p.clone_from,'jasper')
    assert.equal(p.clone_channels,false)
    rows.push({name:String(p.name),path:'/demo/copy'})
    return {ok:true,...rows[1]}
  }
  if(method==='profiles.configure')return {ok:true,applied:{ui_meta:true,description:true}}
  if(method==='profiles.set_asset')return {ok:++attempt>1}
  throw Error('Unexpected call')
 }} as unknown as GatewayClient
 const api=new Profiles(()=>client)
 await api.list()
 const picture='data:image/webp;base64,dGVzdA=='
 const copy=await api.create({id:'copy',name:'Jasper',description:'Independent Bot',shape:'blob',color:'#abcdef',cloneFrom:'jasper',photoData:picture})
 assert.equal(copy.pendingSave,'photo')
 const saved=await api.photo({profile:'copy',data:picture})
 assert.equal(saved.image,picture)
 assert.deepEqual(writes,['profiles.create','profiles.configure','profiles.set_asset','profiles.set_asset'])
 assert.equal(rows.length,2)
})
