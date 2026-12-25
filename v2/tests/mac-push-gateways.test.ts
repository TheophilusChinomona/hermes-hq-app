import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MacPush } from '../electron/macPush'
import { MacPushGateways } from '../electron/macPushGateways'
import type { HttpRequest } from '../electron/gatewayHttp'
import type { GatewaySnapshot } from '../src/shared/gateways'

const topic = 'com.hqbot.preview2.mac'
const scope = (id: string) =>
  createHash('sha256')
    .update('scope:' + id)
    .digest('hex')
const online = (extra: Partial<GatewaySnapshot> = {}): GatewaySnapshot => ({
  state: 'online',
  bots: [],
  markers: [
    { profile: 'otto', mutedUntil: 0, through: 5, unread: true },
    { profile: 'wren', mutedUntil: Number.MAX_SAFE_INTEGER, through: 0, unread: false },
  ],
  alerts: { notifications: true, disabledAlerts: ['questions'] },
  ...extra,
})
type Call = HttpRequest & { gateway: string; closed: boolean }

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-push-all-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text).reverse(),
    decryptString: (data: Buffer) => Buffer.from(data).reverse().toString(),
  }
  const world = {
    gateways: [
      { id: '', name: 'Local Hermes', base: '' },
      { id: 'studio', name: 'Studio', base: 'https://studio.example.com' },
      { id: 'press', name: 'Press', base: 'https://press.example.com' },
    ],
    permission: 'allowed' as 'allowed' | 'denied',
    old: new Set<string>(),
    down: new Set<string>(),
    asleep: new Set<string>(),
    locked: new Set<string>(),
    calls: [] as Call[],
    live: 0,
  }
  const http = (gateway: string, closed: boolean) => async (q: HttpRequest) => {
    world.calls.push({ ...q, gateway, closed })
    if (world.down.has(gateway)) throw Error('secret transport detail')
    if (!q.method && world.old.has(gateway)) throw Object.assign(Error('missing'), { status: 404 })
    return q.method ? { ok: true } : { ok: true, seal: true, macProjectNotify: true, macPushTopics: [topic] }
  }
  const create = () => {
    const push = new MacPush(
      dir,
      cipher,
      {
        pushTopic: () => topic,
        pushPermission: async () => world.permission,
        observePush() {},
        localPush: () => false,
        register: async () => 'b'.repeat(64),
        unregister() {},
      },
      scope,
      () => {},
    )
    const all = new MacPushGateways(dir, cipher, push, {
      gateways: () => world.gateways,
      scope,
      connect: (id) => {
        world.live++
        return { http: http(id, true), close: () => void world.live-- }
      },
      readOnly: (id) => world.locked.has(id),
      sleeping: (id) => world.asleep.has(id),
      generation: () => '',
      changed() {},
    })
    const open = (id: string, snapshot: GatewaySnapshot | undefined = online()) => {
      const binding = all.bind({
        gateway: id,
        scope: scope(id),
        http: http(id, false),
        writable: () => !world.locked.has(id),
        generation: () => '',
        warn() {},
      })
      if (snapshot) binding.presence(snapshot)
      return binding
    }
    return { push, all, open }
  }
  const edits = (method?: string) =>
    world.calls
      .filter((c) => c.method && (!method || c.method === method))
      .map((c) => [c.gateway, c.method, c.closed])
  const states = (all: MacPushGateways, id = 'studio') =>
    Object.fromEntries(all.status(id).gateways.map((row) => [row.name, row.state]))
  return { dir, world, create, edits, states }
}
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve))
}

test('one switch registers open and closed gateways, keeps a closed gateway’s mutes, and removes them all', async (t) => {
  const { dir, world, create, edits, states } = fixture(t)
  const { all, open, push } = create()
  open('')
  open('press').dispose()
  open('studio')
  await settle()
  assert.deepEqual(edits(), [])
  const before = all.status('studio')
  assert(!before.on && before.ready && !before.partial)
  assert.equal((await all.check('studio')).supported, true)
  assert.deepEqual(edits(), [])
  const after = await all.set('studio', true)
  assert(after.on && after.enabled)
  assert.deepEqual(states(all), { 'Local Hermes': 'sending', Studio: 'sending', Press: 'sending' })
  assert.deepEqual(
    edits().sort(),
    [
      ['', 'PUT', false],
      ['press', 'PUT', true],
      ['studio', 'PUT', false],
    ].sort(),
  )
  const press = world.calls.find((c) => c.gateway === 'press' && c.method === 'PUT')!.body as Record<
    string,
    unknown
  >
  assert.deepEqual(press.macProfiles, { otto: 0, wren: Number.MAX_SAFE_INTEGER })
  assert.deepEqual(press.kinds, { turnDone: true, approval: true, input: false, task: true, outside: true })
  assert.equal(world.live, 0)
  assert(
    push.delivers(
      { gateway: 'press', scope: scope('press') },
      { profile: 'otto', title: '', detail: '', category: 'replies' },
    ),
  )
  const disk = readFileSync(join(dir, 'mac-push-gateways.bin')).toString()
  for (const word of ['wren', 'studio', 'press']) assert(!disk.includes(word))
  assert(!JSON.stringify(after).includes(scope('press')))
  const off = await all.set('', false)
  assert(!off.on && !off.pending)
  assert.equal(edits('DELETE').length, 3)
  assert.deepEqual(states(all), { 'Local Hermes': 'off', Studio: 'off', Press: 'off' })
})

