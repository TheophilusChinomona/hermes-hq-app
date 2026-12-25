import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import test, { mock } from 'node:test'
import WS from 'ws'
import { geminiClosed, geminiEndpoint } from '../electron/geminiLive'
import { GatewayHttpError, type GatewayHttp } from '../electron/gatewayHttp'
import { liveAccess, saveLiveAccess } from '../electron/liveAccess'
import { LiveVoice } from '../electron/liveVoice'
import { ApprovalVoice, type ApprovalStep, type VoiceApproval } from '../src/shared/voiceApproval'
import { GeminiCaptions } from '../src/shared/geminiCaptions'
import type { VoiceEvent } from '../src/shared/liveVoice'

const address =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained'
type Frame = Record<string, any>
class Socket extends EventEmitter {
  readyState: number = WS.OPEN
  bufferedAmount = 0
  sent: Frame[] = []
  constructor(readonly url: string) {
    super()
  }
  send(text: string) {
    this.sent.push(JSON.parse(text))
  }
  terminate() {
    this.readyState = WS.CLOSED
  }
  frame(body: Frame) {
    this.emit('message', Buffer.from(JSON.stringify(body)), true)
  }
  drop(code: number, reason = '') {
    this.readyState = WS.CLOSED
    this.emit('close', code, Buffer.from(reason))
  }
}
const session = (more: Frame = {}) => ({
  ok: true, engine: 'gemini-live', token: 'auth_tokens/demo-1', ws_url: address, model: 'gemini-3.8-live', voice: 'Kore',
  expires_at: '2999-01-01T00:00:00Z', greeting: 'Hello', ...more,
})
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
  await new Promise((r) => setImmediate(r))
}
const speech = (seconds: number) => ({
  modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.alloc(seconds * 48000).toString('base64') } }] },
})
const history = [{ role: 'user' as const, text: 'Plan a picnic' }]

function setup(grant: (body: Frame, turn: number) => Frame = () => session()) {
  const events: VoiceEvent['event'][] = [], sockets: Socket[] = [], bodies: Frame[] = []
  const voice = new LiveVoice(
    async (q) => {
      if (q.path.endsWith('/status')) return { engines: { 'gemini-live': { available: true } } }
      bodies.push(q.body as Frame)
      return grant(q.body as Frame, bodies.length)
    },
    () => 'studio',
    (e) => events.push(e.event),
    (url, protocol) => {
      assert.deepEqual(protocol, [])
      const socket = new Socket(url)
      sockets.push(socket)
      return socket as unknown as WS
    },
  )
  const scope = { profile: 'otto', id: randomUUID() }
  return {
    events, sockets, bodies, voice, scope,
    kinds: () => events.map((e) => e.kind),
    run: (action: Frame) => voice.run({ ...scope, ...action } as Parameters<LiveVoice['run']>[0]),
    async start() {
      const call = voice.run({ ...scope, action: 'start', engine: 'gemini-live', history })
      await settle()
      this.ready()
      return call
    },
    ready(at = sockets.length - 1) {
      sockets[at].emit('open')
      sockets[at].frame({ setupComplete: {} })
    },
  }
}
const texts = (socket: Socket) => socket.sent.map((f) => f.realtimeInput?.text).filter(Boolean)

test('only Google’s own address takes the one-time token', () => {
  assert.equal(geminiEndpoint(address, 'auth_tokens/a'), address + '?access_token=auth_tokens%2Fa')
  for (const url of [address.replace('wss', 'ws'), address.replace('.com', '.com.example.com'), address + '?key=1', '', undefined])
    assert.throws(() => geminiEndpoint(url, 'auth_tokens/a'), /invalid Gemini Live address/)
  assert.throws(() => geminiEndpoint(address, 'two words'))
})

test('captions drop a tool call that leaked into them, whole or split, and keep speech', () => {
  const words = new GeminiCaptions()
  assert.equal(words.push('Let me check. াcall:ask_hermes{request:weather}', false), 'Let me check. ')
  assert.equal(words.push('One ', true) + words.push('াcall:ask_', false) + words.push('hermes{request:', false) +
    words.push('rain today', false) + words.push('} moment', true), 'One  moment')
  assert.equal(words.push('I will call', true) + words.push(' you back', true), 'I will call you back')
  assert.equal(words.push('Give me a call', true) + words.end(), 'Give me a call')
  assert.equal(words.push('<no speech>{"a":1}', false), '')
})

