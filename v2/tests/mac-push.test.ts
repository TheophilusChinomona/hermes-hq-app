import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MacPush, type PushNative } from '../electron/macPush'
import type { GatewayHttp, HttpRequest } from '../electron/gatewayHttp'
import type { RestoredAlert } from '../electron/notificationRoutes'
import type { GatewaySnapshot } from '../src/shared/gateways'
import { callNotice } from '../src/shared/needNotices'
import { allowsRead } from '../src/shared/readOnly'

const topic = 'com.hqbot.preview2.mac'
const account = 'a'.repeat(64)
const state: GatewaySnapshot = {
  state: 'online',
  bots: [],
  markers: [
    { profile: 'jasper', mutedUntil: 0, through: 0, unread: false },
    { profile: 'atlas', mutedUntil: Number.MAX_SAFE_INTEGER, through: 0, unread: false },
  ],
  alerts: { notifications: true, disabledAlerts: ['questions'] },
}
type Body = {
  seal: string
  token: string
  topic: string
  account: string
  projectNotify?: {profile:string; session:string}[]
  macProfiles: Record<string, number>
  previews: boolean
  kinds: Record<string, boolean>
}
const clock = Date.now()
const sealPacket = (key: string, extra = {}) => {
  const buffer = Buffer.from(key, 'base64')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', buffer, iv)
  cipher.setAAD(Buffer.from('dispatch-push seal v1'))
  const payload = JSON.stringify({
    dispatch: { account, kind: 'turnDone', profile: 'jasper', session: 'chat-1', ...extra },
  })
  const box = Buffer.concat([iv, cipher.update(payload), cipher.final(), cipher.getAuthTag()]).toString(
    'base64',
  )
  return {
    at: clock,
    identifier: 'test',
    seal: { kid: createHash('sha256').update(buffer).digest('hex').slice(0, 16), v: 1, box },
  }
}
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-push-test-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text).reverse(),
    decryptString: (data: Buffer) => Buffer.from(data).reverse().toString(),
  }
  const calls: HttpRequest[] = []
  const opened: Array<{ id: string; route: RestoredAlert }> = []
  const os = {
    scope: account,
    generation: 'first',
    foreground: false,
    macKinds: undefined as string[] | undefined,
    writable: true,
    supported: true,
    ask: false,
    starts: 0,
    stops: 0,
    fail: '',
    receive: undefined as ((packet: string) => void) | undefined,
    connected: [] as string[],
    pushTopic: () => topic,
    permission: 'allowed' as 'denied' | 'allowed',
    async pushPermission(ask: boolean) {
      os.ask = ask
      return os.permission
    },
    observePush(fn: (packet: string) => void) {
      os.receive = fn
    },
    localPush(keys?: string[]) {
      if (keys) os.connected = keys
      return os.foreground
    },
    async register() {
      os.starts++
      return 'B'.repeat(64)
    },
    unregister() {
      os.stops++
    },
  }
  const http: GatewayHttp = async (q) => {
    calls.push(q)
    if (os.fail && os.fail === q.method) throw Error('secret fixture transport detail')
    return q.method ? { ok: true } : { ok: true, seal: true, macProjectNotify:true, macPushTopics: os.supported ? [topic] : [],
      ...(os.macKinds ? { macKinds: os.macKinds } : {}) }
  }
  const create = (native: PushNative = os) =>
    new MacPush(
      dir,
      cipher,
      native,
      () => os.scope,
      (id, route) => opened.push({ id, route }),
    )
  const center = create()
  const errors: string[] = []
  const bind = (gateway = 'studio', manager = center) =>
    manager.bind({
      gateway,
      scope: os.scope,
      http,
      writable: () => os.writable,
      generation: () => os.generation,
      warn: (s) => errors.push(s),
    })
  const push = bind()
  const edits = () => calls.filter((c) => c.method)
  const body = () => edits().find((q) => q.method === 'PUT')!.body as Body
  const save = join(dir, 'mac-push.bin')
  return { center, create, push, bind, os, http, calls, edits, body, opened, errors, cipher, save }
}
const tick = () => new Promise((resolve) => setImmediate(resolve))

