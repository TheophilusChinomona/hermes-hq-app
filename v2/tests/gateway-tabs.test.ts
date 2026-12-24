import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { GatewayTabs } from '../electron/gatewayTabs'
import type { GatewayTabRoute, GatewayTabSnapshot } from '../src/shared/gatewayTabs'
import type { RemoteGatewayState } from '../src/shared/types'

const studio = { id: 'studio', name: 'Studio', base: 'https://studio.test' }
const local = { gateway: '', profile: 'jasper', title: 'Jasper' }
const remote = { ...local, gateway: studio.id }
const none = { history: [], index: -1 }

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hqbot-gateway-tabs-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text).reverse(),
    decryptString: (bytes: Buffer) => Buffer.from(bytes).reverse().toString(),
  }
  const directory: RemoteGatewayState = {
    active: '',
    gateways: [{ ...studio }],
  }
  const events: GatewayTabSnapshot[] = []
  const start = () =>
    new GatewayTabs(
      root,
      cipher,
      () => directory,
      (snapshot) => events.push(snapshot),
    )
  const sealed = () => readFileSync(join(root, 'gateway-tabs.bin'))
  return { directory, start, tabs: start(), events, sealed, cipher }
}

test('combined tabs require two saved gateways, explicit opt-in, and a participating caller', (t) => {
  const { directory, tabs, events } = fixture(t)
  directory.gateways.shift()
  assert.equal(tabs.request('', {}).available, false)
  assert.throws(() => tabs.request('', { enabled: true }), /available/)
  directory.gateways.push(studio)
  tabs.accountsChanged()
  const initial = tabs.request('', {})
  assert.equal(initial.available, true)
  assert.equal(initial.enabled, false)
  assert.deepEqual(initial.gateways, [
    { id: '', name: 'Local Hermes' },
    { id: 'studio', name: 'Studio' },
  ])
  assert.throws(() => tabs.request('claw', {}), /available/)
  assert.throws(() => tabs.request('missing', { enabled: true }), /available/)
  events.length = 0
  const shared = tabs.request('studio', { enabled: true })
  assert.deepEqual(
    events.map((e) => e.id),
    ['', 'studio'],
  )
  assert.ok(events.every((e) => e.enabled && e.revision === shared.revision))
  tabs.focus('studio')
  assert.equal(events.at(-1)?.focusedId, 'studio')
  tabs.focus('claw')
  assert.equal(events.at(-1)?.focusedId, undefined)
  assert.equal(events.at(-1)?.revision, shared.revision)
})

test('a saved OpenClaw gateway participates in the opted-in shared strip', (t) => {
  const { directory, tabs } = fixture(t)
  directory.gateways = [{ id: 'claw', name: 'OpenClaw', base: 'wss://claw.test', engine: 'openclaw' }]
  const shared = tabs.request('claw', { enabled: true })
  assert.equal(shared.available, true)
  tabs.focus('claw')
  assert.equal(tabs.request('', {}).focusedId, 'claw')
  tabs.checkSelection('', 'claw', { profile:'ivy' })
})

test('duplicate gateway names stay distinct through reordering without renaming the saved accounts', (t) => {
  const { tabs, directory } = fixture(t)
  directory.gateways.push({ ...studio, id: 'studioB' }, { ...studio, id: 'studioC', name: 'Local Hermes' })
  const labels = () => Object.fromEntries(tabs.request('', {}).gateways.map((g) => [g.id, g.name]))
  const names = labels()
  assert.deepEqual(names, {
    '': 'Local Hermes',
    studio: 'Studio',
    studioB: 'Studio (2)',
    studioC: 'Local Hermes (2)',
  })
  directory.gateways.reverse()
  tabs.accountsChanged()
  assert.deepEqual(labels(), names)
  assert.equal(directory.gateways[0].name, 'Local Hermes')
})

