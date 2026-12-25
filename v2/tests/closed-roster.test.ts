import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { closedRooms, mainActivity, roomCache, savedOrder } from '../electron/closedRoster'
import { DirectoryReader } from '../electron/gatewayDirectory'
import { GatewaySourceBroker } from '../electron/gatewaySourceBroker'
import { LocalHermes, localRunning } from '../electron/localHermes'
import { RoomPlaces } from '../electron/roomPlaces'
import { RosterPhotos } from '../electron/rosterPhotos'
import { TogetherRoster } from '../electron/togetherRoster'
import type { GatewayMarker, GatewayPresence } from '../src/shared/gateways'
import type { CanonicalProfileRow } from '../vendor/hermes/gateway-contract.generated'

const profiles = [
  {
    name: 'default',
    path: '',
    ui_meta: { 'hermes-hq-sync.bots': { data: { rowOrder: ['bot:wren', 'bot:otto'] } } },
  },
  {
    name: 'otto',
    path: '',
    display_name: 'Otto',
    description: 'Decorator',
    canonical_session: { id: 'main-otto', preview: 'The **door** is painted', last_active: 20 },
  },
  {
    name: 'wren',
    path: '',
    display_name: 'Wren',
    canonical_session: { id: 'main-wren', preview: '[SILENT]', last_active: 10 },
  },
] as unknown as CanonicalProfileRow[]
const room = (id: string, latest_seq: number, extra = {}) => ({
  room_id: id,
  name: 'Room ' + id,
  revision: 1,
  latest_seq,
  created_at: 1,
  updated_at: latest_seq,
  authority_gateway_id: 'studio',
  authority_epoch: 1,
  members: [
    {
      member_id: 'm1',
      profile: 'otto',
      display_name: 'Otto',
      handle: 'otto',
      target: { kind: 'local', profile: 'otto' },
    },
  ],
  ...extra,
})
const said = (room_id: string, seq: number, text: string) => ({
  room_id,
  event_id: 'e' + seq,
  seq,
  kind: 'message.member',
  actor: { kind: 'member', id: 'm1', profile: 'otto' },
  created_at: 100 + seq,
  payload: { text },
})
function gateway(
  rooms: ReturnType<typeof room>[],
  words = 'Lamps arrive Friday',
  drivers: Record<string, object> = {},
) {
  const calls: [string, unknown][] = []
  const request = async (method: string, params: { room_id?: string }) => {
    calls.push([method, params])
    if (method === 'profiles.list') return { profiles }
    if (method === 'groups.list') return { rooms }
    if (method === 'groups.log') return { events: [said(params.room_id!, 3, words)] }
    if (method === 'groups.state') return { driver_status: drivers[params.room_id!] ?? { working: false } }
    if (method === 'session.active_list')
      return {
        sessions: [
          { session_key: 'main-otto', status: 'waiting' },
          { session_key: 'main-wren', status: 'streaming' },
        ],
      }
    throw Error('Unexpected ' + method)
  }
  return { calls, request: request as never, methods: () => calls.map(([method]) => method) }
}

test('a closed gateway adds its groups with their last message, and reads an unchanged one once', async () => {
  const g = gateway([room('a', 3), room('b', 0), room('gone', 5, { disbanded_at: 9 })])
  const held = roomCache()
  const names = new Map([['otto', 'Otto']])
  const rows = await closedRooms(g.request, profiles, names, held)
  assert.deepEqual(
    rows.map((b) => [b.id, b.preview, b.lastActive]),
    [
      ['room:a', 'Otto: Lamps arrive Friday', 103_000],
      ['room:b', '', 0],
    ],
  )
  await closedRooms(g.request, profiles, names, held)
  assert.deepEqual(g.methods(), ['groups.list', 'groups.log', 'groups.state', 'groups.list'])
  // A group that is gone takes its line with it.
  await closedRooms(gateway([]).request, profiles, names, held)
  assert.equal(held.lines.size, 0)
})

