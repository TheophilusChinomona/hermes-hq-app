import assert from 'node:assert/strict'
import test from 'node:test'
import { pickerUsage } from '../src/shared/pickerUsage'
import { pendingDelay, pendingDelays, providerLimits } from '../src/shared/usageLimits'
import type { ModelOptionProvider } from '../vendor/hermes/gateway-contract.generated'

const now = Date.parse('2026-12-20T12:00:00Z')
const resets_at = new Date(now + 60_000).toISOString()
const week = (used_percent: number) => [{ label: 'Weekly', used_percent, resets_at }]
const lines = (row: Partial<ModelOptionProvider>, direction: 'left' | 'used' = 'left') =>
  pickerUsage(providerLimits({ now, current: '', providers: [{ slug: 'studio', name: 'Studio', ...row }] }), 'studio', now, direction)

test('one account needs no label; no usage field draws nothing', () => {
  const [text] = lines({ usage: { windows: week(38) } }).lines
  assert.match(text, /^62% left · resets /)
  assert.match(lines({ usage: { windows: week(38) } }, 'used').lines[0], /^38% used/)
  assert.deepEqual(lines({}), { lines: [] })
  assert.deepEqual(lines({ usage: { accounts: [{ id: 'a', label: 'Only', state: 'ready', windows: week(10) }] } }).lines[0].startsWith('90% left'), true)
})

test('pool accounts keep separate readings, and a spent account says it is limited', () => {
  const { lines: rows, accounts } = lines({ usage: { accounts: [
    { id: 'a', label: 'Work', state: 'limited', resets_at, windows: week(100) },
    { id: 'b', label: 'Home', state: 'ready', windows: week(20) },
  ] } })
  assert.equal(accounts, undefined)
  assert.match(rows[0], /^Work · Rate limited · resets /)
  assert.match(rows[1], /^Home · 80% left/)
})

test('more than three accounts show one that is ready and the count', () => {
  const pool = ['One', 'Two', 'Three', 'Four'].map((label, i) => ({
    id: label, label, state: i ? 'ready' as const : 'limited' as const, resets_at, windows: week(i ? i * 10 : 100) }))
  const value = lines({ usage: { accounts: pool } })
  assert.equal(value.accounts, 4)
  assert.equal(value.lines.length, 1)
  assert.match(value.lines[0], /^Two · 90% left/)
})

test('a pending login says it is being checked, then falls back once follow-ups run out', () => {
  const row: ModelOptionProvider = { slug: 'anthropic', name: 'Claude', authenticated: true, usage_pending: true }
  const read = (r: ModelOptionProvider) => providerLimits({ now, current: '', providers: [r] })[0]
  assert.equal(read(row).status, 'Checking limits…')
  assert.equal(read({ ...row, usage_pending: false }).status, 'Limits unavailable')
  assert.equal(read({ ...row, usage: { windows: week(25) } }).windows[0].left, 75)
  const last_known = { windows: week(40), as_of: new Date(now - 60_000).toISOString(), expires_at: resets_at,
    reason: 'failed' as const, retry_at: resets_at }
  assert.equal(read({ ...row, usage: { last_known } }).windows[0].left, 60)
  assert.deepEqual(pendingDelays.map((_, i) => pendingDelay([row], i)), pendingDelays)
  assert.equal(pendingDelay([row], pendingDelays.length), undefined)
  assert.equal(pendingDelay([{ ...row, usage_pending: undefined }], 0), undefined)
})
