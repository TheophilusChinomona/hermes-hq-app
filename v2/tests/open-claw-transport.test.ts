import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createHttpsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import tls from 'node:tls'
import { WebSocketServer, type WebSocket } from 'ws'
import { setNetworkProxy } from '../electron/networkProxy'
import { observerUrl, socket as openLiveSocket } from '../electron/claw/liveSocket'
import type { Page as ClawPage } from '../electron/claw/page'
import {
  classifyOpenClawConnectError,
  createOpenClawCredentials,
  isOpenClawCredentials,
  openClawAddress,
  openClawDeviceId,
  OpenClawTransport,
  type OpenClawCredentials,
} from '../electron/openClawTransport'

type Frame = Record<string, any>
const challenge = { nonce: 'fictional-nonce', ts: Date.now() - 1000 }
const hello = {
  type: 'hello-ok',
  protocol: 4,
  auth: { role: 'operator', deviceToken: 'device-one', scopes: ['operator.read', 'operator.write'] },
}
const scopes = ['operator.read', 'operator.write', 'operator.approvals', 'operator.questions']
const send = (ws: WebSocket, frame: Frame) => ws.send(JSON.stringify(frame))
const ok = (ws: WebSocket, id: string, payload: unknown) => send(ws, { type: 'res', id, ok: true, payload })

async function fake(
  t: TestContext,
  respond: (socket: WebSocket, frame: Frame) => void,
  payload: Frame = challenge,
) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  t.after(async () => {
    for (const ws of server.clients) ws.terminate()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  server.on('connection', (ws) => {
    ws.on('message', (data) => respond(ws, JSON.parse(data.toString())))
    send(ws, { type: 'event', event: 'connect.challenge', payload })
  })
  return 'ws://127.0.0.1:' + address.port
}

test('OpenClaw addresses preserve a secure reverse proxy path and confine plaintext to loopback', () => {
  assert.equal(openClawAddress(' https://team.example:443/team/gateway '), 'wss://team.example/team/gateway')
  assert.equal(openClawAddress('http://localhost:18789'), 'ws://127.0.0.1:18789/')
  assert.equal(openClawAddress('ws://[::1]:18789'), 'ws://[::1]:18789/')
  for (const raw of [
    'http://remote.example',
    'ws://localhost.example',
    'ws://192.168.0.2:18789',
    'wss://user:fictional-password@team.example',
    'wss://team.example?token=fictional-password',
    'wss://team.example/#fictional-password',
    'file:///temp',
    'wss:///bad',
    'wss://host\\path',
    'wss://host:0',
  ]) {
    assert.throws(() => openClawAddress(raw), {
      code: 'INVALID_ADDRESS',
      message: /^(?!.*fictional-password)/,
    })
  }
})

test('no sign-in or queued RPC is sent before a valid challenge', async (t) => {
  let sent = false
  for (const payload of [
    { nonce: 'missing-ts' },
    { ...challenge, ts: -1 },
    { ...challenge, ts: 0.2 },
    { ...challenge, ts: Date.now() + 3600000 },
    { ...challenge, nonce: ' ' },
    { ...challenge, nonce: 'nonce|part' },
  ]) {
    const url = await fake(
      t,
      () => {
        sent = true
      },
      payload,
    )
    const client = new OpenClawTransport(url, createOpenClawCredentials({ token: 'secret' }))
    await assert.rejects(client.connect(), { code: 'BAD_CHALLENGE' })
    assert.equal(client.ready, false)
  }
  assert.equal(sent, false)
})

test('pairing can be retried with the same key and errors never echo gateway text or unsafe IDs', async (t) => {
  const attempts: string[] = []
  const url = await fake(t, (ws, frame) => {
    attempts.push(frame.params.device.id)
    if (attempts.length === 4) return ok(ws, frame.id, hello)
    const requestId = attempts.length === 1 ? 'pair-demo-42' : 'not-an-id\nfictional-password'
    send(ws, {
      type: 'res',
      id: frame.id,
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'fictional-password',
        details:
          attempts.length < 3 ? { code: 'PAIRING_REQUIRED', requestId } : { code: 'AUTH_TOKEN_MISMATCH' },
      },
    })
  })
  const client = new OpenClawTransport(url, createOpenClawCredentials({ password: 'fictional-password' }))
  t.after(() => client.close())
  await assert.rejects(client.connect(), { code: 'PAIRING_REQUIRED', message: /pair-demo-42/ })
  await assert.rejects(client.connect(), {
    code: 'PAIRING_REQUIRED',
    message: /^(?!.*(?:fictional|not-an-id))/,
  })
  await assert.rejects(client.connect(), { code: 'UNAUTHORIZED', message: /^(?!.*fictional)/ })
  await client.connect()
  assert.equal(new Set(attempts).size, 1)
  assert.equal(client.ready, true)
})

