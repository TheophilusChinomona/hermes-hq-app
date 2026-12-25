import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { safePresence, type GatewaySection } from '../src/shared/gateways'
import { defaultHead, themed } from '../src/hq/heads/head'
import { linkedSources, readLinkedBots } from '../src/shared/linkedBots'

import { LinkedChats } from '../electron/linkedChat'
import { OwnerReads } from '../electron/ownerReads'
import { sidebarRows, type SidebarBatch } from '../electron/linkedHistory'
import { Files } from '../electron/files'
import type { Attachment, Bot, Chat, DesktopEvent, Ops, Outgoing } from '../src/shared/types'
import type { LinkedSource, LinkedView } from '../src/shared/linkedBots'
import { allowsRead } from '../src/shared/readOnly'
import { maxChatFiles } from '../src/shared/attachmentLimit'
import { memoRate, missingWords, wav } from '../src/shared/voiceMemo'

const bot = (profile: string, name = profile) => ({
  profile,
  name,
  unread: 2,
  working: true,
  attention: 'private-sid',
})
const local: GatewaySection = { id: '', name: 'Local Hermes', state: 'online', bots: [bot('main')] }
const remote: GatewaySection = { ...local, id: 'work', name: 'Office', bots: [bot('main'), bot('room:abc')] }
const claw: GatewaySection = {
  ...local,
  id: 'shop',
  name: 'Print shop',
  engine: 'openclaw',
  bots: [bot('main'), bot('maple')],
}
const directory = [local, remote, claw]

test('link membership uses the source gateway and profile, excludes self and groups, and stores labels only', () => {
  const add = { id: 'work', enabled: true }
  assert.deepEqual(linkedSources([], directory, '', add), [])
  assert.deepEqual(linkedSources([], directory, '', { ...add, profile: 'room:abc' }), [])
  assert.deepEqual(linkedSources([], directory, 'work', { ...add, profile: 'main' }), [])
  const first = linkedSources([], directory, '', { ...add, profile: 'main' })
  const both = linkedSources(first, directory, '', { id: 'shop', profile: 'main', enabled: true })
  assert.deepEqual(
    both.map((s) => [s.id, s.bots.map((b) => b.profile)]),
    [
      ['work', ['main']],
      ['shop', ['main']],
    ],
  )
  assert.doesNotMatch(JSON.stringify(both), /attention|private-sid|unread|working|maple/)
  assert.deepEqual(linkedSources(both, directory, '', { id: 'shop', profile: 'main', enabled: false }), first)
  assert.equal(linkedSources([], directory, 'work', { id: '', profile: 'main', enabled: true })[0].id, '')
})

test('a whole OpenClaw follows the roster, retains individual choices, and drops unavailable or forgotten Bots', () => {
  const single = linkedSources([], directory, '', { id: 'shop', profile: 'main', enabled: true })
  const all = linkedSources(single, directory, '', { id: 'shop', enabled: true })
  assert.deepEqual(
    all[0].bots.map((b) => b.profile),
    ['main', 'maple'],
  )
  const updated = { ...claw, name: 'Studio', bots: [bot('main', 'Nova'), bot('ivy')] }
  const next = linkedSources(all, [updated], '')
  assert.equal(next[0].name, 'Studio')
  assert.deepEqual(
    next[0].bots.map((b) => b.name),
    ['Nova', 'ivy'],
  )
  const restored = linkedSources(next, [updated], '', { id: 'shop', enabled: false })
  assert.deepEqual(
    restored[0].bots.map((b) => b.name),
    ['Nova'],
  )
  assert.deepEqual(linkedSources(restored, [{ ...claw, bots: [] }], ''), [])
  assert.deepEqual(linkedSources(next, [local], ''), [])
})

test('offline links survive reload, can be removed, and cannot inject group, duplicate or unrelated data', () => {
  const saved = linkedSources([], directory, '', { id: 'shop', profile: 'maple', enabled: true })
  const offline: GatewaySection[] = [{ ...claw, state: 'closed', bots: [] }]
  assert.deepEqual(linkedSources(saved, offline, ''), saved)
  assert.deepEqual(linkedSources(saved, offline, '', { id: 'shop', profile: 'maple', enabled: false }), [])
  assert.deepEqual(
    readLinkedBots([
      null,
      {},
      {
        ...saved[0],
        secret: 'x',
        bots: [...saved[0].bots, ...saved[0].bots, { ...bot('room:f'), individual: true }, undefined],
      },
    ]),
    saved,
  )
})

