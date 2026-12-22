import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CombinedTaskReads, type TaskSource } from '../electron/combinedTasks'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { remoteTasks } from '../electron/remoteTasks'
import type { TaskList } from '../src/shared/tasks'
const list = (title: string): TaskList => ({ rev: 1, tasks: [{ id: 'one', rev: 1, title, status: 'open' }] })
function source(id: string, title = id): TaskSource {
  return { id, name: id, incarnation: id + '-login', current: () => true, read: async () => list(title), open: async () => {} }
}
test('same local IDs remain separate; only offered owner can open a task', async () => {
  const a = source('a'), b = source('b')
  const opened: string[] = []
  a.open = async id => { opened.push('a:' + id) }
  b.open = async id => { opened.push('b:' + id) }
  const reads = new CombinedTaskReads()
  const view = reads.view(() => [a, b])
  const catalog = view.catalog()
  const [first, second] = await Promise.all(catalog.map(row => view.read(row.token)))
  assert.equal(first.list?.tasks[0].title, 'a')
  assert.equal(second.list?.tasks[0].title, 'b')
  await view.open(catalog[1].token, 'one', 1)
  assert.deepEqual(opened, ['b:one'])
  await assert.rejects(view.open(catalog[0].token, 'forged', 1))
  const otherWindow = reads.view(() => [a, b])
  otherWindow.catalog()
  await assert.rejects(otherWindow.read(catalog[0].token))
})
test('offline, disabled and revoked owners never retain tasks or accept late answers', async () => {
  const a = source('a')
  const view = new CombinedTaskReads().view(() => [a])
  const [{ token }] = view.catalog()
  assert.equal((await view.read(token)).list?.tasks.length, 1)
  a.read = async () => ({ ...list('cached on the owner'), offline: true })
  assert.deepEqual(await view.read(token), { state: 'offline' })
  await assert.rejects(view.open(token, 'one', 1))
  a.read = async () => { throw Error('private transport detail') }
  assert.deepEqual(await view.read(token), { state: 'offline' })
  await assert.rejects(view.open(token, 'one', 1))
  a.read = async () => ({ ...list('hidden'), enabled: false })
  assert.deepEqual(await view.read(token), { state: 'disabled' })
  let finish!: (value: TaskList) => void
  a.read = () => new Promise(resolve => { finish = resolve })
  const late = view.read(token)
  await new Promise(resolve => setImmediate(resolve))
  a.current = () => false
  finish(list('must not escape'))
  assert.deepEqual(await late, { state: 'unavailable' })
})
test('coalesces gateways across windows, bounds active reads, keeps permits until transport settles', async () => {
  let active = 0, peak = 0, calls = 0
  const finishes: (() => void)[] = []
  const sources = Array.from({ length: 8 }, (_, i) => ({ ...source(String(i)), read: async () => {
    calls++; active++; peak = Math.max(peak, active)
    await new Promise<void>(resolve => finishes.push(resolve))
    active--; return list(String(i))
  } }))
  const reads = new CombinedTaskReads()
  const a = reads.view(() => sources), b = reads.view(() => sources)
  const pending = [...a.catalog().map(row => a.read(row.token)), ...b.catalog().map(row => b.read(row.token))]
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(active, 4)
  assert.equal(calls, 4)
  finishes.splice(0).forEach(finish => finish())
  await new Promise(resolve => setImmediate(resolve))
  finishes.splice(0).forEach(finish => finish())
  await Promise.all(pending)
  assert.equal(calls, 8)
  assert.equal(peak, 4)
})
test('removed/replaced account invalidates offers, including A → B → A', async () => {
  const a = source('a'), b = { ...source('a'), incarnation: 'new-login' }
  let sources = [a]
  const view = new CombinedTaskReads().view(() => sources)
  const [{ token }] = view.catalog()
  await view.read(token)
  sources = [b]
  await assert.rejects(view.open(token, 'one', 1))
  view.catalog()
  sources = [a]
  await assert.rejects(view.read(token))
})
test('denied, missing add-on and unsupported sources expose one typed status with no content', async () => {
  const a = source('a')
  const view = new CombinedTaskReads().view(() => [a])
  const [{ token }] = view.catalog()
  for (const [code, state] of [[401, 'denied'], [403, 'denied'], [404, 'addon'], [503, 'unavailable'], [0, 'offline']] as const) {
    a.read = async () => { throw new GatewayHttpError(code, 'private response text') }
    assert.deepEqual(await view.read(token), { state })
  }
  const { GatewayConfigurationError } = await import('../vendor/hermes/node/gateway-client')
  a.read = async () => { throw new GatewayConfigurationError('Sign in again.') }
  assert.deepEqual(await view.read(token), { state: 'denied' })
  a.unsupported = true
  a.read = async () => { assert.fail('unsupported source must not read') }
  assert.deepEqual(await view.read(token), { state: 'unsupported' })
})
test('changed revision and sign-out during the detail read refuse routing', async () => {
  const a = source('a')
  let opened = false
  a.open = async () => { opened = true }
  const view = new CombinedTaskReads().view(() => [a])
  const [{ token }] = view.catalog()
  await view.read(token)
  a.read = async () => ({ ...list('changed'), tasks: [{ ...list('changed').tasks[0], rev: 2 }] })
  await assert.rejects(view.open(token, 'one', 1))
  a.read = async () => list('a')
  await view.read(token)
  let finish!: (value: TaskList) => void
  a.read = () => new Promise(resolve => { finish = resolve })
  const pending = view.open(token, 'one', 1)
  await new Promise(resolve => setImmediate(resolve))
  a.current = () => false
  finish(list('a'))
  await assert.rejects(pending)
  assert.equal(opened, false)
})
test('queue admits only 32 waiting sources and rejects excess without a wire read', async () => {
  const finish: (() => void)[] = []
  let calls = 0
  const sources = Array.from({ length: 37 }, (_, i) => ({ ...source(String(i)), read: async () => {
    calls++
    await new Promise<void>(resolve => finish.push(resolve))
    return list(String(i))
  } }))
  const view = new CombinedTaskReads().view(() => sources)
  const catalog = view.catalog()
  const waiting = catalog.slice(0, 36).map(row => view.read(row.token))
  assert.deepEqual(await view.read(catalog[36].token), { state: 'busy' })
  for (let i = 0; i < 9; i++) {
    await new Promise(resolve => setImmediate(resolve))
    finish.splice(0).forEach(resolve => resolve())
  }
  await Promise.all(waiting)
  assert.equal(calls, 36)
})
test('remote primary and Combined Tasks share the available list flight; disabled snapshot is read-only', async () => {
  let calls = 0
  let finish!: (value: Record<string, unknown>) => void
  const service = remoteTasks(async request => {
    assert.equal(request.method, 'GET')
    if (request.path.endsWith('/settings')) return { enabled: true }
    calls++
    return new Promise(resolve => { finish = resolve })
  }, { known: () => true }, () => 'owner')
  await service.probe()
  const primary = service.ops.tasks({ profile: 'default' })
  const combined = service.readSnapshot()
  finish({ rev: 1, tasks: [], settings: { enabled: true } })
  assert.equal(await primary, await combined)
  assert.equal(calls, 1)
  const disabled = remoteTasks(async request => {
    assert.equal(request.method, 'GET')
    return { rev: 1, tasks: [{ id: 'secret', rev: 1, title: 'hidden' }], settings: { enabled: false } }
  }, { known: () => true }, () => 'owner')
  assert.deepEqual(await disabled.readSnapshot(), { rev: 1, enabled: false, tasks: [] })
  await assert.rejects(disabled.ops.taskCreate({ profile: 'default', fields: { title: 'must not write' } }))
})
test('closing the originating view fences an in-flight owner-page open without cancelling its transport', async () => {
  const a = source('a')
  let opened = false
  a.open = async () => { opened = true }
  const view = new CombinedTaskReads().view(() => [a])
  const [{ token }] = view.catalog()
  await view.read(token)
  let finish!: (value: TaskList) => void
  a.read = () => new Promise(resolve => { finish = resolve })
  const pending = view.open(token, 'one', 1)
  await new Promise(resolve => setImmediate(resolve))
  view.clear()
  finish(list('a'))
  await assert.rejects(pending)
  assert.equal(opened, false)
  await assert.rejects(view.read(token))
})
test('closed views do not start queued wire reads; another live window can keep a shared flight', async () => {
  for (const keepSecond of [false, true]) {
    const finish: (() => void)[] = []
    let lastReads = 0
    const sources = Array.from({ length: 5 }, (_, i) => ({ ...source(String(i)), read: async () => {
      if (i === 4) { lastReads++; return list('last') }
      await new Promise<void>(resolve => finish.push(resolve))
      return list(String(i))
    } }))
    const reads = new CombinedTaskReads()
    const first = reads.view(() => sources), second = reads.view(() => sources)
    const pending = first.catalog().map(row => first.read(row.token))
    const rows = second.catalog()
    const other = keepSecond ? second.read(rows[4].token) : undefined
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(finish.length, 4)
    first.clear()
    finish.forEach(resolve => resolve())
    await Promise.all(pending)
    if (other) assert.equal((await other).state, 'online')
    assert.equal(lastReads, keepSecond ? 1 : 0)
  }
})
