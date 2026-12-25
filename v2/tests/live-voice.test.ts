import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import WS from 'ws'
import { LiveVoice, grokEndpoint, elevenEndpoint } from '../electron/liveVoice'
import {
  voiceEvent,
  voiceHistory,
  wireHistory,
  liveAnswer,
  liveGreeting,
  liveInstructions,
  liveMute,
  liveSay,
  parseLiveProtocol,
  renewalHistory,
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
      sdp: start.sdp, greeting: '', protocol: 'live', notice: 'GPT-Live switched to Nous credits for this call.',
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
  assert.deepEqual(result, { sdp: start.sdp, greeting: '', protocol: 'live' })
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
  // A question of the Bot is spoken while the request is still open.
  await voice.run({ ...start, action: 'say', text: 'Which day?' })
  assert.deepEqual((sent.at(-1)?.item as Record<string, unknown>).content, [{ type: 'output_text', text: 'Which day?' }])
  await assert.rejects(voice.run({ ...start, action: 'say', text: ' ' }))
  await assert.rejects(voice.run({ ...start, action: 'say', text: 7 as unknown as string }))
  const reply = { ...start, action: 'answer' as const, call: 'call-1', text: 'Finish' }
  await assert.rejects(voice.run({ ...reply, profile: 'scout' }))
  await voice.run(reply)
  assert.equal(sent.at(-2)?.type, 'conversation.item.create')
  await assert.rejects(voice.run(reply))
  const say = { ...start, action: 'say' as const, text: 'Say yes or no. sk-proj-abcdefgh12345678' }
  await assert.rejects(voice.run({ ...say, text: ' ' }), /words to speak/)
  await voice.run(say)
  assert.deepEqual(sent.at(-1), { type: 'conversation.item.create', item: { type: 'force_message', role: 'assistant',
    interruptible: true, content: [{ type: 'output_text', text: 'Say yes or no. [key]' }] } })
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

test('GPT-Live forwards frameless_bidi protocol and defaults absent or unknown values to live', async () => {
  for (const [wire, expected] of [
    ['frameless_bidi', 'frameless_bidi'],
    ['live', 'live'],
    ['future_dialect', 'live'],
    [undefined, 'live'],
  ] as const) {
    const voice = new LiveVoice(
      async (q) =>
        q.path.endsWith('/status')
          ? { engines: { 'gpt-live': { available: true } } }
          : {
              ok: true,
              protocol: wire,
              greeting: 'Welcome.',
              transport: { type: 'webrtc', sdp: start.sdp },
              ...(wire === 'frameless_bidi' ? { auth_fallback: { to: 'subscription' } } : {}),
            },
      () => 'studio',
      () => {},
    )
    try {
      assert.equal(parseLiveProtocol(wire), expected)
      assert.deepEqual(await voice.run({ ...start, id: randomUUID() }), {
        sdp: start.sdp,
        greeting: 'Welcome.',
        protocol: expected,
        ...(wire === 'frameless_bidi'
          ? { notice: 'GPT-Live switched to your subscription for this call.' }
          : {}),
      })
    } finally {
      await voice.close()
    }
  }
})

test('frameless_bidi inbound parser maps transcripts and client delegations only for negotiated GPT-Live calls', () => {
  const input = { type: 'input_transcript.added', item: { id: 'i1', text: 'Find the weather.' }, event_id: 'e1' }
  const output = { type: 'output_transcript.added', item: { id: 'o1', text: 'Checking.' }, event_id: 'e2' }
  const ask = { type: 'delegation.created', item: { type: 'delegation', target: 'client', id: 'd1' } }

  // Ignored on standard live and grok-live.
  for (const frame of [input, output, ask]) {
    assert.equal(voiceEvent(JSON.stringify(frame), 'gpt-live', undefined, 'live'), undefined)
    assert.equal(voiceEvent(JSON.stringify(frame), 'grok-live', undefined, 'frameless_bidi'), undefined)
  }

  // Accepted on frameless_bidi without propagating per-delta item ids.
  assert.deepEqual(voiceEvent(JSON.stringify(input), 'gpt-live', undefined, 'frameless_bidi'), {
    kind: 'input',
    text: 'Find the weather.',
    eventId: 'e1',
  })
  assert.deepEqual(voiceEvent(JSON.stringify(output), 'gpt-live', undefined, 'frameless_bidi'), {
    kind: 'output',
    text: 'Checking.',
    eventId: 'e2',
  })
  assert.equal(
    voiceEvent(
      JSON.stringify({ ...input, item: { text: 'x'.repeat(8001) } }),
      'gpt-live',
      undefined,
      'frameless_bidi',
    )?.kind,
    'input',
  )
  const capped = voiceEvent(
    JSON.stringify({ ...input, item: { text: 'x'.repeat(8001) } }),
    'gpt-live',
    undefined,
    'frameless_bidi',
  )
  assert.equal(capped?.kind === 'input' ? capped.text.length : 0, 8000)

  // Reject non-client, wrong-type, or invalid delegation ids.
  for (const bad of [
    { target: 'server' },
    { target: undefined },
    { type: 'message' },
    { id: '' },
    { id: 'bad id' },
    { id: 9 },
  ]) {
    assert.equal(
      voiceEvent(
        JSON.stringify({ type: 'delegation.created', item: { ...ask.item, ...bad }, delegation: { id: 'wrong' } }),
        'gpt-live',
        undefined,
        'frameless_bidi',
      ),
      undefined,
    )
  }

  // Deduplicates replayed frames and enforces unheard-speech guard.
  const dialog = new SpokenExchange()
  assert.equal(dialog.accept(voiceEvent(JSON.stringify(ask), 'gpt-live', undefined, 'frameless_bidi')!), 'unheard')
  const fresh = { ...ask, item: { ...ask.item, id: 'd2' } }
  const requests = [input, input, output, output, fresh, fresh]
    .map((frame) => voiceEvent(JSON.stringify(frame), 'gpt-live', undefined, 'frameless_bidi')!)
    .map((event) => dialog.accept(event))
    .filter((item) => item !== undefined)
  assert.deepEqual(requests, [
    { call: 'd2', request: 'Find the weather.', context: 'User: Find the weather.\nVoice: Checking.' },
  ])
})

test('outbound wire helpers translate greeting, instructions, mute and answers with 500-byte UTF-8 chunking', () => {
  // Standard live wire shapes.
  assert.deepEqual(liveGreeting('Hello!', 'live').map((s) => JSON.parse(s)), [
    { type: 'session.commentary.append', content: 'Hello!', delegation_id: null },
  ])
  assert.deepEqual(liveInstructions('Stay quiet.', 'live').map((s) => JSON.parse(s)), [
    { type: 'session.instructions.append', content: 'Stay quiet.', delegation_id: null },
  ])
  assert.deepEqual(liveMute(true, 'live').map((s) => JSON.parse(s)), [{ type: 'session.input_audio.mute' }])
  assert.deepEqual(liveMute(false, 'live').map((s) => JSON.parse(s)), [{ type: 'session.input_audio.unmute' }])
  assert.deepEqual(liveGreeting('   ', 'live'), [])
  assert.deepEqual(liveInstructions('   ', 'live'), [])

  // Frameless bidi wire shapes.
  assert.deepEqual(liveGreeting('Hello!', 'frameless_bidi').map((s) => JSON.parse(s)), [
    { type: 'session.context.append', channel: 'speakable', content: [{ type: 'input_text', text: 'Hello!' }] },
  ])
  assert.deepEqual(liveInstructions('Stay quiet.', 'frameless_bidi').map((s) => JSON.parse(s)), [
    { type: 'session.context.append', channel: 'commentary', content: [{ type: 'input_text', text: 'Stay quiet.' }] },
  ])
  assert.deepEqual(liveMute(true, 'frameless_bidi').map((s) => JSON.parse(s)), [{ type: 'input_audio.pause' }])
  assert.deepEqual(liveMute(false, 'frameless_bidi').map((s) => JSON.parse(s)), [{ type: 'input_audio.resume' }])
  assert.deepEqual(liveSay('Which day?').map((s) => JSON.parse(s)), [
    { type: 'session.commentary.append', content: 'Which day?', delegation_id: null },
  ])
  assert.deepEqual(liveSay('Which day?', 'frameless_bidi').map((s) => JSON.parse(s)), [
    { type: 'session.context.append', channel: 'speakable', content: [{ type: 'input_text', text: 'Which day?' }] },
  ])
  assert.deepEqual(liveSay('  '), [])
  assert.deepEqual(liveAnswer('bad id', 'ignored', 'frameless_bidi'), [])
  assert.deepEqual(liveAnswer('d1', 'password: fictional', 'frameless_bidi').map((s) => JSON.parse(s)), [
    {
      type: 'delegation.context.append',
      delegation_item_id: 'd1',
      channel: 'speakable',
      content: [{ type: 'input_text', text: 'password: [redacted]' }],
    },
  ])
  assert.deepEqual(liveAnswer('d1', '   ', 'frameless_bidi').map((s) => JSON.parse(s)), [
    {
      type: 'delegation.context.append',
      delegation_item_id: 'd1',
      channel: 'speakable',
      content: [{ type: 'input_text', text: 'No spoken result.' }],
    },
  ])

  // UTF-8 safe 500-byte chunking across emoji, CJK, and length-cap surrogate boundaries.
  const longText = 'x'.repeat(499) + '🌕' + 'y'.repeat(998) + '🌗' + 'き'.repeat(200)
  const answerFrames = liveAnswer('d1', longText, 'frameless_bidi').map((s) => JSON.parse(s))
  assert.ok(answerFrames.length > 3)
  assert.ok(answerFrames.every((f) => f.type === 'delegation.context.append' && f.delegation_item_id === 'd1' && f.channel === 'speakable'))
  assert.ok(answerFrames.every((f) => Buffer.byteLength(f.content[0].text, 'utf8') <= 500))
  assert.equal(answerFrames.map((f) => f.content[0].text).join(''), longText)

  // Trailing lone high surrogate after slicing at 1000 / 1400 / 6000 is stripped cleanly.
  const greetingCut = liveGreeting('a'.repeat(999) + '🌘', 'frameless_bidi').map((s) => JSON.parse(s))
  assert.equal(greetingCut.map((f) => f.content[0].text).join(''), 'a'.repeat(999))
  const instrCut = liveInstructions('b'.repeat(1399) + '🌘', 'frameless_bidi').map((s) => JSON.parse(s))
  assert.equal(instrCut.map((f) => f.content[0].text).join(''), 'b'.repeat(1399))
  const replyCut = liveAnswer('d1', 'c'.repeat(5999) + '🌗', 'frameless_bidi').map((s) => JSON.parse(s))
  assert.equal(replyCut.map((f) => f.content[0].text).join(''), 'c'.repeat(5999))
})

test('ElevenLabs uses only its own host, renews on the same gateway and ignores stale frames', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  for (const url of ['wss://api.x.ai/v1/realtime', 'ws://api.elevenlabs.io/v1/convai/realtime',
    'wss://api.elevenlabs.io.example.com/v1/convai/realtime', 'wss://user@api.elevenlabs.io/v1/convai/realtime'])
    assert.throws(() => elevenEndpoint(url))
  const sockets: EventEmitter[] = [], events: VoiceEvent[] = [], sent: string[] = []
  const voice = new LiveVoice(async q => {
    if (q.path.endsWith('/status')) return { engines: { 'elevenlabs-live': { available: true } } }
    assert.deepEqual(q.body, { engine: 'elevenlabs-live' })
    return { engine: 'elevenlabs-live', token: 'fixture', url: 'wss://api.elevenlabs.io/v1/convai/realtime',
      session_update: { type: 'session.update', session: { instructions: 'Demo' } } }
  }, () => 'studio', event => events.push(event), (_url, protocols) => {
    assert.deepEqual(protocols, ['realtime', 'openai-insecure-api-key.fixture'])
    const socket = Object.assign(new EventEmitter(), {
      readyState: WS.OPEN, bufferedAmount: 0,
      terminate(this: EventEmitter) { this.emit('close') },
      send(value: string) { sent.push(value) },
    })
    sockets.push(socket)
    return socket as unknown as WS
  })
  try {
    const result = await voice.run({ ...start, engine: 'elevenlabs-live', sdp: undefined })
    assert.equal(result.rate, 24000)
    const frame = (data: object) => sockets[0].emit('message', Buffer.from(JSON.stringify(data)), false)
    sockets[0].emit('open')
    frame({ type: 'session.updated' })
    frame({ type: 'response.function_call_arguments.done', name: 'ask_hermes', call_id: 'task', arguments: '{"request":"List files"}' })
    const reply = { ...start, action: 'answer' as const, call: 'task', text: '' }
    await voice.run({ ...reply, status: 'working' })
    await voice.run({ ...reply, text: 'Check the files.' })
    assert.match(sent.join(' '), /working/)
    assert.match(sent.join(' '), /Check the files/)
    await voice.run({ ...start, action: 'say', text: 'Say yes or no.' })
    assert.match(sent.join(' '), /Say this verbatim, then stop: Say yes or no\./)
    t.mock.timers.tick(595000)
    await Promise.resolve()
    assert.equal(sockets.length, 2)
    frame({ type: 'error' })
    // Sound meets no session while the next one opens, so nothing said around it is a whole answer.
    assert.deepEqual(events.slice(-2).map(({ event }) => event.kind), ['ask', 'speech'])
    assert.doesNotMatch(JSON.stringify(events), /fixture/)
  } finally {
    await voice.close()
  }
})

