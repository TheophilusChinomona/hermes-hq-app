import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { HostInfo, Message } from '../src/shared/types'
import {
  autoReadable,
  defaultEngine,
  talkEngine,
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
