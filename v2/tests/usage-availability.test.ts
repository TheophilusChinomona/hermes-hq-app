import assert from 'node:assert/strict'
import test from 'node:test'
import type { ModelOptionProvider } from '../vendor/hermes/gateway-contract.generated'
import { canWarmUsage, providerLimits } from '../src/shared/usageLimits'
import { pendingGap, ProfileUsage, seenGap, seenLifetime, usageRows } from '../src/components/railUsage'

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

const claude = 'claude-subscription-directsdk-experimental'
const read = (row: object, more: object = {}) =>
  providerLimits({ providers: usageRows({ providers: [row] } as never), current: '', now, ...more })
const named = (slug: string, more: object) => ({ slug, name: slug, authenticated: true, models: [], ...more })

test('the add-on can say why a provider has no number', () => {
  for (const [usage_note, words] of Object.entries({
    rejected: 'Key or sign-in rejected', throttled: 'Provider is limiting usage checks',
    unreachable: 'Couldn’t reach this provider', failed: 'Couldn’t read limits', after_reply: 'Shows after the next reply',
  })) for (const slug of ['openrouter', 'openai-codex', 'anthropic', claude]) {
    const [group] = read(named(slug, { usage_note }))
    assert.deepEqual([group.status, group.windows, group.notes], [words, [], [{ label: words }]], slug)
    assert.equal(canWarmUsage(named(slug, { usage_note, name: slug }) as never), false)
  }
})

test('a provider that never reports limits is named only in the full list', () => {
  const row = named('zai', { usage_note: 'unsupported' })
  assert.deepEqual(read(row), [])
  assert.equal(read(row, { explain: true })[0].status, 'Doesn’t report limits')
})

test('an unknown reason is ignored, and a real reading beats any reason', () => {
  for (const usage_note of ['toString', 'secret', 7, null]) assert.deepEqual(read(named('zai', { usage_note })), [])
  const [group] = read(named('openrouter', { usage_note: 'failed', usage: { windows: [{ label: 'Key', used_percent: 40 }] } }))
  assert.equal(group.status, undefined)
  assert.equal(group.windows[0].left, 60)
})

test('without the add-on, the full list says what to do about a missing Claude reading', () => {
  assert.deepEqual(read(named('anthropic', {})).map((g) => g.notes.length), [1])
  assert.match(read(named('anthropic', {}), { explain: true })[0].notes[1].label, /update the Hermes HQ add-on/)
})

test('a provider with only a reason goes after the ones with a number, unless it is the one in use', () => {
  const providers = usageRows({ providers: [
    named('openrouter', { usage_note: 'rejected' }),
    named('openai-codex', { usage: { windows: [{ label: 'Week', used_percent: 10 }] } }),
  ] } as never)
  assert.deepEqual(providerLimits({ providers, current: '', now }).map((g) => g.slug), ['openai-codex', 'openrouter'])
  assert.deepEqual(providerLimits({ providers, current: 'openrouter', now }).map((g) => g.slug), ['openrouter', 'openai-codex'])
})

const week = (used_percent: number) => ({ label: 'Current week', used_percent, resets_at: '2026-11-28T12:00:00Z' })
const single = (usage?: object) => usageRows({ providers: [named('openai-codex', { usage })] } as never)
const pool = (...accounts: object[]) => usageRows({ providers: [named('openai-codex', { usage: { accounts } })] } as never)
const show = (providers: ModelOptionProvider[], at: number) => providerLimits({ providers, current: '', now: at })

test('a single login keeps its number only while Hermes reads it again', () => {
  const profile = new ProfileUsage(1, 'otto')
  profile.recall(single({ windows: [week(25)] }), now)
  const blank = profile.recall(single(), now + 60_000)
  const [group] = show(blank, now + 60_000)
  assert.equal(group.windows[0].left, 75)
  assert.equal(group.windows[0].stale, true)
  assert.equal(group.notes[0].label, 'Last read 1m ago')
  assert.deepEqual(show(blank, now + 60_000 + seenGap), [])
  // Asking again does not extend it.
  assert.deepEqual(show(profile.recall(single(), now + 70_000), now + 60_000 + seenGap), [])
  assert.equal(show(profile.recall(single({ windows: [week(30)] }), now + 80_000), now + 80_000)[0].windows[0].stale, undefined)
})

test('a number stays while Hermes 1.1 says it is reading the login again', () => {
  const profile = new ProfileUsage(1, 'otto')
  profile.recall(single({ windows: [week(25)] }), now)
  const reading = [{ ...single()[0], usage_pending: true }]
  const [kept] = show(profile.recall(reading, now + 60_000), now + 60_000)
  assert.equal(kept.windows.length, 1)
  assert.equal(kept.windows[0].stale, true)
  assert.equal(kept.status, undefined)
  const late = now + 60_000 + pendingGap
  assert.equal(show(profile.recall(reading, late), late)[0].status, 'Checking limits…')
})

test('a reason from the add-on ends the checking', () => {
  const [row] = show([{ slug: 'anthropic', name: 'Claude', authenticated: true, usage_pending: true, usage_note: 'after_reply' } as ModelOptionProvider], now)
  assert.equal(row.status, 'Shows after the next reply')
})

test('each of several logins keeps its own last number, until its reset or a day has passed', () => {
  const profile = new ProfileUsage(1, 'otto')
  const unknown = (id: string) => ({ id, label: id, state: 'unknown', windows: [] })
  profile.recall(pool({ id: 'one', label: 'one', state: 'ready', windows: [week(20)] }, unknown('two')), now)
  const later = now + 3_600_000
  const rows = profile.recall(pool(unknown('one'), unknown('two')), later)
  const [one, two] = show(rows, later)
  assert.equal(one.windows[0].left, 80)
  assert.equal(one.notes[0].label, 'Last read 1h ago')
  assert.equal(two.status, 'Not reported')
  assert.equal(show(rows, now + seenLifetime)[0].windows.length, 0)
  // A login that was signed out or removed loses it for good.
  profile.recall(pool({ ...unknown('one'), state: 'unavailable' }), later)
  assert.equal(show(profile.recall(pool(unknown('one')), later), later)[0].windows.length, 0)
})

test('a dated reading of one of several logins can come from the gateway after a restart', () => {
  const rows = usageRows({ providers: [named(claude, {
    usage: { accounts: [{ id: 'one', label: 'one', state: 'unknown', windows: [] }] },
    usage_seen: { one: { windows: [week(40)], as_of: '2026-11-25T10:00:00Z', expires_at: '2026-11-26T10:00:00Z' }, two: 'oops' },
  })] } as never)
  for (const providers of [rows, new ProfileUsage(1, 'otto').recall(rows, now)]) {
    const [group] = show(providers, now)
    assert.equal(group.windows[0].left, 60)
    assert.equal(group.notes[0].label, 'Last read 2h ago')
  }
  for (const usage_seen of ['oops', [], 4, { one: { windows: 'x', as_of: 'y' } }, { one: null }])
    assert.equal(show(usageRows({ providers: [named(claude, { usage: { accounts: [{ id: 'one', state: 'unknown', windows: [] }] }, usage_seen })] } as never), now)[0].status, 'Limits unavailable')
})
