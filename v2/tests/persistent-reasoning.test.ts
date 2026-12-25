import assert from 'node:assert/strict'
import test from 'node:test'
import { capabilitiesFor, effortOptions, listedEfforts } from '../src/shared/effort'
import { compareProviders } from '../src/shared/providerMenus'
import { reasoningCommand } from '../src/shared/hermesCommands'
import { routes, routesPatch, mixtures, mixturePatch, type Row } from '../electron/modelRecords'

const base = { fast: false, reasoning: true }
const ids = (caps?: Parameters<typeof effortOptions>[0]) => effortOptions(caps).map(([id]) => id)

test('Persistent follows the capability flag and sits after the highest level', () => {
  assert.ok(!ids().includes('persistent'))
  assert.ok(!ids(base).includes('persistent'))
  assert.ok(!ids({ ...base, persistent_reasoning: false }).includes('persistent'))
  assert.equal(ids({ ...base, persistent_reasoning: true }).at(-1), 'persistent')
  assert.deepEqual(ids({ ...base, reasoning_efforts: ['low', 'high'], persistent_reasoning: true }),
    ['', 'low', 'high', 'persistent'])
  assert.ok(!ids({ ...base, reasoning: false, persistent_reasoning: true }).includes('persistent'))
})

test('a long-context pick answers for itself, then through its base model', () => {
  const flag = { ...base, persistent_reasoning: true }
  assert.ok(ids(capabilitiesFor({ capabilities: { 'astra-demo': flag } }, 'astra-demo-900k')).includes('persistent'))
  assert.ok(!ids(capabilitiesFor({ capabilities: { 'astra-demo': flag, 'astra-demo-900k': base } }, 'astra-demo-900k')).includes('persistent'))
  assert.equal(capabilitiesFor({ capabilities: { 'astra-demo': base } }, 'astra-demo-900k'), undefined)
  assert.equal(capabilitiesFor({ capabilities: { 'astra-demo': flag } }, 'other'), undefined)
  assert.equal(capabilitiesFor(undefined, 'astra-demo'), undefined)
})

test('the typed command accepts Persistent', () => {
  assert.deepEqual(reasoningCommand('persistent'), { value: 'persistent', scope: 'session', display: false })
})

const stored = (): Row => ({
  configured: 'model_map',
  backends: [{ name: 'model_map', available: true, route_keys: [] }],
  profiles: [],
  model_map: { default: 'deep', options: [
    { name: 'deep', description: 'Long work', provider: 'openai-codex', model: 'astra-demo',
      reasoning_effort: 'persistent', instructions: 'Report three findings.', toolsets: ['web'], label: 'Kept' },
    { name: 'quick', description: 'Short work', provider: 'studio', model: 'draft' },
    { name: 'ivy', description: 'Notes', provider: 'studio', model: 'draft', profile: 'ivy', toolsets: ['file'] },
  ] },
})

test('saving one route keeps another route’s Persistent level, instructions and tools', () => {
  const raw = stored(), data = routes(raw)
  assert.equal(data.models.options[0].instructions, 'Report three findings.')
  assert.deepEqual(data.models.options[0].toolsets, ['web'])
  data.models.options[1].description = 'Quick answers'
  const { options } = routesPatch(data.models, data, raw)
  assert.deepEqual(options[0], (raw.model_map as { options: Row[] }).options[0])
  assert.equal(options[1].description, 'Quick answers')
})

test('blank instructions and an empty tool list remove their keys, and a profile route is untouched', () => {
  const raw = stored(), data = routes(raw)
  const [deep, quick, ivy] = data.models.options
  deep.instructions = '  '
  deep.toolsets = undefined
  quick.instructions = 'Answer in one line.'
  quick.toolsets = ['web', 'web', 'file']
  ivy.toolsets = ['terminal']
  const { options } = routesPatch(data.models, data, raw)
  assert.ok(!('instructions' in options[0]) && !('toolsets' in options[0]))
  assert.equal(options[0].label, 'Kept')
  assert.equal(options[1].instructions, 'Answer in one line.')
  assert.deepEqual(options[1].toolsets, ['web', 'file'])
  assert.deepEqual(options[2].toolsets, ['file'])
  quick.instructions = 'x'.repeat(8001)
  assert.throws(() => routesPatch(data.models, data, raw), /Shorten/)
})

test('a preset that stores Persistent does not block saving another preset', () => {
  const slot = { provider: 'studio', model: 'draft' }
  const value = mixtures({ default_preset: 'one', presets: {
    one: { aggregator: { ...slot, reasoning_effort: 'persistent' }, reference_models: [slot] },
    two: { aggregator: slot, reference_models: [slot] },
  } })
  value.presets[1].cadence = 'per_iteration'
  const patch = mixturePatch(value, value) as unknown as { presets: Record<string, { aggregator: Row }> }
  assert.equal(patch.presets.one.aggregator.reasoning_effort, 'persistent')
})

test('provider order is Nous first, then names, whichever provider is current', () => {
  const rows = [{ slug: 'zeta', name: 'Zeta' }, { slug: 'nous', name: 'Nous Portal' }, { slug: 'alpha', name: 'Alpha' }]
  const order = ['nous', 'alpha', 'zeta']
  assert.deepEqual([...rows].sort(compareProviders).map((r) => r.slug), order)
  assert.deepEqual([...rows].reverse().sort(compareProviders).map((r) => r.slug), order)
})

test('a plain list of levels leaves Persistent out until the model has it or it is saved', () => {
  const list = ['', 'high', 'persistent']
  const row = { capabilities: { 'demo-1': { fast: false, reasoning: true, persistent_reasoning: true } } } as never
  assert.deepEqual(listedEfforts(list), ['high'])
  assert.deepEqual(listedEfforts(list, undefined, 'persistent'), ['high', 'persistent'])
  assert.deepEqual(listedEfforts(list, capabilitiesFor(row, 'demo-1-900k')), ['high', 'persistent'])
})
