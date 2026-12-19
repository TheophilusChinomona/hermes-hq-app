import assert from 'node:assert/strict'
import { test } from 'node:test'
import { removedKeys } from '../electron/claw/config'
import { workbench } from './support/claw-tools'

// The published gateway's rule for plain lists: every list that loses an entry must be named.
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const below = (v: unknown, path: string): string[] =>
  Array.isArray(v)
    ? [path]
    : object(v)
      ? Object.entries(v).flatMap(([key, item]) => below(item, path + '.' + key))
      : []
function dropped(base: unknown, patch: unknown, path = ''): string[] {
  if (!object(base) || !object(patch)) return []
  return Object.entries(patch).flatMap(([key, value]) => {
    const here = path ? path + '.' + key : key
    const current = base[key]
    if (Array.isArray(current)) {
      // Entries with IDs merge, so a shorter list keeps the rest.
      if (Array.isArray(value) && current.every((item) => object(item) && item.id)) return []
      const kept = Array.isArray(value) && current.every((item) => value.includes(item))
      return kept ? [] : [here]
    }
    return object(current) && !object(value) ? below(current, here) : dropped(current, value, here)
  })
}
function gateway(sourceConfig: Record<string, unknown>, config = sourceConfig) {
  return workbench({
    'config.get': () => ({ hash: 'a', valid: true, sourceConfig, config }),
    'config.patch': (p) => {
      const named = (p.replacePaths ?? []) as string[]
      const open = dropped(config, JSON.parse(String(p.raw))).filter((path) => !named.includes(path))
      if (open.length) throw Error('config.patch would remove entries from array path(s) ' + open.join(', '))
      return { ok: true, hash: 'b' }
    },
  })
}
test('a list, or a section that holds one, can be reset', async () => {
  const a = gateway({ tools: { deny: ['exec'], exec: { safeBins: ['cat'] } } })
  const tools = async () => a.visit(await a.open('configuration'), 'Inspect tools')
  await a.apply(await tools(), 'Reset tools.deny')
  await a.apply(await tools(), 'Reset tools')
  assert.deepEqual(a.sent('config.patch').map((p) => p.replacePaths), [
    ['tools.deny'],
    ['tools.deny', 'tools.exec.safeBins'],
  ])
})
test('a reset also names lists the gateway adds by default', async () => {
  const a = gateway({ tools: { profile: 'full' } }, { tools: { profile: 'full', deny: ['exec'] } })
  await a.apply(await a.visit(await a.open('configuration'), 'Inspect tools'), 'Reset tools')
  assert.deepEqual(a.sent('config.patch')[0].replacePaths, ['tools.deny'])
})
test('a list can be shortened from its section or by its path', async () => {
  const a = gateway({ tools: { deny: ['exec', 'browser'], allow: ['read'] } })
  const tools = await a.visit(await a.open('configuration'), 'Inspect tools')
  await a.apply(tools, 'Edit tools', { value: '{"deny":["exec"],"allow":["read"]}' })
  await a.apply(await a.open('configuration'), 'Set a field', { path: 'tools.deny', value: '["exec"]' })
  assert.deepEqual(a.sent('config.patch').map((p) => p.replacePaths), [['tools.deny'], ['tools.deny']])
})
test('entries with IDs are only removed from a full edit', async () => {
  const a = gateway({ agents: { list: [{ id: 'maple' }, { id: 'ink' }] } })
  const agents = await a.visit(await a.open('configuration'), 'Inspect agents')
  await a.apply(agents, 'Edit agents', { value: '{"list":[{"id":"maple"}]}' })
  const root = await a.open('configuration')
  await a.apply(root, 'Set a field', { path: 'agents.list', value: '[{"id":"maple"}]' })
  assert.deepEqual(a.sent('config.patch').map((p) => p.replacePaths), [['agents.list'], undefined])
})

