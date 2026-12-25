import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { WebSocketServer } from 'ws'
import { toBot } from '../src/shared/identity'
import { openClawSetup } from '../src/shared/openClaw'
import { GatewayAccounts } from '../electron/accounts'
import { openClawClient, openClawOperations, OpenClawSignIn } from '../electron/openClawAccount'
import { OpenClawProfiles } from '../electron/openClawProfiles'
import {
  createOpenClawCredentials,
  openClawAddress,
  openClawDeviceId,
  OpenClawTransport,
} from '../electron/openClawTransport'
import { assertPrivate } from './support/platform'

const hermes = {
  base: 'https://studio.example.invalid/team',
  userId: 'fictional-hermes-login',
  accessToken: 'fictional-access',
  refreshToken: 'fictional-refresh',
  obtainedAt: 1000,
  expiresAt: 3000,
}
const base = openClawAddress(hermes.base)
const device = () => ({ privateKey: createOpenClawCredentials().privateKey, deviceToken: randomUUID() })

function vault(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hq-claw-accounts-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  // Only opaque references survive on disk. The plaintext lives in this test process.
  const records = new Map<string, string>()
  const cipher = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    encryptString(plain: string) {
      const key = randomUUID()
      records.set(key, plain)
      return Buffer.from(key)
    },
    decryptString(bytes: Buffer) {
      const plain = records.get(bytes.toString())
      if (!plain) throw Error('Unknown test record')
      return plain
    },
  }
  const file = join(root, 'gateways.bin')
  const open = () => new GatewayAccounts(root, cipher)
  return { root, file, open, cipher }
}

test('OpenClaw device grants and Hermes logins on the same host restore to independent HQ accounts', (t) => {
  const { file, open } = vault(t)
  const app = open()
  const remote = app.add(hermes, 'Hermes')
  const first = device(),
    second = device()
  const studio = app.addOpenClaw(base, first, 'Studio')
  const personal = app.addOpenClaw(base, second, 'Personal')
  assert.equal(new Set([remote, studio, personal]).size, 3)
  assertPrivate(file)
  const disk = readFileSync(file, 'utf8')
  assert.match(disk, /^[a-f\d-]{36}$/)
  const restored = open()
  assert.deepEqual(restored.list(), {
    active: personal,
    gateways: [
      { id: personal, name: 'Personal', base, engine: 'openclaw' },
      { id: studio, name: 'Studio', base, engine: 'openclaw' },
      { id: remote, name: 'Hermes', base: hermes.base },
    ],
  })
  assert.deepEqual(restored.openClaw(studio), { base, device: first })
  assert.deepEqual(restored.openClaw(personal), { base, device: second })
  assert.deepEqual(restored.identity(personal), { user: 'This Mac', provider: 'OpenClaw' })
  assert.equal(restored.nativeAccount(personal), undefined)
  assert.equal(restored.isOpenClaw(remote), false)
  assert.equal(restored.isOpenClaw(''), false)
  assert.equal(restored.isOpenClaw(studio), true)
  assert.throws(() => restored.session(studio), /Hermes/)
  assert.throws(() => restored.openClaw(remote), /OpenClaw/)
  assert.throws(() => restored.addOpenClaw(base, first, '', remote), /OpenClaw/)
  assert.equal(restored.add({ ...hermes, accessToken: 'a-new-grant' }, ''), remote)
  assert.equal(open().openClaw(studio).device.deviceToken, first.deviceToken)
})

test('only the current device can rotate its grant, even across rename, reauthentication and removal', (t) => {
  const { open } = vault(t)
  const app = open()
  const first = device()
  const id = app.addOpenClaw(base, first, 'Studio')
  const prior = app.openClaw(id)
  const other = app.add(hermes, 'Hermes')
  app.rename(id, 'Design')
  assert.throws(() => app.addOpenClaw(base, device(), '', id))
  assert.throws(() => app.addOpenClaw(base + '/other', first, '', id))
  assert.throws(() => app.rotateOpenClaw(id, prior, device()))
  const newDevice = { ...first, deviceToken: 'next-device-grant' }
  const updated = app.rotateOpenClaw(id, prior, newDevice)
  assert.equal(open().list().active, other)
  assert.equal(open().name(id), 'Design')
  assert.throws(() => app.rotateOpenClaw(id, prior, first))
  assert.deepEqual(open().openClaw(id).device, newDevice)
  const fresh = { ...first, deviceToken: 'after-reauth' }
  assert.equal(app.addOpenClaw(base, fresh, '', id), id)
  assert.throws(() => app.rotateOpenClaw(id, updated, newDevice))
  assert.deepEqual(open().openClaw(id).device, fresh)
  const current = app.openClaw(id)
  app.remove(id)
  assert.throws(() => app.rotateOpenClaw(id, current, first))
  assert.deepEqual(open().list(), {
    active: '',
    gateways: [{ id: other, name: 'Hermes', base: hermes.base }],
  })
})

