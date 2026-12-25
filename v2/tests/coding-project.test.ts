import test from 'node:test'
import assert from 'node:assert/strict'
import {
  drawsPullMark,
  leadPull,
  readPullStatus,
  waitingPulls,
  type PullChecks,
  type PullStatus,
} from '../src/shared/pullStatus'
import {
  codingHealth,
  failingChecks,
  readyToMerge,
  stageOf,
  type StageChat,
} from '../src/shared/codingPipeline'
import { projectPage, projectSort, type ProjectChat } from '../src/shared/projectPage'
import { chatPulls, linkProjectFolder, projectRepository } from '../electron/projectReview'
import { GatewayHttpError, unreadableResponse, type GatewayHttp } from '../electron/gatewayHttp'
import { projectHolders } from '../src/shared/sessionProjects'
import { pullReader, type PullChat } from '../src/shared/pullReader'
import { allowsRead } from '../src/shared/readOnly'

const pull = (
  state: PullStatus['state'],
  checks?: [PullChecks['state'], number, number, number],
  rest: Partial<PullStatus> = {},
): PullStatus => ({
  state,
  manual: false,
  ...(checks && { checks: { state: checks[0], passed: checks[1], failed: checks[2], running: checks[3] } }),
  ...rest,
})
const ready = pull('open', ['passed', 6, 0, 0]),
  failing = pull('open', ['failed', 2, 1, 0]),
  merged = pull('merged')

test('the add-on’s answer keeps known facts and drops malformed ones', () => {
  const status = readPullStatus({
    state: 'open',
    number: 12,
    branch: ' feat/login ',
    manual: 'yes',
    token: 'hidden',
    checks: { state: 'passed', passed: 3, failed: 0, running: 0 },
    size: { files: 2, additions: 9, deletions: -1 },
    items: [{ state: 'open', number: 12 }, { state: 'nonsense' }, { state: 'merged', number: 1.5 }, 'x'],
  })
  assert.deepEqual(status, {
    state: 'open',
    number: 12,
    branch: 'feat/login',
    manual: false,
    checks: { state: 'passed', passed: 3, failed: 0, running: 0 },
    items: [{ state: 'open', number: 12 }, { state: 'merged' }],
  })
  assert.deepEqual(
    readPullStatus({ state: 'odd', checks: { state: 'passed', passed: 0, failed: 0, running: 0 } }),
    { state: 'unknown', manual: false, reason: 'unmatched' },
  )
})

test('a row names the work not merged yet, and stays plain without a branch', () => {
  const many = pull('open', undefined, {
    number: 4,
    items: [
      { state: 'merged', number: 9 },
      { state: 'draft', number: 7 },
      { state: 'open', number: 7 },
      { state: 'closed', number: 2 },
      { state: 'none' },
    ],
  })
  assert.deepEqual(leadPull(many), { state: 'draft', number: 7, more: 2 })
  assert.equal(waitingPulls(many), 2)
  assert.deepEqual(leadPull({ ...many, state: 'closed', manual: true }), {
    state: 'closed',
    number: 4,
    more: 0,
  })
  assert.equal(drawsPullMark(pull('none')), false)
  assert.equal(drawsPullMark(pull('unknown', undefined, { reason: 'unmatched' })), false)
  assert.equal(drawsPullMark(pull('unknown', undefined, { reason: 'unavailable' })), true)
  assert.equal(drawsPullMark(undefined), false)
})

