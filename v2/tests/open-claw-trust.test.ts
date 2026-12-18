import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:https'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { advertisedClaw } from '../electron/openClawDiscovery'
import { certificatePin, openClawSetup } from '../src/shared/openClaw'
import { inspectOpenClawCertificate } from '../electron/openClawTrust'
import { OpenClawTransport, createOpenClawCredentials } from '../electron/openClawTransport'
test('Bonjour reads only valid advertised OpenClaw names and keeps remote plaintext unavailable', () => {
  const rec = { gatewayPort: '19811', gatewayTls: '1', lanHost: 'studio.local.' }
  assert.equal(advertisedClaw('Studio', rec)?.address, 'wss://studio.local:19811/')
  assert.equal(advertisedClaw('Studio', { ...rec, gatewayTls: '0' })?.address, undefined)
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
      logins = 0
    ws.on('connection', (socket) => {
      requests++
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
    saved.close()
  },
)
