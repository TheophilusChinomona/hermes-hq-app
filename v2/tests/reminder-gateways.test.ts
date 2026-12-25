import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ReminderClaims, ReminderGateways } from '../electron/reminderGateways'
import { reminderKey } from '../electron/quitReminders'
import { reminderReceiptKey } from '../src/shared/taskReminders'

type Batch = { keep: string[]; schedule: { key: string }[]; others: string[] }
function setup(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'hq-gateway-reminders-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  // Behaves like macOS: everything pending goes unless another gateway holds it.
  let pending: string[] = []
  const driver = {
    async syncTasks(json: string) {
      const batch = JSON.parse(json) as Batch
      const added = batch.schedule.map((row) => row.key)
      pending = [...new Set([...pending.filter((key) => batch.others.includes(key)), ...added])]
      return added
    },
  }
  const saved = ['studio', 'annex']
  return {
    root,
    saved,
    open: () => new ReminderGateways(driver, root, () => saved),
    pending: () => pending.toSorted(),
  }
}
const at = Date.now() + 3_600_000
const task = (id: string) => ({ id, title: '', at })
const key = (id: string) => reminderKey(task(id))

test('each gateway schedules its own deadlines without removing the others', async (t) => {
  const { open, pending } = setup(t)
  const all = open()
  await all.for('').refresh([task('home')])
  await all.for('studio').refresh([task('proof')])
  await all.for('annex').refresh([task('paper')])
  await all.quit()
  assert.deepEqual(pending(), [key('home'), key('proof'), key('paper')].toSorted())
  assert.equal(all.find(key('proof')), 'studio')
  assert.equal(all.find(key('home')), '')
  assert.equal(all.find(key('unknown')), undefined)
})

test('opening one gateway after a relaunch leaves the reminders of the closed ones pending', async (t) => {
  const { open, pending } = setup(t)
  const before = open()
  await before.for('').refresh([task('home')])
  await before.for('studio').refresh([task('proof')])
  await before.quit()
  const after = open()
  await after.for('').refresh([task('home')])
  assert.deepEqual(pending(), [key('proof')])
  await after.for('').suspend()
  assert.deepEqual(pending(), [key('home'), key('proof')].toSorted())
})

test('the same gateway saved twice schedules one alert, and a removed gateway takes its reminders with it', async (t) => {
  const { root, open, pending } = setup(t)
  const all = open()
  await all.for('').refresh([task('proof')])
  await all.for('studio').refresh([task('proof'), task('paper')])
  await all.quit()
  assert.equal(pending().length, 2)
  assert(existsSync(join(root, 'gateways', 'studio', 'scheduled-reminders.json')))
  await all.forget('studio')
  assert.deepEqual(pending(), [key('proof')])
  assert.equal(all.find(key('paper')), undefined)
})

test('two windows on one gateway show a deadline once', () => {
  const claims = new ReminderClaims()
  const n = { task: 'proof', title: 'Task reminder', expires: 5000 }
  assert.equal(claims.claim('', n, 1000), true)
  assert.equal(claims.claim('studio', n, 1000), false)
  assert.equal(claims.claim('', n, 1000), true)
  // A new deadline, a withdrawal and other alerts are never held back.
  assert.equal(claims.claim('studio', { ...n, expires: 9000 }, 1000), true)
  assert.equal(claims.claim('studio', { task: 'proof', title: '' }, 1000), true)
  assert.equal(claims.claim('studio', { title: 'New reply' }, 1000), true)
  assert.equal(claims.claim('studio', n, 6000), true)
})

test('receipts belong to one gateway and local Hermes keeps its own', () => {
  assert.equal(reminderReceiptKey({ gatewayId: 'local' }), 'hq.tasks.delivered')
  const remote = reminderReceiptKey({ gatewayName: 'Studio', gatewayId: 'studio' })
  assert.notEqual(remote, reminderReceiptKey({ gatewayName: 'Studio', gatewayId: 'annex' }))
  assert.notEqual(remote, 'hq.tasks.delivered')
})
