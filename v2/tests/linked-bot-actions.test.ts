import assert from 'node:assert/strict'
import test from 'node:test'
import { LinkedChats } from '../electron/linkedChat'
import type { GatewaySection } from '../src/shared/gateways'
import {
  linkedInSection,
  linkedPinLayout,
  linkedRows,
  linkedSources,
  placeLinkedBot,
  readLinkedBots,
  renameLinkedSection,
  type LinkedSource,
} from '../src/shared/linkedBots'

const bot = (profile: string) => ({
  profile,
  name: profile,
  attention: 'private-id',
  working: true,
  unread: 2,
  description: 'private-description',
  pinned: true,
})
const shop: GatewaySection = {
  id: 'shop',
  name: 'Studio',
  engine: 'openclaw',
  state: 'online',
  bots: [bot('main'), bot('maple')],
}
const local: GatewaySection = { id: '', name: 'Home', state: 'online', bots: [bot('main')] }
const directory = [shop, local]
const target = { id: 'shop', profile: 'main' }
const other = { id: '', profile: 'main' }
const initial = linkedSources(
  linkedSources([], directory, 'owner', { id: 'shop', enabled: true }),
  directory,
  'owner',
  { ...other, enabled: true },
)

test('local placement survives a reordered roster and a cold read without importing source pins, private fields or aliases', () => {
  const moved = placeLinkedBot(initial, { kind: 'move', ...other, at: target })
  const pinned = placeLinkedBot(moved, { kind: 'pin', ...target, localCount: 2, slot: 0 })
  const saved = readLinkedBots(JSON.parse(JSON.stringify(pinned)))
  const refreshed = linkedSources(
    saved,
    [local, { ...shop, bots: [bot('maple'), { ...bot('main'), name: 'Updated' }, bot('ink')] }],
    'owner',
  )
  const pins = linkedRows(refreshed, true)
  assert.deepEqual(
    pins.map(({ source, bot }) => [source.id, bot.profile, bot.name, bot.pinOrder]),
    [['shop', 'main', 'Updated', 0]],
  )
  assert.deepEqual(
    linkedRows(refreshed, false).map(({ bot }) => bot.profile),
    ['main', 'maple', 'ink'],
  )
  assert.doesNotMatch(JSON.stringify(refreshed), /private|attention|working|unread|pinned/)
  assert.deepEqual(linkedRows(initial, true), [])
  assert.deepEqual(
    linkedRows(placeLinkedBot(refreshed, { ...target, kind: 'move' }), false).map(
      ({ source, bot }) => source.id + '/' + bot.profile,
    ),
    ['/main', 'shop/main', 'shop/maple', 'shop/ink'],
  )
  assert.deepEqual(linkedSources(refreshed, [local], 'owner'), [refreshed[0]])
})

test('only existing members and valid moves can change the destination, even with the picker closed', async () => {
  let saved: LinkedSource[] = initial
  let locked = false
  let resolve!: (rows: GatewaySection[]) => void
  const links = new LinkedChats(
    'owner',
    {
      read: () => saved,
      save: (rows) => {
        if (locked) throw Error('Locked')
        saved = rows
      },
    },
    () =>
      new Promise((done) => {
        resolve = done
      }),
    () => {
      throw Error('Must not open a source client')
    },
    () => true,
    () => {},
  )
  const pin = { ...target, kind: 'pin' as const, localCount: 2 }
  for (const placement of [
    { ...pin, id: 'owner' },
    { ...pin, id: 'missing' },
    { ...pin, profile: 'room:group' },
    { ...pin, profile: 'missing' },
    { ...pin, localCount: -1 },
    { ...pin, localCount: 1000 },
    { ...pin, slot: 500 },
    { ...target, kind: 'move' as const, at: { ...other, profile: 'maple' } },
    { ...target, kind: 'unlink' as const, all: false },
  ])
    await assert.rejects(links.list({ placement }))
  assert.equal(saved, initial)
  locked = true
  await assert.rejects(links.list({ placement: pin }), /Locked/)
  assert.equal(saved, initial)
  locked = false
  const passive = links.list({})
  await links.list({ placement: pin })
  const next = await links.list({ placement: { ...other, kind: 'unlink', all: false } })
  assert.deepEqual(next.directory, [])
  resolve(directory)
  assert.deepEqual((await passive).sources, next.sources)
  assert.deepEqual(
    saved.map((s) => s.id),
    ['shop'],
  )
  assert.equal(saved[0].bots[0].pinOrder, 2)
  await links.list({ placement: { ...target, kind: 'unlink', all: true } })
  // Leaving one out keeps All Bots on, so a Bot added later still appears.
  assert.deepEqual(saved, [
    {
      id: 'shop',
      name: 'Studio',
      all: true,
      excluded: ['main'],
      bots: [{ profile: 'maple', name: 'maple', individual: false }],
    },
  ])
  const later = linkedSources(saved, [{ ...shop, bots: [...shop.bots, bot('ink')] }], 'owner')
  assert.deepEqual(
    later[0].bots.map((b) => b.profile),
    ['maple', 'ink'],
  )
  await assert.rejects(links.list({ placement: pin }), /link changed/)
})

