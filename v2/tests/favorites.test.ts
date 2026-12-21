import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { reconcile } from '../electron/sync'
import {
  statusReport,
  favoriteStatus,
  favoriteAccountDigest,
  localFavoriteGateway,
} from '../electron/favoriteStatus'
import { accountDigest } from '../electron/hqReader'
import {
  createAction,
  actionNames,
  nativeFavoriteGateway,
  quickRows,
  quickSizes,
  readQuickBoard,
  stepIssue,
  routineIssue,
} from '../src/shared/quickActions'
import {
  delivery,
  favoriteProject,
  copyForGateway,
  gatewayIssue,
  fillMessage,
  messageFields,
  messageTemplate,
  reviewedText,
} from '../src/components/quick/targets'
import { goalProgress, quickTaskFields, taskChoices, taskTarget } from '../src/components/quick/taskModel'
import { taskGoal, taskOffers } from '../src/shared/taskActions'
import { taskCalendar } from '../src/shared/taskSchedule'
import { taskGroups } from '../src/shared/taskViews'
import type { HQTask, TaskList } from '../src/shared/tasks'
import { activityRows, gatewayHealth } from '../src/components/quick/activityModel'
import { savedSession, safeSummary } from '../src/components/quick/savedSession'
import type { CanonicalSessionListRow as Row } from '../vendor/hermes/gateway-contract.generated'
import { emptyThread } from '../src/shared/messages'
import { helperEvent } from '../src/shared/helpers'
import { allowsRead } from '../src/shared/readOnly'

const services = ['jasper', 'atlas', 'default']
const task = createAction('tasks', 'main', 'jasper', 'tasks')
const project = {
  id: 'book',
  name: 'Book release',
  primary_path: '/Studio/Book/',
  slug: 'book',
  created_at: 10,
}
const action = {
  ...createAction('new-chat', 'main', 'jasper', 'new'),
  project: '/Studio/Book',
  projectName: project.name,
}
const send = { ...createAction('send', 'main', 'jasper', 'send'), message: 'Proof {{ part }} and {{part}}' }

test('G15 two installations with the same home path cannot inherit each other’s local Favorites', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hq-local-identity-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const local = join(dir, 'Studio')
  const key = localFavoriteGateway(local, 'home-a')
  assert.match(key, /^local:[a-f0-9]{64}$/)
  assert.equal(localFavoriteGateway(local, 'home-a'), key)
  assert.notEqual(localFavoriteGateway(local, 'home-b'), key)
  assert.notEqual(localFavoriteGateway(join(dir, 'Office'), 'home-a'), key)
  assert.notEqual(localFavoriteGateway(join(local, 'favorites-installation'), 'home-a'), key)
})

test('G15 resolves an exact native account by digest, rejecting different hosts, users, or ambiguous provider identities', async () => {
  const native = 'https://studio.example.invalid|nous:55'
  const hash = accountDigest(native)
  const entries = new Map([
    ['a', native],
    ['b', native + '1'],
  ])
  const accounts = {
    list: () => ({
      active: 'a',
      gateways: [...entries.keys()].map((id) => ({
        id,
        name: 'Studio',
        base: 'https://studio.example.invalid',
      })),
    }),
    nativeAccount: (id: string) => entries.get(id),
  }
  assert.equal(favoriteAccountDigest(accounts, 'a'), hash)
  assert.equal(favoriteAccountDigest(accounts, 'unknown'), undefined)
  assert.equal(favoriteAccountDigest(accounts, ''), undefined)
  const records = [native + '1', 'https://other.example.invalid|nous:55', 'digest:' + hash].map(
    (gatewayId, index) => ({ ...send, id: 'send' + index, gatewayId }),
  )
  const board = { pages: [], tiles: records }
  assert.equal(await nativeFavoriteGateway(board, hash), undefined)
  const valid = { ...send, gatewayId: native }
  const verified = await nativeFavoriteGateway({ ...board, tiles: [...records, valid] }, hash)
  assert.equal(gatewayIssue(valid, 'a', verified), undefined)
  assert.match(gatewayIssue(records[0], 'a', verified)!, /another gateway/)
  entries.set('a', 'digest:' + hash)
  assert.equal(favoriteAccountDigest(accounts, 'a'), hash)
  entries.set('b', native)
  assert.equal(favoriteAccountDigest(accounts, 'a'), undefined)
})

