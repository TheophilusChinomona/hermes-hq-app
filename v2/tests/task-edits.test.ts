import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assignFields,
  assignmentAsks,
  clearDue,
  duplicateFields,
  gatewaySort,
  goalFields,
  moveFields,
  shownSort,
  stepOwnerShown,
} from '../src/shared/taskEdits'
import { newReply, taskGlimpse } from '../src/shared/taskChat'
import { offersTaskPage, pageFile, pageTime } from '../src/shared/taskPageHtml'
import { askMessage, startWords, taskRequest, type HQTask } from '../src/shared/tasks'
import type { Message } from '../src/shared/types'
import { taskChange } from '../electron/taskChanges'
import { pageNames } from '../electron/taskPageNames'

const task = (fields: Partial<HQTask> = {}): HQTask =>
  ({ id: 'a1', rev: 3, title: 'Order the paper', status: 'open', who: 'me', ...fields }) as HQTask
const message = (fields: Partial<Message>): Message => ({
  id: 'm',
  role: 'user',
  text: 'Hello',
  time: 1,
  ...fields,
})

test('assigning from a row changes only who works on the task', () => {
  assert.equal(assignFields(task(), 'me', null), undefined)
  assert.deepEqual(assignFields(task(), 'together', 'ivy', true), { who: 'together', bot: 'ivy' })
  assert.deepEqual(assignFields(task({ repeat: 'weekly' }), 'bot', 'ivy', true), {
    who: 'bot',
    bot: 'ivy',
    repeat: null,
  })
  const shared = task({
    who: 'together',
    bot: 'ivy',
    steps: [{ id: 's', title: 'Measure', who: 'bot', done: true }],
  })
  assert.equal(assignFields(shared, 'together', 'ivy'), undefined)
  assert.deepEqual(assignFields(shared, 'me', null), {
    who: 'me',
    bot: null,
    steps: [{ id: 's', title: 'Measure', who: 'me', done: true }],
  })
})

test('a Bot is asked only when it joins a task without its own chat', () => {
  assert.equal(assignmentAsks(task(), { who: 'bot', bot: 'ivy' }), true)
  assert.equal(assignmentAsks(task({ who: 'bot', bot: 'ivy' }), { who: 'together', bot: 'ivy' }), false)
  assert.equal(
    assignmentAsks(task({ chat: { profile: 'ivy', session_id: 'x' } }), { who: 'bot', bot: 'ivy' }),
    false,
  )
  assert.equal(assignmentAsks(task({ who: 'bot', bot: 'ivy' }), { who: 'me', bot: null }), false)
})

test('moving puts a task last in its new list and goals keep only their own milestones', () => {
  const rows = [
    task(),
    task({ id: 'b', section: 'work', position: 40 }),
    task({ id: 'c', section: 'work', position: 12 }),
  ]
  assert.equal(moveFields(rows[0], null, rows), undefined)
  assert.deepEqual(moveFields(rows[0], 'work', rows), { section: 'work', position: 41 })
  assert.deepEqual(moveFields(rows[0], 'empty', rows, 5000), { section: 'empty', position: 6 })
  const goals = [
    { id: 'g', title: 'Print', milestones: [{ id: 'm1', title: 'Proof' }] },
  ] as unknown as Parameters<typeof goalFields>[3]
  assert.deepEqual(goalFields(task(), 'g', 'm1', goals), { goal: 'g', milestone: 'm1' })
  assert.deepEqual(goalFields(task(), 'g', 'other', goals), { goal: 'g', milestone: null })
  assert.equal(goalFields(task(), 'missing', null, goals), undefined)
  assert.deepEqual(goalFields(task({ goal: 'g', milestone: 'm1' }), null, null, goals), {
    goal: null,
    milestone: null,
  })
})

test('no date also clears a reminder, and a copy starts with its steps open', () => {
  assert.deepEqual(clearDue(task({ due: '2028-05-01' })), { due: null })
  assert.deepEqual(clearDue(task({ due: '2028-05-01', alert: 0 })), { due: null, alert: null })
  const copy = duplicateFields(
    task({
      due: '2028-05-01',
      priority: 2,
      tags: ['studio'],
      goal: 'g',
      status: 'done',
      steps: [{ id: 's', title: 'Measure', who: 'me', done: true }],
    }),
    { fields: true, goals: false },
    () => 'new',
  )
  assert.deepEqual(copy, {
    title: 'Order the paper',
    who: 'me',
    bot: null,
    due: '2028-05-01',
    priority: 2,
    tags: ['studio'],
    steps: [{ id: 'new', title: 'Measure', who: 'me', done: false }],
  })
  assert.equal('repeat' in duplicateFields(task({ who: 'bot', repeat: 'daily' }), {}), false)
})

