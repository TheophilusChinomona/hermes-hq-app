import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nodeTest, { type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { clientFor } from '../electron/connection'
import { followPage } from '../electron/pageLifecycle'
import { Files } from '../electron/files'
import { DirectoryReader } from '../electron/gatewayDirectory'
import { Hermes } from '../electron/gateway'
import type { DeviceFacts } from '../electron/userDevice/descriptor'
import { confirmDevice } from '../electron/userDevice/confirm'
import { UserDevices } from '../electron/userDevice/service'
import { emptyThread, eventIn, updateQuestion } from '../src/shared/messages'
import { eventNotice } from '../src/shared/notifications'
import { promptReview } from '../src/shared/questions'
import { allowsRead } from '../src/shared/readOnly'
import type { DesktopEvent, Ops, Question } from '../src/shared/types'
import { JsonRpcRequestChannel, type JsonRpcTransport } from '../vendor/hermes/json-rpc-channel'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { here } from './support/platform'

// Only a Mac offers itself to a Bot elsewhere, and these run its shell.
const test = process.platform === 'win32' ? nodeTest.skip : nodeTest

const gateway = 'studio', sid = 'chat'
const facts = (device_id: string): DeviceFacts => ({ cuaDriver: null, shellExecutable: '/bin/bash', descriptor: {
  app_version: '2.0.0', arch: 'arm64', computer_use: false, cwd: '/tmp', device_id, home: '/tmp', hostname: 'desk.example.com', os: 'macos',
  os_version: 'macOS 27.1', shell: '/bin/bash', shell_available: true, temp_dir: '/tmp', username: 'me',
} })
class Client extends EventEmitter {
  deviceBridge = true
  offers = 0
  open_requests: { id: string }[] = []
  bots?: () => unknown
  start() {} drain() {} kill() { this.removeAllListeners() }
  redeclareDevice() { this.offers++ }
  async request(method: string, params: Record<string, unknown>) {
    if (method === 'session.resume') return { session_id: params.session_id, info: { profile_name: 'default' }, prompts: [], open_requests: this.open_requests }
    if (method === 'profiles.list') return { profiles: await this.bots?.() }
    if (method === 'profiles.create') return { ok: true, name: params.name, path: '' }
    throw Error('Unexpected ' + method)
  }
}
function service(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-device-'))
  const file = join(dir, 'user-device.json')
  const devices = new UserDevices(file, facts)
  t.after(() => { devices.cancelAll(); chmodSync(dir, 0o700); rmSync(dir, { recursive: true, force: true }) })
  return { dir, file, devices }
}
/** One window on one gateway. Requests arrive on `default`, the Bot on screen; `profile` names the real owner. */
function desk(t: TestContext, devices: UserDevices, id = gateway) {
  const state = { readOnly: false, target: 'https://studio.example.com', agree: true, asked: [] as string[], changes: 0 }
  const events: DesktopEvent[] = []
  const client = new Client()
  const hermes = new Hermes(new Files(tmpdir()), (event) => events.push(event), () => client as unknown as GatewayClient)
  hermes.profiles.rows.set('otto', {} as never)
  const link = devices.connect({
    gateway: id, name: () => 'Studio', target: () => state.target, allowed: () => !state.readOnly,
    redeclare: () => hermes.offerDevice(), settle: (gone) => hermes.settleDevice(gone),
    changed: () => { state.changes++ }, confirm: (profile) => { state.asked.push(profile); return state.agree },
  })
  hermes.device = link
  hermes.client('default')
  t.after(() => { link.close(); hermes.close() })
  let count = 0, sending = true
  const request = (method: string, params: Record<string, unknown> = {}, session_id = sid) => {
    const answers: { result?: Record<string, unknown>; code?: number }[] = []
    const id = nextId()
    client.emit('request', {
      id, method, params: { device_id: devices.deviceId, session_id, profile: 'otto', ...(method === 'device.authorize' ? { tool: 'terminal', summary: 'ls ~/Desktop' } : {}), ...params },
      respond: (result: Record<string, unknown>) => { if (!sending) return false; answers.push({ result }) },
      fail: (code: number) => { answers.push({ code }) },
    })
    return { id, answers }
  }
  const nextId = () => id + '-' + ++count
  const cards = () => {
    const open = new Map<string, Question>()
    for (const event of events) {
      if (event.kind === 'request') open.set(event.request.id, event.request)
      if (event.kind === 'chat' && event.type === 'request.cancel') open.delete(String(event.payload.id))
    }
    return [...open.values()]
  }
  const answer = (q: Question, value: string): Ops['answer'][0] =>
    ({ profile: 'default', sid, id: q.id, type: q.type, generation: q.generation, rpc: true, frame: q.frame, review: promptReview(q), value })
  return { state, events, client, hermes, link, request, cards, answer, offline: () => { sending = false } }
}
const grantOf = (answers: { result?: Record<string, unknown> }[]) => answers[0]?.result?.grant as string | undefined

test('the local gateway is never offered this Mac', t => {
  const { devices } = service(t)
  for (const id of ['', 'local'])
    assert.throws(() => devices.connect({ gateway: id, name: () => '', target: () => '', allowed: () => true, redeclare() {}, settle() {}, changed() {}, confirm: () => false }))
  const read = () => { throw Error('A local connection must not read this Mac.') }
  const options = (client: GatewayClient) => (client as unknown as { options: { userDevice?: unknown } }).options.userDevice
  assert.equal(options(clientFor('default', false, false, undefined, read)), undefined)
  assert.equal(options(clientFor('default', false, false, async () => { throw Error('unused') }, read)), read)
  // Without a link, HQ refuses the whole family.
  const client = new Client(), codes: number[] = []
  const local = new Hermes(new Files(tmpdir()), () => {}, () => client as unknown as GatewayClient)
  local.client('default')
  for (const method of ['device.authorize', 'device.exec', 'device.cancel', 'device.release'])
    client.emit('request', { id: method, method, params: { session_id: sid }, respond: () => assert.fail(), fail: (code: number) => { codes.push(code) } })
  assert.deepEqual(codes, [-32601, -32601, -32601, -32601])
  local.close()
})

test('the card names the Bot the gateway named, and Allow turns that Bot on', async t => {
  const { devices, file } = service(t)
  const { hermes, link, request, cards, answer, client } = desk(t, devices)
  const first = request('device.authorize')
  const [q] = cards()
  assert.equal(q.title, 'Allow @otto on Studio to use this Mac?')
  assert.deepEqual(q.device, { gateway: 'Studio', bot: 'otto' })
  assert.equal(q.detail, 'ls ~/Desktop')
  assert.deepEqual(first.answers, [], 'Nothing is granted before an answer')
  assert.equal(link.mode('otto'), 'unset')
  const run = request('device.exec', { exec_id: 'a', grant: 'forged', command: 'echo ran' })
  await wait(0)
  assert.deepEqual(run.answers, [{ code: 4403 }])
  const offers = client.offers
  await hermes.answer(answer(q, 'allow'))
  const grant = grantOf(first.answers)
  assert.ok(grant)
  assert.equal(link.mode('otto'), 'on')
  assert.equal(link.mode('default'), 'unset', 'The Bot on screen keeps its own answer')
  assert.ok(client.offers > offers)
  assert.match(readFileSync(file, 'utf8'), /otto/)
  const ran = request('device.exec', { exec_id: 'b', grant, command: 'echo ran' })
  for (let i = 0; i < 80 && !ran.answers.length; i++) await wait(25)
  assert.deepEqual(ran.answers, [{ result: { output: 'ran\n', exit_code: 0, truncated: false } }])
  // Asked once: the next request is answered at once, without a card.
  assert.ok(grantOf(request('device.authorize').answers))
  await assert.rejects(hermes.answer(answer(q, 'allow')), /no longer pending/)
})

test('Don’t Allow turns the Bot off and it is not asked again', async t => {
  const { devices } = service(t)
  const { hermes, link, request, cards, answer } = desk(t, devices)
  const first = request('device.authorize')
  await hermes.answer(answer(cards()[0], 'deny'))
  assert.deepEqual(first.answers, [{ result: { denied: true, reason: 'declined' } }])
  assert.equal(link.mode('otto'), 'off')
  assert.deepEqual(request('device.authorize').answers, [{ result: { denied: true, reason: 'off' } }])
  assert.equal((link.declaration() as { off_profiles?: string[] }).off_profiles?.join(), 'otto')
})

test('an answer must match the card and be one of its two choices', async t => {
  const { devices } = service(t)
  const { hermes, request, cards, answer, link } = desk(t, devices)
  const first = request('device.authorize')
  const [q] = cards()
  for (const bad of [{ value: 'on' }, { value: '' }, { frame: 'other' }, { review: 'other' }, { reason: 'x' }, { type: 'approval' as const }])
    await assert.rejects(hermes.answer({ ...answer(q, 'allow'), ...bad }))
  assert.deepEqual(first.answers, [])
  assert.equal(link.mode('otto'), 'unset')
})

test('a gateway that names no Bot gets one answer, and one Off on that gateway refuses it', async t => {
  const { devices } = service(t)
  const { hermes, request, cards, answer, link } = desk(t, devices)
  const first = request('device.authorize', { profile: undefined })
  assert.deepEqual(cards()[0].device, { gateway: 'Studio' })
  await hermes.answer(answer(cards()[0], 'allow'))
  assert.ok(grantOf(first.answers))
  for (const bot of ['otto', 'default']) assert.equal(link.mode(bot), 'unset', 'Nothing is saved')
  const waiting = request('device.authorize', { profile: undefined })
  link.setMode('wren', false)
  assert.deepEqual(waiting.answers, [{ result: { denied: true, reason: 'off' } }])
  assert.deepEqual(request('device.authorize', { profile: undefined }).answers, [{ result: { denied: true, reason: 'off' } }])
})

test('one answer settles every card for that Bot, in every window', async t => {
  const { devices } = service(t)
  const one = desk(t, devices), two = desk(t, devices)
  const waiting = [one.request('device.authorize'), one.request('device.authorize', {}, 'second'), two.request('device.authorize')]
  const other = two.request('device.authorize', { profile: 'wren' })
  await one.hermes.answer(one.answer(one.cards()[0], 'allow'))
  for (const { answers } of waiting) assert.ok(grantOf(answers))
  assert.deepEqual(one.cards().map((q) => q.id), [waiting[0].id], 'The answering window clears its own card')
  assert.deepEqual(two.cards().map((q) => q.device?.bot), ['wren'])
  assert.deepEqual(other.answers, [])
})

test('expired, cancelled and disconnected requests take their cards away', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
  const { devices } = service(t)
  const { hermes, client, request, cards, answer, link } = desk(t, devices)
  const late = request('device.authorize')
  const [expired] = cards()
  t.mock.timers.tick(600_000)
  assert.deepEqual(late.answers, [{ result: { denied: true, reason: 'expired' } }])
  assert.deepEqual(cards(), [])
  await assert.rejects(hermes.answer(answer(expired, 'allow')), /no longer pending/)
  const stopped = request('device.authorize')
  const [cancelled] = cards()
  client.emit('event', { type: 'request.cancel', session_id: sid, payload: { id: stopped.id, method: 'device.authorize', reason: 'interrupted' } })
  assert.deepEqual(cards(), [])
  await assert.rejects(hermes.answer(answer(cancelled, 'allow')), /no longer pending/)
  for (const lost of [() => client.emit('event', { type: 'gateway.reconnecting', payload: {} }), () => client.emit('exit')]) {
    request('device.authorize')
    const q = cards().at(-1)!
    lost()
    assert.deepEqual((await hermes.groupSnapshot('default', sid).catch(() => ({ questions: [] }))).questions, [])
    await assert.rejects(hermes.answer(answer(q, 'allow')), /no longer pending/)
    client.emit('event', { type: 'gateway.ready', payload: {} })
  }
  assert.equal(link.mode('otto'), 'unset')
})