test('new groups are read a few at a time, newest first', async () => {
  const g = gateway(Array.from({ length: 60 }, (_, i) => room(String(i), i + 1)))
  const rows = await closedRooms(g.request, profiles, new Map(), roomCache())
  assert.equal(rows.length, 60)
  const logs = g.calls.filter(([method]) => method === 'groups.log')
  assert.equal(logs.length, 20)
  assert.deepEqual(logs[0][1], { room_id: '59', since_seq: 36, limit: 24 })
  // Who works is asked for the newest few only.
  assert.equal(g.calls.filter(([method]) => method === 'groups.state').length, 5)
})

test('an older gateway without groups or live chats still lists its Bots', async () => {
  const request = (async () => {
    throw Object.assign(Error('Unknown method'), { code: -32601 })
  }) as never
  assert.deepEqual(await closedRooms(request, profiles, new Map(), roomCache()), [])
  assert.equal((await mainActivity(request, new Map(profiles.map((p) => [p.name, p])))).size, 0)
  assert.equal(savedOrder(new Map()), undefined)
})

const reader = (
  g: ReturnType<typeof gateway>,
  on: () => boolean,
  places = new Map(),
  marks?: () => ReadonlyMap<string, GatewayMarker>,
) =>
  new DirectoryReader(
    () => ({ start() {}, drain() {}, kill() {}, request: g.request }) as never,
    undefined,
    undefined,
    () => false,
    { offline() {}, reconnected() {} },
    undefined,
    { on, places: () => places, marks },
  )

test('the directory carries words only while gateways share one list', async (t) => {
  const g = gateway([room('a', 3), room('b', 3)])
  let on = false
  const directory = reader(g, () => on, new Map([['room:b', { profile: 'room:b', hidden: true }]]))
  t.after(() => directory.close())
  const plain = await directory.read(true)
  assert.deepEqual(g.methods(), ['profiles.list'])
  assert.equal(JSON.stringify(plain).includes('painted'), false)
  on = true
  const read = await directory.read(true)
  assert.deepEqual(
    read.bots.map((b) => [b.profile, b.preview, b.role, b.order, b.attention, b.working]),
    [
      ['default', undefined, undefined, undefined, undefined, false],
      ['wren', undefined, undefined, 0, undefined, true],
      ['otto', 'The door is painted', 'Decorator', 1, 'main-otto', false],
      ['room:a', 'Otto: Lamps arrive Friday', undefined, undefined, undefined, false],
    ],
  )
  // A group hidden on this device stays hidden once its window is closed.
  assert.deepEqual(
    read.hidden?.map((b) => b.profile),
    ['room:b'],
  )
  assert.equal(directory.mains.get('otto'), 'main-otto')
  // One read each for the gateway, never one for each Bot.
  assert.deepEqual(
    g
      .methods()
      .filter((m) => m !== 'groups.log' && m !== 'groups.state')
      .sort(),
    ['groups.list', 'profiles.list', 'profiles.list', 'session.active_list'],
  )
})

test('groups stay out when their saved place can’t be read', async (t) => {
  const g = gateway([room('a', 3)])
  const directory = new DirectoryReader(
    () => ({ start() {}, drain() {}, kill() {}, request: g.request }) as never,
    undefined,
    undefined,
    () => false,
    { offline() {}, reconnected() {} },
    undefined,
    {
      on: () => true,
      places() {
        throw Error('Locked')
      },
    },
  )
  t.after(() => directory.close())
  const read = await directory.read(true)
  assert.deepEqual(
    read.bots.some((b) => b.room),
    false,
  )
  assert.equal(read.bots.find((b) => b.profile === 'otto')?.preview, 'The door is painted')
})