test('the shared bar keeps Bot, room, and session identities and pins while drafts and history stay off disk', (t) => {
  const { tabs, start, events, sealed, cipher } = fixture(t)
  const { revision } = tabs.request('', { enabled: true })
  const chat = {
    ...local,
    sid: 'thread',
    title: 'Proofs',
    pinned: true,
    busy: true,
    unread: true,
    used: 1000,
  }
  const otherChat = { ...chat, gateway: 'studio', title: 'Print order', pinned: false }
  const room = { ...local, profile: 'room:studio', title: 'Design team' }
  const draft = { ...local, draftKey: 'jasper::draft-1', title: 'Private draft' }
  const sensitive = {
    ...local,
    messages: ['Private text'],
    prompts: ['Private approval'],
    token: 'Private credential',
  }
  const history: GatewayTabRoute[] = [sensitive, { ...remote, page: 'jobs' }, otherChat]
  events.length = 0
  const saved = tabs.request('studio', {
    revision,
    tabs: [remote, sensitive, room, draft, chat, otherChat, chat],
    history,
    index: 1,
  })
  assert.deepEqual(
    events.map((e) => e.id),
    [''],
  )
  assert.deepEqual(events[0].tabs, saved.tabs)
  assert.equal(saved.history[1].page, 'jobs')
  assert.equal(saved.index, 1)
  assert.deepEqual(
    saved.tabs.map((t) => t.title),
    ['Proofs', 'Jasper', 'Jasper', 'Design team', 'Print order'],
  )
  assert.deepEqual(
    [saved.tabs[0], saved.tabs[4]].map((t) => t.gateway),
    ['', 'studio'],
  )
  assert.equal(saved.tabs[0].busy, true)
  assert.equal(saved.tabs[0].unread, true)
  assert.doesNotMatch(JSON.stringify(events), /Private|draftKey|prompts|messages|token|https:/)
  assert.doesNotMatch(sealed().toString(), /Jasper|Proofs/)
  assert.doesNotMatch(cipher.decryptString(sealed()), /Private|busy|unread|history|jobs|https:/)
  tabs.closed('studio')
  const closed = tabs.request('', {})
  assert.equal(closed.tabs[0].busy, true)
  assert.equal(closed.tabs[4].busy, undefined)
  const restored = start().request('studio', {})
  assert.equal(restored.enabled, true)
  assert.deepEqual(restored.history, [])
  assert.equal(restored.index, -1)
  assert.deepEqual(
    restored.tabs.map((t) => t.title),
    saved.tabs.map((t) => t.title),
  )
  assert.equal(restored.tabs[0].pinned, true)
  assert.equal(restored.tabs[0].used, 1000)
  assert.ok(restored.tabs.every((t) => !t.busy))
})

test('simultaneous edits cannot overwrite a newer strip or a change of mode', (t) => {
  const { tabs, events, start } = fixture(t)
  const { revision } = tabs.request('', { enabled: true })
  const first = tabs.request('', { revision, tabs: [local], history: [local], index: 0 })
  events.length = 0
  const stale = tabs.request('studio', { revision, tabs: [remote], ...none })
  assert.equal(stale.conflict, true)
  assert.equal(stale.revision, first.revision)
  assert.deepEqual(stale.tabs, first.tabs)
  assert.equal(events.length, 0)
  const merged = tabs.request('studio', {
    revision: stale.revision,
    tabs: [...stale.tabs, remote],
    history: [...stale.history, remote],
    index: 1,
  })
  const off = tabs.request('', { enabled: false })
  assert.deepEqual(off.tabs, [])
  assert.deepEqual(off.history, [])
  assert.equal(tabs.request('studio', { revision: merged.revision, tabs: [], ...none }).conflict, true)
  const relaunched = start()
  assert.equal(relaunched.request('studio', {}).enabled, false)
  const on = relaunched.request('', { enabled: true })
  assert.deepEqual(on.tabs, merged.tabs)
  assert.deepEqual(on.history, [])
})

test('renaming a gateway preserves order and removing it forgets only its destinations', (t) => {
  const { tabs, start, directory, events, cipher, sealed } = fixture(t)
  directory.gateways.push({ ...studio, id: 'other', name: 'Other' })
  const { revision } = tabs.request('', { enabled: true })
  const other = { ...remote, gateway: 'other' }
  const list = [remote, local, other]
  tabs.request('', { revision, tabs: list, history: list, index: 1 })
  directory.gateways[0].name = 'Printing'
  tabs.accountsChanged()
  assert.equal(events.at(-1)?.gateways[1].name, 'Printing')
  assert.deepEqual(
    events.at(-1)?.tabs.map((t) => t.gateway),
    ['studio', '', 'other'],
  )
  directory.gateways.shift()
  tabs.accountsChanged()
  const next = tabs.request('', {})
  assert.equal(next.enabled, true)
  assert.equal(next.index, 0)
  assert.equal(next.history[0].gateway, '')
  assert.deepEqual(
    next.tabs.map((t) => t.gateway),
    ['', 'other'],
  )
  assert.throws(() => tabs.request('studio', {}), /available/)
  assert.doesNotMatch(cipher.decryptString(sealed()), /studio/)
  directory.gateways.pop()
  tabs.accountsChanged()
  assert.equal(tabs.request('', {}).available, false)
  assert.equal(tabs.request('', {}).enabled, false)
  directory.gateways.push(studio)
  assert.deepEqual(
    start()
      .request('', { enabled: true })
      .tabs.map((t) => t.gateway),
    [''],
  )
})

