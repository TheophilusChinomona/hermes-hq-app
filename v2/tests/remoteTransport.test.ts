import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createHttpsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import tls from 'node:tls'
import { WebSocketServer, type WebSocket } from 'ws'
import { Files } from '../electron/files'
import { Hermes } from '../electron/gateway'
import { hermesJobs } from '../electron/jobAttention'
import type { DesktopEvent } from '../src/shared/types'
import { setNetworkProxy } from '../electron/networkProxy'
import { remoteAttach } from '../electron/remoteTransport'
import { GatewayClient, GatewayConfigurationError } from '../vendor/hermes/node/gateway-client'

const base = 'https://studio.example:10000/subpath/'

test('closing during discovery aborts the in-flight grant and cannot launch a fallback', async () => {
  let starts = 0, aborts = 0
  const client = new GatewayClient({
    source: 'gui', client: { name: 'hq-bot', version: '2' },
    connect: (_start, _recover, signal) => new Promise((_resolve, reject) => {
      starts++
      signal!.addEventListener('abort', () => { aborts++; reject(Error('cancelled')) })
    }),
  })
  client.start()
  client.kill()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(starts, 1)
  assert.equal(aborts, 1)
})

test('remote attach uses only the supplied HTTPS gateway and an encoded, single-use ticket', async () => {
  const grant = await remoteAttach(base, 'Bot-one', async (path, init) => {
    assert.equal(path, '/api/auth/ws-ticket')
    assert.equal(init?.method, 'POST')
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.body, '{}')
    assert.equal(new Headers(init?.headers).get('content-type'), 'application/json')
    return Response.json({ ticket: 'A+B=/&?', url: 'wss://other.example/' })
  })
  const url = new URL(grant.url)
  assert.equal(url.origin, 'wss://studio.example:10000')
  assert.equal(url.pathname, '/subpath/api/ws')
  assert.deepEqual(
    [...url.searchParams],
    [
      ['profile', 'Bot-one'],
      ['ticket', 'A+B=/&?'],
    ],
  )
  assert.deepEqual(grant.protocols, [])
  assert.equal(grant.dashboardProfile, 'Bot-one')
})

test('invalid addresses and profile names fail before authentication, and error bodies stay private', async () => {
  const never = async () => assert.fail('must not issue a ticket')
  for (const target of [
    'http://studio.example',
    'https://a:b@studio.example',
    base + '?token=example',
    'invalid',
  ]) {
    await assert.rejects(remoteAttach(target, 'default', never), /HTTPS address/)
  }
  await assert.rejects(remoteAttach(base, '../bot', never), /profile/)
  await assert.rejects(remoteAttach(base, 'bot', never, true), /profile/)
  await assert.rejects(
    remoteAttach(base, 'default', async () => new Response('secret', { status: 401 })),
    {
      message: 'Hermes refused the connection. Sign in again.',
    },
  )
  await assert.rejects(
    remoteAttach(base, 'default', async () => new Response('secret')),
    /valid connection ticket/,
  )
  await assert.rejects(
    remoteAttach(base, 'default', async () => Response.json({ ticket: '' })),
    /valid connection ticket/,
  )
})

type Frame = { id: string; method: string; params: Record<string, unknown> }

// Real Node WebSocket upgrade and RPCs on loopback only. No Hermes installation,
// user credentials, live dashboard or changes to global TLS settings.
async function fixture(
  t: TestContext,
  options: { local?: boolean; rejectHello?: boolean; profile?: string; timeout?: number; manual?: boolean; reply?: (frame: Frame) => unknown } = {},
) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(typeof address === 'object' && address)
  const loopback = 'ws://127.0.0.1:' + address.port
  const calls: Frame[] = []
  const upgrades: string[] = []
  let tickets = 0
  server.on('connection', (socket, req) => {
    upgrades.push(req.url ?? '')
    if (!options.local) {
      assert.equal(req.headers.origin, undefined)
      assert.equal(req.headers.authorization, undefined)
      assert.equal(req.headers['sec-websocket-protocol'], undefined)
    }
    socket.on('message', (data) => {
      const frame: Frame = JSON.parse(data.toString())
      calls.push(frame)
      const { id, method } = frame
      if (options.rejectHello && method === 'client.hello') {
        socket.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unsupported' } }))
        return
      }
      const result = options.reply?.(frame) ?? (
        method === 'runtime.describe'
          ? { session_create: { parameters: ['client', 'request_id', 'source'], sources: ['gui'] } }
          : { session_id: 's1' })
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
  })
  const client = new GatewayClient({
    source: 'gui',
    replySurface: 'desktop',
    client: { name: 'hq-bot', version: '2' },
    startupTimeoutMs: options.timeout ?? 3000,
    requestTimeoutMs: 3000,
    connect: async () => {
      if (options.local)
        return { url: loopback, protocols: ['hermes-gateway-v1'], profile_id: 'local', instance_id: 'test' }
      const grant = await remoteAttach(base, options.profile ?? 'Bot-one', async () =>
        Response.json({ ticket: 'private-' + ++tickets }),
      )
      const url = new URL(grant.url)
      return { ...grant, url: loopback + url.pathname + url.search }
    },
  })
  t.after(() => {
    client.kill()
    server.clients.forEach((socket) => socket.terminate())
    server.close()
  })
  const connected = async () =>
    (await once(server, 'connection', { signal: AbortSignal.timeout(5000) }))[0] as WebSocket
  const first = connected()
  if (!options.manual) { client.start(); client.drain() }
  return { client, connected, first, calls, upgrades }
}

function ready(ws: WebSocket, authority = true, hello = true, replySurface?: boolean) {
  const payload = { session_authority: authority, resumed_handshake: hello, heartbeat: true, reply_surface: replySurface }
  ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload } }))
}