test('a call streams 16 kHz sound, plays binary frames, and hands over one request after its words arrive', async () => {
  const c = setup()
  try {
    assert.deepEqual(await c.start(), { rate: 16000, greeting: 'Hello' })
    const [socket] = c.sockets
    assert.equal(c.bodies[0].history[0].content[0].text, 'Plan a picnic')
    assert.deepEqual(socket.sent[0], { setup: { model: 'models/gemini-3.8-live' } })
    await c.run({ action: 'audio', data: new ArrayBuffer(4) })
    assert.deepEqual(socket.sent[1], { realtimeInput: { audio: { data: 'AAAAAA==', mimeType: 'audio/pcm;rate=16000' } } })
    await c.run({ action: 'clear' })
    assert.deepEqual(socket.sent[2], { realtimeInput: { audioStreamEnd: true } })
    socket.frame({ serverContent: { ...speech(1), outputTranscription: { text: 'Sure.' } } })
    assert.ok(c.kinds().includes('audio') && c.kinds().includes('output'))
    socket.frame({ toolCall: { functionCalls: [{ id: 'call-1', name: 'ask_hermes', args: { request: 'Check the rain' } }] } })
    assert.deepEqual(socket.sent.at(-1), {
      toolResponse: { functionResponses: [{ id: 'call-1', name: 'ask_hermes', response: { status: 'received' }, scheduling: 'SILENT' }] },
    })
    assert.ok(!c.kinds().includes('ask'))
    socket.frame({ serverContent: { inputTranscription: { text: 'Will it rain?' } } })
    assert.deepEqual(c.events.at(-1), { kind: 'ask', call: 'call-1', request: 'Check the rain', tool: 'ask_hermes' })
    socket.frame({ toolCall: { functionCalls: [{ id: 'call-1', name: 'ask_hermes', args: { request: 'Again' } }] } })
    assert.equal(c.kinds().filter((k) => k === 'ask').length, 1)
    socket.frame({ toolCall: { functionCalls: [{ id: 'call-2', name: 'open_door', args: {} }] } })
    assert.match(socket.sent.at(-1)!.toolResponse.functionResponses[0].response.error, /Unknown tool/)
    // Talked over before it reached anyone, so it is not sent.
    socket.frame({ toolCall: { functionCalls: [{ id: 'call-3', name: 'ask_hermes', args: { request: 'Old' } }] } })
    socket.frame({ toolCallCancellation: { ids: ['call-3'] } })
    socket.frame({ serverContent: { inputTranscription: { text: 'Never mind' } } })
    assert.equal(c.kinds().filter((k) => k === 'ask').length, 1)
    await assert.rejects(c.run({ action: 'answer', call: 'call-9', text: 'x' }), /active voice request/)
  } finally {
    await c.voice.close()
  }
})

test('a result waits until the voice is quiet, and a stopped reply is not played', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const c = setup(() => session({ greeting: '' }))
  try {
    await c.start()
    const [socket] = c.sockets
    const played = () => c.kinds().filter((k) => k === 'audio').length
    socket.frame({ serverContent: { inputTranscription: { text: 'Rain?' } } })
    socket.frame({ toolCall: { functionCalls: [{ id: 'a', name: 'ask_hermes', args: { request: 'Rain' } }] } })
    await c.run({ action: 'answer', call: 'a', text: '', status: 'working' })
    socket.frame({ serverContent: speech(20) })
    // Most of a long reply is held back, so the window never falls behind.
    assert.ok(played() < 5)
    socket.frame({ serverContent: { turnComplete: true } })
    await c.run({ action: 'answer', call: 'a', text: 'It stays dry. ' + 'Bring a hat. '.repeat(150) })
    mock.timers.tick(9000)
    assert.deepEqual(texts(socket), [])
    assert.ok(played() > 5)
    for (let i = 0; i < 40; i++) mock.timers.tick(500)
    assert.equal(played(), 10)
    const [spoken] = texts(socket)
    assert.match(spoken, /^\[Task result\] It stays dry\./)
    assert.equal(spoken.split('[Task result]').length, 3)
    assert.match(socket.sent.find((f) => f.clientContent)!.clientContent.turns[0].parts[0].text, /^\[Task status\]/)
    // Stop talking: the rest of this turn stays silent, the next one is heard.
    socket.frame({ serverContent: speech(1) })
    const before = played()
    await c.run({ action: 'interrupt' })
    socket.frame({ serverContent: { ...speech(1), outputTranscription: { text: 'more' } } })
    assert.equal(played(), before)
    socket.frame({ serverContent: { turnComplete: true } })
    socket.frame({ serverContent: speech(1) })
    assert.equal(played(), before + 1)
    socket.frame({ serverContent: { interrupted: true } })
    // The person spoke, which HQ's own interruption is not.
    assert.deepEqual(c.events.filter((e) => e.kind === 'interrupt'), [{ kind: 'interrupt' }, { kind: 'interrupt', speech: true }])
  } finally {
    await c.voice.close()
    mock.timers.reset()
  }
})

