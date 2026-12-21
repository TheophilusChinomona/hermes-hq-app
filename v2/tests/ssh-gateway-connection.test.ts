import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { brotliCompressSync } from 'node:zlib'
import SSH, { type Connection } from 'ssh2'
import { WebSocketServer } from 'ws'
import { classifyForwardError, pageToken, SSHGateway } from '../electron/sshGateway'
import {
  availableKeys,
  candidateAgentSockets,
  checkedSSHKey,
  classifySSHError,
  parseSSHConfig,
  resolveSSHConfig,
  wellKnownMacAgentSockets,
} from '../electron/sshIdentity'

test('parseSSHConfig and resolveSSHConfig safely extract host directives, respect glob/negation/first-match and skip Match blocks', (t) => {
  const home = '/Users/fixture'
  const configText = `
# Sample OpenSSH config
Match exec "echo should-not-run"
  HostName evil.invalid
  User wrong

Host studio *.lab.internal !blocked.lab.internal
  HostName 100.64.0.9
  User studio-op
  Port 2222
  IdentityAgent "~/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock"
  IdentityFile ~/.ssh/id_studio

Host escaped-agent
  HostName %h.internal
  IdentityAgent ~/Library/Group\\ Containers/2BUA8C4S2C.com.1password/t/agent.sock
  IdentityFile $HOME/.ssh/id_escaped

Host no-agent
  IdentityAgent none

Host *
  User fallback-user
  Port 2200
  IdentityAgent $SSH_AUTH_SOCK
`
  const studio = parseSSHConfig(configText, 'studio', home)
  assert.equal(studio.hostName, '100.64.0.9')
  assert.equal(studio.user, 'studio-op')
  assert.equal(studio.port, 2222)
  assert.equal(studio.identityAgent, '/Users/fixture/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock')
  assert.deepEqual(studio.identityFiles, ['/Users/fixture/.ssh/id_studio'])
  assert.equal(studio.exactMatch, true)

  const blocked = parseSSHConfig(configText, 'blocked.lab.internal', home)
  assert.equal(blocked.hostName, undefined)
  assert.equal(blocked.user, 'fallback-user')
  assert.equal(blocked.port, 2200)
  assert.equal(blocked.identityAgent, 'SSH_AUTH_SOCK')
  assert.equal(blocked.exactMatch, false)

  const escaped = parseSSHConfig(configText, 'escaped-agent', home)
  assert.equal(escaped.hostName, 'escaped-agent.internal')
  assert.equal(escaped.identityAgent, '/Users/fixture/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock')
  assert.deepEqual(escaped.identityFiles, ['/Users/fixture/.ssh/id_escaped'])

  const disabled = parseSSHConfig(configText, 'no-agent', home)
  assert.equal(disabled.identityAgent, 'none')

  const dir = mkdtempSync(join(tmpdir(), 'hq-ssh-cfg-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cfgPath = join(dir, 'config')
  writeFileSync(cfgPath, configText)
  const fromDisk = resolveSSHConfig('studio', { configPath: cfgPath, homeDir: home })
  assert.equal(fromDisk.hostName, '100.64.0.9')
  assert.equal(fromDisk.port, 2222)
  assert.deepEqual(resolveSSHConfig('studio', { configPath: join(dir, 'missing'), homeDir: home }), {
    identityFiles: [],
    exactMatch: false,
  })
})

test('agent discovery honors IdentityAgent none, prefers configured/env sockets, and probes macOS 1Password/Secretive fallbacks', async () => {
  const home = '/Users/fixture'
  const [onePassword, , secretive] = wellKnownMacAgentSockets(home)
  const existing = new Set(['/tmp/launchd.sock', onePassword, secretive])

  assert.deepEqual(
    candidateAgentSockets({ identityAgent: 'none' }, { SSH_AUTH_SOCK: '/tmp/launchd.sock' }, home, 'darwin', (p) =>
      existing.has(p),
    ),
    { primary: [], fallback: [] },
  )

  const sockets = candidateAgentSockets(undefined, { SSH_AUTH_SOCK: '/tmp/launchd.sock' }, home, 'darwin', (p) =>
    existing.has(p),
  )
  assert.deepEqual(sockets.primary, ['/tmp/launchd.sock'])
  assert.deepEqual(sockets.fallback, [onePassword, secretive])

  // When launchd SSH_AUTH_SOCK yields 0 keys (Finder-launched .app), macOS fallback sockets are probed and deduplicated.
  const keys = await availableKeys(undefined, {
    env: { SSH_AUTH_SOCK: '/tmp/launchd.sock' },
    homeDir: home,
    platform: 'darwin',
    checkSocket: (p) => existing.has(p),
    readSocket: async (p) => {
      if (p === '/tmp/launchd.sock') return []
      if (p === onePassword) return [{ fingerprint: 'SHA256:' + 'A'.repeat(43), algorithm: 'ssh-ed25519' }]
      return [
        { fingerprint: 'SHA256:' + 'A'.repeat(43), algorithm: 'ssh-ed25519' },
        { fingerprint: 'SHA256:' + 'B'.repeat(43), algorithm: 'ssh-ed25519' },
      ]
    },
  })
  assert.equal(keys.length, 2)
  assert.equal(keys[0].fingerprint, 'SHA256:' + 'A'.repeat(43))
  assert.equal(keys[1].fingerprint, 'SHA256:' + 'B'.repeat(43))
})

test('SSH error classifiers surface Local Network, refused, DNS, timeout and AllowTcpForwarding hints', () => {
  assert.match(
    classifySSHError(new AggregateError([Object.assign(new Error('secret'), { code: 'EHOSTUNREACH' })])),
    /Local Network/,
  )
  assert.match(classifySSHError(Object.assign(new Error('x'), { code: 'EPERM' })), /Local Network/)
  assert.match(classifySSHError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })), /refused/)
  assert.match(classifySSHError(Object.assign(new Error('x'), { code: 'ENOTFOUND' })), /Tailscale/)
  assert.match(classifySSHError({ level: 'client-timeout', message: 'Timed out' }), /timed out/)
  assert.match(classifySSHError({ level: 'client-authentication' }, true), /one-time password/)
  assert.match(classifySSHError({ level: 'client-authentication' }, false), /did not accept this key/)

  assert.match(
    classifyForwardError(Object.assign(new Error('(SSH) Channel open failure'), { reason: 'ADMINISTRATIVELY_PROHIBITED' }))
      .message,
    /AllowTcpForwarding/,
  )
  assert.match(
    classifyForwardError(Object.assign(new Error('(SSH) Channel open failure: '), { reason: 1 })).message,
    /AllowTcpForwarding/,
  )
  assert.match(
    classifyForwardError(Object.assign(new Error('channel open failed'), { code: 1 })).message,
    /AllowTcpForwarding/,
  )
})

