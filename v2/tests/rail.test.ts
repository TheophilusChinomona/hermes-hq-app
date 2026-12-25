import { botActions, workRoute } from '../src/shared/gatewayActions'
import assert from 'node:assert/strict'
import test from 'node:test'
import {pinChange,moveRail,defaultRail,resetRail,railLayout,visibleRail,saveRail,nativeIds} from '../src/shared/rail'
import {readBackup,writeBackup,chooseBackup} from '../src/shared/backup'
import type {HostInfo} from '../src/shared/types'
const native={nativeWorkspace:true} as HostInfo
test('OpenClaw only exposes the shared Jobs pin while scheduling is available', () => {
  const limited: HostInfo = { ...native, engine: 'openclaw' }
  const full: HostInfo = { ...limited, clawCatalogs: {
    skills: false, skillSearch: false, skillTools: false, plugins: false, pluginBrowse: false, pluginPages: false, jobs: true,
  } }
  const pins = defaultRail(limited)
  assert.deepEqual(pins, defaultRail(full))
  assert.deepEqual(visibleRail(pins, limited), ['bots', 'sessions', 'gateway'])
  assert.deepEqual(visibleRail(pins, full), ['bots', 'sessions', 'jobs', 'gateway'])
  assert.deepEqual(visibleRail(pinChange(pins, 'jobs'), full), ['bots', 'sessions', 'gateway'])
})
test('marketplace pins stay dormant across gateways and reappear with the corresponding capabilities', () => {
  const pins = saveRail({ order: ['bots', 'connect-apps', 'connectors', 'marketplace', 'openclaw:plugins', 'composio', 'openclaw:skills'], hidden: [] })
  const host: HostInfo = {
    ...native,
    engine: 'openclaw',
    clawCatalogs: { skills: false, skillSearch: true, skillTools: false, plugins: false, pluginBrowse: false, pluginPages: false },
  }
  assert.deepEqual(visibleRail(pins, host), ['bots', 'openclaw:skills'])
  assert.deepEqual(visibleRail(pins), ['bots', 'connect-apps', 'connectors', 'marketplace', 'composio'])
  assert.deepEqual(readBackup(writeBackup(pins, nativeIds), nativeIds).destinations, pins)
  const saved = { 'hqn.tabOrder': ['bots', 'page.connect-apps', 'page.connectors', 'page.composio', 'more'] }
  const restored = readBackup(JSON.stringify(saved), nativeIds).destinations
  assert.deepEqual(visibleRail({ ...resetRail, ...restored }), ['bots', 'connect-apps', 'connectors', 'composio'])
  const claw = readBackup(JSON.stringify({ pins: ['page.openclaw-skills', 'page.openclaw:plugins'] }), nativeIds)
  assert.deepEqual(claw.destinations.nativePins, ['openclaw:skills', 'openclaw:plugins'])
  assert.throws(() => readBackup(JSON.stringify({ pins: ['openclaw:unknown'] }), nativeIds))
  assert.deepEqual(visibleRail(pins, { ...host, clawCatalogs: { ...host.clawCatalogs!, plugins: true } }),
    ['bots', 'openclaw:plugins', 'openclaw:skills'])
})
test('mixed tabs keep their order, dormant tools, hidden choices and separators across backup and connectivity changes',()=>{
 const layout={order:['jobs','sessions','separator-1','board','usage','bots','quick-actions'],hidden:['bots']}
 const p=saveRail(layout)
 assert.deepEqual(railLayout(p),layout)
 assert.deepEqual(visibleRail(p,{gatewayName:'test'} as HostInfo),['jobs','sessions','separator-1','board','usage','quick-actions'])
 assert.deepEqual(visibleRail(p,native),['jobs','sessions','separator-1','board','usage','quick-actions'])
 assert.deepEqual(readBackup(writeBackup(p,nativeIds),nativeIds).destinations,p)
 const migrated=readBackup(JSON.stringify({'hqn.tabOrder':['sessions','page.favorites','jobs','page.terminal','page.usage','more']}),nativeIds)
 const restored={...resetRail,...chooseBackup(resetRail,migrated,['destinations'])}
 assert.deepEqual(visibleRail(restored,native),['sessions','quick-actions','jobs','terminal','usage'])
 assert.deepEqual(visibleRail(pinChange(restored,'sessions'),native),['bots','quick-actions','jobs','terminal','usage'])
 assert.equal(moveRail(layout,4,0).order[0],'usage')
 assert.equal(layout.order[0],'jobs')
})
test('normalization keeps a visible chat entry and never activates IDs from an untrusted order field',()=>{
 const edited=saveRail({order:['usage','separator-1','separator-2','not-real','jobs','jobs'],hidden:['bots','no']})
 assert.deepEqual(visibleRail(edited,native),['bots','usage','separator-1','jobs'])
 const p={...resetRail,railLayout:{order:['usage','secret-page','jobs'],hidden:['bots']}}
 assert.deepEqual(visibleRail(p,native),['bots','jobs','board','files'])
 assert.deepEqual(visibleRail(pinChange(p,'gateway')),['bots','jobs','board','files','gateway'])
})