test('G15 and QA16 round-trip a native board, ordering, all sizes and 33 kinds, sections and future records', () => {
  const sizes = Object.keys(quickSizes)
  assert.equal(Object.keys(actionNames).length, 33)
  const pages = [
    { id: 'main', name: 'Home', symbol: 'house.fill', future: true },
    { id: 'proof', name: 'Proofs' },
  ]
  const tiles = Object.keys(actionNames).map((kind, i) => ({
    id: 'action-' + i,
    name: 'Card ' + i,
    kind,
    symbol: 'heart.fill',
    color: 'pink',
    wide: false,
    short: false,
    size: sizes[i % sizes.length],
    pageId: i % 2 ? 'proof' : 'main',
    gatewayId: 'studio-A',
    bot: 'jasper',
    custom: { label: 'Newer client', rows: [i] },
  }))
  const data = {
    pages,
    tiles: [
      ...tiles,
      {
        id: 'newer',
        name: 'Newer',
        kind: 'newer-client',
        pageId: 'proof',
        unknown: ['future'],
        color: 'future',
        symbol: 'future',
        gatewayId: 'studio-B',
      },
    ],
  }
  const initial = reconcile('favorites', { tiles: [], pages: [] }, undefined, { v: 1, at: 2, data }, 3)
  assert.deepEqual(readQuickBoard(JSON.parse(JSON.stringify(initial.merged))), data)
  assert.deepEqual(
    quickRows(readQuickBoard(data), 'proof', true).map((t) => t.id),
    data.tiles.filter((t) => t.pageId === 'proof').map((t) => t.id),
  )
  const section = { ...createAction('section', 'main', 'jasper'), collapsed: true, gatewayId: 'studio-A' }
  const board = readQuickBoard({ pages, tiles: [section, action] })
  assert.deepEqual(quickRows(board, 'main', false, 'studio-A'), [section])
  assert.deepEqual(quickRows(board, 'main', false, 'studio-B'), [section, action])
  assert.match(stepIssue(readQuickBoard(data).tiles.at(-1)!, services)!, /unavailable/)
  assert.deepEqual(
    readQuickBoard({
      tiles: [
        { ...send, gatewayId: 1 },
        { ...action, flag: 'true' },
      ],
    }).tiles.map((t) => t.kind),
    ['unavailable', 'unavailable'],
  )
})

test('G15 concurrent native extras on the board, page, action and step survive local edits without mixing targets', () => {
  const item = {
    id: 'routine',
    kind: 'routine',
    gatewayId: 'scope',
    name: 'Review',
    steps: [send],
    visual: 'first',
  }
  const base = { tiles: [item], pages: [{ id: 'main', name: 'Home' }] }
  const local = { tiles: [{ ...item, name: 'Renamed' }], pages: [{ id: 'main', name: 'Start' }] }
  const remote = {
    tiles: [{ ...item, visual: 'new', steps: [{ ...send, bot: 'atlas', future: { label: 'native' } }] }],
    pages: [{ id: 'main', name: 'Home', display: true }],
    extension: 8,
  }
  const out = reconcile('favorites', local, base, { v: 1, at: 10, data: remote }, 15)
  assert.deepEqual(out.update?.data, {
    tiles: [{ ...item, name: 'Renamed', visual: 'new', steps: [{ ...send, future: { label: 'native' } }] }],
    pages: [{ id: 'main', name: 'Start', display: true }],
    extension: 8,
  })
  const removed = reconcile('favorites', local, base, { v: 1, at: 11, data: { ...remote, tiles: [] } }, 16)
  assert.deepEqual(readQuickBoard(removed.merged).tiles, [])
  assert.equal(remote.tiles[0].steps[0].bot, 'atlas')
})

