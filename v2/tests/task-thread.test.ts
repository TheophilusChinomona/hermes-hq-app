import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { emptyThread } from '../src/shared/messages'
import { keyFor } from '../src/shared/identity'
import type { HostInfo } from '../src/shared/types'

type Send = { profile: string; sid: string; text: string }
const sent: Send[] = []
let opens = 0
let open: () => Promise<object>

const target = {
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => true,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  hidden: false,
  hasFocus: () => true,
  onLine: true,
  documentElement: { dataset: {}, style: {} },
  querySelector: () => null,
  querySelectorAll: () => [],
  hq: {
    listen: () => () => {},
    async call(name: string, payload?: unknown) {
      if (name === 'open') {
        opens++
        return open()
      }
      if (name === 'send') {
        sent.push(payload as Send)
        return { sid: (payload as Send).sid, status: 'started', run: 'run-1' }
      }
      return name === 'recoveryReview' ? { waiting: [], accepted: [] } : {}
    },
  },
}
const storage = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: clearTimeout,
  document: target,
  window: target,
})
const chat = (sid: string) => ({
  profile: 'juno',
  sid,
  rows: [],
  prompts: [],
  queued: [],
  running: false,
  seq: 0,
  generation: 1,
})

test('a request still goes out when HQ reads the new chat again', async () => {
  const { loadChat, set, useHQ } = await import('../src/store')
  const { sendGoalRequest } = await import('../src/taskThread')
  set({ status: 'online', host: { name: 'Studio' } as unknown as HostInfo, threads: {} })
  const link = { profile: 'juno', session_id: 'goal-chat' }
  const key = keyFor(link.profile, link.session_id)
  open = async () => chat(link.session_id)
  // Another part of HQ, such as the open chat, reads it as soon as the first read ends.
  let again: Promise<void> | undefined
  const stop = useHQ.subscribe((state) => {
    if (!again && state.threads[key]?.sid && !state.threads[key].loading)
      again = Promise.resolve().then(() => loadChat(key))
  })
  after(stop)
  await sendGoalRequest(link, 'One smaller step, please')
  await again
  assert.equal(opens, 2)
  assert.deepEqual(
    sent.map(({ profile, sid, text }) => ({ profile, sid, text })),
    [{ profile: 'juno', sid: 'goal-chat', text: 'One smaller step, please' }],
  )
})

test('a chat that cannot be opened sends nothing', async () => {
  const { set } = await import('../src/store')
  const { sendGoalRequest } = await import('../src/taskThread')
  set({ threads: {} })
  sent.length = 0
  open = async () => {
    throw Error('This chat is gone.')
  }
  await assert.rejects(
    sendGoalRequest({ profile: 'juno', session_id: 'gone' }, 'One smaller step, please'),
    /This chat is gone\./,
  )
  // Another chat came back instead.
  set({ threads: { [keyFor('juno', 'main')]: emptyThread('juno', 'main') } })
  open = async () => chat('another')
  await assert.rejects(
    sendGoalRequest({ profile: 'juno', session_id: 'wanted' }, 'One smaller step, please'),
    /Open the task chat and try again\./,
  )
  assert.deepEqual(sent, [])
})

test('nothing goes out when the second read of the chat fails', async () => {
  const { loadChat, set, useHQ } = await import('../src/store')
  const { sendGoalRequest } = await import('../src/taskThread')
  set({ threads: {} })
  sent.length = 0
  const link = { profile: 'juno', session_id: 'second-read' }
  const key = keyFor(link.profile, link.session_id)
  let reads = 0
  open = async () => {
    if (++reads > 1) throw Error('The second read failed.')
    return chat(link.session_id)
  }
  let again: Promise<void> | undefined
  const stop = useHQ.subscribe((state) => {
    if (!again && state.threads[key]?.sid && !state.threads[key].loading)
      again = Promise.resolve().then(() => loadChat(key))
  })
  after(stop)
  await assert.rejects(sendGoalRequest(link, 'One smaller step, please'), /The second read failed\./)
  await again
  assert.equal(reads, 2)
  assert.deepEqual(sent, [])
})

test('the chat card and a request share the read that opens a new chat', async () => {
  const { set, useHQ } = await import('../src/store')
  const { openTaskThread, sendGoalRequest } = await import('../src/taskThread')
  set({ threads: {} })
  sent.length = 0
  opens = 0
  const link = { profile: 'juno', session_id: 'shared-read' }
  const key = keyFor(link.profile, link.session_id)
  open = async () => chat(link.session_id)
  // The goal's card appears with its new, empty chat and opens it too, as LinkedChat does.
  let card: Promise<void> | undefined
  after(
    useHQ.subscribe((state) => {
      if (!card && state.threads[key]?.sid && !state.threads[key].loading)
        card = Promise.resolve().then(() => openTaskThread(link))
    }),
  )
  await sendGoalRequest(link, 'One smaller step, please')
  await card
  assert.equal(opens, 1)
  assert.equal(sent.length, 1)
})
