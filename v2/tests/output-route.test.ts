import assert from 'node:assert/strict'
import test from 'node:test'
import { watchOutput } from '../src/audioOutput'
import { gatewaySpeech } from '../electron/speech'
import { wav } from '../src/shared/voiceMemo'

test('a change to the active output interrupts playback once, while unrelated input changes leave it alone', async () => {
  let current = 'headset'
  const media = Object.assign(new EventTarget(), {
    enumerateDevices: async () => [{ kind: 'audiooutput' as const, deviceId: 'default', groupId: current }],
  })
  const update = async () => {
    media.dispatchEvent(new Event('devicechange'))
    await new Promise((resolve) => setImmediate(resolve))
  }
  let calls = 0
  const cleanup = watchOutput(() => calls++, media)
  await update()
  assert.equal(calls, 0)
  current = 'speakers'
  await update()
  assert.equal(calls, 1)
  current = 'headset'
  await update()
  cleanup()
  assert.equal(calls, 1)
  const stop = watchOutput(() => calls++, media)
  current = 'another device'
  media.dispatchEvent(new Event('devicechange'))
  stop()
  await update()
  assert.equal(calls, 1)
})

test('audio container signatures fix incorrect speech content types before playback', async () => {
  for (const [type, bytes] of [
    ['wav', Buffer.from(wav(new Float32Array(32)))],
    ['flac', Buffer.from('fLaC')],
    ['ogg', Buffer.from('OggS')],
    ['mp4', Buffer.from('0000ftyp')],
    ['aac', Buffer.from([0xff, 0xf1, 0])],
    ['mpeg', Buffer.from('ID3')],
  ] as const) {
    const clip = bytes.toString('base64')
    const result = await gatewaySpeech(async () => ({ data_url: 'data:audio/mpeg;base64,' + clip }), {
      profile: 'jasper',
      text: 'A clip.',
    })
    assert.equal(result, 'data:audio/' + type + ';base64,' + clip)
  }
})