test('G15 scopes compare opaque IDs exactly and a remap is a new unbound copy with all account targets cleared', () => {
  const source = {
    ...createAction('routine', 'main', 'jasper'),
    gatewayId: 'Studio',
    bot: 'jasper',
    job: 'jasper|audit',
    pin: 'design',
    sessionId: 'jasper-proof',
    folderPath: '/Book',
    project: 'book',
    projectId: '1',
    taskView: 'list:design',
    future: 42,
    steps: [send],
  }
  assert.equal(gatewayIssue(source, 'Studio'), undefined)
  assert.equal(gatewayIssue(send, 'Studio'), undefined)
  for (const id of ['studio', 'Studio ', 'other', undefined])
    assert.match(gatewayIssue(source, id)!, /another gateway/)
  const copy = copyForGateway(source, 'Studio-B')
  assert.equal(copy.gatewayId, 'Studio-B')
  assert.notEqual(copy.id, source.id)
  assert.equal((copy as typeof source).future, 42)
  for (const k of [
    'bot',
    'job',
    'pin',
    'sessionId',
    'folderPath',
    'project',
    'projectId',
    'taskView',
  ] as const)
    assert.equal(copy[k], undefined)
  assert.match(routineIssue(copy.steps!, services)!, /Step 1/)
  assert.equal(source.steps[0].bot, 'jasper')
  assert.equal(
    copyForGateway({ ...source, kind: 'prompt', promptId: 'x', message: 'old' }, 'B').message,
    undefined,
  )
})

test('G16 projects resolve by native folder key or ID and reject an ambiguous, archived, moved or renamed target', () => {
  const result = { id: 'book', name: 'Book release', key: '/Studio/Book' }
  assert.deepEqual(favoriteProject(action, [project]), result)
  assert.deepEqual(favoriteProject({ ...action, project: 'book' }, [project]), result)
  assert.deepEqual(
    favoriteProject({ ...action, project: 'id:jasper/book' }, [{ ...project, primary_path: '' }]),
    { ...result, key: 'id:jasper/book' },
  )
  assert.equal(favoriteProject({ ...action, project: undefined }, [project]), undefined)
  assert.throws(() => favoriteProject(action, []), /missing/)
  assert.throws(() => favoriteProject(action, [project, { ...project, id: 'new' }]), /ambiguous/)
  assert.throws(() => favoriteProject(action, [{ ...project, archived: true }]), /archived/)
  assert.throws(() => favoriteProject(action, [{ ...project, name: 'New name' }]), /changed/)
  assert.throws(
    () => favoriteProject({ ...action, projectId: 'book' }, [{ ...project, id: 'new' }]),
    /missing/,
  )
  assert.throws(
    () => favoriteProject({ ...action, projectId: 'book' }, [{ ...project, primary_path: '/Different' }]),
    /missing/,
  )
  assert.match(stepIssue(action, ['atlas'])!, /Bot/)
  assert.equal(action.flag, false)
})

test('G17 preset delivery, live snippets, substitutions and confirmation are fail closed', () => {
  const prompt = { ...send, kind: 'prompt', promptId: 'ABC', message: 'Old cached text' }
  const snippets = [{ id: 'abc', text: 'Current {{part}}' }]
  assert.equal(delivery(prompt), 'draft')
  assert.equal(delivery({ ...prompt, flag: false }), 'stay')
  assert.equal(delivery({ ...send, flag: true }), 'open')
  assert.equal(delivery({ ...send, flag: true, draftOnly: true }), 'draft')
  assert.deepEqual(messageFields(send.message), ['part'])
  assert.equal(fillMessage(send.message, { part: ' Cover ' }), 'Proof Cover and Cover')
  assert.equal(fillMessage('{{part}}', { part: '$&{{second}}' }), '$&{{second}}')
  assert.equal(messageTemplate(prompt, snippets), snippets[0].text)
  assert.equal(
    reviewedText(prompt, snippets, { template: snippets[0].text, values: { part: 'Cover' } }),
    'Current Cover',
  )
  assert.throws(() => reviewedText(prompt, snippets, { template: prompt.message, values: {} }), /changed/)
  assert.throws(() => reviewedText(send, snippets), /changed/)
  for (const list of [[], [...snippets, ...snippets], [{ id: 'abc', text: ' ' }]])
    assert.throws(() => messageTemplate(prompt, list), /missing/)
  for (const missing of ['{{}}', '{{ topic }}', '{{constructor}}', '{{__proto__}}'])
    assert.throws(() => fillMessage(missing, { topic: ' ' }), /Fill/)
})

