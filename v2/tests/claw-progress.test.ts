import assert from 'node:assert/strict'
import test from 'node:test'
import { clawTaskEntry, finishedChecklist, liveChecklist } from '../src/shared/clawProgress'
import { currentActivity } from '../src/shared/activityPill'

const card = (...states: string[]) => ({
  done: states.filter((state) => state === 'completed').length,
  steps: states.map((state) => ({ state })),
})
test('an OpenClaw checklist sits above the message box only while a step is in progress', () => {
  const live = card('completed', 'in_progress', 'pending')
  assert.equal(liveChecklist(live), true)
  assert.equal(clawTaskEntry(live, false)?.words, 'Tasks 1/3')
  // Notes, waiting plans and past work stay in the inspector.
  for (const saved of [undefined, card(), card('pending'), card('completed', 'completed'), card('cancelled')])
    assert.equal(clawTaskEntry(saved, false), undefined)
})
test('completion shows only when the work was watched and every step is done', () => {
  const done = card('completed', 'completed')
  assert.equal(finishedChecklist(false, done), false)
  assert.equal(finishedChecklist(true, card('completed', 'cancelled')), false)
  assert.equal(finishedChecklist(true, card()), false)
  assert.equal(finishedChecklist(true, done), true)
  const entry = clawTaskEntry(done, true)!
  assert.deepEqual([entry.words, entry.value, entry.running], ['Task complete', '2/2', false])
  assert.deepEqual(currentActivity([entry]), [entry])
})