test('an unexpected protocol, wrong role or failed grant handoff cannot establish a session', async (t) => {
  const invalid = [
    { ...hello, protocol: 3 },
    { ...hello, type: 'hello' },
    { ...hello, auth: { ...hello.auth, role: 'node' } },
    hello,
  ]
  const url = await fake(t, (ws, frame) => ok(ws, frame.id, invalid.shift()))
  const client = new OpenClawTransport(url, createOpenClawCredentials({ token: 'fictional' }), {
    onCredentials() {
      throw Error('Keychain details should stay private')
    },
  })
  for (let i = 0; i < 3; i++) await assert.rejects(client.connect(), { code: 'PROTOCOL_MISMATCH' })
  await assert.rejects(client.connect(), { code: 'SAVE_FAILED', message: /^(?!.*private)/ })
  assert.equal(client.credentials.deviceToken, undefined)
  assert.equal(client.ready, false)
})

test('RPC correlation, size limits, timeout, disconnect and reconnect never replay a chat send', async (t) => {
  const requests: string[] = []
  let first: string
  const url = await fake(t, (ws, { method, id }) => {
    if (method === 'connect') return ok(ws, id, { ...hello, policy: { maxPayload: 250 } })
    requests.push(method)
    if (method === 'agents.list') first = id
    if (method === 'sessions.list') {
      ok(ws, id, 2)
      ok(ws, first, 1)
    }
    if (method === 'chat.history')
      send(ws, {
        type: 'res',
        id,
        ok: false,
        error: { code: 'INVALID_REQUEST', message: 'fictional-password' },
      })
    if (method === 'chat.send') ws.close(1000, 'fictional-password')
  })
  let disconnected = 0
  const client = new OpenClawTransport(url, createOpenClawCredentials(), {
    onClose() {
      disconnected++
    },
  })
  t.after(() => client.close())
  await client.connect()
  assert.deepEqual(
    await Promise.all([client.request('agents.list'), client.request('sessions.list')]),
    [1, 2],
  )
  await assert.rejects(client.request('chat.send', { message: 'é'.repeat(110) }), { code: 'TOO_LARGE' })
  await assert.rejects(client.request('chat.history'), {
    code: 'INVALID_REQUEST',
    message: /^(?!.*fictional)/,
  })
  await assert.rejects(client.request('models.list', {}, 25), { code: 'TIMEOUT' })
  await assert.rejects(client.request('chat.send'), { code: 'CONNECTION_LOST', message: /^(?!.*fictional)/ })
  assert.equal(disconnected, 1)
  assert.equal(client.ready, false)
  await client.connect()
  client.close()
  assert.deepEqual(requests, ['agents.list', 'sessions.list', 'chat.history', 'models.list', 'chat.send'])
  assert.equal(disconnected, 1)
})

test('ordered events ignore duplicates and a sequence gap preserves terminal chat before reconnect', async (t) => {
  const seen: string[] = []
  const url = await fake(t, (ws, { method, id }) => {
    if (method === 'connect') return ok(ws, id, hello)
    for (const [seq, state] of [
      [3, 'delta'],
      [3, 'duplicate'],
      [2, 'stale'],
      [4, 'next'],
      [7, 'final'],
      [8, 'late'],
    ])
      send(ws, { type: 'event', event: 'chat', seq, payload: { state } })
  })
  const client = new OpenClawTransport(url, createOpenClawCredentials(), {
    onEvent: (name, payload) => seen.push(name + ' ' + (payload as Frame).state),
    onGap: () => seen.push('gap'),
    onClose: () => seen.push('closed'),
  })
  t.after(() => client.close())
  await client.connect()
  await assert.rejects(client.request('chat.send'), { code: 'CONNECTION_LOST' })
  assert.deepEqual(seen, ['chat delta', 'chat next', 'chat final', 'gap', 'closed'])
})