const dates = taskCalendar('en-US', 'UTC', new Date('2026-05-15T12:00:00Z'))
const proof: HQTask = { id: 'one', title: 'Proof', rev: 1, status: 'open', section: 'design', who: 'me' }
const list: TaskList = {
  rev: 2,
  sections: [{ id: 'design', name: 'Design' }],
  tasks: [
    proof,
    { ...proof, id: 'two', who: 'bot', bot: 'atlas', section: 'supply' },
    { ...proof, id: 'three', who: 'together', bot: 'jasper', section: undefined },
    { ...proof, id: 'done', status: 'done' },
  ],
}

test('G18 list identity, task owner, entry defaults and full Tasks filters do not silently widen', () => {
  assert.equal(taskChoices(list).find(([id]) => id === 'list:design')?.[1], 'Design')
  const byId = { ...task, taskView: 'list:design', taskViewName: 'Old name' }
  assert.deepEqual(taskTarget(byId, list), { view: 'list:design', label: 'Design', section: 'design' })
  assert.equal(taskTarget(byId, { ...list, sections: [{ id: 'new', name: 'Design' }] }), undefined)
  assert.equal(taskTarget(byId, { ...list, sections: [...list.sections!, ...list.sections!] }), undefined)
  assert.equal(taskTarget({ ...task, taskView: 'unknown' }, list), undefined)
  const ids = (view: Parameters<typeof taskGroups>[1]) =>
    taskGroups(list, view, '', dates, (id) => id).flatMap((g) => g.rows.map((t) => t.id))
  assert.deepEqual(ids('list:design'), ['one', 'done'])
  assert.deepEqual(ids('open'), ['one', 'two', 'three'])
  assert.deepEqual(ids('mine'), ['one'])
  assert.deepEqual(ids('bots'), ['two'])
  assert.deepEqual(ids('inbox'), ['three'])
  assert.deepEqual(
    quickTaskFields(' Test ', 'jasper', 'design', 'list:design', list, services, dates, true),
    { title: 'Test', who: 'together', bot: 'jasper', section: 'design' },
  )
  assert.deepEqual(quickTaskFields('Test', 'atlas', '', 'bots', list, services, dates), {
    title: 'Test',
    who: 'bot',
    bot: 'atlas',
  })
  assert.deepEqual(quickTaskFields('Test', '', '', 'today', list, services, dates), {
    title: 'Test',
    who: 'me',
    due: dates.today,
  })
  assert.equal(quickTaskFields('Test', '', '', 'upcoming', list, services, dates).due, dates.tomorrow)
  assert.throws(() => quickTaskFields('Test', 'gone', '', 'all', list, services, dates), /assignee/)
  assert.throws(() => quickTaskFields('Test', '', 'gone', 'all', list, services, dates), /list/)
  assert.throws(() => quickTaskFields('Test', 'jasper', '', 'mine', list, services, dates), /assignee/)
  assert.throws(() => quickTaskFields('Test', '', '', 'bots', list, services, dates), /assignee/)
  assert.throws(() => quickTaskFields('Test', '', '', 'logbook', list, services, dates), /list/)
})

