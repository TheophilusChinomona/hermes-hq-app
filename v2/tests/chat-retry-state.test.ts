import assert from 'node:assert/strict'
import test from 'node:test'

// The store reads these at import time. Every name and message is fictional.
const saved = new Map<string, string>()
const storage = {
  getItem: (k: string) => saved.get(k) ?? null,
  setItem(k: string, v: string) {
    saved.set(k, String(v))
    Object.defineProperty(storage, k, { value: String(v), enumerable: true, configurable: true })
  },
  removeItem(k: string) {
    saved.delete(k)
    delete (storage as Record<string, unknown>)[k]
  },
}
for (const k of Object.keys(storage)) Object.defineProperty(storage, k, { enumerable: false })
type Reply = (method: string, params: never) => Promise<unknown>
let call: Reply = async () => undefined
let rpc: (profile: string, method: string, params: never) => Promise<unknown> = async () => ({})
const page = Object.assign(globalThis, {
  localStorage: storage as unknown as Storage,
  hq: {
    call: (method: string, params: never) => call(method, params),
    rpc: (profile: string, method: string, params: never) => rpc(profile, method, params),
    windowAction: async () => undefined,
  },
  innerWidth: 1280,
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
  document: {
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, activeElement: null,
    hasFocus: () => true, visibilityState: 'visible', addEventListener() {}, documentElement: { dataset: {}, style: {} },
  },
})
Object.assign(page, { window: page })
const { earlier, loadChat, loadRoster, cancelSetup, discardFailed, markSeen, receive, send, setDraft, startDraft, syncGroups, update, useHQ } =
  await import('../src/store')
type State = ReturnType<typeof useHQ.getState>

const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))
const state = () => useHQ.getState()
const thread = (key = state().key) => state().threads[key]
function reset() {
  for (const k of [...saved.keys()]) storage.removeItem(k)
  call = async () => undefined
  rpc = async () => ({})
  useHQ.setState({
    status: 'online',
    host: { engine: 'hermes' } as unknown as State['host'],
    bots: [{ id: 'atlas', name: 'Atlas' }, { id: 'default', name: 'Hermes' }] as unknown as State['bots'],
    threads: {},
    key: '',
  })
}
async function draft(text = '') {
  startDraft('atlas')
  await settle()
  if (text) {
    setDraft(text, state().key)
    await settle(600)
  }
  return state().key
}
const opened = { profile: 'atlas', sid: 's1', rows: [], prompts: [], queued: [], running: false, files: [] }

test('a failed Try again shows its error when the connection reports offline first', async () => {
  reset()
  const base = thread(await draft())
  const key = 'atlas::main'
  for (const mode of ['retry', 'start'] as const) {
    useHQ.setState({ key, threads: { [key]: { ...base, requested: undefined, sid: undefined, error: 'First failure', loading: false } } })
    call = async (method) => {
      if (method !== 'open') return
      receive({ kind: 'connection', profile: 'atlas', state: 'offline' })
      await settle()
      throw Error('Hermes could not start')
    }
    await loadChat(key, false, mode)
    assert.equal(thread(key).loading, false)
    assert.equal(thread(key).error, 'Hermes could not start')
  }
})

test('retrying a failed first message does not leave its text in New chat', async () => {
  reset()
  const key = await draft('Order the brass samples')
  let fail = true
  call = async (method) => {
    if (method === 'open') return opened
    if (method !== 'send') return
    if (!fail) return { status: 'accepted', sid: 's1', run: 'r1' }
    fail = false
    throw Error('Please try again')
  }
  await send(undefined, false, undefined, key)
  const failed = thread(key).rows.find((m) => m.delivery === 'failed')
  assert.ok(failed)
  assert.equal(saved.get('hq.draft:' + key), '"Order the brass samples"')
  await send(undefined, false, failed.id, key)
  await settle()
  await draft()
  assert.equal(thread().draft, '')
})

test('dismissing a failed quoted reply clears only the saved draft that supplied it', async () => {
  for (const replacement of ['', 'A newer note']) {
    reset()
    const key = await draft('Order the brass samples')
    update(key, { quoted: { id: 'row:1', role: 'assistant', text: 'What next?', time: 1 } })
    call = async (method) => {
      if (method === 'send') throw Error('Please try again')
    }
    await send(undefined, false, undefined, key)
    const failed = thread(key).rows.find((m) => m.delivery === 'failed')
    assert.ok(failed)
    // The quote travels beside the words, so the saved text is only what was typed.
    assert.equal(failed.text, 'Order the brass samples')
    assert.equal(failed.replyContext?.text, 'What next?')
    if (replacement) storage.setItem('hq.draft:' + key, JSON.stringify(replacement))
    discardFailed(failed.id, key)
    useHQ.setState({ threads: {} })
    await draft()
    assert.equal(thread().draft, replacement)
  }
})

