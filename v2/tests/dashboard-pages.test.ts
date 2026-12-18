import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dashboardRows, dashboardManager, dashboardOrigin, dashboardRoute } from '../electron/dashboard'
import { allowsRead } from '../src/shared/readOnly'
const base = { profile: 'ivy' },
  manifest = {
    name: 'index',
    tab: { path: '/index' },
    entry: 'dist/main.js',
    css: 'dist/main.css',
    has_api: true,
  }
test('plugin pages exclude hidden tabs, overrides, invalid assets, duplicates and built-in work', () => {
  const list = dashboardRows(
    [
      manifest,
      { ...manifest, name: 'kanban' },
      { ...manifest, name: 'a', tab: { path: '/a', override: true } },
      { ...manifest, name: 'b', tab: { path: '/b', hidden: true } },
      { ...manifest, name: 'c', entry: '../c.js' },
      { ...manifest, name: 'd', css: 'https://host.test/file.css' },
      { ...manifest, name: '../invalid' },
    ],
    base.profile,
    'owner',
  )
  assert.equal(list.length, 1)
  assert.throws(() => dashboardRows([manifest, manifest], base.profile, 'owner'))
  assert.ok(allowsRead('dashboardPages', { action: 'open' }))
  assert.ok(!allowsRead('dashboardPages', { action: 'rescan' }))
})
test('a hosted page can only request its assets and API with a fixed owner and read scope', () => {
  const page = dashboardRows([manifest], 'ivy', 'current')[0]
  const route = (s: string, method = 'GET', locked = false, body?: unknown) =>
    dashboardRoute(new URL(s, dashboardOrigin), method, page, 'ivy', locked, body)
  const api = route('/api/plugins/index/pages?profile=other&Profile=other&q=test')
  assert.equal(api?.request.profile, 'ivy')
  assert.deepEqual(api?.request.query, { q: 'test' })
  assert.equal(
    route('/dashboard-plugins/index/dist/main.js')?.request.path,
    '/dashboard-plugins/@ivy/index/dist/main.js',
  )
  for (const s of [
    '/api/plugins/index-more/pages',
    '/api/plugins/index/../index-more/',
    '/api/plugins/index/%2e%2e/status',
    '/api/plugins/index/%252e%252e%252fsettings',
    '/api/plugins/index/%5c',
    '/api/config',
    '/dashboard-plugins/@other/index/main.js',
    'https://example.test/api/plugins/index/pages',
  ])
    assert.equal(route(s), undefined, s)
  assert.equal(route('/api/plugins/index/save', 'PUT', false, { config: { profile: 'other' } }), undefined)
  assert.equal(route('/api/plugins/index/save', 'PATCH', true), undefined)
  assert.equal(route('/api/plugins/index/save', 'PATCH', false, { key: 'v' })?.request.method, 'PATCH')
})
test('the installed manifest and Bot revision must still match when opening', async () => {
  let owner = 'one',
    entry = 'app.js',
    calls = 0
  const run = dashboardManager(
    async (q) => {
      assert.equal(q.profile, 'ivy')
      return { items: [{ ...manifest, entry }] }
    },
    () => owner,
    async () => {
      calls++
    },
  )
  const {
    pages: [page],
  } = await run({ ...base, action: 'list' })
  const q = { ...base, action: 'open' as const, name: page.name, revision: page.revision, dark: true }
  await run(q)
  entry = 'different.js'
  await assert.rejects(run(q), /changed/)
  entry = 'app.js'
  owner = 'two'
  await assert.rejects(run(q), /changed/)
  assert.equal(calls, 1)
})