test('pageToken accepts single-quoted and double-quoted tokens and rejects mismatched quotes', () => {
  assert.equal(pageToken("window.__HERMES_SESSION_TOKEN__ = 'singlequote1234'"), 'singlequote1234')
  assert.equal(pageToken('window.__HERMES_SESSION_TOKEN__ = "doublequote1234"'), 'doublequote1234')
  assert.equal(pageToken('window.__HERMES_SESSION_TOKEN__ = "mismatched1234\''), undefined)
})

async function startFixtureSSH(
  t: TestContext,
  options: {
    tokenHtml?: () => { status?: number; headers?: Record<string, string>; body: string }
    onForward?: (
      accept: () => NodeJS.ReadWriteStream,
      reject: (reason?: string) => void,
      info: { destIP: string; destPort: number },
    ) => void
    dashboardPort: number
  },
) {
  const hostKey = checkedSSHKey()
  const clientKey = checkedSSHKey()
  const pub = clientKey.key.getPublicSSH().toString('base64')
  const peers = new Set<Connection>()
  const ssh = new SSH.Server({ hostKeys: [hostKey.privateKey] }, (peer) => {
    peers.add(peer)
    peer.on('error', () => {})
    peer.on('close', () => peers.delete(peer))
    peer.on('authentication', (ctx) => {
      if (ctx.method === 'publickey' && ctx.username === 'jasper' && ctx.key.data.toString('base64') === pub)
        ctx.accept()
      else ctx.reject()
    })
    if (options.onForward) {
      const handler = options.onForward
      peer.on('tcpip', (accept, reject, info) => handler(accept as never, reject as never, info))
    }
  })
  ssh.listen(0, '127.0.0.1')
  await once(ssh, 'listening')
  t.after(() => {
    for (const p of peers) p.end()
    ssh.close()
  })
  const port = (ssh.address() as { port: number }).port
  const fingerprint =
    'SHA256:' + createHash('sha256').update(hostKey.key.getPublicSSH()).digest('base64').replace(/=+$/, '')
  return new SSHGateway({
    host: '127.0.0.1',
    port,
    user: 'jasper',
    dashboard: options.dashboardPort,
    fingerprint,
    privateKey: clientKey.privateKey,
  })
}

