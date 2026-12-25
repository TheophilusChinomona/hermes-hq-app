import { SectionMemory } from '../electron/sectionMemory'
import test from 'node:test'
import assert from 'node:assert/strict'
import { editParams, Profiles } from '../electron/profiles'
import { botSortTime, slug, toBot } from '../src/shared/identity'
import { rosterCopy } from '../src/shared/continuity'
import { validProfile } from '../electron/connection'
import type { BotEdit } from '../src/shared/types'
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
test('a section is joined by its own id, and Unassigned is no section at all', async () => {
  const cleared = editParams(structuredClone(sample), { section: 'Unassigned' }).ui_meta?.['hermes-bots'] as Record<string, unknown>
  assert.equal(cleared.sectionName, null)
  assert.equal(cleared.sectionId, null)
  assert.equal(cleared.extra, 'preserve')
  const joined = editParams(structuredClone(sample), { section: 'Studio' }, undefined, 'section-7').ui_meta?.['hermes-bots'] as Record<string, unknown>
  assert.equal(joined.sectionId, 'section-7')

  const studio = { name: 'ivy', path: '/ivy', ui_meta: { 'hermes-bots': { sectionName: 'Studio', sectionId: 'phone-made-id' } }, ui_meta_revisions: { 'hermes-bots': 1 } }
  let wrote: CanonicalProfileRow['ui_meta']
  const profiles = new Profiles(() => ({
    request: async (method: string, params: { ui_meta?: CanonicalProfileRow['ui_meta'] }) => {
      if (method !== 'profiles.configure') return { profiles: [structuredClone(sample), studio] }
      wrote = params.ui_meta
      return { ok: true, applied: { ui_meta: true } }
    },
  }) as unknown as GatewayClient)
  await profiles.edit({ profile: 'writer', changes: { section: 'Studio' } })
  assert.equal((wrote?.['hermes-bots'] as Record<string, unknown>).sectionId, 'phone-made-id')

  // Renamed on another device: the id moves on with the new name, and the old name starts a section of its own.
  studio.ui_meta['hermes-bots'].sectionName = 'Den'
  await profiles.list()
  await profiles.edit({ profile: 'writer', changes: { section: 'Studio' } })
  assert.notEqual((wrote?.['hermes-bots'] as Record<string, unknown>).sectionId, 'phone-made-id')
  await profiles.edit({ profile: 'writer', changes: { section: 'Den' } })
  assert.equal((wrote?.['hermes-bots'] as Record<string, unknown>).sectionId, 'phone-made-id')
})
test('renaming a section keeps its id, and an old id is never given to a second section', async () => {
  const meta = (id: string, sectionName: string, more: object = {}) => ({ sectionName, sectionId: id, ...more }) as Record<string, unknown>
  const rows = ['ivy', 'wren', 'juno'].map((name) => ({ name, path: '/' + name, ui_meta: { 'hermes-bots': meta('work', 'Work') }, ui_meta_revisions: { 'hermes-bots': 1 } }))
  const profiles = new Profiles(() => ({
    request: async (method: string, params: { name: string; ui_meta?: Record<string, Record<string, unknown>> }) => {
      if (method !== 'profiles.configure') return { profiles: structuredClone(rows) }
      rows.find((row) => row.name === params.name)!.ui_meta['hermes-bots'] = params.ui_meta!['hermes-bots']
      return { ok: true, applied: { ui_meta: true } }
    },
  }) as unknown as GatewayClient)
  const filed = (index: number) => { const { sectionId, sectionName } = rows[index].ui_meta['hermes-bots']; return [sectionId, sectionName] }
  await profiles.edit({ profile: 'ivy', changes: { section: 'Studio', sectionFrom: 'Work' } })
  await profiles.edit({ profile: 'wren', changes: { section: 'Studio', sectionFrom: 'Work' } })
  assert.deepEqual([filed(0), filed(1)], [['work', 'Studio'], ['work', 'Studio']])
  // Another device filed this one elsewhere first.
  rows[2].ui_meta['hermes-bots'] = meta('sec-1', 'Den')
  assert.equal((await profiles.edit({ profile: 'juno', changes: { section: 'Studio', sectionFrom: 'Work' } })).section, 'Den')
  // "Work" would make the id the renamed section still holds.
  await profiles.edit({ profile: 'juno', changes: { section: 'Work' } })
  assert.match(String(filed(2)[0]), /^sec-/)
  assert.equal(filed(2)[1], 'Work')
})
test('a pinned Bot that the iPhone filed under Pinned stays there, and unpins into the section picked here', () => {
  const pinned = { ...structuredClone(sample), ui_meta: { 'hermes-bots': { pinned: true, sectionId: 'hermes-hq-pinned', sectionName: 'Pinned', pinnedFrom: { id: 'work', name: 'Work' }, extra: 1 } } }
  assert.equal(toBot(pinned).section, 'Work')
  const edit = (changes: BotEdit, id?: string) => editParams(structuredClone(pinned), changes, undefined, id).ui_meta?.['hermes-bots']
  assert.deepEqual(edit({ section: 'Studio' }, 'sec-9'), { ...pinned.ui_meta['hermes-bots'], pinnedFrom: { id: 'sec-9', name: 'Studio' } })
  assert.deepEqual(edit({ section: 'Unassigned' }), { ...pinned.ui_meta['hermes-bots'], pinnedFrom: null })
  assert.deepEqual(edit({ section: 'Office', sectionFrom: 'Work' }), { ...pinned.ui_meta['hermes-bots'], pinnedFrom: { id: 'work', name: 'Office' } })
  assert.deepEqual(edit({ pinned: false }), { pinned: false, sectionId: 'work', sectionName: 'Work', pinnedFrom: false, extra: 1 })
  assert.deepEqual(edit({ pinned: false, section: 'Studio' }, 'sec-9'), { pinned: false, sectionId: 'sec-9', sectionName: 'Studio', pinnedFrom: false, extra: 1 })
  // Filed under Pinned by hand, it counts as pinned, so moving it keeps the pin.
  const byHand = { ...structuredClone(sample), ui_meta: { 'hermes-bots': { sectionId: 'hermes-hq-pinned', sectionName: 'Pinned' } } }
  assert.deepEqual(editParams(byHand, { section: 'Studio' }, undefined, 'sec-9').ui_meta?.['hermes-bots'],
    { pinned: true, sectionId: 'hermes-hq-pinned', sectionName: 'Pinned', pinnedFrom: { id: 'sec-9', name: 'Studio' } })
  const loose = structuredClone(pinned)
  Object.assign(loose.ui_meta['hermes-bots'], { pinnedFrom: null })
  assert.equal(toBot(loose).section, 'Unassigned')
  assert.deepEqual(editParams(loose, { pinned: false }).ui_meta?.['hermes-bots'], { pinned: false, sectionId: null, sectionName: null, pinnedFrom: false, extra: 1 })
})
test('a pinned Bot follows a section the iPhone renamed', async () => {
  const pinned = { name: 'ivy', path: '/ivy', ui_meta: { 'hermes-bots': { pinned: true, sectionId: 'hermes-hq-pinned', sectionName: 'Pinned', pinnedFrom: { id: 'sec-1', name: 'Old' } } }, ui_meta_revisions: { 'hermes-bots': 1 } }
  const member = { name: 'wren', path: '/wren', ui_meta: { 'hermes-bots': { sectionId: 'sec-1', sectionName: 'New' } }, ui_meta_revisions: { 'hermes-bots': 1 } }
  let wrote: Record<string, unknown> | undefined
  const profiles = new Profiles(() => ({
    request: async (method: string, params: { ui_meta?: Record<string, Record<string, unknown>> }) => {
      if (method !== 'profiles.configure') return { profiles: structuredClone([pinned, member]) }
      wrote = params.ui_meta?.['hermes-bots']
      return { ok: true, applied: { ui_meta: true } }
    },
  }) as unknown as GatewayClient)
  assert.equal((await profiles.list()).find((bot) => bot.id === 'ivy')?.section, 'New')
  await profiles.edit({ profile: 'ivy', changes: { pinned: false } })
  assert.deepEqual(wrote, { pinned: false, sectionId: 'sec-1', sectionName: 'New', pinnedFrom: false })
})
test('a section the iPhone deleted no longer names a pinned Bot’s way home', async () => {
  const bot = (name: string, meta: Record<string, unknown>) => ({ name, path: '/' + name, ui_meta: { 'hermes-bots': meta } as Record<string, Record<string, unknown>>, ui_meta_revisions: { 'hermes-bots': 1 } })
  const away = (id: string, name: string) => ({ pinned: true, sectionId: 'hermes-hq-pinned', sectionName: 'Pinned', pinnedFrom: { id, name } })
  const rows = [bot('ivy', away('sec-1', 'Studio')), bot('wren', { sectionId: 'sec-1', sectionName: 'Studio' }), bot('juno', { sectionId: 'sec-1', sectionName: 'Studio' }),
    bot('otto', { sectionId: 'sec-2', sectionName: 'Den' })]
  let file: { members: Record<string, string[]>; gone: string[] } | undefined
  const start = () => {
    const profiles = new Profiles(() => ({
      request: async (method: string, params: { name: string; ui_meta?: Record<string, Record<string, unknown>> }) => {
        if (method !== 'profiles.configure') return { profiles: structuredClone(rows) }
        rows.find((row) => row.name === params.name)!.ui_meta['hermes-bots'] = params.ui_meta!['hermes-bots']
        return { ok: true, applied: { ui_meta: true } }
      },
    }) as unknown as GatewayClient)
    profiles.sections = new SectionMemory({ read: () => file, save: (next) => { file = structuredClone(next) } })
    return profiles
  }
  const home = async (profiles: Profiles, id = 'ivy') => (await profiles.list()).find((b) => b.id === id)?.section
  const filed = (name: string, meta: Record<string, unknown>) => { rows.find((row) => row.name === name)!.ui_meta['hermes-bots'] = meta }
  assert.equal(await home(start()), 'Studio')
  // Pinning the only Bot of a section empties it without deleting it.
  filed('otto', away('sec-2', 'Den'))
  assert.equal(await home(start(), 'otto'), 'Den')
  // Its Bots are cleared one at a time, here partly while HQ is closed.
  filed('wren', { sectionId: null, sectionName: null })
  assert.equal(await home(start()), 'Studio')
  filed('juno', { sectionId: null, sectionName: null })
  const profiles = start()
  assert.equal(await home(profiles), 'Unassigned')
  assert.equal(await home(profiles, 'otto'), 'Den')
  // Undo on the iPhone brings it back.
  filed('juno', { sectionId: 'sec-1', sectionName: 'Studio' })
  assert.equal(await home(profiles), 'Studio')
  filed('juno', { sectionId: null, sectionName: null })
  assert.equal(await home(profiles), 'Unassigned')
  await profiles.edit({ profile: 'ivy', changes: { pinned: false } })
  assert.deepEqual(rows[0].ui_meta['hermes-bots'], { pinned: false, sectionId: null, sectionName: null, pinnedFrom: false })
  // Moving the last Bot out on this Mac leaves its section alone.
  filed('ivy', away('sec-3', 'Loft'))
  filed('wren', { sectionId: 'sec-3', sectionName: 'Loft' })
  assert.equal(await home(profiles), 'Loft')
  await profiles.edit({ profile: 'wren', changes: { section: 'Unassigned' } })
  assert.equal(await home(profiles, 'wren'), 'Unassigned')
  assert.equal(await home(profiles), 'Loft')
  assert.equal(await home(start()), 'Loft')
  // Filing a pinned Bot there again makes the section again.
  filed('ivy', away('sec-1', 'Studio'))
  await profiles.edit({ profile: 'ivy', changes: { section: 'Studio' } })
  assert.equal(await home(profiles), 'Studio')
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

test('the primary profile can be unpinned and hidden like the others, and unsafe names never reach a subprocess', () => {
  const row = { ...sample, name: 'default' }
  const edited = editParams(row, { pinned: false, hidden: true })
  const b = toBot({ ...row, ui_meta: edited.ui_meta })
  assert(!b.pinned && b.hidden && b.primary)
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
