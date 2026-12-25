import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import WS, { WebSocketServer } from 'ws'
import { gatewayRecognizer, LiveWords, type OpenRecognizer } from '../electron/liveWords'
import { wordsMode } from '../src/shared/liveWords'
import { allowsRead } from '../src/shared/readOnly'
import { canRecord } from '../src/shared/availability'
import type { HostInfo } from '../src/shared/types'

const profile = 'jasper'
const start = {
  profile,
  id: randomUUID(),
  action: 'start' as const,
  source: 'gateway' as const,
  language: 'system',
  conversation: false,
}

test('live recognition uses the Hermes PCM protocol, settles the final and closes once', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const frames: number[] = []
  let received!: () => void
  const preview = new Promise<void>((resolve) => {
    received = resolve
  })
  server.on('connection', (socket) => {
    socket.on('message', (data, binary) => {
      if (binary) {
        assert.ok(Buffer.isBuffer(data))
        frames.push(data.length)
        socket.send(JSON.stringify({ type: 'partial', text: 'This is' }))
      } else if (JSON.parse(String(data)).eos) {
        socket.send(JSON.stringify({ type: 'final', transcript: 'This is a test.', provider: 'fixture' }))
      } else assert.deepEqual(JSON.parse(String(data)), { sample_rate: 16000 })
    })
  })
  const recognizer = new LiveWords(
    () => profile,
    async (_, report, fail) =>
      gatewayRecognizer(
        new WS('ws://127.0.0.1:' + addr.port),
        (line) => {
          report(line)
          received()
        },
        fail,
      ),
  )
  try {
    await recognizer.run(start)
    const packet = { ...start, action: 'audio' as const, data: new Int16Array(1600).buffer }
    await recognizer.run(packet)
    await preview
    assert.equal((await recognizer.run(packet)).text, 'This is')
    const done = await recognizer.run({ ...start, action: 'finish' })
    assert.equal(done.text, 'This is a test.')
    assert.deepEqual(frames, [3200, 3200])
    assert.equal((await recognizer.run({ ...start, action: 'finish' })).failed, true)
  } finally {
    recognizer.close()
    for (const socket of server.clients) socket.terminate()
    server.close()
  }
})

test('an interrupted or stale recognition session never finalizes with partial text', async () => {
  let owner = 'one',
    count = 0,
    closed = 0
  const open: OpenRecognizer = async (_, report, fail) => ({
    audio: () => {
      count++
      report(JSON.stringify({ type: 'partial', text: 'Unfinished' }))
    },
    cancel: () => {
      closed++
    },
    finish: fail,
  })
  const engine = new LiveWords(() => owner, open)
  const packet = { ...start, action: 'audio' as const, data: new ArrayBuffer(3200) }
  await engine.run(start)
  assert.equal((await engine.run(packet)).text, 'Unfinished')
  assert.deepEqual(await engine.run({ ...start, action: 'finish' }), { failed: true, text: '' })
  await engine.run(start)
  owner = 'two'
  assert.equal((await engine.run(packet)).failed, true)
  await engine.run(start)
  assert.equal((await engine.run({ ...packet, profile: 'blue' })).failed, true)
  assert.equal((await engine.run({ ...packet, data: new ArrayBuffer(3201) })).failed, true)
  await engine.run(start)
  await engine.run({ ...start, action: 'cancel' })
  assert.equal((await engine.run(packet)).failed, true)
  assert.equal(count, 1)
  assert.equal(closed, 4)
})
test('new live recognition is opt in and respects remote and read-only policy', () => {
  assert.equal(wordsMode({}), 'clip')
  assert.equal(wordsMode({ dictationPreview: true }), 'preview')
  assert.equal(wordsMode({ recognition: 'gateway' }), 'clip')
  assert.equal(wordsMode({ recognition: 'gateway', gatewayTranscription: true }), 'gateway')
  assert.equal(wordsMode({ recognition: 'mac' }), 'mac')
  const host = { gatewayName: 'remote', platform: 'darwin' } as HostInfo
  assert.equal(canRecord(host, false, 'mac'), true)
  assert.equal(canRecord({ ...host, readOnly: true }, false, 'mac'), false)
  assert.equal(allowsRead('liveWords', start), false)
  assert.equal(allowsRead('languageModel', { language: 'en-US', install: true }), false)
})

test('only a finishing dictation recovers full partials or early finals, never a cancelled or stale take', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let owner = 'one'
  let early = false
  const text = 'word '.repeat(130).trim()
  const engine = new LiveWords(() => owner, async (_, report, fail) => ({
    audio() {
      report(JSON.stringify({ type: 'partial', text }))
      if (early) {
        report(JSON.stringify({ type: 'final', transcript: text }))
        fail()
      }
    },
    finish() {},
    cancel() {},
  }))
  const begin = async (conversation = false) => {
    await engine.run({ ...start, conversation })
    await engine.run({ ...start, action: 'audio', data: new ArrayBuffer(3200) })
  }
  const finish = async (stale = false) => {
    const result = engine.run({ ...start, action: 'finish' })
    if (stale) owner += 'x'
    t.mock.timers.tick(4001)
    return result
  }
  await begin()
  assert.deepEqual(await finish(), { text, incomplete: true })
  await begin(true)
  assert.equal((await finish()).failed, true)
  await begin()
  assert.equal((await finish(true)).failed, true)
  early = true
  await begin()
  assert.equal((await finish()).text, text)
  await begin()
  await engine.run({ ...start, action: 'cancel' })
  assert.equal((await finish()).failed, true)
})

import { dictationLimit } from '../src/shared/dictationLimit'
import { talkHold, talkTiming } from '../src/shared/talkEndpoint'

test('Talk waits for unfinished English and Polish, respects a fixed pause and bounds gateway values', () => {
  const defaults = talkTiming({})
  for (const text of ['Tell me about the weather', 'Sprawdź mój kalendarz', 'All done.'])
    assert.equal(talkHold(text, defaults, 'en'), 600)
  for (const text of ['Tell me about the', 'Sprawdź mój kalendarz na', 'Czy mogę i', 'Wait…'])
    assert.equal(talkHold(text, defaults, 'en'), 1400)
  assert.equal(talkHold('', defaults, 'en'), 1250)
  assert.equal(talkHold('Done!', talkTiming({ silence_duration: 0.9 }), 'en'), 900)
  assert.equal(talkHold('Done!', talkTiming({ endpoint_ms: 90 }), 'en'), 100)
  assert.equal(talkHold('Wait…', talkTiming({ endpoint_ms: 900, endpoint_max_ms: 700 }), 'en'), 900)
})

test('Dictation follows the gateway limit, where 0 means none and a missing value means 120', () => {
  for (const [value, seconds] of [[undefined, 120], ['', 120], ['long', 120], [NaN, 120], [Infinity, 120], [true, 120],
    [0, 0], [-1, 0], ['0', 0], [90, 90], ['300', 300], [0.4, 1], [5000, 600]] as const)
    assert.equal(dictationLimit({ max_recording_seconds: value }), seconds, String(value))
  assert.equal(talkTiming({ max_recording_seconds: 0 }).dictation, 0)
})