test('a removed or signed-out gateway takes its messages with it, and the picker never gets them', async () => {
  let accounts = [{ id: 'studio', generation: '1' }]
  const broker = new GatewaySourceBroker(() =>
    accounts.map(({ id, generation }) => ({
      id,
      name: 'Studio',
      generation,
      permissions: 'read',
      read: async () => ({
        state: 'online' as const,
        bots: [{ profile: 'otto', name: 'Otto', unread: 0, working: false, preview: 'Lamps arrive Friday' }],
      }),
      close() {},
    })),
  )
  const release = broker.retain('studio')
  await broker.read('studio')
  assert.equal(broker.sections()[0].bots[0].preview, 'Lamps arrive Friday')
  assert.equal(JSON.stringify(broker.start(1, 'view', () => {})).includes('Lamps'), false)
  broker.stop(1)
  broker.offline('studio')
  assert.equal(JSON.stringify(broker.sections()).includes('Lamps'), false)
  await broker.read('studio')
  accounts = [{ id: 'studio', generation: '2' }]
  assert.equal(broker.dropped('studio'), true)
  assert.equal(broker.peek('studio'), undefined)
  assert.equal(JSON.stringify(broker.sections()).includes('Lamps'), false)
  accounts = []
  broker.changed()
  assert.deepEqual(broker.sections(), [])
  release()
})

test('closed gateways are read once a minute, back off when offline and stop when signed out', async () => {
  let now = 1_000_000
  let wanted = ['studio']
  let answer: GatewayPresence = { state: 'online', bots: [] }
  let dropped = false
  let reads = 0
  let changes = 0
  let released = 0
  const roster: TogetherRoster<string> = new TogetherRoster<string>(
    {
      wanted: () => wanted,
      dropped: () => dropped,
      retain: () => () => released++,
      read: async () => {
        reads++
        roster.report('studio', answer)
        return answer
      },
      changed: () => changes++,
    },
    () => now,
  )
  const ask = async (after = 0) => {
    now += after
    roster.sync()
    await new Promise((resolve) => setImmediate(resolve))
    return reads
  }
  assert.equal(await ask(), 1)
  assert.equal(await ask(25_000), 1)
  assert.equal(await ask(40_000), 2)
  // The same answer does not make every window draw its list again.
  assert.equal(changes, 1)
  let titles = 0
  const batch = () => roster.batch('studio', 'k', async () => 'titles ' + ++titles)
  assert.deepEqual([await batch(), await batch()], ['titles 1', 'titles 1'])

  answer = { state: 'offline', bots: [] }
  assert.equal(await ask(60_000), 3)
  assert.equal(changes, 2)
  assert.equal(await ask(60_000), 4)
  assert.equal(await ask(60_000), 4)
  assert.equal(await ask(60_000), 5)
  assert.equal(await batch(), 'titles 2')
  answer = { state: 'offline', bots: [], signedOut: true }
  assert.equal(await ask(600_000), 6)
  assert.equal(await ask(6_000_000), 6)
  // Signing in again replaces the account, which drops the old answer.
  dropped = true
  answer = { state: 'online', bots: [] }
  assert.equal(await ask(2000), 7)
  dropped = false
  assert.equal(await ask(61_000), 8)

  wanted = []
  roster.sync(false)
  assert.deepEqual([released, roster.has('studio')], [1, false])
})

test('a slow gateway keeps its Bots online, and later reads fill in its groups', async (t) => {
  const bots = Array.from({ length: 12 }, (_, i) => ({ name: 'bot' + i, path: '', has_avatar: true }))
  const rooms = Array.from({ length: 20 }, (_, i) => room(String(i), i + 1))
  const request = async (method: string, params: { room_id?: string }) => {
    await wait(900)
    if (method === 'profiles.list') return { profiles: bots }
    if (method === 'groups.list') return { rooms }
    if (method === 'groups.log') return { events: [said(params.room_id!, 3, 'Lamps')] }
    return {}
  }
  const photos = new RosterPhotos()
  const directory = new DirectoryReader(
    () => ({ start() {}, drain() {}, kill() {}, request }) as never,
    undefined,
    undefined,
    () => false,
    { offline() {}, reconnected() {} },
    (rows, load, time) => photos.read('studio', '1', rows, load, time),
    { on: () => true, places: () => new Map() },
  )
  t.after(() => directory.close())
  const broker = new GatewaySourceBroker(() => [
    {
      id: 'studio',
      name: 'Studio',
      generation: '1',
      permissions: 'read',
      read: () => directory.read(true),
      close: () => directory.close(),
    },
  ])
  t.after(broker.retain('studio'))
  const spoken = (value: GatewayPresence) => value.bots.filter((b) => b.preview).length
  const first = await broker.read('studio')
  assert.deepEqual([first.state, first.bots.length], ['online', 32])
  const next = await broker.read('studio')
  assert.equal(next.state, 'online')
  assert.ok(spoken(next) > spoken(first))
})