test('coding stages follow the iPhone’s rules', () => {
  const stage = (chat: StageChat, done?: boolean) => stageOf(chat, done)
  assert.equal(stage({ pull: ready }), 'ready')
  assert.equal(stage({ pull: pull('open') }), 'inFlight')
  assert.equal(readyToMerge({ pull: pull('open') }), false)
  assert.equal(stage({ waiting: true, pull: ready }), 'needsYou')
  assert.equal(stage({ pull: failing }), 'needsYou')
  assert.equal(failingChecks({ pull: failing, archived: true }), false)
  for (const state of ['draft', 'merged', 'closed'] as const)
    assert.equal(stage({ unread: true, pull: pull(state) }), 'needsYou')
  assert.equal(stage({ busy: true, pull: ready }), 'inFlight')
  assert.equal(stage({ busy: true, pull: merged }), 'inFlight')
  assert.equal(stage({ pull: pull('open', ['running', 2, 0, 1]) }), 'inFlight')
  assert.equal(stage({}), 'inFlight')
  assert.equal(stage({ pull: merged }), 'shipped')
  assert.equal(stage({ pull: pull('closed') }), 'shipped')
  assert.equal(stage({ archived: true, pull: ready }), 'shipped')
  assert.equal(stage({ archived: true, unread: true, pull: merged }), 'needsYou')
  assert.equal(stage({ pull: failing }, true), 'shipped')
})

const chat = (id: string, time: number, rest: Partial<ProjectChat> = {}): ProjectChat => ({
  id,
  time,
  started: 0,
  tokens: 0,
  cost: 0,
  completed: false,
  ...rest,
})
const chats = [
  chat('quiet', 9),
  chat('busy', 5, { busy: true }),
  chat('new', 4, { unread: true }),
  chat('ask', 1, { waiting: true, busy: true }),
  chat('pin', 2, { pinned: true }),
  chat('old', 8, { completed: true, archived: true }),
  chat('read', 7),
]
const page = (options: Partial<Parameters<typeof projectPage>[1]> = {}, rows = chats) =>
  projectPage(rows, { sort: 'needs-me-first', coding: false, held: new Set(), ...options })
const shown = (options?: Partial<Parameters<typeof projectPage>[1]>, rows?: ProjectChat[]) =>
  page(options, rows).sections.map((section) => [section.title, ...section.entries.map((entry) => entry.id)])

test('a project page sorts three ways and ignores a sort it does not know', () => {
  assert.deepEqual(shown(), [
    ['', 'ask'],
    ['Pinned', 'pin'],
    ['Active', 'new', 'busy', 'quiet', 'read'],
    ['Done', 'old'],
  ])
  assert.deepEqual(shown({ sort: 'newest' }), [
    ['Pinned', 'pin'],
    ['Active', 'quiet', 'read', 'busy', 'new', 'ask'],
    ['Done', 'old'],
  ])
  assert.deepEqual(shown({ sort: 'by-status' }), [
    ['Pinned', 'pin'],
    ['Needs You', 'ask'],
    ['New', 'new'],
    ['Working', 'busy'],
    ['Earlier', 'quiet', 'read'],
    ['Done', 'old'],
  ])
  assert.equal(projectSort('by-status'), 'by-status')
  assert.equal(projectSort('later'), 'needs-me-first')
  assert.equal(projectSort(undefined), 'needs-me-first')
  // The list’s own order applies inside a section. A hand-made order falls back to the most recent.
  const costs = [chat('a', 1, { cost: 3 }), chat('b', 2, { cost: 1 })]
  assert.deepEqual(shown({ sortBy: 'cost' }, costs), [['Active', 'a', 'b']])
  assert.deepEqual(shown({ sortBy: 'manual' }, costs), [['Active', 'b', 'a']])
})

test('a chat read on the page keeps its place, and filters count one state per chat', () => {
  const held = new Set(['read'])
  assert.deepEqual(shown({ held })[2], ['Active', 'read', 'new', 'busy', 'quiet'])
  assert.deepEqual(page({ held }).counts, {
    activity: { needs: 1, ready: 1, working: 1 },
    open: 6,
    stages: { ready: 0, needsYou: 0, inFlight: 0, shipped: 0 },
  })
  assert.deepEqual(shown({ held, filter: { activity: 'ready' } }), [['Active', 'read', 'new']])
  assert.deepEqual(shown({ filter: { activity: 'needs' } }), [['', 'ask']])
  // Turning coding off cannot leave a stage filter hiding every chat.
  assert.deepEqual(shown({ filter: { stage: 'ready' } }), shown())
})

