import assert from 'node:assert/strict'
import './support/closeEvent'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import test from 'node:test'
import { WebSocketServer, type default as WS } from 'ws'
import { gatewayBinding } from '../electron/connection'
import type { Hermes } from '../electron/gateway'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { pluginSocket } from '../electron/pluginSocket'
import { WatchBrowser } from '../electron/watch'
import { DisplayChannel } from '../src/components/DisplayChannel'
import { allowsRead } from '../src/shared/readOnly'
import type { WatchEvent } from '../src/shared/watch'

class Viewer extends EventTarget {
  hidden = false
  hide(hidden: boolean) {
    this.hidden = hidden
    this.dispatchEvent(new Event('visibilitychange'))
  }
}

test('RFB pauses requests, drains in-flight fragments and asks for a full frame once on return', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = new Viewer()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { value: page, configurable: true })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'document', original)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  const sent: number[][] = []
  const wire = new DisplayChannel({ send: (packet) => sent.push([...new Uint8Array(packet)]), close() {} })
  const full = [3, 0, 0, 0, 0, 0, 0, 120, 0, 90]
  const incremental = [3, 1, ...full.slice(2)]
  const pointerUp = [5, 0, 0, 1, 0, 2]
  const input = (bytes: number[]) => wire.send(Uint8Array.from(bytes))
  let bytes = 0
  let deliveries = 0
  wire.onmessage = (packet) => {
    bytes += packet.data.byteLength
    deliveries++
  }
  wire.receive({ kind: 'open', id: wire.id })
  input(full)
  wire.connected()
  page.hide(true)
  t.mock.timers.tick(1499)
  page.hide(false)
  input(incremental)
  assert.deepEqual(sent.splice(0), [full, incremental])
  page.hide(true)
  t.mock.timers.tick(1500)
  for (let i = 0; i < 3; i++) {
    wire.receive({ kind: 'data', id: wire.id, data: new ArrayBuffer(7) })
    input(incremental)
  }
  assert.deepEqual([bytes, deliveries], [21, 3])
  input(pointerUp)
  assert.deepEqual(sent.splice(0), [pointerUp])
  page.hide(false)
  page.hide(false)
  assert.deepEqual(sent.splice(0), [full])
  input([150, 1, ...full.slice(2)])
  page.hide(true)
  t.mock.timers.tick(1500)
  input(incremental)
  assert.deepEqual(sent.splice(0), [
    [150, 1, ...full.slice(2)],
    [150, ...Array(9).fill(0)],
  ])
  page.hide(false)
  input(incremental)
  assert.deepEqual(sent.splice(0), [full, incremental])
  page.hide(true)
  wire.close()
  t.mock.timers.tick(3000)
  page.hide(false)
  assert.deepEqual(sent, [])
})

class Socket extends EventEmitter {
  bufferedAmount = 0
  readyState = 1
  sent: { type: string; seq?: number }[] = []
  send(message: string, done?: () => void) {
    this.sent.push(JSON.parse(message))
    done?.()
  }
  push(packet: unknown) {
    this.emit('message', JSON.stringify(packet))
  }
  close() {
    this.emit('close')
  }
}

