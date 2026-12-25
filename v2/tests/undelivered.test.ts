import test from 'node:test'
import assert from 'node:assert/strict'
import { undeliveredByChat, undeliveredWords } from '../src/shared/undelivered'
import type { Message, RecoveryItem } from '../src/shared/types'

const item = (
  id: string,
  profile: string,
  sid: string | undefined,
  time: number,
  more: Partial<RecoveryItem> = {},
): RecoveryItem => ({
  id,
  profile,
  sid,
  time,
  text: 'words ' + id,
  files: [],
  ...more,
})
const row = (delivery: Message['delivery'], text = 'Water the ferns'): Message => ({
  id: 'm',
  role: 'user',
  text,
  time: 1,
  delivery,
})

test('A chat row names its oldest undelivered message', () => {
  const chats = undeliveredByChat([
    item('b', 'otto', 's1', 20),
    item('a', 'otto', 's1', 10),
    item('c', 'ivy', 's1', 5),
    item('new', 'otto', undefined, 1),
    item('card', 'wren', 's2', 1, { cardSource: 'x' }),
    item('g', 'room:garden', 's3', 1),
  ])
  assert.deepEqual([...chats.values()].map((x) => x.id).sort(), ['a', 'c'])
})
test('An open chat decides for itself. The journal answers for chats that are not open', () => {
  const saved = { text: 'Saved words', files: [] }
  const open = { sid: 's1', rows: [], loading: false }
  assert.equal(undeliveredWords(undefined, saved), 'Saved words')
  assert.equal(undeliveredWords(undefined), undefined)
  assert.equal(undeliveredWords({ ...open }, saved), undefined)
  assert.equal(undeliveredWords({ ...open, loading: true }, saved), 'Saved words')
  assert.equal(undeliveredWords({ ...open, error: 'No answer' }, saved), 'Saved words')
  assert.equal(undeliveredWords({ ...open, rows: [row('failed')] }), 'Water the ferns')
  assert.equal(undeliveredWords({ ...open, rows: [row('unknown')] }), 'Water the ferns')
  // Queued and sending messages are on their way.
  assert.equal(undeliveredWords({ ...open, rows: [row('queued'), row('sending')] }), undefined)
  assert.equal(undeliveredWords(undefined, { text: '', files: ['plan.pdf'] }), 'plan.pdf')
})
