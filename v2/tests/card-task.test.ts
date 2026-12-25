import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardTask } from '../src/shared/cardTask'
import { normalizeTaskList, type TaskList } from '../src/shared/tasks'

const offer = { kind: 'done', by: 'jasper', text: 'All files arrived', kept: false }
const raw = { id: 't', rev: 10, title: 'Sort labels', who: 'together', status: 'ready', offer }
const card = { title: raw.title, data: raw }
const list = (patch: object = {}, rest: Partial<TaskList> = {}) =>
  ({ ...normalizeTaskList({ rev: 1, tasks: [{ ...raw, ...patch }] }), ...rest })

test('a current list says what the card task is now', () => {
  assert.deepEqual(cardTask(card, 'jasper', list()), { kind: 'open', rev: 10, text: offer.text })
  assert.deepEqual(cardTask(card, 'jasper', list({ status: 'done', rev: 12, title: 'Renamed' })), { kind: 'done' })
  assert.deepEqual(cardTask(card, 'jasper', list({ offer: { ...offer, kept: true } })), { kind: 'kept' })
  assert.deepEqual(cardTask(card, 'jasper', list({ id: 'other' })), { kind: 'gone' })
})

test('a cached, switched off, queued or older copy claims nothing', () => {
  const done = { status: 'done', rev: 12 }
  assert.equal(cardTask(card, 'jasper', undefined), undefined)
  assert.equal(cardTask(card, 'jasper', list(done, { offline: true })), undefined)
  assert.equal(cardTask(card, 'jasper', list(done, { enabled: false })), undefined)
  assert.equal(cardTask(card, 'jasper', list({ status: 'done', rev: 9 })), undefined)
  const queued = list(done)
  queued.tasks[0].queued = true
  assert.equal(cardTask(card, 'jasper', queued), undefined)
})
