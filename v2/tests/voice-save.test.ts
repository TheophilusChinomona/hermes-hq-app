import test from 'node:test'
import assert from 'node:assert/strict'
import { voiceSaveState } from '../src/shared/voiceSave'
import { firstChoices } from '../src/shared/liveChoices'
import type { Thread } from '../src/shared/types'

const chat = (more: Partial<Thread> = {}) =>
  ({ sid: 'otto-main', queued: [], prompts: [], ...more }) as unknown as Thread
const at = { online: true, claw: false, readOnly: false, sid: 'otto-main' }

test('a finished conversation is saved without a review unless the person asks for one', () => {
  assert.equal(firstChoices.review, false)
})

test('a conversation waits for its own chat and is queued behind a running Hermes reply', () => {
  assert.equal(voiceSaveState(chat(), at), 'ready')
  assert.equal(voiceSaveState(chat({ running: true }), at), 'ready')
  assert.equal(voiceSaveState(chat({ running: true }), { ...at, claw: true }), 'wait')
  assert.equal(voiceSaveState(chat(), { ...at, online: false }), 'wait')
  assert.equal(voiceSaveState(undefined, at), 'wait')
  assert.equal(voiceSaveState(chat({ sid: 'otto-other' }), at), 'wait')
  for (const more of [
    { loading: true },
    { submitting: true },
    { cachedAt: 1 },
    { error: 'Offline' },
  ] as Partial<Thread>[])
    assert.equal(voiceSaveState(chat(more), at), 'wait')
})

test('a chat that takes no more messages is reported', () => {
  assert.equal(voiceSaveState(chat({ archived: true }), at), 'gone')
  assert.equal(voiceSaveState(chat({ readonly: 'Archived' }), at), 'gone')
  assert.equal(voiceSaveState(chat(), { ...at, readOnly: true }), 'gone')
})
