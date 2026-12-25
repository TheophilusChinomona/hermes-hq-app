import test from 'node:test'
import assert from 'node:assert/strict'
import { gatewayBotFacts, remoteName, remoteRoster, type RemoteView } from '../src/shared/gatewayRoster'
import { safePresence, withoutWords, type GatewayBot, type GatewaySection } from '../src/shared/gateways'
import { allowsRead } from '../src/shared/readOnly'
import { DirectoryReader } from '../electron/gatewayDirectory'
import { CloudSleep } from '../electron/cloudSleep'
import { gatewayChildren } from '../electron/gatewayChildren'
import { OwnerReads, type ReadOwner } from '../electron/ownerReads'
import type { SidebarBatch } from '../electron/linkedHistory'
import type { Bot } from '../src/shared/types'

const now = Date.UTC(2026, 0, 20)
const day = 86_400_000
const bot = (profile: string, extra: Partial<GatewayBot> = {}): GatewayBot => ({
  profile,
  name: profile[0].toUpperCase() + profile.slice(1),
  unread: 0,
  working: false,
  ...extra,
})
const section = (id: string, bots: GatewayBot[], hidden?: GatewayBot[], extra = {}): GatewaySection => ({
  id,
  name: id,
  state: 'online',
  bots,
  hidden,
  ...extra,
})
const view = (extra: Partial<RemoteView> = {}): RemoteView => ({
  kind: 'all',
  activity: 'all',
  term: '',
  sort: 'recent',
  now,
  ...extra,
})
const names = [
  { id: 'studio', name: 'Studio' },
  { id: 'claw', name: 'Claw' },
]
const studio = section(
  'studio',
  [
    bot('otto', { lastActive: now - 9 * day, preview: 'Paint the café door', role: 'Decorator' }),
    bot('wren', { lastActive: now - day, pinned: true }),
    bot('ivy', { lastActive: now - 2 * day, working: true }),
    bot('room:1', { name: 'Cover team', lastActive: now - day, room: true, members: ['ivy', 'juno', 'herald'] }),
  ],
  [bot('juno', { lastActive: now - day, preview: 'The lamp list is ready' })],
)
const claw = section(
  'claw',
  [bot('main', { name: 'Herald', lastActive: now, pinned: true }), bot('scout', { name: 'Otto' })],
  undefined,
  { engine: 'openclaw' },
)
const ids = (rows: { bot: GatewayBot }[] = []) => rows.map((r) => r.bot.profile)
const roster = (
  v = view(),
  slots = 6,
  linked = new Set<string>(),
  local = [{ id: 'default', name: 'Hermes' }],
) => remoteRoster([studio, claw], names, local, v, slots, linked)

test('pins from every gateway lead, hidden Bots end the list, and the rest go newest first', () => {
  const r = roster()
  assert.deepEqual(ids(r.tiles), ['wren', 'main'])
  assert.deepEqual(ids(r.groups.get('studio')), ['room:1', 'ivy', 'otto'])
  assert.deepEqual(ids(r.groups.get('claw')), ['scout'])
  assert.deepEqual(ids(r.hidden), ['juno'])
  assert.deepEqual([r.tiles[0], r.hidden[0]].map(remoteName), ['Wren · Studio', 'Juno · Studio'])
  // Two gateways have an Otto, so both say where they are. Ivy does not need to.
  assert.deepEqual([...r.groups.get('studio')!, ...r.groups.get('claw')!].map(remoteName), [
    'Cover team',
    'Ivy',
    'Otto · Studio',
    'Otto · Claw',
  ])
})

test('six faces fit at the top, and a Bot pinned as a link is not drawn twice', () => {
  const r = roster(view(), 1)
  assert.deepEqual([ids(r.tiles), ids(r.pinned)], [['wren'], ['main']])
  assert.deepEqual(ids(roster(view(), -1).pinned), ['wren', 'main'])
  assert.deepEqual(ids(roster(view(), 6, new Set([JSON.stringify(['studio', 'wren'])])).tiles), ['main'])
})