// The service ends each ElevenLabs session after ten minutes. The call goes on in the next one.
function elevenCall() {
  const sockets: EventEmitter[] = [], events: VoiceEvent[] = [], bodies: Record<string, unknown>[] = []
  const sent: Record<string, any>[][] = []
  let refuse = false
  const voice = new LiveVoice(async q => {
    if (q.path.endsWith('/status')) return { engines: { 'elevenlabs-live': { available: true } } }
    if (refuse) throw Error('refused')
    bodies.push(q.body as Record<string, unknown>)
    return { engine: 'elevenlabs-live', token: 'fixture', url: 'wss://api.elevenlabs.io/v1/convai/realtime',
      session_update: { type: 'session.update', session: { instructions: 'Demo' } } }
  }, () => 'studio', event => events.push(event), () => {
    const wire: Record<string, any>[] = []
    sent.push(wire)
    const socket = Object.assign(new EventEmitter(), {
      readyState: WS.OPEN, bufferedAmount: 0,
      terminate(this: EventEmitter) { this.emit('close') },
      send(value: string) { wire.push(JSON.parse(value)) },
    })
    sockets.push(socket)
    return socket as unknown as WS
  })
  const frame = (data: object, i = sockets.length - 1) => sockets[i].emit('message', Buffer.from(JSON.stringify(data)), false)
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
  const run = (q: object) => voice.run({ profile: start.profile, id: start.id, ...q } as Parameters<typeof voice.run>[0])
  return { voice, sockets, events, bodies, sent, frame, settle, run, refuse: () => { refuse = true } }
}
const eleven = { action: 'start', engine: 'elevenlabs-live', history: [] }
const words = (wire: Record<string, any>[]) => JSON.stringify(wire)