function fixture(extended = false, hermes?: boolean) {
  let saved: LinkedSource[] | undefined
  const events: LinkedView[] = []
  const sent: Outgoing[] = []
  const state = {
    main: 'owned',
    protected: async (): Promise<string | undefined> => 'fictional-input',
    queueCalls: [] as unknown[],
    sideCalls: [] as unknown[],
    hidden: false,
    readOnly: false,
    status: 'started',
    closes: 0,
    read: async (_refresh: boolean, _id?: string) => directory,
    submit: async (_input: Outgoing) => {},
    notify: (_: DesktopEvent) => {},
    sessions: [] as Ops['sessions'][1]['sessions'],
    pages: new Map<string, Ops['sessions'][1]>(),
    cursors: [] as string[],
    opened: [] as (string | undefined)[],
    picked: [] as Attachment[],
    transcriptions: [] as string[],
    staged: [] as Attachment[],
    released: [] as string[],
    beforeStage: () => {},
    saved: [] as string[],
    decisions: [] as Ops['answer'][0][],
    beforeCommit: () => {},
    chat: {
      sid: 'owned',
      running: false,
      generation: 1,
      prompts: [],
      queued: [],
      rows: [{ id: 'a', role: 'assistant', text: 'Hi', thought: 'private', time: 10 }],
    } as Chat,
  }
  const links = new LinkedChats(
    '',
    {
      read: () => saved,
      save: (next) => {
        saved = next
      },
    },
    (refresh, id) => state.read(refresh, id),
    (id, emit) => {
      assert.equal(id, 'shop')
      state.notify = emit
      return {
        hermes,
        ...(extended && {
          protectedInput: () => state.protected(),
          queue: async (profile, operation, params) => {
            state.queueCalls.push({ profile, operation, params })
            return {
              status: 'terminal',
              outcome: 'cancelled',
              ref: { session_id: 'owned' },
              admission_id: params.admission_id,
            }
          },
          side: async (q) => {
            state.sideCalls.push(q)
            return { turns: [], revision: 'view', canAsk: true, canClear: true }
          },
        }),
        roster: async () => [
          {
            id: 'main',
            hidden: state.hidden,
            shape: 'cloud',
            color: '#123456',
            image: 'private-photo',
            description: 'private-description',
          } as Bot,
        ],
        mainSession: async () => state.main,
        sessions: async (profile, cursor = '') => {
          assert.equal(profile, 'main')
          state.cursors.push(cursor)
          return state.pages.get(cursor) ?? { scope: 'stored', sessions: state.sessions }
        },
        pick: async () => state.picked,
        transcribe: async profile => {
          state.transcriptions.push(profile)
          if (state.transcriptions.length > 1) throw Error('Offline')
          return 'Fictional\nwords'
        },
        memo: async (data, memo) => {
          state.beforeStage()
          const file = {
            id: 'take-' + state.staged.length,
            path: '/private/source/voice-memo.wav',
            name: 'voice-memo.wav',
            mime: 'audio/wav',
            bytes: data.byteLength,
            memo,
          }
          state.staged.push(file)
          return { file, release: () => state.released.push(file.id) }
        },
        save: async (_profile, _sid, file, check) => {
          check()
          state.saved.push(file.id)
        },
        answer: async (request) => {
          state.decisions.push(request)
          return
        },
        open: async (input) => {
          state.opened.push(input.sid)
          if (input.sid === 'side') return { ...state.chat, sid: input.sid }
          if (input.sid === 'owned') return state.chat
          assert.deepEqual(input, { profile: 'main' })
          return state.chat
        },
        send: async (input, _assigned, upload) => {
          state.beforeCommit()
          upload.commit()
          sent.push(input)
          await state.submit(input)
          return { sid: input.sid || 'owned', run: input.id, status: state.status }
        },
        close: () => {
          state.closes++
        },
      }
    },
    (id) => id === 'shop' && state.readOnly,
    (_, view) => events.push(view),
    new OwnerReads<SidebarBatch>(() => ({
      id: 'shop',
      incarnation: 'first',
      permits: (profile) => !state.hidden && profile === 'main',
      read: async () => ({
        rows: new Map([['main', sidebarRows(state.sessions, 'main', state.main)]]),
        partial: false,
      }),
    })),
  )
  const open = { action: 'open', token: 'tab', id: 'shop', profile: 'main' } as const
  const send = { action: 'send', token: 'tab', text: 'Hello' } as const
  const enable = async () => {
    await links.list({ refresh: true })
    await links.list({ change: { id: 'shop', profile: 'main', enabled: true } })
  }
  return { links, open, send, state, events, sent, enable }
}

test('linked faces are allowlisted, scoped to the source and never expose addresses or controls', () => {
  const head = themed(defaultHead('main'), 'robot')
  const face = {
    shape: 'private-path',
    color: 'url(private-photo)',
    image: 'private-photo',
    head: { ...head, image: 'private-nested-photo', model: 'private-model' },
  }
  const incoming = { ...claw, bots: [{ ...bot('main'), face }] }
  assert.equal(safePresence(incoming).bots[0].face, undefined)
  const clean = { ...claw, ...safePresence(incoming, true) }
  assert.doesNotMatch(JSON.stringify(clean.bots[0].face), /private|image|model/)
  const first = linkedSources([], [clean, remote], '', { id: 'shop', profile: 'main', enabled: true })
  const both = linkedSources(first, [clean, remote], '', { id: 'work', profile: 'main', enabled: true })
  assert.equal(both[0].bots[0].face?.head?.theme, 'robot')
  assert.equal(both[0].bots[0].face?.shape, 'blob')
  assert.equal(both[1].bots[0].face, undefined)
  const restored = readLinkedBots([{ ...both[0], bots: [{ ...both[0].bots[0], face }] }, both[1]])
  assert.deepEqual(restored, both)
  assert.doesNotMatch(JSON.stringify(restored), /private|attention|unread|working/)
})

test('a linked Bot keeps its own photo, and only a small inline picture counts as one', () => {
  const image = 'data:image/webp;base64,UklGRg=='
  const face = (image: string) => ({ shape: 'cloud', color: '#123456', image })
  const shown = (image: string) =>
    safePresence({ ...claw, bots: [{ ...bot('main'), face: face(image) }] }, true).bots[0].face?.image
  assert.equal(shown(image), image)
  for (const other of ['https://example.com/a.png', 'file:///Users/me/a.png', 'data:image/svg+xml;base64,PHN2Zz4=',
    'data:text/html;base64,PGI+', image + '"', 'data:image/png;base64,' + 'A'.repeat(100_000)])
    assert.equal(shown(other), undefined)
  const incoming = { ...claw, bots: [{ ...bot('main'), face: face(image) }] }
  const saved = linkedSources([], [incoming], '', { id: 'shop', profile: 'main', enabled: true })
  assert.equal(readLinkedBots(saved)[0].bots[0].face?.image, image)
  const large = 'data:image/png;base64,' + 'A'.repeat(90_000)
  const many = safePresence({ ...claw, bots: Array.from({ length: 60 }, (_, i) => ({ ...bot('b' + i), face: face(large) })) }, true)
  assert.equal(many.bots.length, 60)
  assert.equal(many.bots.filter((b) => b.face?.image).length, 44)
  assert.equal(many.bots[59].face?.shape, 'cloud')
})

test('a face-only refresh keeps the linked session and approval ticket and rejects a retired link', async () => {
  const { links, enable, open, state, events, sent } = fixture()
  await enable()
  state.chat.prompts = [{ id: 'prompt', title: 'Read notes?', generation: 1, type: 'approval' }]
  const before = await links.request(open)
  assert.ok(before?.approval)
  const face = { shape: 'cloud', color: '#123456', head: defaultHead('main') }
  const update = { ...bot('main'), face }
  const roster = new Map([['main', update]])
  assert.ok(links.needsRefresh('shop', roster))
  assert.ok(!links.needsRefresh('work', roster))
  state.read = async () => [{ ...claw, bots: [update] }]
  const { sources } = await links.list({})
  assert.deepEqual(sources[0].bots[0].face, face)
  assert.deepEqual(events, [{ ...before, face }])
  assert.ok(!links.needsRefresh('shop', roster))
  assert.deepEqual(state.opened, [undefined])
  assert.deepEqual(state.decisions, [])
  assert.deepEqual(sent, [])
  assert.ok(links.needsRefresh('shop', new Map()))
  state.read = async () => [{ ...claw, bots: [] }]
  await links.list({})
  assert.equal(events.at(-1)?.disconnected, true)
  assert.ok(!links.includes(open))
  await assert.rejects(links.request(open), /link changed/)
})