test('the reply format follows this socket and preserves explicit voice turns and profile routing', async t => {
  const { client, first, calls, connected } = await fixture(t)
  const socket = await first
  ready(socket, true, true, true)
  const params = { session_id: 's1', text: 'Hold this message', queued: true }
  await client.request('prompt.submit', params)
  assert.deepEqual(calls.at(-1)?.params, { ...params, profile: 'Bot-one', surface: 'desktop' })
  await client.request('prompt.replace_queued', { session_id: 's1', text: 'Revision' })
  assert.equal(calls.at(-1)?.params.surface, 'desktop')
  await client.request('prompt.submit', { ...params, surface: 'voice-live' })
  assert.equal(calls.at(-1)?.params.surface, 'voice-live')
  await client.request('session.resume', { session_id: 's1', omit_messages: true })
  assert.deepEqual(calls.at(-1)?.params, { session_id: 's1', omit_messages: true, profile: 'Bot-one' })
  const next = connected()
  socket.terminate()
  ready(await next, true, false)
  await client.request('prompt.submit', params)
  assert.deepEqual(calls.at(-1)?.params, { ...params, profile: 'Bot-one' })
})

test('dashboard waits for readiness, scopes sessions, and obtains a fresh ticket after a dropped connection', async (t) => {
  const { client, calls, connected, first, upgrades } = await fixture(t)
  const roster = client.request('profiles.list')
  const socket = await first
  await wait(25)
  assert.equal(calls.length, 0)
  ready(socket)
  await roster
  assert.equal(calls[0].method, 'client.hello')
  assert.deepEqual(calls[0].params.capabilities, { server_requests: true })
  assert.deepEqual(calls.find((f) => f.method === 'client.capabilities')?.params.client, {
    name: 'hq-bot',
    version: '2',
    kind: 'desktop',
  })
  assert.deepEqual(calls.find((f) => f.method === 'runtime.describe')?.params, {})
  assert.deepEqual(calls.find((f) => f.method === 'profiles.list')?.params, {})
  await client.request('session.create')
  assert.equal(calls.at(-1)?.params.source, 'gui')
  assert.equal(calls.at(-1)?.params.profile, 'Bot-one')
  await client.request('prompt.submit', { session_id: 's1', submission_id: 'test' })
  assert.deepEqual(calls.at(-1)?.params, { session_id: 's1', input_id: 'test', profile: 'Bot-one' })
  await assert.rejects(client.request('session.list', { profile: 'another' }), /profile changed/)
  await assert.rejects(client.request('model.disconnect', { slug: 'test' }), /provider keys/)
  await assert.rejects(client.request('model.save_key', { slug: 'test', api_key: 'test' }), /provider keys/)
  assert.equal(
    calls.some((frame) => frame.method.startsWith('model.')),
    false,
  )

  const next = connected()
  socket.terminate()
  const replacement = await next
  const before = calls.length
  ready(replacement, true, false)
  await client.request('session.resume', { session_id: 's1' })
  assert.equal(calls[before].method, 'client.capabilities')
  assert.equal(calls.at(-1)?.params.profile, 'Bot-one')
  assert.deepEqual(upgrades, [
    '/subpath/api/ws?profile=Bot-one&ticket=private-1',
    '/subpath/api/ws?profile=Bot-one&ticket=private-2',
  ])
  assert.doesNotMatch(client.getLogTail(), /private-/)
})

