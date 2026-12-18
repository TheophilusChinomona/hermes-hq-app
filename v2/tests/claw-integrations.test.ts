import test from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { pluginChallenge } from '../electron/claw/consent'
import { splitArguments } from '../electron/claw/mcp'
import { resolveFrame } from '../electron/claw/frames'
import type { Data } from '../electron/claw/fields'
const ok = () => ({ ok: true })
const sid = 'agent:main:proof'
const sessions = () => ({ sessions: [{ key: sid }] })
test('partial gateways show only the available discovery and inventory information', async () => {
  const gateway = workbench({
    'skills.search': () => ({ results: [] }),
    'plugins.list': () => ({
      plugins: [
        { id: 'paper', name: 'Paper' },
        { id: 'ink', name: 'Ink', installed: false },
      ],
    }),
    'plugins.catalog.categories': () => ({ categories: [] }),
    'plugins.install': ok,
  })
  const skills = await gateway.open('skillManager')
  assert.ok(gateway.actions(skills).some((action) => action.label === 'Search ClawHub'))
  assert.doesNotMatch(JSON.stringify(skills.groups), /0 installed/)
  const plugins = await gateway.open('pluginManager')
  assert.ok(gateway.actions(plugins).some((action) => action.label === 'Manage Paper'))
  assert.doesNotMatch(JSON.stringify(plugins.groups), /Browse|Plugin catalog|Manage Ink/)
  assert.deepEqual(gateway.sent('plugins.catalog.categories'), [])
  const legacy = await gateway.visit(plugins, 'Manage Paper')
  assert.equal(
    gateway.actions(legacy).some((action) => action.label === 'Install plugin'),
    false,
  )
})
test('plugin catalog preserves official source, enforces separate policy and permission reviews without exposing grants', async () => {
  const token = 'private-grant'
  let mutationAllowed = true
  const item = {
    id: 'paper',
    catalog: { name: 'Paper', packageName: 'not-official', latestVersion: '1' },
    local: { install: { source: 'official', pluginId: 'official-paper' } },
  }
  const a = workbench({
    'plugins.list': () => ({ mutationAllowed, plugins: [] }),
    'plugins.catalog.browse': () => ({ items: [item] }),
    'plugins.catalog.categories': () => ({ categories: [{ slug: 'art', label: 'Art' }] }),
    'plugins.catalog.get': () => ({ detail: { author: 'Studio', readme: 'Sample plugin' } }),
    'plugins.inspect': () => ({
      plugin: { id: 'official-paper' },
      reviewToken: token,
      declared: { tools: ['mix'] },
      credentials: [{ path: ['ink'], status: 'configured', value: 'private-key' }],
    }),
    'plugins.install': (params) => {
      if (!params.acknowledgeInstallPolicyWarning)
        throw pluginChallenge('plugins.install', {
          details: { installPolicyCode: 'INSTALL_POLICY_WARNING_ACKNOWLEDGEMENT_REQUIRED' },
        })
      if (!params.acknowledgeCapabilities)
        throw pluginChallenge('plugins.install', {
          details: {
            code: 'PLUGIN_CAPABILITY_CONSENT_REQUIRED',
            widened: true,
            reviewToken: token,
            pluginId: 'official-paper',
          },
        })
      return ok()
    },
  })
  const catalog = await a.visit(await a.open('pluginManager'), 'Browse catalog', {
    intent: 'featured',
    category: 'art',
  })
  assert.deepEqual(a.sent('plugins.catalog.browse')[0], { intent: 'featured', category: 'art', pageSize: 40 })
  const itemPage = await a.visit(catalog, 'Inspect Paper')
  const policy = await a.apply(itemPage, 'Install plugin')
  assert.equal(policy.title, 'Installation policy')
  const capabilities = await a.apply(policy, 'Accept policy warning')
  assert.equal(capabilities.title, 'Expanded permissions')
  assert.equal(a.sent('plugins.install').length, 2)
  assert.match(JSON.stringify(capabilities), /mix/)
  const ticket = await a.review(capabilities, 'Approve capabilities')
  assert.doesNotMatch(JSON.stringify([policy, itemPage, ticket, capabilities]), /private-grant|private-key/)
  await a.confirm(capabilities, ticket.token)
  assert.deepEqual(a.sent('plugins.install')[2], {
    enable: true,
    mode: 'install',
    source: 'official',
    pluginId: 'official-paper',
    acknowledgeInstallPolicyWarning: true,
    acknowledgeCapabilities: { reviewToken: token },
  })
  mutationAllowed = false
  const item2 = await a.visit(await a.visit(await a.open('pluginManager'), 'Browse catalog'), 'Inspect Paper')
  assert.doesNotMatch(JSON.stringify(item2), /Install plugin/)
})
test('plugin re-enable binds to the inspected plugin, and removals use explicit file intent', async () => {
  const a = workbench({
    'plugins.list': () => ({
      plugins: [
        { id: 'studio', name: 'Art', installed: true, enabled: false, origin: 'official', removable: true },
      ],
    }),
    'plugins.setEnabled': () => {
      throw pluginChallenge('plugins.setEnabled', {
        details: {
          capabilityConsentCode: 'PLUGIN_CAPABILITY_CONSENT_REQUIRED',
          pluginId: 'elsewhere',
          reviewToken: 'token',
        },
      })
    },
    'plugins.uninstall': ok,
  })
  const p = await a.visit(await a.open('pluginManager'), 'Manage Art')
  await assert.rejects(a.apply(p, 'Enable plugin'), /does not match/)
  assert.equal(a.sent('plugins.setEnabled').length, 1)
  await a.apply(p, 'Uninstall plugin', { keep: 'true' })
  assert.deepEqual(a.sent('plugins.uninstall'), [{ pluginId: 'studio', keepFiles: true }])
})
test('MCP avoids hidden arguments and secrets on changed targets and preserves exact array intent', async () => {
  assert.deepEqual(splitArguments('package "two words" \'literal single\' \\ space ""'), [
    'package',
    'two words',
    'literal single',
    ' space',
    '',
  ])
  assert.throws(() => splitArguments('a "b'), /quote/)
  const servers = {
    studio: {
      command: 'studio',
      args: ['credential', 'secret-in-args'],
      env: { AUTH: 'private-cred' },
      toolFilter: ['one'],
    },
    paper: {
      url: 'https://user:pass@print.test/private?token=private-cred',
      headers: { Authorization: 'private-header' },
    },
  }
  const a = workbench({
    'config.get': () => ({ hash: 'v1', sourceConfig: { mcp: { servers } } }),
    'config.patch': ok,
  })
  let panel = await a.open('mcp')
  assert.doesNotMatch(JSON.stringify(panel), /secret-in-args|private-cred|private-header|user:pass/)
  await assert.rejects(a.review(panel, 'Edit server', { target: 'other' }), /Replace or clear/)
  await assert.rejects(
    a.review(panel, 'Add command server', { name: 'studio', target: 'foo' }),
    /already exists/,
  )
  panel = await a.apply(panel, 'Edit server', { mode: 'replace', args: 'run "two words"' })
  const patch = (i: number) => JSON.parse(String(a.sent('config.patch')[i].raw)).mcp.servers
  assert.deepEqual(patch(0), { studio: { command: 'studio', args: ['run', 'two words'] } })
  assert.deepEqual(a.sent('config.patch')[0].replacePaths, ['mcp.servers.studio.args'])
  panel = await a.apply(panel, 'Switch to HTTP', { target: 'https://ink.example.org/api' })
  assert.deepEqual(patch(1).studio, {
    url: 'https://ink.example.org/api',
    transport: 'streamable-http',
    args: null,
    command: null,
    env: null,
    auth: null,
  })
  await a.apply(panel, 'Remove server')
  assert.deepEqual(a.sent('config.patch')[2].replacePaths, [
    'mcp.servers.studio',
    'mcp.servers.studio.args',
    'mcp.servers.studio.toolFilter',
  ])
})
test('MCP launches only declared actions in the selected chat and isolates untrusted views', async () => {
  const base = 'wss://print.test:9000/gw/'
  assert.equal(resolveFrame(base, 'studio')?.href, 'https://print.test:9000/gw/studio')
  for (const url of [
    'http://print.test:9000/path',
    '//other.test',
    'https://print.test/path',
    'https://name@print.test:9000/',
    'blob:https://print.test:9000/a',
    'file:///tmp',
    'javascript:alert(0)',
    '/a\\b',
  ])
    assert.equal(resolveFrame(base, url), undefined)
  const received: string[] = []
  const a = workbench(
    {
      'sessions.list': sessions,
      'mcp.app.discover': () => ({
        servers: [
          {
            serverName: 'paint',
            settings: {},
            entrypoints: [
              {
                toolName: 'brush',
                title: 'Paint',
                entrypoint: { type: 'global', quickAction: { target: {} } },
              },
              { toolName: 'palette', title: 'Palette', entrypoint: { type: 'file', quickAction: true } },
            ],
          },
        ],
      }),
      'mcp.app.launch': () => ({ viewId: 'one' }),
      'mcp.app.view': () => ({ html: '<script>private-text</script>', standaloneUrl: 'https://bad.test/a' }),
      'mcp.app.settings': () => ({ token: 'private-text' }),
    },
    {
      gateway: () => base,
      html: async (raw) => {
        received.push(raw)
      },
      view: async () => {
        throw Error('external')
      },
    },
  )
  const apps = await a.visit(await a.open('mcp'), 'Find apps')
  assert.equal(a.actions(apps).filter((c) => c.label === 'Run quick action').length, 1)
  const detail = await a.apply(apps, 'Run quick action')
  assert.doesNotMatch(JSON.stringify(detail), /private-text|bad.test/)
  assert.deepEqual(a.sent('mcp.app.launch'), [
    { sessionKey: sid, serverName: 'paint', toolName: 'brush', entrypointType: 'global', quickAction: true },
  ])
  await a.apply(detail, 'Open app window')
  assert.deepEqual(received, ['<script>private-text</script>'])
})
test('DM approvals recheck sender, avoid optional notification fields and report partial outcomes', async () => {
  const request = { channel: 'telegram', accountId: 'desk', requestId: 'request', senderId: 'sender' }
  const a = workbench({
    'channels.pairing.list': () => ({ requests: [request], commandOwnerConfigured: false }),
    'channels.pairing.approve': () => ({ commandOwnerBootstrap: 'unavailable' }),
    'channels.pairing.dismiss': ok,
  })
  let panel = await a.open('channelManager')
  await assert.rejects(a.review(panel, 'Approve sender', { notify: 'true' }), /changed/)
  const ticket = await a.review(panel, 'Approve sender', { owner: 'true' })
  request.senderId = 'somebody else'
  await assert.rejects(a.confirm(panel, ticket.token), /request changed/)
  request.senderId = 'sender'
  panel = await a.apply(panel, 'Approve sender', { owner: 'true' })
  assert.match(panel.notice!, /could not be set/)
  assert.deepEqual(a.sent('channels.pairing.approve'), [
    { accountId: 'desk', channel: 'telegram', requestId: 'request', bootstrapCommandOwner: true },
  ])
})
test('QR handoff rotates codes, matches account and resumes a running channel only when pairing is cancelled', async () => {
  const codes: string[] = []
  let cancel = false
  const first = 'data:image/png;base64,cHJpbnQ=',
    second = 'data:image/png;base64,cHJpbnQy'
  const a = workbench(
    {
      'channels.status': () => ({ channels: { whatsapp: { linked: true, running: true } } }),
      'web.login.start': () => ({ sessionKey: 'link', qrDataUrl: first }),
      'web.login.wait': ({ currentQrDataUrl }) =>
        cancel
          ? new Promise<Data>(() => {})
          : currentQrDataUrl === first
            ? { qrDataUrl: second }
            : { connected: true },
      'channels.start': ok,
      'wizard.start': () => ({ done: true, accounts: [{ channel: 'whatsapp', accountId: 'paper' }] }),
      'wizard.next': ok,
    },
    {
      qr: async (_, source) => {
        codes.push(source)
        return { closed: cancel ? Promise.resolve() : new Promise<void>(() => {}), dismiss: () => {} }
      },
    },
  )
  const handoff = await a.apply(await a.open('channelManager'), 'Add channel')
  await a.apply(handoff, 'Show WhatsApp QR')
  assert.deepEqual(codes, [first, second])
  assert.deepEqual(a.sent('web.login.start')[0], { channel: 'whatsapp', accountId: 'paper', force: false })
  assert.equal(a.sent('web.login.wait')[1].sessionKey, 'link')
  assert.equal(a.sent('channels.start').length, 0)
  cancel = true
  const channel = await a.visit(await a.open('channelManager'), 'Manage whatsapp')
  const result = await a.apply(channel, 'Relink WhatsApp')
  assert.match(result.notice!, /restarted/)
  assert.deepEqual(a.sent('channels.start'), [{ channel: 'whatsapp' }])
})
