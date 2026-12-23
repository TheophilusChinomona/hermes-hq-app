import assert from 'node:assert/strict'
import test from 'node:test'
import type { AppData } from '../src/components/appDirectory'
import { mergeApps, popularApps, searchApps, signInLinks } from '../src/components/appDirectory'
import type { Toolkit } from '../electron/composioApi'

const nous = (slug: string, name: string) => ({ slug, name, description: 'About ' + name, category: 'Work' })
const account = (connector: string, status: 'active' | 'expired' | 'pending' | null, connected = true) => ({
  connector, enabled: true, connected, connection_status: status, status_reason: null, gateway_disabled_tools: [],
})
const toolkit = (slug: string, status: string): Toolkit => ({ slug, name: slug, description: '', noAuth: false, custom: false, status })
const preset = (name: string, extra = {}) => ({
  name, description: 'About ' + name, installed: false, enabled: false, requires: [], transport: 'http', ...extra,
})
const find = (data: Partial<AppData>, id: string) =>
  mergeApps({ composioReady: false, nousReady: true, ...data }).filter((app) => app.id === id)

test('one app appears once, with the built-in connection ahead of a server and Composio', () => {
  const data = { catalog: [nous('linear', 'Linear')], accounts: [], presets: [preset('linear')] }
  assert.deepEqual(find(data, 'linear').map((app) => app.source), ['nous'])
  assert.equal(find({ presets: [preset('linear')] }, 'linear')[0].source, 'hermes')
  assert.deepEqual(find({}, 'linear').map((app) => [app.source, app.setup]), [['composio', true]])
  assert.equal(find({ composioReady: true }, 'linear')[0].setup, false)
})
test('spelling differences between services do not list an app twice', () => {
  const rows = find({ catalog: [nous('google-calendar', 'Google Calendar')], presets: [preset('google_calendar_mcp')] }, 'googlecalendar')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].source, 'nous')
})
test('an app that already works keeps its connection, and an expired one never hides it', () => {
  const linked = [toolkit('gmail', 'ACTIVE')]
  const catalog = [nous('gmail', 'Gmail')]
  assert.equal(find({ catalog, linked, composioReady: true }, 'gmail')[0].source, 'composio')
  const [row] = find({ catalog, accounts: [account('gmail', 'expired')], linked, composioReady: true }, 'gmail')
  assert.deepEqual([row.source, row.state], ['composio', 'connected'])
  const [expired] = find({ catalog, accounts: [account('gmail', 'expired')] }, 'gmail')
  assert.deepEqual([expired.state, expired.issue], ['attention', 'Sign-in expired'])
  assert.equal(find({ linked: [toolkit('gmail', 'INITIATED')], composioReady: true }, 'gmail')[0].state, 'available')
})
test('without a Nous sign-in the app falls back to a method that can connect', () => {
  const [row] = find({ catalog: [nous('github', 'GitHub')], nousReady: false }, 'github')
  assert.deepEqual([row.source, row.setup], ['composio', true])
})
test('servers that need keys or run commands are not offered as one-click apps', () => {
  assert.equal(find({ presets: [preset('studio_notes_demo', { requires: ['TOKEN'] })] }, 'studionotesdemo').length, 0)
  assert.equal(find({ presets: [preset('studio_notes_demo', { transport: 'stdio' })] }, 'studionotesdemo').length, 0)
  const [row] = find({ presets: [preset('studio_notes_demo')] }, 'studionotesdemo')
  assert.equal(row.name, 'Studio Notes Demo')
  const server = { name: 'studio_notes_demo', transport: 'http', tools: 0, connected: false, disabled: false,
    status: 'failed' as const, source: 'config' as const, needs_auth: true }
  assert.equal(find({ presets: [preset('studio_notes_demo', { installed: true })], servers: [server] }, 'studionotesdemo')[0].issue,
    'Sign in to finish')
})
test('popular apps leave out what is connected, and search puts names first', () => {
  const apps = mergeApps({ composioReady: true, nousReady: true, linked: [toolkit('gmail', 'ACTIVE')] })
  const popular = popularApps(apps)
  assert.equal(popular.length, 8)
  assert.ok(!popular.some((app) => app.id === 'gmail'))
  assert.equal(searchApps(apps, 'git')[0].id, 'github')
  assert.equal(searchApps(apps, 'gmail')[0].id, 'gmail')
  assert.deepEqual(searchApps(apps, 'no such app anywhere'), [])
})

test('sign-in links in a reply name an app only when it is certain', () => {
  const link = 'https://connect.composio.dev/link/lk_demo'
  assert.deepEqual(signInLinks('Your calendar is missing. [Connect Google Calendar](' + link + ')'), [{ url: link, slug: 'googlecalendar' }])
  assert.deepEqual(signInLinks('Only Gmail is connected, not Slack. [Connect it here](' + link + ')'), [{ url: link, slug: undefined }])
  assert.deepEqual(signInLinks('Sign in to Notion: ' + link), [{ url: link, slug: 'notion' }])
  assert.equal(signInLinks('[Gmail](' + link + '1) and [Slack](' + link + '2)').length, 2)
  assert.deepEqual(signInLinks('Read https://connect.composio.dev/docs'), [])
  assert.deepEqual(signInLinks('https://connect.composio.dev.example.com/link/x'), [])
})
