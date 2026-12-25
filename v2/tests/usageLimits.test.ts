import assert from 'node:assert/strict'
import test from 'node:test'
import { openClawLimits, openClawSilent } from '../electron/clawSections'
import {
  activePlanWindows,
  canWarmUsage,
  isColdUsage,
  onDemand,
  openRouterRow,
  openRouterUsage,
  primaryWindow,
  providerLimits,
} from '../src/shared/usageLimits'
import type { ModelOptionProvider, UsageModel } from '../vendor/hermes/gateway-contract.generated'

const now = Date.parse('2026-11-25T12:00:00Z')
const later = now + 60_000
const resets_at = new Date(later).toISOString()
const expired = new Date(now).toISOString()
const weekly = { label: 'Weekly', used_percent: 75, resets_at }
const studio = { name: 'Studio', slug: 'studio', usage: { windows: [weekly] } }
const scope = { now, current: studio.slug }

test('OpenRouter prepaid credits and key spending supplement, never replace, the catalog quota', () => {
  const router = { slug: 'openrouter', name: 'OpenRouter', authenticated: true }
  const spend = 'API key usage: $7.66 total • $0.20 today • $2.20 this week • $3.50 this month'
  const openRouter = openRouterUsage({
    nous_route: false,
    lines: ['Provider: openrouter', 'Credits balance: $12.34', spend, 'Unavailable: private'],
    nous_lines: ['Credits balance: $40.00'],
  })
  const context = { now, current: 'openrouter', openRouter }
  const [prepaid] = providerLimits({ ...context, providers: [router] })
  assert.equal(prepaid.balance, '$12.34')
  assert.deepEqual(prepaid.notes, [
    { label: '$12.34 credits left' },
    { label: '$7.66 spent on this key • $0.20 today • $2.20 this week • $3.50 this month' },
  ])
  assert.equal(primaryWindow(prepaid), undefined)
  const usage = { windows: [{ label: 'API key quota', used_percent: 25 }] }
  const groups = providerLimits({ ...context, providers: [{ ...router, usage }] })
  assert.equal(groups.length, 1)
  assert.equal(groups[0].windows.length, 1)
  assert.equal(primaryWindow(groups[0])?.left, 75)
  assert.equal(groups[0].balance, '$12.34')
  assert.equal(openRouterRow([router], 'other'), undefined)
  assert.equal(openRouterRow([router, router], 'openrouter'), undefined)
  for (const extra of [{ authenticated: false }, { is_user_defined: true },
    { usage: { accounts: [{ id: 'one', state: 'unknown' as const }] } }]) {
    assert.equal(openRouterRow([{ ...router, ...extra }], 'openrouter'), undefined)
  }
})

test('OpenRouter accepts zero and ignores other accounts and arbitrary CLI text', () => {
  const lines = ['Provider: openrouter', 'Credits balance: $0.00', 'API key usage: $1.00 total • private']
  assert.deepEqual(openRouterUsage({ lines, nous_route: false }), { balance: '$0.00', spend: undefined })
  assert.equal(openRouterUsage({ lines, nous_route: true }), undefined)
  for (const invalid of [
    ['Provider: openai-codex', 'Credits balance: $2.00'],
    ['Provider: openrouter', 'Credits balance: $2.00 private'],
    ['Provider: other', ...lines],
    ['Credits balance: $4.00'],
  ]) assert.equal(openRouterUsage({ lines: invalid, nous_route: false }), undefined)
})

test('plan gauges replace duplicate legacy windows, even when paused', () => {
  const plan = {
    kind: 'usage_window',
    credits_pay: true,
    gauges: [
      { label: 'week', left_fraction: 0.25, style: 'yellow', resets_at_ms: later },
      { label: 'top_tier', left_fraction: 0, style: 'red' },
      { label: 'day', left_fraction: 0.9, style: 'green', resets_at_ms: now },
    ],
  }
  const nous = { ...studio, slug: 'nous', plan_usage: plan }
  const [group] = providerLimits({ ...scope, providers: [nous] })
  assert.deepEqual(
    group.windows.map((w) => [w.label, w.left, w.resetsAt]),
    [
      ['This week', 25, later],
      ['Large models', 0, undefined],
    ],
  )
  assert.equal(primaryWindow(group)?.left, 25)
  assert.match(group.notes[0].label, /credits/)
  const [paused] = providerLimits({
    ...scope,
    providers: [{ ...nous, plan_usage: { ...plan, paused_reason: 'private reason' } }],
    gauge: { id: 'day', label: 'Daily', used_bp: 5000 },
  })
  assert.equal(paused.status, 'Paused')
  assert.equal(primaryWindow(paused), undefined)
})

