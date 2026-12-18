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
test('catalog caches are separate, refreshes coalesce and a failed refresh keeps the last good copy', async (t) => {
  let fail = false
  const request = t.mock.method(globalThis, 'fetch', async (raw: string, init: RequestInit) => {
    assert.equal(new URL(raw).origin, 'https://hermes-agent.nousresearch.com')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    if (fail) throw Error('offline')
    if (raw.includes('marketplace')) return new Response('<html></html>')
    return Response.json(raw.endsWith('plugins.json') ? [plugin] : [skill])
  })
  const catalog = marketCatalog()
  const [a, b] = await Promise.all([catalog({}), catalog({})])
  assert.equal(a.rows.length, 2)
  assert.equal(b.rows.length, 2)
  assert.equal(request.mock.calls.length, 3)
  await catalog({})
  assert.equal(request.mock.calls.length, 3)
  fail = true
  const last = await catalog({ refresh: true })
  assert.equal(last.unavailable.length, 2)
  assert.deepEqual(last.rows, a.rows)
})
