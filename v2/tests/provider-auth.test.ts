import test from 'node:test'
import assert from 'node:assert/strict'
import { applyProviderAuth, authExpired, authUnchecked, emptyProviderAuth, hydrateProviderAuth, providerAuth } from '../src/shared/providerAuth'
import { allowsQuery } from '../src/shared/readOnly'

const row = (status: string, checked_at: number, extra = {}) =>
  ({ provider: 'nous', provider_label: 'Nous Portal', status, checked_at, cli_command: 'hermes auth add nous', ...extra })

test('a sign-in that stops working is announced once and clears when it works again', () => {
  let { state } = applyProviderAuth(emptyProviderAuth, row('healthy', 1))
  let next = applyProviderAuth(state, row('stale', 2, { reason: 'refresh_rejected' }))
  assert.equal(next.expired?.name, 'Nous Portal')
  assert.equal(authExpired(next.state.entries.nous), true)
  next = applyProviderAuth(next.state, row('stale', 3, { reason: 'refresh_rejected' }))
  assert.equal(next.expired, undefined)
  next = applyProviderAuth(next.state, row('healthy', 4))
  assert.equal(next.recovered?.provider, 'nous')
})

test('an outage is never called an expired sign-in', () => {
  const { state } = applyProviderAuth(emptyProviderAuth, row('healthy', 1))
  const outage = applyProviderAuth(state, row('stale', 2, { reason: 'probe_unreachable' }))
  assert.equal(outage.expired, undefined)
  assert.equal(authExpired(outage.state.entries.nous), false)
  assert.equal(authUnchecked(outage.state.entries.nous), true)
  assert.ok(applyProviderAuth(outage.state, row('stale', 3, { reason: 'refresh_rejected' })).expired)
})

test('an already expired sign-in at connection shows quietly, and late readings lose to newer events', () => {
  const first = hydrateProviderAuth(emptyProviderAuth, [row('stale', 5, { reason: 'refresh_rejected' })], {})
  assert.equal(authExpired(first.entries.nous), true)
  assert.equal(applyProviderAuth(emptyProviderAuth, row('stale', 5)).expired, undefined)
  const event = applyProviderAuth(first, row('healthy', 9)).state
  assert.equal(hydrateProviderAuth(event, [row('stale', 6)], first.checked).entries.nous.status, 'healthy')
  // Not listed any more, unless an event newer than the request says otherwise.
  assert.deepEqual(hydrateProviderAuth(event, [], event.checked).entries, {})
  assert.equal(hydrateProviderAuth(event, [], first.checked).entries.nous.status, 'healthy')
  const gone = applyProviderAuth(event, row('absent', 10)).state
  assert.deepEqual(applyProviderAuth(gone, row('healthy', 9)).state.entries, {})
})

test('malformed rows and local details are dropped', () => {
  assert.equal(providerAuth({ provider: '../x', status: 'healthy', checked_at: 1 }), undefined)
  assert.equal(providerAuth(row('unknown', 1)), undefined)
  assert.doesNotMatch(JSON.stringify(providerAuth(row('stale', 1, { detail: '/Users/me/auth.json' }))), /Users|hermes auth/)
  assert.equal(allowsQuery('provider.auth.status', {}), true)
  assert.equal(allowsQuery('provider.auth.refresh', {}), false)
})
