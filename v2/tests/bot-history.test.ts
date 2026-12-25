import assert from 'node:assert/strict'
import test from 'node:test'
import { chunks } from '../src/shared/chat-steps'
import { publicRows } from '../src/shared/continuity'
import { toMessages } from '../src/shared/messages'
import type { Message } from '../src/shared/types'

test('public preview/cache copies omit settled exchanges before losing their provenance', () => {
  const raw = toMessages([
    { role: 'user', row_id: 1, text: "Message from agent 'Ivy': Teammate-only findings", display_kind: 'internal_notification' },
    { role: 'assistant', row_id: 2, text: 'Thanks, Ivy. Check the blue sample.' },
    { role: 'user', row_id: 3, display_kind: 'process_complete', text: '[IMPORTANT: Background process proc_sample finished (exit code 0).\nCommand: python /tmp/dm_delivery.py --run-delivery --target ivy\nOutput:\n{"status":"settled","reply":"Delivery-only findings"}\n]' },
    { role: 'assistant', row_id: 4, text: 'Thanks, Ivy. I received the delivery.' },
    { role: 'assistant', row_id: 5, text: '[SILENT]' },
    { role: 'user', row_id: 6, text: "Message from agent 'Ivy': this is my literal example" },
    { role: 'assistant', row_id: 7, text: 'Your samples are ready.' },
  ])
  for (const rows of [raw, publicRows(raw), publicRows(publicRows(raw))]) {
    const visible = chunks(rows, true).groups.flatMap(group => group.activity ? [] : group.message ? [group.message.text] : [])
    assert.deepEqual(visible, ["Message from agent 'Ivy': this is my literal example", 'Your samples are ready.'])
  }
})

test('group-room attribution is not mistaken for private bot-to-bot exchanges after caching', () => {
  const rows: Message[] = [{ id: 'room-event', role: 'assistant', text: 'Room reply', author: 'Ivy',
    protectedTurn: true, roomThread: 'group-thread', time: 1 }]
  for (const copy of [publicRows(rows), publicRows(publicRows(rows))]) {
    assert.equal(chunks(copy, true).groups[0].message?.author, 'Ivy')
    assert.equal(chunks(copy, true).groups.filter(g => g.activity).length, 0)
  }
})

test('preview copies never fold a reply still being delivered or the owner report', () => {
  const rows: Message[] = [
    { id: 'peer', role: 'assistant', author: 'Ivy', protectedTurn: true, text: 'Peer result', time: 1 },
    { id: 'pending', role: 'assistant', text: 'Thanks, Ivy. Checking', pending: true, time: 1 },
    { id: 'owner', role: 'user', text: 'Report to me', time: 1 },
    { id: 'report', role: 'assistant', text: 'Your report is ready.', time: 1 },
  ]
  const copy = publicRows(rows)
  assert.ok(copy.some(row => row.id === 'owner'))
  assert.ok(copy.some(row => row.id === 'report'))
  assert.ok(!copy.some(row => row.pending))
  assert.ok(chunks(rows, true, undefined, { busy: true }).groups.some(g => g.message?.id === 'pending'))
})
