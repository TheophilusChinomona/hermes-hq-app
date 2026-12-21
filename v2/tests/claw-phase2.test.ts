import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { Page, type ClawWire } from '../electron/claw/page'
import { gatewayTheme } from '../electron/claw/themes'
import { clientCapabilities } from '../electron/openClawTransport'
import { resetTheme } from '../src/shared/macTheme'
import { allowsRead } from '../src/shared/readOnly'
import { desktopTools, clawSearchText } from '../src/shared/clawSections'
import { railAvailable, visibleRail, saveRail } from '../src/shared/rail'
import { placeFor } from '../src/icons/catalog'
import { workspaceURL } from '../src/shared/native'
import type { HostInfo } from '../src/shared/types'
const ok = ()=>({ok:true})

test('Control UI maps built-ins only and checks write scope again before an explicit save',async()=>{
  let source = 'builtin', scope = 'user', writable = true
  const writes:unknown[] = []
  const wire:ClawWire = {
    epoch:'one',valid:()=>true,allows:()=>true,supports:()=>true,
    request:async(method,params)=>{
      if (method==='themes.list') return {current:{id:'claw',mode:'dark',scope},themes:[{id:'claw',source}]}
      assert.equal(method,'themes.set')
      writes.push(params)
      return {current:params}
    },
  }
  const page = new Page('main',wire,{approve:async()=>{},open:async()=>{}},()=>writable)
  assert.deepEqual(await gatewayTheme(page),{id:'claw',mode:'dark',skin:'oc-claw',writable:true})
  const save = {skin:'oc-claw',mode:'light'} as const
  assert.ok(allowsRead('clawTheme',{profile:'main'}))
  assert.ok(!allowsRead('clawTheme',{profile:'main',save}))
  source='plugin'
  assert.equal((await gatewayTheme(page)).skin,undefined)
  await assert.rejects(gatewayTheme(page,save))
  source='builtin'
  scope='gateway'
  await assert.rejects(gatewayTheme(page,save))
  scope='user'
  writable=false
  await assert.rejects(gatewayTheme(page,save))
  writable=true
  await assert.rejects(gatewayTheme(page,{...save,skin:'nous'}))
  assert.deepEqual(writes,[])
  await gatewayTheme(page,save)
  assert.deepEqual(writes,[{id:'claw',mode:'light'}])
  assert.deepEqual(resetTheme({'hqn.theme.topEdge':true,'hqn.chatsUnderBots':'active','hqn.theme.skin':'nous'},true,true),
    {'hqn.theme.skin':'nous'})
})

test('categorized creation reads only the selected group defaults at confirmation',async()=>{
  const a=workbench({
    'sessions.list':()=>({sessions:[{key:'agent:main:book'}]}),
    'sessions.groups.list':()=>({groups:[{name:'Book',id:'b'}]}),
    'sessions.groups.defaults':()=>({defaults:[{name:'Else',cwd:'/no'},{name:'Book',cwd:'/books',worktree:false}]}),
    'sessions.create':()=>({key:'agent:main:book'}),
  })
  const page=await a.open('sessionWorkspace')
  const review=await a.review(page,'New session',{category:'b',title:'Read'})
  assert.deepEqual(a.sent('sessions.groups.defaults'),[])
  await a.confirm(page,review.token)
  assert.deepEqual(a.sent('sessions.create'),[{agentId:'main',label:'Read',category:'Book',cwd:'/books',worktree:false}])
})

