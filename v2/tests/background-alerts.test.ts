import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import {
  alertPreferences,
  BackgroundAlerts,
  type AlertChat,
  type AlertContext,
  type AlertHandlers,
} from '../electron/backgroundAlerts'
import { clawAlerts, hermesAlerts } from '../electron/alertSources'
import { BackgroundGateways } from '../electron/backgroundGateways'
import type { ClearNotices, Notice } from '../src/shared/notifications'
import type { Bot } from '../src/shared/types'

const now = 1_800_000_000_000
const chat = (extra: Partial<AlertChat> = {}): AlertChat => ({
  sid: 'otto-main',
  profile: 'otto',
  main: true,
  busy: false,
  at: now,
  preview: 'The report is ready.',
  ...extra,
})
function setup(t: TestContext, extra: Partial<AlertContext> = {}, preferences = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  const sent: Notice[] = [],
    cleared: ClearNotices[] = []
  const state = {
    chats: [chat()],
    reads: 0,
    closed: 0,
    disposed: 0,
    asleep: false,
    fail: false,
    verified: undefined as { kind: 'reply' | 'failed' | 'none'; text: string } | undefined,
  }
  let on!: AlertHandlers
  const alerts = new BackgroundAlerts(
    (_id, handlers) => {
      on = handlers
      return {
        async read() {
          state.reads++
          if (state.fail) throw Error('offline')
          return {
            names: new Map([
              ['otto', 'Otto'],
              ['wren', 'Wren'],
            ]),
            chats: state.chats,
          }
        },
        verify: async () => state.verified,
        close: () => void state.closed++,
      }
    },
    () => state.asleep,
  )
  t.after(() => alerts.stop('studio'))
  alerts.remember('studio', {
    markers: [{ profile: 'otto', through: now, mutedUntil: 0, unread: false }],
    preferences: { notifications: true, showBody: true, disabledAlerts: [], ...preferences },
    covered: () => false,
    send: (n) => void sent.push(n),
    clear: (c) => void cleared.push(c),
    dispose: () => void state.disposed++,
    ...extra,
  })
  const next = async (chats: AlertChat[]) => {
    state.chats = chats
    await alerts.check('studio')
    await setImmediate()
  }
  const start = async () => {
    alerts.start('studio')
    await setImmediate()
  }
  return { alerts, sent, cleared, state, next, start, on: () => on }
}

test('a finished reply alerts once, after its turn, and an older reply stays quiet', async (t) => {
  const f = setup(t)
  await f.start()
  assert.equal(f.sent.length, 0)
  // The person’s own message moves the chat while the Bot works.
  await f.next([chat({ at: now + 5000, busy: true, preview: 'My question' })])
  assert.equal(f.sent.length, 0)
  await f.next([chat({ at: now + 9000, preview: 'All **done**.' })])
  await f.next([chat({ at: now + 9000, preview: 'All **done**.' })])
  assert.equal(f.sent.length, 1)
  assert.partialDeepStrictEqual(f.sent[0], {
    profile: 'otto',
    sid: 'otto-main',
    category: 'replies',
    title: 'Otto',
    detail: 'All done.',
  })
  await f.next([chat({ at: now + 20000, preview: '[SILENT]' })])
  assert.equal(f.sent.length, 1)
})

test('a reply that landed while the window closed is not lost, and one already unread is not repeated', async (t) => {
  const f = setup(t)
  f.state.chats = [chat({ at: now + 4000 }), chat({ sid: 'wren-main', profile: 'wren', at: now + 4000 })]
  await f.start()
  assert.deepEqual(
    f.sent.map((n) => n.profile),
    ['otto'],
  )
  const g = new BackgroundAlerts(() => ({
    read: async () => ({ names: new Map(), chats: [chat({ at: now + 4000 })] }),
    close() {},
  }))
  const sent: Notice[] = []
  g.remember('home', {
    markers: [{ profile: 'otto', through: now, mutedUntil: 0, unread: true }],
    preferences: { notifications: true, disabledAlerts: [] },
    covered: () => false,
    send: (n) => void sent.push(n),
    clear() {},
    dispose() {},
  })
  g.start('home')
  await setImmediate()
  g.stop('home')
  assert.deepEqual(sent, [])
})