test('a coding project groups by stage, and every count matches its filtered rows', () => {
  const rows = [
    chat('review', 1, { pull: ready }),
    chat('broken', 2, { pull: failing }),
    chat('question', 1, { waiting: true }),
    chat('run', 1, { busy: true, pull: pull('draft') }),
    chat('plain', 9),
    chat('draft', 3, { pull: pull('draft') }),
    chat('kept', 1, { pinned: true }),
    chat('landed', 5, { pull: merged }),
    chat('filed', 6, { archived: true, completed: true }),
  ]
  const expected = [
    ['Ready for Review', 'review'],
    ['Needs You', 'question', 'broken'],
    ['Active', 'kept', 'run', 'draft', 'plain'],
    ['Done', 'filed', 'landed'],
  ]
  assert.deepEqual(shown({ coding: true }, rows), expected)
  assert.deepEqual(shown({ coding: true, sort: 'by-status' }, rows), expected)
  for (const sort of ['needs-me-first', 'newest', 'by-status'] as const)
    for (const [stage, count] of Object.entries(page({ coding: true }, rows).counts.stages)) {
      const { sections } = page({ coding: true, sort, filter: { stage: stage as 'ready' } }, rows)
      assert.equal(sections.flatMap((section) => section.entries).length, count, sort + ' ' + stage)
    }
})

test('the coding note names the one thing that needs attention', () => {
  const lost = pull('unknown', undefined, { reason: 'unmatched' }),
    offline = pull('unknown', undefined, { reason: 'unavailable' })
  assert.equal(
    codingHealth([pull('unknown', undefined, { reason: 'unsupported' })], { state: 'loaded' }, false)?.kind,
    'unsupported',
  )
  assert.equal(codingHealth([lost], { state: 'loaded' }, false)?.kind, 'link')
  assert.equal(codingHealth([], { state: 'loaded' }, true)?.kind, 'link')
  assert.equal(
    codingHealth([offline, offline], { state: 'loaded', linked: '/Users/me/site' }, false)?.kind,
    'unavailable',
  )
  assert.equal(
    codingHealth([offline, ready], { state: 'loaded', linked: '/Users/me/site' }, false),
    undefined,
  )
  assert.equal(codingHealth([lost], { state: 'failed' }, false)?.message, 'Couldn’t check repository link.')
  assert.deepEqual(codingHealth([lost], { state: 'loaded', linked: '/Users/me/site/' }, false), {
    kind: 'unmatched',
    message: 'No chats matched',
    name: 'site',
  })
  assert.equal(codingHealth([ready, lost], { state: 'loaded' }, false), undefined)
  // An add-on without repository links can still report pull requests.
  assert.equal(codingHealth([lost], { state: 'unsupported' }, false), undefined)
})

test('marks are read for one Bot’s listed chats at a time', async () => {
  const bodies: unknown[] = []
  const service: GatewayHttp = async ({ body, path }) => {
    assert.ok(path.endsWith('/sessions/pr-status'))
    bodies.push(body)
    return {
      sessions: [
        { profile: 'otto', id: 'one', state: 'open', number: 3, token: 'hidden' },
        { profile: 'wren', id: 'two', state: 'open' },
        { profile: 'otto', id: 'other', state: 'merged' },
      ],
    }
  }
  assert.deepEqual(await chatPulls(service, { profile: 'otto', ids: ['one', 'two'], fresh: true }), {
    supported: true,
    chats: { one: { state: 'open', number: 3, manual: false } },
  })
  await chatPulls(service, { profile: 'otto', ids: ['1', '2', '3', '4', '5'], fresh: true })
  assert.equal((bodies[0] as { fresh?: boolean }).fresh, true)
  assert.equal('fresh' in (bodies[1] as object), false)
  await assert.rejects(
    chatPulls(service, { profile: 'otto', ids: Array.from({ length: 33 }, (_, i) => 'c' + i) }),
    /up to 32/,
  )
  await assert.rejects(chatPulls(service, { profile: 'otto', ids: ['bad\n'] }), /up to 32/)
  assert.deepEqual(
    await chatPulls(
      async () => {
        throw new GatewayHttpError(404)
      },
      { profile: 'otto', ids: ['one'] },
    ),
    { supported: false },
  )
  await assert.rejects(
    chatPulls(
      async () => {
        throw new GatewayHttpError(503)
      },
      { profile: 'otto', ids: ['one'] },
    ),
  )
  assert.equal(allowsRead('chatPulls', {}), true)
  assert.equal(allowsRead('projectRepository', {}), true)
  assert.equal(allowsRead('projectAutoLink', {}), false)
})

