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
import { unencryptedOpenClaw } from '../src/shared/openClaw'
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

test('OpenClaw addresses preserve a secure reverse proxy path and confine plaintext to loopback and private networks', () => {
  assert.equal(openClawAddress(' https://team.example:443/team/gateway '), 'wss://team.example/team/gateway')
  assert.equal(openClawAddress('http://localhost:18789'), 'ws://127.0.0.1:18789/')
  assert.equal(openClawAddress('ws://[::1]:18789'), 'ws://[::1]:18789/')
  // A home network may carry plaintext, but it is not this computer, so sign-in warns.
  for (const host of ['192.168.0.2', '10.0.0.4', '100.64.0.9', 'studio.local', '[fd00::2]']) {
    assert.equal(openClawAddress('http://' + host + ':18789'), 'ws://' + host + ':18789/')
    assert(unencryptedOpenClaw('ws://' + host + ':18789/'))
  }
  for (const address of ['ws://127.0.0.1:18789/', 'ws://[::1]:18789/', 'wss://studio.local/']) assert(!unencryptedOpenClaw(address))
  for (const raw of [
    'http://remote.example',
    'ws://localhost.example',
    'ws://203.0.113.7:18789',
    'ws://172.32.0.1:18789',
    'ws://[2001:db8::1]:18789',
    'ws://studio:18789',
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
  for (let i = 0; i < 3; i++) {
    await assert.rejects(client.connect(), (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'PROTOCOL_MISMATCH')
      assert.equal((err as { retryable?: boolean }).retryable, false)
      assert.equal((err as { nonRetryable?: boolean }).nonRetryable, true)
      return true
    })
  }
  await assert.rejects(client.connect(), (err: unknown) => {
    assert.equal((err as { code?: string }).code, 'SAVE_FAILED')
    assert.equal((err as { retryable?: boolean }).retryable, false)
    assert.equal((err as { nonRetryable?: boolean }).nonRetryable, true)
    assert.doesNotMatch(String(err), /private/)
    return true
  })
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

test('narrowed live grants persist without rotating the token and never request admin on reconnect', async (t) => {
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
    assert.deepEqual(client.credentials.scopes, expected)
    client.close()
  }
  assert.deepEqual(requested, [scopes, scopes, ['operator.sessions.read']])
})

test('scope and management downgrades persist when deviceToken is omitted', async (t) => {
  const saved: OpenClawCredentials[] = []
  const responses: Frame[] = [
    { role: 'operator', scopes: ['operator.admin'], deviceToken: 'device-keep' },
    { role: 'operator', scopes: ['operator.read'] },
    { role: 'operator', scopes: [] },
  ]
  const requested: string[][] = []
  const url = await fake(t, (ws, frame) => {
    requested.push(frame.params.scopes)
    ok(ws, frame.id, { ...hello, auth: responses.shift() })
  })
  const client = new OpenClawTransport(url, createOpenClawCredentials({ token: 'enroll', management: true }), {
    onCredentials: (next) => saved.push(next),
  })
  t.after(() => client.close())
  const admin = [...scopes, 'operator.admin']
  for (const [expected, mgmt] of [
    [admin, true],
    [['operator.read'], false],
    [[], false],
  ] as [string[], boolean][]) {
    assert.deepEqual((await client.connect()).auth.scopes, expected)
    assert.deepEqual(client.credentials.scopes, expected)
    assert.equal(Boolean(client.credentials.management), mgmt)
    assert.equal(client.credentials.deviceToken, 'device-keep')
    assert.ok(isOpenClawCredentials(client.credentials))
    client.close()
  }
  assert.deepEqual(requested, [admin, admin, ['operator.read']])
  assert.equal(saved.length, 3)
  assert.equal(saved[1].management, undefined)
  assert.deepEqual(saved[1].scopes, ['operator.read'])
  assert.deepEqual(saved[2].scopes, [])
})

test('standalone operator.pairing is accepted when explicitly granted without requesting it on enrollment', async (t) => {
  const requested: string[][] = []
  const url = await fake(t, (ws, frame) => {
    requested.push(frame.params.scopes)
    ok(ws, frame.id, {
      ...hello,
      auth: { role: 'operator', scopes: ['operator.pairing'], deviceToken: 'pairing-device' },
    })
  })
  const client = new OpenClawTransport(url, createOpenClawCredentials({ token: 'enroll' }))
  t.after(() => client.close())
  assert.deepEqual((await client.connect()).auth.scopes, ['operator.pairing'])
  assert.deepEqual(client.credentials.scopes, ['operator.pairing'])
  assert.ok(isOpenClawCredentials(client.credentials))
  client.close()
  assert.deepEqual((await client.connect()).auth.scopes, ['operator.pairing'])
  assert.deepEqual(requested, [scopes, ['operator.pairing']])
})

test('self-rotation intersects receipt.scopes with current scopes and clears management when revoked', async (t) => {
  const saved: OpenClawCredentials[] = []
  const current = createOpenClawCredentials({ token: 'one-time', management: true })
  const deviceId = openClawDeviceId(current)
  let rotatedScopes: unknown = ['operator.read', 'operator.sessions.write']
  let token = 'device-two'
  const address = await fake(t, (socket, frame) => {
    if (frame.method === 'connect') return ok(socket, frame.id, { ...hello, auth: { ...hello.auth, scopes: ['operator.admin'] } })
    ok(socket, frame.id, {
      ...frame.params,
      deviceId,
      tokenDelivery: 'in-band',
      token,
      scopes: rotatedScopes,
    })
  })
  const client = new OpenClawTransport(address, current, { onCredentials: (c) => saved.push(c) })
  t.after(() => client.close())
  await client.connect()
  rotatedScopes = [123]
  await assert.rejects(client.request('device.token.rotate', { deviceId, role: 'operator' }), { code: 'ROTATION_FAILED' })
  assert.equal(saved.length, 1)
  rotatedScopes = ['operator.admin']
  await client.request('device.token.rotate', { deviceId, role: 'operator' })
  assert.equal(client.credentials.management, true)
  assert.deepEqual(client.credentials.scopes, [...scopes, 'operator.admin'])
  rotatedScopes = ['operator.read', 'operator.sessions.write']
  token = 'device-three'
  await client.request('device.token.rotate', { deviceId, role: 'operator' })
  assert.equal(client.credentials.management, undefined)
  assert.deepEqual(client.credentials.scopes, ['operator.read'])
  assert.equal(isOpenClawCredentials(client.credentials), true)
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
  assert.equal(progress.length, 1)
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

test('UNAVAILABLE errors preserve retry metadata without leaking raw text and retry only startup reads once', async (t) => {
  const counts = new Map<string, number>()
  const url = await fake(t, (ws, { method, id }) => {
    if (method === 'connect') return ok(ws, id, hello)
    const n = (counts.get(method) ?? 0) + 1
    counts.set(method, n)
    if (method === 'plugin.demo.list' && n === 2) return ok(ws, id, { items: ['ready'] })
    const startup = method !== 'tools.invoke'
    send(ws, {
      type: 'res',
      id,
      ok: false,
      error: {
        code: 'UNAVAILABLE',
        message: 'secret-plugin-internal-error',
        retryable: true,
        retryAfterMs: startup ? 60 : 1000,
        details: startup ? { reason: 'startup-sidecars', method } : { reason: 'plugin-reload' },
      },
    })
  })
  const client = new OpenClawTransport(url, createOpenClawCredentials())
  t.after(() => client.close())
  await client.connect()

  // Idempotent startup read retries once and succeeds when startup finishes.
  assert.deepEqual(await client.request('plugin.demo.list'), { items: ['ready'] })
  assert.equal(counts.get('plugin.demo.list'), 2)

  // Persistent startup UNAVAILABLE on a read stops after 1 retry and surfaces clean startup copy.
  await assert.rejects(client.request('skills.status'), (err: unknown) => {
    const e = err as { code?: string; retryable?: boolean; retryAfterMs?: number; reason?: string; message?: string }
    assert.equal(e.code, 'UNAVAILABLE')
    assert.equal(e.retryable, true)
    assert.equal(e.retryAfterMs, 60)
    assert.equal(e.reason, 'startup-sidecars')
    assert.match(e.message ?? '', /starting its plugins/i)
    assert.doesNotMatch(e.message ?? '', /secret-plugin/)
    return true
  })
  assert.equal(counts.get('skills.status'), 2)

  // Non-read mutations and tool invocations NEVER retry, even when retryable: true.
  for (const method of ['chat.send', 'tools.invoke', 'sessions.patch']) {
    await assert.rejects(client.request(method), (err: unknown) => {
      const e = err as { code?: string; retryable?: boolean; retryAfterMs?: number; message?: string }
      assert.equal(e.code, 'UNAVAILABLE')
      assert.equal(e.retryable, true)
      assert.equal(e.retryAfterMs, method === 'tools.invoke' ? 1000 : 60)
      assert.doesNotMatch(e.message ?? '', /secret-plugin/)
      return true
    })
    assert.equal(counts.get(method), 1)
  }
})

test('post-handshake terminal auth errors preserve retryable: false and nonRetryable: true', async (t) => {
  const errors = [
    { code: 'UNAUTHORIZED', message: 'revoked' },
    { code: 'UNAUTHORIZED', details: { code: 'TOKEN_REVOKED' } },
    { code: 'INVALID_REQUEST', details: { code: 'DEVICE_TOKEN_REQUIRED' } },
    { code: 'INVALID_REQUEST', details: { code: 'PROTOCOL_MISMATCH' } },
    { code: 'INVALID_REQUEST', details: { code: 'AUTH_TOKEN_MISMATCH' } },
    { code: 'INVALID_CREDENTIALS', message: 'bad' },
  ]
  const expected = [
    'UNAUTHORIZED',
    'UNAUTHORIZED',
    'DEVICE_TOKEN_REQUIRED',
    'PROTOCOL_MISMATCH',
    'UNAUTHORIZED',
    'INVALID_CREDENTIALS',
  ]
  const address = await fake(t, (socket, frame) => {
    if (frame.method === 'connect') return ok(socket, frame.id, hello)
    send(socket, { type: 'res', id: frame.id, ok: false, error: errors.shift() })
  })
  const client = new OpenClawTransport(address, createOpenClawCredentials())
  t.after(() => client.close())
  await client.connect()
  for (const code of expected) {
    await assert.rejects(client.request('agents.list'), (err: unknown) => {
      assert.equal((err as { code?: string }).code, code)
      assert.equal((err as { retryable?: boolean }).retryable, false)
      assert.equal((err as { nonRetryable?: boolean }).nonRetryable, true)
      return true
    })
  }
})