test('invalid identities, private history, and unavailable secure storage leave the previous revision intact', (t) => {
  const { tabs, cipher } = fixture(t)
  const { revision } = tabs.request('', { enabled: true })
  const update = { revision, tabs: [local], history: [local], index: 0 }
  for (const bad of [
    { tabs: [{ ...remote, gateway: 'claw' }] },
    { tabs: [{ profile: 'jasper' }] },
    { history: [{ ...remote, gateway: 'missing' }] },
    { history: [{ ...local, draftKey: 'private' }] },
    { history: [{ ...local, page: 'unknown' }] },
    { history: [{ ...local, page: 'jobs', sid: 'thread' }] },
    { history: Array(41).fill(remote) },
    { index: -1 },
    { index: 1 },
  ])
    assert.throws(() => tabs.request('', { ...update, ...bad }), /available/)
  cipher.isEncryptionAvailable = () => false
  assert.throws(() => tabs.request('', update), /Unlock secure storage/)
  assert.equal(tabs.request('studio', {}).revision, revision)
  assert.deepEqual(tabs.request('studio', {}).tabs, [])
  cipher.isEncryptionAvailable = () => true
  assert.equal(tabs.request('', update).revision, revision + 1)
})

test('cross-gateway history only opens the matching entry on a participating gateway', (t) => {
  const { tabs } = fixture(t)
  const { revision } = tabs.request('', { enabled: true })
  const selection = { profile: 'jasper', page: 'jobs' as const, historyIndex: 1 }
  tabs.request('', {
    revision,
    tabs: [local, remote],
    history: [local, { ...remote, page: 'jobs' }],
    index: 0,
  })
  tabs.checkSelection('', 'studio', selection)
  tabs.checkSelection('studio', '', { profile: 'jasper', historyIndex: 0 })
  assert.throws(() => tabs.checkSelection('claw', 'studio', selection), /available/)
  assert.throws(() => tabs.checkSelection('', 'claw', selection), /available/)
  assert.throws(() => tabs.checkSelection('', 'studio', { ...selection, historyIndex: 0 }), /history/)
  assert.throws(() => tabs.checkSelection('', 'studio', { ...selection, profile: 'atlas' }), /history/)
  tabs.request('', { enabled: false })
  assert.throws(() => tabs.checkSelection('', 'studio', selection), /available/)
})

test('a gateway can retire stale sessions and handles without revealing or enabling the combined strip', (t) => {
  const { tabs, start } = fixture(t)
  const { revision } = tabs.request('', { enabled: true })
  const proof = { ...local, sid: 'proofs', pinned: true }
  const second = { ...remote, sid: 'proofs' }
  tabs.request('', { revision, tabs: [local, remote, proof, second], ...none })
  tabs.request('', { enabled: false })
  const removed = tabs.request('', { destination: { profile: 'jasper', sid: 'proofs' } })
  assert.deepEqual(removed.tabs, [])
  assert.equal(removed.enabled, false)
  tabs.request('', { destination: { profile: 'jasper', rename: 'atlas' } })
  const restored = start()
  const saved = restored.request('studio', { enabled: true })
  assert.deepEqual(
    saved.tabs.map((tab) => [tab.gateway, tab.profile, tab.sid]),
    [
      ['', 'atlas', undefined],
      ['studio', 'jasper', undefined],
      ['studio', 'jasper', 'proofs'],
    ],
  )
  const history = [local, remote, second]
  restored.request('studio', { revision: saved.revision, tabs: saved.tabs, history, index: 2 })
  const changed = restored.request('studio', { destination: { profile: 'jasper' } })
  assert.equal(changed.tabs.length, 1)
  assert.equal(changed.history.length, 1)
  assert.equal(changed.index, 0)
  assert.throws(
    () => restored.request('', { destination: { profile: 'atlas', rename: 'atlas' } }),
    /available/,
  )
})

test('All Gateways keeps one set of view choices and one section order across windows and restarts', (t) => {
  const { tabs, events, start } = fixture(t)
  assert.equal(tabs.request('', { view: { botSort: 'manual' } }).view, undefined)
  tabs.request('', { enabled: true })
  const mine = { botKind: 'groups', botSort: 'manual', flatBots: true, gatewayOrder: ['studio', 'gone', 'studio'] } as const
  events.length = 0
  const shared = tabs.request('', { view: { ...mine, gatewayOrder: [...mine.gatewayOrder] }, seed: true })
  const view = { botKind: 'groups', botSort: 'manual', flatBots: true, gatewayOrder: ['studio'] }
  assert.deepEqual(shared.view, view)
  assert.deepEqual(events.map((e) => [e.id, e.view]), [['studio', view]])
  // A window that opens later follows the shared choices instead of replacing them.
  assert.deepEqual(tabs.request('studio', { view: { botSort: 'recent' }, seed: true }).view, view)
  tabs.focus('studio')
  assert.deepEqual(events.at(-1)?.view, view)
  const { botKind: _, ...kept } = view
  assert.deepEqual(start().request('studio', {}).view, kept)
  tabs.request('studio', { enabled: false })
  assert.equal(tabs.request('', {}).view, undefined)
})
