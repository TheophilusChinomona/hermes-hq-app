import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { noMarkers, threadIndex } from '../src/components/historyData'
import { replyRef } from '../src/shared/threads'
import { emptyThread } from '../src/shared/messages'
import type { Message } from '../src/shared/types'

test('marker placements survive deltas, but move to an exact anchor and update on completion or removal', () => {
  const row = (i: number): Message => ({ id: 'row:' + i, text: 'Sample ' + i, time: i, role: 'assistant' })
  const t = { ...emptyThread('jasper'), sid: 'parent', rows: [row(1), row(2), row(4)] }
  const owner = { replyLinks: {}, sessionPrefs: {} }
  assert.equal(threadIndex(owner, t), noMarkers)
  const ref = replyRef('jasper', t.sid, 'row:3')
  const links = { [ref]: { sid: 'one' }, [replyRef('jasper', t.sid, 'row:4')]: { sid: 'two' } }
  const initial = threadIndex({ ...owner, replyLinks: links }, t, noMarkers)
  assert.equal(initial.get('row:2')![0].info.link.sid, 'one')
  assert.equal(initial.get('row:4')![0].newest, true)
  for (let i = 0; i < 5; i++) {
    const rows = [...t.rows, { ...row(5), pending: true, text: 'x'.repeat(i + 1) }]
    assert.equal(
      threadIndex({ ...owner, replyLinks: structuredClone(links) }, { ...t, rows }, initial),
      initial,
    )
  }
  const rows = [row(1), row(2), row(3), row(4)]
  const moved = threadIndex({ ...owner, replyLinks: links }, { ...t, rows }, initial)
  assert.equal(moved.has('row:2'), false)
  assert.equal(moved.get('row:3')![0].info.link.sid, 'one')
  assert.equal(moved.get('row:4'), initial.get('row:4'))
  const settled = threadIndex({ ...owner, replyLinks: links }, { ...t, rows: [...rows, row(5)] }, moved)
  assert.equal(settled.get('row:4')![0].newest, false)
  assert.equal(settled.get('row:3'), moved.get('row:3'))
  const unread = threadIndex(
    { ...owner, replyLinks: { [ref]: { sid: 'one', unread: true } } },
    { ...t, rows },
    settled,
  )
  assert.equal(unread.size, 1)
  assert.equal(unread.get('row:3')![0].info.link.unread, true)
  assert.equal(threadIndex(owner, t, unread), noMarkers)
})
