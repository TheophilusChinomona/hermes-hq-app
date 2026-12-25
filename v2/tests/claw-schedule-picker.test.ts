import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  compose,
  customRecurrence,
  frequencyOf,
  nextRun,
  onceInput,
  onceValue,
  scheduleSummary,
  skipNote,
  switchTo,
  timeFields,
} from '../src/shared/clawSchedule'
import { uiText } from '../src/shared/localization'

test('an expression opens on the choice that can say all of it, or on Custom', () => {
  for (const [expr, frequency] of [
    ['15 7 * * *', 'daily'],
    ['0 9 * * 1-5', 'weekdays'],
    ['0 9 * * 5,1,7', 'weekly'],
    ['30 6 31 * *', 'monthly'],
    ['12 * * * *', 'hourly'],
    ['*/15 * * * *', 'every-15-minutes'],
    ['2028-06-04T09:00:00Z', 'once'],
    ['every 2h', 'custom'],
    ['0 25 * * *', 'custom'],
    ['0 9 1 * 1', 'custom'],
    ['0 9 * 3 *', 'custom'],
    ['0 9 * * MON', 'custom'],
  ] as const)
    assert.equal(frequencyOf(expr), frequency, expr)
  assert.deepEqual(timeFields('5 6 * * 5,1,7').weekdays, [0, 1, 5])
  assert.equal(compose('weekly', { hour: 6, minute: 5, day: 1, weekdays: [5, 1] }), '5 6 * * 1,5')
})
test('changing the frequency keeps the time, and Custom keeps the expression', () => {
  assert.equal(switchTo('weekdays', '20 7 * * *'), '20 7 * * 1-5')
  assert.equal(switchTo('hourly', '20 7 * * *'), '20 * * * *')
  assert.equal(switchTo('custom', '20 7 * * *'), '20 7 * * *')
  const once = switchTo('once', '20 7 * * *', new Date(2028, 5, 4, 12))
  assert.equal(onceInput(once), '2028-06-05T07:20')
  assert.equal(onceValue(onceInput(once)), once)
  assert.equal(onceValue(''), '')
})
test('phrases match the iPhone and never read part of a longer entry', () => {
  for (const [phrase, expr] of [
    ['every hour', '0 * * * *'],
    ['Weekdays at 9am', '0 9 * * 1-5'],
    ['every monday at 8:30', '30 8 * * 1'],
    ['weekends', '0 9 * * 0,6'],
    ['every night at 9', '0 21 * * *'],
    ['every 15 minutes', '*/15 * * * *'],
    ['monthly at 12 a.m.', '0 0 1 * *'],
  ])
    assert.equal(customRecurrence(phrase), expr, phrase)
  for (const phrase of ['check ink every day', 'every hour at 9', 'daily at 25', 'daily at 13pm', 'tomorrow'])
    assert.equal(customRecurrence(phrase), undefined, phrase)
})
test('the first run follows the chosen zone across a clock change', () => {
  const at = (iso: string) => Date.parse(iso)
  const next = (expr: string, zone: string, now: string) =>
    new Date(nextRun(expr, zone, at(now))!).toISOString()
  assert.equal(next('0 9 * * *', 'America/Chicago', '2028-01-10T14:00:00Z'), '2028-01-10T15:00:00.000Z')
  assert.equal(next('0 9 * * *', 'America/Chicago', '2028-07-10T14:30:00Z'), '2028-07-11T14:00:00.000Z')
  assert.equal(next('30 6 31 * *', 'UTC', '2028-02-01T00:00:00Z'), '2028-03-31T06:30:00.000Z')
  assert.equal(nextRun('0 9 * * *', 'Nowhere/Land'), undefined)
  assert.equal(nextRun('0 9 31 2 *', 'UTC'), undefined)
  assert.equal(skipNote('0 9 31 * *'), 'Months without day 31 skip this run.')
  // A date being typed keeps a whole year, or the field would drop it.
  assert.match(onceInput('0002-12-24T12:00:00Z'), /^0002-/)
  const begin = performance.now()
  nextRun('* * * * *', 'America/Chicago', at('2028-01-10T05:30:00Z'))
  assert.ok(performance.now() - begin < 60)
})
test('the summary says every choice, in the words and clock it is given', () => {
  for (const [expr, words] of [
    ['0 9 * * *', 'Every day at 9:00 AM'],
    ['30 13 * * 1-5', 'Weekdays at 1:30 PM'],
    ['0 9 * * 1', 'Every Monday at 9:00 AM'],
    ['0 9 * * 1,5', 'Every Mon and Fri at 9:00 AM'],
    ['0 9 * * 0,6', 'Weekends at 9:00 AM'],
    ['0 9 3 * *', 'Monthly on day 3 at 9:00 AM'],
    ['0 * * * *', 'At the top of every hour'],
    ['5 * * * *', 'Every hour at :05'],
    ['*/15 * * * *', 'Every 15 minutes'],
    ['every 2h', ''],
  ])
    assert.equal(scheduleSummary(expr), words)
  assert.equal(
    scheduleSummary(
      '0 9 * * 1',
      (s) => uiText(s, 'zh-Hans'),
      () => '09:00',
    ),
    '每星期一 09:00',
  )
  assert.equal(
    skipNote('0 9 31 * *', (s) => uiText(s, 'zh-Hant')),
    '沒有 31 日的月份會略過這次執行。',
  )
})
