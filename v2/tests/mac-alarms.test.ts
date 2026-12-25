import test from 'node:test'
import assert from 'node:assert/strict'
import {
  alarmTime,
  MacAlarms,
  nextRing,
  repeatDays,
  stamp,
  validAlarms,
  type StoredAlarm,
} from '../electron/macAlarms'
import { mailDraft, requestOf, scopesFor, accessWire } from '../electron/macRequests'
import { draftNotice } from '../src/shared/draftNotice'

type Data = Record<string, any>
function clock(start = new Date(2026, 11, 24, 9, 0).getTime()) {
  const host = {
    now: start,
    saved: undefined as StoredAlarm[] | undefined,
    locked: false,
    rung: [] as { id: string; title: string; stop: () => void; silenced: boolean }[],
    backups: [] as { key: string; at: number; title: string }[][],
  }
  const open = () =>
    new MacAlarms({
      file: {
        read: () => structuredClone(host.saved),
        write: (rows) => {
          if (host.locked) throw Error('locked')
          assert.ok(validAlarms(rows))
          host.saved = structuredClone(rows)
        },
      },
      ring: ({ id, title }, stopped) => {
        const row = { id, title, stop: stopped, silenced: false }
        host.rung.push(row)
        return () => {
          row.silenced = true
          stopped()
        }
      },
      backup: (rows) => {
        host.backups.push(rows)
      },
      changed: () => {},
      now: () => host.now,
    })
  let alarms = open()
  return {
    host,
    get alarms() {
      return alarms
    },
    ask: (op: string, args: Data = {}, owner = 'one') =>
      alarms.answer(owner, 'otto', op, args) as { status: string; error?: string; result: Data },
    reopen: () => {
      alarms.close()
      alarms = open()
      alarms.start()
    },
    close: () => alarms.close(),
  }
}

test('times and days are read exactly as the iPhone reads them', () => {
  assert.deepEqual(['07:30', '7:5', '24:00', '07:60', '0730', '07:30:00', 730].map(alarmTime), [
    { hour: 7, minute: 30 },
    { hour: 7, minute: 5 },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  ])
  assert.deepEqual(repeatDays('Weekends'), ['sat', 'sun'])
  assert.deepEqual(repeatDays(' Thurs '), ['thu'])
  assert.equal(repeatDays('monthly'), undefined)
  // Thursday, 24 December 2026.
  const now = new Date(2026, 11, 24, 9, 0)
  assert.equal(nextRing(9, 0, [], now), new Date(2026, 11, 25, 9, 0).getTime())
  assert.equal(nextRing(9, 1, [], now), new Date(2026, 11, 24, 9, 1).getTime())
  assert.equal(nextRing(8, 0, ['thu'], now), new Date(2026, 11, 31, 8, 0).getTime())
  assert.match(stamp(now.getTime()), /^2026-12-24T09:00:00(?:Z|[+-]\d\d:\d\d)$/)
})

test('a Bot sets, lists and cancels alarms of its own gateway only', (t) => {
  const a = clock()
  t.after(a.close)
  const alarm = a.ask('alarms.set', { time: '7:30', label: ' Proofs ', repeat: ['fri', 'monday'] }).result
    .alarm
  assert.deepEqual(
    { ...alarm, id: '' },
    {
      id: '',
      time: '07:30',
      label: 'Proofs',
      repeat: ['mon', 'fri'],
      next: stamp(new Date(2026, 11, 25, 7, 30).getTime()),
    },
  )
  const { timer } = a.ask('alarms.timer', { seconds: 90 }).result
  assert.deepEqual([timer.label, timer.ends], ['', stamp(a.host.now + 90000)])
  assert.deepEqual(a.ask('alarms.list').result, {
    count: 2,
    alarms: [
      { id: timer.id, kind: 'timer', label: '', state: 'scheduled', ends: timer.ends },
      {
        id: alarm.id,
        kind: 'alarm',
        label: 'Proofs',
        state: 'scheduled',
        time: '07:30',
        repeat: ['mon', 'fri'],
      },
    ],
  })
  assert.equal(a.ask('alarms.list', {}, 'two').result.count, 0)
  assert.equal(a.ask('alarms.cancel', { id: alarm.id }, 'two').error, 'That alarm wasn’t found.')
  assert.deepEqual(a.ask('alarms.cancel', { id: alarm.id }).result, { cancelled: alarm.id })
  assert.equal(a.ask('alarms.set', { time: '25:00' }).error, '“time” must be a 24-hour time, like “07:30.”')
  assert.match(a.ask('alarms.set', { time: '07:30', repeat: ['monthly'] }).error!, /“monthly” isn’t one/)
  for (const seconds of [0, 86401, 1.5, '60'])
    assert.match(a.ask('alarms.timer', { seconds }).error!, /between 1 and 86400/)
  a.host.locked = true
  assert.equal(a.ask('alarms.timer', { seconds: 5 }).error, 'The timer couldn’t be set.')
  assert.equal(a.ask('alarms.list').result.count, 1)
})

