import test from 'node:test'
import assert from 'node:assert/strict'
import { matchWords } from '../src/shared/agent'
import { configurationResults, fieldRoute, preferenceResults } from '../src/settingsSearch'
import { fieldMatches, schemaIndex } from '../src/shared/settingsIndex'
import { canOpenAgent } from '../src/shared/availability'
import { keycap, menuMatches } from '../src/shared/menuSearch'
import { learningGraph } from '../src/shared/gatewayTools'
import { constellation, moveCamera, nearest, project } from '../src/shared/constellation'
import { ownerTitle, runtime, wakesTree } from '../src/shared/spawnTree'
import { emptyThread } from '../src/shared/messages'
import { allowsRead } from '../src/shared/readOnly'
import type { HostInfo, Thread } from '../src/shared/types'
import type { Preferences } from '../src/store'

const mac = { platform:'darwin' } as HostInfo
const remote = { ...mac, gatewayName:'Studio' }
const claw = { ...remote, engine:'openclaw' } as HostInfo
const prefs = { appearance:{} } as Preferences

test('fold accents on both sides and resolve each available skin to App look without selecting it', () => {
  assert(matchWords('Rene\u0301e López', 'lopez Rénée'))
  const find = (q:string, host = mac) => preferenceResults(q, prefs, host).filter(hit => hit.focus === 'App look')
  assert.equal(find('rose pine')[0].name, 'Rosé Pine')
  assert.equal(find('midnight')[0].tab, 'Appearance')
  assert.equal(find('phosphor').length, 0)
  assert.equal(find('phosphor', claw)[0].name, 'Phosphor')
  assert.deepEqual(prefs.appearance, {})
})

test('every native check-in and capabilities result points to an owned destination', () => {
  for (const [q, focus] of [
    ['check-in time','Morning check-in'], ['quiet hours','Quiet hours start'], ['sources','Read recent chats'],
    ['delivery','Send suggestions to'], ['guidance','Watch for'], ['history','Check-in history'],
    ['advanced','Bring up open items during chats'],
  ]) {
    assert(preferenceResults(q, prefs, remote).some(hit => hit.focus === focus && hit.bot && hit.tab === 'Check-ins'), q)
    assert(!preferenceResults(q, prefs, claw).some(hit => hit.tab === 'Check-ins'))
  }
  for (const q of ['proactivity','check-ins']) {
    const overview = preferenceResults(q, prefs, mac).filter(hit=>hit.tab==='Check-ins')
    assert.deepEqual(overview.map(hit=>hit.name),['Check-ins'])
  }
  const hits = preferenceResults('capabilities', prefs, mac)
  assert.deepEqual(hits.map(row => row.open || row.focus), ['skills','Search tools','connectors'])
  assert.equal(configurationResults('capabilities', remote)[0].route.query, 'plugins')
})

test('field discovery ranks the canonical key and never indexes values or jumps from remote to local settings', () => {
  for (const [query, key] of [['approvals.mode','approvals.mode'], ['reasoning_effort','agent.reasoning_effort'],
    ['thinking level','agent.reasoning_effort'], ['model_context_length','model_context_length']]) {
    assert.deepEqual(configurationResults(query, mac)[0].route, {page:'settings',query:key})
    assert(!configurationResults(query, claw).some(hit => hit.section !== 'OpenClaw'))
  }
  const fields = schemaIndex({fields:{
    'studio.colour':{type:'string',description:'Rosé paper',value:'hidden',default:'hidden',options:['hidden']},
    'invalid key':{type:'string'},
  }})
  assert.deepEqual(fields,[{key:'studio.colour',description:'Rosé paper'}])
  assert.equal(fieldMatches(fields, 'hidden').length, 0)
  assert.deepEqual(configurationResults('rose paper', remote, fields)[0].route, {page:'system',query:'schema/studio.colour'})
  assert(configurationResults('reasoning_effort', remote).some(hit => hit.section === 'Chat'))
  const route = fieldRoute('custom', remote)
  assert(canOpenAgent(remote,route.page,route.query))
  assert(!canOpenAgent(remote,'settings'))
  assert(!canOpenAgent(claw,route.page,route.query))
  assert(allowsRead('settingsIndex', {profile:'jasper'}))
})