test('each pooled login keeps its quota and state without exposing credential IDs', () => {
  const usage = {
    windows: [weekly],
    accounts: [
      { id: 'private-1', label: 'Work', state: 'ready', windows: [{ ...weekly, used_percent: 0 }] },
      { id: 'private-2', label: 'sk-sample', state: 'limited', resets_at, windows: [weekly] },
      { id: 'private-3', state: 'unknown', windows: [weekly] },
      { id: 'private-4', state: 'unavailable', windows: [weekly] },
    ],
  } satisfies ModelOptionProvider['usage']
  const groups = providerLimits({ ...scope, providers: [{ ...studio, usage }] })
  assert.deepEqual(
    groups.map((g) => [g.account, g.status, primaryWindow(g)?.left]),
    [
      ['Work', undefined, 100],
      ['Account 2', 'Rate limited', 25],
      ['Account 3', 'Not reported', undefined],
      ['Account 4', 'Signed out', undefined],
    ],
  )
  assert.equal(groups[1].notes[0].resetsAt, later)
  assert.doesNotMatch(JSON.stringify(groups), /private-|sk-sample/)
})

test('active aliases win over catalog defaults and account windows outrank model and rate caps', () => {
  const providers: ModelOptionProvider[] = [
    { ...studio, is_current: true },
    {
      slug: 'anthropic',
      name: 'Anthropic',
      aliases: ['claude'],
      usage: {
        windows: [
          { label: 'Session', used_percent: 10 },
          { label: 'Opus', scope: 'model', used_percent: 100 },
          weekly,
        ],
      },
    },
  ]
  const rate_limit = {
    provider: 'claude',
    captured_at: now / 1000,
    requests_min: { limit: 10, remaining: 1 },
  }
  const stats = { provider: 'studio', rate_limit }
  const groups = providerLimits({ now, providers, current: 'claude', stats })
  assert.deepEqual(
    groups.map((g) => g.slug),
    ['anthropic', 'studio'],
  )
  assert.equal(primaryWindow(groups[0])?.label, 'Weekly')
  assert.equal(groups[0].windows.at(-1)?.detail, '1 of 10 left')
  const [onlyRate] = providerLimits({ ...scope, stats })
  assert.equal(onlyRate.slug, 'claude')
  assert.equal(primaryWindow(onlyRate)?.left, 10)
})

test('explicit reads merge by slug and keep display settings, missing reads do not show stale totals', () => {
  const usage = { on_demand: true, summary_label: 'Shared', precision: 1 }
  const providers = [{ ...studio, usage }]
  assert.deepEqual(providerLimits({ ...scope, providers }), [])
  const unrelated = { ...studio, slug: 'other' }
  const [missing] = providerLimits({ ...scope, providers, demand: [unrelated] })
  assert.equal(missing.status, 'Unavailable')
  assert.equal(primaryWindow(missing), undefined)
  const [group] = providerLimits({ ...scope, providers, demand: [unrelated, studio] })
  assert.equal(group.precision, 1)
  assert.equal(primaryWindow(group)?.label, 'Shared')
  assert.equal(primaryWindow(group)?.left, 25)
})

test('a rate cap without a reliable remaining count shows the limit without claiming exhaustion', () => {
  const requests_min = { limit: 60, remaining: 0, captured_at: now / 1000 }
  const stats = { provider: 'studio', rate_limit: { requests_min } }
  const [group] = providerLimits({ ...scope, stats })
  assert.equal(primaryWindow(group), undefined)
  assert.equal(group.notes[0].label, 'Requests/min limit · 60')
  assert.equal(group.notes[0].expiresAt, later)
  assert.deepEqual(providerLimits({ ...scope, stats, now: later }), [])
})

test('live cooldowns distinguish the whole account from individual models without inventing usage', () => {
  const providers: ModelOptionProvider[] = [
    { name: 'A', slug: 'a', limit: { scope: 'account', resets_at } },
    { name: 'B', slug: 'b', limit: { scope: 'models', models: { small: expired, large: resets_at } } },
    { name: 'C', slug: 'c', limit: { scope: 'account', resets_at: expired } },
  ]
  const groups = providerLimits({ ...scope, providers })
  assert.deepEqual(
    groups.map((g) => g.notes),
    [[{ label: 'Rate limited', resetsAt: later }], [{ label: 'large rate limited', resetsAt: later }]],
  )
  assert.ok(groups.every((g) => !primaryWindow(g)))
})

