import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:https'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'
import { WebSocketServer } from 'ws'
import { advertisedClaw } from '../electron/openClawDiscovery'
import { setNetworkProxy } from '../electron/networkProxy'
import { certificatePin, openClawSetup } from '../src/shared/openClaw'
import { inspectOpenClawCertificate } from '../electron/openClawTrust'
import { OpenClawTransport, createOpenClawCredentials } from '../electron/openClawTransport'
test('Bonjour reads only valid advertised OpenClaw names and marks private plaintext', () => {
  const rec = { gatewayPort: '19811', gatewayTls: '1', lanHost: 'studio.local.' }
  assert.equal(advertisedClaw('Studio', rec)?.address, 'wss://studio.local:19811/')
  assert.equal(advertisedClaw('Studio', { ...rec, gatewayTls: '0' })?.address, 'ws://studio.local:19811/')
  assert.equal(advertisedClaw('Studio', { ...rec, gatewayTls: '0', lanHost: '192.168.0.2' })?.address, 'ws://192.168.0.2:19811/')
  assert.equal(
    advertisedClaw('Studio', { ...rec, tailnetDns: 'hq.example.ts.net', gatewayPort: '443' })?.address,
    'wss://hq.example.ts.net/',
  )
  for (const lanHost of [
    'studio.local.invalid',
    'studio.local/path',
    'localhost',
    '127.0.0.1',
    '169.254.0.2',
    '::1',
    'example.invalid',
  ])
    assert.equal(advertisedClaw('Studio', { ...rec, lanHost }), undefined)
  assert.equal(advertisedClaw('Studio', { ...rec, tailnetDns: 'studio.example' }), undefined)
  assert.equal(advertisedClaw('Studio', { ...rec, gatewayPort: '0' }), undefined)
})
test(
  'the pinned transport authenticates only after the exact certificate matches and keeps its pin on rotation',
  { timeout: 18000, skip: process.platform !== 'darwin' },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-tls-'))
    const key = join(dir, 'key.pem'),
      cert = join(dir, 'cert.pem')
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    execFileSync(
      '/usr/bin/openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        key,
        '-out',
        cert,
        '-days',
        '1',
        '-subj',
        '/CN=fixture.invalid',
      ],
      { stdio: 'ignore' },
    )
    const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) })
    const ws = new WebSocketServer({ server })
    let requests = 0,
      logins = 0,
      access: unknown
    ws.on('connection', (socket, request) => {
      requests++
      access = request.headers['cf-access-client-secret']
      socket.on('message', (raw) => {
        const m = JSON.parse(raw.toString())
        if (m.method !== 'connect') return
        logins++
        socket.send(
          JSON.stringify({
            type: 'res',
            id: m.id,
            ok: true,
            payload: {
              type: 'hello-ok',
              protocol: 4,
              auth: { role: 'operator', scopes: ['operator.read', 'operator.write'], deviceToken: 'rotated' },
            },
          }),
        )
      })
      socket.send(
        JSON.stringify({
          type: 'event',
          event: 'connect.challenge',
          payload: { nonce: 'test-value', ts: Date.now() },
        }),
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      for (const socket of ws.clients) socket.terminate()
      ws.close()
      server.closeAllConnections()
      server.close()
    })
    const url = 'wss://127.0.0.1:' + (server.address() as { port: number }).port
    const { fingerprint, trusted } = await inspectOpenClawCertificate(url, new AbortController().signal)
    assert.equal(trusted, false)
    assert.equal(requests, 0)
    const setup = openClawSetup(
      JSON.stringify({
        url,
        bootstrapToken: 'test',
        tlsFingerprint: fingerprint.toLowerCase().replaceAll(':', ''),
      }),
    )
    assert.equal(setup.tlsFingerprint, fingerprint)
    assert.throws(() => certificatePin('12'))
    const notPinned = new OpenClawTransport(url, createOpenClawCredentials({ token: 'never-share' }))
    await assert.rejects(notPinned.connect())
    const mismatch = new OpenClawTransport(
      url,
      createOpenClawCredentials({ token: 'never-share', tlsFingerprint: '0'.repeat(64) }),
    )
    await assert.rejects(mismatch.connect(), /fingerprint/)
    assert.equal(requests, 0)
    const good = new OpenClawTransport(
      url,
      createOpenClawCredentials({ bootstrapToken: 'test', tlsFingerprint: fingerprint }),
    )
    await good.connect()
    assert.equal(good.credentials.deviceToken, 'rotated')
    assert.equal(good.credentials.tlsFingerprint, fingerprint)
    assert.equal(logins, 1)
    good.close()
    const saved = new OpenClawTransport(url, good.credentials)
    await saved.connect()
    assert.equal(logins, 2)
    assert.equal(access, undefined)
    saved.close()
    // A service token goes with the handshake, once the certificate has matched and never in the open.
    const token = { 'CF-Access-Client-Id': 'fixture-client', 'CF-Access-Client-Secret': 'fixture-secret' }
    const behind = new OpenClawTransport(url, good.credentials, {}, token)
    await behind.connect()
    assert.equal(access, 'fixture-secret')
    behind.close()
    assert.throws(() => new OpenClawTransport('ws://127.0.0.1:18789', createOpenClawCredentials({ token: 'x' }), {}, token))
  },
)