test('linked views carry only drawn face and grouping hints from the source', async () => {
  const { links, enable, open, state } = fixture()
  await enable()
  const row = state.chat.rows[0]
  state.chat.rows.push(
    { ...row, id: 'private-2', time: 20 },
    { ...row, id: 'private-3', time: 300020 },
    { ...row, id: 'private-4', time: 300030, author: 'private-author' },
  )
  const view = await links.request(open)
  assert.deepEqual(view?.face, { shape: 'cloud', color: '#123456', head: undefined })
  assert.deepEqual(
    view?.rows.map((row) => !!row.joined),
    [false, true, false, false],
  )
  assert.doesNotMatch(JSON.stringify(view), /private|thought|author|time|image/)
  links.close()
})

test('the linked client accepts only the chosen main chat and text, with no borrowed grants or approvals', async () => {
  const { links, open, send, state, events, sent, enable } = fixture()
  await assert.rejects(links.request(open), /link changed/)
  await enable()
  await assert.rejects(links.request({ ...open, id: 'work' }), /link changed/)
  const opened = await links.request(open)
  assert.match(opened!.rows[0].key!, /^[0-9a-f-]{36}$/)
  assert.deepEqual(opened?.rows.map(({ key, ...row }) => row), [{ role: 'assistant', text: 'Hi' }])
  await assert.rejects(links.request({ ...send, token: 'stale' }), /link changed/)
  state.readOnly = true
  await assert.rejects(links.request(send), /read-only/)
  state.readOnly = false
  const forged = { ...send, profile: 'other', sid: 'side', files: ['secret'], command: true }
  await links.request(forged)
  assert.deepEqual(sent, [{ profile: 'main', sid: 'owned', text: 'Hello', files: [], id: sent[0].id }])
  assert.equal(allowsRead('linkedChat', send), false)
  assert.equal(allowsRead('linkedChat', open), true)
  await links.list({ change: { id: 'shop', profile: 'main', enabled: false } })
  assert.equal(state.closes, 1)
  assert.equal(events.at(-1)?.disconnected, true)
  await assert.rejects(links.request(send), /link changed/)
})

test('missing data and uncertain delivery require an explicit reconnect and never retry automatically', async () => {
  const { links, open, send, state, events, sent, enable } = fixture()
  await enable()
  state.hidden = true
  await assert.rejects(links.request(open), /link changed/)
  state.hidden = false
  await links.request(open)
  state.notify({ kind: 'chat', type: 'session.replay_gap', profile: 'main', sid: 'owned', payload: {} })
  await assert.rejects(links.request(send), /Connection lost/)
  await links.request(open)
  state.status = 'unknown'
  await assert.rejects(links.request(send), /unconfirmed/)
  assert.equal(events.at(-1)?.disconnected, true)
  await assert.rejects(links.request(send), /Connection lost/)
  assert.equal(sent.length, 1)
  links.close()
})

test('a changed main session cannot silently redirect an unsent message', async () => {
  const { links, open, send, state, sent, events, enable } = fixture()
  await enable()
  await links.request(open)
  state.main = 'replacement'
  await assert.rejects(links.request(send), /link changed/)
  assert.deepEqual(sent, [])
  assert.equal(events.at(-1)?.disconnected, true)
})

test('an unfamiliar delivery status cannot clear the draft or leave a permanent running chat', async () => {
  const { links, open, send, state, events, sent, enable } = fixture()
  await enable()
  await links.request(open)
  state.status = 'unexpected'
  await assert.rejects(links.request(send), /unconfirmed/)
  assert.equal(events.at(-1)?.disconnected, true)
  assert.equal(events.at(-1)?.running, false)
  assert.equal(sent.length, 1)
  links.close()
})

test('concurrent picker reads cannot undo changes, leak rosters or revive a removed Bot', async () => {
  const { links, enable, state } = fixture()
  await enable()
  const pending: ((value: GatewaySection[]) => void)[] = []
  state.read = () => new Promise((resolve) => pending.push(resolve))
  const old = links.list({ refresh: true, source: 'shop' })
  const selected = links.list({ refresh: true, source: 'shop' })
  const office = links.list({ refresh: true, source: 'work' })
  const select = (id: string, enabled: boolean) => links.list({ change: { id, profile: 'main', enabled } })
  for (let i = 0; i < 100; i++) {
    await select('work', i % 2 === 1)
    await select('shop', i % 2 === 0)
  }
  pending[1]([{ ...claw, bots: [bot('ivy')] }])
  await selected
  pending[2]([{ ...remote, bots: [bot('main', 'Wren')] }])
  await office
  pending[0](directory)
  const result = await old
  assert.deepEqual(
    result.sources.map((s) => [s.id, s.bots[0].name]),
    [['work', 'Wren']],
  )
  await assert.rejects(select('shop', true), /available Bot/)
  const choice = await links.list({ change: { id: 'shop', enabled: true } })
  assert.deepEqual(
    choice.sources.find((s) => s.id === 'shop')?.bots.map((b) => b.profile),
    ['ivy'],
  )
  assert.equal(choice.sources.find((s) => s.id === 'work')?.bots[0].name, 'Wren')
  assert.doesNotMatch(JSON.stringify(choice.sources), /private-sid/)
})

test('passive presence cannot cancel a picker refresh or overwrite an edit on another gateway', async () => {
  const { links, enable, state } = fixture()
  await enable()
  const pending: ((value: GatewaySection[]) => void)[] = []
  state.read = () => new Promise((resolve) => pending.push(resolve))
  const picker = links.list({ refresh: true })
  const passive = links.list({})
  pending[1](directory)
  await passive
  pending[0]([local, remote, { ...claw, bots: [bot('main', 'New name')] }])
  assert.equal((await picker).sources[0].bots[0].name, 'New name')
  const fresh = links.list({})
  pending[2]([local, remote, { ...claw, bots: [bot('main', 'Updated')] }])
  await fresh
  const next = await links.list({ change: { id: 'work', profile: 'main', enabled: true } })
  assert.equal(next.sources.find((s) => s.id === 'shop')?.bots[0].name, 'Updated')
})