test('a hidden browser throttles credit without losing control, pings, timeout or stale-frame checks', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const activity = new Socket(),
    stream = new Socket()
  const events: WatchEvent[] = []
  const watch = new WatchBrowser(
    async () => ({ installed: true, protocol: 3, features: { control: true } }),
    async (path) => (path.endsWith('/activity') ? activity : stream) as unknown as WS,
    (event) => events.push(event),
    () => false,
    () => 'fixture',
  )
  const id = crypto.randomUUID(),
    session = 'a'.repeat(24),
    profile = 'jasper'
  await watch.command({ id, action: 'start', profile, chatOnly: false })
  activity.push({ schema: 'dispatch-browser.list.v3', browsers: [{ profile, id: session }] })
  await watch.command({ id, action: 'join', session })
  stream.emit('open')
  const state = (epoch: number) =>
    stream.push({
      type: 'state',
      tabs: [{ id: 'notes' }],
      tab: 'notes',
      control: { state: 'person', mine: true, epoch },
    })
  const image = 'data:image/jpeg;base64,/9j/aA=='
  const frame = (seq: number, epoch = 1) =>
    stream.push({
      type: 'frame',
      seq,
      image,
      epoch,
      tab: 'notes',
      width: 480,
      height: 320,
    })
  const decoded = () => events.flatMap((event) => ('frame' in event ? [event.frame.image.length] : []))
  const ack = (seq: number) => watch.command({ id, action: 'send', input: { type: 'ack', seq } })
  const credits = () => stream.sent.flatMap((packet) => (packet.type === 'ack' ? [packet.seq] : []))
  const view = { type: 'view', width: 480, height: 320, scale: 2 } as const
  state(1)
  await watch.command({ id, action: 'send', input: view })
  frame(1)
  assert.deepEqual(decoded(), [image.length])
  assert.ok(allowsRead('watchBrowser', { action: 'visibility', visible: false }))
  assert.ok(!allowsRead('watchBrowser', { action: 'send', input: { type: 'take' } }))
  await watch.command({ id, action: 'visibility', visible: false })
  await ack(1) // late image load
  t.mock.timers.tick(9999)
  assert.deepEqual(credits(), [])
  t.mock.timers.tick(1)
  assert.deepEqual(credits(), [1])
  frame(2)
  stream.push({ type: 'ping' })
  assert.equal(stream.sent.at(-1)?.type, 'pong')
  state(2)
  frame(3, 1)
  frame(4, 2)
  await watch.command({ id: crypto.randomUUID(), action: 'visibility', visible: true })
  assert.deepEqual(credits(), [1, 2, 3])
  assert.deepEqual(decoded(), [image.length])
  assert.ok(!stream.sent.some((packet) => packet.type === 'give'))
  await watch.command({ id, action: 'visibility', visible: true })
  assert.deepEqual(stream.sent.at(-1), view)
  frame(5, 2)
  await ack(4)
  await ack(5)
  await ack(5)
  assert.deepEqual(credits(), [1, 2, 3, 4, 5])
  assert.deepEqual(decoded(), [image.length, image.length])
  await watch.command({ id, action: 'visibility', visible: false })
  frame(6, 2)
  t.mock.timers.tick(46000)
  assert.match(
    events.flatMap((event) => ('ended' in event ? event.ended : [])).join(''),
    /stopped responding/,
  )
  assert.equal(stream.sent.filter((packet) => packet.type === 'give').length, 1)
  const count = stream.sent.length
  await watch.command({ id, action: 'visibility', visible: true })
  t.mock.timers.tick(45000)
  assert.equal(stream.sent.length, count)
})

test('profile changes recheck the reviewed choice and remote browser control before writing', async () => {
  let writes = 0
  let held = true
  const profile = 'jasper'
  const watch = new WatchBrowser(async request => {
    if (request.path.endsWith('/health'))
      return {installed:true, protocol:3, features:{control:true, choice:true}}
    if (request.method === 'POST') writes++
    return {schema:'hermes-hq-browser.choice.v1', profile, changeable:true}
  }, async () => {
    const activity = new class extends Socket { terminate() { this.close() } }()
    setImmediate(() => activity.push({schema:'dispatch-browser.list.v3', browsers:[
      {profile, control:held ? 'person' : 'bot'}, {profile:'other',control:'person'}
    ]}))
    return activity as unknown as WS
  }, () => {}, () => false, () => 'fixture')
  const {review} = await watch.config(profile)
  const change = {mode:'own' as const}
  await assert.rejects(watch.config(profile,change,false,'forged'), /changed/)
  await assert.rejects(watch.config(profile,change,false,review), /other device/)
  assert.equal(writes, 0)
  held = false
  await watch.config(profile,change,false,review)
  assert.equal(writes, 1)
})

test('WatchBrowser.config degrades gracefully when /choice fails on initial load, but rejects changes', async () => {
  let mode: '404' | 'mismatch' = '404'
  const watch = new WatchBrowser(
    async (request) => {
      if (request.path.endsWith('/health'))
        return { installed: true, protocol: 3, features: { control: true, choice: true, cloud: true } }
      if (mode === '404') throw new GatewayHttpError(404)
      return { schema: 'hermes-hq-browser.choice.v1', profile: 'default', changeable: true }
    },
    async () => { throw Error('unexpected dial') },
    () => {},
    () => false,
    () => 'fixture',
  )
  const missing = await watch.config('atlas')
  assert.deepEqual(missing, { setup: 'ready', version: '', cloud: true })
  await assert.rejects(watch.config('atlas', { mode: 'own' }), GatewayHttpError)
  mode = 'mismatch'
  const wrong = await watch.config('atlas')
  assert.deepEqual(wrong, { setup: 'ready', version: '', cloud: true })
  await assert.rejects(watch.config('atlas', { mode: 'own' }), /Update the browser plugin/)
})

