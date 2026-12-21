import assert from 'node:assert/strict'
import test from 'node:test'
import { Profiles } from '../electron/profiles'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { renamePreferences, prepareTextDrafts } from '../src/shared/profileRename'
import type { Preferences } from '../src/store'

const studio = {
  name: 'studio',
  display_name: 'Studio',
  path: '/bots/studio',
  canonical_session: { id: 'session-id' },
  ui_meta_revisions: { 'hermes-bots': 7 },
}
const primary = { name: 'default', display_name: 'Hermes', is_default: true }
const moved = { ...studio, name: 'design', path: '/bots/design' }
const question = { profile: 'studio', displayName: 'Studio', confirmation: 'studio', next: 'design' }

test('handle change validates a fresh profile, the exact PATCH and the session before accepting a receipt', async () => {
  let rows: object[] = [primary, studio]
  let pending = 0
  const profiles = new Profiles(
    () => ({ request: async () => ({ profiles: rows }) }) as unknown as GatewayClient,
    async () => {
      if (pending && --pending === 0) rows = [primary, moved]
    },
  )
  await profiles.list()
  for (const invalid of [
    { next: 'default' },
    { next: '../work' },
    { next: 'studio' },
    { confirmation: 'Studio' },
    { displayName: 'Other' },
    { profile: 'default', confirmation: 'default', displayName: 'Hermes' },
  ])
    await assert.rejects(
      profiles.changeHandle({ ...question, ...invalid }, async () => assert.fail('Unexpected write')),
      /handle|available|Start with a letter or number/,
    )
  for (const other of [
    [primary],
    [primary, studio, moved],
    [primary, { ...studio, path: '/elsewhere' }],
    [primary, { ...studio, canonical_session: { running: true } }],
  ]) {
    rows = other
    await assert.rejects(
      profiles.changeHandle(question, async () => assert.fail('Unexpected write')),
      /handle|available|changed|running/,
    )
  }
  for (const after of [
    [primary],
    [primary, studio, moved],
    [primary, { ...moved, canonical_session: { id: 'different' } }],
    [primary, { ...moved, path: '/replacement' }],
  ]) {
    rows = [primary, studio]
    await assert.rejects(
      profiles.changeHandle(question, async () => {
        rows = after
        return { ok: true, name: 'design', path: moved.path }
      }),
      /confirm/,
    )
  }
  rows = [primary, studio]
  for (const receipt of [{ ok: false, name: 'design' }, { ok: true, name: 'other' }, { name: 'design' }, {}])
    await assert.rejects(
      profiles.changeHandle(question, async () => receipt),
      /confirm/,
    )
  let writes = 0
  const result = await profiles.changeHandle(question, async (request) => {
    writes++
    assert.deepEqual(request, {
      profile: 'studio',
      path: '/api/profiles/studio',
      method: 'PATCH',
      timeout: 60000,
      purpose: 'native-profile-registry',
      body: { new_name: 'design' },
    })
    pending = 3
    rows = [primary, studio, moved]
    return { ok: true, name: 'design', path: '/bots/design' }
  })
  assert.equal(writes, 1)
  assert.equal(pending, 0)
  assert.equal(result.id, 'design')
  assert.equal(result.session, 'session-id')
})

test('handle confirmation covers a whole registry rescan without repeating a rename', async () => {
  let writes = 0
  let elapsed = 0
  const unpublished = { ...moved, canonical_session: undefined }
  function roster() {
    if (!writes) return [primary, studio]
    if (elapsed < 30000) return [primary, studio, unpublished]
    if (elapsed < 34000) return [primary, unpublished]
    return [primary, moved]
  }
  const profiles = new Profiles(
    () => ({ request: async () => ({ profiles: roster() }) }) as unknown as GatewayClient,
    async (ms) => {
      elapsed += ms
    },
  )
  await profiles.list()
  const result = await profiles.changeHandle(question, async () => {
    writes++
    return { ok: true, name: moved.name, path: moved.path }
  })
  assert.equal(writes, 1)
  assert(elapsed >= 34000 && elapsed < 40000)
  assert.equal(result.session, studio.canonical_session.id)
})