test('expired, incomplete and signed-out rows cannot produce quota windows', () => {
  const windows = [
    { ...weekly, resets_at: expired },
    { ...weekly, used_percent: NaN },
  ]
  const providers = [
    { ...studio, authenticated: false },
    { name: 'Other', slug: 'other', usage: { windows } },
  ]
  assert.deepEqual(providerLimits({ ...scope, providers, bars: { available: true } }), [])
})

test('Nous separates capped allowances, uncapped top-ups and the live basis-point gauge', () => {
  const amounts = { remaining_display: '$5', total_display: '$5', spent_display: '$0' }
  const bars: UsageModel = {
    available: true,
    renews_at: resets_at,
    topup_bar: { ...amounts, kind: 'topup', fill_fraction: 1 },
  }
  const [topup] = providerLimits({ ...scope, bars })
  assert.equal(topup.slug, 'nous')
  assert.equal(topup.balance, '$5')
  assert.equal(primaryWindow(topup), undefined)
  bars.plan_bar = {
    ...amounts,
    kind: 'plan',
    total_display: '$20',
    spent_display: '$15',
    fill_fraction: 0.25,
  }
  const [plan] = providerLimits({ ...scope, bars })
  assert.equal(plan.windows.length, 1)
  assert.equal(primaryWindow(plan)?.left, 25)
  assert.equal(primaryWindow(plan)?.resetsAt, later)
  assert.match(plan.notes[0].label, /\$5 top-up/)
  const gauge = { id: 'day', label: 'Daily', used_bp: 1250 }
  const [live] = providerLimits({ ...scope, bars, gauge })
  assert.equal(primaryWindow(live)?.left, 87.5)
  const [renewing] = providerLimits({ ...scope, bars: { ...bars, renews_at: expired } })
  assert.equal(renewing.balance, '$5')
  assert.equal(primaryWindow(renewing), undefined)
})

test('last_known dated readings keep throttled or failed providers visible until expiry without fabricating live gauges', () => {
  const retry = new Date(now + 180_000).toISOString()
  const as_of = new Date(now - 300_000).toISOString()
  const expires_at = new Date(now + 3_600_000).toISOString()
  const anthropic: ModelOptionProvider = {
    slug: 'anthropic',
    name: 'Anthropic',
    aliases: ['claude'],
    usage: {
      windows: [],
      last_known: {
        as_of,
        expires_at,
        reason: 'throttled',
        retry_at: retry,
        windows: [
          { label: 'Current session', used_percent: 30, resets_at },
          { label: 'Opus week', used_percent: 95, scope: 'model', resets_at },
          { label: 'Expired', used_percent: 50, resets_at: expired },
        ],
      },
    },
  }
  const [group] = providerLimits({ now, current: 'claude', providers: [anthropic] })
  assert.equal(group.slug, 'anthropic')
  assert.deepEqual(
    group.windows.map((w) => [w.label, w.left, w.stale, w.modelOnly, w.expiresAt]),
    [
      ['Current session', 70, true, false, later],
      ['Opus week', 5, true, true, later],
    ],
  )
  assert.equal(primaryWindow(group)?.label, 'Current session')
  assert.match(group.notes[0].label, /Last read 5m ago · refresh throttled · retry in 3m/)
  assert.equal(group.notes[0].expiresAt, Date.parse(expires_at))
  // Once expires_at passes, the dated reading disappears completely.
  assert.deepEqual(providerLimits({ now: Date.parse(expires_at), current: 'claude', providers: [anthropic] }), [])
})

test('built-in and plugin providers (OpenCode Go, OpenRouter, Claude DirectSDK) all surface their windows', () => {
  const providers: ModelOptionProvider[] = [
    {
      slug: 'opencode-go',
      name: 'OpenCode Go',
      usage: { windows: [{ label: 'Rolling window', used_percent: 35, resets_at }] },
    },
    {
      slug: 'openrouter',
      name: 'OpenRouter',
      usage: { windows: [{ label: 'API key quota', used_percent: 42 }] },
    },
    {
      slug: 'claude-subscription-directsdk-experimental',
      name: 'Claude Subscription',
      usage: { windows: [{ label: 'Current week', used_percent: 61, resets_at }] },
    },
  ]
  const groups = providerLimits({ now, current: 'opencode-go', providers })
  assert.deepEqual(
    groups.map((g) => [g.slug, primaryWindow(g)?.label, primaryWindow(g)?.left]),
    [
      ['opencode-go', 'Rolling window', 65],
      ['openrouter', 'API key quota', 58],
      ['claude-subscription-directsdk-experimental', 'Current week', 39],
    ],
  )
})