test('Mac push is opt-in, account scoped, sealed and covers only the matching background alerts', async (t) => {
  const { push, os, calls, edits, body, save } = fixture(t)
  push.presence(state)
  await tick()
  assert.equal(calls.length, 0)
  const status = await push.set(true)
  assert(status.enabled && status.active && os.ask)
  assert(!JSON.stringify(status).includes(account))
  assert.equal(os.starts, 1)
  assert.equal(os.connected.length, 1)
  assert.equal(edits().length, 1)
  const sent = body()
  assert.equal(sent.topic, topic)
  assert.equal(sent.token, 'b'.repeat(64))
  assert.equal(sent.account, account)
  assert.equal(sent.previews, false)
  assert.deepEqual(sent.macProfiles, { jasper: 0, atlas: Number.MAX_SAFE_INTEGER })
  assert.deepEqual(sent.kinds, { turnDone: true, approval: true, input: false, task: true, outside: true })
  assert.equal(Buffer.from(sent.seal, 'base64').length, 32)
  const disk = readFileSync(save).toString()
  for (const word of [sent.seal, sent.token, 'jasper', 'studio']) assert(!disk.includes(word))
  const n = {
    profile: 'jasper',
    sid: 'chat-1',
    title: 'test',
    detail: 'fixture',
    category: 'replies' as const,
  }
  assert(push.covers(n))
  assert(!push.covers({ ...n, profile: 'atlas' }))
  assert(!push.covers({ ...n, test: true }))
  assert(!push.covers({ ...n, category: 'questions' }))
  assert(!push.covers({ ...n, category: 'tasks' }))
  os.foreground = true
  assert(!push.covers(n))
  assert(!allowsRead('macPush', { action: 'enable' }))
  assert(allowsRead('macPush', { action: 'disable' }))
  assert(allowsRead('macPush', { action: 'status' }))
})