test('linked pins have no limit, keep their places and can lead the main Bot', () => {
  const bots = Array.from({ length: 9 }, (_, i) => ({ profile: 'b' + i, name: 'b' + i, individual: true }))
  let sources: LinkedSource[] = [{ id: 'shop', name: 'Studio', all: false, bots }]
  for (const { profile } of bots)
    sources = placeLinkedBot(sources, { kind: 'pin', id: 'shop', profile, localCount: 7 })
  const saved = readLinkedBots(JSON.parse(JSON.stringify(sources)))
  assert.deepEqual(
    linkedRows(saved, true).map((r) => r.bot.pinOrder),
    [7, 8, 9, 10, 11, 12, 13, 14, 15],
  )
  const led = placeLinkedBot(saved, { kind: 'pin', id: 'shop', profile: 'b8', localCount: 7, slot: 0 })
  assert.equal(linkedRows(led, true)[0].bot.profile, 'b8')
  assert.equal(linkedRows(led, true)[0].bot.pinOrder, 0)
})

test('All Bots can leave some out, take them back and start over', () => {
  const all = linkedSources([], directory, 'owner', { id: 'shop', enabled: true })
  const without = linkedSources(all, directory, 'owner', { id: 'shop', profile: 'maple', enabled: false })
  assert.deepEqual(without[0].excluded, ['maple'])
  assert.deepEqual(
    without[0].bots.map((b) => b.profile),
    ['main'],
  )
  const cold = readLinkedBots(JSON.parse(JSON.stringify(without)))
  assert.deepEqual(cold, without)
  // Offline, the choice holds.
  assert.deepEqual(linkedSources(cold, [{ ...shop, state: 'offline', bots: [] }], 'owner'), without)
  const back = linkedSources(cold, directory, 'owner', { id: 'shop', profile: 'maple', enabled: true })
  assert.equal(back[0].excluded, undefined)
  assert.deepEqual(
    back[0].bots.map((b) => b.profile),
    ['main', 'maple'],
  )
  const again = linkedSources(without, directory, 'owner', { id: 'shop', enabled: true })
  assert.equal(again[0].excluded, undefined)
  assert.deepEqual(linkedSources(without, directory, 'owner', { id: 'shop', enabled: false }), [])
  // A damaged list never excludes without All Bots, and holds only real handles.
  assert.deepEqual(
    readLinkedBots([{ ...without[0], all: false, bots: [{ ...bot('main'), individual: true }] }])[0].excluded,
    undefined,
  )
  assert.deepEqual(
    readLinkedBots([{ ...without[0], excluded: ['maple', 4, 'room:x', 'maple'] }])[0].excluded,
    ['maple'],
  )
})