test('turning on a coding project links its own folder once', async () => {
  const writes: unknown[] = []
  const service =
    (repos: unknown, put?: () => Record<string, unknown>): GatewayHttp =>
    async ({ method, body }) => {
      if (method !== 'PUT') return repos ? { repos } : {}
      writes.push(body)
      return put ? put() : { repo: { ...(body as object), main: 'main' } }
    }
  const q = { profile: 'otto', project: '/Users/me/site' }
  assert.equal(await linkProjectFolder(service([]), q), 'linked')
  assert.deepEqual(writes, [{ path: '/Users/me/site', project: '/Users/me/site', public_repo: null }])
  assert.equal(
    await linkProjectFolder(service([{ project: '/Users/me/site', path: '/Users/me/code' }]), q),
    'linked',
  )
  assert.equal(await linkProjectFolder(service(undefined), q), 'unsupported')
  assert.equal(writes.length, 1)
  assert.equal(
    await linkProjectFolder(
      service([], () => {
        throw new GatewayHttpError(422)
      }),
      q,
    ),
    'notRepository',
  )
  await assert.rejects(
    linkProjectFolder(
      service([], () => {
        throw new GatewayHttpError(503)
      }),
      q,
    ),
  )
  await assert.rejects(
    linkProjectFolder(service([]), { ...q, project: '/Users/me/../you' }),
    /project folder/,
  )
  assert.deepEqual(
    await projectRepository(service([{ project: '/Users/me/site', path: '/Users/me/code' }]), q),
    { supported: true, linked: '/Users/me/code' },
  )
  assert.deepEqual(await projectRepository(service(undefined), q), { supported: false })
  assert.deepEqual(
    await projectRepository(async () => {
      throw new GatewayHttpError(0, unreadableResponse)
    }, q),
    { supported: false },
  )
  await assert.rejects(
    projectRepository(async () => {
      throw new GatewayHttpError(0)
    }, q),
  )
})

