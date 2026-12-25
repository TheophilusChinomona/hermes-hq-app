import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import type { LiveEvent } from '../src/shared/liveVoice'

registerHooks({
  load: (url, context, next) =>
    /\.(css|svg|png|webp|jpe?g|woff2?)(\?|$)|\?url/.test(url)
      ? { format: 'module', source: 'export default ""', shortCircuit: true }
      : next(url, context),
})
type Track = { id?: string; readyState: string; muted: boolean; enabled: boolean; stop: () => void }
const open: (Track & { id: string })[] = []
let deny: string | undefined
let hold: Promise<void> | undefined
const media = {
  addEventListener() {},
  removeEventListener() {},
  enumerateDevices: async () =>
    ['', 'studio', 'desk'].filter(Boolean).map((id) => ({ kind: 'audioinput', deviceId: id, groupId: id })),
  getUserMedia: async ({ audio }: { audio: { deviceId?: { exact: string } } }) => {
    const id = audio.deviceId?.exact ?? 'default'
    await hold
    if (id === deny) throw Error('busy')
    const track = {
      id,
      readyState: 'live',
      muted: false,
      enabled: true,
      stop() {
        track.readyState = 'ended'
      },
    }
    open.push(track)
    return { getTracks: () => [track], getAudioTracks: () => [track] }
  },
}
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { language: 'en', languages: ['en'], mediaDevices: media },
})
let wire: { onopen?: () => void; send: (s: string) => void; readyState: string; close: () => void }
let current: Track | undefined
const page = Object.assign(globalThis, {
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} } as unknown as Storage,
  hq: { call: async () => ({ sdp: 'v=0' }), listen: () => () => {}, windowAction: async () => undefined },
  addEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  document: {
    addEventListener() {},
    documentElement: { dataset: {}, style: {} },
    querySelector: () => null,
    visibilityState: 'visible',
  },
  Audio: class {
    pause() {}
    async play() {}
  },
  RTCPeerConnection: class {
    iceGatheringState = 'complete'
    localDescription = { sdp: 'v=0' }
    addTrack(track: Track) {
      current = track
      return {
        replaceTrack: async (next: Track) => {
          current = next
        },
      }
    }
    createDataChannel() {
      return (wire = { readyState: 'open', send() {}, close() {} })
    }
    async createOffer() {}
    async setLocalDescription() {}
    async setRemoteDescription() {}
    close() {}
  },
})
Object.assign(page, { window: page })
const { voiceLost } = await import('../src/shared/liveVoice')
const { LiveCall } = await import('../src/liveCall')
const settle = () => new Promise((done) => setTimeout(done, 20))

test('a live call takes the microphone chosen while it connects, and keeps the old one when a new one fails', async () => {
  const notices: string[] = [],
    failures: string[] = []
  const call = new LiveCall(
    'ivy',
    'gpt-live',
    () => {},
    (message) => failures.push(message),
    (message) => notices.push(message),
  )
  await call.start('', [])
  assert.equal(current?.id, 'default')
  await call.useMicrophone('studio')
  assert.equal(current?.id, 'default')
  wire.onopen?.()
  await settle()
  assert.equal(current?.id, 'studio')
  assert.deepEqual(
    open.filter((t) => t.readyState === 'live').map((t) => t.id),
    ['studio'],
  )
  call.setMuted(true)
  deny = 'desk'
  await call.useMicrophone('desk')
  assert.deepEqual(notices, ['Could not use this microphone. The call goes on with the previous one.'])
  assert.equal(current?.id, 'studio')
  assert.equal(current?.readyState, 'live')
  deny = undefined
  await call.useMicrophone('desk')
  assert.equal(current?.id, 'desk')
  // Changing the device does not unmute.
  assert.equal(current?.enabled, false)
  // A call that ended while a microphone was opening leaves none on.
  let go!: () => void
  hold = new Promise((resolve) => {
    go = resolve
  })
  const late = call.useMicrophone('studio')
  call.close()
  go()
  await late
  assert.deepEqual(
    open.filter((t) => t.readyState === 'live'),
    [],
  )
  assert.deepEqual(failures, [])
})

test('a call that ends for a stated reason keeps it, and a lost connection has none', () => {
  for (const [message, reason] of [
    ['Gemini rejected the key or token.', 'Gemini rejected the key or token.'],
    [voiceLost, undefined],
    [undefined, undefined],
  ] as const) {
    const failures: string[] = []
    const call = new LiveCall(
      'ivy',
      'gemini-live',
      () => {},
      (text) => failures.push(text),
      () => {},
    )
    ;(call as unknown as { receive: (event: LiveEvent) => void }).receive({ kind: 'error', message })
    assert.equal(call.reason, reason)
    assert.equal(failures.length, 1)
  }
})
