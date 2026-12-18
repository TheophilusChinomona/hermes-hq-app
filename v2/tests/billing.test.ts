import { test } from 'node:test'
import assert from 'node:assert/strict'
import { billingSummary } from '../electron/billing'

test('billing selects display fields, masks cards, normalizes allowances and omits portal credentials', () => {
  const b = billingSummary({
    logged_in: true,
    org_name: 'Test',
    portal_url: 'https://secret.invalid',
    balance_display: '$17.50',
    card: { brand: 'Visa', display: 'Visa 4111111111111111', last4: '1111', payment_method_id: 'secret' },
    auto_reload: { enabled: true, card: { payment_method_id: 'secret' }, reload_to_display: '$40' },
    usage: {
      available: true,
      renews_display: 'Tomorrow',
      plan_bar: { remaining_display: '$10', total_display: '$40', fill_fraction: 0.25 },
    },
    plan_usage: {
      gauges: [
        { label: 'Today', left_fraction: 0.37, resets_at_ms: 1810015200000 },
        { label: 'Invalid', left_fraction: NaN },
      ],
    },
    invoices: [{ number: 'A1', total_display: '$9', download_url: 'secret' }],
  })
  assert.equal(b.status, 'connected')
  assert.equal(b.method, 'Visa •••• 1111')
  assert.equal(b.allowances.length, 2)
  assert.equal(b.allowances[0].left, 0.25)
  assert.equal(b.allowances[1].reset, 1810015200000)
  assert.equal(b.invoices[0].label, 'A1')
  assert.doesNotMatch(JSON.stringify(b), /secret|411111/)
})
test('free, signed out, and unsupported gateways do not claim a balance', () => {
  assert.deepEqual(
    billingSummary({
      free_tier_account: true,
      logged_in: true,
      balance_display: '$55',
      free_tier_model: 'Demo',
    }),
    { status: 'free', model: 'Demo' },
  )
  assert.deepEqual(billingSummary({ logged_in: false }), { status: 'signedOut' })
  assert.deepEqual(billingSummary({}), { status: 'unavailable' })
})
