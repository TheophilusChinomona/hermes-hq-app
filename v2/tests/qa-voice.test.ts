import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import assert from 'node:assert/strict'
import test from 'node:test'
import WS from 'ws'
import { LiveVoice } from '../electron/liveVoice'
import { SpokenExchange, voiceEvent, voiceHistory, type VoiceEvent } from '../src/shared/liveVoice'
import type { Message, Thread } from '../src/shared/types'
import { canSendMemo, memoRelease } from '../src/shared/voiceMemo'
import { watchInput } from '../src/audioOutput'

test('an explicit input survives a default switch and stops exactly once when removed', async () => {
  let devices = [
    { kind: 'audioinput' as const, deviceId: 'default', groupId: 'Built-in' },
    { kind: 'audioinput' as const, deviceId: 'usb', groupId: 'External' },
  ]
  const media = Object.assign(new EventTarget(), { enumerateDevices: async () => devices })
  const changed = async () => {
    media.dispatchEvent(new Event('devicechange'))
    await new Promise((resolve) => setImmediate(resolve))
  }
  let selected = 0,
    automatic = 0
  const one = watchInput('usb', () => selected++, media)
  const two = watchInput('', () => automatic++, media)
  devices = [{ ...devices[0], groupId: 'Headset' }, devices[1]]
  await changed()
  assert.deepEqual([automatic, selected], [1, 0])
  devices = devices.slice(0, 1)
  await changed()
  await changed()
  assert.deepEqual([automatic, selected], [1, 1])
  one()
  two()
})

test('input monitoring learns the first identified route when permission was initially pending', async () => {
  let input = ''
  const media = Object.assign(new EventTarget(), {
    enumerateDevices: async () => [{ kind: 'audioinput' as const, deviceId: 'default', groupId: input }],
  })
  let pauses = 0
  const release = watchInput('', () => pauses++, media)
  const update = async (route: string) => {
    input = route
    media.dispatchEvent(new Event('devicechange'))
    await new Promise((resolve) => setImmediate(resolve))
  }
  await update('Built-in')
  assert.equal(pauses, 0)
  await update('Bluetooth')
  assert.equal(pauses, 1)
  release()
})

test('replayed transcript events are ignored while intentional repetitions are preserved', () => {
  const exchange = new SpokenExchange()
  const input = { type: 'session.input_transcript.delta', delta: 'Hello ', event_id: 'part-one' }
  const output = { type: 'session.output_transcript.delta', delta: 'Hi.', event_id: 'answer' }
  for (const frame of [input, input, { ...input, event_id: 'part-two' }, output, output])
    exchange.accept(voiceEvent(JSON.stringify(frame), 'gpt-live')!)
  assert.deepEqual(exchange.transcript, [
    { role: 'user', text: 'Hello Hello ' },
    { role: 'assistant', text: 'Hi.' },
  ])
})

test('a muted item cannot authorize a request when its final arrives after unmuting', () => {
  const exchange = new SpokenExchange()
  exchange.accept({ kind: 'input', text: 'Muted', item: 'muted' }, false)
  exchange.accept({ kind: 'input', text: 'Muted words.', item: 'muted', final: true })
  assert.equal(exchange.accept({ kind: 'ask', call: 'belated' }), 'unheard')
  assert.deepEqual(exchange.transcript, [])
})

test('only benign cancellation errors keep a live call open, and failed responses pause it', () => {
  const parse = (data: object) => voiceEvent(JSON.stringify(data), 'grok-live')
  assert.equal(
    parse({ type: 'error', error: { message: 'There is no active response to cancel.' } }),
    undefined,
  )
  assert.deepEqual(parse({ type: 'response.done', response: { status: 'failed' } }), { kind: 'error' })
  assert.deepEqual(parse({ type: 'error', error: { code: 'token_expired' } }), { kind: 'error' })
})

test('live words settle in their original position when a reply and another item arrive before the final', () => {
  const exchange = new SpokenExchange()
  exchange.accept({ kind: 'input', item: 'a', text: 'The red' })
  exchange.accept({ kind: 'output', text: 'Which one?' })
  exchange.accept({ kind: 'input', item: 'b', text: 'and blue' })
  exchange.accept({ kind: 'input', item: 'a', text: 'The green', final: true })
  exchange.accept({ kind: 'input', item: 'b', text: 'and blue.', final: true })
  exchange.accept({ kind: 'input', item: 'a', text: 'Duplicate', final: true })
  assert.deepEqual(exchange.transcript, [
    { role: 'user', text: 'The green' },
    { role: 'assistant', text: 'Which one?' },
    { role: 'user', text: 'and blue.' },
  ])
  assert.deepEqual(exchange.accept({ kind: 'ask', call: 'ask-1' }), {
    call: 'ask-1',
    request: 'The green and blue.',
    context: 'User: The green\nVoice: Which one?\nUser: and blue.',
  })
})

