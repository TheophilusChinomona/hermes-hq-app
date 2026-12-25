import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dashboardRows,
  dashboardManager,
  dashboardOrigin,
  dashboardRoute,
  pageLink,
} from '../electron/dashboard'
import { allowsRead } from '../src/shared/readOnly'
import { missingRoute } from '../electron/gatewayHttp'
import {
  isPluginPage,
  mergePages,
  pagesDue,
  pluginPageLabel,
  pluginRows,
  restartPrompt,
  themeCSS,
} from '../src/shared/pluginPages'
import { pinChange, railAvailable, railLayout, resetRail, visibleRail } from '../src/shared/rail'
import type { HostInfo } from '../src/shared/types'
import type { PageOptions } from '../electron/dashboard'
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

test('pages are listed once with the Bots that have them, and a pin waits for its page', () => {
  const page = (name: string, label = name) => ({ name, label })
  const read = new Map([
    ['ivy', [page('notes', 'Notes'), page('hermes-hq-gbrain', 'GBrain')]],
    ['otto', [page('notes', 'Notes'), page('atlas', 'Atlas')]],
    ['gone', [page('old')]],
  ])
  const pages = mergePages(read, ['otto', 'ivy'])
  assert.deepEqual(pluginRows(pages), [
    { name: 'atlas', label: 'Atlas', profiles: ['otto'] },
    { name: 'notes', label: 'Notes', profiles: ['otto', 'ivy'] },
  ])
  assert.equal(pages.length, 3)
  assert.equal(pagesDue(undefined), true)
  assert.equal(pagesDue(1000, 2000), false)
  assert.equal(pagesDue(1000, 700_000), true)
  assert.equal(isPluginPage('plugin-page.hermes-hq-gbrain'), false)
  assert.equal(isPluginPage('plugin-page.../x'), false)
  assert.equal(pluginPageLabel('plugin-page.memory-wiki'), 'Memory Wiki')
  const id = 'plugin-page.notes',
    host = { engine: 'hermes', pluginPages: pages } as unknown as HostInfo
  const pinned = pinChange(resetRail, id)
  assert.ok(railLayout(pinned).order.includes(id))
  assert.ok(visibleRail(pinned, host).includes(id))
  assert.ok(!visibleRail(pinned, { ...host, pluginPages: [] }).includes(id))
  assert.equal(railAvailable(id, { ...host, engine: 'openclaw' } as HostInfo), false)
  assert.ok(!railLayout(pinChange(pinned, id)).order.includes(id))
})
test('a page follows the look with plain values only', () => {
  assert.equal(
    themeCSS({
      '--pane': ' #fff ',
      '--line': 'color-mix(in srgb, #111 10%, transparent)',
      '--other': 'red',
      '--text': 'red;} body{display:none',
      '--blue': 'url(https://example.com)',
      '--muted': 'var(--x)',
      '--quiet': '</style>',
      '--radius-group': 4,
    }),
    ':root:root{--pane:#fff;--line:color-mix(in srgb, #111 10%, transparent)}',
  )
  assert.equal(themeCSS(null), '')
  assert.equal(allowsRead('dashboardPages', { action: 'theme' }), true)
})
test('only the web server’s own Not Found asks for a restart', () => {
  assert.equal(missingRoute('{"detail":"Not Found"}'), true)
  assert.equal(missingRoute(''), true)
  assert.equal(missingRoute('{"detail":"Subject not found"}'), false)
  assert.equal(missingRoute('<html>'), false)
  assert.match(
    restartPrompt({ label: 'Notes', plugin: 'notes', bot: 'Ivy' }),
    /the notes plugin's page \(Notes\).*installed and on for Ivy.*\/api\/plugins\/notes\/ answers 404/s,
  )
})
test('a page opens for another Bot only when the app listed that Bot and it still has the page', async () => {
  const opened: [string, boolean, PageOptions][] = []
  let otto = [manifest]
  const looks: unknown[] = []
  const run = dashboardManager(
    async (q) => ({ items: q.profile === 'otto' ? otto : [manifest] }),
    (profile) => (profile === 'wren' ? undefined : profile),
    async (profile, _page, dark, _current, options) => {
      opened.push([profile, dark, options])
    },
    (dark, css) => {
      looks.push([dark, css])
    },
  )
  const {
    pages: [page],
  } = await run({ profile: 'ivy', action: 'list' })
  await run({
    profile: 'ivy',
    action: 'open',
    name: page.name,
    revision: page.revision,
    dark: false,
    theme: { '--pane': '#eee' },
    canAsk: true,
    bots: [
      { profile: 'ivy', name: 'Ivy' },
      { profile: 'otto', name: 'Otto\u202e' },
      { profile: 'wren', name: 'Wren' },
      { profile: '../x', name: 'X' },
    ],
  })
  const [, , options] = opened[0]
  assert.deepEqual(options.bots, [
    { profile: 'ivy', name: 'Ivy' },
    { profile: 'otto', name: 'Otto' },
  ])
  assert.equal(options.css, ':root:root{--pane:#eee}')
  await options.show('otto', { dark: true, css: '' })
  assert.deepEqual(opened[1].slice(0, 2), ['otto', true])
  await assert.rejects(options.show('juno', { dark: true, css: '' }), /has this page/)
  otto = []
  await assert.rejects(options.show('otto', { dark: true, css: '' }), /no longer available/)
  await run({ profile: 'ivy', action: 'theme', dark: true, theme: { '--pane': '#111' } })
  assert.deepEqual(looks, [[true, ':root:root{--pane:#111}']])
  assert.equal(opened.length, 2)
})
test('only plain web and mail links may leave a page', () => {
  assert.equal(pageLink('https://example.com/a?b#c'), 'https://example.com/a?b#c')
  assert.equal(pageLink('mailto:otto@example.com'), 'mailto:otto@example.com')
  for (const url of [
    'file:///etc/hosts',
    'javascript:alert(1)',
    'https://me:pass@example.com',
    'hq-plugin://page/',
    '/x',
    '',
  ])
    assert.equal(pageLink(url), undefined, url)
})