test('linked terminal acceptance retains its request when the history read lags storage', async () => {
  const { links, enable, open, send, state, sent } = fixture(false, true)
  await enable()
  await links.request(open)
  state.status = 'terminal'
  const view = await links.request({ ...send, text: 'Continue' })
  assert.deepEqual(view?.rows.map(row => row.text), ['Hi', 'Continue'])
  const lagging = await links.request({ action: 'read', token: open.token, scope: view?.scope, owner: view?.owner })
  assert.deepEqual(lagging?.rows.map(row => row.text), ['Hi', 'Continue'])
  const id = sent[0].id
  state.chat = { ...state.chat, rows: [...state.chat.rows,
    { id: 'row:11', role: 'user', text: 'Continue', time: 11, run: id }] }
  const refreshed = await links.request({ action: 'read', token: open.token, scope: view?.scope, owner: view?.owner })
  assert.deepEqual(refreshed?.rows.map(row => row.text), ['Hi', 'Continue'])
  assert.equal(refreshed?.rows.at(-1)?.historyUntil, undefined)
  const again = await links.request({ action: 'read', token: open.token, scope: refreshed?.scope, owner: refreshed?.owner })
  assert.deepEqual(again?.rows.map(row => row.text), ['Hi', 'Continue'])
  // Reopening a separate lease reads only the stored row, never a global
  // retained-send registry shared with a previous account or conversation.
  links.close()
})

test('acceptance locks out repeated sends until a reply and handles a final before the receipt', async () => {
  for (const status of ['started', 'queued', 'terminal']) {
    const { links, enable, open, send, state, sent } = fixture()
    await enable()
    await links.request(open)
    state.status = status
    const answer = (run: string) =>
      state.notify({
        kind: 'chat',
        sid: 'owned',
        profile: 'main',
        type: 'message.complete',
        run,
        payload: { text: 'Quick reply', status: 'completed' },
      })
    if (status !== 'terminal') {
      const attempts = await Promise.allSettled(Array.from({ length: 50 }, () => links.request(send)))
      assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1)
      await assert.rejects(links.request(send), /Wait for the reply/)
      assert.equal(sent.length, 1)
      answer(sent[0].id)
    }
    state.submit = async ({ id }) => answer(id)
    for (let i = 0; i < 40; i++) {
      const view = await links.request({ ...send, text: 'Note ' + i })
      assert.equal(view?.running, false)
      assert.deepEqual(view?.rows.slice(-2).map(({ key, ...row }) => row), [
        { role: 'user', text: 'Note ' + i },
        { role: 'assistant', text: 'Quick reply' },
      ])
    }
    links.close()
  }
})

test('a destination reconnect invalidates the old sender and ignores its trailing frames', async () => {
  const { links, enable, open, send, state, events } = fixture()
  await enable()
  await links.request(open)
  const previous = state.notify
  links.invalidate('')
  assert.equal(events.at(-1)?.disconnected, true)
  await assert.rejects(links.request(send), /link changed/)
  await links.request({ ...open, token: 'next' })
  previous({ kind: 'connection', profile: 'main', state: 'offline' })
  assert.equal((await links.request({ ...send, token: 'next' }))?.running, true)
  links.close()
})

test('a terminal history read supersedes a start frame even when another session is noisy', async () => {
  const { links, enable, open, send, state } = fixture()
  await enable()
  await links.request(open)
  state.status = 'terminal'
  state.submit = async ({ id }) => {
    for (const sid of ['other', 'owned']) {
      state.notify({ kind: 'chat', type: 'message.start', profile: 'main', sid, run: id, payload: {} })
    }
    state.chat.rows = [
      ...state.chat.rows,
      { id: 'user', role: 'user', time: 11, text: 'Hello' },
      { id: 'answer', role: 'assistant', time: 12, text: 'All done' },
    ]
  }
  const result = await links.request(send)
  assert.equal(result?.running, false)
  assert.deepEqual(
    result?.rows.map((r) => r.text),
    ['Hi', 'Hello', 'All done'],
  )
  links.close()
})

test('a picker shares the roster with All Gateways without waiting for slow inboxes', async () => {
  const { DirectoryReader } = await import('../electron/gatewayDirectory')
  const calls: string[] = []
  let release!: () => void
  const slow = new Promise<void>((resolve) => {
    release = resolve
  })
  const reader = new DirectoryReader(
    () =>
      ({
        start() {},
        drain() {},
        kill() {},
        async request(method: string) {
          calls.push(method)
          if (method === 'profiles.list') return { profiles: [{ name: 'default' }, { name: 'ivy' }] }
          await slow
          return { unread_count: 3, items: [] }
        },
      }) as unknown as import('../vendor/hermes/node/gateway-client').GatewayClient,
  )
  try {
    const alone = await reader.read(true)
    assert.equal(alone.bots.length, 2)
    assert.deepEqual(calls, ['profiles.list'])
    const all = reader.read()
    const picker = await reader.read(true)
    release()
    assert.deepEqual(
      (await all).bots.map((b) => b.unread),
      [3, 3],
    )
    assert.deepEqual(
      picker.bots.map((b) => b.unread),
      [0, 0],
    )
    assert.equal(calls.filter((c) => c === 'profiles.list').length, 2)
  } finally {
    release()
    reader.close()
  }
})

test('a delayed focus refresh cannot remove a Bot added from a newer directory', async () => {
  const { links, enable, state } = fixture()
  await enable()
  let release!: (rows: GatewaySection[]) => void
  state.read = () =>
    new Promise((resolve) => {
      release = resolve
    })
  const stale = links.list({})
  const next = await links.list({ change: { id: 'work', profile: 'main', enabled: true } })
  release([local, claw])
  assert.deepEqual((await stale).sources, next.sources)
})