test('a refused client.hello falls back on the same connection', async (t) => {
  const { client, calls, first, upgrades } = await fixture(t, { rejectHello: true })
  ready(await first)
  await client.request('session.list')
  assert.ok(calls.some((f) => f.method === 'client.capabilities' && f.params.server_requests === true))
  assert.equal(upgrades.length, 1)
})

test('a standalone dashboard opens the saved chat, restores questions and sends on its live session', async t => {
  const profile = 'Bot-one'
  const { client, first, calls } = await fixture(t, { manual: true, reply: ({method}) => {
    if (method === 'profiles.list') return { profiles: [{ name: profile, path: '/profiles/otto' }] }
    if (method === 'session.list') return { sessions: [{ id: 'saved', title: 'Bot Chat' }] }
    if (method === 'session.resume') return {
      session_id: 'live', session_key: 'saved', info: { profile_name: profile }, messages: [], message_count: 1,
      open_requests: [{ id: 'ask', method: 'clarify', params: { session_id: 'live', question: 'Which day?' } }],
    }
    if (method === 'prompt.submit') return { status: 'streaming' }
  } })
  const events: DesktopEvent[] = []
  const service = new Hermes(new Files(tmpdir()), event => events.push(event), () => client)
  t.after(() => service.close())
  let owner = profile
  service.displayHistory.source = async ({path, profile: selected, query}) => {
    assert.equal(path, '/api/sessions/saved/messages')
    assert.equal(selected, profile)
    assert.equal(query?.inline_images, 'false')
    return { session_id: 'saved', profile: owner, pagination: { order: 'latest', returned: 1, has_more: false },
      messages: [{ id: 1, session_id: 'saved', role: 'assistant', content: 'Welcome back' }] }
  }
  // Use this socket for the named bot after discovery, as the app does.
  service.profiles.rows.set(profile, { name: profile, path: '/profiles/otto' })
  const opening = service.open({ profile })
  const socket = await first
  socket.send(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: {
    type: 'gateway.ready', payload: { heartbeat: true, resumed_handshake: false, replay_epoch: 'e1' },
  } }))
  const chat = await opening
  assert.equal(chat.sid, 'saved')
  assert.equal(chat.rows[0].text, 'Welcome back')
  assert.equal(chat.prompts[0]?.id, 'ask')
  assert.equal(client.isCanonical, false)
  assert.deepEqual(calls.find(f => f.method === 'session.resume')?.params,
    { session_id: 'saved', omit_messages: true, profile })
  const result = await service.send({ profile, sid: 'saved', id: 'turn', text: 'Friday', files: [] })
  assert.equal(result.status, 'started')
  assert.equal(result.sid, 'saved')
  assert.deepEqual(calls.at(-1)?.params, { session_id: 'live', profile, text: 'Friday' })
  for (const session_id of ['unknown', 'live']) socket.send(JSON.stringify({
    jsonrpc: '2.0', method: 'event', params: { type: 'message.complete', session_id, payload: { text: 'Done' } },
  }))
  await client.request('profiles.list')
  assert.deepEqual(events.flatMap(e => e.kind === 'chat' && e.type === 'message.complete' ? [e.sid] : []), ['saved'])
  assert.ok(!calls.some(f => ['runtime.describe', 'session.transcript', 'session.create'].includes(f.method)))
  owner = 'other'
  await assert.rejects(service.page(profile, 'saved'), /confirm/)
})

test('standalone dashboards accept the roster and create contract and renegotiate on reconnect', async t => {
  const { client, first, calls, connected } = await fixture(t, { reply: ({method}) => {
    if (method === 'profiles.list') return { profiles: [{ name: 'default' }] }
    if (method === 'session.create') return { session_id: 'runtime', stored_session_id: 'saved', info: { profile_name: 'Bot-one' } }
    if (method === 'session.resume') return { session_id: 'wrong', session_key: 'other', info: {} }
  } })
  const roster = client.request('profiles.list', { include_sessions: true })
  const socket = await first
  ready(socket, false, false)
  assert.deepEqual(await roster, { profiles: [{ name: 'default' }] })
  const created = await client.request<{ session_id: string }>('session.create', { request_id: 'first', title: 'Bot Chat' })
  assert.equal(created.session_id, 'saved')
  assert.deepEqual(calls.at(-1)?.params, { source: 'desktop', title: 'Bot Chat', idempotency_key: 'first', profile: 'Bot-one' })
  await assert.rejects(client.request('session.resume', { session_id: 'saved' }), /conversation changed/)
  await assert.rejects(client.request('prompt.submit', { session_id: 'wrong' }), /conversation changed/)
  await assert.rejects(client.request('session.list', { profile: 'other' }), /profile changed/)
  await assert.rejects(client.request('model.disconnect'), /provider keys/)
  assert.ok(!calls.some(f => f.method === 'runtime.describe' || f.method === 'prompt.submit'))
  const next = connected()
  socket.terminate()
  ready(await next)
  await client.request('session.resume', { session_id: 'saved' })
  assert.equal(client.isCanonical, true)
  assert.deepEqual(calls.at(-1)?.params, { session_id: 'saved', display_projection: true, profile: 'Bot-one' })
})