test('SSHGateway supports single-quoted tokens, Brotli decoding with bomb cap, and ::1 fallback when 127.0.0.1 refuses', { timeout: 20_000 }, async (t) => {
  const token = 'singlequoted0001'
  const bomb = brotliCompressSync(Buffer.alloc(34 * 1024 * 1024, 'B'))
  const web = createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(`<script>window.__HERMES_SESSION_TOKEN__ = '${token}';</script>`)
      return
    }
    if (req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(401)
      res.end()
      return
    }
    if (req.url === '/api/br') {
      assert.match(String(req.headers['accept-encoding']), /\bbr\b/)
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'br' })
      res.end(brotliCompressSync(JSON.stringify({ ok: true, mode: 'br' })))
      return
    }
    if (req.url === '/api/br-bomb') {
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'br' })
      res.end(bomb)
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
  })
  const wss = new WebSocketServer({ server: web })
  wss.on('connection', (socket, req) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1')
    socket.send(u.searchParams.get('token') === token ? 'ipv6-ws-ok' : 'bad-token')
    socket.close()
  })
  web.listen(0, '::1')
  await once(web, 'listening')
  const dashboardPort = (web.address() as { port: number }).port
  t.after(() => {
    wss.close()
    web.closeAllConnections()
    web.close()
  })

  const forwardedHosts: string[] = []
  const link = await startFixtureSSH(t, {
    dashboardPort,
    onForward: (accept, reject, info) => {
      forwardedHosts.push(info.destIP)
      if (info.destIP !== '::1' || info.destPort !== dashboardPort) {
        reject('CONNECT_FAILED')
        return
      }
      const stream = accept()
      const sock = connect({ host: '::1', port: dashboardPort })
      sock.on('error', () => (stream as unknown as { destroy(): void }).destroy())
      stream.on('error', () => sock.destroy())
      stream.pipe(sock).pipe(stream)
    },
  })
  t.after(() => link.close())

  await link.start()
  assert.deepEqual(forwardedHosts, ['127.0.0.1', '::1'])

  const br = await link.authenticatedFetch('/api/br')
  assert.equal(br.status, 200)
  assert.deepEqual(await br.json(), { ok: true, mode: 'br' })

  await assert.rejects(async () => {
    const res = await link.authenticatedFetch('/api/br-bomb')
    await res.text()
  })

  const conn = await link.attach('default')
  const sock = conn.dashboardSocket!()
  const verdict = await new Promise<string>((resolve, reject) => {
    sock.onmessage = (e) => resolve(String(e.data))
    sock.onerror = () => reject(new Error('ws over ::1 failed'))
  })
  assert.equal(verdict, 'ipv6-ws-ok')
  // After fallback, subsequent HTTP & WS requests go directly to ::1 without retrying 127.0.0.1.
  assert.equal(forwardedHosts.filter((h) => h === '127.0.0.1').length, 1)
})

test('SSHGateway surfaces clear errors when AllowTcpForwarding is disabled or dashboard requires account login', { timeout: 20_000 }, async (t) => {
  // 1. AllowTcpForwarding disabled (no tcpip listener -> ssh2 sends CHANNEL_OPEN_FAILURE.ADMINISTRATIVELY_PROHIBITED)
  const blockedLink = await startFixtureSSH(t, {
    dashboardPort: 9119,
  })
  t.after(() => blockedLink.close())
  await assert.rejects(blockedLink.start(), /AllowTcpForwarding/)

  // 2. Dashboard requiring account login (302 redirect to /login and 401 on GET /)
  for (const mode of ['redirect', 'unauthorized'] as const) {
    const web = createServer((_req, res) => {
      if (mode === 'redirect') {
        res.writeHead(302, { location: '/login' })
        res.end()
      } else {
        res.writeHead(401, { 'content-type': 'text/html' })
        res.end('Unauthorized')
      }
    })
    web.listen(0, '127.0.0.1')
    await once(web, 'listening')
    const dashboardPort = (web.address() as { port: number }).port
    t.after(() => {
      web.closeAllConnections()
      web.close()
    })
    const accountLink = await startFixtureSSH(t, {
      dashboardPort,
      onForward: (accept, reject, info) => {
        if (info.destIP !== '127.0.0.1' || info.destPort !== dashboardPort) return reject('CONNECT_FAILED')
        const stream = accept()
        const sock = connect({ host: '127.0.0.1', port: dashboardPort })
        sock.on('error', () => (stream as unknown as { destroy(): void }).destroy())
        stream.on('error', () => sock.destroy())
        stream.pipe(sock).pipe(stream)
      },
    })
    t.after(() => accountLink.close())
    await assert.rejects(accountLink.start(), /requires an account/)
  }
})
