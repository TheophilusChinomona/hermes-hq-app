import test from 'node:test'
import assert from 'node:assert/strict'
import type { OutboxItem, OutboxRequest } from '../src/shared/outbox'

const item = (more: Partial<OutboxItem> = {}): OutboxItem => ({
  id: 'one',
  profile: 'otto',
  key: 'otto::side',
  requested: 'side',
  text: 'Hello',
  files: [],
  time: 1,
  paused: false,
  ...more,
})

test('Stop holds what waits in the chat, and a chat with a queue is not archived or deleted', async () => {
  const calls: { op: string; q: OutboxRequest }[] = []
  const local = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  Object.assign(globalThis, {
    localStorage: local,
    window: {
      setTimeout,
      clearTimeout,
      localStorage: local,
      hq: {
        call: async (op: string, q: OutboxRequest) => {
          calls.push({ op, q })
          return op === 'outbox' ? [item({ paused: true })] : undefined
        },
      },
    },
  })
  try {
    const { hasQueued, pauseQueue, useOutbox } = await import('../src/outbox')
    const { set } = await import('../src/store')
    const { changeSession } = await import('../src/sessionActions')
    useOutbox.setState({ items: [item()] })
    assert.equal(hasQueued('otto', 'side'), true)
    assert.equal(hasQueued('otto', 'other'), false)
    assert.equal(hasQueued('wren', 'side'), false)
    set({ status: 'online', bots: [{ id: 'otto', name: 'Otto' } as never] })
    const row = {
      id: 'side',
      session_id: 'side',
      preview: '',
      title: 'Side',
      source: 'tui',
      started_at: 1,
      message_count: 1,
      running: false,
    }
    for (const action of ['archive', 'delete'] as const)
      await assert.rejects(changeSession('otto', row, action), /unsent work/)
    assert.equal(calls.length, 0)
    pauseQueue('otto::other')
    assert.equal(calls.length, 0)
    pauseQueue('otto::side')
    await new Promise((done) => setTimeout(done))
    assert.deepEqual(
      calls.map((c) => c.q),
      [{ action: 'pause', profile: 'otto', key: 'otto::side' }],
    )
    assert.equal(useOutbox.getState().items[0].paused, true)
    pauseQueue('otto::side')
    assert.equal(calls.length, 1)
  } finally {
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('an OpenClaw reply holds files, links and quotes here and lets plain words through', async () => {
  const local = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  Object.assign(globalThis, {
    localStorage: local,
    window: { setTimeout, clearTimeout, localStorage: local, hq: { call: async () => undefined } },
  })
  try {
    const { mustQueue } = await import('../src/outbox')
    const { emptyThread } = await import('../src/shared/messages')
    const { set } = await import('../src/store')
    set({ status: 'online', host: { engine: 'openclaw' } as never })
    const file = { id: 'f', name: 'sketch.png', mime: 'image/png', bytes: 9 }
    const base = {
      ...emptyThread('otto', 'side'),
      sid: 'side',
      modelSession: true,
      loading: false,
      running: true,
      generation: 2,
      draft: 'Look',
    }
    const waits = (change: object) => mustQueue({ ...base, ...change }, 'otto::side', [])
    assert.equal(waits({}), false)
    assert.equal(waits({ files: [file] }), true)
    assert.equal(waits({ draft: '', files: [{ ...file, memo: { transcript: 'Hello' } }] }), true)
    assert.equal(waits({ links: ['https://example.com'] }), true)
    assert.equal(waits({ quoted: { text: 'Earlier' } }), true)
    assert.equal(waits({ draft: '/btw why', files: [] }), false)
    assert.equal(waits({ files: [file], running: false }), false)
    assert.equal(waits({ files: [file], readonly: true }), false)
    set({ host: { engine: 'hermes' } as never })
    assert.equal(waits({ files: [file] }), false)
    await new Promise((done) => setTimeout(done))
  } finally {
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('Don’t Send is offered only for a message the message box can hold again', async () => {
  const local = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  Object.assign(globalThis, {
    localStorage: local,
    window: { setTimeout, clearTimeout, localStorage: local, hq: { call: async () => undefined } },
  })
  try {
    const { returnsWhole } = await import('../src/withdrawSend')
    const typed = { profile: 'otto', id: 'one', text: 'What does this say?', files: [] }
    assert.equal(returnsWhole(typed), true)
    assert.equal(returnsWhole({ ...typed, page: { title: 'Plan' } as never }), false)
    assert.equal(returnsWhole({ ...typed, command: true }), false)
  } finally {
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