for (const authority of [true, false])
  test('the primary dashboard connection lists another Bot’s jobs but changes nothing for it' + (authority ? '' : ' (standalone)'), async t => {
    const { client, first, calls } = await fixture(t, { profile: 'default', reply: ({ method, params }) =>
      method === 'cron.manage' ? { success: true, jobs: [], scoped: params.profile } : undefined })
    const primary = client.request('cron.manage', { action: 'list' })
    ready(await first, authority)
    await primary
    const hermes = { client: () => client, profiles: { rows: new Map(['default', 'ivy'].map(id => [id, {}])) } }
    const reads = await hermesJobs(hermes as never, ['default', 'ivy'])
    assert.deepEqual(new Map(reads.map(r => [r.profile, r.jobs])), new Map([['default', []], ['ivy', []]]))
    assert.equal(calls.at(-1)?.params.profile, 'ivy')
    const before = calls.length
    for (const action of ['add', 'remove', 'pause', 'resume', 'run', undefined])
      await assert.rejects(client.request('cron.manage', { action, profile: 'ivy' }), /profile changed/)
    await assert.rejects(client.request('session.list', { profile: 'ivy' }), /profile changed/)
    assert.equal(calls.length, before)
  })

test('a malformed dashboard handshake blocks chat and does not reconnect in a loop', async t => {
  const { client, first, calls } = await fixture(t)
  const pending = client.request('session.create')
  const socket = await first
  socket.send(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: {
    type: 'gateway.ready', payload: { session_authority: 'false' },
  } }))
  await assert.rejects(pending, /invalid dashboard handshake/)
  assert.ok(calls.every(f => f.method === 'client.capabilities'))
  assert.doesNotMatch(client.getLogTail(), /scheduling gateway reconnect/)
})

test('a silent dashboard releases callers and never logs the ticket', async (t) => {
  const { client, first } = await fixture(t, { timeout: 150 })
  const pending = client.request('profiles.list')
  await first
  await assert.rejects(pending, /did not become ready/)
  assert.doesNotMatch(client.getLogTail(), /private-/)
})

test('local one-use grants still describe and create without a gateway.ready announcement', async (t) => {
  const { client, calls, first } = await fixture(t, { local: true })
  await first
  await client.request('session.create')
  assert.equal(calls[0].method, 'runtime.describe')
  assert.equal(calls.at(-1)?.params.profile, undefined)
})

test('a superseded attach bounds private deltas and retains approvals and receipts across a gap', async t => {
  const client = new GatewayClient({ source: 'gui', client: {name: 'hq-bot', version: '2'},
    connect: async () => { throw Error('No network in this test') } })
  t.after(() => client.kill())
  client.isCanonical = true
  const seen: string[] = []
  client.on('event', e => seen.push(e.type))
  client.drain()
  await Promise.resolve()
  const emit = (type: string, seq: number, payload = {}) =>
    Reflect.get(client,'publishWire').call(client,{type, seq, payload, session_id:'proof', replay_epoch:'epoch'})
  const first = client.holdAttach('proof')
  emit('approval.request', 1, {prompt_id: 'check'})
  const privateBody = 'a'.repeat(16384)
  for (let i = 2; i < 10002; i++) emit('message.delta', i, {display_content: 'x', text: privateBody})
  const next = client.holdAttach('proof')
  emit('message.complete', 10002, {text:'Done'})
  assert.equal(next?.frames.length, 2)
  client.settleAttach(first)
  assert.equal(seen.length,0)
  client.settleAttach(next, {replay_epoch:'epoch', last_sequence:0})
  assert.deepEqual(seen, ['session.replay_gap','approval.request','message.complete'])
})