test('a step names its owner only when two work on the task', () => {
  assert.equal(stepOwnerShown('me', 'me'), false)
  assert.equal(stepOwnerShown('together', 'me'), true)
  assert.equal(stepOwnerShown(undefined, 'bot'), true)
})

test('the shared order follows the gateway and desktop-only orders stay here', () => {
  assert.equal(shownSort('due', undefined), 'due')
  assert.equal(shownSort('smart', undefined), 'default')
  assert.equal(shownSort('due', 'title'), 'title')
  assert.equal(shownSort('due', 'priority'), 'due')
  assert.equal(shownSort(undefined, 'priority'), 'priority')
  assert.equal(shownSort('something-new', undefined), 'default')
  assert.equal(gatewaySort('default'), 'smart')
  assert.equal(gatewaySort('position'), undefined)
  const change = (before: string, sort: string) =>
    taskChange({ kind: 'preferences', before: { sort: before } as never, fields: { sort } }, () => true)
  assert.deepEqual(change('something-new', 'due'), {
    kind: 'preferences',
    before: { sort: 'something-new' },
    fields: { sort: 'due' },
  })
  assert.throws(() => change('due', 'random'), /supported order/)
})

test('the first words to a Bot carry the task with them', () => {
  const shared = task({
    who: 'together',
    bot: 'ivy',
    notes: ' A4 only ',
    status_note: 'Waiting',
    steps: [{ id: 's', title: 'Measure', who: 'bot', done: false }],
  })
  assert.equal(
    askMessage(' Which size? ', shared),
    [
      'Which size?',
      '',
      'About my task “Order the paper”',
      'Notes: A4 only',
      'Steps:',
      '- [ ] Measure (you)',
      'Status: Waiting',
      '(Task id a1)',
    ].join('\n'),
  )
  assert.equal(taskRequest(shared), askMessage(startWords(shared), shared))
  assert.equal(startWords({ who: 'bot' }), 'Please start on this now.')
})

test('a task shows the last words of its chat and marks a reply that came later', () => {
  const rows = [
    message({ id: '1', text: 'Which size?', time: 10 }),
    message({ id: '2', role: 'tool', text: 'ls', time: 11 }),
    message({ id: '3', role: 'assistant', text: 'A4 fits.', time: 12 }),
    message({ id: '4', role: 'assistant', text: ' ', time: 13 }),
  ]
  const talk = taskGlimpse(rows)
  assert.deepEqual(talk, {
    count: 2,
    asked: true,
    latest: { id: '3', text: 'A4 fits.', mine: false, time: 12 },
  })
  assert.equal(newReply(talk.latest, 11), true)
  assert.equal(newReply(talk.latest, 12), false)
  assert.equal(newReply(taskGlimpse(rows.slice(0, 1)).latest, 0), false)
  assert.deepEqual(taskGlimpse([]), { count: 0, asked: false, latest: undefined })
})

test('a Task Page is offered for Bot work, writes times for the reader and names its copy safely', () => {
  assert.equal(offersTaskPage(task()), false)
  assert.equal(offersTaskPage(task({ pageAt: '2028-05-01T10:00:00Z' })), true)
  assert.equal(offersTaskPage(task({ who: 'bot' })), true)
  const now = new Date(2028, 4, 10, 9)
  const plain = (value?: string) => value?.replace(/\u202f/g, ' ')
  assert.equal(plain(pageTime(new Date(2028, 4, 10, 15, 30).toISOString(), now, 'en-US')), 'Today 3:30 PM')
  assert.equal(pageTime('2028-05-09', now, 'en-US'), 'Yesterday')
  assert.equal(pageTime('2028-05-13', now, 'en-US'), 'Sat')
  assert.equal(pageTime('2028-11-03', now, 'en-US'), 'Nov 3')
  assert.equal(pageTime('2029-11-03', now, 'en-US'), 'Nov 3, 2029')
  assert.equal(pageTime('soon', now), undefined)
  assert.equal(pageFile('Proof: A/B'), 'Proof- A-B.html')
  assert.equal(pageFile('.hidden'), 'Task Page.html')
})

test('only names of known Bots reach a Task Page', () => {
  assert.deepEqual(
    pageNames({ ivy: '  Ivy\n ', ghost: 'Ghost', otto: 7, wren: 'W'.repeat(90) }, (id) => id !== 'ghost'),
    { ivy: 'Ivy', wren: 'W'.repeat(60) },
  )
  assert.deepEqual(
    pageNames('nope', () => true),
    {},
  )
})
