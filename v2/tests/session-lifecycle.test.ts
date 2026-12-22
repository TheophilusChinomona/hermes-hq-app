import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyThread, toMessages } from '../src/shared/messages'
import { slashTurn, turnBlocker, turnBoundary } from '../src/shared/sessionTurns'
import type { Thread } from '../src/shared/types'

function fixture(): Thread {
  return {
    ...emptyThread('studio'),
    sid: 'main',
    revision: 4,
    generation: 3,
    rows: [
      { id: 'row:12', role: 'user', text: 'Design a flyer', time: 0 },
      { id: 'row:14', role: 'assistant', text: 'Choose a color', time: 0 },
      { id: 'row:15', role: 'user', text: 'Blue', time: 0 },
      { id: 'row:16', role: 'tool', text: 'Generate', time: 0 },
      { id: 'row:17', role: 'assistant', text: 'Ready', time: 0 },
    ],
  }
}
test('rewind is inclusive, uses durable user row IDs and regenerates the latest answer only', () => {
  const thread = fixture()
  assert.equal(turnBoundary(thread, 'row:12', 'edit')?.count, 4)
  assert.equal(turnBoundary(thread, 'row:12', 'rewind')?.row, 12)
  assert.equal(turnBoundary(thread, 'row:14', 'regenerate'), undefined)
  assert.equal(turnBoundary(thread, 'row:17', 'regenerate')?.row, 15)
  assert.equal(turnBoundary(thread, 'row:16', 'rewind'), undefined)
  assert.equal(turnBoundary(thread, 'row:14', 'rewind'), undefined)
  assert.equal(turnBoundary({ ...thread, profile: 'room:one' }, 'row:12', 'edit'), undefined)
  thread.rows[2].files = [
    { id: 'scan', name: 'scan.pdf', mime: 'application/pdf', bytes: 20, path: 'scan.pdf' },
  ]
  assert.equal(turnBoundary(thread, 'row:17', 'regenerate'), undefined)
  assert.equal(turnBoundary(thread, 'row:15', 'edit'), undefined)
  assert.equal(turnBoundary(thread, 'row:15', 'rewind')?.row, 15)
})
test('projections, archived rows and pending requests cannot be replayed as text', () => {
  const thread = fixture()
  for (const flag of [{ display_kind: 'skill_invocation' }, { archived: true }, { truncated: true }]) {
    thread.rows = toMessages([{ row_id: 16, text: '/run', role: 'user', ...flag }])
    assert.equal(turnBoundary(thread, 'row:16', 'edit'), undefined)
  }
  thread.rows = [{ id: 'row:3', role: 'user', pending: true, time: 0, text: 'Pending' }]
  assert.equal(turnBoundary(thread, 'row:3', 'rewind'), undefined)
  assert.equal(turnBlocker(fixture()), undefined)
  for (const patch of [
    { readonly: 'Read only' },
    { archived: true },
    { loading: true },
    { running: true },
    { held: true },
    { submitting: true },
    { draft: 'Something to keep' },
    { revision: undefined },
    { error: 'Offline' },
    { quoted: thread.rows[0] },
  ])
    assert.ok(turnBlocker({ ...thread, ...patch }))
})

test('slash rewind needs complete history and a replayable request at the requested distance', () => {
  const t = fixture()
  assert.equal(slashTurn(t, 2)?.row, 12)
  assert.equal(slashTurn(t, 1)?.row, 15)
  for (const count of [0, -1, 1.5, 3, NaN]) assert.equal(slashTurn(t, count), undefined)
  assert.equal(slashTurn({ ...t, next: 'older' }, 1), undefined)
  assert.ok(turnBlocker({ ...t, next: 'older' }))
  t.rows[2].protectedTurn = true
  assert.equal(slashTurn(t, 1), undefined)
})
