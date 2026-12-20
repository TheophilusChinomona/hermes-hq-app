import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { deflateSync, gzipSync } from 'node:zlib'
import SSH, { type Connection } from 'ssh2'
import { WebSocketServer } from 'ws'
import { Files } from '../electron/files'
import { Hermes } from '../electron/gateway'
import { gatewayHttp, GatewayHttpError } from '../electron/gatewayHttp'
import { SSHGateway } from '../electron/sshGateway'
import { checkedSSHKey } from '../electron/sshIdentity'
import { deferred } from './support/perf-fixture'

const fictionalHost = { host: '127.0.0.1', port: 22, dashboard: 9119, user: 'jasper' }
const fictionalProfiles = [
  'default', 'jasper', 'atlas', 'otto', 'herald', 'ivy', 'wren', 'juno',
  'scout', 'tulip', 'orbit', 'cove', 'sage', 'toast', 'frank', 'milo',
  'nova', 'bram', 'pip', 'luma',
]

type SSHRig = {
  link: SSHGateway
  setToken: (next: string) => void
  holdNextTokenRead: () => { started: Promise<void>; release: () => void }
  stats: () => {
    tokenReads: number
    apiRequests: number
    tcpConnections: number
    channelsOpened: number
    peakChannels: number
    acceptEncodings: string[]
    wsConnections: number
  }
}

async function createSSHRig(t: TestContext): Promise<SSHRig> {
  const hostKey = checkedSSHKey()
  const clientKey = checkedSSHKey()
  const publicKey = clientKey.key.getPublicSSH().toString('base64')

  let token = 'fixturetoken0001'
  let tokenReads = 0
  let apiRequests = 0
  let tcpConnections = 0
  let channelsOpened = 0
  let activeChannels = 0
  let peakChannels = 0
  let wsConnections = 0
  const acceptEncodings: string[] = []
  let pendingTokenGate: { started: ReturnType<typeof deferred<void>>; release: ReturnType<typeof deferred<void>> } | undefined

  const bomb = gzipSync(Buffer.alloc(40 * 1024 * 1024, 'A'))

  const web = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/') {
      tokenReads++
      const gate = pendingTokenGate
      pendingTokenGate = undefined
      const sendPage = () => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(`<script>window.__HERMES_SESSION_TOKEN__ = "${token}";</script>`)
      }
      if (gate) {
        gate.started.resolve()
        void gate.release.promise.then(sendPage)
      } else {
        sendPage()
      }
      return
    }
    apiRequests++
    if (req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end('{"error":"unauthorized"}')
      return
    }
    if (url.pathname === '/api/redirect') {
      res.writeHead(302, { location: 'https://example.com/outside' })
      res.end()
      return
    }
    const enc = String(req.headers['accept-encoding'] ?? '')
    acceptEncodings.push(enc)
    if (url.pathname === '/api/bomb') {
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' })
      res.end(bomb)
      return
    }
    if (url.pathname === '/api/gzip') {
      const payload = JSON.stringify({ ok: true, mode: 'gzip', items: Array.from({ length: 32 }, (_, i) => `row-${i}`) })
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' })
      res.end(gzipSync(payload))
      return
    }
    if (url.pathname === '/api/deflate') {
      const payload = JSON.stringify({ ok: true, mode: 'deflate' })
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'deflate' })
      res.end(deflateSync(payload))
      return
    }
    if (url.pathname === '/api/slow-ok') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, path: url.pathname + url.search }))
      }, 20)
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, path: url.pathname + url.search, host: req.headers.host }))
  })
  web.on('connection', () => {
    tcpConnections++
  })

  const ws = new WebSocketServer({ server: web })
  ws.on('connection', (socket, req) => {
    wsConnections++
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    socket.send(url.searchParams.get('token') === token ? 'connected' : 'rejected')
    socket.once('message', () => socket.close())
  })

  web.listen(0, '127.0.0.1')
  await once(web, 'listening')
  const dashboard = (web.address() as { port: number }).port

  const peers = new Set<Connection>()
  const ssh = new SSH.Server({ hostKeys: [hostKey.privateKey] }, (peer) => {
    peers.add(peer)
    peer.on('error', () => {})
    peer.on('close', () => peers.delete(peer))
    peer.on('authentication', (ctx) => {
      if (
        ctx.method === 'publickey' &&
        ctx.username === fictionalHost.user &&
        ctx.key.data.toString('base64') === publicKey
      )
        ctx.accept()
      else ctx.reject()
    })
    peer.on('tcpip', (accept, reject, info) => {
      if (info.destIP !== '127.0.0.1' || info.destPort !== dashboard) {
        reject()
        return
      }
      channelsOpened++
      activeChannels++
      peakChannels = Math.max(peakChannels, activeChannels)
      const stream = accept()
      const socket = connect(dashboard, '127.0.0.1')
      let closed = false
      const done = () => {
        if (closed) return
        closed = true
        activeChannels--
      }
      socket.on('error', () => stream.destroy())
      stream.on('error', () => socket.destroy())
      socket.once('close', done)
      stream.once('close', done)
      stream.pipe(socket).pipe(stream)
    })
  })
  ssh.listen(0, '127.0.0.1')
  await once(ssh, 'listening')
  const port = (ssh.address() as { port: number }).port

  const link = new SSHGateway({
    ...fictionalHost,
    port,
    dashboard,
    fingerprint: 'SHA256:' + createHash('sha256').update(hostKey.key.getPublicSSH()).digest('base64').replace(/=+$/, ''),
    privateKey: clientKey.privateKey,
  })
  t.after(() => {
    link.close()
    for (const peer of peers) peer.end()
    ws.close()
    web.closeAllConnections()
    web.close()
    ssh.close()
  })

  return {
    link,
    setToken: (next) => {
      token = next
    },
    holdNextTokenRead: () => {
      const started = deferred()
      const release = deferred()
      pendingTokenGate = { started, release }
      return { started: started.promise, release: () => release.resolve() }
    },
    stats: () => ({
      tokenReads,
      apiRequests,
      tcpConnections,
      channelsOpened,
      peakChannels,
      acceptEncodings: [...acceptEncodings],
      wsConnections,
    }),
  }
}