test('reconciliation clears the matching draft when a lost send was accepted', async () => {
  reset()
  const key = await draft('Order the brass samples')
  update(key, { sid: 's1', requested: 's1' })
  let accepted: string[] = []
  call = async (method) => {
    if (method === 'send') throw Error('Connection lost')
    if (method === 'open') return opened
    if (method === 'recoveryReview') return { accepted, waiting: [] }
  }
  await send(undefined, false, undefined, key)
  const unknown = thread(key).rows.find((m) => m.delivery === 'unknown')
  assert.ok(unknown)
  assert.equal(saved.get('hq.draft:' + key), '"Order the brass samples"')
  accepted = [unknown.id]
  await loadChat(key, true)
  assert.equal(saved.get('hq.draft:' + key), '""')
  assert.equal(thread(key).rows.some((row) => row.id === unknown.id), false)
})

test('New chat stays empty while the first message is sending, and a newer draft survives', async () => {
  reset()
  const key = await draft('Order the brass samples')
  call = async (method) => {
    if (method === 'open') return opened
    if (method !== 'send') return
    await settle(120)
    return { status: 'accepted', sid: 's1', run: 'r1' }
  }
  const sending = send(undefined, false, undefined, key)
  await settle()
  await draft()
  assert.equal(thread().draft, '')
  await sending
  await settle()
  assert.equal(thread().draft, '')
  useHQ.setState({ threads: {} })
  storage.setItem('hq.draft:' + key, '"A newer note"')
  await draft()
  assert.equal(thread().draft, 'A newer note')
})

test('a group keeps its loaded history through a reconnect or a message that arrives mid-refresh', async () => {
  for (const change of ['reconnect', 'race', 'new authority'] as const) {
    reset()
    let latest = 300, ahead = 0, gateway = 'one'
    rpc = async (_profile, method, params) => {
      const { since_seq, limit } = params as { since_seq: number; limit: number }
      const room = { room_id: 'r', name: 'Studio', revision: 1, latest_seq: latest, members: [], authority_gateway_id: gateway }
      if (method === 'groups.state') return { room, driver_status: { working: false, pending_actions: [] } }
      if (method === 'groups.capabilities') return { methods: [] }
      if (method !== 'groups.log') return {}
      const end = latest + ahead
      return {
        latest_seq: end,
        has_more: since_seq + limit < end,
        events: Array.from({ length: Math.min(limit, end - since_seq) }, (_, i) => ({
          seq: since_seq + i + 1, event_id: 'e' + (since_seq + i + 1), kind: 'message.user', created_at: 1700000000 + since_seq + i,
          actor: { kind: 'user', id: 'reader' }, payload: { text: 'Entry ' + (since_seq + i + 1) },
        })),
      }
    }
    const base = thread(await draft())
    const key = 'room:r::main'
    useHQ.setState({ key, threads: { [key]: { ...base, profile: 'room:r', requested: undefined, sid: undefined, rows: [], loading: false } } })
    await loadChat(key)
    await earlier(key)
    assert.equal(thread(key).rows.length, 300)
    if (change === 'race') {
      latest = 301
      ahead = 1
      await loadChat(key, true)
    } else {
      if (change === 'new authority') gateway = 'two'
      receive({ kind: 'connection', profile: 'default', state: 'offline' })
      receive({ kind: 'connection', profile: 'default', state: 'online' })
      await settle(1500)
    }
    // Another gateway's copy of a room must never be joined to this one.
    assert.equal(thread(key).rows.length >= 300, change !== 'new authority', change)
  }
})

test('a group reply is marked unread when two list refreshes overlap, and not after it was read', async () => {
  for (const second of ['none', 'overlap', 'read'] as const) {
    reset()
    let seq = 1
    rpc = async (_profile, method) => {
      if (method === 'groups.list')
        return { rooms: [{ room_id: 'r', name: 'Design', members: [{ profile: 'default' }, { profile: 'atlas' }], revision: 1, latest_seq: seq, updated_at: 1700000000 + (seq - 1) * 60 }] }
      await settle()
      return {
        latest_seq: seq,
        has_more: false,
        events: Array.from({ length: seq }, (_, i) => ({
          seq: i + 1, room_id: 'r', event_id: 'e' + (i + 1), kind: i ? 'message.member' : 'message.user', created_at: 1700000000 + i * 60,
          actor: { kind: i ? 'member' : 'user', id: i ? 'atlas' : 'reader' }, payload: { text: 'Note ' + i },
        })),
      }
    }
    useHQ.setState((s) => ({ active: 'default', key: 'default::main', prefs: { ...s.prefs, unread: [], seen: {} } }))
    await syncGroups()
    seq = 2
    const first = syncGroups()
    if (second !== 'none') {
      await settle(8)
      if (second === 'read') markSeen('room:r', Date.now(), true)
      await syncGroups()
    }
    await first
    assert.deepEqual(state().prefs.unread, second === 'read' ? [] : ['room:r'], second)
  }
})