test('linked chats use the source list, reject stale sends, and exclude other profiles, jobs and hidden chats', async () => {
  const { links, enable, open, send, state, sent } = fixture()
  await enable()
  await links.request(open)
  state.sessions = [
    { id: 'owned' },
    { id: 'side', title: 'Notes' },
    { id: 'private', hidden: true },
    { id: 'old', archived: true },
    { id: 'noise', source: 'subagent' },
    { id: 'wrong', profile: 'someone' },
    { id: 'cron_22' },
  ].map((row) => ({
    session_id: row.id,
    source: null,
    started_at: null,
    running: false,
    message_count: 1,
    title: row.id,
    ...row,
  }))
  const token = open.token
  const page = await links.request({ token, action: 'sessions' })
  assert.deepEqual(page?.sessions, [{ id: 'side', title: 'Notes' }])
  await assert.rejects(links.request({ token, action: 'select', session: 'wrong' }), /link changed/)
  const selected = await links.request({ token, action: 'select', session: 'side' })
  await assert.rejects(links.request(send), /link changed/)
  await links.request({ ...send, scope: selected?.scope })
  assert.equal(sent[0].sid, 'side')
  const back = await links.request({ token, action: 'select', scope: selected?.scope })
  await assert.rejects(links.request({ ...send, scope: selected?.scope }), /link changed/)
  const again = await links.request({ token, action: 'select', scope: back?.scope, session: 'side' })
  state.sessions = []
  await assert.rejects(links.request({ ...send, scope: again?.scope }), /link changed/)
  assert.equal(sent.length, 1)
  links.close()
})

function entry(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    session_id: id,
    source: 'gui',
    title: id,
    started_at: null,
    running: false,
    message_count: 1,
    ...extra,
  }
}

test('linked children require a live link, the exact offer and fresh source history', async () => {
  const { links, enable, open, state } = fixture()
  const query = { id: 'shop', choices: [{ profile: 'main', mode: 'pinned' }] }
  await assert.rejects(links.sidebar(query))
  await enable()
  await assert.rejects(links.sidebar({ ...query, id: '' }))
  await assert.rejects(links.sidebar({ ...query, choices: [{ profile: 'maple', mode: 'pinned' }] }))
  state.sessions = [
    entry('owned'),
    entry('older'),
    entry('side', { pinned: true }),
    entry('secret', { hidden: true }),
  ]
  const [group] = await links.sidebar(query)
  assert.deepEqual(
    group.shown.map((row) => row.sid),
    ['side'],
  )
  assert.equal(group.more, 1)
  await assert.rejects(links.request({ ...open, session: 'side' }))
  await assert.rejects(links.request({ ...open, session: 'older', offer: group.offer }))
  state.sessions = [entry('side', { archived: true })]
  await assert.rejects(links.request({ ...open, session: 'side', offer: group.offer }))
  assert.deepEqual(state.opened, [])
  assert.deepEqual(await links.sidebar(query), [])
  state.sessions = [entry('side', { unread: true })]
  const [active] = await links.sidebar({ ...query, choices: [{ profile: 'main', mode: 'active' }] })
  const pending = links.request({ ...open, session: 'side', offer: active.offer })
  state.hidden = true
  await assert.rejects(pending)
  assert.deepEqual(state.opened, [])
  state.hidden = false
  const flight = links.sidebar(query)
  links.invalidate('shop')
  await assert.rejects(flight)
  await assert.rejects(links.request({ ...open, directory: true, offer: active.offer }))
})

test('linked directory skips restricted pages, reconciles live aliases and checks the exact older selection', async () => {
  const { links, enable, open, send, state, sent } = fixture()
  await enable()
  const { token } = open
  state.pages.set('', {
    scope: 'stored',
    next_cursor: 'second',
    sessions: [
      entry('old-main', { resolved_id: 'owned' }),
      entry('private', { hidden: true }),
      entry('background', { is_internal: true }),
      entry('other-agent', { agent_id: 'other' }),
      entry('private-state', { status: 'hidden' }),
      entry('reserved', { classification: 'cron' }),
      entry('foreign', { profile_name: 'elsewhere' }),
      entry('system', { source: 'bot_room' }),
      entry('archived', { archived: true }),
      entry('cron_root', { resolved_id: 'run' }),
    ],
  })
  state.pages.set('second', {
    scope: 'stored',
    next_cursor: 'third',
    sessions: [
      entry('run'),
      entry('alias', { resolved_id: 'private' }),
      entry('foreign', { profile: 'elsewhere' }),
      entry('first', { title: 'Another chat', preview: 'private body', cwd: '/private' }),
    ],
  })
  state.pages.set('third', {
    scope: 'stored',
    sessions: [
      entry('old', { resolved_id: 'side', title: 'Notes' }),
      entry('side', { title: 'Notes' }),
      entry('first', { source: 'internal' }),
      entry('hidden', { isHidden: true }),
    ],
  })
  const browse = await links.request({ ...open, directory: true })
  assert.deepEqual(browse?.rows, [])
  await assert.rejects(links.request(send), /link changed/)
  await assert.rejects(links.request({ action: 'pick', token }), /link changed/)
  const first = await links.request({ action: 'sessions', token })
  assert.equal(first?.more, true)
  assert.deepEqual(first?.sessions, [{ id: 'first', title: 'Another chat' }])
  assert.deepEqual(state.cursors, ['', 'second'])
  const all = await links.request({ action: 'sessions', token, more: true, search: true })
  assert.equal(all?.more, false)
  assert.deepEqual(all?.sessions, [{ id: 'side', title: 'Notes' }])
  for (const session of ['private', 'run', 'first', 'owned', 'foreign', 'old']) {
    await assert.rejects(links.request({ action: 'select', session, token }), /link changed/)
  }
  assert.deepEqual(state.opened, [])
  const side = await links.request({ action: 'select', token, session: 'side' })
  assert.deepEqual(state.opened, ['side'])
  assert.deepEqual(state.cursors.slice(-2), ['', 'third'])
  assert.equal(side?.session?.id, 'side')
  assert.equal(sent.length, 0)
  state.pages.get('third')!.sessions = [entry('side', { hidden: true })]
  await assert.rejects(links.request({ ...send, scope: side?.scope }), /link changed/)
  assert.equal(sent.length, 0)
  links.close()
})

test('linked pagination stops multi-page cycles, retries from the last good page and bounds search reads', async () => {
  const { links, enable, open, state } = fixture()
  await enable()
  const { token } = open
  await links.request({ ...open, directory: true })
  for (let i = 0; i <= 12; i++) {
    state.pages.set(i ? String(i) : '', {
      scope: 'stored',
      sessions: [entry('chat-' + i)],
      next_cursor: i === 12 ? '1' : String(i + 1),
    })
  }
  const first = await links.request({ action: 'sessions', token, search: true })
  assert.equal(first?.sessions?.length, 10)
  assert.equal(first?.more, true)
  const more = { action: 'sessions', token, more: true, search: true } as const
  await assert.rejects(links.request(more), /list changed/)
  state.pages.get('12')!.next_cursor = null
  assert.equal((await links.request(more))?.sessions?.length, 13)
  assert.deepEqual(state.cursors.slice(-3), ['10', '11', '12'])
  state.hidden = true
  await assert.rejects(links.request({ action: 'sessions', token }), /link changed/)
  assert.equal(state.closes, 1)
})