test('a result talked over before any sound is offered once more', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const c = setup(() => session({ greeting: '' }))
  try {
    await c.start()
    const [socket] = c.sockets
    const results = () => texts(socket).filter((t) => t.includes('[Task result] It stays dry')).length
    socket.frame({ serverContent: { inputTranscription: { text: 'Rain?' } } })
    socket.frame({ toolCall: { functionCalls: [{ id: 'a', name: 'ask_hermes', args: { request: 'Rain' } }] } })
    await c.run({ action: 'answer', call: 'a', text: 'It stays dry on Sunday.' })
    for (let i = 0; i < 10; i++) mock.timers.tick(500)
    assert.equal(results(), 1)
    for (let round = 0; round < 2; round++) {
      socket.frame({ serverContent: { interrupted: true } })
      socket.frame({ serverContent: { ...speech(1), outputTranscription: { text: 'Go on.' }, turnComplete: true } })
      for (let i = 0; i < 20; i++) mock.timers.tick(500)
      assert.equal(results(), 2)
    }
  } finally {
    await c.voice.close()
    mock.timers.reset()
  }
})

test('the call moves to a new connection when Google asks, and starts fresh when resuming fails', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const c = setup((body) => {
    if (body.resume_handle === 'expired-handle') throw new GatewayHttpError(502)
    return session()
  })
  try {
    await c.start()
    c.sockets[0].frame({ sessionResumptionUpdate: { resumable: true, newHandle: 'handle-0001' } })
    c.sockets[0].frame({ goAway: { timeLeft: '10s' } })
    await settle()
    assert.deepEqual(c.bodies[1], { engine: 'gemini-live', resume_handle: 'handle-0001', model: 'gemini-3.8-live', voice: 'Kore' })
    c.ready(1)
    await settle()
    assert.equal(c.sockets[0].readyState, WS.CLOSED)
    c.sockets[1].frame({ serverContent: { inputTranscription: { text: 'My picnic is on Sunday' } } })
    c.sockets[1].frame({ sessionResumptionUpdate: { resumable: true, newHandle: 'expired-handle' } })
    c.sockets[1].drop(1006)
    await c.run({ action: 'audio', data: new ArrayBuffer(4) })
    await settle()
    mock.timers.tick(700)
    await settle()
    assert.equal(c.bodies.at(-1)!.history[0].content[0].text, 'My picnic is on Sunday')
    c.ready(2)
    await settle()
    mock.timers.tick(5000)
    // The greeting is asked for once a call.
    assert.equal(c.sockets.flatMap(texts).filter((t) => t.includes('Greet')).length, 1)
    assert.ok(!c.kinds().includes('error') && !c.kinds().includes('closed'))
    c.sockets[2].drop(1008, 'Permission denied')
    assert.match((c.events.at(-1) as { message?: string }).message!, /rejected the key or token/)
    await assert.rejects(c.run({ action: 'clear' }), /has ended/)
  } finally {
    await c.voice.close()
    mock.timers.reset()
  }
})

test('a key without quota tries again without search, then with the older model, then says why', async () => {
  const c = setup()
  try {
    const call = c.voice.run({ ...c.scope, action: 'start', engine: 'gemini-live', history })
    for (let i = 0; i < 3; i++) {
      await settle()
      c.sockets[i].emit('open')
      c.sockets[i].drop(1011, 'You exceeded your current quota')
    }
    const answer = await call
    assert.match(answer.refused!.message, /out of quota/)
    assert.deepEqual(c.bodies.map((b) => [b.no_search, b.model]), [
      [undefined, undefined], [true, 'gemini-3.8-live'], [true, 'gemini-2.5-flash-native-audio-latest'],
    ])
    assert.deepEqual(c.events, [])
  } finally {
    await c.voice.close()
  }
})