test('OpenClaw limits keep separate plans, valid reset units and bounded windows without host secrets', () => {
  const result = openClawLimits({
    refreshing: true,
    providers: [
      { provider: 'studio', displayName: 'Studio', plan: 'Sample', error: 'private detail', windows: [
        { usedPercent: 29.3, label: 'Daily', resetAt: later / 1000 },
        { usedPercent: 120, label: 'Weekly', resetAt: later },
        { usedPercent: -10, label: 'Token: private', resetAt: resets_at },
        { usedPercent: NaN }, { usedPercent: Infinity }, { usedPercent: '25' },
        { usedPercent: 50, resetAt: now }, { usedPercent: 10, resetAt: expired },
      ] },
      { provider: 'studio', displayName: 'Studio', plan: 'Other', windows: [{ usedPercent: 0 }] },
      { provider: 'sk-private', displayName: 'https://private', plan: 'Bearer private', windows: [
        { label: 'https://private/', usedPercent: 5, resetAt: 1e30 },
      ] },
      { provider: 'private', windows: null }, false, { windows: [] },
    ],
  }, now)
  assert.equal(result.refreshing, true)
  assert.deepEqual(result.groups.map(g => g.account), ['Sample', 'Other', undefined])
  assert.deepEqual(result.groups[0].windows.map(w => [w.left, w.resetsAt]), [[70.7, later], [0, later], [100, later]])
  assert.equal(result.groups[2].windows[0].resetsAt, undefined)
  assert.doesNotMatch(JSON.stringify(result), /private|Bearer|sk-/i)
  assert.deepEqual(openClawLimits({ refreshing: 'yes', providers: 'oops' }), { groups: [], refreshing: false })
  const over = openClawLimits({ providers: Array(200).fill({ windows: Array(100).fill({ usedPercent: 1 }) }) })
  assert.equal(over.groups.length, 64)
  assert.ok(over.groups.every(g => g.windows.length === 24))
})

test('a provider without a usage window is still named, without its own error text', () => {
  assert.deepEqual(openClawSilent({ providers: [
    { provider: 'studio', displayName: 'Studio', windows: [{ label: 'Daily', usedPercent: 4 }] },
    { provider: 'press', displayName: 'Press', plan: 'Sample', error: 'key 1234 was rejected', windows: [] },
    { provider: 'paper', windows: [{ label: 'Daily', usedPercent: 'many' }] }, {}, null,
  ] }), [{ name: 'Press · Sample', failed: true }, { name: 'paper', failed: false }])
  assert.deepEqual(openClawSilent('oops'), [])
})

test('a missing Claude read keeps the signed-in provider visible without inventing a limit', () => {
  const row = { slug: 'anthropic', name: 'Claude', authenticated: true, models: ['example'] }
  assert.equal(canWarmUsage(row), false)
  assert.equal(canWarmUsage({ ...row, slug: 'openrouter' }), false)
  assert.equal(canWarmUsage({ ...row, slug: 'openai-codex' }), true)
  const read = (provider: ModelOptionProvider) =>
    providerLimits({ now, providers: [provider], current: provider.slug })
  for (const usage of [undefined, { windows: [] }]) {
    const groups = read({ ...row, usage })
    assert.equal(groups.length, 1)
    assert.deepEqual(groups[0].windows, [])
    assert.deepEqual(groups[0].notes, [{ label: 'Limits unavailable' }])
  }
  assert.deepEqual(read({ ...row, authenticated: false }), [])
  assert.deepEqual(read({ ...row, is_user_defined: true }), [])
  assert.deepEqual(read({ ...row, usage: { windows: [], unavailable: true, show_unavailable: false } }), [])
  assert.deepEqual(read({ ...row, slug: 'openrouter', usage: { windows: [] } }), [])
  const pool = read({ ...row, usage: { windows: [], accounts: [
    { id: 'one', state: 'unknown', windows: [] },
    { id: 'two', state: 'unavailable', windows: [] },
  ] } })
  assert.deepEqual(pool.map((p) => p.status), ['Limits unavailable', 'Signed out'])
  assert.ok(pool.every((p) => p.pooled === true))
})

