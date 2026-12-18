import test from 'node:test'
import assert from 'node:assert/strict'
import { browserIssues, browserAccess } from '../src/shared/browserPolicy'
import { browserPolicy } from '../electron/browserPolicy'
import { allowsRead } from '../src/shared/readOnly'

test('only root loopback discovery ports are managed browser overrides', () => {
  const get = (url: string) =>
    browserAccess((key) => (key === 'browser.cdp_url' ? url : key === 'browser.use_real_profile'))
  for (const url of ['http://localhost:9222', 'ws://127.0.0.1:8999/', 'http://[::1]:5432'])
    assert.equal(get(url).address, 'managed')
  for (const url of [
    'http://127.0.0.1:0',
    'http://localhost:65536',
    'ws://127.0.0.1:9222/tabs',
    'http://localhost:9222?user=example',
    'https://localhost:9222',
    'http://local:secret@localhost:9222',
  ])
    assert.equal(get(url).address, 'custom')
  assert.equal(browserIssues(get('')).length, 0)
})
test('cloud, real profile, custom browser, engine, local routing and global restrictions are assessed together', () => {
  const raw: Record<string, unknown> = {
    'browser.use_real_profile': true,
    'browser.cloud_provider': 'nous',
    'browser.cdp_url': 'ws://elsewhere',
    'browser.engine': 'lightpanda',
    'browser.auto_local_for_private_urls': false,
    'browser.allow_private_urls': true,
  }
  const issues = browserIssues(browserAccess((key) => raw[key], 'no_profile'))
  assert.deepEqual(issues.map((i) => i.fix).filter(Boolean), [
    'clear',
    'local',
    'automatic',
    'disable',
    'sidecar',
    'restrict',
  ])
})
test('remote fixes are scoped, stale-safe, verified and never send browser addresses into the renderer', async () => {
  const browser = { use_real_profile: true, cdp_url: 'wss://remote.invalid/secret', engine: 'auto' }
  const profile = 'jasper'
  let busy = false,
    writes = 0
  const run = browserPolicy(
    async (q) => {
      assert.equal(q.profile, profile)
      if (q.path === '/api/status') return { real_browser_profile: true }
      if (q.method === 'PUT') {
        writes++
        assert.deepEqual(q.body, { config: { browser: { cdp_url: '' } } })
        browser.cdp_url = ''
        return { ok: true }
      }
      return { browser }
    },
    () => profile,
    () => busy,
  )
  const data = await run({ profile })
  assert.doesNotMatch(JSON.stringify(data), /secret/)
  const q = { profile, edit: { fix: 'clear', revision: data.revision } } as const
  assert.equal(allowsRead('browserPolicy', q), false)
  await assert.rejects(run({ ...q, edit: { ...q.edit, fix: 'local' } }))
  busy = true
  await assert.rejects(run(q))
  busy = false
  browser.engine = 'lightpanda'
  await assert.rejects(run(q))
  assert.equal(writes, 0)
  const result = await run({ ...q, edit: { ...q.edit, revision: (await run({ profile })).revision } })
  assert.equal(result.policy.address, 'none')
  assert.equal(writes, 1)
})