test('reopening the chat keeps a waiting card, which Hermes does not list', async t => {
  const { devices } = service(t)
  const { hermes, request, cards } = desk(t, devices)
  request('device.authorize')
  assert.deepEqual((await hermes.groupSnapshot('default', sid)).questions.map((q) => q.id), [cards()[0].id])
})

test('the chat drops the card without leaving a note, and its alert hides the command', t => {
  const { devices } = service(t)
  const { request, cards, events } = desk(t, devices)
  request('device.authorize', { summary: 'cat private.txt' })
  const event = events.find((e) => e.kind === 'request')!
  let thread = updateQuestion({ ...emptyThread('default'), sid }, cards()[0])
  if (event.kind !== 'request') throw Error('Expected a request')
  const notice = eventNotice(event, thread, { notifications: true, muted: [] } as never, 'Otto', '')
  assert.equal(notice?.detail, here('A Bot wants to use this Mac'))
  assert.ok(!JSON.stringify(notice).includes('private.txt'))
  thread = eventIn(thread, { kind: 'chat', profile: 'default', sid, type: 'request.cancel', payload: { id: cards()[0].id } })
  assert.deepEqual([thread.prompts, thread.rows], [[], []])
})

test('a read-only window grants nothing, stops commands and withdraws the offer', async t => {
  const { devices } = service(t)
  const { state, hermes, link, request, cards, answer } = desk(t, devices)
  link.setMode('otto', true)
  const grant = grantOf(request('device.authorize').answers)!
  const long = request('device.exec', { exec_id: 'long', grant, command: 'sleep 30' })
  const parked = request('device.authorize', { profile: 'wren' })
  const [q] = cards()
  state.readOnly = true
  link.accessChanged()
  for (let i = 0; i < 80 && !long.answers.length; i++) await wait(25)
  assert.equal(long.answers[0].result?.exit_code, 130)
  assert.deepEqual(parked.answers, [{ result: { denied: true, reason: 'read-only' } }])
  assert.deepEqual(cards(), [])
  assert.equal(link.declaration(), null)
  await assert.rejects(hermes.answer(answer(q, 'allow')))
  assert.throws(() => link.setMode('wren', true), /read-only/)
  assert.deepEqual(request('device.authorize').answers, [{ result: { denied: true, reason: 'read-only' } }])
  assert.deepEqual(request('device.exec', { exec_id: 'z', grant, command: 'echo ran' }).answers, [{ code: 4403 }])
  state.readOnly = false
  link.accessChanged()
  assert.equal(link.mode('otto'), 'on', 'The answer is kept')
  assert.deepEqual(await (async () => { const r = request('device.exec', { exec_id: 'y', grant, command: 'echo ran' }); await wait(0); return r.answers })(), [{ code: 4403 }])
  assert.equal(allowsRead('userDevice', { action: 'status' }), true)
  assert.equal(allowsRead('userDevice', { action: 'set', on: true }), false)
  assert.equal(allowsRead('answer', {}), false)
})

