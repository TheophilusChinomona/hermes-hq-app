import assert from 'node:assert/strict'
import test from 'node:test'
import { quickGoal, quickTask, taskCalendar } from '../src/shared/taskSchedule'
import { normalizeTaskList, serializeTaskFields } from '../src/shared/tasks'

// Wednesday, 9:41 AM in the selected zone, irrespective of the worker's clock.
const chicago = taskCalendar('en-US', 'America/Chicago', new Date('2026-11-04T15:41:00Z'))

test('quick entry reads a schedule after quantities without turning ordinary words into fields', () => {
  const preview = quickTask('Bring 2 samples every Thursday at 3 #Press #press !high', chicago)
  assert.deepEqual(preview?.fields, {
    title: 'Bring 2 samples',
    due: '2026-11-05T15:00:00-06:00',
    repeat: 'weekly',
    tags: ['Press'],
    priority: 1,
  })
  assert.equal(preview?.summary, 'Tomorrow · 3:00 PM · weekly · High priority · #Press')
  assert.deepEqual(serializeTaskFields(preview?.fields), preview?.fields)
  assert.deepEqual(quickTask('Send weekly report Friday at noon', chicago)?.fields, {
    title: 'Send weekly report',
    due: '2026-11-06T12:00:00-06:00',
  })
  assert.deepEqual(quickTask('Review every Monday #234 P1 tomorrow', chicago, false, ['daily'])?.fields, {
    title: 'Review every Monday #234 P1',
    due: '2026-11-05',
  })
  const legacy = normalizeTaskList({ tasks: [] })
  assert.equal(quickTask('Review every Monday', chicago, legacy.fields, legacy.repeats), undefined)
  for (const line of [
    'Send weekly report',
    'Study for SAT',
    'Buy sun cream',
    'Ask May about the venue',
    'Order 2a fuses',
    'Bring 1/2 gallon of paint',
    'Measure 3/4 inch',
    'Read chapter 12',
    'Review https://studio.example/#brief',
    'tomorrow at 3',
  ])
    assert.equal(quickTask(line, chicago), undefined, line)
})

test('a new goal can use a day from the end of its title without taking task-only fields', () => {
  assert.deepEqual(quickGoal('Run a 10K by May 3', chicago), { title: 'Run a 10K', due: '2027-05-03' })
  assert.deepEqual(quickGoal('Package #1 before next week', chicago), {
    title: 'Package #1',
    due: '2026-11-11',
  })
  assert.deepEqual(quickGoal('Review Friday feedback by Monday', chicago), {
    title: 'Review Friday feedback',
    due: '2026-11-09',
  })
  for (const title of [
    'Meet every Monday',
    'Review at 5pm',
    'by tomorrow',
    'Bind by 2027-02-29',
    'Ship P1 #paper',
  ])
    assert.equal(quickGoal(title, chicago), undefined)
})

test('quick entry uses the local next occurrence for a time alone and respects explicit days', () => {
  for (const [words, due] of [
    ['at 9', '2026-11-05T09:00:00-06:00'],
    ['9:41 am', '2026-11-05T09:41:00-06:00'],
    ['9:42a', '2026-11-04T09:42:00-06:00'],
    ['at 5:30', '2026-11-04T17:30:00-06:00'],
    ['17:00', '2026-11-04T17:00:00-06:00'],
    ['tonight', '2026-11-04T20:00:00-06:00'],
    ['today at 7am', '2026-11-04T07:00:00-06:00'],
    ['tmrw at 12 am', '2026-11-05T00:00:00-06:00'],
    ['on Monday at 2:30pm', '2026-11-09T14:30:00-06:00'],
    ['Wed', '2026-11-11'],
    ['next Friday', '2026-11-13'],
    ['next week', '2026-11-11'],
    ['in three days', '2026-11-07'],
    ['in 2 weeks', '2026-11-18'],
    ['in a month', '2026-12-04'],
    ['Nov 20', '2026-11-20'],
    ['20th November', '2026-11-20'],
    ['11/20/26', '2026-11-20'],
    ['Jan 5', '2027-01-05'],
    ['2027-01-15 at 9 am', '2027-01-15T09:00:00-06:00'],
  ]) {
    assert.deepEqual(
      quickTask('Call 3 suppliers ' + words, chicago)?.fields,
      { title: 'Call 3 suppliers', due },
      words,
    )
  }
  assert.deepEqual(quickTask('Bind copies every Wednesday', chicago)?.fields, {
    title: 'Bind copies',
    due: chicago.today,
    repeat: 'weekly',
  })
  assert.deepEqual(quickTask('Bind copies monthly', chicago)?.fields, {
    title: 'Bind copies',
    due: chicago.today,
    repeat: 'monthly',
  })
})

test('quick entry crosses changes of clock, month and year without silently inventing a deadline', () => {
  const spring = taskCalendar('en-US', 'America/Chicago', new Date('2027-03-14T04:00Z'))
  const fall = taskCalendar('en-US', 'America/Chicago', new Date('2027-11-07T03:00Z'))
  assert.equal(quickTask('Read proofs 9am', spring)?.fields.due, '2027-03-14T09:00:00-05:00')
  assert.equal(quickTask('Read proofs 9am', fall)?.fields.due, '2027-11-07T09:00:00-06:00')
  assert.equal(quickTask('Read proofs tomorrow at 2:30am', spring), undefined)
  assert.equal(quickTask('Read proofs 2027-02-29 at 3pm', spring), undefined)
  assert.equal(quickTask('Read proofs 02/31/2027 at 3pm', spring), undefined)
  const january = taskCalendar('en-US', 'Pacific/Auckland', new Date('2028-01-30T12:00Z'))
  assert.equal(quickTask('Read proofs next month', january)?.fields.due, '2028-02-29')
  assert.equal(quickTask('Read proofs in 13 months', january)?.fields.due, '2029-02-28')
  assert.throws(() => spring.stamp(spring.today, '24:00'), /valid time/)
})