test('a late final updates the transcript without authorizing another handoff of the same words', () => {
  const exchange = new SpokenExchange()
  exchange.accept({ kind: 'input', item: 'one', text: 'Plan Friday' })
  assert.ok(exchange.accept({ kind: 'ask', call: 'first' }))
  exchange.accept({ kind: 'input', item: 'one', text: 'Plan Friday.', final: true })
  assert.deepEqual(exchange.transcript, [{ role: 'user', text: 'Plan Friday.' }])
  assert.equal(exchange.accept({ kind: 'ask', call: 'repeat', request: 'Repeat the old task' }), 'unheard')
  exchange.accept({ kind: 'input', item: 'two', text: 'Plan Friday.', final: true })
  assert.deepEqual(exchange.accept({ kind: 'ask', call: 'fresh' }), {
    call: 'fresh',
    request: 'Plan Friday.',
    context: 'User: Plan Friday.\nUser: Plan Friday.',
  })
})

test('sharing recent chat excludes partial, protected and recovery rows from either speaker', () => {
  const history = voiceHistory([
    { role: 'user', text: 'Keep the samples' },
    { role: 'user', text: 'Unavailable projection', protectedTurn: true },
    { role: 'assistant', text: 'Partway', pending: true },
    { role: 'assistant', text: 'Unavailable reply', protectedTurn: true },
    { role: 'assistant', text: 'Try again', recovery: 'reconnect' },
    { role: 'assistant', text: 'Decision', decision: { id: 'd', kind: 'approval', choice: 'No' } },
    { role: 'assistant', text: 'Done.' },
  ] as Message[])
  assert.deepEqual(history, [
    { role: 'user', text: 'Keep the samples' },
    { role: 'assistant', text: 'Done.' },
  ])
})

const start = {
  action: 'start' as const,
  profile: 'jasper',
  id: randomUUID(),
  engine: 'grok-live' as const,
  history: [],
}
function fakeProvider() {
  const events: VoiceEvent[] = []
  const frames: { type: string; item?: { call_id?: string; output?: string } }[] = []
  const socket = Object.assign(new EventEmitter(), {
    readyState: WS.OPEN,
    bufferedAmount: 0,
    terminate() {},
    send(body: string) {
      frames.push(JSON.parse(body))
    },
  })
  const receive = (data: object) => socket.emit('message', Buffer.from(JSON.stringify(data)), false)
  const voice = new LiveVoice(
    async (q) =>
      q.path.endsWith('/status')
        ? { engines: { 'grok-live': { available: true } } }
        : { url: 'wss://api.x.ai/v1/realtime', token: 'fixture', voice: 'Demo' },
    () => 'fixture',
    (event) => events.push(event),
    () => socket as unknown as WS,
  )
  return { events, frames, socket, receive, voice }
}

test('a replayed audio frame is emitted only once and a new frame with the same samples still plays', async (t) => {
  const { events, socket, receive, voice } = fakeProvider()
  t.after(() => voice.close())
  await voice.run(start)
  socket.emit('open')
  receive({ type: 'session.updated' })
  const first = { type: 'response.audio.delta', delta: 'AAAAAA==', event_id: 'audio-1' }
  receive(first)
  receive(first)
  receive({ ...first, event_id: 'audio-2' })
  assert.equal(events.filter((e) => e.event.kind === 'audio').length, 2)
})

test('a replayed Grok tool call cannot be answered twice, including after declining', async (t) => {
  const { events, frames, socket, receive, voice } = fakeProvider()
  t.after(() => voice.close())
  await voice.run(start)
  socket.emit('open')
  receive({ type: 'session.updated' })
  const request = {
    type: 'response.function_call_arguments.done',
    name: 'ask_agent',
    call_id: 'one',
    arguments: '{"request":"Check the samples"}',
  }
  receive(request)
  receive(request)
  const decline = { ...start, action: 'answer' as const, call: 'one', text: 'Declined' }
  await voice.run(decline)
  receive(request)
  assert.equal(events.filter((e) => e.event.kind === 'ask').length, 1)
  await assert.rejects(voice.run(decline), /active voice request/)
  assert.equal(frames.filter((f) => f.item?.call_id === 'one').length, 1)
  assert.equal(frames.filter((f) => f.type === 'response.create').length, 1)
})

