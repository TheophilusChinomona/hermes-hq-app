import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mock, test } from 'node:test'
import { WebSocketServer } from 'ws'
import { createOpenClawCredentials, OpenClawTransport } from '../electron/openClawTransport'
import type { LiveData } from '../src/shared/clawLive'
import { renamePreferences } from '../src/shared/profileRename'
import { talkEngine } from '../src/shared/voicePreferences'
import type { Preferences } from '../src/store'
import { workbench } from './support/claw-tools'

type Any = any
const run = (a: ReturnType<typeof workbench>, action: 'refresh' | 'back' | 'close', page: string) =>
  a.service.run({ profile: 'main', action, page })

test('an open section refreshes on the new connection while its old controls and reviews stay unusable', async () => {
  const a = workbench({
    'secrets.store.list': () => ({ entries: [{ name: 'PAPER_KEY', kind: 'secret', allowedHosts: [] }] }),
    'secrets.store.delete': () => ({ ok: true }),
    'secrets.store.set': () => ({ ok: true }),
  })
  const old = await a.open('secrets')
  const ticket = await a.review(old, 'Replace value', { kind: 'secret', value: 'fictional', hosts: '' })
  a.state.epoch = 'second'
  await assert.rejects(a.confirm(old, ticket.token), /changed/)
  await assert.rejects(a.review(old, 'Replace value', { kind: 'secret', value: 'fictional', hosts: '' }), /changed/)
  await assert.rejects(a.service.run({ profile: 'maple', action: 'refresh', page: old.id }), /changed/)
  const fresh = (await run(a, 'refresh', old.id)).panel!
  assert.notEqual(fresh.id, old.id)
  await assert.rejects(a.confirm(fresh, ticket.token), /changed/)
  assert.equal(a.sent('secrets.store.set').length, 0)
  await a.apply(fresh, 'Replace value', { kind: 'secret', value: 'fictional', hosts: '' })
  assert.equal(a.sent('secrets.store.set').length, 1)
  a.service.clear()
})

test('an open section refreshes after half an hour, and Back leaves a live terminal after a reconnect', async () => {
  const shell = { sessionId: 'one', shell: '/bin/zsh', owner: 'conn', attached: false }
  const a = workbench({
    'portal.list': () => ({ portals: [] }),
    'portal.open': () => ({}),
    'terminal.list': () => ({ sessions: [shell] }),
    'terminal.attach': () => ({ ...shell, buffer: 'hi', seq: 2 }),
    'terminal.input': () => ({ ok: true }),
  })
  const idle = await a.open('portals')
  const now = Date.now()
  mock.method(Date, 'now', () => now + 1860000)
  try {
    const other = await a.open('liveWorkspace')
    await assert.rejects(a.review(idle, 'Open portal', { port: '3000', title: '', path: '/' }), /changed/)
    assert.equal((await run(a, 'refresh', idle.id)).panel!.title, idle.title)
    const live = await a.apply(await a.visit(other, 'Terminal'), 'Attach')
    await a.stream(live, { action: 'start' })
    a.state.epoch = 'second'
    await assert.rejects(a.stream(live, { action: 'keys', value: 'A' }), /changed/)
    assert.equal((await run(a, 'back', live.id)).panel!.title, 'Terminal')
  } finally {
    mock.restoreAll()
    a.service.clear()
  }
})

test('clearing the allowed hosts of a protected entry removes the stored restriction', async () => {
  let entry: Any = { name: 'PAPER_KEY', kind: 'secret', allowedHosts: ['api.example.com'] }
  const a = workbench({
    'secrets.store.list': () => ({ entries: [entry] }),
    // OpenClaw keeps the stored hosts when the field is absent and clears them for an empty list.
    'secrets.store.set': (p: Any) => {
      entry = { name: p.name, kind: p.kind, allowedHosts: p.allowedHosts ?? entry.allowedHosts }
      return { ok: true }
    },
  })
  const values = { kind: 'secret', value: 'fictional', hosts: '' }
  await a.apply(await a.open('secrets'), 'Replace value', values)
  assert.deepEqual(entry.allowedHosts, [])
  await a.apply(await a.open('secrets'), 'Replace value', values)
  assert.equal('allowedHosts' in a.sent('secrets.store.set')[1], false)
  a.service.clear()
})

