import test from 'node:test'
import assert from 'node:assert/strict'
import { PresenceGate } from '../src/shared/presenceGate'
import { editParams } from '../electron/profiles'
import { toBot } from '../src/shared/identity'
import type { CanonicalProfileRow } from '../vendor/hermes/gateway-contract.generated'

const input = {
  profile: 'otto',
  tool: 'browser_navigate',
  on: true,
  chatShown: false,
  screenOpen: false,
  watching: false,
}
test('a Bot is announced once in 30 seconds, by the kind of tool', () => {
  const gate = new PresenceGate()
  assert.equal(gate.decide(input, 0), 'browser')
  assert.equal(gate.decide({ ...input, tool: 'computer_use' }, 29_999), undefined)
  assert.equal(gate.decide({ ...input, tool: 'computer_use' }, 30_000), 'screen')
  assert.equal(gate.decide({ ...input, profile: 'ivy' }, 30_001), 'browser')
})
test('nothing is said when it is off, already in view or another tool, and the cooldown starts only for a real notice', () => {
  const gate = new PresenceGate()
  for (const change of [
    { on: false },
    { chatShown: true },
    { screenOpen: true },
    { tool: 'terminal' },
    { tool: '' },
  ])
    assert.equal(gate.decide({ ...input, ...change }, 0), undefined)
  assert.equal(gate.decide({ ...input, tool: 'computer_use', chatShown: true }, 1), 'screen')
  // As on iPhone, watching the browser still starts the cooldown.
  assert.equal(gate.decide({ ...input, profile: 'wren', watching: true }, 0), undefined)
  assert.equal(gate.decide({ ...input, profile: 'wren' }, 5000), undefined)
})
test('the computer alert reads and writes the flag the iPhone uses, and keeps the rest', () => {
  const row = (meta: object) =>
    ({
      name: 'otto',
      path: '',
      ui_meta: { 'hermes-bots': { title: 'Otto', future: [1], ...meta } },
    }) as unknown as CanonicalProfileRow
  const saved = (meta: object, on: boolean) =>
    editParams(row(meta), { computerAlert: on }).ui_meta!['hermes-bots'] as Record<string, unknown>
  assert.equal(toBot(row({})).computerAlert, undefined)
  assert.equal(toBot(row({ screenAutoOpen: true })).computerAlert, undefined)
  assert.equal(toBot(row({ screenAutoOpen: false })).computerAlert, false)
  assert.equal(saved({}, false).screenAutoOpen, false)
  assert.equal(saved({ screenAutoOpen: false }, true).screenAutoOpen, true)
  assert.equal(Object.hasOwn(saved({}, true), 'screenAutoOpen'), false)
  assert.deepEqual(saved({}, false).future, [1])
  assert.throws(() => editParams(row({}), { computerAlert: 'no' as never }))
})
