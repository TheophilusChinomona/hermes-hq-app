import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewaySourceBroker, ReadBudget, type GatewaySource } from '../electron/gatewaySourceBroker'
import { safePresence } from '../src/shared/gateways'
import { DirectoryReader } from '../electron/gatewayDirectory'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

const bot = { profile: 'jasper', name: 'Jasper', unread: 2, working: false }
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('offline summaries drop old rows before list, search and counters', () => {
  assert.deepEqual(safePresence({ state: 'offline', bots: [bot] }), { state: 'offline', bots: [] })
})

test('directory failure never returns its previous successful bots', async () => {
  let fail = false
  const reader = new DirectoryReader(() => ({ start() {}, drain() {}, kill() {}, async request() {
    if (fail) throw Error('Unavailable')
    return { profiles: [{ name: 'jasper' }] }
  } }) as unknown as GatewayClient)
  try {
    assert.equal((await reader.read(true)).bots.length, 1)
    fail = true
    assert.deepEqual(await reader.read(true), { state: 'offline', bots: [] })
  } finally { reader.close() }
})

test('open presence and a closed source publish independently, coalesce reads, replace rows, launch no windows', async () => {
  const slow = deferred<ReturnType<typeof safePresence>>()
  let reads = 0, closed = 0
  let presence = safePresence({ state: 'online', bots: [bot] })
  const sources: GatewaySource[] = [
    { id: '', name: 'Local Hermes', generation: '1', permissions: 'list', presence: () => presence,
      read: async () => { throw Error('Open presence must not read') }, close() { throw Error('Must not close window') } },
    { id: 'studio', name: 'Studio', generation: '1', permissions: 'list', read: () => { reads++; return slow.promise }, close() { closed++ } },
  ]
  const broker = new GatewaySourceBroker(() => sources)
  const a: unknown[] = [], b: unknown[] = []
  broker.start(1, 'view-a', rows => a.push(rows))
  broker.start(2, 'view-b', rows => b.push(rows))
  await tick()
  assert.equal(reads, 1)
  assert.equal(broker.snapshot(1, 'view-a')[0].bots.length, 1, 'healthy source does not wait')
  slow.resolve({ state: 'offline', bots: [bot] })
  await tick()
  assert.deepEqual(broker.snapshot(1, 'view-a')[1].bots, [])
  assert.equal(broker.snapshot(1, 'view-a')[0].bots.length, 1)
  presence = { state: 'offline', bots: [bot] }
  broker.changed('')
  assert.deepEqual(broker.snapshot(1, 'view-a')[0].bots, [])
  assert(a.length >= 2 && b.length >= 2)
  broker.stop(1, 'view-a')
  assert.equal(closed, 0, 'another view retains the source')
  broker.stop(2, 'view-b')
  assert.equal(closed, 1)
  assert.equal(reads, 1)
})

test('offers are window/view/account/grant/generation/expiry scoped and authorize only offered operations', async () => {
  let now = 0
  let source: GatewaySource = { id: 'studio', name: 'Studio', generation: '1', permissions: 'list:jasper',
    presence: () => ({ state: 'online', bots: [bot] }), read: async () => ({ state: 'online', bots: [] }), close() {} }
  const broker = new GatewaySourceBroker(() => [source], undefined, () => now)
  broker.start(1, 'a', () => {})
  const row = broker.snapshot(1, 'a')[0].bots[0].row!
  assert.deepEqual(broker.resolve(1, 'a', row, 'open'), { id: 'studio', profile: 'jasper' })
  assert.throws(() => broker.resolve(2, 'a', row, 'open'))
  assert.throws(() => broker.resolve(1, 'b', row, 'open'))
  assert.throws(() => broker.resolve(1, 'a', row, 'write' as 'open'))
  source = { ...source, permissions: 'list:other' }
  assert.throws(() => broker.resolve(1, 'a', row, 'open'))
  source = { ...source, permissions: 'list:jasper', generation: '2' }
  assert.throws(() => broker.resolve(1, 'a', row, 'open'))
  source = { ...source, generation: '1' }
  now = 60_001
  assert.throws(() => broker.resolve(1, 'a', row, 'open'))
  broker.stop(1, 'a')
  assert.throws(() => broker.resolve(1, 'a', row, 'open'))
})