// The check in OpenClaw's config.patch: removing a list needs its exact path in replacePaths.
const object = (v: unknown): v is Any => !!v && typeof v === 'object' && !Array.isArray(v)
const lists = (old: unknown, path: string): string[] =>
  Array.isArray(old) ? [path] : object(old) ? Object.entries(old).flatMap(([k, v]) => lists(v, path + '.' + k)) : []
function removedLists(old: Any, patch: Any, at = ''): string[] {
  if (!object(old) || !object(patch)) return []
  return Object.entries(patch).flatMap(([k, v]) => {
    const path = at ? at + '.' + k : k
    if (Array.isArray(old[k]))
      return Array.isArray(v) && old[k].every((item: unknown) => v.includes(item)) ? [] : [path]
    return object(old[k]) && !object(v) ? lists(old[k], path) : removedLists(old[k], v, path)
  })
}
test('null removes a channel list, or an object holding one, as the field help says', async () => {
  const sourceConfig = { channels: { paper: { allowFrom: ['x'], dm: { policy: 'open', allowFrom: ['y'] }, mode: 'on' } } }
  const a = workbench({
    'channels.status': () => ({ channelOrder: ['paper'], channels: { paper: { configured: true } }, channelAccounts: {} }),
    'config.get': () => ({ hash: 'a', valid: true, sourceConfig }),
    'config.patch': (p: Any) => {
      const open = removedLists(sourceConfig, JSON.parse(p.raw)).filter((path) => !p.replacePaths?.includes(path))
      if (open.length) throw Error('config.patch would remove entries from array path(s): ' + open.join(', '))
      return { ok: true, hash: 'b' }
    },
  })
  for (const [change, paths] of [
    [{ allowFrom: null }, ['channels.paper.allowFrom']],
    [{ dm: null }, ['channels.paper.dm.allowFrom']],
    [{ dm: { policy: 'open', allowFrom: null } }, ['channels.paper.dm.allowFrom']],
    [{ allowFrom: ['z'] }, ['channels.paper.allowFrom']],
    [{ mode: null }, undefined],
  ] as const) {
    const data = JSON.stringify({ ...sourceConfig.channels.paper, ...change })
    const panel = await a.visit(await a.visit(await a.open('channelManager'), 'Manage paper'), 'Configuration')
    await a.apply(panel, 'Edit channel settings', { data })
    assert.deepEqual(a.sent('config.patch').at(-1)!.replacePaths, paths)
  }
  a.service.clear()
})

test('provider and search tests appear only with the management access OpenClaw requires', async () => {
  const a = workbench({
    'models.authStatus': () => ({
      providers: [{ provider: 'studio', status: 'ok', profiles: [{ profileId: 'home', type: 'oauth' }] }],
      providerCapabilities: [],
    }),
    'models.probe': () => ({ status: 'ok' }),
    'webSearch.status': () => ({ route: { kind: 'plugin', testable: true }, testProvider: { id: 'studio' } }),
    'webSearch.test': () => ({ status: 'ok', results: [] }),
  })
  const tests = async () =>
    [...a.actions(await a.open('providers')), ...a.actions(await a.open('search'))]
      .map((c) => c.label)
      .filter((name) => name.startsWith('Test '))
  assert.deepEqual([...new Set(await tests())].sort(), ['Test provider', 'Test search', 'Test sign-in'])
  a.state.admin = false
  assert.deepEqual(await tests(), [])
  a.service.clear()
})

test('a board without an accent can be edited, and an existing accent can be cleared', async () => {
  let board: Any = { id: 'press', name: 'Press' }
  const a = workbench({
    'workboard.cards.list': () => ({ boards: [board], cards: [] }),
    // normalizeBoardMetadata in OpenClaw's Workboard.
    'workboard.boards.upsert': (p: Any) => {
      const clear = p.clearAppearance === undefined ? [] : p.clearAppearance
      if (!Array.isArray(clear) || clear.some((field) => field !== 'icon' && field !== 'color'))
        throw Error('clearAppearance must be an array containing only icon or color.')
      board = { ...board, name: p.name, color: clear.includes('color') ? undefined : (p.color ?? board.color) }
      return { board }
    },
  })
  const edit = async (name: string, color: string) =>
    a.apply(await a.visit(await a.open('workboard'), 'Open board'), 'Edit board', { name, description: '', color })
  await edit('Pressroom', '')
  assert.equal(board.name, 'Pressroom')
  await edit('Pressroom', 'teal')
  assert.equal(board.color, 'teal')
  await edit('Pressroom', '')
  assert.equal(board.color, undefined)
  a.service.clear()
})