test('renaming carries the answer, and deleting or repointing forgets it', async t => {
  const { devices, file } = service(t)
  const { state, link, request } = desk(t, devices)
  link.setMode('otto', true)
  const grant = grantOf(request('device.authorize').answers)!
  devices.forgetBot(gateway, 'otto', 'juno')
  assert.deepEqual([link.mode('otto'), link.mode('juno')], ['unset', 'on'])
  const stale = request('device.exec', { exec_id: 'q', grant, command: 'echo ran' })
  await wait(0)
  assert.deepEqual(stale.answers, [{ code: 4403 }])
  devices.forgetBot(gateway, 'juno')
  assert.equal(link.mode('juno'), 'unset')
  link.setMode('otto', true)
  state.target = 'https://other.example.com'
  assert.equal((link.declaration() as { mode: string }).mode, 'always')
  assert.equal(link.mode('otto'), 'unset')
  link.setMode('otto', false)
  devices.forgetGateway(gateway)
  assert.equal(link.mode('otto'), 'unset')
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).agents, {})
})

test('an answer that cannot be saved allows nothing, and Off still counts at once', async t => {
  const { devices, dir, file } = service(t)
  const { hermes, link, request, cards, answer } = desk(t, devices)
  const waiting = request('device.authorize')
  chmodSync(dir, 0o500)
  await assert.rejects(hermes.answer(answer(cards()[0], 'allow')))
  assert.equal(link.mode('otto'), 'unset')
  assert.deepEqual(waiting.answers, [])
  assert.equal(cards().length, 1)
  assert.throws(() => link.setMode('otto', false), /could not save/)
  assert.equal(link.mode('otto'), 'off')
  assert.deepEqual(waiting.answers, [{ result: { denied: true, reason: 'off' } }])
  assert.equal(existsSync(file), false)
  chmodSync(dir, 0o700)
  link.setMode('otto', false)
  assert.match(readFileSync(file, 'utf8'), /"off"/)
})