const raw = (a: ReturnType<typeof gateway>) => JSON.parse(String(a.sent('config.patch').at(-1)!.raw))
test('a setting deleted from the full JSON is removed, with the lists below it named', async () => {
  const a = gateway({ plugins: { enabled: true, slots: { memory: 'quill' }, entries: { ink: { deny: ['x'], tone: 'dry' } } } })
  const plugins = async () => a.visit(await a.open('configuration'), 'Inspect plugins')
  await a.apply(await plugins(), 'Edit plugins', { value: '{"enabled":true,"entries":{"ink":{"tone":"dry"}}}' })
  assert.deepEqual(raw(a), {
    plugins: { enabled: true, slots: null, entries: { ink: { deny: null, tone: 'dry' } } },
  })
  assert.deepEqual(a.sent('config.patch')[0].replacePaths, ['plugins.entries.ink.deny'])
  await a.apply(await plugins(), 'Edit plugins', { value: '{"enabled":true}' })
  assert.deepEqual(raw(a), { plugins: { enabled: true, slots: null, entries: null } })
  assert.deepEqual(a.sent('config.patch')[1].replacePaths, ['plugins.entries.ink.deny'])
  // This form starts empty, so it changes only what it names.
  await a.apply(await a.open('configuration'), 'Set a field', { path: 'plugins.entries', value: '{"pen":{}}' })
  assert.deepEqual(raw(a), { plugins: { entries: { pen: {} } } })
})
test('a channel form removes deleted settings only when it showed every setting', async () => {
  const edit = async (paper: Record<string, unknown>, data: string) => {
    const a = gateway({ channels: { paper } })
    Object.assign(a.methods, {
      'channels.status': () => ({ channelOrder: ['paper'], channels: { paper: {} }, channelAccounts: {} }),
    })
    const panel = await a.visit(await a.visit(await a.open('channelManager'), 'Manage paper'), 'Configuration')
    await a.apply(panel, 'Edit channel settings', { data })
    return raw(a).channels.paper
  }
  const open = { dmPolicy: 'open', enabled: true }
  assert.deepEqual(await edit(open, '{"enabled":true}'), { dmPolicy: null, enabled: true })
  assert.deepEqual(await edit(open, '{}'), { dmPolicy: null, enabled: null })
  await assert.rejects(edit(open, '[]'), /JSON object/)
  // A protected value opens the form with {}. Nothing left out may be removed.
  const hidden = { ...open, botToken: 'fictional' }
  assert.deepEqual(await edit(hidden, '{"enabled":false}'), { enabled: false })
  assert.deepEqual(await edit({ ...open, note: '__OPENCLAW_REDACTED__' }, '{"enabled":false}'), { enabled: false })
  await assert.rejects(edit(hidden, '{}'), /JSON object/)
})
test('a change with no effect says so', async () => {
  const a = gateway({ plugins: { enabled: true } })
  // The gateway answers without a hash when nothing changed.
  a.methods['config.patch'] = () => ({ ok: true, noop: true, changedPaths: [] })
  const panel = await a.visit(await a.open('configuration'), 'Inspect plugins')
  const { token } = await a.review(panel, 'Edit plugins', { value: '{"enabled":true}' })
  assert.equal((await a.confirm(panel, token)).panel?.notice, 'No configuration change was needed.')
})
test('the review names the settings a full edit removes', async () => {
  const a = gateway({ plugins: { enabled: true, slots: { memory: 'quill' }, entries: { ink: { tone: 'dry' } } } })
  const panel = await a.visit(await a.open('configuration'), 'Inspect plugins')
  const removed = async (value: string) =>
    (await a.review(panel, 'Edit plugins', { value })).items.filter(([name]) => name === 'Settings to remove')
  assert.deepEqual(await removed('{"enabled":true,"entries":{"ink":{}}}'), [
    ['Settings to remove', 'plugins.slots\nplugins.entries.ink.tone'],
  ])
  assert.deepEqual(await removed('null'), [['Settings to remove', 'plugins']])
  assert.deepEqual(
    removedKeys(
      { list: [{ id: 'maple', model: 'x' }, { id: 'ink' }], deny: ['a', 'b', 'c'], empty: {} },
      { list: [{ id: 'maple' }], deny: ['c'] },
      'agents',
    ),
    ['agents.list › maple.model', 'agents.list › ink', 'agents.deny (2 entries)'],
  )
  assert.deepEqual(
    await removed('{"enabled":false,"slots":{"memory":"quill"},"entries":{"ink":{"tone":"dry"}}}'),
    [],
  )
})
