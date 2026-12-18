import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { repositoryKey } from '../electron/claw/workerProfiles'
import { envParams } from '../electron/claw/systems'
import type { Data } from '../electron/claw/fields'

const host = {
  machineName: 'Linen',
  memoryTotalBytes: 1000,
  memoryFreeBytes: 300,
  loadAverage: [2.4, 0.7, 0.12],
  disks: [{ mount: '/', totalBytes: 1000, availableBytes: 380 }],
}
test('Systems computes resource history, preserves partial results, and uses storage fallback', async () => {
  const a = workbench({
    'system.info': () => host,
    'environments.list': () => {
      throw Error('Offline')
    },
    'node.list': () => ({
      nodes: [{ nodeId: 'north', displayName: 'North', connected: true, hostStats: host }],
    }),
    'backup.status': () => ({
      targets: [{ target: 'Hill', latest: { location: { storedBytes: 123 }, createdAt: 2e12 } }],
    }),
    'storage.locations.list': () => ({ locations: [{ name: 'Woven', encrypted: true }] }),
    'storage.locations.probe': () => ({ state: 'ready', freeBytes: 2048 }),
  })
  const panel = await a.open('systems')
  assert.match(JSON.stringify(panel), /70%/)
  assert.match(JSON.stringify(panel), /62%/)
  assert.match(JSON.stringify(panel), /North/)
  assert.match(JSON.stringify(panel), /Offline/)
  const next = (await a.service.run({ profile: 'main', action: 'refresh', page: panel.id })).panel!
  assert.ok(next.groups[0].rows.some((d) => d.chart?.points.length === 2))
  const detail = await a.visit(next, 'Backups and storage')
  assert.match(JSON.stringify(detail), /123 B stored/)
  const result = await a.apply(detail, 'Check storage')
  assert.match(result.notice!, /2 KB free/)
  assert.deepEqual(a.sent('storage.locations.probe'), [{ name: 'Woven' }])
})
const settings = {
  provider: 'my-backend',
  class: 'standard',
  ttl: '8h',
  idleTimeout: '45m',
  setup: 'password=secret-stuff',
  env: { PRIVATE: 'never-show' },
}
const config = {
  cloudWorkers: {
    profiles: { test: { provider: 'crabbox', settings, install: 'npm' } },
    projectProfiles: { 'github.com/hq/bot': 'test', 'github.com/hq/app': 'other' },
  },
}
const edits = { 'config.get': () => ({ config, hash: 'old' }), 'config.patch': () => ({ hash: 'new' }) }
test('Worker profiles are targeted merge patches. Setup, environment, other repository defaults and install source survive editing', async () => {
  const a = workbench(edits)
  const page = await a.open('cloudWorkers')
  assert.doesNotMatch(JSON.stringify(page), /secret-stuff|never-show/)
  await assert.rejects(a.review(page, 'Edit worker profile', { target: 'darwin', warm: 'on' }), /Linux/)
  await assert.rejects(a.review(page, 'Edit worker profile', { ttl: '0h' }), /duration/)
  await assert.rejects(
    a.review(page, 'New worker profile', { id: 'test', provider: 'x', machine: 'x' }),
    /exists/,
  )
  const result = await a.apply(page, 'Edit worker profile', { ready: '3' })
  const patch = JSON.parse(String(a.sent('config.patch')[0].raw)).cloudWorkers.profiles.test
  assert.equal(patch.readyWorkers, 3)
  assert.equal(patch.install, 'npm')
  assert.equal('setup' in patch.settings, false)
  assert.equal('env' in patch.settings, false)
  await a.apply(result, 'Delete worker profile')
  assert.deepEqual(JSON.parse(String(a.sent('config.patch')[1].raw)), {
    cloudWorkers: { profiles: { test: null }, projectProfiles: { 'github.com/hq/bot': null } },
  })
})
test('Worker defaults normalize Git repository identity and avoid credentials, duplicate keys and traversal', async () => {
  assert.equal(repositoryKey('git@GitHub.com:HQ/Bot.git'), 'github.com/hq/bot')
  assert.equal(repositoryKey('https://GitHub.com/HQ/Team/Bot'), 'github.com/hq/team/bot')
  for (const value of [
    'https://owner:secret@host.test/a/b',
    'host.test/../a',
    'git@foo:a/b',
    'host.test/a/b?a=x',
  ])
    assert.throws(() => repositoryKey(value))
  const a = workbench(edits)
  const panel = await a.open('cloudWorkers')
  await assert.rejects(
    a.review(panel, 'Add repository default', { repository: 'git@github.com:HQ/bot.git' }),
    /exists/,
  )
  await a.apply(panel, 'Add repository default', { repository: 'https://github.com/HQ/Docs' })
  assert.deepEqual(JSON.parse(String(a.sent('config.patch')[0].raw)), {
    cloudWorkers: { projectProfiles: { 'github.com/hq/docs': 'test' } },
  })
})
test('Worker actions require a profile, admission review and current worker identity. Local, connected or attached environments are never forcibly destroyed', async () => {
  const row: Data = { id: 'demo', type: 'worker', worker: { profileId: 'mac', attachedSessionIds: [] } }
  const a = workbench({
    'environments.list': () => ({
      profiles: [{ id: 'mac' }],
      environments: [
        row,
        { id: 'host', type: 'local' },
        { id: 'paired', type: 'node' },
        { id: 'active', type: 'worker', worker: { attachedSessionIds: ['live'] } },
      ],
    }),
    'environments.destroy': () => ({}),
    'environments.prepare': () => ({}),
    'environments.create': () => ({}),
  })
  let page = await a.open('cloudWorkers')
  page = await a.apply(page, 'Create worker')
  assert.deepEqual(a.sent('environments.list')[0], envParams)
  assert.match(String(a.sent('environments.create')[0].idempotencyKey), /^[0-9a-f-]{36}$/)
  page = await a.apply(page, 'Prepare snapshot', { path: '/Projects/Library' })
  assert.deepEqual(a.sent('environments.prepare'), [{ profileId: 'mac', projectPath: '/Projects/Library' }])
  page = await a.visit(page, 'Ready pool')
  assert.equal(a.actions(page).filter((action) => action.label === 'Destroy worker').length, 1)
  row.type = 'node'
  await assert.rejects(a.apply(page, 'Destroy worker'), /changed/)
  row.type = 'worker'
  row.worker = { profileId: 'mac', attachedSessionIds: ['live'] }
  await assert.rejects(a.apply(page, 'Destroy worker'), /attached/)
  assert.equal(a.sent('environments.destroy').length, 0)
  row.worker = { profileId: 'mac' }
  await a.apply(page, 'Destroy worker')
  assert.deepEqual(a.sent('environments.destroy'), [{ environmentId: 'demo' }])
  a.state.admin = false
  assert.doesNotMatch(JSON.stringify(await a.open('cloudWorkers')), /Ready pool|Create worker/)
})
test('Crabbox recovery is explicit, and a newly held checkpoint cancels deletion', async () => {
  const image = {
    checkpointId: 'prep',
    selector: 'worker',
    held: false,
    previous: { checkpointId: 'before' },
  }
  const a = workbench({
    'crabbox.images.list': () => ({ images: [image], legacyLeases: [{ selector: 'old' }] }),
    'crabbox.images.recover': () => ({}),
    'crabbox.images.delete': () => ({}),
    'crabbox.images.rollback': () => ({}),
  })
  let view = await a.visit(await a.open('cloudWorkers'), 'Warm snapshots')
  view = await a.apply(view, 'Recover capture')
  assert.deepEqual(a.sent('crabbox.images.recover'), [{ selector: 'old', acknowledgeProviderCleanup: true }])
  view = await a.apply(view, 'Roll back')
  assert.deepEqual(a.sent('crabbox.images.rollback'), [{ checkpointId: 'before' }])
  image.held = true
  await assert.rejects(a.apply(view, 'Delete image'), /changed/)
  assert.equal(a.sent('crabbox.images.delete').length, 0)
})