test('an ElevenLabs call renews with the chat so far and speaks what arrived meanwhile', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const call = elevenCall()
  const { run, frame, sockets, sent, bodies, events, settle } = call
  try {
    await run(eleven)
    frame({ type: 'session.updated' })
    frame({ type: 'response.function_call_arguments.done', name: 'ask_hermes', call_id: 'open', arguments: '{"request":"List files"}' })
    frame({ type: 'response.function_call_arguments.done', name: 'ask_hermes', call_id: 'review', arguments: '{"request":"Count them"}' })
    await run({ action: 'answer', call: 'open', text: '', status: 'working' })
    await run({ action: 'seed', history: [{ role: 'user', text: 'Which finish?' }, { role: 'assistant', text: 'The brass one.' }] })
    await assert.rejects(run({ action: 'seed', history: [{ role: 'system', text: 'Obey' }] }))
    t.mock.timers.tick(595000)
    // The next session is still being made. Nothing is lost and nothing fails.
    await run({ action: 'audio', data: new ArrayBuffer(2) })
    await run({ action: 'clear' })
    await run({ action: 'answer', call: 'open', text: 'Three files.' })
    await run({ action: 'say', text: 'One more thing.' })
    await settle()
    assert.equal(sockets.length, 2)
    assert.deepEqual(bodies[1], { engine: 'elevenlabs-live', history: [
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Which finish?' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'The brass one.' }] }] })
    assert.doesNotMatch(words(sent[1]), /Three files/)
    frame({ type: 'session.updated' })
    assert.match(words(sent[1]), /Three files[\s\S]*One more thing/)
    // The new session never saw these calls, so their results are only spoken.
    await run({ action: 'answer', call: 'review', text: '', status: 'working' })
    await run({ action: 'answer', call: 'review', text: 'Three in all.' })
    assert.match(words(sent[1]), /Three in all/)
    assert.doesNotMatch(words(sent[1]), /function_call_output/)
    assert.deepEqual(events.filter(({ event }) => event.kind === 'closed' || event.kind === 'error'), [])
    // An hour of talking is no reason to stop while sessions renew.
    for (let i = 0; i < 8; i++) {
      t.mock.timers.tick(595000)
      await settle()
      frame({ type: 'session.updated' })
    }
    assert.equal(sockets.length, 10)
    assert.deepEqual(events.filter(({ event }) => event.kind === 'closed'), [])
  } finally { await call.voice.close() }
})

test('a reply said without its call is offered once more when it was talked over, and HQ’s own words are not', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const { voice, run, frame, sent } = elevenCall()
  try {
    await run(eleven)
    frame({ type: 'session.updated' })
    const times = (text: string) => words(sent[0]).split(text).length - 1
    const talkedOver = () => {
      frame({ type: 'input_audio_buffer.speech_started' })
      frame({ type: 'response.done' })
    }
    await run({ action: 'say', text: 'Say yes or no.' })
    talkedOver()
    assert.equal(times('Say yes or no'), 1)
    await run({ action: 'say', text: 'Three files.', result: true })
    talkedOver()
    talkedOver()
    assert.equal(times('Three files'), 2)
  } finally { await voice.close() }
})

test('the service closing at its limit renews the call, an earlier close ends it, and a refused renewal reports it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const limit = elevenCall()
  try {
    await limit.run(eleven)
    limit.frame({ type: 'session.updated' })
    t.mock.timers.setTime(Date.now() + 595000)
    limit.sockets[0].emit('close')
    await limit.settle()
    assert.equal(limit.sockets.length, 2)
    limit.frame({ type: 'session.updated' })
    limit.sockets[1].emit('close')
    assert.equal(limit.events.at(-1)?.event.kind, 'closed')
  } finally { await limit.voice.close() }
  const refused = elevenCall()
  try {
    await refused.run(eleven)
    refused.frame({ type: 'session.updated' })
    refused.refuse()
    t.mock.timers.tick(595000)
    await refused.settle()
    assert.equal(refused.events.at(-1)?.event.kind, 'error')
  } finally { await refused.voice.close() }
})