test('the Kanban choice never consumes the saved position or exposes an unavailable destination',async()=>{
 const {kanbanKey,kanbanMode,sidebarLayout,commitLayout}=await import('../src/shared/rail')
 const prefs={...saveRail({order:['bots','files','board','jobs'],hidden:[]}),appearance:{[kanbanKey]:'off','hqn.fileBrowser':true}}
 assert.deepEqual(visibleRail(prefs,native),['bots','files','jobs'])
 assert.deepEqual(visibleRail({...prefs,appearance:{[kanbanKey]:'auto'}},native),['bots','files','board','jobs'])
 const pinned=pinChange(prefs,'board')
 assert.equal(kanbanMode(pinned),'auto')
 assert.equal(pinned.appearance?.['hqn.fileBrowser'],true)
 assert.deepEqual(visibleRail(pinned,native),['bots','files','board','jobs'])
 const forced={...saveRail({order:['bots','jobs'],hidden:[]}),appearance:{[kanbanKey]:'on'}}
 assert.deepEqual(visibleRail(forced,native),['bots','jobs','board'])
 assert.deepEqual(visibleRail(forced,{gatewayName:'Elsewhere'} as HostInfo),['bots','jobs','board'])
 assert.deepEqual(visibleRail(forced,{engine:'openclaw',clawCatalogs:{skills:false,skillSearch:false,skillTools:false,plugins:false,pluginBrowse:false,pluginPages:false,jobs:true}} as HostInfo),['bots','jobs'])
 assert.deepEqual(commitLayout(forced,sidebarLayout(forced)).workspacePins,['jobs'])
 const changed=pinChange(forced,'board')
 assert.equal(kanbanMode(changed),'auto')
 assert.deepEqual(visibleRail(changed,native),['bots','jobs'])
})

test('Bot Info and work navigation resolve the same routes as permissions change', () => {
  const host: HostInfo = { ...native, engine: 'openclaw', clawCatalogs: {
    skills: true, skillSearch: false, skillTools: false, plugins: false, pluginBrowse: false, pluginPages: false,
    jobs: true, projects: true, botModel: true, agentFiles: true, agentFileContents: false,
  } }
  const pins = saveRail({ order: ['bots', 'jobs', 'projects', 'board'], hidden: [] })
  assert.deepEqual(visibleRail(pins, host), ['bots', 'jobs', 'projects'])
  assert.deepEqual(workRoute(host, 'jobs'), { section: 'schedules' })
  assert.deepEqual(workRoute(host, 'projects'), { section: 'projects' })
  assert.equal(workRoute(host, 'terminal'), undefined)
  assert.equal(botActions(host).defaultModel, 'agent')
  assert.equal(botActions(host).instructions, 'files')
  assert.equal(botActions({ ...host, readOnly: true }).defaultModel, 'readOnly')
  assert.equal(botActions({ ...host, clawCatalogs: undefined }).defaultModel, 'readOnly')
  assert.deepEqual(visibleRail(pins, { ...host, clawCatalogs: undefined }), ['bots'])
  assert.deepEqual(workRoute(native, 'jobs'), { page: 'jobs' })
  assert.equal(botActions(native).defaultModel, 'profile')
  assert.equal(botActions(native).instructions, 'profile')
})

test('railAvailable and visibleRail keep OpenClaw usage navigable and align tools across catalog states', async () => {
  const { railAvailable } = await import('../src/shared/rail')
  const limited: HostInfo = {
    ...native,
    engine: 'openclaw',
    clawCatalogs: {
      skills: false,
      skillSearch: false,
      skillTools: false,
      plugins: false,
      pluginBrowse: false,
      pluginPages: false,
      tools: [],
      usage: false,
      jobs: false,
      projects: false,
    },
  }
  const full: HostInfo = {
    ...limited,
    clawCatalogs: {
      ...limited.clawCatalogs!,
      skills: true,
      plugins: true,
      tools: ['sessionWorkspace'],
      usage: true,
      jobs: true,
      projects: true,
    },
  }
  assert.equal(railAvailable('usage', limited), true)
  assert.equal(railAvailable('usage', full), true)
  for (const id of ['openclaw:skills', 'openclaw:plugins', 'openclaw:session-workspace', 'jobs', 'projects']) {
    assert.equal(railAvailable(id, limited), false, id)
    assert.equal(railAvailable(id, full), true, id)
  }
  const saved = saveRail({
    order: ['bots', 'usage', 'openclaw:skills', 'openclaw:session-workspace', 'jobs'],
    hidden: [],
  })
  assert.deepEqual(visibleRail(saved, limited), ['bots', 'usage'])
  assert.deepEqual(visibleRail(saved, full), ['bots', 'usage', 'openclaw:skills', 'openclaw:session-workspace', 'jobs'])
})

test('Artifacts and Changes open in this window on a Hermes gateway and stay dormant on OpenClaw', async () => {
  const { inWindow, railAvailable } = await import('../src/shared/rail')
  const pins = saveRail({ order: ['bots', 'artifacts', 'review'], hidden: [] })
  assert.deepEqual(pins.nativePins, ['artifacts', 'review'])
  for (const id of ['artifacts', 'review']) {
    assert.ok(inWindow(id), id)
    // No companion window is needed.
    assert.ok(railAvailable(id, { gatewayName: 'test' } as HostInfo), id)
    assert.equal(railAvailable(id, { ...native, engine: 'openclaw' }), false, id)
  }
  assert.deepEqual(visibleRail(pins, native), ['bots', 'artifacts', 'review'])
  assert.deepEqual(readBackup(writeBackup(pins, nativeIds), nativeIds).destinations, pins)
})
