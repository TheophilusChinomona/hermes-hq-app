import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'

function fixture(config: Record<string, unknown>, schema?: Record<string, unknown>) {
  const sourceConfig = { plugins: { entries: { ink: { enabled: true, config } } } }
  const properties = {
    plugins: {
      properties: { entries: { properties: { ink: { properties: { config: { properties: schema } } } } } },
    },
  }
  return workbench({
    'plugins.list': () => ({ plugins: [{ id: 'ink', name: 'Ink', installed: true, enabled: true }] }),
    'config.get': () => ({ hash: 'one', sourceConfig }),
    'config.patch': () => ({ ok: true, hash: 'two' }),
    ...(schema
      ? {
          'config.schema': () => ({
            schema: { properties },
            uiHints: { 'plugins.entries.ink.config.tone': { label: 'Ink tone' } },
          }),
        }
      : {}),
  })
}
const open = async (a: ReturnType<typeof fixture>) =>
  a.visit(await a.visit(await a.open('pluginManager'), 'Manage Ink'), 'Settings')
const sent = (a: ReturnType<typeof fixture>) => JSON.parse(String(a.sent('config.patch').at(-1)!.raw))

test('a plugin’s page edits its own settings together and sends only what changed', async () => {
  const a = fixture(
    { tone: 'dry', copies: 2, glossy: false, trays: ['a'], apiKey: 'hidden-value' },
    {
      tone: { type: 'string', enum: ['dry', 'wet'] },
      copies: { type: 'integer', minimum: 1, maximum: 9 },
      margin: { type: 'integer', default: 4 },
      paper: { type: 'string', enum: ['matte', 'plain'] },
    },
  )
  const page = await open(a)
  const form = a.actions(page).find((c) => c.label === 'Edit settings')!.fields
  assert.deepEqual(
    form.map((f) => [f.key, f.label, f.initial]),
    [
      ['copies', 'Copies', '2'],
      ['glossy', 'Glossy', 'false'],
      ['margin', 'Margin', '4'],
      ['paper', 'Paper', ''],
      ['tone', 'Ink tone', 'dry'],
    ],
  )
  assert.doesNotMatch(JSON.stringify(page), /hidden-value/)
  await assert.rejects(a.review(page, 'Edit settings'), /Change a setting/)
  await assert.rejects(a.review(page, 'Edit settings', { copies: '12' }), /allowed range/)
  await a.apply(page, 'Edit settings', { copies: '', glossy: 'true', tone: 'wet' })
  assert.deepEqual(sent(a), {
    plugins: { entries: { ink: { config: { copies: null, glossy: true, tone: 'wet' } } } },
  })
  a.service.clear()
})
test('without a schema the saved values still make a form, and the entry opens as JSON', async () => {
  const a = fixture({ tone: 'dry', nested: { depth: 1 } })
  const page = await open(a)
  assert.deepEqual(
    a
      .actions(page)
      .find((c) => c.label === 'Edit settings')!
      .fields.map((f) => f.key),
    ['tone'],
  )
  await a.apply(page, 'Edit raw settings', { value: '{"tone":"wet"}' })
  assert.deepEqual(sent(a), { plugins: { entries: { ink: { config: { tone: 'wet', nested: null } } } } })
  a.service.clear()
})