test(
  'SSH cold start dedupes concurrent HTML token fetches and reuses the cached token across 20 WS attaches',
  { timeout: 20_000 },
  async (t) => {
    const rig = await createSSHRig(t)
    const gate = rig.holdNextTokenRead()

    const coldRequests = Array.from({ length: 12 }, (_, i) =>
      rig.link.authenticatedFetch(`/api/warm-${i}`),
    )
    await gate.started
    // Give all 12 callers a turn to join the singleflight start() promise.
    await delay(20)
    assert.equal(rig.stats().tokenReads, 1, 'cold concurrent fetches must share 1 HTML token read')
    gate.release()

    const coldResponses = await Promise.all(coldRequests)
    for (const res of coldResponses) {
      assert.equal(res.status, 200)
      await res.json()
    }
    assert.equal(rig.stats().tokenReads, 1)

    for (const profile of fictionalProfiles) {
      const target = await rig.link.attach(profile)
      const ws = target.dashboardSocket!()
      const verdict = await new Promise<string>((resolve, reject) => {
        ws.onmessage = (event) => resolve(String(event.data))
        ws.onerror = () => reject(new Error(`WS failed for ${profile}`))
      })
      assert.equal(verdict, 'connected', `WS token rejected for ${profile}`)
      ws.send('done')
      ws.close()
    }
    assert.equal(rig.stats().wsConnections, fictionalProfiles.length)
    assert.equal(
      rig.stats().tokenReads,
      1,
      'attaching 20 profiles must reuse cached link token instead of re-fetching HTML / per profile',
    )
  },
)

test(
  'SSH concurrent 401 burst performs exactly one token refresh and retries all callers cleanly',
  { timeout: 20_000 },
  async (t) => {
    const rig = await createSSHRig(t)
    await rig.link.start()
    assert.equal(rig.stats().tokenReads, 1)

    rig.setToken('rotatedtoken0002')
    const gate = rig.holdNextTokenRead()
    const burst = Array.from({ length: 10 }, (_, i) =>
      rig.link.authenticatedFetch(`/api/burst-${i}`),
    )
    await gate.started
    await delay(30)
    assert.equal(
      rig.stats().tokenReads,
      2,
      'concurrent 401 responses must coalesce into 1 refresh GET /',
    )
    gate.release()

    const responses = await Promise.all(burst)
    for (const res of responses) {
      assert.equal(res.status, 200)
      const body = (await res.json()) as { ok: boolean }
      assert.equal(body.ok, true)
    }
    assert.equal(rig.stats().tokenReads, 2)
  },
)