test('keycaps follow menu accelerators and respect the context behind Open Quickly', () => {
  const items = [
    {action:'desk.list', label:'Show or Hide List', accelerator:'CmdOrCtrl+Shift+L'},
    {action:'desk.delete', label:'Delete Chat…', accelerator:'CmdOrCtrl+Backspace'},
    {action:'search',label:'Open Quickly…'},
  ]
  const context = {chat:true, side:true, readOnly:false}
  assert.equal(keycap('Control+Command+E'),'⌃⌘E')
  assert.equal(keycap('CmdOrCtrl+Shift+Alt+N'),'⌥⇧⌘N')
  assert.equal(keycap('Command+Plus'),'⌘+')
  assert.deepEqual(menuMatches(items,'⇧⌘L',context),[items[0]])
  assert.deepEqual(menuMatches(items,'commands',{...context,chat:false}),[items[0]])
  assert.equal(menuMatches(items,'delete',{...context,readOnly:true}).length,0)
  assert.equal(menuMatches(items,'delete',{...context,side:false}).length,0)
})

test('Star Map lays out the whole graph deterministically, including isolated and pinned records', () => {
  const nodes = Array.from({length:36},(_,i)=>({id:String(i),category:i%3?'Print':'Design',useCount:i,pinned:i===27}))
  const edges = nodes.slice(1,30).map(n=>({source:'0', target:n.id}))
  const layout = constellation(learningGraph({nodes,edges}))
  assert.equal(layout.stars.length,36)
  assert.equal(layout.edges.length,29)
  assert.deepEqual(layout.stars,constellation(learningGraph({nodes:nodes.reverse(),edges})).stars)
  assert.equal(layout.clusters.length,2)
  const pinned = layout.stars.find(s=>s.node.pinned)!
  assert.equal(nearest(layout.stars,pinned,22)?.node.id,'27')
  const view = {x:0,y:0,scale:1}
  const anchor = project(pinned,view)
  const next = moveCamera(view,anchor,anchor,2,1,layout.extent)
  assert.deepEqual(project(pinned,next),anchor)
  assert.equal(moveCamera(view,anchor,anchor,0,1,layout.extent).scale,0.75)
  assert.equal(moveCamera(view,{x:0,y:0},{x:5000,y:0},1,1,layout.extent).x,-layout.extent)
})

test('Spawn Tree only consumes monitored events and resolves titles within the Bot', () => {
  const event = {kind:'chat',type:'subagent.progress',profile:'jasper',sid:'same',payload:{}} as const
  assert(wakesTree(event,['jasper']))
  assert(!wakesTree(event,['atlas']))
  assert(!wakesTree({...event,type:'turn.start'},['jasper']))
  const threads: Thread[] = [{...emptyThread('atlas'),sid:'same',title:'Other'}, {...emptyThread('jasper'),sid:'same',title:'Paper'}]
  assert.equal(ownerTitle('jasper','same',threads,[]),'Paper')
  assert.equal(ownerTitle('oliver','same',threads,[]),'Chat')
  assert.equal(runtime(1700000000,1700000130000),'2m 10s')
  assert.equal(runtime(1700000000000,1700000130000),'2m 10s')
  assert.equal(runtime(undefined,100),'')
})

test('Back restores the selected result only for its gateway and leaves the conversation draft intact', async () => {
  const storage = new Map<string,string>()
  Object.assign(globalThis, {
    localStorage: { getItem: (key:string) => storage.get(key) ?? null,
      setItem: (key:string, value:string) => storage.set(key,value) },
    matchMedia: () => ({matches:false, addEventListener() {}}),
    document: {addEventListener(){}, documentElement:{dataset:{},style:{}}},
    window: globalThis,
  })
  const { get, set, modal, settings } = await import('../src/store')
  const { gatewayScope } = await import('../src/sessionReads')
  const { canReturnToSearch, openSearchHit, previousSearch, returnToSearch, clearSearch } = await import('../src/searchReturn')
  const thread = {...emptyThread('jasper'),draft:'Keep the swatches'}
  set({host:mac,modal:'search',key:'jasper::main',active:'jasper',threads:{'jasper::main':thread}})
  const position = {owner:gatewayScope(mac),query:'rose pine',key:'Rosé Pine'}
  openSearchHit(position, () => settings('Appearance','jasper','App look'))
  assert(canReturnToSearch())
  assert.equal(get().target,'jasper')
  assert.equal(previousSearch(gatewayScope({...mac,gatewayId:'another'})),undefined)
  returnToSearch()
  assert.equal(get().modal,'search')
  assert.deepEqual(previousSearch(position.owner),position)
  assert.equal(get().threads[get().key].draft,thread.draft)
  assert(!canReturnToSearch())
  openSearchHit(position, () => modal('star-map','jasper'))
  assert(canReturnToSearch())
  modal()
  modal('star-map','jasper')
  assert(!canReturnToSearch())
  assert(![...storage.values()].some(text => text.includes(position.query)))
  clearSearch()
  assert.equal(previousSearch(position.owner),undefined)
})