test('search and filters cover every gateway', () => {
  assert.deepEqual(ids(roster(view({ term: 'otto' })).results), ['otto', 'scout'])
  assert.deepEqual(roster(view({ term: 'otto' })).results.map(remoteName), ['Otto · Studio', 'Otto · Claw'])
  // The last message, the role and a group's members find a row, as on the iPhone.
  assert.deepEqual(ids(roster(view({ term: 'cafe door' })).results), ['otto'])
  assert.deepEqual(ids(roster(view({ term: 'decorator' })).results), ['otto'])
  assert.deepEqual(ids(roster(view({ term: 'juno' })).results), ['room:1'])
  // A gateway's own name finds the Bots on it.
  assert.deepEqual(ids(roster(view({ term: 'claw' })).results).sort(), ['main', 'scout'])
  const groups = roster(view({ kind: 'groups' }))
  assert.deepEqual(
    [ids(groups.groups.get('studio')), groups.tiles.length, groups.hidden.length],
    [['room:1'], 0, 0],
  )
  assert.deepEqual(ids(roster(view({ activity: 'active' })).groups.get('studio')), ['ivy'])
  assert.deepEqual(ids(roster(view({ activity: 'older' })).groups.get('studio')), ['otto'])
})

test('a group is found by the names of its members, never by a hidden seat id', () => {
  const s = section('studio', [
    bot('room:2', { name: 'Porch', room: true, members: ['linked:seat-hexbe'], people: 'Juno' }),
  ])
  const found = (term: string) =>
    ids(remoteRoster([s], names, [], view({ term }), 6, new Set()).results)
  assert.deepEqual([found('juno'), found('hexbe'), found('linked')], [['room:2'], [], []])
})

test('a search shows another gateway’s hidden Bots only while Hidden Bots is open, and marks them', () => {
  assert.deepEqual(roster(view({ term: 'lamp list' })).results, [])
  const [found, ...rest] = roster(view({ term: 'lamp list', hidden: true })).results
  assert.deepEqual([found.bot.profile, found.hidden, rest.length], ['juno', true, 0])
  // Without a search it stays in Hidden Bots alone.
  assert.deepEqual(ids(roster(view({ hidden: true })).groups.get('studio')), ['room:1', 'ivy', 'otto'])
})

test('a group’s faces and members come from its own gateway, never a same-named Bot elsewhere', () => {
  const other = section('claw', [bot('ivy', { name: 'Marlow' })])
  const rows = remoteRoster([studio, other], names, [], view({ term: 'cover' }), 6, new Set()).results
  assert.deepEqual(
    rows[0].faces?.map((b) => b.name),
    ['Ivy', 'Juno'],
  )
  const marlow = remoteRoster([studio, other], names, [], view({ term: 'marlow' }), 6, new Set()).results
  assert.deepEqual(
    marlow.map((r) => [r.gateway, r.bot.profile]),
    [['claw', 'ivy']],
  )
})

test('a hand-made order stays only under Manual', () => {
  const s = section('studio', [
    bot('otto', { lastActive: 3, order: 1 }),
    bot('ivy', { lastActive: 1, order: 0 }),
    bot('wren', { lastActive: 9 }),
  ])
  const order = (sort: 'manual' | 'recent') =>
    ids(remoteRoster([s], names, [], view({ sort }), 6, new Set()).groups.get('studio'))
  assert.deepEqual(
    [order('manual'), order('recent')],
    [
      ['ivy', 'otto', 'wren'],
      ['wren', 'otto', 'ivy'],
    ],
  )
})