test(
  'SSH HTTP reuses keep-alive connections, negotiates gzip/deflate, enforces bomb caps and blocks redirects',
  { timeout: 20_000 },
  async (t) => {
    const rig = await createSSHRig(t)
    await rig.link.start()
    const before = rig.stats()

    for (let i = 0; i < 16; i++) {
      const res = await rig.link.authenticatedFetch(`/api/item-${i}`)
      assert.equal(res.status, 200)
      const body = (await res.json()) as { ok: boolean; path: string }
      assert.equal(body.ok, true)
      assert.equal(body.path, `/api/item-${i}`)
    }
    const after = rig.stats()
    const newTcp = after.tcpConnections - before.tcpConnections
    const newChannels = after.channelsOpened - before.channelsOpened
    assert.ok(
      newTcp < 8 && newChannels < 8,
      `expected keep-alive pooling across 16 sequential requests (tcp=${newTcp}, channels=${newChannels})`,
    )
    assert.ok(
      after.acceptEncodings.every((enc) => /\bgzip\b/.test(enc) && /\bdeflate\b/.test(enc)),
      `expected accept-encoding to advertise gzip and deflate, got ${JSON.stringify(after.acceptEncodings.slice(0, 3))}`,
    )

    const gz = await rig.link.authenticatedFetch('/api/gzip')
    assert.equal(gz.status, 200)
    const gzBody = (await gz.json()) as { ok: boolean; mode: string; items: string[] }
    assert.equal(gzBody.mode, 'gzip')
    assert.equal(gzBody.items.length, 32)

    const df = await rig.link.authenticatedFetch('/api/deflate')
    assert.equal(df.status, 200)
    assert.deepEqual(await df.json(), { ok: true, mode: 'deflate' })

    // Security: redirect stays rejected, out-of-origin path rejected, decompressed bomb capped.
    await assert.rejects(rig.link.authenticatedFetch('//example.com/bad'), /Invalid/)
    await assert.rejects(rig.link.authenticatedFetch('/api/redirect'), /redirect/)
    await assert.rejects(async () => {
      const res = await rig.link.authenticatedFetch('/api/bomb')
      await res.text()
    })
  },
)

test(
  'SSH bounds concurrent forwarded channels while allowing concurrent HTTP and WS traffic',
  { timeout: 20_000 },
  async (t) => {
    const rig = await createSSHRig(t)
    await rig.link.start()
    const requests = Array.from({ length: 20 }, (_, i) =>
      rig.link.authenticatedFetch(`/api/slow-ok?i=${i}`).then(async (res) => {
        assert.equal(res.status, 200)
        return res.json()
      }),
    )
    const attachPromise = rig.link.attach('jasper').then((grant) => {
      const ws = grant.dashboardSocket!()
      return new Promise<string>((resolve, reject) => {
        ws.onmessage = (event) => {
          ws.send('done')
          ws.close()
          resolve(String(event.data))
        }
        ws.onerror = () => reject(new Error('WS attach failed under HTTP load'))
      })
    })
    const [, verdict] = await Promise.all([Promise.all(requests), attachPromise])
    assert.equal(verdict, 'connected')
    assert.ok(
      rig.stats().peakChannels <= 10,
      `expected bounded SSH channel concurrency (<=10), got ${rig.stats().peakChannels}`,
    )
  },
)