test('a linked directory respects read-only access and rejects a changed chat after listing', async () => {
  const { links, enable, open, state, sent } = fixture()
  await enable()
  state.readOnly = true
  state.sessions = [entry('side')]
  const { token } = open
  await links.request({ ...open, directory: true })
  const page = await links.request({ action: 'sessions', token })
  assert.equal(page?.writable, false)
  await assert.rejects(links.request({ action: 'select', token, fresh: true }), /read-only/)
  state.chat.source = 'internal'
  await assert.rejects(links.request({ action: 'select', token, session: 'side' }), /link changed/)
  state.chat.source = 'gui'
  assert.equal((await links.request({ action: 'select', token, session: 'side' }))?.writable, false)
  assert.equal(sent.length, 0)
  links.close()
})

test('file-only rows have scoped download tickets and only picker grants can be attached', async () => {
  const { links, enable, open, send, state, sent } = fixture()
  await enable()
  const token = open.token
  const file = {
    id: 'path:/private/data',
    path: '/private/data',
    mime: 'text/plain',
    name: 'data.txt',
    bytes: 13,
  }
  state.chat.rows = [{ role: 'assistant', id: 'a', time: 10, text: '', files: [file] }]
  const view = await links.request(open)
  const ticket = view?.rows[0].files?.[0].id
  assert.ok(ticket)
  assert.ok(!JSON.stringify(view).includes('/private'))
  await assert.rejects(links.request({ action: 'saveFile', token, file: file.id }))
  await links.request({ action: 'saveFile', token, file: ticket })
  assert.deepEqual(state.saved, [file.id])
  state.picked = [{ ...file, id: 'picked' }]
  const picked = await links.request({ action: 'pick', token })
  assert.deepEqual(picked?.attachments, [{ id: 'picked', name: file.name }])
  const fresh = await links.request({ action: 'select', fresh: true, token })
  assert.deepEqual(fresh?.attachments, [])
  await assert.rejects(links.request({ action: 'saveFile', token, scope: fresh?.scope, file: ticket }))
  const restored = await links.request({ action: 'select', token, scope: fresh?.scope })
  const scope = restored?.scope
  assert.deepEqual(restored?.attachments, picked?.attachments)
  await links.request({ action: 'remove', file: 'picked', token, scope })
  await assert.rejects(links.request({ ...send, text: '', scope }), /message/)
  await links.request({ action: 'pick', token, scope })
  state.readOnly = true
  await assert.rejects(links.request({ ...send, text: '', scope }), /read-only/)
  state.readOnly = false
  await links.request({ ...send, text: '', scope })
  assert.deepEqual(sent[0].files, state.picked)
  links.close()
})

test('linked OpenClaw cannot submit even a stale advertised decision', async () => {
  const { links, enable, open, state } = fixture(false, false)
  await enable()
  state.chat.prompts = [{
    id: 'q', title: 'Review', type: 'approval', generation: 1, rpc: true, frame: 'f',
    detail: 'echo proof', choices: ['once', 'deny'],
  }]
  const view = await links.request(open)
  assert.deepEqual(view?.approval?.choices, [])
  assert.equal(view?.blocked, 'Respond in OpenClaw.')
  await assert.rejects(links.request({
    action: 'answer', token: open.token, ticket: view!.approval!.ticket, value: 'deny',
  }), /Review/)
  assert.equal(state.decisions.length, 0)
  links.close()
})

