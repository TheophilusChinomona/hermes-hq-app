import assert from 'node:assert/strict'
import test from 'node:test'
import { activeDelay, idleDelay, watchActivity } from '../src/components/activityReads'

test('empty teammate lists slow down, activity refreshes immediately and unsupported reads stop', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  const reader = watchActivity(
    () => true,
    async () => {
      if (++calls === 3) throw Error('Unknown method')
      return calls
    },
    (result) => (result === 1 ? idleDelay : activeDelay),
    () => false,
    320,
  )
  assert.equal(calls, 0)
  t.mock.timers.tick(320)
  await Promise.resolve()
  t.mock.timers.tick(12_000)
  assert.equal(calls, 1)
  reader.refresh()
  await Promise.resolve()
  assert.equal(calls, 2)
  t.mock.timers.tick(activeDelay)
  await Promise.resolve()
  reader.refresh()
  t.mock.timers.tick(120_000)
  assert.equal(calls, 3)
  reader.stop()
})

test('failed activity reads back off independently, cap retries and recover the normal cadence', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  const reader = watchActivity(
    () => true,
    async () => {
      if (++calls <= 5) throw Error('Temporarily offline')
    },
    () => activeDelay,
    () => true,
  )
  for (const delay of [15_000, 30_000, 60_000, 120_000, 120_000, activeDelay]) {
    await Promise.resolve()
    const before = calls
    if (before <= 5) {
      for (let i = 0; i < 40; i++) reader.refresh()
      assert.equal(calls, before)
    }
    t.mock.timers.tick(delay - 1)
    assert.equal(calls, before)
    t.mock.timers.tick(1)
    assert.equal(calls, before + 1)
  }
  reader.stop()
})

test('in-flight events reconcile once, and hiding or closing a panel drops late reads', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const replies: ((value: number) => void)[] = []
  let visible = true
  let calls = 0
  const seen: number[] = []
  const reader = watchActivity(
    () => visible,
    () =>
      new Promise<number>((resolve) => {
        replies[calls++] = resolve
      }),
    (result) => {
      seen.push(result)
      return activeDelay
    },
    () => true,
  )
  reader.refresh()
  reader.refresh()
  assert.equal(calls, 1)
  replies[0](1)
  await Promise.resolve()
  t.mock.timers.tick(0)
  assert.equal(calls, 2)
  visible = false
  replies[1](2)
  await Promise.resolve()
  reader.refresh()
  t.mock.timers.tick(120_000)
  assert.deepEqual(seen, [])
  assert.equal(calls, 2)
  reader.stop()
  visible = true
  reader.refresh()
  assert.equal(calls, 2)
})

test('an uninterrupted stream of events cannot starve process snapshots', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const seen: number[] = []
  let calls = 0
  const reader = watchActivity(() => true, async () => ++calls, value => {
    seen.push(value)
    return activeDelay
  }, () => true)
  for (let i = 0; i < 6; i++) {
    reader.refresh()
    await Promise.resolve()
    t.mock.timers.tick(500)
  }
  reader.stop()
  assert.deepEqual(seen, [2, 3, 4, 5, 6])
})
