import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NotificationRoutes, type RestoredAlert } from '../electron/notificationRoutes'
import { QuitReminders, reminderKey } from '../electron/quitReminders'
import { planReminders } from '../src/shared/taskReminders'
import type { Notice } from '../src/shared/notifications'

const ctx = { gateway: 'studio', scope: 'a'.repeat(64), generation: () => 'first' }
// A notice saved by an older version may still carry a decision.
const notice: Notice & { decision: unknown } = {
  profile: 'jasper',
  sid: 'example-session',
  eventId: 'private-event',
  title: 'Sample name',
  detail: 'Private preview',
  category: 'approvals',
  decision: {
    id: 'request',
    generation: 1,
    review: 'Private command',
    frame: 'private frame',
    choices: ['once', 'deny'],
  },
}
function sample(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-notification-check-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text).reverse(),
    decryptString: (data: Buffer) => Buffer.from(data).reverse().toString(),
  }
  const paths: { gateway: string; route: RestoredAlert }[] = []
  const removed: string[] = []
  const create = () =>
    new NotificationRoutes(
      dir,
      cipher,
      (ids) => removed.push(...ids),
      (gateway, scope, route) => {
        if (scope !== ctx.scope) return false
        paths.push({ gateway, route })
        return true
      },
    )
  function read() {
    const saved = readFileSync(join(dir, 'notification-routes.bin'))
    assert.doesNotMatch(saved.toString(), /jasper|example-session/)
    return cipher.decryptString(saved)
  }
  return { dir, cipher, paths, removed, read, create }
}
test('Mac relaunch uses only a saved opaque id and never restores a notification decision or its text', (t) => {
  const s = sample(t),
    first = s.create()
  const save = first.bind(ctx)
  const id = save.remember(notice)
  assert(id)
  assert.equal(save.remember(notice), false)
  assert.match(id, /^hq\.notice\.[a-f0-9-]{36}$/)
  assert.doesNotMatch(s.read(), /Sample name|Private|private-event|private frame|command|request|once|deny/)
  const next = s.create()
  next.load()
  assert(!next.activate('example-session'))
  assert(next.activate(id))
  assert(!next.activate(id))
  assert.equal(s.paths.length, 1)
  assert.equal(s.paths[0].route.sid, notice.sid)
  assert(!('decision' in s.paths[0].route))
  first.forget(ctx.gateway)
})
test('an alert for a browser, call or update still opens its place after a relaunch', (t) => {
  const s = sample(t),
    first = s.create()
  const book = first.bind(ctx)
  const call = book.remember({ ...notice, category: 'questions', open: 'call', item: 'call-1' })
  const update = book.remember({
    profile: 'default',
    title: 'Private',
    detail: 'Private',
    category: 'work',
    open: 'update',
  })
  assert(call && update)
  assert.doesNotMatch(s.read(), /Private/)
  const next = s.create()
  next.load()
  assert(next.activate(call))
  assert(next.activate(update))
  assert.deepEqual(
    s.paths.map(({ route }) => [route.open, route.item]),
    [
      ['call', 'call-1'],
      ['update', undefined],
    ],
  )
  first.forget(ctx.gateway)
})
test('restored clicks are one-use and clearing a Bot does not withdraw a namesake on another account', (t) => {
  const s = sample(t),
    routes = s.create()
  const book = routes.bind(ctx)
  const id = book.remember(notice)
  const other = routes.bind({ ...ctx, gateway: 'office' }).remember(notice)
  assert(id && other && id !== other)
  book.clear({ profile: notice.profile, sid: notice.sid })
  assert.deepEqual(s.removed, [id])
  const restored = Object.assign(new EventEmitter(), { id: other })
  assert(routes.attach(restored))
  restored.emit('action', {}, 0)
  restored.emit('click')
  restored.emit('reply', {}, 'text')
  assert.equal(s.paths.length, 1)
  assert.equal(s.paths[0].gateway, 'office')
  assert.equal(s.paths[0].route.profile, 'jasper')
})
test('stale and removed subjects, timed-out actions, updated deliveries, tests and locked storage cannot navigate', (t) => {
  const s = sample(t),
    routes = s.create()
  let generation = 'v1'
  const c = { ...ctx, generation: () => generation }
  const book = routes.bind(c)
  const old = book.remember(notice)
  assert(old)
  generation = 'v2'
  routes.bind(c)
  assert(!routes.activate(old))
  const item = { ...notice, category: 'inbox' as const, delivery: true }
  const first = book.remember(item)
  const updated = book.remember({ ...item, detail: 'Updated' })
  assert(first && updated)
  book.clear({ profile: notice.profile })
  assert(!routes.activate(first))
  book.clear({ includeReminders: true })
  assert(!routes.activate(updated))
  const account = book.remember(notice)
  assert(account)
  routes.forget(c.gateway)
  assert(!routes.activate(account))
  assert(!book.remember({ ...notice, test: true }))
  assert(!book.remember({ ...notice, expires: Date.now() - 1 }))
  const stale = book.remember(notice)
  assert(stale)
  s.cipher.isEncryptionAvailable = () => false
  const blocked = s.create()
  blocked.load()
  assert(!blocked.activate(stale))
  assert(!blocked.bind(c).remember(notice))
  assert.deepEqual(s.paths, [])
  s.cipher.isEncryptionAvailable = () => true
  routes.forget(c.gateway)
})
test('a quit-time reminder links only to a matching current task and deadline without a second alert', async (t) => {
  const s = sample(t)
  const keyfile = join(s.dir, 'scheduled-reminders.json')
  const at = Math.floor((Date.now() - 15 * 60000) / 1000) * 1000
  const current = { id: 'sample', at, title: 'Paper proof' }
  const old = { ...current, id: 'moved' }
  const key = reminderKey(current)
  const other = reminderKey(old)
  writeFileSync(keyfile, JSON.stringify([key, other]))
  const receipts = new QuitReminders({ syncTasks: async () => [] }, keyfile)
  assert(receipts.accepts(key))
  assert(!receipts.accepts('sample'))
  assert(!receipts.resolve(key).ready)
  const plan = planReminders(
    [{ id: current.id, due: new Date(at).toISOString(), title: current.title, alert: 0 }],
    [],
    'UTC',
    Date.now(),
  )
  assert.deepEqual(plan.send, [])
  assert.deepEqual(await receipts.refresh(plan.schedule), [current.id])
  assert.deepEqual(receipts.resolve(key), { ready: true, task: 'sample' })
  assert(!receipts.accepts(key))
  assert(!receipts.resolve(other).task)
  assert(!receipts.resolve('unknown').task)
})