test('a locked or plaintext-only storage backend never replaces the saved device grant', (t) => {
  const { open, cipher, file } = vault(t)
  const app = open()
  const first = device()
  const id = app.addOpenClaw(base, first, 'Studio')
  const original = readFileSync(file)
  const prior = app.openClaw(id)
  cipher.isEncryptionAvailable = () => false
  assert.throws(() => app.rotateOpenClaw(id, prior, { ...first, deviceToken: 'failed' }))
  cipher.isEncryptionAvailable = () => true
  cipher.getSelectedStorageBackend = () => 'basic_text'
  assert.throws(() => app.addOpenClaw(base, device(), 'Unsafe'))
  assert.throws(() => open().list())
  assert.deepEqual(readFileSync(file), original)
  assert.equal(app.openClaw(id), prior)
})

test('sign-in checks secure storage before redeeming a setup code or replacing a grant', async (t) => {
  const { open, cipher, file } = vault(t)
  const app = open()
  const signIn = new OpenClawSignIn()
  const connect = t.mock.method(OpenClawTransport.prototype, 'connect', async () => {
    throw Error('Unexpected connection')
  })
  const input = {
    address: base,
    method: 'setup' as const,
    secret: JSON.stringify({ url: base, bootstrapToken: 'fictional-single-use' }),
    name: 'Studio',
  }
  const signal = new AbortController().signal
  cipher.isEncryptionAvailable = () => false
  await assert.rejects(signIn.connect(app, input, signal), /Keychain/)
  cipher.isEncryptionAvailable = () => true
  cipher.getSelectedStorageBackend = () => 'basic_text'
  await assert.rejects(signIn.connect(app, input, signal), /Keychain/)
  assert.equal(existsSync(file), false)
  cipher.getSelectedStorageBackend = () => 'keychain'
  const gateway = app.addOpenClaw(base, device(), 'Studio')
  const before = readFileSync(file)
  cipher.decryptString = () => {
    throw Error('Private storage error')
  }
  await assert.rejects(signIn.connect(app, { ...input, gateway }, signal), /Keychain/)
  await assert.rejects(signIn.connect(open(), input, signal), /Keychain/)
  assert.equal(connect.mock.callCount(), 0)
  assert.deepEqual(readFileSync(file), before)
})

test('an unencrypted private gateway needs consent before anything is sent, and only once', async (t) => {
  const { open } = vault(t)
  const app = open()
  const signIn = new OpenClawSignIn()
  const seen: string[] = []
  t.mock.method(OpenClawTransport.prototype, 'connect', async function (this: OpenClawTransport) {
    seen.push('connect')
    throw Error('Unreachable')
  })
  const signal = new AbortController().signal
  const input = { address: 'ws://192.168.0.2:18789', method: 'token' as const, secret: 'fictional-token', name: 'Studio' }
  await assert.rejects(signIn.connect(app, input, signal), /unencrypted/)
  assert.deepEqual(seen, [])
  await assert.rejects(signIn.connect(app, { ...input, cleartext: true }, signal), /Unreachable/)
  await assert.rejects(signIn.connect(app, { ...input, address: 'ws://studio.example.com', cleartext: true }, signal), /wss:/)
  assert.equal(seen.length, 1)
  // Signing in again to the saved address was accepted before.
  const gateway = app.addOpenClaw(openClawAddress(input.address), device(), 'Studio')
  await assert.rejects(signIn.connect(app, { ...input, gateway }, signal), /Unreachable/)
  assert.equal(open().list().gateways[0].base, 'ws://192.168.0.2:18789/')
})

