import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audioBars, audioClock, audioKind, audioShape, audioSize } from '../src/shared/audioPreview'
import { arrivedPercent } from '../src/shared/videoCard'

test('an audio file reads by its size and kind', () => {
  assert.deepEqual(
    ['walk.m4a', 'a.b.MP3', 'noext', 'x.toolong', '.wav', 'a.w v'].map((name) => audioKind(name)),
    ['M4A audio', 'MP3 audio', 'Audio', 'Audio', 'Audio', 'Audio'],
  )
  assert.deepEqual([1, 900, 128_400, 1_240_000, 240_000_000].map(audioSize), [
    '1 byte',
    '900 bytes',
    '128 KB',
    '1.2 MB',
    '240 MB',
  ])
  assert.deepEqual([4.9, 750, Number.NaN, -3].map(audioClock), ['0:04', '12:30', '0:00', '0:00'])
})
test('the shape is scaled to its loudest part and keeps a tick for silence', () => {
  const samples = new Float32Array(audioBars * 100)
  samples[50] = -0.5
  samples[150] = 0.25
  const shape = audioShape(samples)
  assert.equal(shape.length, audioBars)
  assert.deepEqual(shape.slice(0, 3), [1, 0.5, 0.08])
  assert.deepEqual(audioShape(new Float32Array(4000)), [])
  assert.deepEqual(audioShape(new Float32Array()), [])
})
test('a video says how much of it has arrived', () => {
  const ranges = (...parts: [number, number][]) => ({
    length: parts.length,
    start: (i: number) => parts[i][0],
    end: (i: number) => parts[i][1],
  })
  assert.equal(arrivedPercent({ duration: 20, buffered: ranges([0, 4], [10, 11]) }), 25)
  assert.equal(arrivedPercent({ duration: Number.NaN, buffered: ranges([0, 4]) }), 0)
  assert.equal(arrivedPercent({ duration: 4, buffered: ranges([0, 5]) }), 100)
  assert.equal(arrivedPercent({ duration: 4, buffered: ranges() }), 0)
})
