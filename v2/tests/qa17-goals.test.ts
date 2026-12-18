import assert from 'node:assert/strict'
import test from 'node:test'
import { taskChange } from '../electron/taskChanges'
import { normalizeTaskList } from '../src/shared/tasks'

test('old and new goal updates are readable but never part of a goal edit', () => {
  const goal = { title: 'Bind a book', id: 'book', rev: 3 }
  const { goals } = normalizeTaskList({
    tasks: [],
    goals: [
      { ...goal, stands: 'Proof sent.' },
      { ...goal, stands: { text: 'Proof ready.', next: 'Pick paper.', by: 'jasper' } },
      { ...goal, stands: { text: ['malformed'], next: {} } },
    ],
  })
  assert.deepEqual(
    goals?.map((g) => [g.stands, g.next]),
    [
      ['Proof sent.', undefined],
      ['Proof ready.', 'Pick paper.'],
      ['', undefined],
    ],
  )
  const current = goals![1]
  const edit = taskChange({ kind: 'goal', task: current, fields: { ...current, why: 'Review' } }, () => true)
  assert.equal(edit.kind, 'goal')
  assert.deepEqual(edit.task, { id: goal.id, rev: goal.rev })
  assert.equal(edit.fields.why, 'Review')
  for (const key of ['stands', 'next', 'log', 'rev']) assert.equal(Object.hasOwn(edit.fields, key), false)
})

test('check-in summaries stay with their own offer and disabled Goals leaves list proposals available', () => {
  const checkin = { kind: 'checkin', state: 'new', why: 'Paper stock', goal: 'book' }
  const offers = [
    { ...checkin, id: 'old', state: 'declined', summary: 'An earlier review.' },
    { id: 'list', list: 'Archives', state: 'new' },
    { ...checkin, id: 'review', summary: 'The proof is ready.' },
    { ...checkin, id: 'accepted', state: 'accepted', summary: 'The box arrived.' },
  ]
  const read = (goals: boolean) => normalizeTaskList({ tasks: [], offers, settings: { goals } }).offers
  const visible = read(true)
  assert.deepEqual(
    visible?.map((o) => [o.id, o.summary, o.why]),
    [
      ['list', undefined, ''],
      ['review', 'The proof is ready.', 'Paper stock'],
      ['accepted', 'The box arrived.', 'Paper stock'],
    ],
  )
  assert.deepEqual(read(false), [visible![0]])
  assert.deepEqual(read(true), visible)
})
