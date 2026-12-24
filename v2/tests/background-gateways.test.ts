import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { BackgroundGateways } from '../electron/backgroundGateways'

const now = 1800000000000
const row = (name: string, offset = 0) => ({
  name,
  canonical_session: { id: 'private-session', last_active: now + offset, preview: 'Never shared' },
})
const mark = (profile: string, unread = false, mutedUntil = 0) => ({
  profile,
  through: now,
  unread,
  mutedUntil,
})

test('background checks stay opt-in, use one roster and preserve account, mute and read boundaries', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls: string[] = [],
    closed: string[] = []
  let quiet = true
  const bg = new BackgroundGateways(
    (id) => (profile) =>
      ({
        start() {},
        drain() {},
        kill() {
          closed.push(id)
        },
        async request(method: string) {
          calls.push([id, profile, method].join('/'))
          return {
            profiles: [
              row('default', id === 'studio' && !quiet ? 5000 : 500),
              row('silent', 5000),
              row('marked'),
              row('new', 5000),
            ],
          }
        },
      }) as unknown as GatewayClient,
    () => {},
  )
  t.after(() => bg.quit())
  const markers = [mark('default'), mark('silent', true, Number.MAX_SAFE_INTEGER), mark('marked', true)]
  bg.closed('studio', markers)
  assert.equal(bg.option('studio'), false)
  assert.equal(calls.length, 0)
  for (const id of ['studio', 'home']) {
    bg.option(id, true)
    bg.closed(id, markers)
    await bg.refresh(id)
    assert.deepEqual(
      bg.last(id)?.bots.map((b) => b.unread),
      [0, 0, 1, 0],
    )
    assert.doesNotMatch(JSON.stringify(bg.last(id)), /Never shared|private-session|mutedUntil|through/)
  }
  assert.equal(bg.unread, 2)
  assert.deepEqual(calls, ['studio/default/profiles.list', 'home/default/profiles.list'])
  quiet = false
  t.mock.timers.tick(59999)
  assert.equal(calls.length, 2)
  t.mock.timers.tick(1)
  await setImmediate()
  assert.equal(calls.length, 4)
  assert.equal(bg.unread, 3)
  assert.equal(bg.last('studio')?.bots[0].unread, 1)
  assert.equal(bg.last('home')?.bots[0].unread, 0)
  bg.opened('studio')
  assert.equal(bg.unread, 1)
  assert.equal(bg.option('studio'), true)
  bg.option('studio', false)
  bg.closed('studio', markers)
  bg.forget('home')
  assert.equal(bg.unread, 0)
  assert.deepEqual(closed, ['studio', 'home'])
  bg.wake()
  t.mock.timers.tick(90000)
  assert.equal(calls.length, 4)
})

test('a failed or late background read cannot cross into a replacement window or a removed gateway', async (t) => {
  let resolve!: (payload: unknown) => void
  let online = true,
    edits = 0
  const bg = new BackgroundGateways(
    () => () =>
      ({
        start() {},
        drain() {},
        kill() {},
        async request() {
          if (!online) throw Error('Disconnected')
          return new Promise((r) => {
            resolve = r
          })
        },
      }) as unknown as GatewayClient,
    () => {
      edits++
    },
  )
  t.after(() => bg.quit())
  bg.option('', true)
  bg.closed('', [mark('default')])
  const pending = bg.refresh('')
  bg.wake()
  assert.equal(bg.refresh(''), pending)
  bg.opened('')
  resolve({ profiles: [row('default', 5000)] })
  assert.equal((await pending)?.state, 'closed')
  assert.equal(bg.last(''), undefined)
  assert.equal(edits, 1)
  online = false
  bg.closed('', [mark('default')])
  assert.equal((await bg.refresh(''))?.state, 'offline')
  online = true
  bg.wake()
  const recovered = bg.refresh('')
  resolve({ profiles: [row('default', 5000)] })
  assert.equal((await recovered)?.state, 'online')
  assert.equal(bg.unread, 1)
  const removed = bg.refresh('')
  bg.forget('')
  resolve({ profiles: [row('default', 6000)] })
  assert.equal((await removed)?.state, 'closed')
  assert.equal(bg.unread, 0)
  bg.quit()
  bg.closed('', [mark('default')])
  assert.equal(bg.refresh(''), undefined)
})

test('unread work in a closed gateway uses only its roster and respects manual marks', async (t) => {
  const samples = [
    ['silent', '[Cron delivery: daily-check]\n[SILENT]'],
    ['report', '[Cron delivery: daily-check]\nOpen the window.'],
    ['question', '[Cron delivery: daily-check]\nShould I open the window?'],
    ['wake', '[Scheduled wake: daily-check]\nCheck lights.'],
    ['internal', "Message from agent 'ivy': Internal request"],
    ['manual', 'NO_REPLY'],
    ['unknown', ''],
  ]
  const bg = new BackgroundGateways(() => () => ({
    start() {}, drain() {}, kill() {},
    async request(method: string) {
      assert.equal(method, 'profiles.list')
      return { profiles: samples.map(([name, preview]) => ({
        name, canonical_session: { id: name, last_active: now + 5000, preview },
      })) }
    },
  }) as unknown as GatewayClient, () => {})
  t.after(() => bg.quit())
  bg.option('studio', true)
  bg.closed('studio', samples.map(([id]) => mark(id, id === 'manual')))
  await bg.refresh('studio')
  assert.deepEqual(bg.last('studio')?.bots.map(b => b.unread), [0, 0, 1, 0, 0, 1, 1])
})

test('a Cloud stop retires the reader even during a read, and system wake cannot restart it', async t => {
  let connects = 0
  let finish!: (value:unknown) => void
  const waiting = new Promise(resolve => {finish=resolve})
  const background = new BackgroundGateways(() => () => ({
    start() { connects++ }, drain() {}, kill() {},
    request: async () => waiting,
  }) as unknown as GatewayClient, () => {})
  t.after(() => background.quit())
  background.option('team',true)
  background.closed('team',[])
  const pending = background.refresh('team')
  background.sleepChanged('team',true)
  finish({profiles:[row('ivy')]})
  await pending
  background.wake()
  assert.deepEqual(background.last('team'),{state:'offline',bots:[]})
  assert.equal(connects,1)
  background.sleepChanged('team',false)
  await background.refresh('team')
  assert.equal(connects,2)
  assert.equal(background.last('team')?.state,'online')
})