test('marking a Bot read clears its side chats, and only its own', async () => {
  reset()
  const base = thread(await draft())
  const side = (profile: string) => ({ ...base, profile, sid: 'side', requested: 'side', unread: true })
  useHQ.setState({ threads: { 'atlas::side': side('atlas'), 'default::side': side('default') } })
  markSeen('atlas', Date.now(), true)
  assert.equal(thread('atlas::side').unread, false)
  assert.equal(thread('default::side').unread, true)
})

test('Cancel connection names the setup request that is running', async () => {
  reset()
  const calls: [string, Record<string, string>][] = []
  call = (method, params) => {
    calls.push([method, params])
    return method === 'roster' ? new Promise(() => {}) : Promise.resolve()
  }
  useHQ.setState({ bots: [], status: 'offline' })
  void loadRoster('start')
  await settle()
  void cancelSetup()
  const id = calls.find(([method]) => method === 'cancelSetup')?.[1].id
  assert.ok(id)
  assert.equal(calls.find(([method]) => method === 'roster')?.[1].setupId, id)
})

test('side chat badges follow the account and clear only when the right conversation is visible', async () => {
  reset()
  const { setSideUnread, readVisibleChats } = await import('../src/store')
  const base = thread(await draft())
  const host = { ...state().host!, gatewayId: 'studio' }
  const key = 'atlas::proof'
  useHQ.setState({
    host, active: 'atlas', key, noChat: false, modal: undefined, workspace: undefined,
    threads: { [key]: { ...base, profile: 'atlas', requested: 'proof', sid: 'proof', loading: true } },
  })
  setSideUnread('atlas', 'proof', true)
  setSideUnread('atlas', 'notes', true)
  setSideUnread('default', 'proof', true)
  useHQ.setState({ host: { ...host, gatewayId: 'other' } })
  assert.equal(state().sideUnread.size, 0)
  useHQ.setState({ host: { ...host, readOnly: true } })
  const unread = () => Array.from(state().sideUnread.get('atlas') ?? [])
  assert.deepEqual(unread(), ['proof', 'notes'])
  readVisibleChats()
  assert.deepEqual(unread(), ['proof', 'notes'])
  update(key, { loading: false, error: 'Could not open the chat' })
  readVisibleChats()
  assert.deepEqual(unread(), ['proof', 'notes'])
  update(key, { error: undefined })
  useHQ.setState({ modal: 'search' })
  readVisibleChats()
  assert.deepEqual(unread(), ['proof', 'notes'])
  useHQ.setState({ modal: undefined })
  readVisibleChats()
  assert.deepEqual(unread(), ['notes'])
  markSeen('atlas', Date.now(), true)
  useHQ.setState({ host: { ...host, gatewayId: 'other' } })
  useHQ.setState({ host })
  assert.deepEqual(unread(), [])
  assert.deepEqual([...state().sideUnread.get('default')!], ['proof'])
})

test('live side replies mark a covered conversation, leave the main chat alone and ignore a silent run', async () => {
  reset()
  const { readVisibleChats } = await import('../src/store')
  const { emptyThread } = await import('../src/shared/messages')
  const key = 'atlas::proof'
  const host = { ...state().host!, gatewayId: 'live' }
  useHQ.setState(s => ({
    host, active: 'atlas', key, noChat: false, modal: 'search', workspace: undefined,
    prefs: { ...s.prefs, notifications: false, unread: [] },
    threads: { [key]: { ...emptyThread('atlas', 'proof'), sid: 'proof' } },
  }))
  function finish(run: string, text: string) {
    update(key, t => ({ ...t, running: true, rows: [...t.rows,
      { id: run, role: 'user', text: 'Review the drawing', time: Date.now(), run }] }))
    const chat = { kind: 'chat' as const, profile: 'atlas', sid: 'proof', run }
    receive({ ...chat, type: 'message.start', payload: {} })
    receive({ ...chat, type: 'message.complete', payload: { text, status: 'completed' } })
  }
  finish('a', 'The drawing is ready')
  assert.equal(state().sideUnread.get('atlas')?.has('proof'), true)
  assert.deepEqual(state().prefs.unread, [])
  assert.equal(thread(key).unread, true)
  useHQ.setState({ modal: undefined })
  readVisibleChats()
  assert.equal(state().sideUnread.size, 0)
  finish('b', 'A visible reply')
  assert.equal(state().sideUnread.size, 0)
  useHQ.setState({ modal: 'search' })
  finish('c', '[SILENT]')
  assert.equal(state().sideUnread.size, 0)
})
