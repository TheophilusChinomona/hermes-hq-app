import test from 'node:test'
import assert from 'node:assert/strict'
import { itemMetadata, vaultManager } from '../electron/vault'
import { OnePasswordManager } from '../electron/onePassword'
import { record } from '../src/shared/identity'
import { allowsRead } from '../src/shared/readOnly'
import { websiteOrigin } from '../src/shared/vault'
import type { HttpRequest } from '../electron/gatewayHttp'
const profile = 'jasper'
const login = {
  kind: 'login',
  label: 'Orchard',
  origin: 'https://garden.example.test',
  secret: { identifier_type: 'username', identifier: 'tester', password: 'fixture-private' },
} as const
function setup() {
  const items: Record<string, unknown>[] = []
  const source = { name: 'bitwarden', installed: true, enabled: true, needs_unlock: true, unlocked: false }
  const writes: Record<string, unknown>[] = []
  let changes = 0
  const vault = vaultManager(
    async (bot, method, q) => {
      assert.equal(bot, profile)
      assert.equal(q.profile, profile)
      if (method === 'vault.list') return { items }
      if (method === 'vault.sources') return { sources: [source] }
      writes.push(q)
      if (method === 'vault.source.set') {
        source.enabled = !!q.enabled
        return source
      }
      if (method === 'vault.unlock') {
        source.unlocked = true
        return source
      }
      if (method === 'vault.lock') {
        source.unlocked = false
        return { locked: true }
      }
      if (method === 'vault.remove') {
        items.pop()
        return { removed: true }
      }
      if (method === 'vault.add') {
        if (q.label === 'Fault') throw Error(String(record(q.secret).password))
        items.push({
          ...q,
          id: 'demo',
          backend: 'local',
          password: 'private-secret',
          identifier: record(q.secret).identifier,
        })
        return { id: 'demo' }
      }
      if (method === 'vault.update') {
        if (q.expected_revision !== items[0].revision)
          throw Object.assign(Error('private-conflict'), { code: 5195 })
        Object.assign(items[0], q)
        return { id: 'demo' }
      }
      throw Error('Unexpected')
    },
    () => profile,
    () => changes++,
  )
  return { vault, items, writes, source, changes: () => changes }
}
test('website scope is canonical and exact, including port, and item secrets never come back', async () => {
  for (const url of [
    'https://*.example.test',
    'file:///tmp',
    'https://a:b@example.test',
    'https://example.test/?token=value',
    'https://demo.test/path',
    'http://example.test',
    'https://example.test#x',
    'https://user@example.test',
    'not-a-site',
  ])
    assert.equal(websiteOrigin(url), undefined)
  assert.equal(websiteOrigin('https://ExAmPle.Test:8443/'), 'https://example.test:8443')
  const { vault, writes, items, changes } = setup()
  const { revision } = await vault({ profile })
  const add = { action: 'add', revision, record: login } as const
  for (const value of [
    { ...login, secret: { password: 'hidden' } },
    { ...login, origin: 'https://*.example' },
    { ...login, secret: { ...login.secret, other: 'no' } },
  ])
    await assert.rejects(vault({ profile, edit: { ...add, record: value } }))
  const next = await vault({ profile, edit: add })
  assert.doesNotMatch(JSON.stringify(next), /private|secret/)
  assert.deepEqual(writes[0].secret, login.secret)
  const edit = {
    action: 'update',
    id: 'demo',
    record: { ...login, label: 'New label', secret: {} },
    revision: next.revision,
  } as const
  await assert.rejects(
    vault({ profile, edit: { ...edit, record: { ...edit.record, origin: 'https://different.test' } } }),
  )
  const after = await vault({ profile, edit })
  assert.equal('expected_revision' in writes[1], false)
  assert.equal(writes[1].secret, undefined)
  assert.equal(after.items[0].label, 'New label')
  items[0].backend = 'other'
  await assert.rejects(vault({ profile, edit: { action: 'remove', id: 'demo', revision: after.revision } }))
  await assert.rejects(
    vault({ profile, edit: { action: 'remove', id: 'demo', revision: (await vault({ profile })).revision } }),
  )
  items[0].backend = 'local'
  assert.equal(
    (await vault({ profile, edit: { action: 'remove', id: 'demo', revision: after.revision } })).items.length,
    0,
  )
  assert.equal(changes(), 3)
  await assert.rejects(
    vault({ profile, edit: { ...add, record: { ...login, label: 'Fault' } } }),
    (e) => !/fixture-private/.test(String(e)),
  )
  assert.equal(
    itemMetadata([
      { ...login, id: 'id', backend: 'local', allowed_origins: ['https://example.test', 'https://*.test'] },
    ])[0].allowed_origins?.length,
    1,
  )
  assert.equal(allowsRead('vault', { profile, edit }), false)
})
test('vault edits bind the gateway revision even when a password change leaves the label unchanged', async () => {
  const { items, writes, vault } = setup()
  items.push({ ...login, backend: 'local', id: 'demo', revision: 0 })
  const { revision } = await vault({ profile })
  const edit = {
    action: 'update',
    id: 'demo',
    record: { ...login, label: 'Updated', secret: {} },
    revision,
  } as const
  const next = await vault({ profile, edit })
  assert.equal(writes[0].expected_revision, 0)
  items[0].revision = 1
  await assert.rejects(vault({ profile, edit: { ...edit, revision: next.revision } }), /vault changed/)
  assert.equal(writes.length, 1)
  const current = await vault({ profile })
  await vault({ profile, edit: { ...edit, revision: current.revision } })
  assert.equal(writes[1].expected_revision, 1)
})

