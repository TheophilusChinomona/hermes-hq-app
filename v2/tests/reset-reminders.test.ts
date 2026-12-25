import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ResetReminders, type ResetReminder } from '../electron/resetReminders'

const now = 1_800_000_000_000
function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  const dir = mkdtempSync(join(tmpdir(), 'hq-reset-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'usage-reminders.json'),
    shown: ResetReminder[] = []
  return {
    file,
    shown,
    open: (driver?: ConstructorParameters<typeof ResetReminders>[2]) =>
      new ResetReminders(file, (row) => shown.push(row), driver),
  }
}
const set = (id: string, at = now + 60000) => ({
  action: 'set' as const,
  id,
  at,
  title: 'Weekly Has Reset',
  body: 'Example: your weekly allowance is full again.',
})

test('a reminder shows once at the reset, belongs to its gateway and can be cancelled', async (t) => {
  const { open, shown, file } = setup(t),
    reminders = open()
  assert.deepEqual(await reminders.run('a', set('week'), ['week', 'day']), { set: ['week'] })
  assert.deepEqual(await reminders.run('b', { action: 'list' }, ['week']), { set: [] })
  assert.doesNotMatch(readFileSync(file, 'utf8'), /"week"/)
  await reminders.run('a', set('day'), ['day'])
  assert.deepEqual(await reminders.run('a', { action: 'cancel', id: 'day' }, ['week', 'day']), {
    set: ['week'],
  })
  t.mock.timers.tick(60001)
  assert.deepEqual(
    shown.map((row) => row.title),
    ['Weekly Has Reset'],
  )
  assert.deepEqual(await reminders.run('a', { action: 'list' }, ['week']), { set: [] })
})
test('a reminder that passed while HQ was closed shows at the next launch, within a day', async (t) => {
  const { open, shown } = setup(t)
  await open().run('a', set('week', now + 100))
  const later = open()
  t.mock.timers.setTime(now + 3600000)
  later.start()
  assert.equal(shown.length >= 1, true)
})
test('macOS holds the reminders, and a refusal keeps nothing', async (t) => {
  const { open, shown } = setup(t),
    batches: { prefix: string; ask: boolean; keep: string[]; schedule: ResetReminder[] }[] = []
  let allowed = true
  const reminders = open({
    syncTasks: async (json) => {
      const b = JSON.parse(json)
      batches.push(b)
      return allowed ? b.schedule.map((row: ResetReminder) => row.key) : []
    },
  })
  await reminders.run('a', set('week'), ['week'])
  assert.equal(batches[0].prefix, 'hq.usage.')
  assert.match(batches[0].schedule[0].key, /^hq\.usage\.[a-f0-9]{64}$/)
  allowed = false
  assert.deepEqual(await reminders.run('a', set('day'), ['week', 'day']), { set: ['week'], denied: true })
  t.mock.timers.tick(60001)
  assert.deepEqual(shown, [])
})
test('renderer input is checked', async (t) => {
  const reminders = setup(t).open()
  for (const q of [
    set('week', now - 1),
    set('week', NaN),
    set(''),
    { ...set('x'), title: 'a\nb' },
    set('week', now + 500 * 86400000),
    { action: 'erase' },
  ] as never[])
    await assert.rejects(reminders.run('a', q))
})
