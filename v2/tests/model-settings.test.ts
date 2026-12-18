import test from 'node:test'
import assert from 'node:assert/strict'
import { changeModel,readControls } from '../electron/chatModel'
import { modelLibrary,modelPrice,modelKey,modelKeys,toggleModel,rememberModel } from '../src/shared/modelPreferences'
import {sessionFacts} from '../src/shared/sessionFacts'
import type {CanonicalSnapshot} from '../vendor/hermes/gateway-contract.generated'
import type {GatewayClient} from '../vendor/hermes/node/gateway-client'
import type {Thread} from '../src/shared/types'

const snap={session_id:'specific',execution_generation:2,revision:8,info:{desktop_protocol:'hermes-gateway-v1',profile_name:'atlas'}} as CanonicalSnapshot
const target={profile:'atlas',sid:'specific',generation:2,revision:8}
test('model stars, three recents and independent effort and speed round-trip in native account format',()=>{
  const a={provider:'a',id:'one',name:'One'}
  const b={...a,provider:'b'}
  const settings=rememberModel(toggleModel({},modelKey('a','one')),a,{effort:'medium',fast:false})
  const both=rememberModel(settings,b,{effort:'high',fast:true})
  const library=modelLibrary(rememberModel(both,a,{effort:'none'}))
  assert.deepEqual(library.stars,['a::one'])
  assert.deepEqual(library.recent.map(m=>m.provider),['a','b'])
  assert.deepEqual(library.preset('a','one'),{effort:'none',fast:false})
  assert.deepEqual(library.preset('b','one'),{effort:'high',fast:true})
  let more=both
  for(const id of ['two','three','four','five'])more=rememberModel(more,{...a,id},{})
  assert.deepEqual(modelLibrary(more).recent.map(m=>m.id),['five','four','three'])
})
test('a price is never inferred from missing rates, and session details use only safe fields',()=>{
  const p={name:'North',slug:'north',pricing:{basic:{free:true,input:'0',output:'0'},paid:{free:false,input:'1.25',output:'$3'}}}
  assert.equal(modelPrice(p,'other'),'Price unavailable')
  assert.equal(modelPrice(p,'basic'),'Free')
  assert.equal(modelPrice(p,'paid'),'$1.25 in · $3 out per 1M tokens')
  const facts=sessionFacts({profile:'jasper',sid:'active',storedId:'stored',cwd:'/home/workspace',usage:{cost_usd:0},
    model:'test',draft:'private draft',prompts:[]} as unknown as Thread,undefined,'https://name:secret@example.test?auth=demo')
  assert.deepEqual(facts.find(([label])=>label==='Folder'),['Folder','/home/workspace'])
  assert.deepEqual(facts.find(([label])=>label==='Stored chat'),['Stored chat','stored'])
  assert.doesNotMatch(JSON.stringify(facts),/secret|auth=|private draft|undefined/)
})
test('guarded chat choices cannot bypass changed or busy sessions, or mutate a Bot default',async()=>{
  const writes:Record<string,unknown>[]=[]
  const client={request:async(method:string,q:Record<string,unknown>)=>{
    if(method==='config.get')return q.key==='service_tier'?{value:'normal',options:['fast','normal']}:q.key==='approvals.mode'?{value:'manual'}:{value:'0',scope:'session'}
    writes.push(q)
    return {key:q.key,value:q.value,scope:'session'}
  }} as GatewayClient
  assert.deepEqual(await readControls(client,'specific'),{mode:'manual',fullAccess:false,fast:false,canFast:true})
  const access={...target,action:'access',on:true,expected:false} as const
  await assert.rejects(changeModel(client,snap,access))
  await assert.rejects(changeModel(client,{...snap,revision:9},{...access,reviewed:true}))
  await assert.rejects(changeModel(client,{...snap,running:true},{...access,reviewed:true}))
  await assert.rejects(changeModel(client,snap,{...access,expected:true,reviewed:true}))
  await assert.rejects(changeModel(client,snap,{...target,action:'approvals',expected:'smart',mode:'off',reviewed:true}))
  assert.equal(writes.length,0)
  await changeModel(client,snap,{...target,action:'fast',on:true,expected:false})
  await changeModel(client,snap,{...access,reviewed:true})
  assert.deepEqual(writes,[{session_id:'specific',key:'service_tier',value:'fast'},{session_id:'specific',key:'yolo',value:'1'}])
})
test('native model favorites fold only provider casing and legacy service tiers honor explicit speed',()=>{
  const settings={
    [modelKeys.stars]:['NORTH::Review/V2','north::Review/v2'],
    [modelKeys.presets]:{
      'north::Review/V2':{serviceTier:'priority',effort:'high'},
      'north::Review/v2':{serviceTier:'normal'},
      'north::proof':{serviceTier:'priority',fast:false}
    }
  }
  const library=modelLibrary(settings)
  assert.ok(library.favorites.has('north::Review/V2'))
  assert.ok(!library.favorites.has('north::review/v2'))
  assert.deepEqual(library.preset('north','Review/V2'),{effort:'high',fast:true})
  assert.equal(library.preset('north','Review/v2').fast,false)
  assert.equal(library.preset('north','proof').fast,false)
  assert.deepEqual(toggleModel(settings,'north::Review/V2')[modelKeys.stars],['north::Review/v2'])
})