test(
  'certificate inspection and pinned wss:// connections honor networkProxy hooks and still enforce exact fingerprint matching',
  { timeout: 18000, skip: process.platform !== 'darwin' },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-tls-proxy-'))
    const key = join(dir, 'key.pem')
    const cert = join(dir, 'cert.pem')
    t.after(() => {
      setNetworkProxy(null)
      rmSync(dir, { recursive: true, force: true })
    })
    execFileSync(
      '/usr/bin/openssl',
      [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
        '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=fixture.invalid',
      ],
      { stdio: 'ignore' },
    )
    const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) })
    const ws = new WebSocketServer({ server })
    let connects = 0
    ws.on('connection', (socket) => {
      connects++
      socket.on('message', (raw) => {
        const m = JSON.parse(raw.toString())
        if (m.method !== 'connect') return
        socket.send(
          JSON.stringify({
            type: 'res',
            id: m.id,
            ok: true,
            payload: {
              type: 'hello-ok',
              protocol: 4,
              auth: { role: 'operator', scopes: ['operator.read'], deviceToken: 'proxied-pinned' },
            },
          }),
        )
      })
      socket.send(
        JSON.stringify({
          type: 'event',
          event: 'connect.challenge',
          payload: { nonce: 'proxy-pin-nonce', ts: Date.now() },
        }),
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      for (const s of ws.clients) s.terminate()
      ws.close()
      server.closeAllConnections()
      server.close()
    })
    const port = (server.address() as { port: number }).port
    const url = 'wss://127.0.0.1:' + port
    let proxyOpens = 0
    setNetworkProxy({
      resolve: async () => 'PROXY 127.0.0.1:8080',
      openTls: async (rule, targetHost, targetPort, tlsOpts) => {
        assert.equal(rule, 'PROXY 127.0.0.1:8080')
        assert.equal(tlsOpts.rejectUnauthorized, false)
        proxyOpens++
        return await new Promise<tls.TLSSocket>((resolve, reject) => {
          const sock = tls.connect({ host: targetHost, port: targetPort, ...tlsOpts })
          sock.once('secureConnect', () => resolve(sock))
          sock.once('error', reject)
        })
      },
    })
    const info = await inspectOpenClawCertificate(url, new AbortController().signal)
    assert.equal(info.trusted, false)
    assert.equal(proxyOpens, 1)
    assert.equal(connects, 0)

    const wrong = new OpenClawTransport(
      url,
      createOpenClawCredentials({ token: 'secret', tlsFingerprint: '0'.repeat(64) }),
    )
    await assert.rejects(wrong.connect(), /fingerprint/)
    assert.equal(proxyOpens, 2)
    assert.equal(connects, 0)

    const right = new OpenClawTransport(
      url,
      createOpenClawCredentials({ token: 'secret', tlsFingerprint: info.fingerprint }),
    )
    t.after(() => right.close())
    await right.connect()
    assert.equal(right.credentials.deviceToken, 'proxied-pinned')
    assert.equal(proxyOpens, 3)
    assert.equal(connects, 1)
  },
)