test('the transcript decides what a finished turn left', async (t) => {
  const f = setup(t)
  await f.start()
  // The person’s own words head the roster when a turn stops without an answer.
  f.state.verified = { kind: 'none', text: '' }
  await f.next([chat({ at: now + 5000, preview: 'My question' })])
  assert.deepEqual(f.sent, [])
  f.state.verified = { kind: 'failed', text: 'provider password: hunter2-fixture' }
  await f.next([chat({ at: now + 9000, preview: 'My question' })])
  assert.partialDeepStrictEqual(f.sent.at(-1), {
    category: 'errors',
    detail: 'Couldn’t finish: provider password: ••••',
  })
  f.state.verified = { kind: 'reply', text: 'The **full** answer.' }
  await f.next([chat({ at: now + 12000, preview: 'The **fu...' })])
  assert.partialDeepStrictEqual(f.sent.at(-1), { category: 'replies', detail: 'The full answer.' })
  assert.equal(f.sent.length, 2)
})

test('a gateway that sleeps and wakes does not repeat an alert', async (t) => {
  const f = setup(t)
  await f.start()
  await f.next([chat({ at: now + 9000 })])
  assert.equal(f.sent.length, 1)
  f.alerts.stop('studio')
  await f.start()
  assert.equal(f.sent.length, 1)
  f.alerts.stop('studio')
  f.state.chats = [chat({ at: now + 60000 })]
  await f.start()
  assert.equal(f.sent.length, 2)
})

test('a side chat alerts only after this watch saw it working', async (t) => {
  const f = setup(t)
  const side = (extra: Partial<AlertChat> = {}) => chat({ sid: 'side-1', main: false, ...extra })
  await f.start()
  await f.next([side({ at: now + 1000 })])
  assert.equal(f.sent.length, 0)
  await f.next([side({ busy: true })])
  await f.next([side({ at: now + 8000 })])
  assert.deepEqual(
    f.sent.map((n) => n.sid),
    ['side-1'],
  )
})

test('a waiting chat is confirmed twice, announced once and withdrawn when it is answered', async (t) => {
  const f = setup(t)
  await f.start()
  const waiting = chat({ busy: true, waiting: true })
  await f.next([waiting])
  assert.equal(f.sent.length, 0)
  const reads = f.state.reads
  t.mock.timers.tick(2000)
  await setImmediate()
  assert.equal(f.state.reads, reads + 1)
  assert.equal(f.sent.length, 1)
  assert.partialDeepStrictEqual(f.sent[0], { category: 'questions', detail: 'Waiting for you' })
  await f.next([waiting])
  assert.equal(f.sent.length, 1)
  await f.next([chat({ busy: true })])
  assert.deepEqual(f.cleared, [{ profile: 'otto', sid: 'otto-main', eventId: f.sent[0].eventId }])
  // A page read answered between two reads never becomes an alert.
  await f.next([waiting])
  await f.next([chat({ busy: true })])
  await f.next([waiting])
  assert.equal(f.sent.length, 1)
})

test('a request that was open when the window closed is not announced again', async (t) => {
  const f = setup(t)
  f.state.chats = [chat({ busy: true, waiting: true })]
  await f.start()
  await f.next(f.state.chats)
  await f.next(f.state.chats)
  assert.equal(f.sent.length, 0)
})