test('legacy overrides cannot shadow gateway identity or survive a local edit',async t=>{
  const {root,cipher}=vault(t)
  const path=join(root,'bot-appearance.bin')
  writeFileSync(path,cipher.encryptString(JSON.stringify({maple:{name:'Old',photoData:null,pinned:true}})))
  const profiles=new OpenClawProfiles(root,cipher)
  const bot={...toBot({name:'maple',path:'',display_name:'Maple'}),photo:true}
  assert.deepEqual(profiles.apply([bot]),[{...bot,pinned:true}])
  const update=t.mock.fn(async()=>({name:'Fern'}))
  await assert.rejects(profiles.save(bot.id,{name:' '},update))
  await assert.rejects(profiles.save(bot.id,{name:'Fern',description:'New'},async()=>{throw Error('Refused')}))
  assert.equal(update.mock.callCount(),0)
  assert.equal(profiles.apply([bot])[0].description,bot.description)
  const result=await profiles.save(bot.id,{name:'Fern',description:'Note'},update)
  assert.equal(update.mock.callCount(),1)
  assert.equal(result.name,'Fern')
  assert.deepEqual(JSON.parse(cipher.decryptString(readFileSync(path))),{maple:{description:'Note',pinned:true}})
  assert.equal(profiles.apply([{...bot,name:'Changed elsewhere'}])[0].name,'Changed elsewhere')
})

test('unreadable local appearance settings preserve the live roster and block destructive edits', (t) => {
  const { root, cipher } = vault(t)
  const profiles = new OpenClawProfiles(root, cipher)
  const bot = toBot({ name: 'maple', path: '', display_name: 'Maple' })
  profiles.apply([bot])
  profiles.edit(bot.id, { description: 'Notebook', pinned: true })
  const file = join(root, 'bot-appearance.bin')
  const before = readFileSync(file)
  cipher.isEncryptionAvailable = () => false
  const live = { ...bot, preview: 'A new message' }
  assert.deepEqual(profiles.apply([live]), [live])
  assert.throws(() => profiles.edit(bot.id, { name: 'Replacement' }))
  assert.deepEqual(readFileSync(file), before)
  cipher.isEncryptionAvailable = () => true
  assert.deepEqual(profiles.apply([live]), [{ ...live, description: 'Notebook', pinned: true }])
  writeFileSync(file, 'damaged')
  const reopened = new OpenClawProfiles(root, cipher)
  assert.deepEqual(reopened.apply([live]), [live])
  assert.throws(() => reopened.edit(bot.id, { pinned: false }))
  assert.equal(readFileSync(file, 'utf8'), 'damaged')
})

test('shared tokens and passwords can never be saved, including as a device rotation', (t) => {
  const { open, file } = vault(t)
  const app = open()
  const grant = device()
  const id = app.addOpenClaw(base, grant, 'Studio')
  const snapshot = readFileSync(file)
  for (const bootstrap of [
    { token: 'fictional-shared-token' },
    { password: 'fictional-shared-password' },
    { bootstrapToken: 'fictional-bootstrap' },
  ]) {
    const incoming = { privateKey: grant.privateKey, ...bootstrap }
    assert.throws(() => app.addOpenClaw(base, incoming, ''))
    assert.throws(() => app.addOpenClaw(base, incoming, '', id))
    assert.throws(() => app.rotateOpenClaw(id, app.openClaw(id), incoming))
    assert.throws(() => app.rotateOpenClaw(id, app.openClaw(id), { ...grant, ...bootstrap }))
  }
  assert.deepEqual(readFileSync(file), snapshot)
})