test('a concurrent gateway refusal is safe to show and never retried without the revision', async () => {
  const calls: unknown[] = []
  const vault = vaultManager(
    async (_, method, params) => {
      if (method === 'vault.sources') return { sources: [] }
      if (method === 'vault.list') return { items: [{ ...login, backend: 'local', id: 'demo', revision: 2 }] }
      calls.push(params.expected_revision)
      throw Object.assign(Error('private-conflict'), { code: 5195 })
    },
    () => profile,
    () => assert.fail('unconfirmed edit'),
  )
  const { revision } = await vault({ profile })
  await assert.rejects(vault({ profile, edit: { action: 'update', id: 'demo', record: login, revision } }), {
    message: 'The vault changed. Refresh and review the item again.',
  })
  assert.deepEqual(calls, [2])
})

test('locking and disabling immediately filter a source even if the gateway returns stale logins', async () => {
  const { items, source, vault } = setup()
  items.push({ ...login, id: 'other', backend: source.name })
  const name = source.name
  const first = await vault({ profile })
  assert.equal(first.items.length, 0)
  const open = await vault({
    profile,
    edit: { action: 'unlock', name, password: 'test', revision: first.revision },
  })
  assert.equal(open.items.length, 1)
  const locked = await vault({ profile, edit: { action: 'lock', name, revision: open.revision } })
  assert.equal(locked.items.length, 0)
  const off = await vault({ profile, edit: { action: 'disable', name, revision: locked.revision } })
  assert.equal(off.sources[0].enabled, false)
  await assert.rejects(
    vault({ profile, edit: { action: 'unlock', name, password: 'test', revision: off.revision } }),
  )
  await assert.rejects(vault({ profile, edit: { action: 'enable', name: 'local', revision: off.revision } }))
})
test('1Password requests are reviewed against current vaults, device approval and gateway owner', async () => {
  const path = '/api/plugins/hermes-hq-push/vault/onepassword'
  const writes: HttpRequest[] = []
  let owner = 'Studio',
    allow = false,
    changed = 0,
    connected = false
  const vaults = [{ name: 'Team', id: 'v1', items: 5 }]
  const manager = new OnePasswordManager(
    async (q) => {
      assert.equal(q.profile, profile)
      if (q.path === path) {
        if (q.method === 'DELETE') connected = false
        return {
          ok: true,
          supported: true,
          connected,
          ours: connected,
          password: true,
          bots: 2,
          token: 'never-show',
        }
      }
      if (q.path === path + '/allow') return { job: 'private-job', state: 'waiting' }
      assert.equal(q.path, path + '/allow/private-job')
      if (q.method === 'POST') {
        writes.push(q)
        connected = true
        return { job: 'private-job', state: 'done', saved: 2, token: 'never-show' }
      }
      return { job: 'private-job', state: 'choose', vaults, private: { logins: 42 } }
    },
    () => owner,
    async () => {
      if (!allow) throw Error('Declined')
    },
    () => changed++,
  )
  const status = async () => (await manager.run({ action: 'status', profile })).status!
  const initial = await status()
  const entry = await manager.run({ profile, action: 'start', revision: initial.revision })
  const ticket = entry.job!.ticket
  assert.doesNotMatch(JSON.stringify([initial, entry]), /private-job|never-show/)
  await assert.rejects(manager.run({ action: 'poll', profile: 'other', ticket }))
  const pick = await manager.run({ action: 'poll', profile, ticket })
  const save = {
    action: 'select',
    profile,
    ticket,
    vaults: ['v1'],
    create: false,
    movePrivate: false,
    revision: pick.job!.revision,
  } as const
  const enter = { ...save, vaults: ['v1'] }
  await assert.rejects(manager.run(enter), /Declined/)
  allow = true
  await assert.rejects(manager.run({ ...enter, vaults: ['v2'] }))
  owner = 'elsewhere'
  await assert.rejects(manager.run(enter), /changed/)
  owner = 'Studio'
  vaults[0].name = 'New vault'
  await assert.rejects(manager.run(enter), /changed/)
  assert.equal(writes.length, 0)
  const fresh = (await manager.run({ profile, ticket, action: 'poll' })).job!
  const done = await manager.run({ ...enter, revision: fresh.revision })
  assert.doesNotMatch(JSON.stringify(done), /private-job|never-show/)
  assert.deepEqual(writes[0].body, { vaults: ['v1'], create: false })
  assert.equal(changed, 1)
  await assert.rejects(manager.run(enter))
  const after = await manager.run({ profile, action: 'disconnect', revision: (await status()).revision })
  assert.equal(after.status?.connected, false)
  assert.equal(changed, 2)
  assert.equal(allowsRead('onePassword', enter), false)
})