test('a portal on its own listener can be previewed, and its token never travels over plain HTTP', async () => {
  const entry = {
    id: 'p3000',
    title: 'Dev',
    port: 3000,
    listenPort: 51234,
    tokenQuery: 'openclaw_portal=private-portal',
    url: 'http://127.0.0.1:51234/?openclaw_portal=private-portal',
    publicUrl: 'http://127.0.0.1:51234/',
  }
  let gateway = 'ws://127.0.0.1:18789'
  const views: string[] = []
  const a = workbench(
    { 'portal.list': () => ({ portals: [entry] }) },
    { gateway: () => gateway, view: async (url) => void views.push(url) },
  )
  const offered = async () => a.actions(await a.open('portals')).some((c) => c.label === 'Preview portal')
  const panel = await a.open('portals')
  assert.doesNotMatch(JSON.stringify(panel), /private-portal/)
  await a.apply(panel, 'Preview portal')
  assert.deepEqual(views, [entry.url])
  gateway = 'wss://studio.example'
  assert.equal(await offered(), false)
  entry.url = entry.url.replace('http://127.0.0.1', 'https://studio.example')
  entry.publicUrl = 'https://studio.example:51234/'
  await a.apply(await a.open('portals'), 'Preview portal')
  assert.deepEqual(views[1], entry.url)
  entry.url = entry.url.replace('https:', 'http:')
  assert.equal(await offered(), false)
  a.service.clear()
})

test('terminal output that arrives while attaching is shown once', async (t) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  t.after(() => {
    for (const ws of server.clients) ws.terminate()
    server.close()
  })
  let caps: string[] = []
  server.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'event', event: 'connect.challenge', payload: { nonce: 'n', ts: Date.now() } }))
    ws.on('message', (data) => {
      const { id, params } = JSON.parse(data.toString())
      caps = params.caps
      const payload = { type: 'hello-ok', protocol: 4, auth: { role: 'operator', deviceToken: 'd', scopes: [] } }
      ws.send(JSON.stringify({ type: 'res', id, ok: true, payload }))
    })
  })
  const client = new OpenClawTransport(
    'ws://127.0.0.1:' + (server.address() as { port: number }).port,
    createOpenClawCredentials({ token: 'fictional' }),
  )
  await client.connect()
  client.close()
  const shell = { sessionId: 'one', shell: '/bin/zsh', owner: 'conn', attached: false }
  const replay = '$ make\r\nbuild done\r\n'
  const packets: LiveData[] = []
  const a = workbench(
    {
      'terminal.list': () => ({ sessions: [shell] }),
      'terminal.input': () => ({ ok: true }),
      'terminal.attach': () => {
        a.event('terminal.data', { sessionId: 'one', data: 'build done\r\n', seq: replay.length })
        // OpenClaw reports the replay's position only to clients that advertise this capability.
        return { ...shell, buffer: replay, ...(caps.includes('terminal-offset-seq') ? { seq: replay.length } : {}) }
      },
    },
    { live: ({ data }) => packets.push(data) },
  )
  const view = await a.apply(await a.visit(await a.open('liveWorkspace'), 'Terminal'), 'Attach')
  await a.stream(view, { action: 'start' })
  assert.equal(packets.flatMap((d) => (d.kind === 'output' ? [Buffer.from(d.data).toString()] : [])).join(''), replay)
  a.service.clear()
})

test('a Bot keeps its own voice chat engine when its handle changes', () => {
  const prefs = {
    appearance: {}, pinned: [], rowOrder: [], muted: [], unread: [], muteUntil: {}, seen: {}, readMarks: {},
    inboxAlerts: {}, botChats: {}, voices: {}, favorites: {}, replyLinks: {}, sessionPrefs: {}, hiddenArtifacts: [],
    last: 'studio', quickBoard: { tiles: [] }, // A removed Bot may have left its choice under the new handle.
    talkEngine: { design: 'standard', studio: 'gpt-live', 'studio-2': 'standard' },
  } as unknown as Preferences
  const next = { ...prefs, ...renamePreferences(prefs, 'studio', 'design') }
  assert.equal(talkEngine(next, 'design'), 'gpt-live')
  assert.deepEqual(next.talkEngine, { design: 'gpt-live', 'studio-2': 'standard' })
})