test('an alarm rings until it is stopped, and a repeating one waits for its next day', (t) => {
  const a = clock()
  t.after(a.close)
  a.ask('alarms.timer', { seconds: 60, label: 'Tea' })
  const daily = a.ask('alarms.set', { time: '09:01', repeat: ['daily'] }).result.alarm.id
  assert.equal(a.host.backups.at(-1)!.length, 8)
  a.host.now += 61000
  a.alarms.check()
  a.alarms.check()
  assert.deepEqual(a.host.rung.map((row) => row.title).sort(), ['Alarm', 'Tea'])
  assert.deepEqual(
    a.ask('alarms.list').result.alarms.map((row: Data) => row.state),
    ['alerting', 'alerting'],
  )
  // HQ is ringing, so macOS gives its copies back.
  assert.equal(a.host.backups.at(-1)!.length, 0)
  a.host.rung.find((row) => row.title === 'Tea')!.stop()
  assert.throws(() => a.alarms.stop('two', daily), /wasn’t found/)
  a.alarms.stop('one', daily)
  assert.deepEqual(
    a.alarms.view('one').map((row) => [row.id, row.ringing, row.at]),
    [[daily, false, new Date(2026, 11, 25, 9, 1).getTime()]],
  )
})

test('what passed while HQ was closed or the Mac slept is not rung late', (t) => {
  const a = clock()
  t.after(a.close)
  a.ask('alarms.timer', { seconds: 60 })
  const daily = a.ask('alarms.set', { time: '09:30', repeat: ['daily'] }).result.alarm.id
  a.host.now += 3 * 3600_000
  a.reopen()
  assert.equal(a.host.rung.length, 0)
  assert.deepEqual(
    a.alarms.view('one').map((row) => row.id),
    [daily],
  )
  a.host.now = new Date(2026, 11, 25, 9, 45).getTime()
  a.alarms.check()
  assert.equal(a.host.rung.length, 0)
  assert.equal(a.alarms.view('one')[0].at, new Date(2026, 11, 26, 9, 30).getTime())
  a.host.now = new Date(2026, 11, 26, 9, 35).getTime()
  a.alarms.check()
  assert.equal(a.host.rung.length, 1)
  a.alarms.forget('one')
  assert.ok(a.host.rung[0].silenced)
  assert.deepEqual(a.host.saved, [])
})

test('a missed alarm is dropped once, even when the list cannot be saved', () => {
  const a = clock()
  a.alarms.answer('one', 'otto', 'alarms.timer', { seconds: 60, label: 'Missed' })
  a.alarms.answer('one', 'otto', 'alarms.set', { time: '09:05', repeat: ['daily'], label: 'Daily' })
  a.host.now += 3 * 3600_000
  a.host.locked = true
  a.alarms.check()
  assert.equal(a.host.rung.length, 0)
  const left = a.alarms.view('one')
  assert.deepEqual(
    left.map((row) => row.label),
    ['Daily'],
  )
  assert.ok(left[0].at > a.host.now)
  a.alarms.close()
})

test('a long text draft keeps what the iPhone keeps', () => {
  const draft = mailDraft(
    requestOf({
      id: 'b'.repeat(32),
      profile: 'ivy',
      op: 'drafts.create',
      created: 1,
      args: {
        kind: 'text',
        to: Array.from({ length: 25 }, (_, i) => '555-01' + String(i).padStart(2, '0')),
        body: ' ' + 'a'.repeat(13_000),
      },
    })!,
  )
  assert.deepEqual([draft.to.length, draft.body.length], [20, 10_000])
})

test('text drafts and email drafts are shared separately, and alarms need their own switch', () => {
  const sample = (op: string, args: Data) =>
    requestOf({ id: 'a'.repeat(32), profile: 'ivy', op, created: 1, args })!
  const text = sample('drafts.create', {
    kind: 'text',
    to: ['555-0100', ' '],
    cc: ['x'],
    subject: 'ignored',
    body: 'On my way.',
  })
  assert.deepEqual(scopesFor(text, ['drafts.email'], true), [])
  assert.deepEqual(scopesFor(text, ['drafts.text'], true), ['text'])
  assert.deepEqual(scopesFor(sample('drafts.create', { kind: 'email' }), ['drafts.text'], true), [])
  const draft = mailDraft(text)
  assert.deepEqual(
    [draft.kind, draft.to, draft.cc, draft.subject, draft.body],
    ['text', ['555-0100'], [], '', 'On my way.'],
  )
  for (const patch of [
    { to: [] },
    { body: ' ' },
    { to: ['a\nb'] },
    { attachments: [{ name: 'a.txt', data: 'YQ==' }] },
  ])
    assert.throws(() => mailDraft(sample('drafts.create', { ...text.args, ...patch })))
  assert.equal(draftNotice(draft, 'Ivy', true).title, 'Ivy wrote a text message')
  assert.deepEqual(accessWire(['alarms.set', 'drafts.text']), {
    alarms: { set: true },
    drafts: { email: false, text: true },
  })
  assert.deepEqual(scopesFor(sample('alarms.list', {}), ['drafts.text'], true), [])
  assert.deepEqual(scopesFor(sample('alarms.list', {}), ['alarms.set'], true), ['set'])
})
