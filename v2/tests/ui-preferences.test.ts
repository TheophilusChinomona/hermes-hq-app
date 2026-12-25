import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DesktopPreferences, preferencePath, reconcileModels, type ModelView } from '../electron/uiPreferences'
import { adoptModels, modelView } from '../src/sync'
import { modelKeys } from '../src/shared/modelPreferences'
import type {Preferences} from '../src/store'
import { assertPrivate } from './support/platform'

const blank:ModelView={stars:[],folded:[],presets:{},hidden:[]}
const cipher={
  isEncryptionAvailable:()=>true,
  encryptString:(s:string)=>Buffer.from(s),
  decryptString:(b:Buffer)=>b.toString(),
}
const fav='hermes.desktop.favorite-models'
const preset='hermes.desktop.model-presets'
const visible='hermes.desktop.visible-models'
const known='hermes.desktop.known-models'
const models=[{slug:'Ink',models:['red','red-fast','red-20260101','blue']}]

test('model sync rebases favorite additions, removals and ordering, preserving foreign preset fields',()=>{
  const base={...blank,stars:['Ink::red','Ink::blue']}
  const local={...base,stars:['Ink::red','Ink::green'],presets:{'Ink::red':{fast:true}}}
  const {view,changes}=reconcileModels(local,{values:{
    [fav]:'["Ink::blue","Ink::red","Ink::tan"]',
    [preset]:'{"Ink::red":{"label":"custom","serviceTier":"normal"}}',
  }},models,base)
  assert.deepEqual(view.stars,['Ink::red','Ink::tan','Ink::green'])
  assert.deepEqual(JSON.parse(changes[preset]!),{'Ink::red':{label:'custom',fast:true,serviceTier:'priority'}})
  assert.deepEqual(view.presets,{'Ink::red':{fast:true}})
  assert.ok(!JSON.stringify(view).includes('custom'))
})

test('visibility honors disabled providers and collapses dated and fast variants',()=>{
  const {view}=reconcileModels(blank,{values:{[visible]:'["Ink::blue"]',[known]:'["Ink::blue","Ink::red"]'}},models)
  assert.deepEqual(view.hidden,['ink::red','ink::red-20260101','ink::red-fast'])
  const off=reconcileModels(blank,{values:{[visible]:'["Ink::"]'}},models)
  assert.deepEqual(off.view.hidden,['ink::*'])
  const on=reconcileModels(blank,{values:{[visible]:'["Ink::"]'}},models,off.view)
  assert.deepEqual(JSON.parse(on.changes[visible]!),['Ink::blue','Ink::red'])
})

test('local Hermes store locks writes, preserves unrelated fields, rejects corruption and uses the profile root',async t=>{
  const root=mkdtempSync(join(tmpdir(),'hq-models-'))
  t.after(()=>rmSync(root,{force:true,recursive:true}))
  const path=preferencePath(join(root,'profiles','maple'))
  assert.equal(path,join(root,'ui-preferences.json'))
  writeFileSync(path,JSON.stringify({version:1,generation:'a',revision:7,values:{other:'unchanged',[fav]:'["Ink::red"]'}}))
  const channel=new DesktopPreferences(root,cipher,path)
  const mine={...blank,stars:['Ink::blue']}
  const result=await channel.sync('me',mine,models,()=>true)
  assert.deepEqual(result.stars,['Ink::red','Ink::blue'])
  const store=JSON.parse(readFileSync(path,'utf8'))
  assert.equal(store.revision,8)
  assert.equal(store.values.other,'unchanged')
  assertPrivate(path)
  await channel.sync('me',result,models,()=>true)
  assert.equal(JSON.parse(readFileSync(path,'utf8')).revision,8)
  mkdirSync(path+'.lock')
  await assert.rejects(channel.sync('me',mine,models,()=>true))
  rmSync(path+'.lock',{recursive:true})
  writeFileSync(path,'broken')
  await assert.rejects(channel.sync('me',mine,models,()=>true))
  assert.equal(readFileSync(path,'utf8'),'broken')
})

test('HTTP sync uses the authenticated channel, patches only changed keys and stops on account change',async t=>{
  const root=mkdtempSync(join(tmpdir(),'hq-http-prefs-'))
  t.after(()=>rmSync(root,{force:true,recursive:true}))
  let changed=false
  const writes:unknown[]=[]
  const channel=new DesktopPreferences(root,cipher,async(path,init)=>{
    assert.equal(path,'/api/ui-preferences')
    assert.equal(init?.redirect,'error')
    if (init?.method==='PATCH'){
      const body=JSON.parse(String(init.body))
      writes.push(body)
      return Response.json({values:body.values})
    }
    assert.equal(init?.method,'GET')
    return Response.json({exists:false})
  })
  const mine={...blank,stars:['Ink::red']}
  await channel.sync('one',mine,models,()=>true)
  assert.deepEqual(writes,[{values:{[fav]:'["Ink::red"]'},seed:true}])
  await assert.rejects(channel.sync('two',mine,models,()=>true),/identity changed/)
  await assert.rejects(channel.sync('one',{...mine,folded:['Ink']},models,()=>{
    if(changed)return false
    changed=true
    return true
  }))
  assert.equal(writes.length,1)
})

test('local edits during model sync win without replacing unrelated app preferences',()=>{
  const prefs={appearance:{[modelKeys.stars]:['Ink::red'],'hqn.theme.skin':'nous'},providerPrefs:{extra:{}}} as unknown as Preferences
  const patch=adoptModels(prefs,blank,{...blank,stars:['Ink::blue'],folded:['Ink']})
  assert.deepEqual(modelView({...prefs,...patch}).stars,['Ink::red'])
  assert.equal(patch.appearance?.['hqn.theme.skin'],'nous')
  assert.deepEqual(patch.appearance?.[modelKeys.folded],['Ink'])
})
