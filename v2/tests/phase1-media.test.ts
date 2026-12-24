import test from 'node:test'
import assert from 'node:assert/strict'
import { startRecorder, recordingMime } from '../src/shared/recordingFormat'
import { cutText } from '../src/shared/displayKeys'
import { checkScreenSetup, screenSetupArchive } from '../electron/screenSetup'
import { gatewayTranscript } from '../electron/speech'
import { GatewayHttpError } from '../electron/gatewayHttp'

test('recording retries a rejected Opus start and passes the M4A container to speech', async () => {
  const attempts: string[] = []
  class Recorder {
    constructor(
      readonly stream: MediaStream,
      readonly options: MediaRecorderOptions,
    ) {}
    start() {
      attempts.push(this.options.mimeType!)
      if (this.options.mimeType !== 'audio/mp4') throw Error('unsupported encoder')
    }
  }
  const saved = globalThis.MediaRecorder
  try {
    Object.defineProperty(globalThis, 'MediaRecorder', { value: Recorder, configurable: true })
    assert.ok(startRecorder({} as MediaStream))
    assert.deepEqual(attempts, ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'])
  } finally {
    if (saved) Object.defineProperty(globalThis, 'MediaRecorder', { value: saved, configurable: true })
    else Reflect.deleteProperty(globalThis, 'MediaRecorder')
  }
  assert.equal(recordingMime('audio/x-m4a'), 'audio/mp4')
  assert.throws(() => recordingMime('text/plain'))
  const text = await gatewayTranscript(
    async (q) => {
      assert.deepEqual(q.body, { mime_type: 'audio/mp4', data_url: 'data:audio/mp4;base64,AQ==' })
      return { transcript: 'Good morning.' }
    },
    'jasper',
    Uint8Array.of(1).buffer,
    recordingMime('audio/mp4;codecs=mp4a.40.2'),
  )
  assert.equal(text, 'Good morning.')
})

test('screen setup is bundled independently and health fallback only follows a missing route', async () => {
  const archive = await screenSetupArchive('assets')
  assert.equal(archive.data.byteLength, 537549)
  const status = { display: 'This Mac', installed: true, running: true, supported: true, missing: [] }
  const calls: string[] = []
  const result = await checkScreenSetup(
    async (q) => {
      calls.push(q.path)
      if (calls.length === 1) throw new GatewayHttpError(404)
      return {
        installed: true,
        ok: true,
        enabled: true,
        control: true,
        platform: 'darwin',
        drift: [],
        helper: { ok: true, tcc: { screen: true, events: false } },
      }
    },
    'jasper',
    status,
  )
  assert.match(result, /Accessibility/)
  assert.deepEqual(calls, ['/api/plugins/hermes-hq-screen/health', '/api/plugins/dispatch-screen/health'])
  await assert.rejects(
    checkScreenSetup(
      async (q) => {
        calls.push(q.path)
        throw new GatewayHttpError(403)
      },
      'jasper',
      status,
    ),
  )
  assert.equal(calls.length, 3)
})
test('RFB paste frames use exact Latin-1 bytes with bounded lengths', () => {
  assert.deepEqual([...cutText('AÅ')!], [6, 0, 0, 0, 0, 0, 0, 2, 65, 197])
  for (const text of ['', '🍀', 'x'.repeat(262145)]) assert.equal(cutText(text), undefined)
})
