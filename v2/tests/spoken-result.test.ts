import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import WS from 'ws'
import { LiveVoice } from '../electron/liveVoice'
import { SpokenResult } from '../src/shared/spokenResult'

const audio = { kind: 'audio' as const, data: 'AAA=' }

test('a result cut off before any sound is offered once, after the voice answers the interruption', () => {
  const result = new SpokenResult()
  result.say('The drawings are ready to review.')
  assert.equal(result.accept({ kind: 'interrupt' }), undefined)
  assert.equal(result.accept(audio), undefined)
  assert.equal(result.accept({ kind: 'output', text: 'Yes, go ahead.' }), undefined)
  assert.equal(result.accept({ kind: 'ended' }), 'The drawings are ready to review.')
  assert.equal(result.accept({ kind: 'interrupt' }), undefined)
  assert.equal(result.accept({ kind: 'ended' }), undefined)
})

test('a result that was heard, even partly or after the interruption, is not repeated', () => {
  const result = new SpokenResult()
  result.say('The drawings are ready to review.')
  result.accept(audio)
  result.accept({ kind: 'interrupt' })
  assert.equal(result.accept({ kind: 'ended' }), undefined)
  result.say('The drawings are ready to review.')
  result.accept({ kind: 'interrupt' })
  result.accept({ kind: 'output', text: 'The drawings are' })
  result.accept({ kind: 'output', text: ' ready to review.' })
  assert.equal(result.accept({ kind: 'ended' }), undefined)
  assert.equal(new SpokenResult().accept({ kind: 'ended' }), undefined)
})

test('Grok Live says a delegated result again exactly once', async () => {
  const sent: Record<string, unknown>[] = []
  const socket = Object.assign(new EventEmitter(), {
    readyState: WS.OPEN,
    bufferedAmount: 0,
    terminate() {},
    send: (body: string) => sent.push(JSON.parse(body)),
  })
  const voice = new LiveVoice(
    async (q) =>
      q.path.endsWith('/status')
        ? { engines: { 'grok-live': { available: true } } }
        : { token: 'short', url: 'wss://api.x.ai/v1/realtime', session_update: { type: 'session.update', session: {} } },
    () => 'studio',
    () => {},
    () => socket as unknown as WS,
  )
  const call = { profile: 'otto', id: randomUUID() }
  await voice.run({ ...call, action: 'start', engine: 'grok-live', history: [] })
  const packet = (body: object) => socket.emit('message', Buffer.from(JSON.stringify(body)), false)
  socket.emit('open')
  packet({ type: 'session.updated' })
  packet({ type: 'response.function_call_arguments.done', call_id: 'c1', name: 'ask_hermes', arguments: '{"request":"check"}' })
  await voice.run({ ...call, action: 'answer', call: 'c1', text: '', status: 'working' })
  await voice.run({ ...call, action: 'answer', call: 'c1', text: 'All checks passed today.' })
  const spoken = () => sent.filter((row) => JSON.stringify(row).includes('All checks passed today.')).length
  assert.equal(spoken(), 1)
  packet({ type: 'input_audio_buffer.speech_started' })
  assert.equal(spoken(), 1)
  packet({ type: 'response.done', response: { status: 'completed' } })
  assert.equal(spoken(), 2)
  packet({ type: 'input_audio_buffer.speech_started' })
  packet({ type: 'response.done', response: { status: 'completed' } })
  assert.equal(spoken(), 2)
  await voice.close()
})
