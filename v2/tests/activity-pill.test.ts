import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  browsing,
  currentActivity,
  goalEntry,
  helperEntry,
  phoneEntry,
  pillWords,
  soleAttention,
  taskEntry,
  teammateEntry,
  type ActivityEntry,
} from '../src/shared/activityPill'
import type { TeammateWait } from '../src/shared/chatActivity'
import type { Helper } from '../src/shared/helpers'

const entry = (
  kind: ActivityEntry['kind'],
  words: string,
  more: Partial<ActivityEntry> = {},
): ActivityEntry => ({ kind, words, title: words, ...more })
const wait = (state: string, attention = false) => ({ state, attention }) as TeammateWait
const helper = (id: string, status: Helper['status']) => ({ id, status, start: 1 }) as Helper

test('the pill puts what needs you first, then tasks, then running work', () => {
  const entries = [
    entry('goal', 'Goal active', { running: true }),
    entry('background', '1 background', { running: true }),
    entry('teammates', '1 teammate'),
    entry('tasks', 'Tasks 2/5'),
    entry('helpers', '2 helpers', { running: true }),
  ]
  assert.equal(pillWords(entries), 'Tasks 2/5 · 2 helpers · 1 background · Goal active · 1 teammate')
  assert.equal(pillWords(entries, 2), 'Tasks 2/5 · 2 helpers · +3 more')
  entries[2] = entry('teammates', 'Teammate needs you', { attention: true })
  assert.equal(pillWords(entries, 1), 'Teammate needs you · +4 more')
  assert.equal(soleAttention(entries), 'teammates')
  entries[0].attention = entries[1].attention = true
  assert.equal(pillWords(entries), '3 need attention · +2 more')
  assert.equal(soleAttention(entries), undefined)
})

test('finished work never holds the pill open or counts in it', () => {
  const done = entry('previousTasks', 'Tasks 5/5', { historical: true })
  assert.deepEqual(currentActivity([done]), [])
  assert.equal(pillWords([done, entry('background', '1 background', { running: true })]), '1 background')
  assert.equal(
    taskEntry({ done: 2, steps: [{ state: 'completed' }, { state: 'completed' }] }, false)?.historical,
    true,
  )
  assert.equal(taskEntry({ done: 0, steps: [] }, true), undefined)
})

test('a call that needs a decision takes priority over running tasks', () => {
  const tasks = entry('tasks', 'Tasks 1/3')
  const call = { state: 'talking', name: 'Studio' } as NonNullable<Parameters<typeof phoneEntry>[0]>
  assert.equal(pillWords([tasks, phoneEntry(call)!]), 'Tasks 1/3 · On a call')
  const question = phoneEntry({ ...call, question: { id: 'time', question: 'When?', choices: [] } })!
  assert.equal(soleAttention([tasks, question]), 'phone')
  assert.equal(pillWords([tasks, question]), 'Call needs you · Tasks 1/3')
  assert.equal(phoneEntry({ ...call, state: 'uncertain' })?.running, false)
})

test('a failed or cancelled delivery never claims a teammate is waiting on you', () => {
  assert.equal(teammateEntry([]), undefined)
  const words = (...rows: TeammateWait[]) => [teammateEntry(rows)!.words, teammateEntry(rows)!.value]
  assert.deepEqual(words(wait('working'), wait('queued')), ['2 teammates', '1 working'])
  assert.deepEqual(words(wait('queued')), ['1 teammate', '1 waiting'])
  assert.deepEqual(words(wait('waiting_on_you', true), wait('failed', true)), [
    'Teammate needs you',
    '1 needs you',
  ])
  assert.deepEqual(words(wait('failed', true)), ['Teammate failed', '1 failed'])
  assert.deepEqual(words(wait('failed')), ['Teammate cancelled', '1 cancelled'])
  assert.equal(teammateEntry([wait('claimed')])?.running, false)
})

test('helpers leave when the last one finishes unless a failure is unread or the list is open', () => {
  const rows = [helper('a', 'completed'), helper('b', 'failed')]
  assert.equal(helperEntry(rows)?.words, '1 helper failed')
  rows[1].failureRead = true
  assert.equal(helperEntry(rows), undefined)
  assert.equal(helperEntry(rows, true)?.words, 'Helpers finished')
  const live = helperEntry([helper('a', 'running'), helper('b', 'queued'), helper('c', 'completed')])!
  assert.deepEqual(
    [live.words, live.value, live.historical],
    ['2 helpers', '1 running · 1 queued · 1 done', false],
  )
})

test('goals and browsing follow the turn', () => {
  const goal = {
    title: 'Print',
    status: 'active',
    turns_used: 3,
    max_turns: 20,
    contract: {},
    subgoals: [],
    gates: [],
  } as unknown as Parameters<typeof goalEntry>[0]
  assert.deepEqual(
    [goalEntry(goal, true)?.value, goalEntry(goal, true)?.running, goalEntry(goal, false)?.running],
    ['Active · Turn 3/20', true, false],
  )
  assert.equal(goalEntry({ ...goal!, status: 'paused' }, true)?.attention, true)
  assert.equal(goalEntry({ ...goal!, status: 'done' }, false)?.historical, true)
  const rows = [
    { id: '1', role: 'tool', text: '', name: 'browser_click' },
    { id: '2', role: 'user', text: 'Next' },
  ] as Parameters<typeof browsing>[0]
  assert.equal(browsing(rows, true), false)
  assert.equal(browsing([...rows, rows[0]], true), true)
  assert.equal(browsing([...rows, rows[0]], false), false)
})