test('groups stay listed through a failed read, and go when the gateway says so', async () => {
  const held = roomCache()
  const names = new Map([['otto', 'Otto']])
  await closedRooms(gateway([room('a', 3)]).request, profiles, names, held)
  const failing = (error: Error) => (async () => Promise.reject(error)) as never
  const kept = await closedRooms(failing(Error('Timed out')), profiles, names, held)
  assert.deepEqual(
    kept.map((b) => [b.id, b.preview]),
    [['room:a', 'Otto: Lamps arrive Friday']],
  )
  // An answer after the deadline counts for the next read.
  const slow = (async () => {
    await wait(30)
    return { rooms: [room('late', 0)] }
  }) as never
  assert.equal((await closedRooms(slow, profiles, names, held, () => 1))[0].id, 'room:a')
  await wait(60)
  assert.equal((await closedRooms(failing(Error('Timed out')), profiles, names, held))[0].id, 'room:late')
  const gone = failing(Object.assign(Error('Unknown method'), { code: -32601 }))
  assert.deepEqual(await closedRooms(gone, profiles, names, held), [])
})

test('a closed gateway shows what is new since its window last read it, groups too', async (t) => {
  const mark = (profile: string, extra: Partial<GatewayMarker> = {}) =>
    [profile, { profile, through: 19_000, mutedUntil: 0, unread: false, ...extra }] as const
  const marks = new Map<string, GatewayMarker>([
    mark('otto', { through: 1000 }),
    mark('wren', { unread: true, mutedUntil: Number.MAX_SAFE_INTEGER }),
    mark('room:a'),
    mark('room:read', { through: 103_000 }),
  ])
  const g = gateway([room('a', 3), room('read', 3), room('quiet', 0), room('asks', 3)], undefined, {
    a: { working: true },
    asks: { working: true, pending_actions: [{}] },
  })
  const directory = reader(
    g,
    () => true,
    new Map(),
    () => marks,
  )
  t.after(() => directory.close())
  const read = async () =>
    (await directory.read(true)).bots.map((b) => [b.profile, b.unread, b.working, b.attention])
  const expected = [
    ['default', 0, false, undefined],
    ['wren', 0, true, undefined],
    ['otto', 1, false, 'main-otto'],
    ['room:a', 1, true, undefined],
    ['room:read', 0, false, undefined],
    ['room:quiet', 0, false, undefined],
    ['room:asks', 0, false, 'asks'],
  ]
  const order = (rows: unknown[][]) => [...rows].sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  assert.deepEqual(order(await read()), order(expected))
  // Groups that work are asked again until they stop. The quiet ones are not.
  g.calls.length = 0
  await read()
  assert.deepEqual(
    g.calls
      .filter(([m]) => m === 'groups.state')
      .map(([, p]) => (p as { room_id: string }).room_id)
      .sort(),
    ['a', 'asks'],
  )
})

test('one’s own message, a rename or a new member never makes a closed group unread', async () => {
  const held = roomCache()
  const own = (async (method: string) =>
    method === 'groups.list'
      ? { rooms: [room('a', 3)] }
      : {
          events: [
            { ...said('a', 3, 'On my way'), kind: 'message.user', actor: { kind: 'user', id: 'user' } },
          ],
        }) as never
  const [row] = await closedRooms(own, profiles, new Map(), held)
  assert.deepEqual([row.preview, row.unreadAt], ['You: On my way', 0])
})