test('facts carry a message only for the shared list, bounded and cleaned', () => {
  const b = {
    id: 'otto',
    name: 'Otto',
    lastActive: 5,
    createdAt: 2,
    pinned: true,
    preview: 'Private words',
    members: undefined,
  } as unknown as Bot
  assert.deepEqual(gatewayBotFacts(b, ['ivy', 'otto']), { lastActive: 5, created: 2, pinned: true, order: 1 })
  assert.deepEqual(gatewayBotFacts({ ...b, id: 'default' }, undefined), { lastActive: 5, created: 2 })
  const clean = safePresence({
    state: 'online',
    bots: [
      { ...bot('otto'), lastActive: Infinity, order: -1, pinned: 'yes', preview: 'Private words' } as never,
    ],
    hidden: [bot('juno')],
  })
  assert.deepEqual(clean, { state: 'online', bots: [bot('otto')], hidden: [bot('juno')] })
  assert.deepEqual(safePresence({ state: 'offline', bots: [], hidden: [bot('juno')] }), {
    state: 'offline',
    bots: [],
  })
})

test('last messages are bounded, stay in one line and can be taken out again', () => {
  const b = { id: 'otto', name: 'Otto', description: 'Decorator', lastActive: 5 } as unknown as Bot
  const said = '**Done.**\nThe door is [painted](https://example.com)'
  assert.deepEqual(gatewayBotFacts({ ...b, preview: said }, undefined, true), {
    lastActive: 5,
    preview: 'Done. The door is painted',
    role: 'Decorator',
  })
  // Machine notes and silent answers are not messages.
  assert.equal(gatewayBotFacts({ ...b, preview: '[SILENT]' }, undefined, true).preview, undefined)
  const many = Array.from({ length: 500 }, (_, i) =>
    bot('b' + i, { preview: 'a\u0000\n' + 'x'.repeat(5000), role: 'r'.repeat(900), members: ['otto'] }),
  )
  const full = safePresence({ state: 'online', bots: many, hidden: many }, false, true)
  assert.equal(full.bots[0].preview?.length, 300)
  assert.equal(full.bots[0].preview?.startsWith('a xxx'), true)
  assert.equal(full.bots[0].role?.length, 160)
  // Only a group has members.
  assert.equal(full.bots[0].members, undefined)
  const total = [...full.bots, ...full.hidden!].reduce(
    (sum, row) => sum + (row.preview?.length ?? 0) + (row.role?.length ?? 0),
    0,
  )
  assert.ok(total <= 100_000, String(total))
  for (const plain of [safePresence({ state: 'online', bots: many }), withoutWords(full)])
    assert.ok([...plain.bots, ...(plain.hidden ?? [])].every((row) => !('preview' in row) && !('role' in row)))
  assert.deepEqual(safePresence({ state: 'offline', bots: many }, true, true), { state: 'offline', bots: [] })
})

test('a closed gateway’s directory marks pinned and hidden Bots from its roster alone', async (t) => {
  const calls: string[] = []
  const asked: string[] = []
  const reader = new DirectoryReader(
    () =>
      ({
        start() {},
        drain() {},
        kill() {},
        async request(method: string) {
          calls.push(method)
          return {
            profiles: [
              { name: 'default' },
              { name: 'juno', ui_meta: { 'hermes-bots': { hidden: true } } },
              { name: 'wren', ui_meta: { 'hermes-bots': { pinned: true } } },
            ],
          }
        },
      }) as never,
    undefined,
    undefined,
    () => false,
    { offline() {}, reconnected() {} },
    async (rows) => {
      asked.push(...rows.map((row) => row.id))
      return new Map(rows.map((row) => [row.id, 'data:image/webp;base64,AAAA']))
    },
  )
  t.after(() => reader.close())
  const read = await reader.read(true)
  assert.deepEqual(
    read.bots.map((b) => [b.profile, !!b.pinned]),
    [
      ['default', false],
      ['wren', true],
    ],
  )
  assert.deepEqual(
    read.hidden?.map((b) => b.profile),
    ['juno'],
  )
  // Their time is limited, so a hidden Bot never holds back one in the list.
  assert.deepEqual(asked, ['default', 'wren', 'juno'])
  // Pinned and hidden rows carry their photos too.
  for (const row of [...read.bots, ...read.hidden!])
    assert.equal(row.face?.image, 'data:image/webp;base64,AAAA', row.profile)
  assert.deepEqual(calls, ['profiles.list'])
})