test('built-in subscription backends warm on cold/empty catalogs while Claude and API keys do not', () => {
  for (const slug of [
    'opencode-go',
    'github-copilot',
    'copilot',
    'minimax-oauth',
    'zai',
    'kimi-coding',
    'xai-oauth',
    'google-ai-ultra',
    'solstice',
    'openai-codex',
  ]) {
    assert.equal(canWarmUsage({ slug, name: slug }), true, slug)
    assert.equal(isColdUsage({ slug, name: slug }), true, slug)
    assert.equal(isColdUsage({ slug, name: slug, usage: { windows: [] } }), true, slug)
    assert.equal(isColdUsage({ slug, name: slug, usage: { windows: [weekly] } }), false, slug)
  }
  // Pay-as-you-go Nous accounts return `{ windows: [] }` and rely on `usage.bars`, not catalog retries.
  assert.equal(isColdUsage({ slug: 'nous', name: 'Nous' }), true)
  assert.equal(isColdUsage({ slug: 'nous', name: 'Nous', usage: { windows: [] } }), false)
  assert.equal(isColdUsage({ slug: 'nous-portal', name: 'Nous', free_tier_pending: true, usage: { windows: [] } }), true)
  for (const slug of ['anthropic', 'claude-code', 'openrouter', 'openai', 'custom-api']) {
    assert.equal(canWarmUsage({ slug, name: slug }), false, slug)
    assert.equal(isColdUsage({ slug, name: slug }), false, slug)
  }
})

test('fetch_mode on_demand, last_known over unavailable, nous-portal, comma OpenRouter balances, and OpenClaw error providers', () => {
  assert.equal(onDemand({ slug: 'studio', name: 'Studio', fetch_mode: 'on_demand' }), true)
  assert.equal(
    onDemand({ slug: 'studio', name: 'Studio', usage: { fetch_mode: 'on_demand' } as ModelOptionProvider['usage'] }),
    true,
  )

  const as_of = new Date(now - 120_000).toISOString()
  const expires_at = new Date(now + 600_000).toISOString()
  const withLastKnown: ModelOptionProvider = {
    slug: 'anthropic',
    name: 'Claude',
    authenticated: true,
    usage: {
      unavailable: true,
      windows: [],
      last_known: { as_of, expires_at, reason: 'throttled', retry_at: '', windows: [weekly] },
    },
  }
  const [stale] = providerLimits({ now, current: 'anthropic', providers: [withLastKnown] })
  assert.equal(primaryWindow(stale)?.left, 25)
  assert.match(stale.notes[0].label, /Last read 2m ago/)
  const [afterExpiry] = providerLimits({ now: Date.parse(expires_at), current: 'anthropic', providers: [withLastKnown] })
  assert.equal(afterExpiry.status, 'Unavailable')
  assert.deepEqual(afterExpiry.windows, [])

  const bars: UsageModel = {
    available: true,
    renews_at: resets_at,
    plan_bar: { kind: 'plan', remaining_display: '$10', total_display: '$20', spent_display: '$10', fill_fraction: 0.5 },
  }
  const [portal] = providerLimits({
    now,
    current: 'nous-portal',
    providers: [{ slug: 'nous-portal', name: 'Nous', plan_usage: { kind: 'usage_window', gauges: [{ label: 'day', left_fraction: 0.9, style: 'green', resets_at_ms: now }] } }],
    bars,
  })
  assert.equal(portal.slug, 'nous-portal')
  assert.equal(primaryWindow(portal)?.left, 50)

  assert.deepEqual(
    openRouterUsage({
      nous_route: false,
      lines: ['Provider: openrouter', 'Credits balance: $1,234.50', 'API key usage: $1,000.00 total • $12.34 today'],
    }),
    { balance: '$1,234.50', spend: '$1,000.00 spent on this key • $12.34 today' },
  )
  assert.deepEqual(
    openRouterUsage({ nous_route: false, lines: ['Provider: openrouter', 'Credits balance: unlimited'] }),
    { balance: 'unlimited', spend: undefined },
  )

  const claw = openClawLimits({
    providers: [
      { provider: 'anthropic', display_name: 'Claude', plan: 'Max', error: 'sk-secret-err', windows: [] },
      { provider: 'openai-codex', display_name: 'Codex', windows: [{ label: 'Session', used_percent: 30, resets_at }] },
    ],
  }, now)
  assert.equal(claw.groups.length, 2)
  assert.equal(claw.groups[0].status, 'Unavailable')
  assert.equal(claw.groups[0].pooled, undefined)
  assert.doesNotMatch(JSON.stringify(claw), /sk-secret/)
  assert.equal(claw.groups[1].windows[0].left, 70)
  // Windowless error providers survive activePlanWindows, while expired-window providers are pruned.
  assert.equal(activePlanWindows(claw.groups, later).length, 1)
  assert.equal(activePlanWindows(claw.groups, later)[0].slug, 'anthropic')
})
