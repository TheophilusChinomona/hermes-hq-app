import test from 'node:test'
import assert from 'node:assert/strict'
import { editedOver, orderQueued } from '../src/shared/queueOrder'
import { stoppedReply } from '../src/shared/stopReply'
import type { Message } from '../src/shared/types'

const row = (id: string, delivery?: Message['delivery']): Message => ({
  id,
  run: id,
  role: 'user',
  text: id,
  time: 1,
  delivery,
})

test('Queued bubbles follow the queue and everything else stays put', () => {
  const rows = [
    row('sent'),
    row('b', 'queued'),
    row('c', 'queued'),
    row('failed', 'failed'),
    row('a', 'queued'),
  ]
  assert.deepEqual(
    orderQueued(rows, ['a', 'b', 'c']).map((m) => m.id),
    ['sent', 'a', 'b', 'failed', 'c'],
  )
  assert.equal(orderQueued(rows, ['b', 'c', 'a']), rows)
  assert.equal(orderQueued(rows, []), rows)
})
test('An edit whose message left the queue goes above the words already typed', () => {
  assert.equal(editedOver('Use green\n', 'Next idea'), 'Use green\nNext idea')
  assert.equal(editedOver('Use green', ' '), 'Use green')
  assert.equal(editedOver(' ', 'Next idea'), 'Next idea')
})
test('Stop and Send names the reply that runs now', () => {
  const live = (running: boolean, ...pending: [string, string][]) =>
    ({ running, pending: pending.map(([admission_id, status]) => ({ admission_id, status })) }) as Parameters<
      typeof stoppedReply
    >[0]
  assert.equal(stoppedReply(live(true, ['waiting', 'queued'], ['now', 'started'])), 'now')
  assert.equal(stoppedReply(live(false, ['waiting', 'queued'])), undefined)
  assert.throws(() => stoppedReply(live(true, ['waiting', 'queued'])), /could not find the running reply/)
})