test('saved keys have a stable per-device fingerprint, even when updating shared credentials', () => {
  const created = createOpenClawCredentials({ token: 'first' })
  const id = openClawDeviceId(created)
  assert.ok(isOpenClawCredentials(JSON.parse(JSON.stringify(created))))
  assert.notEqual(id, openClawDeviceId(createOpenClawCredentials({ token: 'first' })))
  assert.equal(
    id,
    openClawDeviceId(createOpenClawCredentials({ privateKey: created.privateKey, password: 'next' })),
  )
  for (const value of [
    null,
    {},
    { ...created, privateKey: 'a'.repeat(64) },
    { ...created, privateKey: '' },
    { ...created, password: 'second' },
    { ...created, bootstrapToken: 'setup' },
    { privateKey: created.privateKey, bootstrapToken: 'setup', password: 'second' },
    { privateKey: created.privateKey, bootstrapToken: 'setup', deviceToken: 'second' },
    { privateKey: created.privateKey, bootstrapToken: '' },
    { ...created, token: [] },
    { ...created, token: '\n' },
    { privateKey: created.privateKey, deviceToken: 'fresh', scopes: ['operator.admin'] },
  ])
    assert.equal(isOpenClawCredentials(value), false)
})

test('Multi-role pairing selects only the operator and never overrides an explicit empty grant', async (t) => {
  const node = { role: 'node', deviceToken: 'node-only', scopes: ['operator.admin'] }
  const operator = { role: 'operator', deviceToken: 'operator-only', scopes: ['operator.read'] }
  const auths = [
    { role: 'operator', deviceTokens: [node, operator] },
    { role: 'operator', scopes: [], deviceTokens: [node, operator] },
    { role: 'operator', deviceTokens: [node] },
  ]
  const url = await fake(t, (ws, frame) => ok(ws, frame.id, { ...hello, auth: auths.shift() }))
  const client = new OpenClawTransport(url, createOpenClawCredentials({ bootstrapToken: 'setup' }))
  t.after(() => client.close())
  for (const expected of [operator.scopes, [], []]) {
    assert.deepEqual((await client.connect()).auth.scopes, expected)
    assert.equal(client.credentials.deviceToken, operator.deviceToken)
    client.close()
  }
})

test('live permissions stay distinct from the persisted grant and never request admin on reconnect', async (t) => {
  const grants = [['operator.admin'], ['operator.sessions.read'], []]
  const requested: string[][] = []
  const url = await fake(t, (ws, frame) => {
    requested.push(frame.params.scopes)
    ok(ws, frame.id, {
      ...hello,
      auth: { role: 'operator', scopes: grants.shift(), deviceToken: 'same-token' },
    })
  })
  const client = new OpenClawTransport(url, createOpenClawCredentials({ token: 'enroll' }))
  t.after(() => client.close())
  for (const expected of [scopes, ['operator.sessions.read'], []]) {
    assert.deepEqual((await client.connect()).auth.scopes, expected)
    assert.deepEqual(client.credentials.scopes, scopes)
    client.close()
  }
  assert.deepEqual(requested, [scopes, scopes, scopes])
})

