import assert from 'node:assert/strict'
import test from 'node:test'
import { formatElapsed, micRefused, readableReason, sentence } from '../src/shared/talkDock'
import { defaultDictationSeconds, dictationLimit, secondsLeft } from '../src/shared/dictationLimit'
import { copyDetails, eventLine, scrubVoice } from '../src/shared/voiceReport'
import { introRows, voiceHelp } from '../src/shared/voiceHelp'
import { voiceTip } from '../src/shared/voiceTips'
import { noteVoice, voiceEvents } from '../src/voiceEvents'
import { uiText } from '../src/shared/localization'

test('elapsed time reads like the iPhone bar', () => {
  assert.deepEqual([0, 7.9, 134, 3723, -4, Number.NaN].map(formatElapsed), [
    '0:00',
    '0:07',
    '2:14',
    '1:02:03',
    '0:00',
    '0:00',
  ])
})

test('dictation follows the gateway up to ten minutes, and 0 means no limit', () => {
  assert.equal(dictationLimit({}), defaultDictationSeconds)
  for (const value of ['long', true, null, Number.NaN, Infinity])
    assert.equal(dictationLimit({ max_recording_seconds: value }), 120)
  assert.equal(dictationLimit({ max_recording_seconds: 300 }), 300)
  assert.equal(dictationLimit({ max_recording_seconds: 45.9 }), 45)
  assert.equal(dictationLimit({ max_recording_seconds: 9000 }), 600)
  assert.equal(dictationLimit({ max_recording_seconds: 0 }), 0)
})

test('the countdown covers the last ten seconds, or half of a short limit', () => {
  assert.equal(secondsLeft(109.9, 120), undefined)
  assert.equal(secondsLeft(110, 120), 10)
  assert.equal(secondsLeft(118.2, 120), 2)
  assert.equal(secondsLeft(119.5, 120), 1)
  assert.equal(secondsLeft(120, 120), undefined)
  assert.equal(secondsLeft(4, 10), undefined)
  assert.equal(secondsLeft(5, 10), 5)
  assert.equal(secondsLeft(5, 0), undefined)
})

test('copied details name the failure and what led to it, without addresses or keys', () => {
  const at = new Date(2026, 0, 2, 3, 4, 5).getTime()
  assert.equal(eventLine({ at, text: 'microphone changed' }), '03:04:05  microphone changed')
  const text = copyDetails(
    {
      title: 'Voice Stopped',
      message: 'wss://voice.example.com/live?token=abc refused Bearer abc.def',
      detail: 'api_key=abc123',
    },
    [{ at, text: 'conversation started: Standard' }],
  )
  assert.equal(
    text,
    'Voice Stopped\n(address) refused Bearer (hidden)\napi_key=(hidden)\nRecent voice events:\n  03:04:05  conversation started: Standard',
  )
  assert.equal(copyDetails({ title: 'Voice Paused', message: 'Quiet.' }, []), 'Voice Paused\nQuiet.')
  assert.equal(scrubVoice('x '.repeat(200)).length, 160)
  assert.match(scrubVoice('key sk-' + 'a'.repeat(20)), /^key \(hidden\)$/)
})

test('only the last thirty voice events are kept, scrubbed', () => {
  for (let i = 0; i < 40; i++) noteVoice('event ' + i + ' https://example.com/' + i)
  assert.equal(voiceEvents().length, 30)
  assert.equal(voiceEvents()[0].text, 'event 10 (address)')
})

test('a provider error is kept out of the bar and scrubbed in its details', () => {
  assert.deepEqual(readableReason(' The model is busy. '), { reason: 'The model is busy.' })
  const raw = readableReason('500 from https://api.example.com/v1?key=abc\nTraceback')
  assert.equal(raw.reason, 'The conversation could not go on.')
  assert.equal(raw.detail, '500 from (address)\nTraceback')
  assert.equal(readableReason('x '.repeat(100)).reason, raw.reason)
  assert.deepEqual(readableReason(' '), { reason: raw.reason })
})

test('a refused microphone points to System Settings, a missing one does not', () => {
  assert.ok(micRefused('Microphone access is off. Check microphone access in System Settings and try again.'))
  assert.ok(micRefused('Allow microphone access to start a voice conversation.'))
  assert.ok(!micRefused('The microphone disconnected.'))
  assert.ok(!micRefused('Turn on the lights.'))
  assert.equal(sentence('Paused after 2 minutes of silence'), 'Paused after 2 minutes of silence.')
  assert.equal(sentence('已暂停。'), '已暂停。')
})

test('the introduction holds the first rows of the guide, and every line has both Chinese scripts', () => {
  const rows = voiceHelp('memo', true)
  assert.deepEqual(
    rows.slice(0, introRows).map((row) => row.title),
    ['Just Talk', 'Interrupt Anytime', 'It’s all in the chat', 'Keeps Going in the Background'],
  )
  const words = [
    ...rows,
    ...voiceHelp('memo', false),
    ...voiceHelp('dictate', true),
    ...voiceHelp('dictate', false),
    ...(['talk', 'nowHold', 'holdToRecord'] as const).flatMap((tip) => [
      voiceTip(tip, 'memo'),
      voiceTip(tip, 'dictate'),
    ]),
  ]
  for (const { title, body } of words)
    for (const line of [title, body])
      for (const script of ['zh-Hans', 'zh-Hant'] as const) assert.notEqual(uiText(line, script), line, line)
  assert.match(voiceTip('talk', 'memo').body, /voice memo/)
  assert.match(voiceTip('talk', 'dictate').body, /to dictate/)
})
