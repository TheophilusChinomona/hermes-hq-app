import assert from 'node:assert/strict'
import test from 'node:test'
import { rateWindows } from '../src/shared/rateWindows'

const now = Date.parse('2026-11-25T12:00:00Z')
const captured_at = now / 1000 - 5
const bucket = { limit: 200, remaining: 51, captured_at }

test('rate windows use the serving provider and the reset relative to each capture', () => {
  const stats = {
    provider: 'other',
    rate_limit: {
      provider: ' OpenRouter ',
      captured_at: captured_at - 20,
      requests_min: { ...bucket, reset_seconds: 9.5 },
      requests_hour: { limit: 5000, remaining: 5000 },
      tokens_min: { ...bucket, reset_seconds: 0 },
      tokens_hour: { ...bucket, reset_seconds: 1200 },
    },
  }
  const report = rateWindows(stats, now)
  assert.equal(report?.provider, 'openrouter')
  assert.deepEqual(report?.windows[0], {
    label: 'Requests/min',
    left: 25.5,
    remaining: 51,
    limit: 200,
    resetsAt: now + 4500,
    expiresAt: now + 4500,
  })
  assert.deepEqual(
    report?.windows.slice(1).map((w) => [w.label, w.expiresAt, w.resetsAt]),
    [
      ['Requests/hour', now + 3575000, undefined],
      ['Tokens/min', now + 55000, undefined],
      ['Tokens/hour', now + 1195000, now + 1195000],
    ],
  )
  assert.equal(rateWindows(stats, now + 4500)?.windows.length, 3)
  assert.equal(rateWindows(stats, now + 55000)?.windows.length, 2)
  assert.equal(rateWindows(stats, now + 3575000), undefined)
})

test('missing, ambiguous or stale rate headers do not imply an exhausted plan', () => {
  assert.equal(rateWindows(undefined, now), undefined)
  for (const override of [
    { remaining: -1 },
    { remaining: 201 },
    { remaining: null },
    { limit: Infinity },
    { limit: '200' },
    { limit: 0 },
    { remaining: 1.5 },
    { captured_at: undefined },
    { captured_at: NaN },
    { captured_at: now / 1000 + 60 },
    { reset_seconds: -1 },
    { reset_seconds: Infinity },
    { reset_seconds: captured_at + 120 },
    { reset_seconds: 5 },
  ]) {
    const rate_limit = { requests_min: { ...bucket, ...override } }
    assert.equal(rateWindows({ provider: 'studio', rate_limit }, now), undefined)
  }
})

test('custom provider slugs can fall back to the session but credentials and URLs stay out', () => {
  const provider = 'custom:studio-lab'
  const rate_limit = { requests_min: bucket }
  assert.equal(rateWindows({ provider, rate_limit }, now)?.provider, provider)
  for (const raw of ['https://example.invalid', 'sk-sample', 'custom:ghp_example', 'token=sample']) {
    assert.equal(rateWindows({ provider, rate_limit: { ...rate_limit, provider: raw } }, now), undefined)
    assert.equal(rateWindows({ provider: raw, rate_limit }, now), undefined)
  }
})