test('an approved pairing stores only the device grant, then the account client persists rotation before roster access', async (t) => {
  const { open, cipher, file } = vault(t)
  const app = open()
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  t.after(async () => {
    for (const ws of server.clients) ws.terminate()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const seen: string[] = []
  const signIn = new OpenClawSignIn()
  const password = 'fictional-shared-password'
  const input = {
    address: 'ws://127.0.0.1:' + address.port,
    method: 'password' as const,
    secret: password,
    name: 'Studio',
  }
  const signal = AbortSignal.timeout(10000)
  let credentials: unknown
  server.on('connection', (ws) => {
    const send = (frame: unknown) => ws.send(JSON.stringify(frame))
    send({ type: 'event', event: 'connect.challenge', payload: { nonce: randomUUID(), ts: Date.now() } })
    ws.on('message', (data) => {
      const { id, method, params } = JSON.parse(data.toString())
      const reply = (payload: unknown) => send({ type: 'res', id, ok: true, payload })
      if (method === 'connect') {
        seen.push(params.device.id)
        credentials = params.auth
        if (seen.length === 1) return send({ type: 'res', id, ok: false, error: { code: 'NOT_PAIRED' } })
        return reply({
          type: 'hello-ok',
          protocol: 4,
          auth: { role: 'operator', deviceToken: 'grant-' + seen.length },
        })
      }
      if (method === 'agents.list') return reply({ agents: [{ id: 'main', name: 'Juniper' }] })
      if (method === 'sessions.list') return reply({ sessions: [] })
      assert.fail('Unexpected gateway call')
    })
  })
  await assert.rejects(signIn.connect(app, input, signal), { code: 'PAIRING_REQUIRED' })
  assert.deepEqual(app.list(), { active: '', gateways: [] })
  const id = await signIn.connect(app, input, signal)
  await assert.rejects(
    signIn.connect(
      app,
      {
        ...input,
        method: 'setup',
        secret: JSON.stringify({ url: 'wss://wrong.invalid/', bootstrapToken: 'short-lived' }),
      },
      signal,
    ),
    /gateway address/,
  )
  assert.deepEqual(credentials, { password })
  assert.equal(seen[0], seen[1])
  assert.equal(openClawDeviceId(open().openClaw(id).device), seen[1])
  assert.ok(!cipher.decryptString(readFileSync(file)).includes(password))
  const chat = openClawClient(app, id, () => {})
  t.after(() => chat.close())
  const roster = await chat.roster()
  assert.equal(roster[0].id, 'main')
  assert.deepEqual(credentials, { deviceToken: 'grant-2' })
  assert.equal(open().openClaw(id).device.deviceToken, 'grant-3')
  assert.equal(seen[2], seen[1])
  chat.close()
  await assert.rejects(
    signIn.connect(app, { ...input, address: input.address + '/other', gateway: id }, signal),
    /address/,
  )
  assert.equal(await signIn.connect(app, { ...input, gateway: id }, signal), id)
  assert.equal(seen[3], seen[1])
  const fresh = await signIn.connect(app, input, signal)
  assert.notEqual(fresh, id)
  assert.notEqual(seen[4], seen[1])
})

test('the OpenClaw operation list excludes Hermes-only and administration tools', () => {
  for (const key of [
    'send',
    'open',
    'answer',
    'roster',
    'gatewayList',
    'gatewayUse',
    'gatewayRemove',
    'openClawAdd',
    'dockIcon',
    'shareTable',
    'macShare',
    'macShortcut',
    'cancelUpload',
  ] as const)
    assert.equal(openClawOperations.has(key), true, key)
  for (const key of [
    'terminalOpen',
    'providerKey',
    'managePlugin',
    'gatewayBackup',
    'create',
    'configure',
    'deleteBot',
    'hqImport',
    'preferenceSync',
    'instructions',
    'shells',
    'sendGroup',
    'changeBotHandle',
    'screenOpen',
    'browserLogin',
  ] as const)
    assert.equal(openClawOperations.has(key), false, key)
})

test('pairing codes use only the verified destination, reject expired and ambiguous credentials, and hide secrets in errors', () => {
  const code = {
    url: 'wss://print.invalid/studio',
    bootstrapToken: 'temporary-value',
    expiresAtMs: Date.now() + 60000,
    urls: ['wss://print.invalid/studio', 'wss://fallback.invalid'],
  }
  for (const token of [
    JSON.stringify(code),
    Buffer.from(JSON.stringify(code)).toString('base64url'),
    'OC-pair://' + Buffer.from(JSON.stringify(code)).toString('base64url'),
    Buffer.from(JSON.stringify(code)).toString('base64'),
  ]) {
    assert.deepEqual(openClawSetup(token), { address: code.url, bootstrapToken: code.bootstrapToken })
  }
  for (const value of [
    null,
    {},
    { ...code, tlsFingerprint: 'abcd' },
    { ...code, token: 'another-token' },
    { ...code, deviceToken: 'another-device' },
    { ...code, url: 'http://example.invalid' },
    { ...code, url: 'wss://print.invalid?token=temporary-value' },
    { ...code, expiresAtMs: 1 },
    { ...code, expiresAtMs: 'later' },
  ]) {
    assert.throws(
      () => openClawSetup(JSON.stringify(value)),
      (e: Error) => !e.message.includes('temporary-value'),
    )
  }
})

test('both picker sign-ins keep the active gateway across relaunch and reject a self-link', (t) => {
  const { open } = vault(t)
  const app = open()
  const owner = app.add(hermes, 'Studio')
  const from = app.add({ ...hermes, userId: 'someone-else' }, 'Office', owner)
  const claw = app.addOpenClaw(base, device(), 'Lab', undefined, true)
  assert.throws(() => app.add(hermes, 'Renamed', owner), /current gateway/)
  assert.equal(open().list().active, owner)
  assert.equal(open().name(owner), 'Studio')
  assert.equal(open().name(from), 'Office')
  assert.equal(open().name(claw), 'Lab')
  app.select('')
  app.add(hermes, 'Studio', '')
  assert.equal(open().list().active, '')
})

test('OpenClaw pairing envelopes, copied messages and links keep the encoded endpoint and restrictions', async (t) => {
  const fingerprint = 'ab'.repeat(32)
  const code = Buffer.from(JSON.stringify({ host: 'claw.example.org', tls: true, port: 443,
    bootstrapToken: 'example', tlsFingerprint: fingerprint })).toString('base64url')
  const envelope = JSON.stringify({ setupCode: code, gatewayUrl: 'wss://wrong.invalid', access: 'limited' })
  for (const raw of [envelope, 'Setup code: `' + code + '`\nGateway: wss://wrong.invalid',
      'openclaw://gateway?host=claw.example.org&tls=1&port=443&bootstrapToken=example&tlsFingerprint=' + fingerprint]) {
    const setup = openClawSetup(raw)
    assert.equal(setup.address, 'wss://claw.example.org/')
    assert.equal(setup.tlsFingerprint, Array(32).fill('AB').join(':'))
    assert.equal(setup.bootstrapToken, 'example')
  }
  assert.equal(openClawSetup(envelope).limitedAccess, true)
  assert.equal(openClawSetup('openclaw://gateway?host=claw.example.org&tls=true&password=demo').password, 'demo')
  assert.equal(openClawSetup('{"host":"claw.example.org","token":"demo"}').token, 'demo')
  for (const bad of [
    JSON.stringify({ setupCode: code, tlsFingerprint: 'cd'.repeat(32) }),
    JSON.stringify({ setupCode: code, expiresAtMs: 1 }),
    'openclaw://gateway?host=remote.example.org&tls=false&token=demo',
    'openclaw://gateway?host=claw.example.org&host=other.example.org&tls=true&token=demo',
    'openclaw://gateway?host=claw.example.org&tls=true&password=demo&token=extra',
    'Setup code: ' + code + '\nSetup code: ' + code,
  ]) assert.throws(() => openClawSetup(bad))
  const { open } = vault(t)
  await assert.rejects(new OpenClawSignIn().connect(open(), {
    name: 'Sample', address: 'wss://claw.example.org', method: 'setup', secret: envelope, management: true,
  }, new AbortController().signal), /chat access only/)
})

test('an OpenClaw gateway keeps its Cloudflare Access token through rotation, reauthentication and renaming', async (t) => {
  const { open, file } = vault(t)
  const app = open()
  const access = { client: 'fixture-client', secret: 'fixture-secret' }
  const first = device()
  const id = app.addOpenClaw(base, first, 'Studio', undefined, false, access)
  const row = () => app.list().gateways.find((g) => g.id === id)!
  assert.equal(row().access, true)
  app.rotateOpenClaw(id, app.openClaw(id), { ...first, deviceToken: 'next' })
  app.rename(id, 'Workshop')
  assert.deepEqual([open().openClaw(id).access, open().openClaw(id).device.deviceToken], [access, 'next'])
  // Only the client ID changes. The saved secret stays, and is never read back by a window.
  await app.setAccess(id, { client: 'other-client' })
  assert.deepEqual(app.access(id), { client: 'other-client', secret: 'fixture-secret' })
  assert(!JSON.stringify(app.list()).includes('fixture-secret') && !readFileSync(file).includes('fixture-secret'))
  await app.setAccess(id, null)
  assert.equal(row().access, undefined)
  await assert.rejects(app.setAccess(id, { client: 'half' }), /client ID and secret/)
  const plain = app.addOpenClaw('ws://192.168.1.20:18789/', device(), 'Home')
  assert.throws(() => app.addOpenClaw('ws://192.168.1.21:18789/', device(), 'Home', undefined, false, access), /Incomplete/)
  await assert.rejects(app.setAccess(plain, access), /doesn’t use/)
  assert(openClawOperations.has('gatewayAccess'))
})