test('chats under another gateway’s Bots come only from an owner that permits them', async () => {
  const chat = (sid: string, time: number) => ({
    sid,
    name: 'Chat ' + sid,
    time,
    pinned: false,
    unread: false,
  })
  const batch = {
    rows: new Map([
      ['otto', [chat('a', 2), chat('b', 1)]],
      ['ivy', []],
    ]),
    partial: false,
  } as unknown as SidebarBatch
  const owner: ReadOwner<SidebarBatch> = {
    id: 'studio',
    incarnation: '1',
    permits: (p) => p === 'otto' || p === 'ivy',
    read: async () => batch,
  }
  const reads = new OwnerReads<SidebarBatch>((id) => (id === 'studio' ? owner : undefined))
  const ask = (choices: unknown, o: typeof owner | null = owner, allowed = () => true) =>
    gatewayChildren(reads, o ?? undefined, 'studio', choices, allowed)
  const mode = 'recent:1'
  const rows = await ask([
    { profile: 'otto', mode },
    { profile: 'ivy', mode },
    { profile: 'secret', mode },
  ])
  assert.deepEqual(
    rows.map((r) => [r.profile, r.shown.map((c) => c.sid), r.more]),
    [['otto', ['a'], 1]],
  )
  assert.deepEqual(await ask([{ profile: 'otto', mode }], null), [])
  await assert.rejects(ask([{ profile: 'otto', mode: 'off' }]), /gateway changed/)
  await assert.rejects(
    ask([
      { profile: 'otto', mode },
      { profile: 'otto', mode },
    ]),
    /gateway changed/,
  )
  await assert.rejects(
    ask([{ profile: 'otto', mode }], owner, () => false),
    /gateway changed/,
  )
  assert.equal(allowsRead('gatewayChildren', {}), true)
})

test('an expired sign-in is told apart from a gateway that is only out of reach', async (t) => {
  for (const [message, expected] of [
    ['Your session expired. Sign in again.', { state: 'offline', bots: [], signedOut: true }],
    ['connect ECONNREFUSED', { state: 'offline', bots: [] }],
  ] as const) {
    const reader = new DirectoryReader(
      () =>
        ({
          start() {},
          drain() {},
          kill() {},
          async request() {
            throw Error(message)
          },
        }) as never,
      undefined,
      undefined,
      () => false,
      { offline() {}, reconnected() {} },
    )
    t.after(() => reader.close())
    assert.deepEqual(await reader.read(true), expected)
  }
  assert.deepEqual(safePresence({ state: 'offline', bots: [], signedOut: 'yes' as never }), {
    state: 'offline',
    bots: [],
  })
  assert.deepEqual(safePresence({ state: 'online', bots: [], signedOut: true }), {
    state: 'online',
    bots: [],
  })
})

test('waking a gateway clears only its own sleep mark, once', () => {
  const changes: [string, boolean][] = []
  const sleep = new CloudSleep((host, asleep) => changes.push([host, asleep]))
  sleep.update([
    { address: 'https://one.example.com', status: 'stopped' },
    { address: 'https://two.example.com', status: 'stopped' },
  ])
  sleep.awake('https://one.example.com/')
  sleep.awake('https://one.example.com')
  sleep.awake(undefined)
  assert.equal(sleep.has('https://one.example.com'), false)
  assert.equal(sleep.has('https://two.example.com'), true)
  assert.deepEqual(changes, [
    ['one.example.com', true],
    ['two.example.com', true],
    ['one.example.com', false],
  ])
})