test('a group carries its photo and its members’ own names', async (t) => {
  const g = gateway([
    room('a', 0, {
      appPhoto: 'data:image/png;base64,AAAA',
      members: [{ member_id: 'seat-1', display_name: 'Juno', handle: 'juno', target: { kind: 'peer' } }],
    }),
  ])
  const directory = reader(g, () => true)
  t.after(() => directory.close())
  const group = (await directory.read(true)).bots.find((b) => b.room)!
  assert.equal(group.face?.image, 'data:image/png;base64,AAAA')
  assert.equal(group.people, 'Juno')
})

test('Hermes on this Mac is not asked again and again while it is missing or stopped', (t) => {
  let installed = false
  let running: boolean | undefined
  const local = new LocalHermes(
    () => installed,
    () => running,
  )
  assert.equal(local.wanted(), false)
  installed = true
  assert.equal(local.wanted(), true)
  local.report(false)
  assert.equal(local.wanted(), false)
  running = true
  assert.equal(local.wanted(), true)
  running = false
  local.report(true)
  assert.equal(local.wanted(), false)

  const dir = mkdtempSync(join(tmpdir(), 'hq-local-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'gateway_state.json')
  const says = (value: unknown, alive = true) => {
    writeFileSync(file, JSON.stringify(value))
    return localRunning(file, () => alive)
  }
  assert.equal(localRunning(file), undefined)
  assert.equal(says({ pid: 42, gateway_state: 'running' }), true)
  assert.equal(says({ pid: 42, gateway_state: 'running' }, false), false)
  assert.equal(says({ pid: 42, gateway_state: 'stopped' }), false)
  assert.equal(says({}), undefined)
})

test('a closed window leaves only ids, flags and times, and none at all until it has reported', () => {
  const files = new Map<string, unknown>()
  let saves = 0
  const store = () =>
    new RoomPlaces((id) => ({ read: () => files.get(id), save: (kept) => (saves++, files.set(id, kept)) }))
  const mark = { profile: 'otto', through: 5, mutedUntil: 0, unread: false }
  const marks = new Map([['otto', mark]])
  const places = store()
  assert.equal(places.of('studio'), undefined)
  // Nothing hidden is an answer too.
  places.note('studio', [], new Map())
  assert.equal(store().of('studio')?.size, 0)
  places.note(
    'studio',
    [
      { profile: 'room:b', hidden: true, name: 'Garden' },
      { profile: 'room:a', pinned: true },
    ],
    marks,
  )
  places.note('studio', undefined, marks)
  places.note(
    'studio',
    [
      { profile: 'room:a', pinned: true },
      { profile: 'room:b', hidden: true },
    ],
    marks,
  )
  assert.equal(saves, 2)
  // A window that is still loading does not wipe what was read.
  places.note(
    'studio',
    [
      { profile: 'room:a', pinned: true },
      { profile: 'room:b', hidden: true },
    ],
    new Map(),
  )
  places.closed('studio')
  assert.deepEqual(files.get('studio'), {
    places: [
      { profile: 'room:a', pinned: true },
      { profile: 'room:b', hidden: true },
    ],
    marks: [mark],
  })
  assert.deepEqual(store().marks('studio')?.get('otto'), mark)
  places.note('studio', [], marks)
  assert.equal(store().of('studio')?.size, 0)
  files.set('claw', {
    places: [{ profile: 'otto', hidden: true }, null, { profile: 'room:c', hidden: 'yes' }],
    marks: [{ profile: 'otto' }],
  })
  assert.deepEqual([store().of('claw')?.size, store().marks('claw')?.size], [0, 0])
  places.closed('claw')
  assert.equal(saves, 4)
})

test('groups stay out until their gateway’s window has said which are hidden', async (t) => {
  const directory = new DirectoryReader(
    () => ({ start() {}, drain() {}, kill() {}, request: gateway([room('a', 3)]).request }) as never,
    undefined,
    undefined,
    () => false,
    { offline() {}, reconnected() {} },
    undefined,
    { on: () => true, places: () => undefined },
  )
  t.after(() => directory.close())
  const { bots } = await directory.read(true)
  assert.deepEqual(bots.map((b) => b.profile).sort(), ['default', 'otto', 'wren'])
})