test('overlapping canonical attaches preserve each chat’s own frames and fence', async t => {
  const client = new GatewayClient({ source: 'gui', client: { name: 'hq-bot', version: '2' },
    connect: async () => { throw Error('No network in this test') } })
  t.after(() => client.kill())
  client.isCanonical = true
  const seen: string[] = []
  client.on('event', e => seen.push(e.session_id + '-' + e.seq))
  client.drain()
  await Promise.resolve()
  const pending = Array.from({length: 64}, (_, i) => client.holdAttach(String(i)))
  for (let i=0;i<64;i++) {
    for (const seq of [7,8]) {
      Reflect.get(client, 'publishWire').call(client, {
        type: 'message.delta', session_id: String(i), replay_epoch:'e', seq, payload: { text: 'ok' },
      })
    }
  }
  assert.equal(seen.length,0)
  for(const hold of pending.reverse()) client.settleAttach(hold,{replay_epoch:'e',last_sequence:7})
  assert.deepEqual(seen,pending.map(hold=>hold!.sid+'-8'))
})

test('remote attach allows private-network http:// as ws://, rejects unexpected redirects as terminal, and honors networkProxy hooks', async (t) => {
  for (const [input, expectedOrigin] of [
    ['http://127.0.0.1:9119', 'ws://127.0.0.1:9119'],
    ['http://192.168.1.20:9119/sub', 'ws://192.168.1.20:9119'],
    ['http://100.64.0.9:9119', 'ws://100.64.0.9:9119'],
    ['http://studio.tailnet.ts.net:9119', 'ws://studio.tailnet.ts.net:9119'],
  ] as const) {
    const grant = await remoteAttach(input, 'default', async () => Response.json({ ticket: 'lan-ticket' }))
    const u = new URL(grant.url)
    assert.equal(u.origin, expectedOrigin)
    assert.equal(u.protocol, 'ws:')
    assert.equal(u.searchParams.get('ticket'), 'lan-ticket')
  }

  await assert.rejects(
    remoteAttach('http://gateway', 'default', async () => assert.fail('must not fetch')),
    (err: unknown) => err instanceof GatewayConfigurationError,
  )

  await assert.rejects(
    remoteAttach(base, 'default', async () => new Response(null, { status: 302, headers: { location: 'https://login.example/' } })),
    (err: unknown) => err instanceof GatewayConfigurationError && /redirected/i.test(err.message),
  )

  if (process.platform === 'darwin') {
    const dir = mkdtempSync(join(tmpdir(), 'hq-remote-proxy-'))
    const key = join(dir, 'key.pem')
    const cert = join(dir, 'cert.pem')
    t.after(() => {
      setNetworkProxy(null)
      rmSync(dir, { recursive: true, force: true })
    })
    execFileSync('/usr/bin/openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1',
    ], { stdio: 'ignore' })
    const server = createHttpsServer({ key: readFileSync(key), cert: readFileSync(cert) })
    const wss = new WebSocketServer({ server })
    let sawPath = ''
    wss.on('connection', (ws, req) => {
      sawPath = req.url ?? ''
      ws.send('proxied-ok')
      ws.close()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const port = (server.address() as { port: number }).port
    t.after(() => {
      for (const s of wss.clients) s.terminate()
      wss.close()
      server.closeAllConnections()
      server.close()
    })
    const resolvedUrls: string[] = []
    let openTlsCalls = 0
    setNetworkProxy({
      resolve: async (url) => {
        resolvedUrls.push(url)
        return 'PROXY 127.0.0.1:8888; DIRECT'
      },
      openTls: async (rule, targetHost, targetPort, tlsOpts) => {
        assert.equal(rule, 'PROXY 127.0.0.1:8888')
        assert.equal(targetHost, '127.0.0.1')
        assert.equal(targetPort, port)
        openTlsCalls++
        return await new Promise<tls.TLSSocket>((resolve, reject) => {
          const sock = tls.connect({ host: targetHost, port: targetPort, ...tlsOpts, rejectUnauthorized: false })
          sock.once('secureConnect', () => resolve(sock))
          sock.once('error', reject)
        })
      },
    })
    const grant = await remoteAttach(`https://127.0.0.1:${port}/hq`, 'default', async () =>
      Response.json({ ticket: 'secret-proxy-ticket' }),
    )
    assert.deepEqual(resolvedUrls, [`wss://127.0.0.1:${port}/hq/api/ws`])
    assert.equal(resolvedUrls[0].includes('secret-proxy-ticket'), false)
    assert.ok(grant.dashboardSocket)
    const sock = grant.dashboardSocket!()
    const reply = await new Promise<string>((resolve, reject) => {
      sock.onmessage = (ev) => resolve(String(ev.data))
      sock.onerror = () => reject(new Error('proxied ws failed'))
    })
    assert.equal(reply, 'proxied-ok')
    assert.equal(openTlsCalls, 1)
    assert.match(sawPath, /^\/hq\/api\/ws\?profile=default&ticket=secret-proxy-ticket$/)
  }
})