test('v4 signs the current nonce with a v3 device proof and reconnects using only the scoped grant', async (t) => {
  const attempts: Frame[] = []
  const url = await fake(t, (ws, frame) => {
    attempts.push(frame)
    const auth = { ...hello.auth, deviceToken: 'device-' + attempts.length }
    ok(ws, frame.id, { ...hello, auth })
  })
  const initial = createOpenClawCredentials({ token: 'shared-token' })
  const saved: OpenClawCredentials[] = []
  const client = new OpenClawTransport(url, initial, { onCredentials: (device) => saved.push(device) })
  t.after(() => client.close())
  assert.equal(client.ready, false)
  await assert.rejects(client.request('agents.list'), { code: 'NOT_CONNECTED' })
  const [first, second] = await Promise.all([client.connect(), client.connect()])
  assert.equal(attempts.length, 1)
  assert.equal(first, second)
  assert.doesNotMatch(JSON.stringify(first), /shared-token|device-1/)
  assert.equal(client.ready, true)
  assert.deepEqual(saved, [
    { privateKey: initial.privateKey, deviceToken: 'device-1', scopes: hello.auth.scopes },
  ])
  client.close()
  await client.connect()
  assert.equal(client.credentials.deviceToken, 'device-2')
  assert.equal(attempts.length, 2)
  const password = new OpenClawTransport(
    url,
    createOpenClawCredentials({ privateKey: initial.privateKey, password: 'a password' }),
  )
  t.after(() => password.close())
  await password.connect()
  assert.equal(password.credentials.password, undefined)
  const setup = new OpenClawTransport(
    url,
    createOpenClawCredentials({ privateKey: initial.privateKey, bootstrapToken: 'setup-code' }),
  )
  t.after(() => setup.close())
  await setup.connect()
  assert.equal(setup.credentials.bootstrapToken, undefined)
  setup.close()
  await setup.connect()
  assert.deepEqual(
    attempts.map((r) => r.params.auth),
    [
      { token: 'shared-token' },
      { deviceToken: 'device-1' },
      { password: 'a password' },
      { bootstrapToken: 'setup-code' },
      { deviceToken: 'device-4' },
    ],
  )
  for (const [i, frame] of attempts.entries()) {
    const p = frame.params
    const { device, client, role, auth } = p
    assert.equal(frame.method, 'connect')
    assert.equal(frame.type, 'req')
    assert.deepEqual([...p.caps].sort(), ['agent-kind','approvals','exec-approvals','skill-curator-live-inventory',
      'terminal-offset-seq','terminal-session-metadata','terminal-upload-path-style','tool-events','usage-refreshing'])
    assert.equal(p.minProtocol, 4)
    assert.equal(p.maxProtocol, 4)
    assert.equal(role, 'operator')
    assert.deepEqual(p.scopes, i === 1 || i === 4 ? hello.auth.scopes : scopes)
    assert.equal(device.signedAt, challenge.ts)
    assert.equal(device.nonce, challenge.nonce)
    assert.equal(device.id, openClawDeviceId(initial))
    assert.equal(
      device.id,
      createHash('sha256').update(Buffer.from(device.publicKey, 'base64url')).digest('hex'),
    )
    const publicKey = createPublicKey({
      format: 'jwk',
      key: { kty: 'OKP', crv: 'Ed25519', x: device.publicKey },
    })
    const proof = [
      'v3',
      device.id,
      client.id,
      'ui',
      role,
      p.scopes.join(','),
      challenge.ts,
      auth.token ?? auth.deviceToken ?? auth.bootstrapToken ?? '',
      challenge.nonce,
      process.platform,
      'desktop',
    ].join('|')
    assert.ok(verify(null, Buffer.from(proof), publicKey, Buffer.from(device.signature, 'base64url')))
    assert.doesNotMatch(JSON.stringify(frame), /privateKey/)
  }
})

test('expired setup codes get actionable errors without leaking the code', async (t) => {
  const url = await fake(t, (ws, { id }) =>
    send(ws, {
      type: 'res',
      id,
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'secret-code',
        details: { code: 'AUTH_BOOTSTRAP_TOKEN_INVALID' },
      },
    }),
  )
  const client = new OpenClawTransport(url, createOpenClawCredentials({ bootstrapToken: 'secret-code' }))
  t.after(() => client.close())
  await assert.rejects(client.connect(), {
    code: 'BOOTSTRAP_TOKEN_INVALID',
    message: /^(?!.*secret-code).*new code/,
  })
  assert.equal(client.ready, false)
})

test('only explicit management enrollment requests admin and a smaller live grant is persisted on rotation', async(t)=>{
  const grants=[['operator.admin'],['operator.admin'],['operator.read'],['operator.read']]
  const requested:string[][]=[]
  const url=await fake(t,(ws,frame)=>{
    requested.push(frame.params.scopes)
    ok(ws,frame.id,{...hello,auth:{role:'operator',scopes:grants.shift(),deviceToken:'limited-device'}})
  })
  const client=new OpenClawTransport(url,createOpenClawCredentials({token:'enroll',management:true}))
  t.after(()=>client.close())
  const admin=[...scopes,'operator.admin']
  for(const expected of [admin,admin,['operator.read'],['operator.read']]){
    assert.deepEqual((await client.connect()).auth.scopes,expected)
    assert.equal(!!client.credentials.management,expected===admin)
    assert.ok(isOpenClawCredentials(client.credentials))
    client.close()
  }
  assert.deepEqual(requested,[admin,admin,admin,['operator.read']])
})

