import assert from 'node:assert/strict'
import test from 'node:test'
import { RailUsage } from '../src/components/railUsage'
import { emptyThread, eventIn, streamDelta, streamEvents } from '../src/shared/messages'
import type { DesktopEvent } from '../src/shared/types'

const chat = { ...emptyThread('jasper'), sid: 'jasper-main', draft: 'Keep both proofs' }
const frame = (
  seq: number,
  type: string,
  payload: Record<string, unknown> = {},
  run = 'press',
): Extract<DesktopEvent, { kind: 'chat' }> => ({
  kind: 'chat',
  profile: chat.profile,
  sid: chat.sid,
  epoch: 'epoch',
  generation: 1,
  seq,
  type,
  payload,
  run,
})
const delta = (seq: number, offset: number, text: string, replace = false) =>
  streamDelta(frame(seq, 'message.delta', { segment: 1, offset, text, replace }))

test('a forward UTF-16 offset gap cannot splice fragments or finalize an incomplete answer', () => {
  const start = eventIn(chat, frame(1, 'message.start'))
  const prefix = 'Proof 🌿 '
  const suffix = delta(4, prefix.length + 4, 'ready')
  const partial = streamEvents(start, [delta(2, 0, prefix), suffix, suffix, delta(3, prefix.length, 'not ')])
  assert.doesNotMatch(partial.rows.map((m) => m.text).join(''), /Proof 🌿 ready/)
  const done = frame(5, 'message.complete', { persisted_turn: { final_assistant_row_id: 14 } })
  assert.deepEqual(eventIn(partial, done).rows, [])
  // Either a fresh public replacement or an explicit final body supersedes the gap.
  const corrected = 'Proof 🌿 not ready'
  const revised = streamEvents(partial, [delta(5, 0, corrected, true)])
  for (const result of [
    eventIn(revised, { ...done, seq: 6 }),
    eventIn(partial, { ...done, payload: { ...done.payload, text: corrected } }),
  ]) {
    assert.deepEqual(
      result.rows.map((m) => [m.id, m.text]),
      [['row:14', corrected]],
    )
    assert.equal(result.draft, chat.draft)
    assert.equal(result.running, false)
  }
})

test('redelivery of a durable receipt under a new sequence cannot settle a different run', () => {
  const prior = frame(
    1,
    'message.complete',
    {
      text: 'First proof',
      persisted_turn: { final_assistant_row_id: 14 },
    },
    'first',
  )
  const start = eventIn(eventIn(chat, prior), frame(2, 'message.start'))
  const live = eventIn(
    eventIn(start, delta(3, 0, 'Second proof')),
    frame(4, 'approval.request', {
      prompt_id: 'sample',
      command: 'Review ink',
      choices: ['once', 'deny'],
    }),
  )
  // Compact pages may omit the historical admission ID on reconnect.
  for (const run of [prior.run, undefined]) for (const rows of [live.rows, live.rows.with(0, { ...live.rows[0], run: undefined })]) {
    const replay = eventIn({ ...live, rows }, { ...prior, run, seq: 5 })
    assert.equal(replay.running, true)
    assert.deepEqual(replay.prompts, live.prompts)
    assert.deepEqual(replay.rows, rows)
    const done = eventIn(
      replay,
      frame(6, 'message.complete', {
        persisted_turn: { final_assistant_row_id: 15 },
      }),
    )
    assert.deepEqual(
      done.rows.map((m) => [m.id, m.text]),
      [
        ['row:14', 'First proof'],
        ['row:15', 'Second proof'],
      ],
    )
  }
})

test('login changes follow a fresh draft through session assignment and promotion', () => {
  const cache = new RailUsage()
  cache.forget({ draft: { ...chat, sid: undefined, submitting: true } }, chat.profile)
  const started = eventIn(chat, frame(1, 'message.start'))
  cache.resumed({ draft: started })
  const key = 'jasper::jasper-main'
  cache.resumed({ [key]: started })
  const gauge = { label: 'Previous login', used_bp: 9400 }
  const done = eventIn(started, frame(2, 'message.complete', { text: 'Reply', usage: { plan_gauge: gauge } }))
  cache.resumed({ [key]: done })
  assert.equal(cache.valid(gauge), false)
})

test('retired login readings stay invalid through the end of an active reply or submit', () => {
  for (const pending of [{ running: true }, { submitting: true }]) {
    const cache = new RailUsage()
    const active = { ...chat, ...pending }
    cache.forget({ main: active }, 'jasper')
    const started = eventIn({ ...active, submitting: false }, frame(1, 'message.start'))
    cache.resumed({ main: started })
    const gauge = { id: 'week', label: 'This week', used_bp: 9400 }
    const done = eventIn(
      started,
      frame(2, 'message.complete', { text: 'First proof', usage: { plan_gauge: gauge } }),
    )
    cache.resumed({ main: done })
    assert.equal(cache.valid(gauge), false)
    const fresh = { ...gauge, used_bp: 3200 }
    cache.resumed({
      main: eventIn(
        done,
        frame(
          3,
          'message.complete',
          {
            text: 'Next proof',
            usage: { plan_gauge: fresh },
          },
          'next',
        ),
      ),
    })
    assert.equal(cache.valid(fresh), true)
  }
})
