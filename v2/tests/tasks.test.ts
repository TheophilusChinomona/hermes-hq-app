import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeTask, normalizeTaskList, serializeTaskFields, type HQTask } from '../src/shared/tasks'
import { taskCalendar, quickTask } from '../src/shared/taskSchedule'
import { taskChange } from '../electron/taskChanges'
import { taskDates, taskDay, taskGroups, taskSummary, type TaskView } from '../src/shared/taskViews'

test('HQ task fields stay separate from gateway-managed data and from unrelated edits', () => {
  const task = {
    id: 'sketch',
    title: 'Review drawing',
    rev: 2,
    steps: [{ id: 'proof', who: 'bot', title: 'Proofread', done: true, private: 'ignored' }],
  }
  const loaded = normalizeTaskList({
    tasks: [task],
    settings: { enabled: false },
    sections: [{ id: 'work', name: 'Work' }, {}, null],
    fields: true,
  })
  assert.equal(loaded.enabled, false)
  assert.equal(loaded.fields, true)
  assert.deepEqual(loaded.sections, [{ id: 'work', name: 'Work', today: true }])
  assert.deepEqual(normalizeTask({ task }), loaded.tasks[0])
  assert.deepEqual(loaded.tasks[0].steps, [{ id: 'proof', who: 'bot', title: 'Proofread', done: true }])
  assert.deepEqual(serializeTaskFields({ steps: task.steps }), { steps: loaded.tasks[0].steps })
  assert.deepEqual(
    serializeTaskFields({
      id: 'other',
      title: ' Title ',
      rev: 4,
      chat: {},
      start_now: true,
      prep: true,
      log: [],
    }),
    { title: 'Title' },
  )
  assert.deepEqual(serializeTaskFields({ due: null, bot: null, section: null }), {
    due: null,
    bot: null,
    section: null,
  })
  for (const fields of [
    {},
    { title: ' ' },
    { bot: '../other' },
    { status: 'working' },
    { keep_open: false },
    { status: 'done', keep_open: true },
    { due: 'yesterday' },
    { steps: [{ id: 'proof', title: ' ' }] },
    { steps: Array(51).fill(task.steps[0]) },
    { tags: Array(11).fill('run') },
    { priority: 4 },
  ]) {
    assert.throws(() => serializeTaskFields(fields))
  }
  assert.deepEqual(serializeTaskFields({ keep_open: true }), { keep_open: true })
  assert.throws(() => normalizeTask({ id: 'hello', title: 'Invalid revision' }))
})

test('HQ task views keep calendar dates local and group Bot-owned work outside the personal day', () => {
  const dates = taskDates('en-US', 'America/Chicago', new Date('2026-12-14T01:00:00Z'))
  assert.equal(dates.day('2026-12-14T02:00:00Z'), '2026-12-13')
  assert.equal(dates.day('2026-12-14'), '2026-12-14')
  const task = (id: string, fields: Partial<HQTask> = {}): HQTask => ({
    id,
    rev: 1,
    title: id,
    who: 'me',
    status: 'open',
    ...fields,
  })
  const list = {
    rev: 16,
    sections: [{ id: 'studio', name: 'Studio' }],
    tasks: [
      task('motion', { section: 'studio', due: '2026-12-12' }),
      task('review', { due: dates.today }),
      task('finishes', { section: 'studio', due: dates.today, priority: 1 }),
      task('ready', { who: 'bot', bot: 'atlas', status: 'ready' }),
      task('working', { who: 'bot', bot: 'atlas', status: 'working', due: dates.today }),
      task('prep', { who: 'together', status: 'working', bot: 'atlas', starts: dates.tomorrow }),
      task('revisions', { tags: ['modelling'], section: 'studio' }),
      task('copies', { status: 'done', done_at: '2026-12-14T02:00:00Z' }),
    ],
  }
  function groups(view: TaskView, query = '') {
    return taskGroups(list, view, query, dates, (id) => id).map((g) => [g.label, g.rows.map((t) => t.id)])
  }
  assert.deepEqual(groups('today'), [
    ['Overdue', ['motion']],
    ['Today', ['finishes', 'review']],
    ['Waiting on you', ['ready']],
    ['Next in Studio', ['revisions']],
    ['Completed today', ['copies']],
  ])
  assert.deepEqual(groups('upcoming'), [['Tomorrow', ['prep']]])
  assert.deepEqual(groups('bots'), [['atlas', ['working', 'ready']]])
  assert.deepEqual(groups('list:studio'), [['Studio', ['motion', 'finishes', 'revisions']]])
  assert.deepEqual(groups('inbox'), [
    ['Inbox', ['review', 'prep']],
    ['Completed', ['copies']],
  ])
  assert.deepEqual(groups('bots', 'Modelling'), [['Matching tasks', ['revisions']]])
})

