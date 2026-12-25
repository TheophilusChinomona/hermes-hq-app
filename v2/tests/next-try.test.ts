import assert from 'node:assert/strict'
import test from 'node:test'
import { secondsLeft, setNextTry, useNextTry } from '../src/nextTry'

test('the countdown never says zero, and only a real change is told', () => {
  assert.deepEqual(
    [12_000, 11_001, 400, 0, -5000].map((ms) => secondsLeft(ms, 0)),
    [12, 12, 1, 1, 1],
  )
  let told = 0
  const stop = useNextTry.subscribe(() => {
    told++
  })
  setNextTry(5)
  setNextTry(5)
  assert.equal(useNextTry.getState().due, 5)
  setNextTry()
  setNextTry()
  assert.equal(useNextTry.getState().due, undefined)
  assert.equal(told, 2)
  stop()
})