test('a reviewed grant completes one matching unlock request, never a different login or chat', async () => {
  const manager = new OnePasswordManager(
    async (q) => {
      if (q.path.endsWith('/onepassword')) return { supported: true }
      if (q.path.endsWith('/allow')) return { job: 'grant', state: 'waiting' }
      return q.method === 'POST'
        ? { job: 'grant', state: 'done', saved: 1 }
        : { job: 'grant', state: 'choose', vaults: [{ id: 'v', name: 'Work' }] }
    },
    () => 'account',
    async () => {},
    () => {},
  )
  const revision = (await manager.run({ profile, action: 'status' })).status!.revision
  const ticket = (await manager.run({ profile, action: 'start', frame: 'current', revision })).job!.ticket
  assert.throws(() => manager.consume(ticket, profile, { frame: 'current' }))
  const pick = (await manager.run({ profile, action: 'poll', ticket })).job!
  await manager.run({
    profile,
    ticket,
    action: 'select',
    revision: pick.revision,
    vaults: ['v'],
    create: false,
    movePrivate: false,
  })
  assert.throws(() => manager.consume(ticket, profile, { frame: 'other' }))
  assert.throws(() => manager.consume(ticket, profile, { frame: 'current', origin: 'https://example.org' }))
  assert.equal(manager.consume(ticket, profile, { frame: 'current' }), '\x1dhermes-hq:allowed-in-1password')
  assert.throws(() => manager.consume(ticket, profile, { frame: 'current' }))
})

test('moving a reviewed login authorizes the sentinel only at the selected origin', async () => {
  const manager = new OnePasswordManager(
    async (q) => {
      if (q.path.endsWith('/onepassword'))
        return { supported: true, connected: true, password: true, move: true }
      if (q.path.endsWith('/move')) return { job: 'm', state: 'waiting' }
      return q.method === 'POST'
        ? { job: 'm', state: 'done', moved_to: 'Bots' }
        : { job: 'm', state: 'found', site: 'shop.example', matches: [{ id: 'item', title: 'Shop', vault: 'Private' }] }
    },
    () => 'account',
    async () => {},
    () => {},
  )
  const revision = (await manager.run({ profile, action: 'status' })).status!.revision
  const origin = 'https://shop.example'
  const ticket = (
    await manager.run({ profile, action: 'find', frame: 'current', revision, origin, password: 'example' })
  ).job!.ticket
  const found = (await manager.run({ profile, action: 'poll', ticket })).job!
  await manager.run({ profile, ticket, action: 'move', revision: found.revision, item: 'item' })
  assert.throws(() =>
    manager.consume(ticket, profile, { frame: 'current', origin: 'https://elsewhere.example' }),
  )
  assert.deepEqual(JSON.parse(manager.consume(ticket, profile, { frame: 'current', origin })), {
    identifier: '\x1dhermes-hq:moved',
    password: 'moved',
  })
})
