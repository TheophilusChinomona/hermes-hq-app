import test from 'node:test'
import assert from 'node:assert/strict'
import { BargeMonitor, bargeSettings, isEcho, talkLevel } from '../src/shared/bargeIn'
import { mutedAwayLimit, silenceLimit, talkIdle } from '../src/shared/talkIdle'

// Forty milliseconds of sound at a time, like the capture.
function run(monitor: BargeMonitor, parts: [level: number, ms: number, playing: boolean][]) {
  const events: [string, number][] = []
  let now = 0
  for (const [level, ms, playing] of parts)
    for (let i = 0; i < ms; i += 40) {
      now += 40
      const event = monitor.feed(level, now, playing)
      if (event) events.push([event, now])
      if (event === 'ended') return events
    }
  return events
}

test('speech over the Bot is heard after a sustained sound and ends with the silence', () => {
  const events = run(new BargeMonitor(undefined, 1000), [
    [0.01, 1000, false],
    [0.02, 1000, true],
    [0.5, 800, true],
    [0.02, 2000, false],
  ])
  assert.deepEqual(
    events.map(([e]) => e),
    ['speech', 'ended'],
  )
  const [[, start], [, end]] = events
  assert.ok(start >= 2240 && start <= 2400, String(start))
  assert.ok(end >= 3800 && end <= 3880, String(end))
})

test('a short knock, quiet playback in the microphone and the first half second of a reply do not interrupt', () => {
  assert.deepEqual(
    run(new BargeMonitor(), [
      [0.01, 600, false],
      [0.8, 120, false],
      [0.01, 1000, false],
    ]),
    [],
  )
  assert.deepEqual(
    run(new BargeMonitor(), [
      [0.01, 600, false],
      [0.12, 4000, true],
    ]),
    [],
  )
  assert.deepEqual(
    run(new BargeMonitor(), [
      [0.01, 600, false],
      [0.9, 480, true],
      [0.01, 1000, true],
    ]),
    [],
  )
})

test('a noisy room raises the bar, a lower multiplier lowers it, and one utterance has a limit', () => {
  const noisy = new BargeMonitor()
  run(noisy, [[0.1, 1000, false]])
  assert.ok(Math.abs(noisy.trigger(false) - 0.35) < 1e-9)
  assert.equal(new BargeMonitor().trigger(true), 0.14)
  assert.ok(Math.abs(new BargeMonitor(1.5).trigger(true) - 0.075) < 1e-9)
  const long = run(new BargeMonitor(), [
    [0.01, 600, false],
    [0.5, 40_000, false],
  ])
  assert.deepEqual(
    long.map(([e]) => e),
    ['speech', 'ended'],
  )
  assert.ok(long[1][1] - long[0][1] >= 30_000)
})

test('settings follow the Bot’s own voice configuration', () => {
  assert.deepEqual(bargeSettings({}), { on: true, multiplier: undefined, silenceMs: 1250 })
  assert.deepEqual(
    bargeSettings({ barge_in: false, barge_in_threshold_multiplier: 2, silence_duration: 0.8 }),
    { on: false, multiplier: 2, silenceMs: 800 },
  )
  assert.deepEqual(bargeSettings({ barge_in_threshold_multiplier: -1, silence_duration: 3 }), {
    on: true,
    multiplier: undefined,
    silenceMs: 1250,
  })
  assert.equal(talkLevel(new Int16Array(0)), 0)
  assert.ok(Math.abs(talkLevel(new Int16Array([804, -804])) - 0.0748) < 0.001)
})

test('the Bot’s own words are an echo, the person’s are not', () => {
  const reply =
    'The samples are ready. I put the three best ones in the shared folder and wrote a short note.'
  assert.equal(isEcho('i put the three best ones in the shared', reply), true)
  assert.equal(
    isEcho(
      'The samples are ready, I put the three best ones in the shared folder and wrote short notes',
      reply,
    ),
    true,
  )
  assert.equal(isEcho('Wait, book a table for tonight', reply), false)
  assert.equal(isEcho('wait', reply), false)
  assert.equal(isEcho('', reply), false)
  assert.equal(isEcho('blue harbour lantern', (reply + ' ').repeat(20) + 'blue harbour lantern'), true)
})

test('only quiet time while it waits for the person, or a long mute in the background, pauses it', () => {
  const base = { muted: false, waiting: false, away: false }
  assert.equal(talkIdle({ heardAt: 0 }, { ...base, now: silenceLimit - 1 }).reason, undefined)
  assert.equal(talkIdle({ heardAt: 0 }, { ...base, now: silenceLimit }).reason, 'silence')
  assert.equal(talkIdle({ heardAt: 0 }, { ...base, now: silenceLimit, waiting: true }).reason, undefined)
  let state = talkIdle({ heardAt: 0 }, { ...base, muted: true, away: true, now: 1000 })
  assert.equal(state.reason, undefined)
  assert.equal(
    talkIdle(state, { ...base, muted: true, away: true, now: 1000 + mutedAwayLimit }).reason,
    'muted',
  )
  // A long task of the Bot is not an abandoned conversation.
  assert.equal(
    talkIdle(state, { ...base, muted: true, away: true, waiting: true, now: 1000 + mutedAwayLimit }).reason,
    undefined,
  )
  state = talkIdle(state, { ...base, muted: true, now: 2000 })
  assert.equal(state.mutedAwayAt, undefined)
})