test('remote gatewayHttp never triggers a cold WS attach or ws-ticket request', async (t) => {
  let wsAttachAttempts = 0
  const seen: { route: string; init?: RequestInit }[] = []
  const hermes = new Hermes(
    new Files(tmpdir()),
    () => {},
    () => {
      wsAttachAttempts++
      throw new Error('Remote HTTP must never open a cold WebSocket client')
    },
  )
  t.after(() => hermes.close())
  for (const name of ['default', 'jasper', 'atlas', 'otto']) {
    hermes.profiles.rows.set(name, { name, path: '/profiles/' + name })
  }

  const http = gatewayHttp(hermes, async (route, init) => {
    seen.push({ route, init })
    if (route.includes('ws-ticket')) throw new Error('Unexpected ws-ticket fetch')
    if (route.startsWith('/api/unauthorized')) return new Response('private', { status: 401 })
    if (route.startsWith('/api/forbidden')) return new Response('private', { status: 403 })
    if (route.startsWith('/api/redirect')) return Response.redirect('https://example.com/outside', 302)
    return Response.json({ ok: true, route })
  })

  const results = await Promise.all([
    http({ profile: 'default', path: '/api/profiles/sessions' }),
    http({ profile: 'jasper', path: '/api/sessions', query: { limit: '50' } }),
    http({ profile: 'atlas', path: '/api/projects' }),
    http({ profile: 'otto', method: 'POST', path: '/api/sessions/review', body: { note: 'sample' } }),
  ])

  assert.equal(wsAttachAttempts, 0, 'remote HTTP must not call hermes.client() / cold WS attach')
  assert.equal(seen.length, 4)
  assert.equal(seen.some((c) => c.route.includes('ws-ticket')), false)
  assert.equal(seen[0].route, '/api/profiles/sessions')
  assert.equal(seen[1].route, '/api/sessions?limit=50&profile=jasper')
  assert.equal(seen[2].route, '/api/projects?profile=atlas')
  assert.equal(seen[3].route, '/api/sessions/review?profile=otto')
  for (const call of seen) {
    assert.equal(call.init?.credentials, 'omit')
    assert.equal(call.init?.redirect, 'error')
  }
  assert.deepEqual(
    results.map((r) => r.ok),
    [true, true, true, true],
  )

  // Security invariants preserved on remote HTTP.
  await assert.rejects(http({ profile: 'jasper', path: '/../escape' }), /Invalid/)
  await assert.rejects(http({ profile: 'jasper', path: '/api/test', query: { profile: 'atlas' } }), /Invalid/)
  await assert.rejects(http({ profile: 'jasper', path: '/api/unauthorized' }), (err: unknown) => {
    assert.ok(err instanceof GatewayHttpError)
    assert.equal(err.status, 401)
    assert.doesNotMatch(err.message, /private/)
    return true
  })
  await assert.rejects(http({ profile: 'jasper', path: '/api/forbidden' }), (err: unknown) => {
    assert.ok(err instanceof GatewayHttpError)
    assert.equal(err.status, 403)
    return true
  })
  await assert.rejects(http({ profile: 'jasper', path: '/api/redirect' }))
  assert.equal(wsAttachAttempts, 0)
})

test('remote Hermes.sessions batches profiles over HTTP with zero cold WS attach and falls back cleanly on 404', async (t) => {
  let wsAttachAttempts = 0
  let httpCalls = 0
  let fallback = false
  const rpcCalls: { profile: string; method: string }[] = []
  const hermes = new Hermes(
    new Files(tmpdir()),
    () => {},
    (profile = 'default') => {
      wsAttachAttempts++
      return {
        start() {},
        drain() {},
        kill() {},
        on() {
          return this
        },
        async request(method: string) {
          rpcCalls.push({ profile, method })
          return { sessions: [{ id: profile + '-rpc', title: 'RPC session', source: 'gui' }] }
        },
      } as unknown as import('../vendor/hermes/node/gateway-client').GatewayClient
    },
    undefined,
    async (route) => {
      httpCalls++
      if (fallback) return new Response(null, { status: 404 })
      assert.match(route, /^\/api\/profiles\/sessions\?/)
      return Response.json({
        sessions: fictionalProfiles.map((profile) => ({
          id: profile + '-http',
          session_id: profile + '-http',
          profile,
          profile_name: profile,
          title: 'HTTP brief ' + profile,
          source: 'gui',
        })),
      })
    },
  )
  t.after(() => hermes.close())
  for (const name of fictionalProfiles) {
    hermes.profiles.rows.set(name, { name, path: '/profiles/' + name })
  }

  const all = await Promise.all(fictionalProfiles.map((profile) => hermes.sessions({ profile })))
  assert.equal(wsAttachAttempts, 0, 'remote HTTP batch must avoid cold WS attach across all 20 profiles')
  assert.equal(httpCalls, 1, '20 concurrent profile session reads must share 1 HTTP batch')
  all.forEach((res, i) => {
    assert.equal(res.sessions[0].id, fictionalProfiles[i] + '-http')
  })

  // 404 fallback invalidates batch assumption and falls back seamlessly to RPC session.list.
  fallback = true
  hermes.invalidateReadCache()
  const after404 = await hermes.sessions({ profile: 'jasper' })
  assert.equal(after404.sessions[0].id, 'jasper-rpc')
  assert.ok(rpcCalls.some((c) => c.profile === 'jasper' && c.method === 'session.list'))
})
