import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collect, gatewayScope, type ProfileResults } from '../src/sessionReads'
import { sessionIndex, sessionPage, shortcutRows } from '../src/sessionPage'
import { draftRevision, suggestionScope } from '../src/composerSuggestions'
import { emptyThread } from '../src/shared/messages'
import type { HostInfo, Ops } from '../src/shared/types'

test('draft revisions distinguish undo, chat and project without embedding a long paste', () => {
  const thread = { ...emptyThread('jasper'), sid: 'paper' }
  const scope = suggestionScope({}, 'chat', thread)
  const paste = '🍋 long sample '.repeat(2048)
  const first = draftRevision(scope, paste)
  assert.equal(first.slash, -1)
  assert.equal(first.mention, -1)
  assert.ok(JSON.stringify(first).length < 200)
  const changed = draftRevision(scope, paste + '/model @file:')
  assert.equal(changed.slash, paste.length)
  assert.equal(changed.mention, paste.length + 7)
  assert.notEqual(first, draftRevision(scope, paste))
  assert.notEqual(scope, suggestionScope({}, 'chat', { ...thread, sid: 'another' }))
  assert.notEqual(
    scope,
    suggestionScope({}, 'chat', { ...thread, draftProject: { id: 'book', name: 'Book' } }),
  )
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function frames(t: import('node:test').TestContext) {
  let id = 0
  const pending = new Map<number, FrameRequestCallback>()
  const oldRequest = globalThis.requestAnimationFrame
  const oldCancel = globalThis.cancelAnimationFrame
  globalThis.requestAnimationFrame = (cb) => {
    pending.set(++id, cb)
    return id
  }
  globalThis.cancelAnimationFrame = (id) => {
    pending.delete(id)
  }
  t.after(() => {
    globalThis.requestAnimationFrame = oldRequest
    globalThis.cancelAnimationFrame = oldCancel
  })
  return () => {
    const jobs = [...pending.values()]
    pending.clear()
    for (const job of jobs) job(0)
    return jobs.length
  }
}

test('fast profiles share a frame while another waits, failures and final flush preserve earlier snapshots', async (t) => {
  const flush = frames(t)
  const slow = deferred<string>()
  const ready = deferred<string>()
  const updates: [ProfileResults<string>, boolean][] = []
  const work = collect(
    ['offline', 'slow', 'ready', 'next'],
    async (id) => {
      if (id === 'offline') throw Error('offline')
      if (id === 'slow') return slow.promise
      if (id === 'ready') return ready.promise
      return id
    },
    undefined,
    (batch, done) => updates.push([batch, done]),
  )
  ready.resolve('first')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(flush(), 1)
  assert.equal(updates.length, 1)
  const [partial, done] = updates[0]
  assert.equal(done, false)
  assert.deepEqual(partial.failures, ['offline'])
  assert.equal(partial.results.get('ready'), 'first')
  assert.equal(partial.results.get('next'), 'next')
  slow.resolve('last')
  const final = await work
  assert.equal(flush(), 0)
  assert.equal(updates.length, 2)
  assert.deepEqual(updates[1], [final, true])
  assert.equal(final.results.get('slow'), 'last')
  assert.equal(partial.results.has('slow'), false)
})

test('cancel before publication, then repeat the same query under another account', async (t) => {
  const flush = frames(t)
  const host = { gatewayId: 'demo', account: { user: 'one', provider: 'fixture' } } as HostInfo
  const old = gatewayScope(host, 'tab')
  assert.notEqual(old, gatewayScope({ ...host, account: { user: 'two', provider: 'fixture' } }, 'tab'))
  assert.notEqual(old, gatewayScope({ ...host, readOnly: true }, 'tab'))
  assert.notEqual(old, gatewayScope(host, 'another'))
  const pending = Array.from({ length: 5 }, () => deferred<string>())
  const started: string[] = []
  const displayed: string[] = []
  const controller = new AbortController()
  const stale = collect(
    ['A', 'B', 'C', 'D', 'E'],
    (id) => {
      started.push(id)
      return pending[started.length - 1].promise
    },
    controller.signal,
    () => displayed.push('stale'),
  )
  assert.deepEqual(started, ['A', 'B', 'C'])
  pending[1].resolve('B')
  await Promise.resolve()
  assert.deepEqual(started, ['A', 'B', 'C', 'D'])
  controller.abort()
  assert.equal(flush(), 0)
  await collect(
    ['A'],
    async () => 'new',
    undefined,
    (batch) => displayed.push(batch.results.get('A')!),
  )
  pending[0].resolve('old')
  pending[2].reject(Error('offline'))
  pending[3].resolve('old')
  await stale
  assert.deepEqual(started, ['A', 'B', 'C', 'D'])
  assert.deepEqual(displayed, ['new'])
  assert.equal(flush(), 0)
})

function sessions(
  t: import('node:test').TestContext,
  call: (request: Ops['sessions'][0]) => Promise<unknown>,
) {
  const root = globalThis as unknown as { window?: unknown }
  const old = root.window
  root.window = {
    hq: {
      call: (method: string, request: Ops['sessions'][0]) => {
        assert.equal(method, 'sessions')
        return call(request)
      },
    },
  }
  t.after(() => {
    if (old === undefined) delete root.window
    else root.window = old
  })
}

test('obsolete hidden pages cannot follow cursors and an aborted archive cannot fall back to local history', async (t) => {
  const first = deferred<unknown>()
  let calls = 0
  sessions(t, async () => {
    calls++
    return first.promise
  })
  const controller = new AbortController()
  const read = sessionPage({ profile: 'A' }, false, controller.signal)
  controller.abort()
  first.resolve({ sessions: [{ id: 'cron_hidden' }], next_cursor: 'next' })
  await assert.rejects(read, { name: 'AbortError' })
  await assert.rejects(sessionIndex({ profile: 'A', scope: 'archived' }, false, controller.signal), {
    name: 'AbortError',
  })
  assert.equal(calls, 1)
})

test('shortcut reads group missing IDs by profile and reject incidental title matches', async (t) => {
  const calls: Ops['sessions'][0][] = []
  sessions(t, async (request) => {
    calls.push(request)
    return { sessions: [{ id: 'A1' }, { id: 'A2' }, { id: 'wrong', title: 'A3' }] }
  })
  const rows = await shortcutRows('A', ['A1', 'A2', 'A2', 'A3'], [], 'older', new AbortController().signal)
  assert.deepEqual(
    rows.map((row) => row.id),
    ['A1', 'A2'],
  )
  assert.deepEqual(calls, [
    { profile: 'A', cursor: 'older' },
    { profile: 'A', query: 'A3' },
  ])
})