test('external catalog binds host, home and Bot, respects item restrictions and confirms archive separately',async()=>{
  const opened:string[]=[]
  let canContinue=false
  const locator={agentId:'main',hostId:'desk',catalogId:'runner',threadId:'book',sourceHomeId:'studio'}
  const a=workbench({
    'sessions.catalog.list':()=>({catalogs:[{id:'runner',capabilities:{archive:true,continueSession:true,openTerminal:true},
      hosts:[{hostId:'desk',sessions:[{threadId:'book',sourceHomeId:'studio',cwd:'/books',canContinue}]}]}]}),
    'sessions.catalog.read':()=>({items:[{type:'userMessage',text:'A story'}]}),
    'sessions.catalog.import':()=>({sessionKey:'agent:main:book'}),
    'sessions.catalog.continue':ok,'sessions.catalog.archive':ok,'sessions.catalog.startTerminal':ok,
  },{chat:(_,key)=>opened.push(key)})
  const page=await a.open('externalSessions')
  assert.equal(a.actions(page).some(c=>c.label==='Continue session'),false)
  const preview=await a.visit(page,'Preview')
  assert.match(JSON.stringify(preview),/A story/)
  assert.deepEqual(a.sent('sessions.catalog.read'),[{...locator,limit:100}])
  await a.apply(await a.open('externalSessions'),'Import session')
  assert.deepEqual(opened,['agent:main:book'])
  assert.deepEqual(a.sent('sessions.catalog.import'),[locator])
  canContinue=true
  assert.match((await a.apply(await a.open('externalSessions'),'Continue session')).notice!,/continued on desk/)
  assert.deepEqual(a.sent('sessions.catalog.continue'),[locator])
  assert.deepEqual(opened,['agent:main:book'])
  const next=await a.open('externalSessions')
  const review=await a.review(next,'Archive external session')
  assert.equal(review.danger,true)
  assert.deepEqual(a.sent('sessions.catalog.archive'),[])
  await a.confirm(next,review.token)
  assert.deepEqual(a.sent('sessions.catalog.archive'),[{...locator,confirmNoOtherRunner:true}])
  a.state.admin=false
  assert.ok(!a.actions(await a.open('externalSessions')).some(c=>c.label==='Start terminal'))
})

test('guided setup launches the advertised wizard and verifies the targeted Bot',async()=>{
  const a=workbench({
    'openclaw.setup.detect':()=>({candidates:[{modelRef:'ink/pen',kind:'local',modelTarget:'utility'}]}),
    'openclaw.setup.activate.start':q=>({sessionId:q.sessionId,done:true}),
    'wizard.next':ok,'openclaw.setup.verify':()=>({ok:true,modelRef:'ink/pen',latencyMs:20}),
  })
  const panel=await a.visit(await a.open('providers'),'Guided setup')
  assert.deepEqual(a.sent('openclaw.setup.detect'),[{agentId:'main'}])
  const next=await a.apply(panel,'Activate model')
  const {sessionId,...params}=a.sent('openclaw.setup.activate.start')[0]
  assert.ok(sessionId)
  assert.deepEqual(params,{agentId:'main',modelRef:'ink/pen',kind:'local',modelTarget:'utility'})
  assert.match((await a.apply(next,'Verify model')).notice!,/Verified/)
  a.state.admin=false
  assert.ok(!a.actions(await a.open('providers')).some(c=>c.label==='Guided setup'))
})

test('schema form validates typed values, reports reload impact and keeps environment contents private',async()=>{
  const a=workbench({
    'config.get':()=>({hash:'a',sourceConfig:{chat:{count:3},env:{COLOR:'private-blue'}}}),
    'config.schema':()=>({schema:{properties:{chat:{properties:{
      count:{type:'integer',minimum:1,maximum:5},secret:{type:'string'},
    }}}}}),
    'config.schema.lookup':()=>({reloadKind:'hot'}),'config.patch':ok,
  })
  const main=await a.open('configuration')
  assert.doesNotMatch(JSON.stringify(main),/private-blue/)
  const page=await a.visit(await a.visit(main,'Settings form'),'Open chat')
  assert.match(JSON.stringify(page),/Hot reload/)
  await assert.rejects(a.review(page,'Change count',{value:'6'}),/range/)
  await a.apply(page,'Change count',{value:'4'})
  assert.deepEqual(JSON.parse(String(a.sent('config.patch')[0].raw)),{chat:{count:4}})
})