test('Allow for a request that is no longer open changes nothing', async t => {
  const { devices, file } = service(t)
  const { hermes, request, cards, answer, offline, link } = desk(t, devices)
  const waiting = request('device.authorize')
  offline()
  await assert.rejects(hermes.answer(answer(cards()[0], 'allow')), /Reconnect/)
  assert.deepEqual(waiting.answers, [])
  assert.equal(link.mode('otto'), 'unset')
  assert.doesNotMatch(readFileSync(file, 'utf8'), /otto/)
  const sent = answer(cards()[0], 'allow')
  for (const other of [{ id: 'never-asked' }, { sid: 'second' }, { profile: 'otto' }])
    await assert.rejects(hermes.answer({ ...sent, ...other }), /no longer pending/)
  assert.equal(link.mode('otto'), 'unset')
})

test('malformed requests and other devices are refused without a card', t => {
  const { devices } = service(t)
  const { request, cards } = desk(t, devices)
  assert.deepEqual(request('device.authorize', { device_id: 'another-mac' }).answers, [{ code: 4404 }])
  for (const [method, params] of [
    ['device.authorize', { profile: '../otto' }], ['device.authorize', { profile: 7 }], ['device.authorize', { session_id: '' }],
    ['device.exec', { grant: 'x', command: 'ls' }], ['device.exec', { exec_id: 'a', grant: 'x', command: ['ls'] }],
    ['device.exec', { exec_id: 'a', grant: 'x', command: 'ls', cwd: {} }], ['device.release', {}], ['device.other', {}],
  ] as const) assert.deepEqual(request(method, params).answers, [{ code: -32602 }], method)
  assert.deepEqual(cards(), [])
})