test('marks are read in batches, keep the last answer and never cross gateways', async () => {
  let clock = 0,
    supported = true,
    offline = false
  const asked: { profile: string; ids: string[]; fresh?: boolean }[] = []
  const marks = new Map<string, PullStatus | undefined>()
  let answer = (ids: string[]): Record<string, PullStatus> =>
    Object.fromEntries(ids.filter((id) => id !== 'c1').map((id) => [id, pull('open')]))
  const reader = pullReader({
    now: () => clock,
    ask: async (request) => {
      asked.push(request)
      if (offline) throw Error('offline')
      return supported ? { supported, chats: answer(request.ids) } : { supported: false }
    },
    publish: (scope, change, chats) => {
      for (const chat of chats) marks.set(scope + chat.id, change(chat, marks.get(scope + chat.id)))
    },
  })
  const chats: PullChat[] = Array.from({ length: 40 }, (_, i) => ({ profile: 'otto', id: 'c' + i }))
  await reader.read('a', [...chats, chats[0], { profile: 'wren', id: 'w' }])
  assert.deepEqual(
    asked.map((request) => [request.profile, request.ids.length, request.fresh]),
    [
      ['otto', 32, undefined],
      ['otto', 8, undefined],
      ['wren', 1, undefined],
    ],
  )
  assert.equal(marks.get('ac0')?.state, 'open')
  assert.equal(marks.get('ac1')?.reason, 'unmatched')
  // A minute has to pass, unless someone asks. A few chats asked for by hand are read from GitHub.
  asked.length = 0
  await reader.read('a', chats)
  assert.equal(asked.length, 0)
  await reader.read('a', chats.slice(0, 2), { force: true })
  assert.deepEqual(
    asked.map((request) => request.fresh),
    [true],
  )
  clock = 60_000
  offline = true
  await reader.read('a', chats)
  assert.equal(marks.get('ac0')?.state, 'open')
  await reader.read('a', [{ profile: 'otto', id: 'late' }])
  assert.equal(marks.get('alate')?.reason, 'unavailable')
  // Nothing was learned, so the next read asks again at once.
  offline = false
  asked.length = 0
  await reader.read('a', [{ profile: 'otto', id: 'late' }])
  assert.equal(asked.length, 1)
  assert.equal(marks.get('alate')?.state, 'open')

  // A slow background answer cannot undo a newer one.
  clock = 200_000
  let release!: () => void
  const slow = new Promise<void>((resolve) => {
    release = resolve
  })
  let first = true
  const racing = pullReader({
    ask: async ({ ids }) => {
      if (!first) return { supported: true, chats: { [ids[0]]: merged } }
      first = false
      await slow
      return { supported: true, chats: { [ids[0]]: pull('open') } }
    },
    publish: (scope, change, list) => {
      for (const chat of list) marks.set(scope + chat.id, change(chat, marks.get(scope + chat.id)))
    },
  })
  const background = racing.read('b', [chats[0]])
  await racing.read('b', [chats[0]], { force: true })
  release()
  await background
  assert.equal(marks.get('bc0')?.state, 'merged')

  let here = true
  supported = false
  asked.length = 0
  answer = () => ({})
  const leaving = reader.read('c', chats, { current: () => here })
  here = false
  await leaving
  assert.equal(
    [...marks.keys()].some((key) => key.startsWith('c')),
    false,
  )
  await reader.read('d', [
    ...chats,
    ...chats.map((chat) => ({ ...chat, id: 'x' + chat.id })),
    ...chats.map((chat) => ({ ...chat, id: 'y' + chat.id })),
    ...chats.map((chat) => ({ ...chat, id: 'z' + chat.id })),
  ])
  assert.equal(marks.get('dc0')?.reason, 'unsupported')
})

test('an opened chat is read from GitHub once for the header, Chat info and the project list', async () => {
  let clock = 0,
    offline = false
  const asked: (boolean | undefined)[] = []
  const reader = pullReader({
    now: () => clock,
    publish() {},
    ask: async ({ ids, fresh }) => {
      asked.push(fresh)
      if (offline) throw Error('offline')
      return { supported: true, chats: { [ids[0]]: pull('open') } }
    },
  })
  const chat = [{ profile: 'otto', id: 'one' }]
  // The list read a moment ago came from the add-on, so opening the chat still looks at GitHub.
  await reader.read('a', chat)
  await Promise.all([
    reader.read('a', chat, { opened: true }),
    reader.read('a', chat),
    reader.read('a', chat, { opened: true }),
  ])
  assert.deepEqual(asked, [undefined, true])
  // A finished turn always asks, and opening it a minute later does too.
  await reader.read('a', chat, { force: true })
  assert.deepEqual(asked, [undefined, true, true])
  clock = 60_000
  offline = true
  await reader.read('a', chat, { opened: true })
  // Nothing was learned, so the next opening asks again at once.
  await reader.read('a', chat, { opened: true })
  assert.equal(asked.length, 5)
})

test('removing a project finds every Bot’s copy, archived ones included', () => {
  const copy = (id: string, primary_path: string, archived = false) => ({
    id,
    slug: id,
    name: 'Press',
    primary_path,
    archived,
    created_at: 1,
  })
  const lists = new Map([
    ['otto', [copy('a', '/Users/me/press', true), copy('b', '/Users/me/site')]],
    ['wren', [copy('c', '/Users/me/press/')]],
    ['ivy', []],
  ])
  assert.deepEqual(
    projectHolders('/Users/me/press', lists).map(({ profile, item }) => [profile, item.id]),
    [
      ['otto', 'a'],
      ['wren', 'c'],
    ],
  )
})