test('the microphone says when the person begins, and the voice plays on', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const c = setup(() => session({ greeting: '' }))
  try {
    await c.start()
    const [socket] = c.sockets
    const hear = async (level: number) => {
      const before = c.events.length
      await c.run({ action: 'audio', data: new Int16Array(960).fill(level).buffer })
      return c.events.slice(before)
    }
    assert.deepEqual(await hear(100), [])
    assert.deepEqual(await hear(3000), [{ kind: 'speech' }])
    // One start for each run of words, until 0.9 seconds of quiet.
    mock.timers.tick(800)
    assert.deepEqual(await hear(-3000), [{ kind: 'speech', is: 'on' }])
    mock.timers.tick(800)
    assert.deepEqual(await hear(3000), [{ kind: 'speech', is: 'on' }])
    mock.timers.tick(900)
    assert.deepEqual(await hear(3000), [{ kind: 'speech' }])
    // One short sound was no word.
    mock.timers.tick(500)
    assert.deepEqual(await hear(100), [])
    mock.timers.tick(400)
    assert.deepEqual(await hear(100), [{ kind: 'speech', is: 'noise' }])
    assert.deepEqual(await hear(100), [])
    // The voice's own sound is not the person. Nothing is stopped by the microphone.
    socket.frame({ serverContent: speech(2) })
    mock.timers.tick(1500)
    assert.deepEqual(await hear(100), [])
    assert.deepEqual(await hear(3000), [{ kind: 'speech', is: 'over' }])
    socket.frame({ serverContent: speech(1) })
    assert.equal(c.kinds().includes('interrupt'), false)
    // Gemini's own word for it and the microphone's are one start.
    socket.frame({ serverContent: { interrupted: true } })
    mock.timers.tick(100)
    assert.deepEqual(await hear(3000), [{ kind: 'speech', is: 'on' }])
    // Every frame still reached Gemini.
    assert.equal(socket.sent.filter((f) => f.realtimeInput?.audio).length, 11)
  } finally {
    await c.voice.close()
    mock.timers.reset()
  }
})