test('previews, mutes, categories, quiet projects and Apple push are honored', async (t) => {
  const reply = async (f: ReturnType<typeof setup>) => {
    await f.start()
    await f.next([chat({ at: now + 9000 })])
    f.alerts.stop('studio')
    return f.sent
  }
  await t.test('previews off', async (t) => {
    assert.equal((await reply(setup(t, {}, { showBody: false })))[0].detail, 'New reply')
  })
  await t.test('muted', async (t) => {
    const markers = [{ profile: 'otto', through: now, mutedUntil: Number.MAX_SAFE_INTEGER, unread: false }]
    assert.deepEqual(await reply(setup(t, { markers })), [])
  })
  await t.test('a mute never hides a waiting chat, even when push covers it', async (t) => {
    const markers = [{ profile: 'otto', through: now, mutedUntil: Number.MAX_SAFE_INTEGER, unread: false }]
    const f = setup(t, { markers, covered: () => true })
    await f.start()
    await f.next([chat({ waiting: true })])
    await f.next([chat({ waiting: true })])
    f.alerts.stop('studio')
    assert.deepEqual(
      f.sent.map((n) => n.category),
      ['questions'],
    )
  })
  await t.test('category off', async (t) => {
    assert.deepEqual(await reply(setup(t, {}, { disabledAlerts: ['replies'] })), [])
  })
  await t.test('quiet project', async (t) => {
    assert.deepEqual(
      await reply(setup(t, {}, { projectNotify: [{ profile: 'otto', session: 'otto-main' }] })),
      [],
    )
  })
  await t.test('a failure stays unnamed with previews off', async (t) => {
    const f = setup(t, {}, { showBody: false })
    f.state.verified = { kind: 'failed', text: 'provider trouble' }
    assert.equal((await reply(f))[0].detail, 'A turn needs attention')
  })
  await t.test('push delivers it', async (t) => {
    assert.deepEqual(await reply(setup(t, { covered: (n) => n.category === 'replies' })), [])
  })
  await t.test('notifications off never connect', async (t) => {
    const f = setup(t, {}, { notifications: false })
    assert.deepEqual(await reply(f), [])
    assert.equal(f.state.reads, 0)
  })
})

test('failed reads back off, keep what was seen and stop with the watch', async (t) => {
  const f = setup(t)
  await f.start()
  f.state.fail = true
  await f.alerts.check('studio')
  const reads = f.state.reads
  t.mock.timers.tick(3999)
  await setImmediate()
  assert.equal(f.state.reads, reads)
  f.state.fail = false
  f.state.chats = [chat({ at: now + 9000 })]
  t.mock.timers.tick(1)
  await setImmediate()
  assert.equal(f.sent.length, 1)
  f.state.asleep = true
  const awake = f.state.reads
  await f.alerts.check('studio')
  assert.equal(f.state.reads, awake)
  f.alerts.stop('studio')
  f.alerts.stop('studio')
  assert.deepEqual([f.state.closed, f.state.disposed], [1, 1])
  t.mock.timers.tick(600000)
  assert.equal(f.state.reads, awake)
})

test('the background option starts and stops alerts with its gateway', () => {
  const calls: string[] = []
  const bg = new BackgroundGateways(
    () => () => {
      throw Error('unused')
    },
    () => {},
    () => ({ read: async () => ({ state: 'online' as const, bots: [] }), close() {} }),
    {
      start: (id) => void calls.push('start ' + id),
      stop: (id) => void calls.push('stop ' + id),
      refresh: (id) => void calls.push('refresh ' + id),
    },
  )
  bg.closed('studio', [])
  assert.deepEqual(calls, [])
  bg.option('studio', true)
  bg.closed('studio', [])
  bg.wake()
  bg.sleepChanged('studio', true)
  bg.sleepChanged('studio', false)
  bg.opened('studio')
  assert.deepEqual(calls, ['start studio', 'refresh studio', 'stop studio', 'start studio', 'stop studio'])
  bg.quit()
})

test('renderer preferences are rebuilt before an alert reads them', () => {
  assert.equal(alertPreferences(undefined), undefined)
  assert.equal(alertPreferences({ notifications: 'yes', disabledAlerts: [] }), undefined)
  assert.deepEqual(
    alertPreferences({
      notifications: true,
      showBody: 1,
      disabledAlerts: ['work', 4],
      projectNotify: [{ profile: 'otto', session: 's', extra: 1 }, null, { profile: 2 }],
      other: 1,
    }),
    {
      notifications: true,
      showBody: false,
      disabledAlerts: ['work'],
      projectNotify: [{ profile: 'otto', session: 's' }],
    },
  )
})