test('WatchBrowser prefers the current chat browser and falls back to the same Bot browser when chatOnly', async () => {
  const activity = new Socket()
  const events: WatchEvent[] = []
  const watch = new WatchBrowser(
    async () => ({ installed: true, protocol: 3, features: { control: true } }),
    async () => activity as unknown as WS,
    (event) => events.push(event),
    () => false,
    () => 'fixture',
  )
  const id = crypto.randomUUID()
  const standing = '1'.repeat(24)
  const chat = '2'.repeat(24)
  const otherBot = '3'.repeat(24)
  await watch.command({ id, action: 'start', profile: 'jasper', sid: 'side-chat', chatOnly: true })
  activity.push({
    schema: 'dispatch-browser.list.v3',
    browsers: [
      { id: otherBot, profile: 'atlas', session_id: 'side-chat', agent_at: 3 },
      { id: standing, profile: 'jasper', session_id: '', agent_at: 2 },
    ],
  })
  const fallback = events.find((e) => 'sessions' in e)
  assert.deepEqual(fallback && 'sessions' in fallback ? fallback.sessions.map((s) => s.id) : [], [standing])
  events.length = 0
  await watch.command({ id, action: 'start', profile: 'jasper', sid: undefined, chatOnly: true })
  activity.push({
    schema: 'dispatch-browser.list.v3',
    browsers: [
      { id: otherBot, profile: 'atlas', session_id: '', agent_at: 3 },
      { id: standing, profile: 'jasper', session_id: '', agent_at: 2 },
    ],
  })
  const draftFallback = events.find((e) => 'sessions' in e)
  assert.deepEqual(draftFallback && 'sessions' in draftFallback ? draftFallback.sessions.map((s) => s.id) : [], [standing])
  events.length = 0
  await watch.command({ id, action: 'start', profile: 'jasper', sid: 'side-chat', chatOnly: true })
  activity.push({
    schema: 'dispatch-browser.list.v3',
    browsers: [
      { id: standing, profile: 'jasper', session_id: '', agent_at: 10 },
      { id: chat, profile: 'jasper', session_id: 'side-chat', agent_at: 2 },
    ],
  })
  const preferred = events.find((e) => 'sessions' in e)
  assert.deepEqual(preferred && 'sessions' in preferred ? preferred.sessions.map((s) => s.id) : [], [chat])
  watch.close()
})

test('WatchBrowser sends hello immediately when join receives an already-open socket', async () => {
  const activity = new Socket()
  const stream = new Socket()
  stream.readyState = 1
  const watch = new WatchBrowser(
    async () => ({ installed: true, protocol: 3, features: { control: true } }),
    async (path) => (path.endsWith('/activity') ? activity : stream) as unknown as WS,
    () => {},
    () => false,
    () => 'fixture',
  )
  const id = crypto.randomUUID()
  const session = 'b'.repeat(24)
  await watch.command({ id, action: 'start', profile: 'jasper', chatOnly: false })
  activity.push({ schema: 'dispatch-browser.list.v3', browsers: [{ profile: 'jasper', id: session }] })
  await watch.command({ id, action: 'join', session })
  assert.equal(stream.sent[0]?.type, 'hello')
  watch.close()
})

test('pluginSocket uses native-http header tickets locally and query tickets remotely', async (t) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const port = (server.address() as { port: number }).port
  const owner = { origin: 'http://127.0.0.1:' + port, profile_id: 'fixture', instance_id: 'one' }
  const client = { request: async () => {} }
  const hermes = { client: () => client } as unknown as Hermes
  gatewayBinding.set(hermes.client('default'), owner)
  const purposes: string[] = []
  const before = process.env.HQ_BOT_HERMES
  process.env.HQ_BOT_HERMES = 'fictional-helper'
  t.after(() => {
    if (before === undefined) delete process.env.HQ_BOT_HERMES
    else process.env.HQ_BOT_HERMES = before
    syncBuiltinESMExports()
    return new Promise<void>((resolve) => server.close(() => resolve()))
  })
  t.mock.method(childProcess, 'execFile', (
    _bin: string, _args: string[], _options: unknown, finish: (error: null, output: string) => void,
  ) => ({
    stdin: {
      once() {},
      end(line: string) {
        const { id, purpose } = JSON.parse(line)
        purposes.push(purpose)
        const hello = { type: 'hello', protocol: 1, endpoint: { ...owner, api_origin: owner.origin } }
        queueMicrotask(() => finish(null, JSON.stringify(hello) + '\n' + JSON.stringify({ id, ok: true, ticket: 'local-once' })))
      },
    },
  }) as unknown as childProcess.ChildProcess)
  syncBuiltinESMExports()
  const seen = new Promise<{ url: string; ticket: string | string[] | undefined }>((resolve) => {
    server.once('connection', (ws, req) => {
      resolve({ url: req.url ?? '', ticket: req.headers['x-hermes-gateway-ticket'] })
      ws.close()
    })
  })
  const local = await pluginSocket(hermes)('/api/plugins/hermes-hq-browser/activity', 256000)
  const received = await seen
  local.terminate()
  assert.deepEqual(purposes, ['native-http'])
  assert.equal(received.ticket, 'local-once')
  assert.equal(received.url, '/api/plugins/hermes-hq-browser/activity')

  const remote = await pluginSocket(hermes, () => ({
    base: 'https://studio.example.invalid',
    authenticatedFetch: async () => Response.json({ ticket: 'remote-once' }),
  }))('/api/plugins/hermes-hq-browser/activity', 256000)
  const remoteUrl = new URL(remote.url)
  remote.terminate()
  assert.equal(remoteUrl.pathname, '/api/plugins/hermes-hq-browser/activity')
  assert.equal(remoteUrl.searchParams.get('ticket'), 'remote-once')
})