test('unavailable links are removed together, and only when their gateway’s sign-in ended', async () => {
  let saved: LinkedSource[] = []
  let state: GatewaySection['state'] = 'online'
  let signedOut = false
  const links = new LinkedChats(
    'owner',
    {
      read: () => saved,
      save: (rows) => {
        saved = rows
      },
    },
    async () => [{ ...shop, state, signedOut, bots: state === 'online' ? shop.bots : [] }, local],
    () => {
      throw Error('Must not open a source client')
    },
    () => false,
    () => {},
  )
  await links.list({ refresh: true })
  for (const profile of ['main', 'maple'])
    await links.list({ change: { id: 'shop', profile, enabled: true } })
  await links.list({ change: { ...other, enabled: true } })
  const clear = { id: 'shop', enabled: false, unavailable: true }
  await assert.rejects(links.list({ change: clear }), /available Bot/)
  state = 'offline'
  await links.list({ refresh: true })
  assert.equal(saved[0].bots.length, 2)
  // Offline alone may pass. Only an ended sign-in makes them useless.
  await assert.rejects(links.list({ change: clear }), /available Bot/)
  signedOut = true
  await links.list({ refresh: true })
  await assert.rejects(links.list({ change: { ...clear, enabled: true } }), /available Bot/)
  await links.list({ change: clear })
  assert.deepEqual(
    saved.map((s) => s.id),
    [''],
  )
})

test('a linked Bot takes a place in a section among local rows, and leaves it cleanly', async () => {
  const file = (sources: LinkedSource[], profile: string, slot?: number) =>
    placeLinkedBot(sources, { kind: 'section', id: 'shop', profile, section: 'Studio', localCount: 3, slot })
  const shown = (sources: LinkedSource[]) =>
    linkedPinLayout(linkedInSection(sources, 'Studio'), 3, 'order').map((row) =>
      typeof row === 'number' ? row : row.bot.profile,
    )
  let sources = file(initial, 'main', 0)
  assert.deepEqual(shown(sources), ['main', 0, 1, 2])
  sources = file(sources, 'maple', 2)
  assert.deepEqual(shown(sources), ['main', 0, 'maple', 1, 2])
  sources = file(sources, 'main', 4)
  assert.deepEqual(shown(sources), [0, 'maple', 1, 2, 'main'])
  assert.deepEqual(readLinkedBots(JSON.parse(JSON.stringify(sources))), sources)
  // A renamed section keeps them. A pin and a move out both forget the section.
  assert.deepEqual(linkedInSection(renameLinkedSection(sources, 'Studio', 'Atelier'), 'Atelier').length, 2)
  assert.equal(renameLinkedSection(sources, 'Studio', 'Unassigned'), sources)
  const pinned = placeLinkedBot(sources, { kind: 'pin', ...target, localCount: 1, slot: 0 })
  assert.deepEqual(shown(pinned), [0, 'maple', 1, 2])
  assert.equal(pinned[0].bots.find((b) => b.profile === 'main')!.section, undefined)
  const out = placeLinkedBot(sources, { kind: 'move', ...target, at: other })
  assert.deepEqual(shown(out), [0, 'maple', 1, 2])
  assert.deepEqual(
    linkedRows(out, false)
      .filter((r) => !r.bot.section)
      .map((r) => r.source.id + '/' + r.bot.profile),
    ['shop/main', '/main'],
  )
  for (const section of ['', '  ', 'Hidden Bots', 'Unassigned', 'x'.repeat(61)])
    assert.throws(
      () => placeLinkedBot(initial, { kind: 'section', ...target, section, localCount: 0 }),
      /sections/,
    )
  assert.throws(() => file(initial, 'main', 9), /link changed/)
})

test('a name saved on the Bot’s gateway survives that gateway’s older list, then follows it again', async () => {
  let saved: LinkedSource[] = structuredClone(initial)
  let name = 'main'
  const links = new LinkedChats(
    'owner',
    {
      read: () => saved,
      save: (rows) => {
        saved = rows
      },
    },
    async () => [{ ...shop, bots: [{ ...bot('main'), name }, bot('maple')] }, local],
    () => {
      throw Error('Must not open a source client')
    },
    () => false,
    () => {},
  )
  await links.list({})
  links.remember(target, { name: 'Fern', face: undefined })
  await links.list({})
  assert.equal(saved[0].bots[0].name, 'Fern')
  name = 'Fern'
  await links.list({})
  name = 'Renamed elsewhere'
  await links.list({})
  assert.equal(saved[0].bots[0].name, 'Renamed elsewhere')
})

test('reordering loose links never renumbers a place inside a section', () => {
  let sources = placeLinkedBot(initial, {
    kind: 'section',
    ...target,
    section: 'Studio',
    localCount: 3,
    slot: 2,
  })
  sources = placeLinkedBot(sources, { kind: 'move', ...other, at: target })
  assert.equal(sources[0].bots.find((b) => b.profile === 'main')!.order, 2)
})