test('only in-band operator rotation for this Mac replaces the saved grant before disconnect',async t=>{
  const saved:OpenClawCredentials[]=[]
  const current=createOpenClawCredentials({token:'one-time',management:true})
  const deviceId=openClawDeviceId(current)
  let mismatch=true,failSave=false
  const address=await fake(t,(socket,frame)=>{
    if(frame.method==='connect')return ok(socket,frame.id,{...hello,auth:{...hello.auth,scopes:['operator.admin']}})
    ok(socket,frame.id,{...frame.params,deviceId:mismatch?'other':deviceId,tokenDelivery:'in-band',token:'device-two'})
    if(!mismatch&&!failSave)socket.close()
  })
  const client=new OpenClawTransport(address,current,{onCredentials:c=>{
    if(failSave)throw Error('private failure')
    saved.push(c)
  }})
  await client.connect()
  const method='device.token.rotate'
  const params={deviceId,role:'operator'}
  const other=await client.request(method,{...params,deviceId:'other'})
  assert.doesNotMatch(JSON.stringify(other),/device-two/)
  await assert.rejects(client.request(method,params),{code:'ROTATION_FAILED'})
  mismatch=false
  failSave=true
  await assert.rejects(client.request(method,params),{code:'SAVE_FAILED'})
  assert.equal(saved.length,1)
  failSave=false
  assert.doesNotMatch(JSON.stringify(await client.request(method,params)),/device-two/)
  assert.deepEqual(saved[1],{...saved[0],deviceToken:'device-two'})
  assert.equal(saved[1].management,true)
  assert.equal(isOpenClawCredentials(saved[1]),true)
  client.close()
})

test('plugin progress is correlated before delivery and capability tokens never appear in errors',async t=>{
  const address=await fake(t,(socket,frame)=>{
    if(frame.method==='connect')return ok(socket,frame.id,hello)
    for(const requestId of ['not-ours',frame.id]){
      send(socket,{type:'event',event:'plugins.install.progress',payload:{requestId,stage:'install',status:'working',token:'private-grant'}})
    }
    send(socket,{type:'res',id:frame.id,ok:false,error:{code:'INVALID_REQUEST',message:'private-grant',details:{capabilityConsentCode:'PLUGIN_CAPABILITY_CONSENT_REQUIRED',reviewToken:'private-grant'}}})
  })
  const client=new OpenClawTransport(address,createOpenClawCredentials())
  await client.connect()
  const progress:string[]=[]
  await assert.rejects(client.request('plugins.install',{},5000,s=>progress.push(s)),e=>{
    assert.equal((e as {code:string}).code,'PLUGIN_REVIEW')
    assert.doesNotMatch(JSON.stringify(e)+String(e),/private-grant/)
    return true
  })
  assert.deepEqual(progress,['install · working'])
  client.close()
})

test('OpenClaw transport classifies TLS, Local Network, refused, DNS and HTTP upgrade errors without leaking raw text', () => {
  const wss = 'wss://claw.example.invalid:18789/'
  const tlsErr = classifyOpenClawConnectError(
    Object.assign(new Error('secret-host'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }),
    wss,
  )
  assert.equal(tlsErr.code, 'CONNECT_FAILED')
  assert.match(tlsErr.message, /TLS certificate.*Check certificate.*Keychain Access/)
  assert.doesNotMatch(tlsErr.message, /secret-host/)

  const altErr = classifyOpenClawConnectError(
    Object.assign(new Error('secret'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' }),
    wss,
  )
  assert.equal(altErr.code, 'CONNECT_FAILED')
  assert.match(altErr.message, /hostname/)

  const wrongVer = classifyOpenClawConnectError(
    Object.assign(new Error('wrong version number'), { code: 'EPROTO' }),
    wss,
  )
  assert.equal(wrongVer.code, 'CONNECT_FAILED')
  assert.match(wrongVer.message, /does not appear to speak TLS/)

  const localNet = classifyOpenClawConnectError(
    new AggregateError([Object.assign(new Error('secret'), { code: 'EHOSTUNREACH' })]),
    wss,
  )
  assert.equal(localNet.code, 'CONNECT_FAILED')
  assert.match(localNet.message, /Local Network/)

  assert.match(
    classifyOpenClawConnectError(Object.assign(new Error('x'), { code: 'EPERM' }), wss).message,
    /Local Network/,
  )
  assert.match(
    classifyOpenClawConnectError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), wss).message,
    /refused/,
  )
  assert.match(
    classifyOpenClawConnectError(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), wss).message,
    /Tailscale/,
  )
  assert.match(
    classifyOpenClawConnectError(new Error('Unexpected server response: 403'), wss).message,
    /refused the WebSocket upgrade/,
  )
  assert.match(
    classifyOpenClawConnectError(new Error('Unexpected server response: 404'), wss).message,
    /No OpenClaw WebSocket endpoint/,
  )
})

