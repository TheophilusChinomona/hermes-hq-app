import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  clawCategories,
  clawPlaces,
  clawSearchText,
  clawSections,
  relatedClawTools,
} from '../src/shared/clawSections'
import { desktopGroups as nativeGroups } from '../src/shared/clawSections'
import { railAvailable, pinChange, visibleRail } from '../src/shared/rail'
import { canOpenAgent } from '../src/shared/availability'
import { matchWords } from '../src/shared/agent'
import type { HostInfo } from '../src/shared/types'
import { isClawTool } from '../src/shared/clawTools'

test('OpenClaw discovery, installed lists and management tools follow independent gateway permissions', () => {
  const none = {
    skills: false,
    skillSearch: false,
    skillTools: false,
    plugins: false,
    pluginBrowse: false,
    pluginPages: false,
  }
  const host = { engine: 'openclaw', clawCatalogs: none } as HostInfo
  for (const section of ['skillManager', 'pluginManager', 'skills', 'plugins'])
    assert.equal(canOpenAgent(host, 'system', section), false)
  for (const features of [
    { skillTools: true, pluginPages: true },
    { skillSearch: true, pluginBrowse: true },
  ]) {
    const limited = { ...host, clawCatalogs: { ...none, ...features } }
    for (const section of ['skillManager', 'pluginManager'])
      assert.ok(canOpenAgent(limited, 'system', section))
    for (const section of ['skills', 'plugins']) assert.equal(canOpenAgent(limited, 'system', section), false)
  }
  assert.equal(matchWords(clawSearchText('skillManager', false), 'ClawHub'), false)
  assert.equal(matchWords(clawSearchText('skillManager', true), 'ClawHub'), true)
})

test('Every existing OpenClaw shortcut works inside its own account with or without the companion', () => {
  const host = {
    engine: 'openclaw',
    platform: 'darwin',
    gatewayName: 'Sample',
    nativeWorkspace: false,
  } as HostInfo
  const ids = nativeGroups
    .flatMap((g) => g.entries.map((e) => e.id))
    .filter((id) => id.startsWith('openclaw:'))
  assert.deepEqual(Object.keys(clawPlaces).sort(), ids.sort())
  for (const id of ids) {
    const section = clawPlaces[id]!
    assert.ok(section in clawSections)
    assert.equal(railAvailable(id, host), true, id)
    assert.equal(railAvailable(id, { ...host, engine: undefined }), false, id)
    assert.ok(canOpenAgent(host, 'system', section))
  }
  assert.equal(railAvailable('openclaw:unknown', host), false)
  const pins = pinChange({ workspacePins: [], nativePins: ['gateway', 'sessions'] }, 'openclaw:live')
  assert.ok(visibleRail(pins, host).includes('openclaw:live'))
  assert.ok(visibleRail(pins, host).includes('sessions'))
})
test('Quick views link to registered tools, all sections have a group and search covers live and scheduled work', () => {
  assert.deepEqual(Object.keys(clawCategories).sort(), Object.keys(clawSections).sort())
  for (const section of Object.values(relatedClawTools).flat()) assert.ok(isClawTool(section))
  for (const q of ['browser', 'OpenClaw terminal', 'Open Claw desktop'])
    assert.ok(matchWords(clawSearchText('liveWorkspace'), q))
  assert.ok(matchWords(clawSearchText('schedules'), 'cron history'))
})

test('OpenClaw work sections follow the same availability in direct routes and the Bot menu', () => {
  const host = { engine: 'openclaw', clawCatalogs: { jobs: false, projects: false } } as HostInfo
  for (const key of ['jobs', 'schedules', 'projects']) {
    assert.equal(canOpenAgent(host, 'system', key), false)
    assert.equal(canOpenAgent({ ...host, clawCatalogs: { ...host.clawCatalogs!, jobs: true, projects: true } }, 'system', key), true)
  }
})

test('OpenClaw sessionWorkspace prefix follows tools catalog while section views remain navigable', () => {
  const base = {
    skills: false,
    skillSearch: false,
    skillTools: false,
    plugins: false,
    pluginBrowse: false,
    pluginPages: false,
    tools: [] as string[],
    themes: false,
    approvals: false,
    providers: false,
    agentFiles: false,
    memory: false,
    channels: false,
    mcp: false,
    usage: false,
  }
  const blocked = { engine: 'openclaw', clawCatalogs: base } as HostInfo
  assert.equal(canOpenAgent(blocked, 'system', 'sessionWorkspace/agent:otto:main'), false)
  assert.equal(canOpenAgent(blocked, 'system', 'themes'), false)
  for (const section of [
    'approvals',
    'providers',
    'agentFiles',
    'files',
    'memory',
    'memorySettings',
    'channels',
    'channelManager',
    'mcp',
    'usage',
  ]) {
    assert.equal(canOpenAgent(blocked, 'system', section), true, section)
  }
  const allowed = {
    engine: 'openclaw',
    clawCatalogs: { ...base, tools: ['sessionWorkspace', 'themes'], themes: true },
  } as HostInfo
  assert.equal(canOpenAgent(allowed, 'system', 'sessionWorkspace/agent:otto:main'), true)
  assert.equal(canOpenAgent(allowed, 'system', 'themes'), true)
})
