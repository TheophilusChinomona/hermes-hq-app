import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listings, marketCatalog, skillsInPage } from '../electron/marketplace'
const skill = {
  name: 'Lighthouse',
  description: 'Check a page',
  source: 'NVIDIA',
  tags: ['lights'],
  installIdentifier: 'studio/lighthouse',
}
const plugin = {
  name: 'beacon',
  repo: 'https://github.com/studio/beacon',
  tier: 'verified',
  capabilities: { providesTools: ['pulse'], requiresEnv: ['BEACON_KEY'] },
}
test('Marketplace parses serialized chunks as data and rejects ambiguous catalog targets', () => {
  const record = JSON.stringify(skill)
  const html = [record.slice(0, 21), record.slice(21)]
    .map((c) => '<script>self.__next_f.push([1,' + JSON.stringify(c) + '])</script>')
    .join('')
  assert.deepEqual(skillsInPage(html), [skill])
  assert.equal(
    listings([skill, skill, { ...skill, source: 'Other', installIdentifier: 'example' }], 'Skill').length,
    1,
  )
  const entries = listings(
    [
      plugin,
      { ...plugin, name: 'x/y' },
      { ...plugin, name: 'no', repo: 'http://test.invalid' },
      { ...plugin, name: 'bad', repo: 'https://user:pass@example.test' },
    ],
    'Plugin',
  )
  assert.equal(entries.length, 1)
  assert.equal(entries[0].tier, 'Certified')
  assert.deepEqual(entries[0].requirements, ['BEACON_KEY'])
})
const known = new Set([
  'https://hermesagent.com',
  'https://nousresearch.github.io',
  'https://hermes-agent.nousresearch.com',
])
const moved = (location: string) => new Response(null, { status: 301, headers: { location } })
test('catalogs load from the current address, and the earlier one covers an outage', async (t) => {
  const seen: string[] = []
  let down = false
  t.mock.method(globalThis, 'fetch', async (raw: string) => {
    seen.push(raw)
    const url = new URL(raw)
    if (down && url.origin !== 'https://hermes-agent.nousresearch.com') throw Error('offline')
    if (url.pathname === '/marketplace') return new Response(JSON.stringify(skill))
    return Response.json([plugin])
  })
  assert.equal((await marketCatalog()({})).rows.length, 2)
  assert.deepEqual(seen.sort(), [
    'https://hermesagent.com/marketplace?kind=skills',
    'https://nousresearch.github.io/hermes-agent/docs/api/plugins.json',
  ])
  down = true
  const result = await marketCatalog()({})
  assert.equal(result.rows.length, 2)
  assert.deepEqual(result.unavailable, [])
})
test('redirects are followed only between the publisher addresses and never forever', async (t) => {
  const next = { location: 'https://nousresearch.github.io/hermes-agent/docs/api/new.json' }
  const seen: string[] = []
  t.mock.method(globalThis, 'fetch', async (raw: string) => {
    seen.push(raw)
    if (raw.includes('marketplace')) throw Error('offline')
    return raw.endsWith('/new.json') ? Response.json([plugin]) : moved(next.location)
  })
  assert.equal((await marketCatalog()({})).rows.some((r) => r.kind === 'Plugin'), true)
  for (const target of ['https://catalog.example.com/x', 'http://hermesagent.com/x', 'https://a:b@hermesagent.com/x', '']) {
    seen.length = 0
    next.location = target
    const result = await marketCatalog()({})
    assert.deepEqual(result.rows, [], target)
    assert.equal(result.unavailable.length, 2)
    assert.ok(seen.every((raw) => known.has(new URL(raw).origin) && raw.startsWith('https:')), target)
  }
})
test('catalog caches are separate, refreshes coalesce and a failed refresh keeps the last good copy', async (t) => {
  let fail = false
  const request = t.mock.method(globalThis, 'fetch', async (raw: string, init: RequestInit) => {
    assert.ok(known.has(new URL(raw).origin), raw)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'manual')
    if (fail) throw Error('offline')
    if (raw.includes('marketplace')) return new Response('<html></html>')
    return Response.json(raw.endsWith('plugins.json') ? [plugin] : [skill])
  })
  const catalog = marketCatalog()
  const [a, b] = await Promise.all([catalog({}), catalog({})])
  assert.equal(a.rows.length, 2)
  assert.equal(b.rows.length, 2)
  assert.equal(request.mock.calls.length, 4)
  await catalog({})
  assert.equal(request.mock.calls.length, 4)
  fail = true
  const last = await catalog({ refresh: true })
  assert.equal(last.unavailable.length, 2)
  assert.deepEqual(last.rows, a.rows)
})
