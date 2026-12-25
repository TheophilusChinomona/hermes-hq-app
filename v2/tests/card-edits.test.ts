import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  cardEditKey,
  forgetCardEdits,
  moveCardEdits,
  readAnswers,
  readCardEdit,
  saveAnswers,
  saveCardEdit,
} from '../src/cardEdits'

const disk = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => {
      disk.set(key, value)
    },
    removeItem: (key: string) => disk.delete(key),
  },
})
beforeEach(() => disk.clear())
const chat = { profile: 'otto', sid: 'chat-1' }

test('An edited card is on disk by chat, card and action until it is blank', () => {
  const key = cardEditKey(chat, 'd-00000001', 'send')
  saveCardEdit(key, 'Lunch at noon?')
  assert.deepEqual(JSON.parse(disk.get('hq.draftEdits.v1')!), [[key, 'Lunch at noon?']])
  assert.equal(readCardEdit(cardEditKey({ ...chat, sid: 'chat-2' }, 'd-00000001', 'send')), undefined)
  saveCardEdit(key, '  ')
  assert.equal(readCardEdit(key), undefined)
  assert.equal(disk.size, 0)
})
test('A card without an ID or a chat keeps nothing', () => {
  saveCardEdit(cardEditKey(chat, '', 'send'), 'x')
  saveCardEdit(cardEditKey({ profile: 'otto' }, 'd-00000001', 'send'), 'x')
  assert.equal(disk.size, 0)
})
test('Only the newest hundred edits stay', () => {
  for (let i = 0; i < 105; i++) saveCardEdit(cardEditKey(chat, 'd-' + i, 'send'), 'text ' + i)
  assert.equal(JSON.parse(disk.get('hq.draftEdits.v1')!).length, 100)
  assert.equal(readCardEdit(cardEditKey(chat, 'd-4', 'send')), undefined)
  assert.equal(readCardEdit(cardEditKey(chat, 'd-104', 'send')), 'text 104')
})
test('Edits follow a renamed Bot and go with a deleted one', () => {
  saveCardEdit(cardEditKey(chat, 'd-1', 'send'), 'mine')
  saveCardEdit(cardEditKey({ profile: 'ivy', sid: 'chat-9' }, 'd-1', 'send'), 'hers')
  moveCardEdits('otto', 'wren')
  assert.equal(readCardEdit(cardEditKey({ ...chat, profile: 'wren' }, 'd-1', 'send')), 'mine')
  forgetCardEdits('wren')
  assert.equal(readCardEdit(cardEditKey({ ...chat, profile: 'wren' }, 'd-1', 'send')), undefined)
  assert.equal(readCardEdit(cardEditKey({ profile: 'ivy', sid: 'chat-9' }, 'd-1', 'send')), 'hers')
})
test('Answers are kept by question, so a card listing fewer questions still finds its own', () => {
  const key = cardEditKey(chat, 'q-00000001', 'answer')
  saveAnswers(key, ['Which\nday?', 'What time?', 'Where?'], ['Friday', '', 'The studio'])
  assert.deepEqual(readAnswers(key, ['Where?', 'Which day?', 'What time?']), ['The studio', 'Friday', ''])
  saveCardEdit(key, 'not json')
  assert.deepEqual(readAnswers(key, ['Where?']), [''])
})
test('Damaged storage reads as empty', () => {
  disk.set('hq.draftEdits.v1', '{"a":1}')
  assert.equal(readCardEdit('a'), undefined)
  disk.set('hq.draftEdits.v1', '[["a",1],["b","ok"]]')
  assert.equal(readCardEdit('b'), 'ok')
})
