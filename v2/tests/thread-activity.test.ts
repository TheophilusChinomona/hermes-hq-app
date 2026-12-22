import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { emptyThread, eventIn } from '../src/shared/messages'
import { threadActivity, threadStaleAfter } from '../src/shared/threadActivity'
import { waitClock } from '../src/shared/chat-steps'

const now = 1_800_000_000_000

test('idle restored and unknown threads never fabricate working from an empty preview', () => {
  assert.equal(threadActivity(undefined, now - 100, now).working, false)
  assert.equal(threadActivity(emptyThread('default', 'saved'), now - 100, now).working, false)
})
test('busy thread becomes uncertain at thirty minutes without changing server truth', () => {
  const t = { ...emptyThread('default', 'saved'), running: true }
  assert.deepEqual(threadActivity(t, now - threadStaleAfter + 1, now), { working: true, stale: false, lastActivity: now - threadStaleAfter + 1 })
  assert.equal(threadActivity(t, now - threadStaleAfter, now).stale, true)
  assert.equal(threadActivity(t, now - threadStaleAfter, now).working, false)
  assert.equal(t.running, true)
})
test('fresh accepted events renew activity; replayed older events and history-read times do not', () => {
  const t = { ...emptyThread('default', 'saved'), running: true }
  const event = { kind: 'chat' as const, type: 'thinking.delta', profile: 'default', sid: 'saved', payload: {}, epoch: 'one', seq: 2 }
  const fresh = eventIn(t, event, now)
  assert.equal(threadActivity(fresh, now - threadStaleAfter, now).working, true)
  assert.equal(eventIn(fresh, { ...event, seq: 1 }, now + threadStaleAfter), fresh)
  assert.equal(threadActivity({ ...t, cachedAt: now }, now - threadStaleAfter, now).stale, true)
})
test('elapsed clocks use hours beyond sixty minutes including more than ninety-nine hours', () => {
  assert.equal(waitClock(9), '')
  assert.equal(waitClock(3599), '59:59')
  assert.equal(waitClock(3600), '1:00:00')
  assert.equal(waitClock(476299), '132:18:19')
})