test('only a gateway that supports it learns about this Mac, and read-only mode withdraws it', async t => {
  const { devices } = service(t)
  const state = { readOnly: false }
  const link = devices.connect({ gateway, name: () => 'Studio', target: () => 'a', allowed: () => !state.readOnly, redeclare() {}, settle() {}, changed() {}, confirm: () => false })
  t.after(() => link.close())
  for (const device_bridge of [false, true]) {
    const sent: { method: string; params: Record<string, unknown>; id: unknown }[] = []
    const channel = new JsonRpcRequestChannel({ userDevice: link.declaration, unrefTimers: true })
    const transport = { send: (frame: string) => {
      const row = JSON.parse(frame)
      sent.push(row)
      if (row.method === 'client.capabilities') queueMicrotask(() => channel.handleFrame(JSON.stringify({
        jsonrpc: '2.0', id: row.id, result: { device_bridge, device_bridge_profiles: device_bridge, device_bridge_connections: device_bridge },
      })))
    } } as unknown as JsonRpcTransport
    channel.attach(transport)
    channel.handleFrame(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: {} } }))
    await wait(30)
    const offers = () => sent.filter((row) => row.method === 'client.capabilities' && 'device' in row.params).map((row) => row.params.device as Record<string, unknown> | null)
    assert.equal(channel.deviceBridge, device_bridge)
    if (!device_bridge) assert.deepEqual(offers(), [])
    else {
      assert.equal(offers()[0]?.connection_id, gateway)
      assert.equal(offers()[0]?.device_id, devices.deviceId)
      state.readOnly = true
      channel.redeclareDevice()
      await wait(30)
      assert.equal(offers().at(-1), null)
    }
    channel.detach(Error('done') as never)
  }
})

