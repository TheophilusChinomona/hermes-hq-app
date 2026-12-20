import test from 'node:test'
import assert from 'node:assert/strict'
import { editParams, Profiles } from '../electron/profiles'
import { botSortTime, slug, toBot } from '../src/shared/identity'
import { rosterCopy } from '../src/shared/continuity'
import { validProfile } from '../electron/connection'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import type { CanonicalProfileRow } from '../vendor/hermes/gateway-contract.generated'

const sample: CanonicalProfileRow = {
  name: 'writer',
  path: '/workspace/profile',
  ui_meta: {
    'hermes-bots': {
      title: 'Editor',
      color: '#113355',
      shape: 'squircle',
      pinned: true,
      sectionName: 'Work',
      extra: 'preserve',
    },
    'hq-bot': { shape: 'heart', additional: 1 },
    'other-app': { private: true },
  },
  ui_meta_revisions: { 'hermes-bots': 8, 'hq-bot': 3 },
}
test('bot appearance changes preserve the other HQ settings and use per-namespace revision guards', () => {
  const input = structuredClone(sample)
  const output = editParams(input, {
    color: '#88aabb',
    shape: 'square',
    description: ' A second pair of eyes. ',
    section: 'Copy desk',
  })
  assert.deepEqual(input, sample)
  assert.deepEqual(output.ui_meta_expected_revisions, { 'hermes-bots': 8, 'hq-bot': 3 })
  assert(!Object.hasOwn(output.ui_meta!, 'other-app'))
  assert.deepEqual(output.ui_meta?.['hq-bot'], { shape: 'square', additional: 1 })
  assert.deepEqual(output.ui_meta?.['hermes-bots'], {
    title: 'Editor',
    color: '#88aabb',
    shape: 'squircle',
    pinned: true,
    sectionName: 'Copy desk',
    sectionId: 'copy-desk',
    description: 'A second pair of eyes.',
    custom: true,
    imageKind: 'shape',
    extra: 'preserve',
  })
  const rename = editParams(input, { name: 'Proofreader' })
  assert.deepEqual(Object.keys(rename.ui_meta!), ['hermes-bots'])
  assert.deepEqual(rename.ui_meta_expected_revisions, { 'hermes-bots': 8 })
  const { name, shape, pinned, section } = toBot(sample)
  assert.deepEqual(
    { name, shape, pinned, section },
    { name: 'Editor', shape: 'heart', pinned: true, section: 'Work' },
  )
})
test('recent order uses mobile creation time only until the first chat, including offline', () => {
  const created = 1_800_000_000_000
  const row = { ...sample, ui_meta: { 'hermes-bots': { created } } }
  const renamed = toBot({ ...row, ui_meta: editParams(row, { name: 'Iris' }).ui_meta })
  assert.equal(renamed.lastActive, 0)
  assert.equal(botSortTime(renamed), created)
  assert.equal(botSortTime(rosterCopy([renamed])[0]), created)
  assert.equal(botSortTime({ ...renamed, lastActive: created - 5000 }), created - 5000)
  for (const value of [undefined, '1800000000000', -1, Infinity]) {
    assert.equal(botSortTime(toBot({ ...sample, ui_meta: { 'hermes-bots': { created: value } } })), 0)
  }
})

test('the primary profile stays reachable and unsafe names never reach a subprocess', () => {
  const row = { ...sample, name: 'default' }
  const edited = editParams(row, { pinned: false, hidden: true })
  const b = toBot({ ...row, ui_meta: edited.ui_meta })
  assert(b.pinned && !b.hidden)
  assert.equal(slug('Résumé research ☀️'), 'resume-research')
  for (const name of ['', '../bad', '--profile', 'a/b', 'a::b', 'a\r\nb', '@unsafe', 'x'.repeat(129)])
    assert(!validProfile(name))
  assert(validProfile('research-1'))
  assert.throws(() => editParams(row, { name: '  ' }))
  assert.throws(() => editParams(row, { shape: 'no shape' }))
  assert.throws(() => editParams(row, { color: 'red; color: white' }))
})
test('a revision conflict re-reads the latest HQ metadata and retries exactly once', async () => {
  let edits = 0
  const row = structuredClone(sample)
  const client = {
    request: async (method: string, params: Record<string, any>) => {
      if (method === 'profiles.list') return { profiles: [structuredClone(row)] }
      assert.equal(method, 'profiles.configure')
      ++edits
      if (edits === 1) {
        row.ui_meta!['hermes-bots'] = { ...row.ui_meta!['hermes-bots']!, title: 'Changed elsewhere' }
        row.ui_meta_revisions!['hermes-bots']++
        return { applied: { ui_meta_conflicts: { 'hermes-bots': 9 } } }
      }
      assert.equal(params.ui_meta_expected_revisions['hermes-bots'], 9)
      assert.equal(params.ui_meta['hermes-bots'].title, 'Changed elsewhere')
      return { ok: true, applied: { ui_meta: true } }
    },
  } as unknown as GatewayClient
  const updated = await new Profiles(() => client).edit({ profile: 'writer', changes: { pinned: false } })
  assert.equal(edits, 2)
  assert.equal(updated.name, 'Changed elsewhere')
  assert(!updated.pinned)
})
test('profile creation shares Hermes sign-in without duplicating messaging channels or shell aliases', async () => {
  const profiles: CanonicalProfileRow[] = []
  const client = {
    request: async (method: string, p: Record<string, unknown>) => {
      if (method === 'profiles.list') return { profiles }
      if (method === 'profiles.create') {
        assert.deepEqual(p, {
          name: 'writer',
          description: 'Notes',
          no_alias: true,
          clone_channels: false,
          share_auth: true,
        })
        profiles.push(sample)
        return { ok: true, name: 'writer' }
      }
      if (method === 'profiles.configure') return { ok: true, applied: { ui_meta: true, description: true } }
      throw Error('Unexpected RPC')
    },
  } as unknown as GatewayClient
  const manager = new Profiles(() => client)
  const args = { id: 'writer', color: '#112233', shape: 'sun', name: 'Writer', description: 'Notes' }
  const start = Date.now()
  const bot = await manager.create(args)
  assert.ok(bot.createdAt && bot.createdAt >= start && bot.createdAt <= Date.now())
  assert.equal(bot.lastActive, 0)
  assert.equal(bot.shape, 'sun')
  await assert.rejects(manager.create(args), /unique profile/)
})

test('writing instructions requires the reviewed Bot, gateway and profile path even for identical text', async () => {
  for (const change of ['name', 'client', 'path', 'removed', 'soul', 'none']) {
    const writes: unknown[] = []
    const request = async (method: string, params: unknown) => {
      if (method === 'profiles.describe') {
        if (change === 'client') client = { request } as unknown as GatewayClient
        if (change === 'path') profiles.rows.set(sample.name, { ...sample, path: '/other/writer' })
        if (change === 'removed') profiles.rows.delete(sample.name)
        return { name: change === 'name' ? 'someone' : sample.name, soul: change === 'soul' ? 'new' : 'same' }
      }
      assert.equal(method, 'profiles.configure')
      writes.push(params)
      return { ok: true, applied: { soul: true } }
    }
    let client = { request } as unknown as GatewayClient
    const profiles = new Profiles(() => client)
    profiles.rows.set(sample.name, sample)
    const saving = profiles.configure({ profile: sample.name, changes: { soul: 'edited' }, expectedSoul: 'same' })
    if (change === 'none') await saving
    else await assert.rejects(saving, /changed/)
    assert.equal(writes.length, change === 'none' ? 1 : 0, change)
  }
})