test('cold and warm clicks validate the seal, accepted category, age, scope and generation before routing', async (t) => {
  const { push, create, opened, body, os, bind } = fixture(t)
  push.presence(state)
  await push.set(true)
  push.dispose()
  const cold = create()
  const packet = sealPacket(body().seal)
  assert(cold.activate(packet))
  assert(!cold.activate(packet))
  const stats=bind('studio',cold)
  assert.equal(stats.state().opened,1)
  cold.observe()
  os.receive!(
    JSON.stringify(sealPacket(body().seal, { kind: 'approval', token: 'do not approve', request: 'r' })),
  )
  assert.deepEqual(
    opened.map((x) => x.id),
    ['studio', 'studio'],
  )
  assert.deepEqual(opened[1].route, {
    generation: 'first',
    profile: 'jasper',
    sid: 'chat-1',
    category: 'approvals',
  })
  for (const extra of [
    { profile: 'atlas' },
    { profile: 'removed' },
    { kind: 'input' },
    { kind: 'task' },
    { settled: true },
    { session: '' },
    { session: 'a\nb' },
    { account: 'd'.repeat(64) },
    { kind: '__proto__' },
  ]) {
    assert(!cold.activate(sealPacket(body().seal, extra)))
  }
  const next = sealPacket(body().seal)
  assert(!cold.activate({ ...next, seal: { ...next.seal, box: 'AAAA' + next.seal.box.slice(4) } }))
  assert.equal(stats.state().unreadable,1)
  assert.equal(stats.state().opened,2)
  assert(!cold.activate({ ...next, at: clock - 86400001 }))
  assert(!cold.activate({ ...next, at: clock + 120000 }))
  os.scope = 'f'.repeat(64)
  assert(!cold.activate(next))
  assert.equal(opened.length, 2)
})
test('unsupported gateways and denied permission keep local delivery without storing a token', async (t) => {
  const { push, os, edits, create } = fixture(t)
  push.presence(state)
  os.supported = false
  assert.match((await push.set(true)).detail, /add-on/)
  assert(!os.ask)
  os.supported = true
  os.permission = 'denied'
  assert.match((await push.set(true)).detail, /System Settings/)
  assert.equal(os.starts, 0)
  os.permission = 'allowed'
  os.writable = false
  assert(!(await push.set(true)).enabled)
  assert.equal(edits().length, 0)
  assert.throws(() => create({ ...os, pushTopic: () => 'com.charlesmcdowell.dispatch' }), /cannot register/)
})
test('a re-created Bot cannot inherit a notification for the previous owner', async (t) => {
  const { push, os, body, center, edits, opened } = fixture(t)
  push.presence(state)
  await push.set(true)
  const old = sealPacket(body().seal)
  os.generation = 'second'
  push.presence(state)
  await tick()
  assert(!center.activate(old))
  const current = edits().at(-1)!.body as Body
  assert(center.activate(sealPacket(current.seal)))
  assert.equal(opened[0].route.generation, 'second')
})
test('disconnect, token renewal, preference changes and gateway removal preserve other accounts', async (t) => {
  const { push, os, center, bind, edits, http } = fixture(t)
  push.presence(state)
  await push.set(true)
  const device = edits()[0].path
  const other = bind('another')
  other.presence(state)
  await other.set(true)
  assert.equal(os.starts, 1)
  push.presence({ ...state, state: 'offline' })
  assert(!push.state().active)
  push.presence(state)
  await tick()
  assert(push.state().active && !os.ask)
  assert.equal(edits().at(-1)?.path, device)
  center.refresh()
  await tick()
  assert.equal(os.starts, 2)
  push.presence({
    ...state,
    alerts: { notifications: true, disabledAlerts: ['questions', 'approvals', 'replies'] },
  })
  await tick()
  assert(!Object.values((edits().at(-1)?.body as Body).kinds).some(Boolean))
  push.presence({ ...state, alerts: { notifications: false, disabledAlerts: [] } })
  await tick()
  assert.equal(edits().at(-1)?.method, 'DELETE')
  assert.equal(edits().at(-1)?.path, device)
  assert.equal(os.stops, 0)
  other.dispose()
  assert(await center.forget('another', http))
  assert.equal(os.stops, 1)
})
test('lost replies retry the same device and unconfirmed removal blocks clicks until reconnect', async (t) => {
  const { push, os, edits, create, bind, body, center } = fixture(t)
  os.fail = 'PUT'
  push.presence(state)
  const stale = await push.set(true)
  assert(!stale.active && stale.enabled)
  assert.doesNotMatch(stale.detail, /secret/)
  const device = edits()[0].path
  os.fail = ''
  assert((await push.set(true)).active)
  assert.equal(edits()[1].path, device)
  os.fail = 'DELETE'
  const disabled = await push.set(false)
  assert(!disabled.enabled && disabled.pending)
  assert.match(disabled.detail, /removal/)
  assert(!center.activate(sealPacket(body().seal)))
  push.dispose()
  os.fail = ''
  const restored = bind('studio', create())
  restored.presence(state)
  await tick()
  assert(!restored.state().pending)
  assert.equal(edits().at(-1)?.method, 'DELETE')
  assert.equal(edits().at(-1)?.path, device)
})
test('closing or changing account during OS registration never shares a token', async (t) => {
  const { push, os, edits } = fixture(t)
  os.register = async () => {
    os.scope = 'f'.repeat(64)
    return 'a'.repeat(64)
  }
  push.presence(state)
  await assert.rejects(push.set(true), /gateway changed/)
  assert.equal(edits().length, 0)
})
if (process.env.HQ_MAC_PUSH_PACKET)
  test('a sealed alert from the real disposable add-on reopens its exact chat', async (t) => {
    const { push, create, opened, save, cipher } = fixture(t)
    push.presence(state)
    await push.set(true)
    push.dispose()
    const stored = JSON.parse(cipher.decryptString(readFileSync(save)))
    stored[0].seal = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64')
    writeFileSync(save, cipher.encryptString(JSON.stringify(stored)))
    const packet = JSON.parse(readFileSync(process.env.HQ_MAC_PUSH_PACKET!, 'utf8'))
    assert(create().activate({ ...packet, at: Date.now(), identifier: 'fixture' }))
    assert.equal(opened[0].route.sid, 'chat-1')
  })

test('project notification registrations omit paths and ignore unknown profiles and wildcard sessions', async t => {
  const { push, body, center, opened } = fixture(t)
  push.presence({...state, alerts:{...state.alerts!,projectNotify:[
    {profile:'jasper',session:'chat-1'}, {profile:'jasper',session:'*'}, {profile:'removed',session:'chat-1'},
  ]}})
  assert((await push.set(true)).active)
  assert.deepEqual(body().projectNotify, [{profile:'jasper',session:'chat-1'}])
  assert(!center.activate(sealPacket(body().seal)))
  assert(center.activate(sealPacket(body().seal,{kind:'approval'})))
  assert.equal(opened.length,1)
})

test('only a sealed device wake for the registered account requests a poll without navigation', async (t) => {
  const { push, center, body, os, opened } = fixture(t)
  push.presence(state)
  await push.set(true)
  const packet = sealPacket(body().seal, { kind: 'device' })
  assert.equal(center.deviceGateway(packet), 'studio')
  assert.equal(center.deviceGateway({ dispatch: { kind: 'device', account } }), undefined)
  assert.equal(center.deviceGateway(sealPacket(body().seal)), undefined)
  assert.equal(center.deviceGateway(sealPacket(body().seal, { kind: 'device', account: 'other' })), undefined)
  assert.equal(center.deviceGateway({ seal: { ...packet.seal, box: 'invalid' } }), undefined)
  assert(!center.activate(packet))
  os.scope = 'another'
  assert.equal(center.deviceGateway(packet), undefined)
  assert.deepEqual(opened, [])
})