test('rename settings preserve order and scope without rewriting another gateway, a user command or a similarly named Bot', () => {
  const prefs = {
    last: 'studio',
    pinned: ['other', 'studio'],
    rowOrder: ['studio', 'studio-2'],
    muted: ['studio'],
    unread: [],
    seen: { studio: 5 },
    readMarks: {},
    muteUntil: {},
    inboxAlerts: {},
    voices: {},
    botChats: { studio: 'all' },
    favorites: { 'studio::sid': [{ text: 'studio' }] },
    replyLinks: { '["studio","sid","123"]': { sid: 'reply' } },
    hiddenArtifacts: ['["studio","path/studio"]'],
    mainBots: { local: 'studio', elsewhere: 'studio' },
    newChatKey: { mode: 'session', profile: 'studio' },
    quickBoard: {
      pages: [],
      tiles: [
        { bot: 'studio', command: 'studio' },
        { bot: 'studio', gatewayId: 'elsewhere' },
        { steps: [{ bot: 'studio', job: 'daily' }] },
      ],
    },
  } as unknown as Preferences
  const next = renamePreferences(prefs, 'studio', 'design')
  assert.deepEqual(next.mainBots, { local: 'design', elsewhere: 'studio' })
  assert.deepEqual(next.pinned, ['other', 'design'])
  assert.deepEqual(next.rowOrder, ['design', 'studio-2'])
  assert.deepEqual(next.favorites, { 'design::sid': [{ text: 'studio' }] })
  assert.deepEqual(next.replyLinks, { '["design","sid","123"]': { sid: 'reply' } })
  assert.deepEqual(next.quickBoard.tiles, [
    { bot: 'design', command: 'studio' },
    { bot: 'studio', gatewayId: 'elsewhere' },
    { steps: [{ bot: 'design', job: 'daily' }] },
  ])
  assert.deepEqual(next.hiddenArtifacts, ['["design","path/studio"]'])
  assert.equal(prefs.last, 'studio')
  assert.throws(
    () => renamePreferences({ ...prefs, seen: { studio: 5, design: 2 } }, 'studio', 'design'),
    /local settings/,
  )
})