test('G20 Quick Ask defaults to opening a chat while a saved false flag survives a board round trip', () => {
  const ask = createAction('quick-ask', 'proof', 'jasper', 'ask')
  assert.equal(ask.flag, true)
  assert.equal(readQuickBoard({ tiles: [{ ...ask, flag: false }] }).tiles[0].flag, false)
  assert.match(stepIssue(ask, ['atlas'])!, /Bot/)
})

const row = (id: string, fields: Partial<Row> = {}): Row => ({
  id,
  session_id: id,
  title: id,
  source: 'gui',
  started_at: 100,
  message_count: 2,
  running: false,
  ...fields,
})

test('G21 resolves a cold exact Bot and session through paged and live records without alias, hidden or draft fallback', async (t) => {
  const id = 'jasper-book'
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  let live: Row[] = []
  let stored = [row(id, { title: 'Proof', git_branch: 'book/cover', preview: 'Old preview' })]
  let offline = false,
    repeated = false
  const calls: string[] = []
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      hq: {
        call: async (key: string, q: { profile: string; scope: string; query?: string; cursor?: string }) => {
          assert.equal(key, 'sessions')
          assert.equal(q.profile, 'jasper')
          calls.push(q.scope)
          if (offline) throw Error('Offline')
          if (q.scope === 'live') return { sessions: live }
          if (q.query) return { sessions: [row(id + '-newer'), row(id, { resolved_id: 'jasper-different' })] }
          if (!q.cursor || repeated) return { sessions: [], next_cursor: 'page-2' }
          return { sessions: stored }
        },
      },
    },
  })
  assert.equal(await savedSession('jasper', 'draft-new'), undefined)
  assert.equal(await savedSession('jasper', 'draft-project-any'), undefined)
  assert.equal(calls.length, 0)
  const result = await savedSession('jasper', id)
  assert.equal(result?.git_branch, 'book/cover')
  assert.equal(result?.title, 'Proof')
  assert.equal(result?.preview, 'Old preview')
  live = [row(id, { title: 'Live proof', running: true })]
  assert.equal((await savedSession('jasper', id))?.title, 'Live proof')
  live = []
  stored = [row(id, { source: 'cron' })]
  assert.equal(await savedSession('jasper', id), undefined)
  stored = []
  assert.equal(await savedSession('jasper', id), undefined)
  repeated = true
  await assert.rejects(savedSession('jasper', id), /verify/)
  offline = true
  await assert.rejects(savedSession('jasper', id), /Offline/)
  assert.equal(safeSummary('[System: stash] **Paper proof** [SILENT]'), 'Paper proof')
  assert.doesNotMatch(
    safeSummary('Email a@example.invalid or visit https://example.invalid/page?key=hidden'),
    /a@|hidden/,
  )
})

const now = Date.parse('2026-05-15T12:00:00Z')
const goal = taskGoal({
  id: 'goal',
  title: 'Finish book',
  status: 'active',
  rev: 3,
  due: '2026-05-29',
  created_at: '2026-05-01T12:00:00Z',
  lead: 'jasper',
})
const work = { ...proof, goal: goal.id }
const tasks = { rev: 3, tasks: [work] }
test('G27 native pace uses calendar days, milestone or measure precedence, overdue days and a 14 day stall threshold', () => {
  const read = goalProgress(goal, tasks, dates, now)
  assert.equal(read.pace, '2 weeks behind')
  assert.equal(read.line, '0 of 1 complete')
  assert.equal(read.stall, 'Nothing has moved in 14 days')
  assert.equal(goalProgress(goal, tasks, dates, now - 1).stall, '')
  assert.equal(goalProgress({ ...goal, due: '2026-05-14' }, tasks, dates, now).pace, '1 day late')
  assert.equal(goalProgress({ ...goal, due: '2026-05-12' }, tasks, dates, now).pace, '3 days late')
  assert.equal(goalProgress({ ...goal, due: null }, tasks, dates, now).pace, '')
  assert.equal(goalProgress({ ...goal, status: 'paused' }, tasks, dates, now).stall, '')
  assert.equal(goalProgress({ ...goal, status: 'achieved' }, tasks, dates, now).pace, '')
  const milestones = [
    { id: 'draft', title: 'Write', done: true, due: null, done_at: '2026-05-14' },
    { id: 'print', title: 'Print', done: false, due: null },
  ]
  const middle = goalProgress({ ...goal, milestones }, tasks, dates, now)
  assert.equal(middle.fraction, 0.5)
  assert.equal(middle.pace, 'on pace')
  assert.equal(middle.stall, '')
  const measure = { start: 100, now: 20, target: 0, at: '2026-05-05', unit: 'sheets' }
  const metric = goalProgress({ ...goal, milestones, measure }, tasks, dates, now)
  assert.equal(metric.fraction, 0.8)
  assert.equal(metric.line, '20, down to 0 sheets')
  assert.equal(metric.pace, 'ahead')
  assert.equal(metric.stall, '')
  const empty = goalProgress(goal, { rev: 1, tasks: [] }, dates, now)
  assert.equal(empty.line, 'No plan yet')
  assert.equal(empty.stall, '')
  assert.equal(empty.pace, '')
})