test('a page load, a reload and a crash keep this Mac on offer, and only closing the window ends it', async (t) => {
  const { devices } = service(t)
  const { link, request, cards, hermes, answer } = desk(t, devices)
  const web = new EventEmitter(), window = Object.assign(new EventEmitter(), { webContents: web })
  const seen: string[] = []
  followPage(window as never, link, {
    navigating: () => { seen.push('navigating') }, leave: () => { seen.push('leave') }, closed: () => { seen.push('closed') },
  })
  const load = (isMainFrame = true) => web.emit('did-start-navigation', { isMainFrame })
  load()
  assert.ok(link.declaration(), 'The first load leaves the offer in place')
  link.setMode('otto', true)
  const grant = grantOf(request('device.authorize').answers)!
  const start = (exec_id: string) => request('device.exec', { exec_id, grant, command: 'sleep 30' })
  const ended = async (run: ReturnType<typeof request>) => {
    for (let i = 0; i < 80 && !run.answers.length; i++) await wait(25)
    return run.answers[0]?.result?.exit_code
  }
  const kept = start('kept')
  load(false)
  await wait(50)
  assert.deepEqual(kept.answers, [], 'A frame inside the page changes nothing')
  load()
  assert.equal(await ended(kept), 130)
  const next = start('next')
  web.emit('render-process-gone')
  assert.equal(await ended(next), 130)
  assert.ok(link.declaration())
  request('device.authorize', { profile: 'wren' })
  await hermes.answer(answer(cards()[0], 'allow'))
  assert.equal(link.mode('wren'), 'on')
  const last = start('last')
  window.emit('closed')
  assert.equal(await ended(last), 130)
  assert.equal(link.declaration(), null)
  assert.throws(() => link.setMode('juno', true), /read-only/)
  assert.deepEqual(seen, ['navigating', 'leave', 'navigating', 'leave', 'leave', 'closed'])
  // main.ts has one more place that may end the link: quitting.
  const source = readFileSync(join(import.meta.dirname, '../electron/main.ts'), 'utf8')
  assert.equal(source.split('device?.close()').length, 2)
  assert.match(source, /shutdown: \(\) => \{\s+device\?\.close\(\)/)
  assert.match(source, /followPage\(w, device, \{/)
})

test('the switch asks outside the page before it allows, and turns off at once', (t) => {
  const { devices } = service(t)
  const { state, link } = desk(t, devices)
  state.agree = false
  link.setMode('otto', true)
  assert.equal(link.mode('otto'), 'unset')
  assert.deepEqual(state.asked, ['otto'])
  state.agree = true
  link.setMode('otto', true)
  assert.equal(link.mode('otto'), 'on')
  link.setMode('otto', true)
  link.setMode('otto', false)
  assert.equal(link.mode('otto'), 'off')
  assert.deepEqual(state.asked, ['otto', 'otto'], 'Neither On again nor Off asks')
})

test('a yes counts only for the gateway and access the question was about', (t) => {
  const { devices } = service(t)
  for (const change of [{ readOnly: true }, { target: 'https://other.example.com' }]) {
    let state = { readOnly: false, target: 'https://studio.example.com' }
    const link = devices.connect({ gateway, name: () => 'Studio', target: () => state.target, allowed: () => !state.readOnly,
      redeclare() {}, settle() {}, changed() {}, confirm: () => { state = { ...state, ...change }; return true } })
    link.setMode('otto', true)
    assert.equal(link.mode('otto'), 'unset')
    link.close()
  }
})

test('the question names the Bot and gateway, starts on Cancel and needs a window in view', () => {
  const window = (over = {}) => ({ isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, ...over }) as never
  const shown: Electron.MessageBoxSyncOptions[] = []
  const ask = (win: never, reply: number, name?: string, locale: 'en' | 'zh-Hans' | 'zh-Hant' = 'en') =>
    confirmDevice(win, (_win, options) => { shown.push(options); return reply }, { profile: 'otto', name, gateway: 'Studio\u202e' }, locale)
  assert.equal(ask(window(), 1, 'Front Desk'), true)
  assert.equal(shown[0].message, here('Allow Front Desk (@otto) on Studio to use this Mac?'))
  assert.match(shown[0].detail!, /run commands, read and change files/)
  assert.deepEqual([shown[0].buttons, shown[0].defaultId, shown[0].cancelId], [['Cancel', 'Allow'], 0, 0])
  assert.equal(ask(window(), 0, 'otto'), false)
  assert.equal(shown[1].message, here('Allow @otto on Studio to use this Mac?'))
  for (const locale of ['zh-Hans', 'zh-Hant'] as const) ask(window(), 0, 'otto', locale)
  assert.ok(shown.slice(2).every((q) => q.message.includes('@otto') && q.message.includes('Studio') && !/Allow|Cancel/.test(JSON.stringify(q))))
  for (const win of [null, window({ isDestroyed: () => true }), window({ isVisible: () => false }), window({ isMinimized: () => true })])
    assert.equal(ask(win as never, 1), false)
  assert.equal(shown.length, 4)
})

test('the page hears when a gateway can use this Mac and when an answer changes, in both windows', (t) => {
  const { devices } = service(t)
  const { state, link } = desk(t, devices)
  // The channel reads the declaration only after the gateway said it can use a computer.
  link.declaration()
  assert.equal(state.changes, 1)
  link.setMode('otto', true)
  assert.ok(state.changes > 1)
})

test('a Bot missing from a complete list loses its answer, its card and its grants', async (t) => {
  const { devices, file } = service(t)
  const { hermes, link, client, request, cards } = desk(t, devices)
  const other = devices.connect({ gateway: 'library', name: () => 'Library', target: () => 'b', allowed: () => true,
    redeclare() {}, settle() {}, changed() {}, confirm: () => true })
  const rows = (...names: unknown[]) => names.map((name) => ({ name, path: '' }))
  for (const bot of ['otto', 'wren', 'juno']) link.setMode(bot, bot !== 'juno')
  other.setMode('otto', true)
  const grant = grantOf(request('device.authorize').answers)!
  const kept = () => ['otto', 'wren', 'juno'].map((bot) => link.mode(bot))
  // None of these is a complete list.
  for (const reply of [
    () => { throw Error('offline') }, () => undefined, () => [], () => rows('otto'), () => rows('default', 'bad name'), () => rows('default', undefined),
  ]) {
    client.bots = reply
    await hermes.roster({}).catch(() => {})
    assert.deepEqual(kept(), ['on', 'on', 'off'], String(reply))
  }
  client.bots = () => rows('default', 'otto', 'wren', 'juno')
  await hermes.roster({})
  assert.deepEqual(kept(), ['on', 'on', 'off'])
  client.bots = () => rows('default', 'wren')
  await hermes.roster({})
  assert.deepEqual(kept(), ['unset', 'on', 'unset'])
  assert.equal(other.mode('otto'), 'on', 'Another gateway keeps its own Bot')
  assert.doesNotMatch(readFileSync(file, 'utf8'), /juno/)
  const stale = request('device.exec', { exec_id: 'q', grant, command: 'echo ran' })
  await wait(0)
  assert.deepEqual(stale.answers, [{ code: 4403 }])
  // A later Bot of that name is asked again.
  client.bots = () => rows('default', 'wren', 'otto')
  await hermes.roster({})
  assert.deepEqual(request('device.authorize').answers, [])
  assert.equal(cards().length, 1)
  other.close()
})

test('a list that was already on its way does not undo a newer answer or rename', async (t) => {
  const { devices } = service(t)
  const { hermes, link, client } = desk(t, devices)
  let send!: (rows: unknown) => void
  client.bots = () => new Promise((resolve) => { send = resolve })
  link.setMode('juno', true)
  const list = hermes.roster({})
  await wait(0)
  link.setMode('wren', true)
  devices.forgetBot(gateway, 'juno', 'ivy')
  send([{ name: 'default', path: '' }])
  await list
  assert.deepEqual([link.mode('wren'), link.mode('ivy')], ['on', 'on'])
})

test('a list read for the sidebar also forgets, with no window open', async (t) => {
  const { devices } = service(t)
  const link = devices.connect({ gateway, name: () => 'Studio', target: () => 'a', allowed: () => true,
    redeclare() {}, settle() {}, changed() {}, confirm: () => true })
  link.setMode('otto', true)
  link.close()
  const client = new Client()
  client.bots = () => [{ name: 'default', path: '' }]
  const reader = new DirectoryReader(() => client as unknown as GatewayClient, undefined, undefined, undefined,
    { offline() {}, reconnected() {}, listing: () => devices.listing(gateway) })
  t.after(() => reader.close())
  assert.equal((await reader.read(true)).state, 'online')
  assert.equal(link.mode('otto'), 'unset')
})

test('a Bot made here starts without the answer of an earlier Bot of that name', async (t) => {
  const { devices } = service(t)
  const { hermes, link, client } = desk(t, devices)
  link.setMode('ivy', true)
  client.bots = () => [{ name: 'default', path: '' }]
  hermes.profiles.rows.clear()
  await hermes.createBot({ id: 'ivy', name: 'Ivy' } as Ops['create'][0])
  assert.equal(link.mode('ivy'), 'unset')
})

test('deleting a Bot refuses the card it left on another chat', (t) => {
  const { devices } = service(t)
  const { request, cards } = desk(t, devices)
  const waiting = request('device.authorize'), other = request('device.authorize', { profile: 'wren' })
  devices.forgetBot(gateway, 'otto')
  assert.deepEqual(waiting.answers, [{ result: { denied: true, reason: 'bot removed' } }])
  assert.deepEqual(cards().map((q) => q.device?.bot), ['wren'])
  assert.deepEqual(other.answers, [])
})
