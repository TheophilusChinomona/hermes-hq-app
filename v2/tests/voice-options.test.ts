import assert from 'node:assert/strict'
import test from 'node:test'
import { engineBlocked, engineHints, menuEngines, type SpeechStatus } from '../src/shared/engineStatus'
import { voiceHelp } from '../src/shared/voiceHelp'
import { uiText } from '../src/shared/localization'
import { ReplyTurns } from '../src/shared/replyReading'

const words = (key: string, reason?: string) => key.replace('%@', reason ?? '')
const status: SpeechStatus = {
  mode: 'chained',
  known: true,
  engines: [
    { id: 'gpt-live', available: true },
    { id: 'grok-live', available: false, reason: 'no key' },
  ],
}

test('an engine the gateway cannot start says why, and Standard always works', () => {
  assert.equal(engineBlocked('standard', status, words), undefined)
  assert.equal(engineBlocked('gpt-live', status, words), undefined)
  assert.equal(engineBlocked('grok-live', status, words), 'Not available: no key')
  assert.equal(engineBlocked('elevenlabs-live', status, words), 'Not available on this gateway.')
})
test('an older gateway refuses only the engine that needs Hermes 1.0, and nothing is refused before it answers', () => {
  const old: SpeechStatus = { mode: '', engines: [] }
  assert.equal(engineBlocked('grok-live', old, words), undefined)
  assert.equal(engineBlocked('elevenlabs-live', old, words), 'Needs a gateway running Hermes 1.0 or newer.')
  assert.equal(engineBlocked('gemini-live', old, words), 'Needs a gateway running Hermes 1.0.8 or newer.')
  assert.equal(engineBlocked('gemini-live', status, words), 'Needs a gateway running Hermes 1.0.8 or newer.')
  assert.equal(engineBlocked('elevenlabs-live', undefined, words), undefined)
})
test('the voice button lists engines that can start and the one in use', () => {
  assert.deepEqual(menuEngines('standard', status), ['standard', 'gpt-live'])
  assert.deepEqual(menuEngines('grok-live', status), ['standard', 'gpt-live', 'grok-live'])
  assert.deepEqual(menuEngines('standard', undefined), [
    'standard',
    'gpt-live',
    'grok-live',
    'gemini-live',
    'elevenlabs-live',
  ])
})
test('How Voice Works describes the microphone button that is set, in every language', () => {
  assert.deepEqual(
    voiceHelp('memo', true).map((row) => row.title),
    [
      'Just Talk',
      'Interrupt Anytime',
      'It’s all in the chat',
      'Keeps Going in the Background',
      'Voice Memos',
      'If a Conversation Pauses',
    ],
  )
  assert.equal(voiceHelp('dictate', false)[4].title, 'Dictation')
  const all = [true, false].flatMap((send) => [...voiceHelp('memo', send), ...voiceHelp('dictate', send)])
  for (const text of [...all.flatMap((row) => [row.title, row.body]), ...Object.values(engineHints)])
    for (const language of ['zh-Hans', 'zh-Hant'] as const) assert.notEqual(uiText(text, language), text)
})
test('one reply is read at a time and only the newest waits, once', () => {
  const turns = new ReplyTurns()
  const reply = (id: string) => ({ key: 'otto', id, run: 'run-' + id })
  assert.deepEqual(turns.offer(reply('1'), false), reply('1'))
  assert.equal(turns.offer(reply('1'), false), undefined)
  assert.equal(turns.offer(reply('2'), true), undefined)
  assert.equal(turns.offer(reply('3'), true), undefined)
  assert.equal(turns.waiting('otto'), true)
  assert.equal(turns.waiting('wren'), false)
  assert.deepEqual(turns.ended(), reply('3'))
  assert.equal(turns.ended(), undefined)
  turns.offer(reply('4'), true)
  turns.clear()
  assert.equal(turns.ended(), undefined)
  assert.equal(turns.offer(reply('4'), false), undefined)
})