test('late replies after account replacement and a stopped view cannot publish or resurrect offers', async () => {
  const slow = deferred<ReturnType<typeof safePresence>>()
  let source: GatewaySource = { id: 'studio', name: 'Studio', generation: '1', permissions: 'list', read: () => slow.promise, close() {} }
  const broker = new GatewaySourceBroker(() => [source])
  const events: unknown[] = []
  broker.start(1, 'a', rows => events.push(rows))
  await tick()
  source = { ...source, generation: '2' }
  broker.stop(1, 'a')
  const before = events.length
  slow.resolve({ state: 'online', bots: [bot] })
  await tick()
  assert.equal(events.length, before)
})

test('one shared budget bounds four active and 32 pending, coalesces compatible kinds, rechecks queued work', async () => {
  const budget = new ReadBudget()
  const gate = deferred<number>()
  let calls = 0, active = 0, peak = 0
  const read = async () => { calls++; peak = Math.max(peak, ++active); await gate.promise; active--; return 1 }
  const tasks = Array.from({ length: 36 }, (_, i) => budget.read('source-' + i, read))
  const duplicates = Array.from({ length: 10 }, () => budget.read('source-0', read))
  await tick()
  assert.equal(calls, 4)
  await assert.rejects(budget.read('overflow', read), /busy/i)
  gate.resolve(1)
  await Promise.all([...tasks, ...duplicates])
  assert.equal(calls, 36)
  assert.equal(peak, 4)
})

test('in-flight read and explicit background owner retain transport after the last view closes', async () => {
  const gate = deferred<ReturnType<typeof safePresence>>()
  let closes = 0
  const broker = new GatewaySourceBroker(() => [{ id: 'studio', name: 'Studio', generation: '1', permissions: 'list', read: () => gate.promise, close() { closes++ } }])
  const release = broker.retain('studio')
  broker.start(1, 'a', () => {})
  await tick()
  broker.stop(1, 'a')
  assert.equal(closes, 0)
  gate.resolve({ state: 'online', bots: [] })
  await tick()
  assert.equal(closes, 0)
  release()
  assert.equal(closes, 1)
})

test('lost transport clears rows and revokes offers before one bounded recovery batch', async () => {
  let reads = 0
  const updates: string[] = []
  const broker = new GatewaySourceBroker(() => [{id:'studio', name:'Studio', generation:'1', permissions:'list',
    read:async () => { reads++; return {state:'online', bots:[bot]} }, close() {}}], undefined, undefined,
    (_id,value) => updates.push(value.state))
  broker.start(1, 'a', () => {})
  await tick()
  const old = broker.snapshot(1, 'a')[0].bots[0].row
  broker.refresh(1, 'a')
  await tick()
  const stable = broker.snapshot(1, 'a')[0].bots[0].row
  assert.equal(old, stable, 'unchanged publication preserves offered row')
  broker.offline('studio')
  assert.deepEqual(broker.snapshot(1, 'a')[0].bots, [])
  assert.throws(() => broker.resolve(1, 'a', old, 'open'))
  await broker.reconnected('studio')
  assert.equal(reads, 3, 'initial, explicit refresh, and one recovery batch')
  assert.equal(broker.snapshot(1, 'a')[0].bots.length, 1)
  assert.notEqual(broker.snapshot(1, 'a')[0].bots[0].row, old)
  assert.deepEqual(updates, ['online','online','offline','online'])
  broker.stop(1, 'a')
})

test('closing the last view cancels queued reads, but a joined picker keeps its read alive', async () => {
  const budget = new ReadBudget()
  const gate = deferred<number>()
  const busy = Array.from({length:4}, (_,i) => budget.read('busy-'+i, () => gate.promise))
  let reads = 0, closes = 0
  const source: GatewaySource = {id:'studio', name:'Studio', generation:'1', permissions:'list',
    read:async () => { reads++; return {state:'online' as const, bots:[bot]} }, close() {closes++}}
  const broker = new GatewaySourceBroker(() => [source], budget)
  broker.start(1, 'a', () => {})
  broker.stop(1, 'a')
  gate.resolve(1)
  await Promise.all(busy)
  await tick()
  assert.equal(reads, 0)
  assert.equal(closes, 1)

  const slow = deferred<ReturnType<typeof safePresence>>()
  source.read = () => { reads++; return slow.promise }
  broker.start(1, 'b', () => {})
  const picker = broker.read('studio')
  broker.stop(1, 'b')
  slow.resolve({state:'online', bots:[bot]})
  assert.equal((await picker).bots.length, 1)
  assert.equal(reads, 1)
  assert.equal(closes, 2)
})