test('only the displayed approval can be answered, once, on its owning chat', async () => {
  const { links, enable, open, state } = fixture()
  await enable()
  const token = open.token
  const request = {
    id: 'q',
    generation: 1,
    rpc: true,
    frame: 'first',
    title: 'Review',
    type: 'approval' as const,
    detail: 'echo test',
    choices: ['deny', 'once', 'always'],
  }
  state.chat.prompts = [request]
  state.chat.running = true
  const first = await links.request(open)
  assert.deepEqual(first?.approval?.choices, ['deny', 'once'])
  const deny = { action: 'answer', ticket: first!.approval!.ticket, value: 'deny', token } as const
  state.notify({
    kind: 'request',
    profile: 'main',
    sid: 'owned',
    request: { ...request, frame: 'updated', detail: 'echo changed' },
  })
  await assert.rejects(links.request(deny), /Review/)
  const next = await links.request({ action: 'sessions', token })
  const decision = { ...deny, ticket: next!.approval!.ticket }
  const unsafe = { ...decision, value: 'always' } as unknown as typeof deny
  await assert.rejects(links.request(unsafe))
  state.readOnly = true
  await assert.rejects(links.request(decision), /read-only/)
  state.readOnly = false
  const results = await Promise.allSettled([links.request(decision), links.request(decision)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(state.decisions.length, 1)
  assert.equal(state.decisions[0].sid, 'owned')
  assert.equal(state.decisions[0].frame, 'updated')
  assert.equal(state.decisions[0].value, 'deny')
  assert.equal(allowsRead('linkedChat', decision), false)
  assert.equal(allowsRead('linkedChat', { action: 'pick' }), false)
  assert.equal(allowsRead('linkedChat', { action: 'select', fresh: true }), false)
  assert.equal(allowsRead('linkedChat', { action: 'sessions' }), true)
  links.close()
})

test('an approval arriving during upload blocks submission and leaves the picker grant in its own chat', async () => {
  const { links, enable, open, send, state, sent } = fixture()
  await enable()
  await links.request(open)
  state.picked = [{ id: 'file', name: 'test.txt', bytes: 3, mime: 'text/plain' }]
  await links.request({ action: 'pick', token: open.token })
  state.beforeCommit = () =>
    state.notify({
      kind: 'request',
      profile: 'main',
      sid: 'owned',
      request: { id: 'upload-check', generation: 1, type: 'approval', title: 'Check before sending' },
    })
  await assert.rejects(links.request(send), /link changed/)
  const view = await links.request({ action: 'sessions', token: open.token })
  assert.equal(view?.approval?.title, 'Check before sending')
  assert.equal(view?.attachments?.[0].id, 'file')
  assert.equal(sent.length, 0)
  links.close()
})

function recording(token: string) {
  return { action: 'memo' as const, token, data: wav(new Float32Array(memoRate)), wave: [0, 33, 100] }
}

test('temporary linked memo grants are source-only, size-limited and never delete a replacement', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hq-linked-memo-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const source = new Files(join(dir, 'source'), true, undefined, () => 1)
  const owner = new Files(dir)
  const { data, wave } = recording('test')
  const metadata = { transcript: missingWords, wave, seconds: 1 }
  await assert.rejects(source.temporaryMemo(wav(new Float32Array(memoRate * 34)), metadata), /1 MB limit/)
  const a = await source.temporaryMemo(data, metadata)
  assert.throws(() => owner.grant(a.file.id))
  assert.deepEqual(await source.bytesFor(a.file), Buffer.from(data))
  await a.release()
  assert.throws(() => source.grant(a.file.id))
  await assert.rejects(stat(a.file.path!), { code: 'ENOENT' })
  const b = await source.temporaryMemo(data, metadata)
  await writeFile(b.file.path!, 'different file')
  await b.release()
  assert.throws(() => source.grant(b.file.id))
  assert.equal(await readFile(b.file.path!, 'utf8'), 'different file')
})

test('linked memos stage validated audio only, with one removable grant per conversation and no replay', async () => {
  const { links, enable, open, send, state, sent } = fixture()
  await enable()
  const { token } = open
  await links.request(open)
  const take = recording(token)
  assert.equal(allowsRead('linkedChat', take), false)
  for (const invalid of [{ data: new ArrayBuffer(44) }, { wave: [-1] }, { wave: Array(49).fill(0) }])
    await assert.rejects(links.request({ ...take, ...invalid }), /voice memo/)
  assert.equal(state.staged.length, 0)
  const forged = { ...take, path: '/private/other', profile: 'another', transcript: 'borrowed', sid: 'side' }
  const draft = await links.request(forged)
  const memoId = 'take-0'
  assert.deepEqual(draft?.attachments, [{ id: memoId, name: 'voice-memo.wav', memo: true }])
  assert.doesNotMatch(JSON.stringify(draft), /private|wave|transcript|borrowed/)
  assert.deepEqual(state.staged[0].memo, { seconds: 1, wave: take.wave, transcript: missingWords })
  await assert.rejects(links.request(take), /one voice memo/)
  await assert.rejects(links.request(send), /Review the voice memo/)
  await assert.rejects(links.request({ ...send, memoId: 'wrong' }), /Review the voice memo/)
  const other = await links.request({ token, action: 'select', fresh: true })
  assert.deepEqual(other?.attachments, [])
  await assert.rejects(links.request(take), /link changed/)
  await assert.rejects(links.request({ ...send, memoId, scope: other?.scope }), /Review the voice memo/)
  await links.request({ token, action: 'remove', scope: other?.scope, file: memoId })
  assert.deepEqual(state.released, [])
  const back = await links.request({ token, action: 'select', scope: other?.scope })
  assert.deepEqual(back?.attachments, draft?.attachments)
  assert.equal(sent.length, 0)
  const scope = back?.scope
  state.picked = [{ id: 'picked', name: 'sample.txt', bytes: 12, mime: 'text/plain' }]
  await links.request({ token, action: 'pick', scope })
  const delivered = await links.request({ ...send, scope, memoId })
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].files, [...state.staged, ...state.picked])
  assert.deepEqual([sent[0].profile, sent[0].sid, sent[0].text], ['main', 'owned', 'Hello'])
  assert.deepEqual(delivered?.attachments, [])
  assert.deepEqual(state.released, [memoId])
  assert.equal(delivered?.rows.at(-1)?.text, 'Hello')
  assert.equal(delivered?.rows.at(-1)?.isVoiceMemo, true)
  assert.deepEqual(
    delivered?.rows.at(-1)?.files?.map((file) => file.name),
    ['sample.txt'],
  )
  assert.doesNotMatch(JSON.stringify(delivered), /voice-memo.wav|private|borrowed/)
  state.notify({
    kind: 'chat',
    type: 'message.complete',
    profile: 'main',
    sid: 'owned',
    run: sent[0].id,
    payload: { text: 'Done' },
  })
  await assert.rejects(links.request({ ...send, scope, memoId }), /Review the voice memo/)
  assert.equal(sent.length, 1)
  links.close()
})

test('linked recording cannot bypass a limit, approval, read-only state or changed owner while staging', async () => {
  const { links, enable, open, state, sent } = fixture()
  await enable()
  const take = recording(open.token)
  state.readOnly = true
  await links.request(open)
  await assert.rejects(links.request(take), /read-only/)
  state.readOnly = false
  state.picked = Array.from({ length: maxChatFiles }, (_, i) => ({
    id: String(i),
    name: 'photo.png',
    bytes: 50,
    mime: 'image/png',
  }))
  await links.request({ token: open.token, action: 'pick' })
  await assert.rejects(links.request(take), /up to 16/)
  state.chat.prompts = [{ id: 'prompt', title: 'Read notes?', generation: 1, type: 'approval' }]
  await links.request(open)
  await assert.rejects(links.request(take), /pending request/)
  state.chat.prompts = []
  await links.request(open)
  state.main = 'another'
  await assert.rejects(links.request(take), /link changed/)
  assert.deepEqual(state.staged, [])
  state.main = 'owned'
  await links.request(open)
  state.beforeStage = () => links.invalidate('shop')
  await assert.rejects(links.request(take), /link changed/)
  assert.deepEqual(state.released, ['take-0'])
  assert.deepEqual(sent, [])
})