test('the week and the selected day count each eligible task once, including dated Bot questions', () => {
  const dates = taskDates('en-US', 'America/Chicago', new Date('2026-12-14T12:00:00Z'))
  const item: HQTask = { id: 'sample', title: 'Review', status: 'open', rev: 1, due: '2026-12-17' }
  const tasks: HQTask[] = [
    { ...item, id: '0', starts: dates.tomorrow },
    { ...item, id: '1', starts: '2026-12-13' },
    { ...item, id: '2', who: 'bot', status: 'needs_you', due: '2026-12-16T04:00:00Z' },
    { ...item, id: '3', who: 'bot', status: 'working' },
    { ...item, id: '4', starts: '2026-12-11', due: '2026-12-12' },
    { ...item, id: '5', status: 'done' },
  ]
  assert.deepEqual(
    tasks.map((t) => taskDay(t, dates)),
    [dates.tomorrow, dates.today, dates.tomorrow, '', '', ''],
  )
  const upcoming = taskGroups({ rev: 1, tasks }, 'upcoming', '', dates, (id) => id)
  const selected = taskGroups({ rev: 1, tasks }, 'upcoming', '', dates, (id) => id, dates.tomorrow)
  assert.deepEqual(selected, upcoming)
  assert.deepEqual(
    upcoming.map((g) => g.rows.map((t) => t.id)),
    [['2', '0']],
  )
})

test('Timed task edits preserve local time across DST. Reminders use the selected zone and ownership.', () => {
  const dates = taskCalendar('en-US', 'America/Chicago', new Date('2026-03-07T12:00Z'))
  assert.equal(dates.stamp(dates.today, '11:45'), '2026-03-07T11:45:00-06:00')
  assert.equal(dates.stamp(dates.tomorrow, '11:45'), '2026-03-08T11:45:00-05:00')
  assert.throws(() => dates.stamp(dates.tomorrow, '02:45'), /clock change/)
  assert.equal(dates.time('2026-03-08T16:45:00Z'), '11:45')
  assert.equal(
    dates.reminder({ status: 'open', who: 'me', due: dates.today, alert: 15 }),
    Date.parse('2026-03-07T14:45:00Z'),
  )
  for (const task of [
    { status: 'done', who: 'me' },
    { status: 'open', who: 'bot' },
  ] as const)
    assert.ok(Number.isNaN(dates.reminder({ ...task, due: dates.today })))
})
test('Quick capture offers a field preview while preserving literal and unsupported tokens', () => {
  const dates = taskCalendar('en-US', 'America/Chicago', new Date('2026-03-07T12:00Z'))
  const parsed = quickTask('Review quotes tomorrow at 3pm every week #studio !!!', dates)
  assert.deepEqual(parsed?.fields, {
    title: 'Review quotes',
    due: '2026-03-08T15:00:00-05:00',
    repeat: 'weekly',
    tags: ['studio'],
    priority: 1,
  })
  assert.equal(quickTask('Review https://example.org/#studio', dates), undefined)
  assert.equal(quickTask('Review #studio weekly', dates, false, []), undefined)
  assert.equal(quickTask('2026-02-31', dates), undefined)
})
test('Task operations reject malformed changes and protect revision and automation fields', () => {
  const validate = (change: Parameters<typeof taskChange>[0]) => taskChange(change, () => false)
  const task = { id: 'one', rev: 2 }
  assert.throws(() => validate({ kind: 'delete', items: [task, task] }))
  assert.throws(() => validate({ kind: 'delete', items: [{ ...task, rev: -1 }] }))
  assert.throws(() => validate({ kind: 'batch', items: [{ ...task, fields: { bot: 'forged' } }] }))
  assert.throws(() => validate({ kind: 'prepare', task: { ...task, id: '../elsewhere' }, enabled: true }))
  for (const patch of [
    { starts: '2026-02-29' },
    { due: '2026-06-31' },
    { repeat: 'anything' },
    { alert: -1 },
    { position: NaN },
  ])
    assert.throws(() => serializeTaskFields(patch))
})

test('Today counts dated requests once and keeps completed work out of the waiting filter', () => {
  const dates = taskDates('en-US', 'UTC', new Date('2026-12-14T07:00:00Z'))
  const list = normalizeTaskList({
    tasks: [
      { id: 'question', title: 'Approve finish', rev: 1, status: 'needs_you', due: dates.today },
      { id: 'review', title: 'Review prints', rev: 1, status: 'ready', due: '2026-12-13' },
      { id: 'other', title: 'Check paper', rev: 1, status: 'needs_you', starts: dates.tomorrow },
      { id: 'deferred', title: 'Process samples', rev: 1, status: 'ready', starts: dates.tomorrow },
      { id: 'done', title: 'Pick up proof', rev: 1, status: 'done', done_at: dates.today },
      { id: 'later', title: 'Order ink', rev: 1, due: dates.tomorrow },
    ],
  })
  const summary = taskSummary(taskGroups(list, 'today', '', dates, (id) => id))
  assert.equal(summary.total, 4)
  assert.equal(summary.done, 1)
  assert.deepEqual(
    summary.waiting.map((t) => t.id),
    ['review', 'question', 'other'],
  )
})
