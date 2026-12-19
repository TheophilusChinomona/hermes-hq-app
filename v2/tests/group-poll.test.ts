import assert from 'node:assert/strict'
import test from 'node:test'
const saved = new Map<string, string>()
const storage = { getItem: (k: string) => saved.get(k) ?? null, setItem(k: string, v: string) { saved.set(k, String(v)) }, removeItem(k: string) { saved.delete(k) } }
let rpc: (p: string, m: string, q: never) => Promise<unknown> = async () => ({})
let call: (m: string, q: never) => Promise<unknown> = async () => undefined
const base = { addEventListener() {}, removeEventListener() {} }
const page = Object.assign(globalThis, base, {
  localStorage: storage as unknown as Storage,
  hq: { call: (m: string, q: never) => call(m, q), rpc: (p: string, m: string, q: never) => rpc(p, m, q), windowAction: async () => undefined, listen: () => () => {}, on: () => () => {} },
  innerWidth: 1280,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
  document: { ...base, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, activeElement: null, hidden: false,
    hasFocus: () => true, visibilityState: 'visible', documentElement: { dataset: {}, style: {} } },
})
Object.assign(page, { window: page })
const { loadChat, start, useHQ } = await import('../src/store')
const room_id = 'hq-app-' + 'a'.repeat(32), id = 'room:' + room_id, key = id + '::main'
const ev = (seq: number, text: string) => ({ room_id, seq, event_id: 'e' + seq, kind: 'message.user', actor: { kind: 'user', id: 'owner' }, created_at: 1780000000 + seq, payload: { text } })

for (const app of [true, false]) test(`${app ? 'app-run' : 'hosted, no change events'} group: a message from another device appears while idle and focused`, { timeout: 60000 }, async (t) => {
  const log = [ev(1, 'First')]
  let reads = 0
  const room = () => ({ room_id, name: 'Fictional group', members: [], revision: 1, authority_gateway_id: 'g', authority_epoch: 1, latest_seq: log.length })
  rpc = async (_p, method, q: never) => {
    if (method === 'groups.state') { reads++; return { room: room(), driver_status: { working: false }, ...(app ? { app: { activity: [], holds: [], dismissals: [], prompts: [] } } : {}) } }
    if (method === 'groups.log') { const { since_seq, limit } = q as { since_seq: number; limit: number }
      return { events: log.slice(since_seq, since_seq + limit), latest_seq: log.length, has_more: false, authority: { gateway_id: 'g', epoch: 1 } } }
    if (method === 'groups.capabilities') return { methods: ['groups.state', 'groups.log'] }
    if (method === 'groups.list') return { rooms: [room()] }
    return {}
  }
  call = async (m) => m === 'host' ? { engine: 'hermes', platform: 'darwin' } : m === 'recoveryReview' || m === 'keepChats' ? undefined : new Promise(() => {})
  const stop = start()
  t.after(() => stop?.())
  useHQ.setState({ status: 'online', key, active: id, host: { engine: 'hermes' } as never,
    bots: [{ id, name: 'Fictional group', members: [], roomSeq: 1, roomRevision: 1 }] as never,
    threads: { [key]: { profile: id, sid: room_id, rows: [], prompts: [], queued: [], files: [], text: '', draft: '' } as never } })
  await loadChat(key, true)
  const texts = () => useHQ.getState().threads[key].rows.map((r) => r.text)
  assert.deepEqual(texts(), ['First'], JSON.stringify(useHQ.getState().threads[key].error))
  const before = reads
  log.push(ev(2, 'Posted from iPhone'))
  let at = 0
  const t0 = Date.now()
  while (Date.now() - t0 < 20000 && !at) { await new Promise(r => setTimeout(r, 100)); if (texts().includes('Posted from iPhone')) at = Date.now() - t0 }
  console.log(JSON.stringify({ app, seenAfterMs: at || 'not within 20 s', stateReads: reads - before }))
  assert.ok(at, 'message still hidden after 20 s')
})
test.after(() => void setTimeout(() => process.exit(), 200).unref())