class Wire extends EventEmitter {
  calls: string[] = []
  killed = false
  live: Record<string, unknown>[] = []
  profiles: Record<string, unknown>[] = []
  missing = false
  start() {}
  drain() {}
  kill() {
    this.killed = true
  }
  async request(method: string) {
    this.calls.push(method)
    if (method === 'profiles.list') return { profiles: this.profiles }
    if (this.missing) throw Object.assign(Error('Unknown method'), { code: -32601 })
    return { sessions: this.live }
  }
}
test('Hermes chats are read by status only, and each live chat is matched to its Bot', async () => {
  const wire = new Wire()
  let changed = 0
  wire.profiles = [
    {
      name: 'otto',
      display_name: 'Otto',
      canonical_session: { id: 'root', resolved_id: 'tip', last_active: now / 1000, preview: 'Hello' },
    },
    {
      name: 'juno',
      ui_meta: { 'hermes-bots': { hidden: true } },
      canonical_session: { id: 'hidden', last_active: now / 1000 },
    },
  ]
  wire.live = [
    { session_key: 'tip', status: 'waiting', last_active: 1, preview: '' },
    { session_key: 'side', status: 'working', last_active: now / 1000, preview: 'Looking' },
    { session_key: 'stranger', status: 'waiting', last_active: 1, preview: 'Unknown' },
  ]
  const source = hermesAlerts(wire as unknown as GatewayClient, {
    changed: () => void changed++,
    asked() {},
    settled() {},
  })
  wire.emit('event', {
    type: 'sessions.changed',
    payload: { changes: [{ profile: 'otto', session_ids: ['side'] }, { profile: 3 }] },
  })
  assert.equal(changed, 1)
  const { chats } = await source.read()
  assert.deepEqual(
    chats.map((c) => [c.sid, c.profile, c.main, c.busy, c.waiting]),
    [
      ['root', 'otto', true, true, true],
      ['side', 'otto', false, true, false],
    ],
  )
  assert.deepEqual(new Set(wire.calls), new Set(['profiles.list', 'session.active_list']))
  // Nothing changed: the roster is not read again.
  wire.calls = []
  await source.read()
  assert.deepEqual(wire.calls, ['session.active_list'])
  // After sleep an event can be missing, so everything is read again.
  wire.calls = []
  source.stale!()
  await source.read()
  assert.equal(wire.calls.includes('profiles.list'), true)
  source.close()
  assert.equal(wire.killed, true)
})
test('a finished turn is read once, on its own Bot’s connection', async () => {
  const page = (rows: unknown[]) =>
    Object.assign(new Wire(), {
      async request(_method: string, params: { session_id: string }) {
        return { session_id: params.session_id, rows }
      },
    })
  const main = new Wire()
  main.profiles = [
    {
      name: 'otto',
      canonical_session: { id: 'root', resolved_id: 'tip', last_active: now / 1000, preview: 'Hello' },
    },
  ]
  let own = page([])
  const source = hermesAlerts(
    main as unknown as GatewayClient,
    { changed() {}, asked() {}, settled() {} },
    () => own as unknown as GatewayClient,
  )
  await source.read()
  const user = { role: 'user', text: 'Check the press', row_id: 1 },
    answer = { role: 'assistant', text: 'It is ready.', row_id: 2 }
  const verify = async (rows: unknown[]) => {
    own = page(rows)
    const result = await source.verify!(chat({ sid: 'root' }))
    assert.equal(own.killed, true)
    return result
  }
  assert.deepEqual(await verify([user, answer]), { kind: 'reply', text: 'It is ready.' })
  assert.deepEqual(await verify([answer, { ...user, row_id: 3 }]), { kind: 'none', text: '' })
  assert.deepEqual(await verify([user]), { kind: 'none', text: '' })
  assert.equal(await verify([]), undefined)
})
test('an older Hermes without live status still reports new replies', async () => {
  const wire = new Wire()
  wire.missing = true
  wire.profiles = [
    { name: 'otto', canonical_session: { id: 'root', last_active: now / 1000, preview: 'Hello' } },
  ]
  const source = hermesAlerts(wire as unknown as GatewayClient, { changed() {}, asked() {}, settled() {} })
  assert.partialDeepStrictEqual((await source.read()).chats, [{ sid: 'root', busy: false }])
  await source.read()
  assert.equal(wire.calls.filter((m) => m === 'session.active_list').length, 1)
})