test('linked memo grants are dropped on remove, close and reconnect after an unconfirmed upload', async () => {
  const { links, enable, open, send, state, sent } = fixture()
  await enable()
  const { token } = open
  const take = recording(token)
  await links.request(open)
  await links.request(take)
  await links.request({ token, action: 'remove', file: 'take-0' })
  await assert.rejects(links.request({ ...send, memoId: 'take-0' }), /Review the voice memo/)
  await links.request(take)
  await links.request({ token, action: 'select', fresh: true })
  links.close()
  assert.deepEqual(state.released, ['take-0', 'take-1'])
  await links.request(open)
  await links.request(take)
  const submit = { ...send, text: '', memoId: 'take-2' }
  state.beforeCommit = () => {
    state.readOnly = true
  }
  await assert.rejects(links.request(submit), /link changed/)
  assert.equal(sent.length, 0)
  state.readOnly = false
  state.beforeCommit = () => {}
  state.status = 'unknown'
  await assert.rejects(links.request(submit), /unconfirmed/)
  await assert.rejects(links.request(submit), /Connection lost/)
  assert.deepEqual((await links.request({ ...open, token: 'new' }))?.attachments, [])
  await assert.rejects(links.request({ ...submit, token: 'new' }), /Review the voice memo/)
  assert.deepEqual(state.released, ['take-0', 'take-1', 'take-2'])
  assert.equal(sent.length, 1)
  links.close()
})

test('linked questions target only the current waiter and protected fields stay in the main process', async () => {
  const { state, links, open, enable } = fixture(true)
  await enable()
  const prompt = {
    id: 'p',
    title: 'Choose',
    type: 'clarify' as const,
    frame: 'a',
    generation: 1,
    rpc: true,
    questions: [{ qid: 'one', question: 'Which finish?', choices: ['Copper', 'Brass'] }],
  }
  state.chat.prompts = [prompt]
  const { token } = open
  const first = await links.request(open)
  const ticket = first!.prompt!.ticket
  await links.request({ action: 'clarify', ticket, token, answers: ['Copper'] })
  assert.deepEqual(state.decisions[0].answers, { one: 'Copper' })
  await assert.rejects(links.request({ action: 'clarify', ticket, token, dismiss: true }))
  state.chat.prompts = [
    { id: 'secret', type: 'sudo', title: 'Request', frame: 'b', generation: 1, rpc: true },
  ]
  const sheet = await links.request(open)
  const reply = { action: 'protected', token, ticket: sheet!.prompt!.ticket } as const
  const done = await links.request({ ...reply, value: 'renderer-input' } as typeof reply)
  assert.equal(state.decisions.at(-1)?.value, 'fictional-input')
  assert.doesNotMatch(JSON.stringify(done), /fictional-input|renderer-input/)
  state.chat.prompts = [{ id: 'secret', type: 'secret', title: 'Key', frame: 'c', generation: 1, rpc: true }]
  const next = await links.request(open)
  state.protected = async () => {
    state.readOnly = true
    return 'changed'
  }
  await assert.rejects(links.request({ ...reply, ticket: next!.prompt!.ticket }))
  assert.equal(state.decisions.length, 2)
  links.close()
})

test('linked queue, presentation cards and side requests cannot borrow a different chat', async () => {
  const { state, links, open, send, enable, sent } = fixture(true)
  await enable()
  const { token } = open
  state.chat.running = true
  state.status = 'queued'
  state.chat.rows.push({
    role: 'tool',
    name: 'ask_to_act',
    id: 'row:2',
    time: 10,
    text: '',
    args: JSON.stringify({ question: 'Review?', choices: ['Yes', 'No'], private: 'never-share' }),
    result: '{"ok":true}',
  })
  const initial = await links.request(open)
  assert.equal(initial?.rows.at(-1)?.cards?.[0].title, 'Review?')
  assert.doesNotMatch(JSON.stringify(initial), /never-share/)
  const queued = await links.request({ ...send, queued: true })
  assert.equal(sent[0].queued, true)
  assert.equal(queued?.queue?.[0].text, 'Hello')
  const ticket = queued!.queue![0].ticket
  await assert.rejects(links.request({ action: 'queue', operation: 'steer', ticket, token }))
  const next = await links.request({ action: 'queue', operation: 'cancel', ticket, token })
  assert.deepEqual(next?.queue, [])
  assert.deepEqual(state.queueCalls, [
    { profile: 'main', operation: 'cancel', params: { session_id: 'owned', admission_id: sent[0].id } },
  ])
  const forged = { action: 'ask', question: 'What next?', profile: 'other', sid: 'other' } as const
  await links.request({ action: 'side', token, request: forged })
  assert.deepEqual(state.sideCalls, [{ ...forged, profile: 'main', sid: 'owned' }])
  links.close()
})

test('an obsolete queue gesture never becomes an ordinary send', async () => {
  const { links, open, send, enable, sent } = fixture(true)
  await enable()
  await links.request(open)
  await assert.rejects(links.request({ ...send, queued: true }))
  assert.equal(sent.length, 0)
  links.close()
})

test('linked memo transcription requires opt-in, stays on the source and falls back to audio', async () => {
  const { links, enable, open, state, sent } = fixture()
  await enable()
  await links.request(open)
  const take = recording(open.token)
  for (const [index, expected] of [missingWords, 'Typed words', 'Fictional words', missingWords].entries()) {
    await links.request({ ...take, typedTranscript: index === 1 ? 'Typed\nwords' : undefined, transcribe: index > 1 })
    const file = state.staged[index]
    assert.equal(file.memo?.transcript, expected)
    await links.request({ action: 'remove', token: open.token, file: file.id })
  }
  assert.deepEqual(state.transcriptions, ['main', 'main'])
  assert.equal(sent.length, 0)
  links.close()
})

test('a linked chat shows the jobs in an approval and sends only the kept ones', async () => {
  const { links, enable, open, state } = fixture()
  await enable()
  const token = open.token
  const jobs = [{ index: 1, name: 'Morning brief', summary: 'daily' }, { index: 2, name: 'Water the plants', summary: 'weekly' }]
  state.chat.prompts = [{
    id: 'q', generation: 1, rpc: true, frame: 'f', title: 'Schedule these jobs?', type: 'approval',
    detail: 'Schedule 2 jobs', choices: ['once', 'deny'], approval: { kind: 'schedule', jobs },
  }]
  const view = await links.request(open)
  assert.deepEqual(view?.approval?.card?.jobs, jobs)
  const once = { action: 'answer', ticket: view!.approval!.ticket, value: 'once', token } as const
  await new Promise(resolve => setTimeout(resolve, 510))
  for (const include of [undefined, [], [3], [1, 1]])
    await assert.rejects(links.request({ ...once, ...(include ? { include } : {}) }), /job/i)
  assert.equal(state.decisions.length, 0)
  await links.request({ ...once, include: [2] })
  assert.deepEqual(state.decisions.map(d => [d.value, d.include]), [['once', [2]]])
  links.close()
})
