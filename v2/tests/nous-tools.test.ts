import test from 'node:test'
import assert from 'node:assert/strict'
import { allToolsOn, quickChoices, quickDraft, setAllTools, type NousTool } from '../src/shared/nousTools'

const tool = (slug: string, facet: string, extra: Partial<NousTool> = {}): NousTool => ({
  slug,
  facet,
  enabled: true,
  locked: false,
  deprecated: false,
  ...extra,
})
const tools = [
  tool('list', 'read', { enabled: false }),
  tool('send', 'write'),
  tool('erase', 'destructive'),
  tool('odd', 'unclassified', { enabled: false }),
  tool('org', 'destructive', { enabled: false, locked: true }),
  tool('old', 'write', { deprecated: true }),
]
const choice = (name: string) => quickChoices.find(([label]) => label === name)![1]

test('each quick choice sets every tool it may change and leaves locked and deprecated tools alone', () => {
  assert.deepEqual(quickDraft(tools, {}, choice('Read Only')), {
    list: true,
    send: false,
    erase: false,
    odd: true,
  })
  assert.deepEqual(quickDraft(tools, {}, choice('Turn Off Destructive')), {
    list: true,
    send: true,
    erase: false,
    odd: true,
  })
  assert.deepEqual(quickDraft(tools, { send: false, old: false }, choice('Everything On')), {
    list: true,
    send: true,
    erase: true,
    odd: true,
    old: false,
  })
})

test('All Tools follows the draft and ignores tools it cannot change', () => {
  assert.equal(allToolsOn(tools, {}), false)
  const on = setAllTools(tools, {}, true)
  assert.equal(allToolsOn(tools, on), true)
  assert.equal(Object.hasOwn(on, 'org') || Object.hasOwn(on, 'old'), false)
  assert.equal(allToolsOn(tools, { ...on, send: false }), false)
  assert.deepEqual(setAllTools(tools, on, false), { list: false, send: false, erase: false, odd: false })
})
