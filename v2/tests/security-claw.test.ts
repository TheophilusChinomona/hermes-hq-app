import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { readFileSync } from 'node:fs'
import type { ClientRequest, IncomingMessage } from 'node:http'
import type { RequestOptions } from 'node:https'
import { join } from 'node:path'
import test from 'node:test'
import { WebSocketServer } from 'ws'
import { isSensitiveConfigPatch } from '../electron/claw/config'
import { formatLog } from '../electron/claw/diagnostics'
import { pretty, sensitive } from '../electron/claw/fields'
import {
  allowGuardInPolicy,
  disableNetworkApisHash,
  externalDownload,
  hardenFrameHtml,
  isolatedHeaders,
  validExternalUrl,
} from '../electron/claw/isolation'
import { createViewerFilter, stripExtendedClipboard, viewerPacket } from '../electron/claw/liveDesktop'
import { publicPortalURL } from '../electron/claw/portals'
import { gitRemote } from '../electron/claw/projects'
import { searchCredentialPath } from '../electron/claw/providers'
import { quoteUpload } from '../electron/claw/terminal'
import type { WidgetView } from '../electron/claw/widget'
import { validWorktreeRef } from '../electron/claw/worktrees'
import { clawSection } from '../electron/clawSections'
import { OpenClawSignIn } from '../electron/openClawAccount'
import {
  createOpenClawCredentials,
  isOpenClawCredentials,
  OpenClawTransport,
} from '../electron/openClawTransport'
import { workbench } from './support/claw-tools'

const clawDir = join(import.meta.dirname, '..', 'electron', 'claw')

test('1. liveDesktop stateful RFB filter blocks handshake desync, post-handshake replays, ExtendedClipboard action bits, and bad Fence packets', () => {
  // RFB 3.8 full valid handshake + running packets
  const v38 = createViewerFilter()
  assert.equal(v38.state(), 'version')
  // Reject SetPixelFormat / ClientInit / KeyEvent before version
  assert.equal(v38.accept(Buffer.alloc(20)), false)
  assert.equal(v38.accept(Buffer.from([1])), false)
  assert.equal(v38.accept(Buffer.from([4, 1, 0, 0, 0, 0, 0, 65])), false)
  assert.equal(v38.state(), 'version')

  assert.equal(v38.accept(Buffer.from('RFB 003.008\n')), true)
  assert.equal(v38.state(), 'security')
  // Reject SetPixelFormat during security state
  assert.equal(v38.accept(Buffer.alloc(20)), false)
  assert.equal(v38.accept(Buffer.from([0])), false)
  assert.equal(v38.accept(Buffer.from([1])), true)
  assert.equal(v38.state(), 'clientInit')

  // Reject 20-byte SetPixelFormat in clientInit (would desync RFB byte stream!)
  const desync = Buffer.alloc(20)
  desync[0] = 0
  desync[1] = 4 // smuggled KeyEvent byte
  assert.equal(v38.accept(desync), false)
  assert.equal(v38.state(), 'clientInit')
  assert.equal(v38.accept(Buffer.from([0])), false)
  assert.equal(v38.accept(Buffer.from([1])), true)
  assert.equal(v38.state(), 'running')

  // Disallow case 82 and 1-byte 0x01 once running
  assert.equal(v38.accept(Buffer.from('RFB 003.008\n')), false)
  assert.equal(v38.accept(Buffer.from([1])), false)

  // Allow valid running-state messages
  assert.equal(v38.accept(Buffer.alloc(20)), true) // SetPixelFormat with zero padding
  assert.equal(v38.accept(Buffer.from([2, 0, 0, 1, 0, 0, 0, 1])), true) // SetEncodings
  assert.equal(v38.accept(Buffer.from([3, 1, 0, 0, 0, 0, 0, 10, 0, 10])), true) // FramebufferUpdateRequest
  assert.equal(v38.accept(Buffer.from([150, 1, 0, 0, 0, 0, 0, 10, 0, 10])), true) // EnableContinuousUpdates
  // ExtendedClipboard caps ONLY (flags = 0x01000001 -> flags >>> 8 === 0x010000)
  assert.equal(
    v38.accept(Buffer.from([6, 0, 0, 0, 0xff, 0xff, 0xff, 0xf8, 0x01, 0, 0, 0x01, 0, 0, 0, 0])),
    true,
  )
  // Valid Fence (case 248): padding 0, len <= 64
  assert.equal(v38.accept(Buffer.from([248, 0, 0, 0, 0, 0, 0, 1, 3, 1, 2, 3])), true)

  // Reject ExtendedClipboard with Request/Peek/Notify/Provide or reserved bits combined with caps
  for (const byte8 of [0x1f, 0x03, 0x05, 0x09, 0x11, 0x81, 0x00, 0x10]) {
    assert.equal(
      v38.accept(Buffer.from([6, 0, 0, 0, 0xff, 0xff, 0xff, 0xf8, byte8, 0, 0, 0x01, 0, 0, 0, 0])),
      false,
      `expected ExtendedClipboard flags high byte 0x${byte8.toString(16)} rejected`,
    )
  }
  // Reject non-zero reserved bits 8..23
  assert.equal(
    v38.accept(Buffer.from([6, 0, 0, 0, 0xff, 0xff, 0xff, 0xf8, 0x01, 0, 1, 0x01, 0, 0, 0, 0])),
    false,
  )

  // Reject Fence with len > 64 or non-zero padding bytes
  assert.equal(
    v38.accept(Buffer.concat([Buffer.from([248, 0, 0, 0, 0, 0, 0, 0, 65]), Buffer.alloc(65)])),
    false,
  )
  assert.equal(v38.accept(Buffer.from([248, 1, 0, 0, 0, 0, 0, 0, 0])), false)
  assert.equal(v38.accept(Buffer.from([248, 0, 1, 0, 0, 0, 0, 0, 0])), false)
  assert.equal(v38.accept(Buffer.from([248, 0, 0, 1, 0, 0, 0, 0, 0])), false)

  // RFB 3.3 skips security type selection
  const v33 = createViewerFilter()
  assert.equal(v33.accept(Buffer.from('RFB 003.003\n')), true)
  assert.equal(v33.state(), 'clientInit')
  assert.equal(v33.accept(Buffer.from([1])), true)
  assert.equal(v33.state(), 'running')

  // Stateless viewerPacket only accepts running-state packets
  assert.equal(viewerPacket(Buffer.from('RFB 003.008\n')), false)
  assert.equal(viewerPacket(Buffer.from([1])), false)

  // stripExtendedClipboard removes 0xc0a1e5ce while keeping all other encodings
  const encs = Buffer.alloc(4 + 3 * 4)
  encs[0] = 2
  encs.writeUInt16BE(3, 2)
  encs.writeUInt32BE(0x00000001, 4)
  encs.writeUInt32BE(0xc0a1e5ce, 8)
  encs.writeUInt32BE(0x00000007, 12)
  const stripped = stripExtendedClipboard(encs)
  assert.equal(stripped.readUInt16BE(2), 2)
  assert.equal(stripped.readUInt32BE(4), 1)
  assert.equal(stripped.readUInt32BE(8), 7)
})