/** The real microphone and captions of Gemini, and the approval that listens to them. Times are in seconds. */
async function timeline(options: { loud: [number, number][]; captions: [number, string][]; until?: number; drop?: number }) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
  const c = setup(() => session({ greeting: '' }))
  const voice = new ApprovalVoice(true)
  const what = 'delete the build folder'
  const card = { key: 'A', what, q: {}, speech: `Hermes wants to ${what}. Should it go ahead? Say yes or no.` } as VoiceApproval
  const steps: { at: number; step: ApprovalStep }[] = []
  try {
    await c.start()
    let read = c.events.length
    let ms = 0
    const until = (options.until ?? 25) * 1000
    const captions = [...options.captions]
    for (; ms < until; ms += 50) {
      mock.timers.tick(50)
      const now = ms + 50
      if (now === 100) voice.tick(now, false, card)
      if (now === 500) {
        voice.hear({ kind: 'output', text: card.speech }, now)
        c.sockets.at(-1)!.frame({ serverContent: { ...speech(2), turnComplete: true } })
      }
      if (options.drop && now === options.drop * 1000) c.sockets.at(-1)!.drop(1006)
      if (captions.length && now >= captions[0][0] * 1000) {
        const text = captions.shift()![1]
        if (c.sockets.at(-1)!.readyState === WS.OPEN) c.sockets.at(-1)!.frame({ serverContent: { inputTranscription: { text } } })
      }
      const loud = options.loud.some(([from, to]) => now >= from * 1000 && now < to * 1000)
      await c.run({ action: 'audio', data: new Int16Array(800).fill(loud ? 3000 : 50).buffer })
      if (options.drop && now === (options.drop + 1.5) * 1000) {
        await settle()
        c.ready()
        await settle()
      }
      for (const event of c.events.slice(read)) voice.hear(event, now)
      read = c.events.length
      if (now % 100) continue
      const step = voice.tick(now, now >= 500 && now < 2500, card)
      if (step) steps.push({ at: now / 1000, step })
    }
  } finally {
    await c.voice.close()
    mock.timers.reset()
  }
  return {
    steps,
    answers: steps.flatMap(({ at, step }) => (step.kind === 'answer' ? [{ at, value: step.value }] : [])),
    reminders: steps.filter(({ step }) => step.kind === 'say' && step.card.speech.startsWith('The approval is still open')),
  }
}
// Timelines shared with iPhone and iPad (Hermes110SpokenApprovalTests).
test('a yes never goes out while the microphone still hears the person', async () => {
  const plain = await timeline({ loud: [[4, 4.4]], captions: [[4.5, 'Yes']] })
  assert.deepEqual(plain.answers, [{ at: 6, value: 'once' }])
  const goesOn = await timeline({ loud: [[4, 8]], captions: [[4.5, 'Yes'], [6.6, ' but not the other folder']] })
  assert.deepEqual(goesOn.answers.map((a) => a.value), ['deny'])
  assert.ok(goesOn.answers[0].at >= 9.4)
  const condition = await timeline({ loud: [[4, 8]], captions: [[4.5, 'Yes'], [9, ' if the other folder stays']] })
  assert.deepEqual(condition.answers, [])
  // The rest was never transcribed, or the sound never ends. The person hears that the card waits.
  for (const end of [8, 25]) {
    const lost = await timeline({ loud: [[4, end]], captions: [[4.5, 'Yes']] })
    assert.deepEqual(lost.answers, [])
    assert.equal(lost.reminders.length, 1)
  }
})
test('a new connection in the middle of a sentence leaves the card open', async () => {
  for (const captions of [[[4.5, 'Yes']], [[9, 'okay']]] as [number, string][][]) {
    const cut = await timeline({ loud: [[4, 8.4]], captions, drop: 5 })
    assert.deepEqual(cut.answers, [])
    assert.equal(cut.reminders.length, 1)
  }
  const next = await timeline({ loud: [[4, 6], [16, 16.4]], captions: [[4.5, 'Yes'], [16.5, 'Yes']], drop: 5 })
  assert.deepEqual(next.answers.map((a) => a.value), ['once'])
})
test('a click before the answer does not hold it up', async () => {
  const click = await timeline({ loud: [[3.4, 3.45], [5, 5.4]], captions: [[5.5, 'Yes']] })
  assert.deepEqual(click.answers.map((a) => a.value), ['once'])
  // A cough is as long as a word. The person is told, and their next answer counts.
  const cough = await timeline({ loud: [[3.4, 3.7], [5, 5.4], [8, 8.4], [11, 11.4], [14, 14.4]],
    captions: [[5.5, 'Yes'], [8.5, 'Yes'], [11.5, 'Yes'], [14.5, 'Yes']] })
  assert.equal(cough.reminders.length, 1)
  assert.deepEqual(cough.answers.map((a) => a.value), ['once'])
  const twice = await timeline({ loud: [[4, 4.4], [5.8, 6.4]], captions: [[4.5, 'Yes.'], [6.5, ' Go ahead.']] })
  assert.deepEqual(twice.answers.map((a) => a.value), ['once'])
})
test('a yes that sounded over the voice never approves, however late its words come', async () => {
  // The voice's own "yes" coming back, and a word of the person before the question was finished.
  for (const [from, to] of [[2.2, 2.45], [0.9, 1.2]])
    for (let at = 2.7; at < 5; at += 0.2) {
      const over = await timeline({ loud: [[from, to]], captions: [[at, 'Yes.']], until: 12 })
      assert.deepEqual(over.answers, [], `${from} ${at}`)
      assert.equal(over.reminders.length, 1, `${from} ${at}`)
    }
  // A sound after the voice does not make them later words.
  const cough = await timeline({ loud: [[2.2, 2.45], [3.4, 3.7]], captions: [[3.6, 'Yes.']], until: 12 })
  assert.deepEqual(cough.answers, [])
  // The next answer counts.
  const next = await timeline({ loud: [[2.2, 2.45], [9, 9.4]], captions: [[3.6, 'Yes.'], [9.9, 'Yes.']] })
  assert.deepEqual(next.answers.map((a) => a.value), ['once'])
})