test('G27 picks the next open task in the current milestone, exposes only new unheld plans and rechecks movement', () => {
  const g = taskGoal({
    ...goal,
    milestones: [
      { id: 'ready', title: 'Review' },
      { id: 'later', title: 'Print' },
    ],
  })
  const rows = [
    work,
    { ...work, id: 'second', milestone: 'later' },
    { ...work, id: 'third', milestone: 'ready' },
  ]
  const offers = taskOffers([
    { id: 'old', kind: 'plan', state: 'accepted', goal: g.id },
    { id: 'held', kind: 'plan', state: 'new', held: true, goal: g.id },
    { id: 'fresh', kind: 'plan', state: 'new', goal: g.id },
  ])
  const info = goalProgress(g, { rev: 1, tasks: rows, offers }, dates, now)
  assert.equal(info.next?.id, 'third')
  assert.equal(info.plan && info.plan.id, 'fresh')
  const refresh = goalProgress(
    g,
    {
      rev: 2,
      offers: offers.slice(0, 2),
      tasks: [...rows.slice(0, 2), { ...rows[2], status: 'done', done_at: '2026-05-14T13:00:00Z' }],
    },
    dates,
    now,
  )
  assert.equal(refresh.next?.id, 'one')
  assert.equal(refresh.stall, '')
  assert.equal(refresh.plan, undefined)
})

test('G28 read-only health projection drops secrets, accepts older channel formats and flags stale and partial states', async () => {
  const report = statusReport({
    gateway_running: true,
    active_sessions: 2,
    updated_at: now / 1000,
    api_key: 'private',
    gateway_platforms: {
      printing: 'disconnected',
      mail: { state: 'running', error_message: 'private' },
      samples: { state: 'connected' },
    },
  })
  assert.equal(report.active, 2)
  assert.equal(report.timestamp, now)
  assert.equal(report.partial, false)
  assert.doesNotMatch(JSON.stringify(report), /private|api_key|error_message/)
  const health = gatewayHealth(report, now)
  assert.equal(health.label, 'Degraded')
  assert.deepEqual(
    health.outages.map((c) => c.label),
    ['printing', 'mail'],
  )
  assert.equal(health.stale, false)
  assert.equal(gatewayHealth(report, now + 6 * 60_000).stale, true)
  const heartbeat = statusReport({
    gateway_running: true,
    gateway_state: 'degraded',
    gateway_updated_at: new Date(now).toISOString(),
    gateway_heartbeat_stale_s: 30,
    gateway_platforms: { 'jasper:mail': 'disconnected' },
  })
  assert.equal(heartbeat.timestamp, now)
  assert.equal(gatewayHealth(heartbeat, now).stale, true)
  assert.equal(gatewayHealth(heartbeat, now).label, 'Degraded')
  assert.deepEqual(
    gatewayHealth(heartbeat, now).outages.map((c) => c.label),
    ['jasper:mail'],
  )
  assert.equal(
    gatewayHealth(statusReport({ gateway_running: true, gateway_state: 'degraded', platforms: {} })).label,
    'Degraded',
  )
  const incomplete = statusReport({
    gateway_running: true,
    gateway_updated_at: 'future',
    platforms: { print: 'private' },
  })
  assert.doesNotMatch(JSON.stringify(incomplete), /private/)
  assert.equal(incomplete.partial, true)
  assert.equal(gatewayHealth(undefined).partial, true)
  assert.equal(gatewayHealth(statusReport({ gateway_state: 'running' })).partial, true)
  assert.equal(gatewayHealth(statusReport({ gateway_running: false })).label, 'Stopped')
  assert.equal(statusReport({ gateway_running: true, platforms: { 'bad\nname': 'running' } }).partial, true)
  assert.equal(statusReport({ active_sessions: -1 }).active, undefined)
  assert.equal(allowsRead('favoriteStatus', {}), true)
  const remote = await favoriteStatus('jasper', '/not-a-local-path', async (req) => {
    assert.equal(req.profile, 'jasper')
    assert.equal(req.path, '/api/status')
    return { gateway_running: true, gateway_platforms: { print: 'ready' } }
  })
  assert.equal(gatewayHealth(remote).label, 'Connected')
  await assert.rejects(
    favoriteStatus('jasper', '/wrong-home', async () => {
      throw Error('Host offline')
    }),
    /Host offline/,
  )
})