test('a mute quiets pushed replies but never an approval', async t => {
  const { push, center, body, opened } = fixture(t)
  push.presence(state)
  await push.set(true)
  assert(!center.activate(sealPacket(body().seal, { profile: 'atlas' })))
  assert(center.activate(sealPacket(body().seal, { profile: 'atlas', kind: 'approval' })))
  assert.equal(opened[0].route.category, 'approvals')
  // The installed add-on drops every alert for a muted Bot, so this app sends its own.
  assert(!push.covers({ profile: 'atlas', sid: 'chat-1', title: 'test', detail: 'fixture', category: 'approvals' }))
})

test('support is checked before a token is shared, and a closed gateway knows what push delivers', async (t) => {
  const { push, center, os, edits } = fixture(t)
  await assert.rejects(push.check(), /Connect to your gateway first/)
  push.presence(state)
  await tick()
  assert.equal((await push.check()).supported, true)
  os.supported = false
  assert.equal((await push.check()).supported, false)
  assert.equal(edits().length, 0)
  assert.equal(os.starts, 0)
  os.supported = true
  const target = { gateway: 'studio', scope: account }
  const notice = { profile: 'jasper', title: '', detail: '', category: 'replies' as const }
  assert.equal(center.delivers(target, notice), false)
  await push.set(true)
  push.dispose()
  assert.equal(center.delivers(target, notice), true)
  assert.equal(center.delivers(target, { ...notice, category: 'questions' }), false)
  assert.equal(center.delivers(target, { ...notice, profile: 'stranger' }), false)
  assert.equal(center.delivers({ ...target, scope: 'b'.repeat(64) }, notice), false)
  assert(allowsRead('macPush', { action: 'check' }))
})

test('a question only this Mac knows is never left to the gateway’s push', async (t) => {
  const { push } = fixture(t)
  push.presence({ ...state, alerts: { notifications: true, disabledAlerts: [] } })
  await push.set(true)
  const asked = { profile: 'jasper', sid: 'chat-1', title: '', detail: '', category: 'questions' as const }
  assert(push.covers(asked))
  const call = callNotice({ kind: 'callAsked', profile: 'jasper', sid: 'chat-1', call: 'call-1', question: { id: 'q1', text: 'Is Friday fine?' } } as Parameters<typeof callNotice>[0],
    { notifications: true, showBody: true, muted: [], muteUntil: {}, disabledAlerts: [], approvalActions: true } as unknown as Parameters<typeof callNotice>[1])
  assert(call?.sid && call.category === 'questions')
  assert(!push.covers(call))
})

test('outside chats and task alerts reach a Mac only through an add-on that names them', async (t) => {
  const { push, center, os, body, opened } = fixture(t)
  const outside = { profile: 'jasper', sid: 'chat-1', title: '', detail: '', category: 'replies' as const, outside: true }
  push.presence({ ...state, alerts: { notifications: true, disabledAlerts: ['tasks'], outside: false } })
  await push.set(true)
  assert.equal(body().kinds.outside, false)
  assert.equal(body().kinds.task, false)
  assert(!push.covers(outside) && push.covers({ ...outside, outside: false }))
  const settled = sealPacket(body().seal, { kind: 'task', session: '', request: 'task-1' })
  assert.equal(center.activate(settled), false)

  push.presence({ ...state, alerts: { notifications: true, disabledAlerts: [] } })
  await tick()
  await push.set(true)
  // This add-on accepts the choice but says nothing about sending it, so the open app still alerts.
  assert(!push.covers(outside))
  assert.equal(center.delivers({ gateway: 'studio', scope: account }, outside), false)
  os.macKinds = ['outside', 'task', 'other']
  await push.set(true)
  assert(push.covers(outside))
  const seal = () => body().seal
  assert(center.activate(sealPacket(seal(), { kind: 'task', session: '', request: 'task-1' })))
  assert.deepEqual(opened, [{ id: 'studio', route: { profile: 'jasper', task: 'task-1', category: 'tasks', generation: 'first' } }])
  assert(!center.activate(sealPacket(seal(), { kind: 'task', session: 'chat-1', request: 'bad\nid' })))
  assert(!center.activate(sealPacket(seal(), { kind: 'outside', request: 'task-1' })))
})