test('a request for approval is read out once the voice is quiet, without secrets', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const c = setup(() => session({ greeting: '' }))
  try {
    await c.start()
    const [socket] = c.sockets
    socket.frame({ serverContent: speech(1) })
    await c.run({ action: 'say', text: 'Hermes wants to run git push. Say yes or no. sk-proj-abcdefgh12345678' })
    assert.deepEqual(texts(socket), [])
    socket.frame({ serverContent: { turnComplete: true } })
    for (let i = 0; i < 10; i++) mock.timers.tick(500)
    assert.deepEqual(texts(socket), [
      '[System] Say this to the user now, word for word, then listen: Hermes wants to run git push. Say yes or no. [key]',
    ])
    await assert.rejects(c.run({ action: 'say', text: '' }), /words to speak/)
  } finally {
    await c.voice.close()
    mock.timers.reset()
  }
})

test('the reply after a spoken question is said whole, and again when it was talked over', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const c = setup(() => session({ greeting: '' }))
  try {
    await c.start()
    const [socket] = c.sockets
    const text = 'It stays dry on Sunday. ' + 'Bring a hat. '.repeat(150) + 'The end.'
    await c.run({ action: 'say', text, result: true })
    for (let i = 0; i < 10; i++) mock.timers.tick(500)
    const [spoken] = texts(socket)
    assert.equal(spoken.split('[Task result]').length, 3)
    assert.match(spoken, /The end\.$/)
    socket.frame({ serverContent: { interrupted: true } })
    socket.frame({ serverContent: { ...speech(1), outputTranscription: { text: 'Go on.' }, turnComplete: true } })
    for (let i = 0; i < 20; i++) mock.timers.tick(500)
    assert.equal(texts(socket).filter((t) => t.includes('[Task result] It stays dry')).length, 2)
  } finally {
    await c.voice.close()
    mock.timers.reset()
  }
})

test('hanging up while Gemini connects leaves nothing open', async () => {
  const c = setup()
  const call = c.voice.run({ ...c.scope, action: 'start', engine: 'gemini-live', history })
  await settle()
  await c.voice.close()
  assert.equal(c.sockets[0].readyState, WS.CLOSED)
  c.sockets[0].drop(1006)
  await assert.rejects(call, /Could not start/)
  assert.deepEqual(c.events, [])
})

test('close reasons are final only when trying again cannot help', () => {
  assert.deepEqual([geminiClosed(1006, '').final, geminiClosed(1007, 'bad').final, geminiClosed(1011, 'billing').quota], [false, true, true])
})

test('a gateway without Gemini Live says so, and one that has it keeps each bot’s choices', async () => {
  const voice = new LiveVoice(async () => ({ engines: { 'gpt-live': { available: true } } }), () => 'studio', () => {})
  const answer = await voice.run({ profile: 'otto', id: randomUUID(), action: 'start', engine: 'gemini-live', history: [] })
  assert.match(answer.refused!.message, /Update Hermes/)
  const old: GatewayHttp = async () => { throw new GatewayHttpError(404) }
  assert.match((await liveAccess(old, { profile: 'otto', engine: 'gemini-live' }))!.reason!, /Update Hermes/)
  await assert.rejects(saveLiveAccess(old, { profile: 'otto', engine: 'gemini-live', gemini: { search: true } }), /Update Hermes/)
  const puts: unknown[] = []
  const http: GatewayHttp = async (q) => {
    if (q.method === 'PUT') { puts.push(q.body); return { ok: true } }
    return q.path === '/api/config'
      ? { voice: { gemini_live: { voice: 'Puck', google_search: true, api_key: 'private' } } }
      : { engines: { 'gemini-live': { available: true, credentials: { subscription: false, api_key: true }, auth: 'api_key' } } }
  }
  const now = await liveAccess(http, { profile: 'otto', engine: 'gemini-live' })
  assert.deepEqual(now!.gemini, { model: '', search: true, pace: 'balanced' })
  assert.ok(!JSON.stringify(now).includes('private'))
  await saveLiveAccess(http, { profile: 'otto', engine: 'gemini-live', gemini: { search: false, pace: 'patient' } })
  assert.deepEqual(puts, [{ config: { voice: { gemini_live: { google_search: false, turn_detection: 'patient' } } } }])
  await assert.rejects(saveLiveAccess(http, { profile: 'otto', engine: 'gemini-live', gemini: { model: 'two words' } }), /Check the Gemini/)
})