test('G28 active chats and helpers outside the window merge by owner, preserve hierarchy, and recover from partial data', () => {
  const open = {
    ...emptyThread('jasper'),
    sid: 'same',
    running: true,
    helpers: helperEvent([], 'subagent.start', { subagent_id: 'one', goal: 'Read' }, now),
  }
  const running = row('same', { title: 'Book', running: true })
  const reads = [
    {
      profile: 'jasper',
      sessions: [
        running,
        running,
        row('other', { running: true }),
        row('cron_job', { source: 'cron', running: true }),
      ],
      helpers: [
        { subagent_id: 'one', owner_agent_session_id: 'same', goal: 'Proof' },
        { subagent_id: 'two', parent_id: 'one', goal: 'Check ink' },
        { subagent_id: 'gone', owner_agent_session_id: 'same', status: 'completed' },
        { subagent_id: 'hidden', owner_agent_session_id: 'cron_job' },
      ],
    },
    { profile: 'atlas', sessions: [running], helpers: [{ subagent_id: 'one', goal: 'Sort' }] },
  ]
  const result = activityRows(reads, [open, { ...open, profile: 'hidden' }])
  assert.equal(result.partial, false)
  assert.deepEqual(
    result.chats.map((c) => [c.profile, c.sid]),
    [
      ['jasper', 'same'],
      ['jasper', 'other'],
      ['atlas', 'same'],
    ],
  )
  assert.deepEqual(
    result.helpers.map((h) => h.owner),
    ['same', 'same', ''],
  )
  assert.equal(activityRows([{ profile: 'jasper' }], [open]).partial, true)
  assert.equal(activityRows([{ ...reads[0], more: true }], []).partial, true)
  assert.deepEqual(activityRows([{ profile: 'jasper', sessions: [], helpers: [] }], []), {
    partial: false,
    chats: [],
    helpers: [],
  })
})

test('wire favorites sync tolerates an empty-name tile without aborting the whole board', () => {
  const remote = {
    v: 1,
    at: 5,
    data: {
      pages: [{ id: 'main', name: 'Home' }],
      tiles: [
        { id: 'blank', name: '', kind: 'section' },
        { id: 'ok', name: 'Search', kind: 'search' },
      ],
    },
  }
  const out = reconcile('favorites', { tiles: [], pages: [] }, undefined, remote, 10)
  assert.equal((out.merged as { tiles: unknown[] }).tiles.length, 2)
  assert.deepEqual(readQuickBoard(out.merged).tiles.map((t) => t.id), ['ok'])
})
