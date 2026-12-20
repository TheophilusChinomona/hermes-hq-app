import assert from 'node:assert/strict'
import test from 'node:test'
import { LinkedChats } from '../electron/linkedChat'
import type { GatewaySection } from '../src/shared/gateways'
import {
  linkedRows,
  linkedSources,
  placeLinkedBot,
  readLinkedBots,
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
    [['shop', 'main', 'Updated', 1]],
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
    { ...pin, localCount: 6 },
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
  assert.deepEqual(saved, [
    { id: 'shop', name: 'Studio', all: false, bots: [{ profile: 'maple', name: 'maple', individual: true }] },
  ])
  await assert.rejects(links.list({ placement: pin }), /link changed/)
})