test(
  'unpinned wss:// OpenClawTransport honors networkProxy hooks when a PROXY rule is returned',
  { timeout: 15000, skip: process.platform !== 'darwin' },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-claw-proxy-'))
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
    wss.on('connection', (ws) => {
      ws.on('message', (data) => {
        const frame = JSON.parse(data.toString()) as Frame
        if (frame.method === 'connect') ok(ws, frame.id, hello)
      })
      send(ws, { type: 'event', event: 'connect.challenge', payload: { nonce: 'proxy-nonce', ts: Date.now() } })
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
    let proxyUsed = 0
    setNetworkProxy({
      resolve: async () => 'PROXY 127.0.0.1:8080',
      openTls: async (rule, targetHost, targetPort, tlsOpts) => {
        assert.equal(rule, 'PROXY 127.0.0.1:8080')
        proxyUsed++
        return await new Promise<tls.TLSSocket>((resolve, reject) => {
          const sock = tls.connect({ host: targetHost, port: targetPort, ...tlsOpts, rejectUnauthorized: false })
          sock.once('secureConnect', () => resolve(sock))
          sock.once('error', reject)
        })
      },
    })
    const client = new OpenClawTransport(`wss://127.0.0.1:${port}`, createOpenClawCredentials({ token: 'proxy-token' }))
    t.after(() => client.close())
    const reply = await client.connect()
    assert.equal(reply.protocol, 4)
    assert.equal(proxyUsed, 1)
  },
)

test(
  'unpinned OpenClaw live observer sockets honor networkProxy hooks without leaking stream tokens to PAC scripts',
  { timeout: 15000, skip: process.platform !== 'darwin' },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-claw-live-proxy-'))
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
    let sawUrl = ''
    wss.on('connection', (ws, req) => {
      sawUrl = req.url ?? ''
      ws.send('live-frame')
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
    const resolved: string[] = []
    let proxyOpens = 0
    setNetworkProxy({
      resolve: async (url) => {
        resolved.push(url)
        return 'PROXY 127.0.0.1:8080'
      },
      openTls: async (rule, targetHost, targetPort, tlsOpts) => {
        assert.equal(rule, 'PROXY 127.0.0.1:8080')
        proxyOpens++
        return await new Promise<tls.TLSSocket>((resolve, reject) => {
          const sock = tls.connect({ host: targetHost, port: targetPort, ...tlsOpts, rejectUnauthorized: false })
          sock.once('secureConnect', () => resolve(sock))
          sock.once('error', reject)
        })
      },
    })
    const base = `wss://127.0.0.1:${port}`
    const target = observerUrl(base, '/desktop/observe?token=secret-stream-token')
    assert.ok(target)
    const ac = new AbortController()
    const fakePage = {
      signal: ac.signal,
      writable: () => true,
      wire: { valid: () => true },
      host: { gateway: () => base },
    } as unknown as ClawPage
    const ws = openLiveSocket(fakePage, target, 1024 * 1024)
    t.after(() => ws.terminate())
    const msg = await new Promise<string>((resolve, reject) => {
      ws.once('message', (data) => resolve(data.toString()))
      ws.once('error', reject)
    })
    assert.equal(msg, 'live-frame')
    assert.deepEqual(resolved, [`wss://127.0.0.1:${port}/desktop/observe`])
    assert.equal(resolved[0].includes('secret-stream-token'), false)
    assert.equal(proxyOpens, 1)
    assert.equal(sawUrl, '/desktop/observe?token=secret-stream-token')
  },
)