test('voice choices and plugin readers use native catalogs and never return credential values',async()=>{
  const a=workbench({
    'talk.catalog':()=>({realtime:{activeProvider:'studio',providers:[{id:'studio',defaultModel:'small',
      voices:['generic'],voicesByModel:{small:['Calm','Soft']}}]}}),
    'talk.voice.set':ok,'plugins.list':()=>({plugins:[{id:'art',name:'Art',installed:true}]}),
    'plugins.inspect':()=>({plugin:{id:'art'},declared:{skills:['draw']},credentials:[{path:['ink']}]}),
    'plugins.credentials.inspect':()=>({credential:{kind:'env',envVar:'INK',value:'private-value'}}),
    'plugins.skills.read':()=>({files:[{path:'SKILL.md',content:'# Draw'}]}),
    'config.get':()=>({hash:'safe',sourceConfig:{}}),
  })
  const speech=await a.open('speech')
  assert.equal(speech.refreshAfter,15000)
  const fields=a.actions(speech).find(c=>c.label==='Set live voice')!.fields
  assert.deepEqual(fields[0].options?.map(o=>o[0]),['Calm','Soft'])
  await assert.rejects(a.review(speech,'Set live voice',{voice:'generic'}))
  const details=async()=>a.visit(await a.open('pluginManager'),'Manage Art')
  const source=await a.visit(await details(),'Inspect source')
  assert.doesNotMatch(JSON.stringify(source),/private-value/)
  assert.deepEqual(a.sent('plugins.credentials.inspect'),[{pluginId:'art',baseHash:'safe',path:['ink'],reveal:false}])
  assert.match(JSON.stringify(await a.visit(await details(),'Read skill')),/# Draw/)
})

test('status samples and diagnostics use bounded reads and require management for captures',async()=>{
  assert.equal(new Set(clientCapabilities).size,9)
  assert.ok(clientCapabilities.includes('terminal-upload-path-style'))
  const a=workbench({health:ok,'gateway.identity.get':()=>({deviceId:'studio',privateKey:'private-value'}),
    'diagnostics.lanes':()=>({totalQueued:2,activeTasks:1}),'diagnostics.heapProfile':ok,wake:ok})
  const status=await a.open('status')
  assert.equal(status.refreshAfter,5000)
  assert.doesNotMatch(JSON.stringify(status),/private-value/)
  const next=(await a.service.run({action:'refresh',page:status.id,profile:'main'})).panel!
  assert.equal(next.groups.flatMap(g=>g.rows).find(r=>r.chart)?.chart?.points.length,2)
  const debug=await a.open('diagnostics')
  assert.deepEqual(a.sent('diagnostics.heapProfile'),[])
  await a.apply(debug,'Capture Heap profile')
  assert.deepEqual(a.sent('diagnostics.heapProfile'),[{durationMs:5000}])
  a.state.admin=false
  assert.ok(!a.actions(await a.open('diagnostics')).some(c=>c.label.startsWith('Capture') || c.label==='Wake gateway'))
})

test('desktop pins are dormant across gateway types, searchable and outside the companion URL registry',()=>{
  for(const [id,key] of Object.entries(desktopTools)){
    assert.ok(placeFor(id),id)
    assert.throws(()=>workspaceURL(id))
    const pins=saveRail({order:['bots',id],hidden:[]})
    const host={engine:'openclaw',clawCatalogs:{tools:[key]}} as unknown as HostInfo
    assert.deepEqual(visibleRail(pins,host),['bots',id])
    assert.equal(railAvailable(id,{...host,clawCatalogs:{...host.clawCatalogs!,tools:[]}}),false)
    assert.equal(railAvailable(id,{...host,engine:undefined,nativeWorkspace:true}),false)
    assert.match(clawSearchText(key),/OpenClaw/)
  }
})
