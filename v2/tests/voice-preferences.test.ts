import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { HostInfo, Message } from '../src/shared/types'
import {
  autoReadable,
  defaultEngine,
  talkEngine,
  talkOpening,
  gatewayVoiceEnabled,
  memoSpeed,
} from '../src/shared/voicePreferences'
import { canUseMicrophone } from '../src/shared/availability'
import { wordsMode } from '../src/shared/liveWords'

test('synced speech and recognition choices never grant permission for a gateway transfer', () => {
  const appearance = { 'hq.voice.replyVoice': 'computer', 'hq.voice.liveWords': true }
  const host = { platform: 'darwin', gatewayName: 'remote' } as unknown as HostInfo
  assert.equal(gatewayVoiceEnabled({ appearance }), false)
  assert.equal(gatewayVoiceEnabled({ appearance, gatewaySpeech: true }), true)
  assert.equal(
    gatewayVoiceEnabled({
      appearance: { ...appearance, 'hq.voice.replyVoice': 'iphone' },
      gatewaySpeech: true,
    }),
    false,
  )
  assert.equal(wordsMode({ appearance }), 'mac')
  assert.equal(wordsMode({ appearance }, false), 'clip')
  // On Windows the model is a download, so a synced choice alone never turns it on.
  assert.equal(wordsMode({ appearance }, true, false), 'clip')
  assert.equal(wordsMode({ appearance, recognition: 'mac' }, true, false), 'mac')
  assert.equal(wordsMode({ appearance, recognition: 'gateway', gatewayTranscription: false }), 'clip')
  assert.equal(wordsMode({ appearance, recognition: 'gateway', gatewayTranscription: true }), 'gateway')
  assert.equal(wordsMode({ appearance: { 'hq.voice.liveWords': false }, recognition: 'mac' }), 'clip')
  assert.equal(canUseMicrophone(host, { appearance }), true)
  assert.equal(canUseMicrophone({ ...host, readOnly: true }, { appearance }), false)
})
test('per-Bot voice engine overrides are local and a memo speed must be one of the offered rates', () => {
  const preferences = {
    appearance: { 'hq.voice.engine': 'gpt-live' },
    talkEngine: { fern: 'standard' as const },
  }
  assert.equal(defaultEngine(preferences), 'gpt-live')
  assert.equal(talkEngine(preferences, 'fern'), 'standard')
  assert.equal(talkEngine(preferences, 'jasper'), 'gpt-live')
  for (const bad of ['gpt-other', 'chained', 7, []])
    assert.equal(defaultEngine({ appearance: { 'hq.voice.engine': bad } }), 'standard')
  for (const speed of [0.75, 1, 1.5, 2]) assert.equal(memoSpeed(speed), speed)
  for (const speed of ['2', 0, -1, 4, {}, null, NaN]) assert.equal(memoSpeed(speed), 1)
})
test('read aloud skips hidden, tool, protected, failed, group and in-progress output', () => {
  const row = { role: 'assistant', id: '1', text: 'Final answer' } as Message
  assert.equal(autoReadable(row), true)
  for (const patch of [
    { role: 'error' },
    { role: 'user' },
    { role: 'tool' },
    { text: ' ' },
    { pending: true },
    { commentary: true },
    { author: 'Guest' },
    { update: { kind: 'job' } },
    { protectedTurn: true },
    { recovery: 'billing' },
    { outputWarning: 'warning' },
    { roomThread: 'other' },
  ]) {
    assert.equal(autoReadable({ ...row, ...patch } as Message), false)
  }
})

test('Talk waits for a plain opening and skips content unsuitable for speech', () => {
  const clause = 'Here is what I found about the build,'
  const row: Message = { role: 'assistant', id: 'a', time: 1, pending: true, text: clause + ' and all tests passed today' }
  assert.equal(talkOpening(row, row.text), clause)
  assert.equal(autoReadable(row), false)
  const sentence = 'The new report is ready. Now we can'
  assert.equal(talkOpening({ ...row, text: sentence }, sentence), 'The new report is ready.')
  for (const text of ['Yes, it passed.', 'The meeting starts at 10:30 and costs 1,200 dollars for everyone',
    '**' + row.text, '[sample](https://example.com) ' + row.text, 'Visit example.com to learn more, then open the report and check it'])
    assert.equal(talkOpening({ ...row, text }, text), undefined)
  for (const patch of [{ commentary: true }, { protectedTurn: true }, { stopped: true }, { outputWarning: 'check' },
    { role: 'tool' as const }, { pending: false }, { author: 'guest' }])
    assert.equal(talkOpening({ ...row, ...patch }, row.text), undefined)
  assert.equal(talkOpening(row, 'different source'), undefined)
})