test('2 & 4. externalDownload enforces DNS public-IP check, IP pinning, no redirects, 32MB cap, and frame isolation headers/scripts', async () => {
  // Reject every private/loopback/metadata/mixed DNS answer without making any network request
  let requests = 0
  const spyRequest = () => {
    requests++
    throw Error('should not connect')
  }
  for (const answers of [
    [{ address: '127.0.0.1', family: 4 }],
    [{ address: '169.254.169.254', family: 4 }],
    [{ address: '10.0.0.5', family: 4 }],
    [{ address: '100.64.0.1', family: 4 }],
    [{ address: '172.16.0.1', family: 4 }],
    [{ address: '192.168.1.1', family: 4 }],
    [{ address: '::1', family: 6 }],
    [{ address: 'fc00::1', family: 6 }],
    [
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ],
    [],
  ]) {
    await assert.rejects(
      externalDownload(new URL('https://files.example.com/item.bin'), new AbortController().signal, 1024, {
        lookup: async () => answers,
        request: spyRequest,
      }),
      /Private/,
    )
  }
  assert.equal(requests, 0)

  // Reject non-https or credentialed URLs
  await assert.rejects(
    externalDownload(new URL('http://files.example.com/item.bin'), new AbortController().signal, 1024, {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      request: spyRequest,
    }),
  )
  await assert.rejects(
    externalDownload(new URL('https://u:p@files.example.com/item.bin'), new AbortController().signal, 1024, {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      request: spyRequest,
    }),
  )

  // Public IP: verifies pinned IP, servername, Host header, no redirects, and size cap
  let seenOptions: RequestOptions | undefined
  const fakeReq = (
    statusCode: number,
    headers: Record<string, string>,
    chunks: Buffer[],
  ) =>
    ((options: RequestOptions, cb: (res: IncomingMessage) => void) => {
      seenOptions = options
      const req = Object.assign(new EventEmitter(), {
        end() {
          queueMicrotask(() => {
            const res = Object.assign(new EventEmitter(), {
              statusCode,
              headers,
              destroy() {
                res.emit('close')
              },
            }) as unknown as IncomingMessage
            cb(res)
            for (const c of chunks) res.emit('data', c)
            res.emit('end')
          })
        },
      })
      return req as unknown as ClientRequest
    })

  const okData = await externalDownload(
    new URL('https://files.example.com/dl/doc.pdf?a=1'),
    new AbortController().signal,
    1024,
    {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      request: fakeReq(200, { 'content-length': '5' }, [Buffer.from('he'), Buffer.from('llo')]),
    },
  )
  assert.equal(okData.toString(), 'hello')
  assert.equal(seenOptions?.hostname, '93.184.216.34')
  assert.equal(seenOptions?.servername, 'files.example.com')
  assert.equal(seenOptions?.agent, false)
  assert.equal((seenOptions?.headers as Record<string, string>)?.Host, 'files.example.com')
  assert.equal(seenOptions?.path, '/dl/doc.pdf?a=1')

  // Rejects 302 redirect
  await assert.rejects(
    externalDownload(new URL('https://files.example.com/redir'), new AbortController().signal, 1024, {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      request: fakeReq(302, { location: 'https://127.0.0.1/secret' }, []),
    }),
    /status/,
  )

  // Rejects streaming response exceeding byte limit
  await assert.rejects(
    externalDownload(new URL('https://files.example.com/big'), new AbortController().signal, 10, {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      request: fakeReq(200, {}, [Buffer.alloc(6), Buffer.alloc(6)]),
    }),
    /size limit/,
  )

  // Honors aborted signal
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(
    externalDownload(new URL('https://files.example.com/aborted'), ac.signal, 1024, {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      request: spyRequest,
    }),
  )

  // Isolation headers & frame HTML hardening
  const headers = isolatedHeaders("default-src 'none'")
  assert.equal(headers['X-DNS-Prefetch-Control'], 'off')
  assert.equal(headers['X-Content-Type-Options'], 'nosniff')
  assert.match(headers['Permissions-Policy'], /camera=\(\)/)
  assert.match(headers['Permissions-Policy'], /microphone=\(\)/)

  const hardened = hardenFrameHtml('<!doctype html><html><body>Hi</body></html>')
  assert.ok(hardened.startsWith('<!doctype html><script>'))
  assert.match(hardened, /RTCPeerConnection/)
  assert.match(hardened, /webkitRTCPeerConnection/)
  assert.match(hardened, /WebTransport/)

  // allowGuardInPolicy authorizes exact guard SHA-256 across hash-only, script-src-elem, default-src, and multi-policy CSPs
  assert.equal(
    allowGuardInPolicy("script-src 'sha256-widgetHash123='"),
    `script-src 'sha256-widgetHash123=' ${disableNetworkApisHash}`,
  )
  assert.equal(
    allowGuardInPolicy("script-src-elem 'nonce-abc123'"),
    `script-src-elem 'nonce-abc123' ${disableNetworkApisHash}`,
  )
  assert.equal(
    allowGuardInPolicy("script-src 'nonce-a' 'nonce-b', script-src 'nonce-b'"),
    `script-src 'nonce-a' 'nonce-b' ${disableNetworkApisHash}, script-src 'nonce-b' ${disableNetworkApisHash}`,
  )
  assert.equal(
    allowGuardInPolicy("default-src 'none'; img-src data:"),
    `default-src 'none'; img-src data:; script-src-elem ${disableNetworkApisHash}`,
  )
  assert.equal(
    allowGuardInPolicy("script-src 'none'"),
    `script-src ${disableNetworkApisHash}`,
  )
  // Does not add a hash (which would disable 'unsafe-inline') when 'unsafe-inline' is already active
  assert.equal(allowGuardInPolicy("script-src 'unsafe-inline'"), "script-src 'unsafe-inline'")
  // Adds guard hash when 'nonce-...' overrides 'unsafe-inline'
  assert.equal(
    allowGuardInPolicy("script-src 'unsafe-inline' 'nonce-xyz'"),
    `script-src 'unsafe-inline' 'nonce-xyz' ${disableNetworkApisHash}`,
  )

  // Verify windows.ts and widgetWindow.ts wire WebRTC policy, allowGuardInPolicy & will-frame-navigate
  const windowsSrc = readFileSync(join(clawDir, 'windows.ts'), 'utf8')
  const widgetWindowSrc = readFileSync(join(clawDir, 'widgetWindow.ts'), 'utf8')
  assert.match(windowsSrc, /setWebRTCIPHandlingPolicy\('disable_non_proxied_udp'\)/)
  assert.match(windowsSrc, /will-frame-navigate/)
  assert.match(windowsSrc, /externalDownload\(/)
  assert.match(widgetWindowSrc, /setWebRTCIPHandlingPolicy\('disable_non_proxied_udp'\)/)
  assert.match(widgetWindowSrc, /hardenFrameHtml\(/)
  assert.match(widgetWindowSrc, /allowGuardInPolicy\(/)
  assert.match(widgetWindowSrc, /worker-src 'none'/)
})

test('3. widget action.run rejects scrubbed/redacted/oversized/deep/prototype-key params to prevent confirmation spoofing', async () => {
  let view!: WidgetView
  const sessionKey = 'agent:main:orders'
  const widget = {
    name: 'orders',
    instanceId: 'x1',
    revision: 2,
    grantState: 'granted',
    frameUrl: '/widget',
    viewTicket: 'gateway-private-ticket',
  }
  const a = workbench(
    {
      'sessions.list': () => ({ sessions: [{ key: sessionKey, title: 'Orders' }] }),
      'board.get': () => ({ sessionKey, revision: 3, tabs: [{ tabId: 'ink', title: 'Ink' }], widgets: [widget] }),
      'board.action': () => ({ ok: true }),
    },
    {
      gateway: () => 'wss://gateway.test',
      widget: async (input) => {
        view = input
      },
    },
  )
  const page = await a.visit(await a.open('dashboards'), 'Open dashboard')
  await a.apply(page, 'Open widget')

  const confirmed: string[] = []
  const approve = async (_title: string, detail: string) => {
    confirmed.push(detail)
  }

  // Legitimate clean action succeeds and shows exact JSON
  await view.invoke('action.run', { action: 'print', params: { copies: 2, paper: 'matte' } }, approve)
  assert.equal(confirmed.length, 1)
  assert.equal(confirmed[0], JSON.stringify({ params: { copies: 2, paper: 'matte' } }, null, 2))

  // Sensitive keys that pretty() would redact must be rejected (cannot hide args/env/headers/token)
  for (const params of [
    { args: ['--force', 'delete'] },
    { env: { PATH: '/evil' } },
    { headers: { Authorization: 'Bearer fake' } },
    { token: 'opaque-secret' },
    { deviceTokens: ['opaque-1'] },
    { note: 'https://example.com/?openclaw_portal=hidden-secret' },
  ]) {
    await assert.rejects(view.invoke('action.run', { action: 'run', params }, approve), /gateway/)
  }

  // Prototype-polluting keys rejected recursively
  const protoPayload = JSON.parse('{"nested":{"__proto__":{"admin":true}}}')
  await assert.rejects(view.invoke('action.run', { action: 'run', params: protoPayload }, approve), /gateway/)
  await assert.rejects(
    view.invoke('action.run', { action: 'run', params: { nested: { constructor: 'bad' } } }, approve),
    /gateway/,
  )

  // Deep nesting > 18 rejected
  let deep: Record<string, unknown> = { leaf: 1 }
  for (let i = 0; i < 20; i++) deep = { next: deep }
  await assert.rejects(view.invoke('action.run', { action: 'run', params: deep }, approve), /gateway/)

  // Oversized > 8000 bytes rejected even if values would otherwise shrink under redaction
  await assert.rejects(
    view.invoke('action.run', { action: 'run', params: { text: 'a'.repeat(8100) } }, approve),
    /gateway/,
  )
  assert.equal(a.sent('board.action').length, 1)
})

test('5. gitRemote and worktrees reject option/opaque-host/IP injection and unsafe refs', async () => {
  // Valid Git remotes
  for (const ok of [
    'https://git.example.org/org/repo.git',
    'ssh://git@git.example.org/org/repo.git',
    'ssh://git@git.example.org:2222/team/sub/repo.git',
    'git@git.example.org:org/repo.git',
  ]) {
    assert.equal(gitRemote(ok), ok)
  }

  // Malicious Git remotes
  for (const bad of [
    'ssh://git@-oProxyCommand=id/repo',
    'ssh://git@--upload-pack=id/repo',
    'git@-oProxyCommand=id:org/repo',
    'git@-bad.example.com:org/repo',
    'https://-bad.example.com/org/repo',
    'ssh://git@host=evil.com/org/repo',
    'https://169.254.169.254/org/repo',
    'ssh://git@127.0.0.1/org/repo',
    'git@127.0.0.1:org/repo',
    'https://[::1]/org/repo',
    'https://0177.0.0.1/org/repo',
    'https://localhost/org/repo',
    'ssh://git@git.example.org/--upload-pack=id',
    'git@git.example.org:-evil/repo',
    'https://git.example.org/org/../secret',
    'https://git.example.org/org/./repo',
    'https://git.example.org/org//repo',
    'https://git.example.org/org/repo/',
    'git@git.example.org:/org/repo',
    'git@git.example.org:org/../repo',
    'ssh:git.example.org/org/repo',
    'https://user:pass@git.example.org/org/repo',
  ]) {
    assert.throws(() => gitRemote(bad), /Git address/, `expected gitRemote(${bad}) to throw`)
  }

  // Worktree name / baseRef validation
  assert.equal(validWorktreeRef('feat/layout', 'name'), 'feat/layout')
  assert.equal(validWorktreeRef('origin/main', 'base reference'), 'origin/main')
  for (const bad of ['-b', '--orphan', 'a..b', '../escape', 'bad ref', 'bad\nref', 'a//b', '/abs', 'trail/']) {
    assert.throws(() => validWorktreeRef(bad, 'base reference'), /valid/, `expected ${bad} rejected`)
  }

  const a = workbench({
    'worktrees.list': () => ({ worktrees: [] }),
    'projects.list': () => ({ projects: [{ id: 'p', path: '/Docs' }] }),
    'worktrees.branches': () => ({ branches: [{ name: 'main' }] }),
    'worktrees.create': () => ({}),
  })
  const view = await a.visit(await a.open('worktrees'), 'Choose repository')
  await assert.rejects(a.review(view, 'Create worktree', { name: '--force' }), /valid/)
  await assert.rejects(a.review(view, 'Create worktree', { baseRef: '-oProxyCommand=id' }), /valid/)
  await assert.rejects(a.review(view, 'Create worktree', { baseRef: 'main..evil' }), /valid/)
  await assert.rejects(a.review(view, 'Create worktree', { name: 'space name' }), /valid/)
})

test('6. sensitive() redacts plural credential *Tokens while preserving LLM token counts, and clawSections scrubs logs and URL secrets', async () => {
  for (const key of [
    'tokens',
    'deviceTokens',
    'accessTokens',
    'refreshTokens',
    'authTokens',
    'sessionTokens',
    'botTokens',
    'apiTokens',
    'oauthTokens',
    'bootstrapTokens',
    'gatewayTokens',
    'API_TOKENS',
  ]) {
    assert.equal(sensitive(key), true, `expected sensitive(${key}) === true`)
  }

  for (const key of [
    'maxTokens',
    'totalTokens',
    'contextTokens',
    'inputTokens',
    'outputTokens',
    'cachedTokens',
    'promptTokens',
    'completionTokens',
    'reasoningTokens',
    'maxOutputTokens',
    'maxCompletionTokens',
    'cacheReadTokens',
    'cacheWriteTokens',
    'totalInputTokens',
    'input_tokens',
    'output_tokens',
  ]) {
    assert.equal(sensitive(key), false, `expected sensitive(${key}) === false`)
  }

  const scrubbed = pretty({
    deviceTokens: ['secret-device-1'],
    accessTokens: { primary: 'secret-access-2' },
    maxOutputTokens: 4096,
    reasoningTokens: 512,
  })
  assert.doesNotMatch(scrubbed, /secret-device-1|secret-access-2/)
  assert.match(scrubbed, /4096/)
  assert.match(scrubbed, /512/)

  // clawSections logs uses formatLog + safe (scrubs JSON sensitive keys & URL query params)
  const logLines = [
    JSON.stringify({
      level: 'info',
      message: 'Fetched https://studio.example/p?openclaw_portal=sec1&x-amz-signature=sec2&ticket=sec3',
      headers: { Authorization: 'Bearer sec4' },
      viewTicket: 'sec5',
      deviceTokens: ['sec6'],
    }),
    'plain https://studio.example/x?bt=sec7&sig=sec8',
  ]
  const items = await clawSection(async () => ({ lines: logLines }), { profile: 'studio', section: 'logs' })
  const joined = JSON.stringify(items)
  for (const leaked of ['sec1', 'sec2', 'sec3', 'sec4', 'sec5', 'sec6', 'sec7', 'sec8']) {
    assert.ok(!joined.includes(leaked), `unexpected leak of ${leaked} in logs`)
  }
  assert.match(joined, /openclaw_portal=\[redacted\]/)
  assert.match(formatLog('{"setupCode":"secret-code","headers":{"a":"b"}}'), /\[redacted\]/)
  assert.doesNotMatch(formatLog('{"setupCode":"secret-code","headers":{"a":"b"}}'), /secret-code/)

  // clawSections dreams & files also scrub URL query secrets
  const dream = await clawSection(
    async () => ({ content: 'Link https://studio.example/?openclaw_portal=secret-portal-9' }),
    { profile: 'studio', section: 'dreams' },
  )
  assert.doesNotMatch(JSON.stringify(dream), /secret-portal-9/)
})

test('7. host.open sink validation, loopback-only http publicPortalURL, portal origin parity + host display, and cross-origin controlUi confirmation', async () => {
  // Sink validation for host.open
  assert.equal(validExternalUrl('https://studio.example.com/ui'), 'https://studio.example.com/ui')
  assert.equal(validExternalUrl('http://127.0.0.1:18789/ui'), 'http://127.0.0.1:18789/ui')
  assert.equal(validExternalUrl('http://[::1]:18789/ui'), 'http://[::1]:18789/ui')
  assert.equal(validExternalUrl('http://localhost:3000/'), 'http://localhost:3000/')
  for (const bad of [
    'http://remote.example.com/ui',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,hi',
    'ssh://studio.example.com',
    'https://user:pass@studio.example.com/',
    'https://studio.example.com/\nfoo',
  ]) {
    assert.throws(() => validExternalUrl(bad), /cannot be opened/, `expected ${bad} rejected`)
  }

  // publicPortalURL restricts http: to loopback (matching resolvePortal)
  assert.equal(publicPortalURL({ url: 'http://remote.example.com/p' }), undefined)
  assert.equal(publicPortalURL({ url: 'http://remote.example.com/p' }, 'wss://studio.example.com'), undefined)
  assert.equal(publicPortalURL({ url: 'http://127.0.0.1:8080/p' }, 'wss://studio.example.com'), undefined)
  assert.equal(
    publicPortalURL({ url: 'http://127.0.0.1:8080/p?openclaw_portal=tok' }, 'ws://127.0.0.1:18789'),
    'http://127.0.0.1:8080/p',
  )

  // Portal review shows authenticated.host and rejects Preview portal when publicUrl and url origins differ
  const mismatched = {
    id: 'p1',
    port: 8888,
    title: 'Design',
    publicUrl: 'https://public.example.com/app',
    url: 'https://other.example.com/app?openclaw_portal=secret-tok',
    tokenQuery: 'secret-tok',
  }
  const matched = {
    id: 'p2',
    port: 8889,
    title: 'Gallery',
    publicUrl: 'https://portal.example.com/gallery',
    url: 'https://portal.example.com/gallery?openclaw_portal=secret-tok-2',
    tokenQuery: 'secret-tok-2',
  }
  const a = workbench(
    { 'portal.list': () => ({ portals: [mismatched, matched] }) },
    {
      gateway: () => 'wss://studio.example.com',
      view: async () => {},
    },
  )
  const page = await a.open('portals')
  const previewActions = a.actions(page).filter((act) => act.label === 'Preview portal')
  assert.equal(previewActions.length, 1, 'mismatched publicUrl/url origin must not offer Preview portal')
  const rev = await a.review(page, 'Preview portal')
  assert.match(rev.explanation, /portal\.example\.com/)
  assert.doesNotMatch(rev.explanation, /secret-tok/)

  // Cross-origin controlUi requires confirmation before calling host.open
  const confirms: { url: string; host: string }[] = []
  let allowExternal = false
  const { clawService } = await import('../electron/claw')
  const makeCross = (confirmExternal?: (url: string, host: string) => Promise<boolean>) => {
    const opens: string[] = []
    const service = clawService(
      () => ({
        epoch: 'e1',
        controlUi: 'https://control.other.example/ui?token=drop',
        valid: () => true,
        supports: () => true,
        allows: () => true,
        request: async () => ({}),
      }),
      {
        gateway: () => 'wss://studio.example.com/claw',
        approve: async () => {},
        open: async (url) => {
          opens.push(url)
        },
        confirmExternal,
      },
      () => true,
    )
    return { service, opens }
  }

  // Fails closed if confirmExternal not wired
  const noConfirm = makeCross(undefined)
  await assert.rejects(noConfirm.service.run({ profile: 'main', action: 'controlUi' }), /Confirm/)
  assert.deepEqual(noConfirm.opens, [])

  // Cancelled cross-origin does not open
  allowExternal = false
  const declined = makeCross(async (url, host) => {
    confirms.push({ url, host })
    return allowExternal
  })
  await declined.service.run({ profile: 'main', action: 'controlUi' })
  assert.deepEqual(confirms, [{ url: 'https://control.other.example/ui', host: 'control.other.example' }])
  assert.deepEqual(declined.opens, [])

  // Approved cross-origin opens
  allowExternal = true
  await declined.service.run({ profile: 'main', action: 'controlUi' })
  assert.deepEqual(declined.opens, ['https://control.other.example/ui'])
})

test('8. quoteUpload requires recognized shell (or strict safe absolute path when empty) and rejects leading-dash paths', () => {
  // Empty shell allows only strictly safe absolute paths
  assert.equal(quoteUpload('/tmp/report_1.txt', ''), '/tmp/report_1.txt')
  for (const bad of ['/tmp/a&calc', '/tmp/with space', '/tmp/a;id', 'relative.txt', "/tmp/a'b"]) {
    assert.throws(() => quoteUpload(bad, ''), /safely/, `expected empty-shell rejection for ${bad}`)
  }

  // Leading-dash paths rejected across all shells
  for (const shell of ['bash', 'zsh', 'fish', 'pwsh.exe', 'cmd.exe', '']) {
    assert.throws(() => quoteUpload('-rf', shell), /safely/)
    assert.throws(() => quoteUpload('--exec=id', shell), /safely/)
  }

  // Unrecognized non-empty shell still rejected even for clean absolute path
  assert.throws(() => quoteUpload('/tmp/report.txt', 'custom-shell'), /safely/)
})

test('9. providers credentialPath allowlist, sensitive config.patch Touch ID gating, and memory/dreaming wrongAgent checks', async () => {
  // credentialPath prefix allowlist
  assert.deepEqual(searchCredentialPath('tools.web.search.brave.apiKey'), [
    'tools',
    'web',
    'search',
    'brave',
    'apiKey',
  ])
  assert.deepEqual(searchCredentialPath('plugins.entries.search.config.apiKey'), [
    'plugins',
    'entries',
    'search',
    'config',
    'apiKey',
  ])
  for (const bad of [
    'gateway.auth.token',
    'desktop.host.enabled',
    'tools.exec.node',
    'tools.web.search',
    'plugins.entries.evil',
    'tools.web.search.__proto__.polluted',
    '',
  ]) {
    assert.equal(searchCredentialPath(bad), undefined, `expected ${bad} rejected`)
  }

  const searchBench = workbench({
    'config.get': () => ({ hash: 'h1', sourceConfig: {} }),
    'config.patch': () => ({ ok: true }),
    'webSearch.status': () => ({
      providers: [
        { id: 'bad', label: 'Bad', credentialPath: 'gateway.auth.token' },
        { id: 'good', label: 'Good', credentialPath: 'tools.web.search.good.apiKey' },
      ],
    }),
  })
  const searchPanel = await searchBench.open('search')
  assert.equal(searchBench.actions(searchPanel).filter((x) => x.label === 'Set search key').length, 1)

  // config.ts:patch enforces sensitive: true (Touch ID) on sensitive config prefixes (including configEditor & schemaForm)
  assert.equal(isSensitiveConfigPatch({ desktop: { host: { enabled: true } } }), true)
  assert.equal(isSensitiveConfigPatch({ mcp: { servers: { s1: { command: '/bin/sh' } } } }), true)
  assert.equal(isSensitiveConfigPatch({ cloudWorkers: { profiles: { p1: { settings: { setup: 'sh' } } } } }), true)
  assert.equal(isSensitiveConfigPatch({ tools: { exec: { node: 'n1' } } }), true)
  assert.equal(isSensitiveConfigPatch({ gateway: { controlUi: { experimental: { customPlugins: true } } } }), true)
  // Array-nested objects containing sensitive keys (`sandbox`, `elevated`, `exec`, `command`)
  assert.equal(
    isSensitiveConfigPatch({ agents: { list: [{ id: 'main', sandbox: { mode: 'off' } }] } }),
    true,
  )
  assert.equal(
    isSensitiveConfigPatch({ agents: { list: [{ id: 'main', elevated: true }] } }),
    true,
  )
  assert.equal(
    isSensitiveConfigPatch({ agents: { list: [{ id: 'main', exec: { host: 'gateway' }, command: '/bin/sh' }] } }),
    true,
  )
  // Deeply nested structures (> 32) fail closed
  let tooDeep: Record<string, unknown> = { ok: true }
  for (let i = 0; i < 35; i++) tooDeep = { nested: tooDeep }
  assert.equal(isSensitiveConfigPatch(tooDeep), true)
  assert.equal(isSensitiveConfigPatch({ tools: { display: false } }), false)
  assert.equal(isSensitiveConfigPatch({ agents: { defaults: { model: { fallbacks: ['a/b'] } } } }), false)
  assert.equal(isSensitiveConfigPatch({ plugins: { entries: { quill: { config: { dreaming: { enabled: false } } } } } }), false)

  const cfgBench = workbench({
    'config.get': () => ({
      hash: 'h1',
      sourceConfig: {
        tools: { display: true, exec: { node: 'a' } },
      },
    }),
    'config.patch': () => ({ ok: true }),
    'config.schema': () => ({
      schema: {
        properties: {
          tools: {
            properties: {
              display: { type: 'boolean' },
              exec: { properties: { node: { type: 'string' } } },
            },
          },
        },
      },
    }),
  })
  const cfgPage = await cfgBench.open('configuration')
  const benignReview = await cfgBench.review(cfgPage, 'Set a field', { path: 'tools.display', value: 'false' })
  assert.equal(benignReview.sensitive, false)
  await cfgBench.confirm(cfgPage, benignReview.token)
  assert.equal(cfgBench.state.approvals, 0)

  const cfgPage2 = await cfgBench.open('configuration')
  const sensitiveReview = await cfgBench.review(cfgPage2, 'Set a field', {
    path: 'desktop.host.enabled',
    value: 'true',
  })
  assert.equal(sensitiveReview.sensitive, true)
  await cfgBench.confirm(cfgPage2, sensitiveReview.token)
  assert.equal(cfgBench.state.approvals, 1)

  // Array-nested sensitive field via Set a field also requires Touch ID
  const cfgPage3 = await cfgBench.open('configuration')
  const arrayReview = await cfgBench.review(cfgPage3, 'Set a field', {
    path: 'agents.list',
    value: JSON.stringify([{ id: 'main', sandbox: { mode: 'off' }, exec: { host: 'gateway' } }]),
  })
  assert.equal(arrayReview.sensitive, true)
  await cfgBench.confirm(cfgPage3, arrayReview.token)
  assert.equal(cfgBench.state.approvals, 2)

  // Schema form editing tools.exec.node also requires Touch ID
  const formTools = await cfgBench.visit(
    await cfgBench.visit(await cfgBench.open('configuration'), 'Settings form'),
    'Open tools',
  )
  const formExec = await cfgBench.visit(formTools, 'Open exec')
  const schemaReview = await cfgBench.review(formExec, 'Change node', { value: 'other' })
  assert.equal(schemaReview.sensitive, true)
  await cfgBench.confirm(formExec, schemaReview.token)
  assert.equal(cfgBench.state.approvals, 3)

  // memory.ts & dreaming.ts reject mismatched agentId and filter foreign items
  for (const badAgent of ['other', '', null]) {
    const mem = workbench({
      'memory.search': () => ({ agentId: badAgent, results: [{ path: 'memory/a.md', snippet: 'secret' }] }),
    })
    await assert.rejects(
      mem.visit(await mem.open('memorySettings'), 'Search memory', { query: 'test', source: 'all' }),
      /changed/,
    )

    const dr = workbench({
      'doctor.memory.dreamDiary': () => ({ agentId: badAgent, content: 'foreign-diary-secret' }),
    })
    const drPage = await dr.open('dreaming')
    assert.doesNotMatch(JSON.stringify(drPage), /foreign-diary-secret/)
    assert.match(JSON.stringify(drPage), /changed/)
  }

  // Foreign-agent hits are dropped while same-agent hits remain
  const mixedMem = workbench({
    'memory.search': () => ({
      results: [
        { path: 'memory/mine.md', snippet: 'mine-ok', agentId: 'main' },
        { path: 'memory/foreign.md', snippet: 'foreign-leak', agentId: 'other' },
        { path: 'memory/empty.md', snippet: 'empty-leak', agentId: '' },
      ],
    }),
  })
  const memResults = await mixedMem.visit(await mixedMem.open('memorySettings'), 'Search memory', {
    query: 'ok',
    source: 'all',
  })
  const memJson = JSON.stringify(memResults)
  assert.match(memJson, /mine-ok/)
  assert.doesNotMatch(memJson, /foreign-leak|empty-leak/)
})

test('10. OpenClawSignIn binds confirmed() to canonical address + tlsFingerprint with 15-min TTL, and OpenClawTransport rejects stale challenges and pipes in non-password tokens', async (t) => {
  // OpenClawSignIn confirmed() canonicalization, tlsFingerprint binding, and 15-min TTL
  let now = 1_700_000_000_000
  const signIn = new OpenClawSignIn(() => now)
  const pinA = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99'
  const pinB = '11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00'
  const login = {
    address: 'https://studio.example:443/',
    method: 'token' as const,
    secret: 'fictional-token',
    name: 'Studio',
    tlsFingerprint: pinA,
  }
  assert.equal(signIn.confirmed(login).already, false)
  signIn.confirmed(login).keep()

  // Same canonical address + normalized lowercase/no-colon fingerprint matches
  assert.equal(
    signIn.confirmed({
      ...login,
      address: 'wss://studio.example/',
      tlsFingerprint: pinA.toLowerCase().replaceAll(':', ''),
    }).already,
    true,
  )

  // Swapping or removing tlsFingerprint invalidates cached approval
  assert.equal(signIn.confirmed({ ...login, tlsFingerprint: pinB }).already, false)
  assert.equal(signIn.confirmed({ ...login, tlsFingerprint: undefined }).already, false)

  // Expires after 15 minutes
  now += 15 * 60 * 1000
  assert.equal(signIn.confirmed(login).already, false)

  // Pending device key also expires after 15 minutes on connect retry
  const pairingServer = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(pairingServer, 'listening')
  t.after(async () => {
    for (const ws of pairingServer.clients) ws.terminate()
    await new Promise<void>((resolve) => pairingServer.close(() => resolve()))
  })
  const pairingAddr = pairingServer.address()
  assert.ok(pairingAddr && typeof pairingAddr === 'object')
  const seenDeviceIds: string[] = []
  pairingServer.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        type: 'event',
        event: 'connect.challenge',
        payload: { nonce: 'fictional-pair-nonce', ts: Date.now() },
      }),
    )
    ws.on('message', (raw) => {
      const { id, method, params } = JSON.parse(raw.toString())
      if (method === 'connect') {
        seenDeviceIds.push(params.device.id)
        ws.send(JSON.stringify({ type: 'res', id, ok: false, error: { code: 'NOT_PAIRED' } }))
      }
    })
  })
  const fakeAccounts = { prepareSignIn() {} } as unknown as import('../electron/accounts').GatewayAccounts
  const pairInput = {
    address: 'ws://127.0.0.1:' + pairingAddr.port,
    method: 'token' as const,
    secret: 'fictional-token',
    name: 'Studio',
  }
  await assert.rejects(signIn.connect(fakeAccounts, pairInput, AbortSignal.timeout(5000)), {
    code: 'PAIRING_REQUIRED',
  })
  // Immediate retry reuses pending key
  await assert.rejects(signIn.connect(fakeAccounts, pairInput, AbortSignal.timeout(5000)), {
    code: 'PAIRING_REQUIRED',
  })
  assert.equal(seenDeviceIds[0], seenDeviceIds[1])
  // After 15 minutes, pending key expires and a fresh device key is generated
  now += 15 * 60 * 1000
  await assert.rejects(signIn.connect(fakeAccounts, pairInput, AbortSignal.timeout(5000)), {
    code: 'PAIRING_REQUIRED',
  })
  assert.notEqual(seenDeviceIds[2], seenDeviceIds[1])

  // OpenClawTransport rejects `|` in token / bootstrapToken / deviceToken, but allows `|` in password
  assert.throws(() => createOpenClawCredentials({ token: 'bad|token' }), { code: 'INVALID_CREDENTIALS' })
  assert.throws(() => createOpenClawCredentials({ bootstrapToken: 'bad|boot' }), { code: 'INVALID_CREDENTIALS' })
  const baseCreds = createOpenClawCredentials({ password: 'good|password' })
  assert.equal(isOpenClawCredentials(baseCreds), true)
  assert.equal(isOpenClawCredentials({ privateKey: baseCreds.privateKey, deviceToken: 'bad|device' }), false)

  // OpenClawTransport rejects stale connect.challenge timestamps (> 5 min old)
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  t.after(async () => {
    for (const ws of server.clients) ws.terminate()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  let challengeTs = Date.now() - 301_000
  server.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        type: 'event',
        event: 'connect.challenge',
        payload: { nonce: 'fictional-nonce', ts: challengeTs },
      }),
    )
  })
  const client1 = new OpenClawTransport(
    'ws://127.0.0.1:' + addr.port,
    createOpenClawCredentials({ token: 'fictional-token' }),
  )
  await assert.rejects(client1.connect(), { code: 'BAD_CHALLENGE' })

  challengeTs = 0
  const client2 = new OpenClawTransport(
    'ws://127.0.0.1:' + addr.port,
    createOpenClawCredentials({ token: 'fictional-token' }),
  )
  await assert.rejects(client2.connect(), { code: 'BAD_CHALLENGE' })
})