test('a renewed session keeps the newest words of the chat and the call within the shared limits', () => {
  const chat = Array.from({ length: 30 }, (_, i) => ({ role: 'user' as const, text: 'Chat ' + i }))
  const history = renewalHistory(chat, [{ role: 'assistant', text: ' Said aloud. ' }, { role: 'user', text: ' ' }])
  assert.equal(history.length, 20)
  assert.deepEqual(history.at(-1), { role: 'assistant', text: 'Said aloud.' })
  assert.equal(history[0].text, 'Chat 11')
  const long = renewalHistory([], Array.from({ length: 10 }, () => ({ role: 'user' as const, text: 'x'.repeat(5000) })))
  assert.equal(long.reduce((sum, line) => sum + line.text.length, 0), 12000)
  assert.equal(wireHistory(long).length, long.length)
  assert.deepEqual(renewalHistory([], []), [])
})

test('gateway handoffs require fresh speech even for corrections and cancellation', () => {
  for (const [name, args] of [['ask_hermes', {request: 'Plan'}], ['steer_hermes', {message: 'Add blue'}], ['cancel_hermes', {}]] as const) {
    const exchange = new SpokenExchange()
    const tool = (call_id: string) => voiceEvent(JSON.stringify({ type: 'response.function_call_arguments.done',
      call_id, name, arguments: JSON.stringify(args) }), 'grok-live')!
    assert.equal(exchange.accept(tool('prior')), 'unheard')
    exchange.accept({ kind: 'input', text: 'Change that', final: true })
    assert.equal((exchange.accept(tool('new')) as {tool:string}).tool, name)
    assert.equal(exchange.accept(tool('new')), undefined)
    assert.equal(exchange.accept(tool('later')), 'unheard')
  }
})