test('rename carries chats under the Bot, threads and project choices without touching another Bot', () => {
  const order = (bot: string, id: string) => bot + '\u001f' + id
  const prefs = {
    last: 'studio', pinned: [], rowOrder: [], muted: [], unread: [], seen: {}, readMarks: {}, muteUntil: {},
    inboxAlerts: {}, voices: {}, botChats: {}, favorites: {}, replyLinks: {}, hiddenArtifacts: [],
    quickBoard: { pages: [], tiles: [] },
    sessionPrefs: {
      botChatShortcuts: [{ profile: 'studio', id: 'a' }, { profile: 'studio-2', id: 'b' }],
      botThreads: [{ profile: 'studio', storedId: 'c', parentId: 'a', startedAt: 4 }],
      projectBots: { '/Book': 'studio', '/Other': 'ask', 'id:studio/p1': 'studio', '/Third': 'studio-2' },
      projectPins: { '/Book': [order('studio', 'a'), order('studio-2', 'a')] },
      projectNotify: { 'id:studio/p1': 'mute', 'id:studio-2/p1': 'all', 'id:design/p1': 'stale' },
      projectLooks: { '/studio': { color: 2 } },
      chatOrder: [order('studio-2', 'x'), order('studio', 'a')],
      favoriteProjects: ['id:studio/p1', '/studio'],
      colors: { a: 3 },
      groupBy: 'project',
    },
    projectMembership: { '["studio","a"]': '/Book', '["studio","b"]': 'id:studio/p1', '["studio-2","a"]': '/Book' },
    projectRoots: { 'id:studio/p1': 'id:studio/p1', 'id:studio/p2': '/Book' },
    projectDone: { '["/Book","studio","a"]': true, '["id:studio/p1","studio","b"]': true, '["/Book","studio-2","a"]': true },
  } as unknown as Preferences
  const before = structuredClone(prefs)
  const next = renamePreferences(prefs, 'studio', 'design')
  assert.deepEqual(next.sessionPrefs, {
    botChatShortcuts: [{ profile: 'design', id: 'a' }, { profile: 'studio-2', id: 'b' }],
    botThreads: [{ profile: 'design', storedId: 'c', parentId: 'a', startedAt: 4 }],
    projectBots: { '/Book': 'design', '/Other': 'ask', 'id:design/p1': 'design', '/Third': 'studio-2' },
    projectPins: { '/Book': [order('design', 'a'), order('studio-2', 'a')] },
    projectNotify: { 'id:design/p1': 'mute', 'id:studio-2/p1': 'all' },
    projectLooks: { '/studio': { color: 2 } },
    chatOrder: [order('studio-2', 'x'), order('design', 'a')],
    favoriteProjects: ['id:design/p1', '/studio'],
    colors: { a: 3 },
    groupBy: 'project',
  })
  assert.deepEqual(next.projectMembership, {
    '["design","a"]': '/Book', '["design","b"]': 'id:design/p1', '["studio-2","a"]': '/Book' })
  assert.deepEqual(next.projectRoots, { 'id:design/p1': 'id:design/p1', 'id:design/p2': '/Book' })
  assert.deepEqual(next.projectDone, {
    '["/Book","design","a"]': true, '["id:design/p1","design","b"]': true, '["/Book","studio-2","a"]': true })
  assert.deepEqual(prefs, before)
})

test('text draft transfer refuses collisions and keeps every original when local storage fills up', () => {
  const data: Record<string, string> = {
    'hq.draft:studio::': '"Main"',
    'hq.draft:studio::session': '"History"',
    'hq.draft:studio-2::': '"Another"',
    'hq.session-index.studio': '{"a":{"pinned":true}}',
  }
  let full = true
  const storage = Object.assign(data, {
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      if (full && key.endsWith('session')) throw Error('Storage full')
      data[key] = value
    },
    removeItem: (key: string) => {
      delete data[key]
    },
  }) as unknown as Storage
  const transfer = prepareTextDrafts(storage, 'studio', 'design')
  assert.throws(transfer, /Storage full/)
  assert.equal(data['hq.draft:studio::'], '"Main"')
  assert.equal(data['hq.draft:studio::session'], '"History"')
  assert.throws(() => prepareTextDrafts(storage, 'studio', 'design'), /local draft/)
  full = false
  transfer()
  assert.equal(data['hq.draft:design::session'], '"History"')
  assert.equal(data['hq.draft:design::'], '"Main"')
  assert.equal(data['hq.draft:studio::'], undefined)
  assert.equal(data['hq.draft:studio-2::'], '"Another"')
  assert.equal(data['hq.session-index.design'], '{"a":{"pinned":true}}')
  assert.equal(data['hq.session-index.studio'], undefined)
})

test('rename binds a main chat created after startup and refuses its replacement', async () => {
  for (const swapped of [false, true]) {
    let rows: object[] = [primary, { ...studio, canonical_session: undefined }]
    const profiles = new Profiles(
      () => ({ request: async () => ({ profiles: rows }) }) as unknown as GatewayClient,
      async () => {},
    )
    await profiles.list()
    rows = [primary, studio]
    const changing = profiles.changeHandle(question, async () => {
      rows = [primary, swapped ? { ...moved, canonical_session: { id: 'different' } } : moved]
      return { ok: true, name: moved.name, path: moved.path }
    })
    if (swapped) await assert.rejects(changing, /confirm/)
    else assert.equal((await changing).session, studio.canonical_session.id)
  }
})