test('a closed gateway keeps Outside Chats off', async (t) => {
  const { world, create } = fixture(t)
  const { all, open } = create()
  open('press', online({ alerts: { notifications: true, disabledAlerts: [], outside: false } })).dispose()
  open('studio')
  await all.set('studio', true)
  const kinds = (gateway: string) =>
    (
      world.calls.find((c) => c.gateway === gateway && c.method === 'PUT')!.body as {
        kinds: Record<string, boolean>
      }
    ).kinds
  assert.equal(kinds('press').outside, false)
  assert.equal(kinds('press').turnDone, true)
  assert.equal(kinds('studio').outside, true)
})

test('a gateway that connects later follows the switch, and one without the add-on says so', async (t) => {
  const { world, create, edits, states } = fixture(t)
  const { all, open } = create()
  open('studio')
  world.old.add('press')
  await all.set('studio', true)
  assert.equal(states(all).Press, 'open')
  open('press')
  await settle()
  assert.equal(states(all).Press, 'unsupported')
  assert.equal(all.status('press').detail, '')
  open('', online({ alerts: { notifications: false, disabledAlerts: [] } }))
  await settle()
  assert.equal(states(all)['Local Hermes'], 'alertsOff')
  assert.deepEqual(edits(), [['studio', 'PUT', false]])
  open('')
  await settle()
  assert.deepEqual(edits().at(-1), ['', 'PUT', false])
})

test('a closed gateway that cannot be reached is not counted and is retried after a restart', async (t) => {
  const { world, create, edits, states } = fixture(t)
  const first = create()
  first.open('press').dispose()
  const studio = first.open('studio')
  world.down.add('press')
  const status = await first.all.set('studio', true)
  assert(status.on)
  assert.equal(states(first.all).Press, 'failed')
  assert.doesNotMatch(JSON.stringify(status), /secret/)
  studio.dispose()
  world.down.clear()
  const next = create()
  next.open('studio')
  await next.all.reconcile()
  await settle()
  assert.deepEqual(states(next.all), { Studio: 'sending', Press: 'sending' })
  assert.deepEqual(
    edits('PUT').filter(([id]) => id === 'press'),
    [['press', 'PUT', true]],
  )
  // An unconfirmed removal stays visible and can be tried again from any gateway.
  world.down.add('press')
  const off = await next.all.set('studio', false)
  assert(!off.on && off.pending)
  assert.equal(states(next.all).Press, 'removing')
  world.down.clear()
  assert(!(await next.all.set('studio', false)).pending)
  assert.deepEqual(edits().at(-1), ['press', 'DELETE', true])
})

test('denied permission leaves the switch off and says why', async (t) => {
  const { world, create, edits } = fixture(t)
  const { all, open } = create()
  open('')
  open('studio')
  world.permission = 'denied'
  const status = await all.set('studio', true)
  assert(!status.on && !status.enabled)
  assert.match(status.detail, /System Settings/)
  assert.deepEqual(edits(), [])
  assert.equal((await all.set('studio', false)).detail, '')
})

test('a gateway turned on by an older version stays alone until the owner includes the rest', async (t) => {
  const { create, edits, states } = fixture(t)
  const { all, open, push } = create()
  open('')
  const old = push.bind({
    gateway: 'studio',
    scope: scope('studio'),
    http: async (q) => (q.method ? { ok: true } : { ok: true, seal: true, macPushTopics: [topic] }),
    writable: () => true,
    generation: () => '',
    warn() {},
  })
  old.presence(online())
  await old.set(true)
  old.dispose()
  open('studio')
  await settle()
  await all.reconcile()
  const status = all.status('studio')
  assert(status.on && status.partial)
  assert.deepEqual(states(all), { 'Local Hermes': 'off', Studio: 'sending', Press: 'off' })
  assert(!edits().some(([id]) => id === ''))
  assert(!(await all.set('studio', true)).partial)
  assert.equal(states(all)['Local Hermes'], 'sending')
})

test('a gateway an older version registered keeps its alerts when the rest are included before its window opens', async (t) => {
  const { create, edits, states } = fixture(t)
  const { all, open, push } = create()
  const old = push.bind({
    gateway: 'press',
    scope: scope('press'),
    http: async (q) => (q.method ? { ok: true } : { ok: true, seal: true, macPushTopics: [topic] }),
    writable: () => true,
    generation: () => '',
    warn() {},
  })
  old.presence(online())
  await old.set(true)
  old.dispose()
  open('studio')
  await settle()
  await all.set('studio', true)
  await all.reconcile()
  assert.deepEqual(states(all), { Studio: 'sending', Press: 'sending' })
  assert.deepEqual(edits(), [['studio', 'PUT', false]])
  // The switch still removes it.
  await all.set('studio', false)
  assert.deepEqual(
    edits('DELETE')
      .map(([id]) => id)
      .sort(),
    ['press', 'studio'],
  )
})

test('sleeping, read-only and same-address gateways are never contacted', async (t) => {
  const { world, create, edits, states } = fixture(t)
  world.gateways.push(
    { id: 'twin', name: 'Studio two', base: 'https://studio.example.com' },
    { id: 'nap', name: 'Nap', base: 'https://nap.example.com' },
  )
  const { all, open } = create()
  for (const id of ['twin', 'nap', 'press']) open(id).dispose()
  open('studio')
  world.asleep.add('nap')
  world.locked.add('press')
  await all.set('studio', true)
  assert.deepEqual(states(all), {
    Studio: 'sending',
    'Studio two': 'shared',
    Nap: 'asleep',
    Press: 'readOnly',
  })
  assert.deepEqual(edits(), [['studio', 'PUT', false]])
  all.forget('press')
  world.locked.clear()
  assert.equal(states(all).Press, 'open')
})