test('OpenClaw approvals and questions name what they ask, then clear', async (t) => {
  let receive!: (name: string, payload: Record<string, unknown>) => void
  let listens = 0
  const f = setup(t)
  const on: AlertHandlers = {
    changed() {},
    asked: (r) => f.on().asked(r),
    settled: (id) => f.on().settled(id),
  }
  await f.start()
  const source = clawAlerts(
    {
      roster: async () => [{ id: 'otto', name: 'Otto', session: 'agent:otto:main' } as Bot],
      activity: async () => [chat({ sid: 'agent:otto:main' }), chat({ profile: 'other' })],
      tools: () => ({
        listen: (fn) => {
          listens++
          receive = fn
          return () => {}
        },
      }),
      close() {},
    },
    on,
  )
  assert.equal((await source.read()).chats.length, 1)
  await source.read()
  assert.equal(listens, 1)
  const approval = {
    id: 'a1',
    request: { sessionKey: 'agent:otto:main', command: 'npm test' },
    expiresAtMs: now + 60000,
  }
  receive('exec.approval.requested', approval)
  receive('exec.approval.requested', approval)
  receive('question.requested', {
    id: 'q1',
    sessionKey: 'agent:otto:side',
    questions: [{ question: 'Which color?' }],
    expiresAtMs: now + 60000,
  })
  receive('exec.approval.requested', {
    id: 'a2',
    request: { sessionKey: 'agent:stranger:main', command: 'ls' },
  })
  receive('exec.approval.requested', {
    id: 'a3',
    request: { sessionKey: 'agent:otto:main', command: 'ls' },
    expiresAtMs: now - 1,
  })
  assert.deepEqual(
    f.sent.map((n) => [n.category, n.sid, n.detail]),
    [
      ['approvals', 'agent:otto:main', 'Wants to run: npm test'],
      ['questions', 'agent:otto:side', 'Which color?'],
    ],
  )
  receive('exec.approval.resolved', { id: 'a1' })
  receive('session.approval', { phase: 'terminal', approval: { id: 'zz' } })
  assert.equal(f.cleared.length, 1)
  receive('connection.closed', {})
  await source.read()
  assert.equal(listens, 2)
})

test('the first reply of a Bot that had no chat still alerts, and an empty new chat does not', async (t) => {
  const f = setup(t)
  f.state.chats = []
  await f.start()
  await f.next([chat({ at: now + 5000, preview: '' })])
  assert.equal(f.sent.length, 0)
  await f.next([chat({ sid: 'otto-next', at: now + 9000, preview: 'Welcome back.' })])
  assert.deepEqual(
    f.sent.map((n) => [n.sid, n.detail]),
    [['otto-next', 'Welcome back.']],
  )
})

for (const outside of [false, undefined])
  test('outside chats follow their own switch: ' + outside, async (t) => {
    const f = setup(t, {}, { outside })
    const side = (extra: Partial<AlertChat>) =>
      chat({ sid: 'telegram-1', main: false, outside: true, ...extra })
    await f.start()
    await f.next([side({ busy: true })])
    await f.next([side({ at: now + 8000 })])
    await f.next([side({ waiting: true })])
    await f.next([side({ waiting: true })])
    assert.deepEqual(
      f.sent.map((n) => [n.category, n.outside]),
      outside === false
        ? []
        : [
            ['replies', true],
            ['questions', true],
          ],
    )
  })