test('a refused tool gets a single non-tool continuation without opening a Bot request', async (t) => {
  const { events, frames, socket, receive, voice } = fakeProvider()
  t.after(() => voice.close())
  await voice.run(start)
  socket.emit('open')
  receive({ type: 'session.updated' })
  const unknown = {
    type: 'response.function_call_arguments.done',
    call_id: 'refused',
    name: 'other_tool',
    arguments: '{}',
  }
  receive(unknown)
  receive(unknown)
  assert.equal(
    events.some((e) => e.event.kind === 'ask'),
    false,
  )
  assert.equal(frames.filter((f) => f.item?.call_id === 'refused').length, 1)
  assert.deepEqual(frames.at(-1), { type: 'response.create', response: { tool_choice: 'none' } })
  assert.equal(voiceEvent(JSON.stringify(unknown), 'grok-live'), undefined)
})

test('expired live authorization is rejected before dialing and the next attempt gets its own session', async () => {
  let expired = true,
    dialed = 0
  const socket = Object.assign(new EventEmitter(), { terminate() {} })
  const voice = new LiveVoice(
    async (q) =>
      q.path.endsWith('/status')
        ? { engines: { 'grok-live': { available: true } } }
        : { token: 'fixture', url: 'wss://api.x.ai/v1/realtime', expires_at: expired ? 100 : 4_000_000_000 },
    () => 'fixture',
    () => assert.fail(),
    () => {
      dialed++
      return socket as unknown as WS
    },
  )
  try {
    await assert.rejects(voice.run(start), /Could not start/)
    assert.equal(dialed, 0)
    expired = false
    await voice.run({ ...start, id: randomUUID() })
    assert.equal(dialed, 1)
  } finally {
    await voice.close()
  }
})

test('a connection replaced during bootstrap cannot issue a voice session for the next owner', async () => {
  const requests: string[] = []
  let owner = 'original'
  const voice = new LiveVoice(
    async (request) => {
      requests.push(request.path)
      owner = 'replacement'
      return { engines: { 'grok-live': { available: true } } }
    },
    () => owner,
    () => assert.fail('stale event'),
    () => assert.fail('unexpected connection'),
  )
  await assert.rejects(voice.run(start), /Could not start/)
  assert.deepEqual(requests, ['/api/audio/voice-live/status'])
})

test('reconnecting drops late frames and never releases a session through the replacement connection', async () => {
  let owner = 'original'
  const events: VoiceEvent[] = []
  const requests: string[] = []
  const sockets: EventEmitter[] = []
  const voice = new LiveVoice(
    async (request) => {
      requests.push(request.path)
      if (request.path.endsWith('/status'))
        return { engines: { 'grok-live': { available: true }, 'gpt-live': { available: true } } }
      return {
        transport: { type: 'webrtc', sdp: 'v=0\r\nm=audio 9 RTP/AVP 0\r\n' },
        release_id: 'temporary',
        token: 'fixture',
        url: 'wss://api.x.ai/v1/realtime',
      }
    },
    () => owner,
    (event) => events.push(event),
    () => {
      const socket = Object.assign(new EventEmitter(), { terminate() {} })
      sockets.push(socket)
      return socket as unknown as WS
    },
  )
  try {
    await voice.run(start)
    owner = 'another'
    const message = Buffer.from('{"type":"session.updated"}')
    sockets[0].emit('message', message, false)
    assert.equal(events.length, 0)
    const next = { ...start, id: randomUUID() }
    await voice.run(next)
    sockets[0].emit('message', message, false)
    sockets[1].emit('message', message, false)
    assert.deepEqual(
      events.map((e) => e.id),
      [next.id],
    )
    await voice.close()
    await voice.run({ ...start, id: randomUUID(), engine: 'gpt-live', sdp: 'v=0\r\nm=audio 9 RTP/AVP 0\r\n' })
    owner = 'last'
    await voice.close()
    assert.equal(requests.filter((q) => q.endsWith('/release')).length, 0)
  } finally {
    await voice.close()
  }
})

test('a held memo never auto-submits with an unresolved delivery or an unavailable chat', () => {
  const clean = { draft: '', files: [], prompts: [], queued: [], rows: [] } as unknown as Thread
  for (const patch of [
    { archived: true },
    { promptDisconnected: true },
    { rows: [{ delivery: 'unknown' }] },
    { rows: [{ delivery: 'sending' }] },
    { rows: [{ delivery: 'queued' }] },
    { rows: [{ delivery: 'failed' }] },
  ]) {
    const thread = { ...clean, ...patch } as Thread
    assert.equal(memoRelease('hold', 1500, canSendMemo(thread, true)), 'review')
  }
  assert.equal(memoRelease('hold', 1000, canSendMemo(clean, true)), 'send')
})
