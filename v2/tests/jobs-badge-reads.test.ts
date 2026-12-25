import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { DesktopEvent } from '../src/shared/types'

const now = Date.parse('2026-11-20T12:00:00Z')
const bots = ['default', 'ivy', 'otto', 'wren']
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

async function watch(t: TestContext, engine?: 'openclaw') {
  const asked: string[][] = [],
    silent = new Set<string>(),
    listeners = new Set<(event: DesktopEvent) => void>()
  const hq = {
    listen: (receive: (event: DesktopEvent) => void) => {
      listeners.add(receive)
      return () => listeners.delete(receive)
    },
    call: async (_key: string, { profiles }: { profiles: string[] }) => {
      asked.push(profiles)
      return profiles.map((profile) => (silent.has(profile) ? { profile } : { profile, jobs: [] }))
    },
  }
  const values = {
    window: Object.assign(new EventTarget(), { hq }),
    document: Object.assign(new EventTarget(), { hidden: false, visibilityState: 'visible' }),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  }
  for (const [name, value] of Object.entries(values)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, name, prior)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  const [{ watchJobs }, { useHQ }] = await Promise.all([import('../src/jobsBadge'), import('../src/store')])
  useHQ.setState({ host: engine && ({ engine } as never) })
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  const wait = async (ms: number) => {
    t.mock.timers.tick(ms)
    await settle()
  }
  const emit = (event: DesktopEvent) => {
    for (const receive of listeners) receive(event)
  }
  const online = (profile: string) => emit({ kind: 'connection', profile, state: 'online' })
  const drop = (profile: string) => emit({ kind: 'connection', profile, state: 'reconnecting' })
  const stop = watchJobs(bots)
  await settle()
  return { asked, silent, emit, online, drop, wait, stop }
}

test('opening the Bots’ chats does not read every Bot’s jobs again', async (t) => {
  const f = await watch(t)
  assert.deepEqual(f.asked, [bots])
  f.online('default') // The connection that carried the first read.
  for (const bot of bots.slice(1)) {
    await f.wait(6000)
    f.online(bot)
  }
  await f.wait(60_000)
  assert.equal(f.asked.length, 1)
  // The primary connection coming back may have missed changes. A burst is one read.
  for (let i = 0; i < 5; i++) f.online('default')
  await f.wait(2000)
  assert.deepEqual(f.asked.slice(1), [bots])
  await f.wait(299_999)
  assert.equal(f.asked.length, 2)
  await f.wait(1)
  assert.equal(f.asked.length, 3)
  f.stop()
  f.online('default')
  await f.wait(600_000)
  assert.equal(f.asked.length, 3)
})

test('a change reads one Bot, and a Bot that could not answer is read again when it connects', async (t) => {
  const f = await watch(t)
  for (let i = 0; i < 20; i++) f.emit({ kind: 'refresh', profile: 'ivy', jobs: true })
  f.emit({ kind: 'refresh', profile: 'ivy' })
  f.silent.add('wren')
  f.emit({ kind: 'refresh', profile: 'wren', jobs: true })
  await f.wait(2000)
  assert.deepEqual(f.asked.slice(1), [['ivy', 'wren']])
  await f.wait(6000)
  f.silent.clear()
  f.online('otto')
  f.online('wren')
  await f.wait(2000)
  assert.deepEqual(f.asked.slice(2), [['wren']])
  await f.wait(6000)
  f.online('wren')
  await f.wait(60_000)
  assert.equal(f.asked.length, 3)
  f.stop()
})

test('a Bot whose connection dropped is read again when it returns, even just after another read', async (t) => {
  const f = await watch(t)
  await f.wait(6000)
  f.emit({ kind: 'refresh', profile: 'otto', jobs: true })
  await f.wait(2000)
  assert.deepEqual(f.asked.slice(1), [['otto']])
  f.drop('ivy')
  f.online('ivy')
  await f.wait(2000)
  assert.deepEqual(f.asked.slice(2), [['ivy']])
  f.online('ivy')
  await f.wait(60_000)
  assert.equal(f.asked.length, 3)
  f.stop()
})

test('OpenClaw reads its one job list once after its agents reconnect', async (t) => {
  const f = await watch(t, 'openclaw')
  await f.wait(6000)
  for (const bot of bots.slice(1)) f.online(bot)
  await f.wait(60_000)
  assert.equal(f.asked.length, 2)
  f.stop()
})
