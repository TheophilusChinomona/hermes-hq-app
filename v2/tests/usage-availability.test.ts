import assert from 'node:assert/strict'
import test from 'node:test'
import type { ModelOptionProvider } from '../vendor/hermes/gateway-contract.generated'
import { canWarmUsage, providerLimits } from '../src/shared/usageLimits'
import { usageRows } from '../src/components/railUsage'

const now = Date.parse('2026-11-25T12:00:00Z')
for (const slug of ['anthropic', 'claude', 'claude-code', 'claude-subscription', 'claude-subscription-directsdk-experimental']) {
  for (const usage of [undefined, null, {}, { windows: [] }]) {
    test(`${slug} keeps a missing/empty usage reading visible: ${JSON.stringify(usage)}`, () => {
      const providers = usageRows({ providers: [{ slug, name: 'Claude', authenticated: true, models: ['example-model'], usage }] })
      const [row] = providerLimits({ providers, current: '', now })
      assert.equal(row?.slug, slug)
      assert.equal(row?.status, 'Limits unavailable')
      assert.deepEqual(row.windows, [])
      assert.deepEqual(row.notes, [{ label: 'Limits unavailable' }])
    })
  }
}

test('unknown pooled keys never infer a quota from a balance or another login', () => {
  const details = ['Credits balance: $12.34', 'API key usage: $5.00 total']
  const row: ModelOptionProvider = { slug: 'openrouter', name: 'OpenRouter', models: ['example-model'], usage: {
    windows: [{ label: 'API key quota', used_percent: 0 }],
    ...{ details },
    accounts: [{ id: 'example-login', state: 'unknown', windows: [] }],
  } }
  const [group] = providerLimits({ providers: [row], current: '', now })
  assert.equal(group.status, 'Not reported')
  assert.deepEqual(group.windows, [])
  const empty = { ...row, usage: { windows: [], details } }
  assert.deepEqual(providerLimits({ providers: [empty], current: '', now }), [])
})

test('only legacy cold subscription catalogs may warm, never a settled failure', () => {
  for (const slug of ['anthropic', 'claude-code', 'openrouter', 'custom-api']) {
    assert.equal(canWarmUsage({ slug, name: slug }), false)
  }
  for (const slug of ['nous', 'nous-portal', 'openai-codex', 'codex']) {
    const row = { slug, name: slug }
    assert.equal(canWarmUsage(row), true)
    assert.equal(canWarmUsage({ ...row, usage: { unavailable: true } }), false)
    assert.equal(canWarmUsage({ ...row, usage: { last_known: { as_of: '2026-11-25T11:00:00Z', expires_at: '2026-11-25T13:00:00Z', reason: 'failed', retry_at: '', windows: [] } } }), false)
  }
})

test('signed out and custom providers do not acquire a subscription failure state', () => {
  for (const extra of [{ authenticated: false }, { is_user_defined: true }]) {
    assert.deepEqual(providerLimits({ providers: [{ slug: 'anthropic', name: 'Custom', models: ['example-model'], ...extra }], current: '', now }), [])
  }
})
