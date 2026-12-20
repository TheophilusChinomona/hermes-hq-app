import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import WS from 'ws'
import { LiveVoice, grokEndpoint } from '../electron/liveVoice'
import {
  voiceEvent,
  voiceHistory,
  wireHistory,
  liveAnswer,
  SpokenExchange,
  type VoiceEvent,
} from '../src/shared/liveVoice'
import type { Message } from '../src/shared/types'

const start = {
  action: 'start' as const,
  engine: 'gpt-live' as const,
  profile: 'jasper',
  id: randomUUID(),
  history: [],
  sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n',
}
test('GPT-Live reports only the new funding source when the gateway switches credentials', async () => {
  const voice = new LiveVoice(async q => q.path.endsWith('/status')
    ? { engines: { 'gpt-live': { available: true } } }
    : { transport: { type: 'webrtc', sdp: start.sdp }, auth_fallback: { to: 'nous', detail: 'private' } },
    () => 'studio', () => {})
  try {
    assert.deepEqual(await voice.run(start), {
      sdp: start.sdp, greeting: '', notice: 'GPT-Live switched to Nous credits for this call.',
    })
  } finally {
    await voice.close()
  }
})

test('GPT-Live preserves SDP but withholds credentials and releases a billed session exactly once after cancellation', async () => {
  const releases: unknown[] = []
  let resolve!: () => void, listing!: () => void
  const issued = new Promise<void>((r) => (listing = r))
  const answer = new Promise<void>((r) => (resolve = r))
  const voice = new LiveVoice(
    async (q) => {
      assert.equal(q.profile, 'jasper')
      if (q.path.endsWith('/status')) return { engines: { 'gpt-live': { available: true } } }
      if (q.path.endsWith('/session')) {
        assert.deepEqual(q.body, { engine: 'gpt-live', sdp: start.sdp })
        listing()
        await answer
        return { transport: { type: 'webrtc', sdp: start.sdp }, release_id: 'private', token: 'secret' }
      }
      releases.push(q.body)
      return {}
    },
    () => 'studio',
    () => {},
  )
  const call = voice.run(start)
  await issued
  await voice.close()
  resolve()
  await assert.rejects(call, /Could not start/)
  assert.deepEqual(releases, [{ engine: 'gpt-live', release_id: 'private' }])
  const result = await voice.run(start)
  assert.deepEqual(result, { sdp: start.sdp, greeting: '' })
  await voice.run({ ...start, profile: 'else', action: 'close' })
  assert.equal(releases.length, 1)
  await Promise.all([voice.close(), voice.close()])
  assert.equal(releases.length, 2)
  await assert.rejects(voice.run({ ...start, sdp: start.sdp + 'm=video 8' }))
})

test('Grok Live pins the credential host, suppresses raw secrets, delivers audio and closes on interruption', async () => {
  for (const url of [
    'wss://api.x.ai.example.invalid/v1/realtime',
    'https://api.x.ai/v1/realtime',
    'wss://secret@api.x.ai/v1/realtime',
    'wss://api.x.ai:8888/v1/realtime',
    'wss://api.x.ai/path',
  ])
    assert.throws(() => grokEndpoint(url))
  const events: VoiceEvent[] = [],
    sent: Record<string, unknown>[] = []
  let closed = false
  const socket = Object.assign(new EventEmitter(), {
    readyState: WS.OPEN,
    bufferedAmount: 0,
    terminate() {
      closed = true
    },
    send(body: string) {
      sent.push(JSON.parse(body))
    },
  })
  const voice = new LiveVoice(
    async (q) => {
      if (q.path.endsWith('/status')) return { engines: { 'grok-live': { available: true } } }
      return {
        token: 'ephemeral',
        url: 'wss://api.x.ai/v1/realtime?model=demo',
        session_update: {
          type: 'session.update',
          session: { audio: { input: { format: { rate: 16000 } }, output: { format: { rate: 24000 } } } },
        },
      }
    },
    () => 'studio',
    (q) => events.push(q),
    (url, protocol) => {
      assert.equal(protocol, 'xai-client-secret.ephemeral')
      assert.doesNotMatch(url, /ephemeral/)
      return socket as unknown as WS
    },
  )
  const ready = await voice.run({ ...start, engine: 'grok-live', sdp: undefined })
  assert.deepEqual(ready, { rate: 16000, greeting: '' })
  socket.emit('open')
  function packet(body: object) {
    socket.emit('message', Buffer.from(JSON.stringify(body)), false)
  }
  packet({ type: 'session.updated' })
  await voice.run({ ...start, action: 'audio', data: new Uint8Array([0, 1]).buffer })
  assert.deepEqual(sent.at(-1), { type: 'input_audio_buffer.append', audio: 'AAE=' })
  packet({ type: 'response.audio.delta', delta: 'AAAAAA==' })
  packet({ type: 'input_audio_buffer.speech_started' })
  assert.equal(sent.at(-1)?.type, 'response.cancel')
  packet({
    type: 'response.function_call_arguments.done',
    call_id: 'call-1',
    name: 'ask_agent',
    arguments: '{"request":"prepare notes"}',
  })
  assert.equal(events.at(-1)?.event.kind, 'ask')
  const reply = { ...start, action: 'answer' as const, call: 'call-1', text: 'Finish' }
  await assert.rejects(voice.run({ ...reply, profile: 'scout' }))
  await voice.run(reply)
  assert.equal(sent.at(-2)?.type, 'conversation.item.create')
  await assert.rejects(voice.run(reply))
  packet({ type: 'error', error: { message: 'ephemeral' } })
  assert.doesNotMatch(JSON.stringify(events), /ephemeral/)
  assert.equal(closed, true)
})

test('a new spoken request is required for each reviewed handoff and duplicate model calls are ignored', () => {
  const transcript = new SpokenExchange()
  assert.equal(transcript.accept({ kind: 'ask', call: 'c0', request: 'Do the old task' }), 'unheard')
  transcript.accept({ kind: 'input', text: 'Book a', item: 'i' })
  transcript.accept({ kind: 'input', text: 'Book a table', item: 'i', final: true })
  const ask = voiceEvent(
    JSON.stringify({ type: 'session.delegation.created', delegation: { id: 'c1' } }),
    'gpt-live',
  )!
  assert.deepEqual(transcript.accept(ask), {
    call: 'c1',
    request: 'Book a table',
    context: 'User: Book a table',
  })
  assert.equal(transcript.accept(ask), undefined)
  assert.equal(transcript.accept({ kind: 'ask', call: 'c2' }), 'unheard')
  transcript.accept({ kind: 'input', text: 'Stop listening.' })
  assert.equal(transcript.accept({ kind: 'ask', call: 'c3' }), 'finish')
  assert.equal(liveAnswer('c1', 'ok').map((v) => JSON.parse(v))[0].type, 'session.commentary.append')
  assert.equal(
    voiceEvent('{"type":"response.function_call_arguments.done","name":"other"}', 'grok-live'),
    undefined,
  )
})

test('only reviewed text goes to the live provider', () => {
  const rows = [
    { role: 'user', text: 'hello', files: [{ path: '/private/fixture' }] },
    { role: 'tool', text: 'private' },
    { role: 'assistant', text: 'hi' },
    { role: 'user', delivery: 'failed', text: 'private' },
  ] as Message[]
  const history = wireHistory(voiceHistory(rows))
  assert.deepEqual(
    history.map((m) => m.role),
    ['user', 'assistant'],
  )
  assert.doesNotMatch(JSON.stringify(history), /private/)
  assert.throws(() => wireHistory([{ role: 'user', text: 'x'.repeat(2500) }]))
})
