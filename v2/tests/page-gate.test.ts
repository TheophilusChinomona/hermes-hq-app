import test from 'node:test'
import assert from 'node:assert/strict'
import { PageGate } from '../electron/pageGate'

test('one real click or key allows one action, for a short while', () => {
  let now = 1000
  const gate = new PageGate(() => now)
  assert.equal(gate.use(), false)
  gate.input('mouseMove')
  assert.equal(gate.use(), false)
  gate.input('mouseUp')
  assert.equal(gate.use(), true)
  assert.equal(gate.use(), false)
  gate.input('keyDown')
  now += 5001
  assert.equal(gate.use(), false)
  assert.equal(gate.use(60_000), true)
})
test('repeated questions offer to stop, and only the person’s reload lets them start again', () => {
  let now = 1000
  const gate = new PageGate(() => now)
  assert.equal(gate.repeated, false)
  gate.input('mouseUp')
  gate.answered(false)
  assert.equal(gate.use(), false)
  assert.equal(gate.repeated, true)
  gate.answered(true)
  gate.answered(false)
  assert.equal(gate.quiet, true)
  gate.restarted()
  assert.deepEqual([gate.quiet, gate.repeated], [false, false])
  gate.answered(false)
  now += 10_001
  assert.equal(gate.repeated, false)
})
