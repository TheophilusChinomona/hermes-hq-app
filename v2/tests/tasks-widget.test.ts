import { macOnly } from './support/platform'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test, { type TestContext } from 'node:test'
import { closedTasks } from '../electron/closedTasks'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { TasksWidget, widgetWords, type TasksSource } from '../electron/tasksWidget'
import { appLink } from '../src/shared/appLinks'
import { normalizeTaskList, type HQTask, type TaskList } from '../src/shared/tasks'
import { widgetChoices, widgetViews, type WidgetWords } from '../src/shared/tasksWidget'
import { widgetKey } from '../src/shared/tileWidgets'

// The iPhone's own list and moment (TasksWidgetTests): Wednesday 2026-11-04, 09:41 in Chicago.
const now = Date.parse('2026-11-04T09:41:00-06:00')
const words: WidgetWords = {
  language: 'en',
  dates: 'en-US',
  timezone: 'America/Chicago',
  bots: [
    { id: 'default', name: 'Hermes' },
    { id: 'finance', name: 'Finance' },
    { id: 'research', name: 'Research' },
  ],
}
const sections = [
  { id: 'work', name: 'Work' },
  { id: 'home', name: 'Home' },
]
const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  rev: 3,
  title: id,
  who: 'me',
  status: 'open',
  updated_at: '2026-11-04T08:00:00-06:00',
  created_at: '2026-11-03T08:00:00-06:00',
  position: 0,
  ...extra,
})
const shared = { who: 'together', bot: 'default' }
const rows = [
  row('late', { due: '2026-11-01' }),
  row('cleaning', { due: '2026-11-04T18:00:00-06:00' }),
  row('apps', { due: '2026-11-04T17:00:00-06:00', section: 'work' }),
  row('dentist', { ...shared, status: 'ready', status_note: 'Number and a Dec 9 slot', due: '2026-11-04' }),
  row('passport', { ...shared, status: 'working', due: '2026-11-04' }),
  row('contract', {
    ...shared,
    status: 'ready',
    due: '2026-11-05T10:00:00-06:00',
    updated_at: '2026-11-04T09:00:00-06:00',
  }),
  row('venues', {
    who: 'bot',
    bot: 'research',
    status: 'needs_you',
    status_note: 'What’s the budget?',
    due: '2026-11-08',
    updated_at: '2026-11-04T09:30:00-06:00',
  }),
  row('invoices', {
    who: 'bot',
    bot: 'finance',
    status: 'working',
    status_note: '3 of 5 accounts',
    due: '2026-11-04',
  }),
  row('report', { who: 'bot', bot: 'finance', due: '2026-11-06' }),
  row('gift', { ...shared, due: '2026-11-12' }),
  row('porch'),
  row('desk', {
    section: 'home',
    steps: [
      { id: 'a', title: 'x', done: true },
      { id: 'b', title: 'y' },
    ],
  }),
  row('water', { status: 'done', due: '2026-11-04', done_at: '2026-11-04T08:10:00-06:00' }),
]
const list = (tasks: unknown[] = rows, extra = {}) =>
  normalizeTaskList({ rev: 1, tasks, sections, settings: { enabled: true, sort: 'smart' }, ...extra })
const view = (name: string, from = list(), at = now, spoken = words) =>
  widgetViews([{ view: name, name }], from, spoken, false, at)[0]
const first = (name: string, from = list(), at = now) => view(name, from, at).frames[0]
const ids = (frame: { sections: { rows: { id: string }[] }[] }) =>
  frame.sections.map((part) => part.rows.map((item) => item.id))

test('Today is the iPhone’s: its groups, order, words and counts', () => {
  const today = first('today')
  assert.deepEqual(
    today.sections.map((part) => part.title),
    ['Overdue', 'Today', 'Waiting on You', 'Next in Home'],
  )
  assert.deepEqual(ids(today), [
    ['late'],
    ['dentist', 'passport', 'apps', 'cleaning'],
    ['venues', 'contract'],
    ['desk'],
  ])
  assert.deepEqual(
    today.sections.map((part) => !!part.red),
    [true, false, false, false],
  )
  const by = Object.fromEntries(today.sections.flatMap((part) => part.rows).map((item) => [item.id, item]))
  assert.deepEqual([by.cleaning.when, by.cleaning.late], ['6:00 PM', undefined])
  assert.deepEqual([by.late.when, by.late.late], ['Nov 1', true])
  assert.deepEqual([by.dentist.note, by.dentist.tone], ['Hermes: Number and a Dec 9 slot', 'ready'])
  assert.deepEqual([by.venues.note, by.venues.tone], ['Research asks: What’s the budget?', 'needsYou'])
  assert.equal(by.contract.note, 'Hermes finished its part')
  assert.equal(by.desk.steps, '1/2')
  assert.deepEqual([today.count, today.waiting, today.empty], [7, 3, 'Nothing due today.'])
})
test('every other view, a stale task, goals and sorting follow the iPhone', () => {
  const upcoming = first('upcoming')
  assert.deepEqual(
    upcoming.sections.map((part) => [part.title, part.detail]),
    [
      ['Tomorrow', 'Thu, Nov 5'],
      ['Sun, Nov 8', undefined],
      ['Thu, Nov 12', undefined],
    ],
  )
  assert.deepEqual(ids(upcoming), [['contract'], ['venues'], ['gift']])
  assert.deepEqual(
    first('bots').sections.map((part) => part.title),
    ['Finance', 'Research'],
  )
  assert.deepEqual(ids(first('bots')), [['invoices', 'report'], ['venues']])
  assert.equal(first('bots').sections[0].rows[0].note, '3 of 5 accounts')
  assert.deepEqual(ids(first('list:work')), [['apps']])
  assert.deepEqual(
    [first('list:gone').count, first('list:home', list([])).empty],
    [0, 'No tasks in Home yet.'],
  )
  const old = row('old', {
    created_by: 'default',
    created_at: '2026-10-20T08:00:00-05:00',
    updated_at: '2026-10-20T08:00:00-05:00',
  })
  const inbox = first(
    'inbox',
    list([old, row('new', { created_at: '2026-11-04T08:00:00-06:00' }), row('porch')]),
  )
  assert.deepEqual(
    inbox.sections.map((part) => part.title),
    [undefined, 'Still Need These?'],
  )
  assert.deepEqual(ids(inbox), [['new', 'porch'], ['old']])
  assert.equal(inbox.sections[1].rows[0].note, 'Added by Hermes · Oct 20')
  // A Bot that thinks it is settled, a goal's colour, and a paused goal's task kept out of Next.
  const goals = [
    { id: 'g', rev: 1, title: 'Move', status: 'active', color: 'teal' },
    { id: 'p', rev: 1, title: 'Later', status: 'paused' },
  ]
  const next = first(
    'today',
    list(
      [
        row('a', {
          section: 'home',
          goal: 'g',
          offer: { kind: 'done', by: 'finance', text: 'Paid', kept: false },
        }),
        row('b', { section: 'home', goal: 'p' }),
      ],
      { goals },
    ),
  )
  assert.deepEqual(ids(next), [['a']])
  assert.deepEqual(
    [next.sections[0].rows[0].goal, next.sections[0].rows[0].note, next.count],
    ['teal', 'Finance: looks done · Paid', 0],
  )
  const many = ['one', 'two', 'three', 'four', 'five'].map((id, at) =>
    row(id, { section: 'home', position: at + 1, priority: at === 4 ? 1 : 0 }),
  )
  assert.deepEqual(
    [ids(first('today', list(many))), first('today', list(many)).sections[0].more],
    [[['one', 'two', 'three']], 2],
  )
  assert.deepEqual(ids(first('list:home', list(many, { settings: { sort: 'priority' } }))), [
    ['five', 'one', 'two', 'three', 'four'],
  ])
  assert.deepEqual(
    widgetChoices('0'.repeat(16), list(), 'en').map((choice) => choice.view),
    ['today', 'upcoming', 'inbox', 'list:work', 'list:home', 'bots'],
  )
  assert.deepEqual(
    widgetChoices('0'.repeat(16), list([row('porch')], { sections: [] }), 'zh-Hans').map(
      (choice) => choice.name,
    ),
    ['今天', '即将到来', '收件箱'],
  )
})
test('a Bot’s later check and a start day wait, then arrive by themselves', () => {
  const check = row('windmill', {
    who: 'bot',
    bot: 'default',
    status: 'ready',
    next_check: '2026-11-04T16:00:00Z',
  })
  assert.deepEqual([first('today', list([check])).count, first('bots', list([check])).waiting], [0, 0])
  const later = view('today', list([check]))
  assert.deepEqual(
    later.frames.map((frame) => [frame.at, frame.waiting]),
    [
      [now / 1000, 0],
      [Date.parse('2026-11-04T16:00:01Z') / 1000, 1],
    ],
  )
  const start = view('today', list([row('start', { ...shared, status: 'ready', starts: '2026-11-05' })]))
  assert.deepEqual(
    start.frames.map((frame) => [frame.at, frame.count]),
    [
      [now / 1000, 0],
      [Date.parse('2026-11-05T06:00:00Z') / 1000, 1],
    ],
  )
  const asked = first('today', list([row('ask', { ...shared, status: 'needs_you', starts: '2026-11-05' })]))
  assert.equal(asked.sections[0].title, 'Waiting on You')
  // At midnight what was due today is overdue, and tomorrow's contract is today's.
  const frames = view('today').frames,
    midnight = frames.find((frame) => frame.at === Date.parse('2026-11-05T06:00:01Z') / 1000)!
  assert.ok(midnight.sections[0].rows.some((item) => item.id === 'cleaning' && item.when === 'Yesterday'))
  assert.ok(midnight.sections[1].rows.some((item) => item.id === 'contract'))
  assert.ok(frames.length <= 24 && frames.every((frame) => frame.at <= (now + 48 * 3_600_000) / 1000))
  assert.equal(
    view('today', list(), now, { ...words, language: 'zh-Hant', dates: 'zh-TW' }).frames[0].sections[0].title,
    '已逾期',
  )
})
test('a long list is written quickly, and rows are capped with the rest counted', () => {
  const many = Array.from({ length: 700 }, (_, at) =>
    row('t' + at, {
      due: at % 3 ? '2026-11-0' + ((at % 7) + 1) + 'T1' + (at % 10) + ':00:00-06:00' : undefined,
      section: at % 2 ? 'work' : 'home',
      status: at > 300 ? 'done' : 'open',
    }),
  )
  const started = performance.now()
  const views = widgetViews(widgetChoices('0'.repeat(16), list(many), 'en'), list(many), words, false, now)
  assert.ok(performance.now() - started < 3000)
  const frame = views[0].frames[0]
  assert.equal(frame.sections.flatMap((part) => part.rows).length, 16)
  assert.ok(frame.sections.reduce((sum, part) => sum + part.rows.length + part.more, 0) >= frame.count)
  const pending = list([row('local:1'), row('b')])
  pending.tasks[1].queued = true
  assert.deepEqual(
    first('inbox', pending).sections[0].rows.map((item) => item.fixed),
    [true, true],
  )
})

async function fixture(
  t: TestContext,
  tasks: unknown[] = [
    row('t_1', { due: '2026-11-01' }),
    row('t_2', { due: '2026-11-04', repeat: 'daily', rev: 7 }),
  ],
) {
  const root = await mkdtemp(join(tmpdir(), 'hq-tasks-widget-')),
    folder = join(root, 'widgets')
  const state = {
    list: list(tasks),
    reloads: 0,
    sent: [] as [string, number][],
    problems: [] as string[],
    placed: true as boolean | undefined,
    here: true,
    writable: true,
    fail: undefined as Error | undefined,
    offline: undefined as Error | undefined,
    known: true,
    landed: false,
  }
  const widget = new TasksWidget({
    folder,
    now: () => now,
    hold: 0,
    reload: async () => {
      state.reloads++
    },
    placed: async () => state.placed,
    known: () => state.known,
  })
  t.after(async () => {
    widget.stop()
    await rm(root, { recursive: true, force: true })
  })
  const finish = (task: HQTask) => {
    state.list = {
      ...state.list,
      tasks: state.list.tasks.map((item) =>
        item.id !== task.id
          ? item
          : item.repeat
            ? { ...item, rev: item.rev + 1, due: '2026-11-05' }
            : { ...item, rev: item.rev + 1, status: 'done' },
      ),
    }
  }
  const source: TasksSource = {
    current: () => state.here,
    writable: () => state.writable,
    read: async () => {
      if (state.offline) throw state.offline
      return state.list
    },
    finish: async (task) => {
      state.sent.push([task.id, task.rev])
      if (state.landed) finish(task)
      if (state.fail) throw state.fail
      finish(task)
      return task
    },
    problem: (detail) => state.problems.push(detail),
  }
  const key = widgetKey('studio')
  const refresh = () => widget.refresh('studio', 'Studio', words, source)
  const want = () => writeFile(join(folder, 'tasks', 'wanted.json'), JSON.stringify({ at: now / 1000 - 600 }))
  const tick = (task: string, rev: number, extra = {}) =>
    writeFile(
      join(folder, 'ticks', `${key}.${task}.${rev}.json`),
      JSON.stringify({ at: now / 1000, ...extra }),
    )
  const ticks = () => readdir(join(folder, 'ticks'))
  const views = async () =>
    (await readdir(join(folder, 'tasks'))).filter((name) => name !== 'wanted.json').sort()
  const index = async () => JSON.parse(await readFile(join(folder, 'tasks.json'), 'utf8'))
  const today = async () =>
    (
      JSON.parse(await readFile(join(folder, 'tasks', key + '.' + widgetKey('today') + '.json'), 'utf8'))
        .frames[0].sections as { rows: { id: string }[] }[]
    ).flatMap((part) => part.rows.map((item) => item.id))
  return { root, folder, widget, state, source, key, refresh, want, tick, ticks, views, index, today }
}

test('no task is written until a widget is placed, and none stays after it is gone or Tasks is off', macOnly, async (t) => {
  const { state, refresh, want, views, index, today, folder } = await fixture(t)
  await refresh()
  assert.deepEqual(await views(), [])
  assert.deepEqual(
    (await index()).accounts[0].views.map((row: { name: string }) => row.name),
    ['Today', 'Upcoming', 'Inbox', 'Work', 'Home'],
  )
  assert.equal(JSON.stringify(await index()).includes('t_1'), false)
  await want()
  await refresh()
  assert.deepEqual([(await views()).length, await today()], [5, ['t_1', 't_2']])
  assert.equal((await stat(join(folder, 'tasks', (await views())[0]))).mode & 0o777, 0o600)
  assert.equal((await stat(join(folder, 'tasks'))).mode & 0o777, 0o700)
  const before = state.reloads
  await refresh()
  assert.equal(state.reloads, before, 'the same list writes and reloads nothing')
  state.offline = new GatewayHttpError(0)
  await refresh()
  assert.equal((await views()).length, 5, 'offline keeps the last list')
  state.offline = undefined
  state.placed = false
  await refresh()
  assert.deepEqual(await views(), [])
  state.placed = true
  await refresh()
  state.list = { ...state.list, enabled: false }
  await refresh()
  assert.deepEqual([(await index()).accounts[0].state, await views()], ['off', []])
  state.offline = new GatewayHttpError(404)
  await refresh()
  assert.equal((await index()).accounts[0].state, 'needsAddOn')
})
test('a tick is saved once, a refused one comes back with its reason, and one made offline waits', async (t) => {
  const { state, refresh, want, tick, ticks, today } = await fixture(t)
  await refresh()
  await want()
  await refresh()
  await tick('t_1', 3)
  state.fail = new GatewayHttpError(0)
  await refresh()
  assert.deepEqual([(await ticks()).length, state.problems], [1, []])
  state.fail = undefined
  await refresh()
  await refresh()
  assert.deepEqual(
    [state.sent, await ticks(), await today()],
    [
      [
        ['t_1', 3],
        ['t_1', 3],
      ],
      [],
      ['t_2'],
    ],
  )
  await tick('t_2', 7)
  state.fail = Error('This task changed in HQ. Review the latest version before saving.')
  await refresh()
  assert.deepEqual([await ticks(), await today(), state.problems.length], [[], ['t_2'], 1])
  state.fail = undefined
  state.writable = false
  await tick('t_2', 7)
  await refresh()
  assert.deepEqual([await ticks(), state.sent.length, state.problems.length], [[], 3, 2])
})
test('a repeating task is never finished twice, even when the answer or HQ was lost', async (t) => {
  const { state, refresh, want, tick, ticks, folder } = await fixture(t)
  await refresh()
  await want()
  await refresh()
  // It arrived, but the answer didn't.
  await tick('t_2', 7)
  state.landed = true
  state.fail = new GatewayHttpError(0)
  await refresh()
  assert.deepEqual([state.list.tasks[1].rev, (await ticks()).length], [8, 1])
  assert.equal(JSON.parse(await readFile(join(folder, 'ticks', (await ticks())[0]), 'utf8')).sent, 7)
  state.fail = undefined
  await refresh()
  assert.deepEqual([state.sent, await ticks()], [[['t_2', 7]], []])
  // The same day ticked on two widgets, and an older day.
  await tick('t_2', 7)
  await refresh()
  assert.equal(state.sent.length, 1)
  // One that isn't repeating and was opened again after it was sent stays open.
  await tick('t_1', 3, { sent: 3 })
  state.list.tasks[0].rev = 5
  await refresh()
  assert.deepEqual([state.sent.length, state.list.tasks[0].status, await ticks()], [1, 'open', []])
  // Edited elsewhere before HQ saw the tick: still ticked, on the new revision, and only once for two widgets.
  await tick('t_1', 3)
  await tick('t_1', 5)
  await refresh()
  assert.deepEqual([state.sent.at(-1), state.sent.length], [['t_1', 5], 2])
})
test('a repeating task edited before HQ saw its tick is still finished, and one whose day moved is not', async (t) => {
  const { state, refresh, want, tick, ticks } = await fixture(t)
  await refresh()
  await want()
  await refresh()
  state.list.tasks[1].rev = 9
  await tick('t_2', 7, { due: '2026-11-04' })
  await refresh()
  assert.deepEqual([state.sent, await ticks()], [[['t_2', 9]], []])
  await tick('t_2', 7, { due: '2026-11-04' })
  await refresh()
  assert.deepEqual([state.sent.length, await ticks()], [1, []])
  // Counted from its completion, the same day may be a new one.
  Object.assign(state.list.tasks[1], { repeat: 'after:1:weeks', rev: 20 })
  await tick('t_2', 11, { due: '2026-11-05' })
  await refresh()
  assert.deepEqual([state.sent.length, state.problems.length, await ticks()], [1, 1, []])
})
test('an offline list, an edit waiting to sync and a lost race keep the tick', async (t) => {
  const { state, refresh, want, tick, ticks } = await fixture(t)
  await refresh()
  await want()
  await refresh()
  await tick('t_1', 3)
  state.list = { ...state.list, offline: true }
  await refresh()
  state.list = {
    ...state.list,
    offline: false,
    tasks: state.list.tasks.map((task) => ({ ...task, queued: true })),
  }
  await refresh()
  assert.deepEqual([state.sent, (await ticks()).length, state.problems], [[], 1, []])
  state.list = { ...state.list, tasks: state.list.tasks.map((task) => ({ ...task, queued: undefined })) }
  state.fail = Error('This task or goal changed in HQ. Refresh and review it before saving.')
  await refresh()
  state.fail = undefined
  state.list.tasks[0].rev = 4
  await refresh()
  assert.deepEqual(
    [state.sent, await ticks(), state.problems],
    [
      [
        ['t_1', 3],
        ['t_1', 4],
      ],
      [],
      [],
    ],
  )
})
test('with the last widget gone, a closed gateway’s tasks and half-written files go too', async (t) => {
  const { root, folder, state, refresh, want, views, tick } = await fixture(t)
  await refresh()
  await want()
  await refresh()
  await writeFile(join(folder, 'tasks', 'x.json.00000000-0000-4000-8000-000000000000'), 'Secret')
  assert.ok(root && (await views()).length > 5)
  state.here = false
  state.placed = false
  const next = new TasksWidget({
    folder,
    now: () => now,
    reload: async () => {},
    placed: async () => state.placed,
  })
  t.after(() => next.stop())
  await next.start()
  await want()
  for (let at = 0; at < 100 && (await views()).length; at++) await new Promise((done) => setTimeout(done, 50))
  assert.deepEqual(await views(), [])
  await tick('t_1', 3)
  assert.equal(state.sent.length, 0)
})
test('a tick made on the desktop is followed at once, and junk in the folder is ignored', async (t) => {
  const { state, widget, refresh, want, tick, ticks, folder } = await fixture(t)
  await refresh()
  await want()
  await refresh()
  await widget.start()
  await writeFile(join(folder, 'ticks', 'junk.json'), '{')
  await writeFile(join(folder, 'ticks', '0000000000000000.t_1.3.json'), '{}')
  await tick('t_1', 3)
  for (let at = 0; at < 100 && (await ticks()).length > 2; at++)
    await new Promise((done) => setTimeout(done, 50))
  assert.deepEqual([state.sent, (await ticks()).length], [[['t_1', 3]], 2])
})
test('a removed gateway, or one signed in as someone else, leaves nothing', async (t) => {
  const { widget, state, source, refresh, want, tick, ticks, views, index } = await fixture(t)
  await refresh()
  await want()
  await refresh()
  await tick('t_1', 3)
  state.here = false
  await widget.forget('studio')
  assert.deepEqual([await ticks(), await views(), await index()], [[], [], { version: 1, accounts: [] }])
  state.here = true
  await refresh()
  assert.equal((await views()).length, 5)
  state.known = false
  await widget.refresh('studio', 'Studio', words, source)
  assert.deepEqual([(await index()).accounts, await views()], [[], []])
})
test('a gateway whose window is closed reads its list and finishes a task through its own sign-in', async () => {
  const seen: [string, string, unknown][] = []
  let rev = 1
  const tasks = [row('t_1', { rev: 1 })]
  const source = closedTasks(
    async (path, init) => {
      const method = String(init?.method)
      seen.push([method, String(path), init?.body && JSON.parse(String(init.body))])
      if (method === 'GET') return Response.json({ rev, tasks, sections, settings: { enabled: true } })
      rev++
      Object.assign(tasks[0], { status: 'done', rev: 2 })
      return Response.json(tasks[0])
    },
    () => true,
    () => true,
  )
  const before: TaskList = await source.read()
  const done = await source.finish(before.tasks[0], 'America/Chicago')
  assert.equal(done.status, 'done')
  assert.deepEqual(seen[1], [
    'PATCH',
    '/api/plugins/hermes-hq-push/tasks/t_1?profile=default',
    { rev: 1, status: 'done' },
  ])
})
test('a window’s words are checked, and links open their task on its own gateway', () => {
  assert.deepEqual(
    widgetWords({
      language: 'xx',
      dates: '../x',
      timezone: 'Nowhere',
      bots: [{ id: 'otto', name: 'Otto\n' }, { id: 1 }, null],
    }),
    {
      language: 'en',
      dates: '',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      bots: [{ id: 'otto', name: 'Otto' }],
    },
  )
  const account = widgetKey('studio')
  assert.deepEqual(appLink('hermes://widget/task?id=t_42&account=' + account), {
    to: 'task',
    id: 't_42',
    account,
  })
  assert.deepEqual(appLink('hermes://widget/tasks?account=' + account), {
    to: 'page',
    page: 'tasks',
    account,
  })
  assert.deepEqual(appLink('hermes://widget/new-task?account=' + account), { to: 'newTask', account })
  assert.deepEqual(appLink('hermes://widget/new-task'), { to: 'newTask' })
  assert.equal(appLink('hermes://widget/task?id=..&account=' + account)?.to, 'page')
  // As on the iPhone, a link without both of its ids only opens HQ.
  for (const bad of ['task?id=t%2F..&account=' + account, 'task?id=t_42'])
    assert.equal(appLink('hermes://widget/' + bad)?.to, 'app')
})
test(
  'the widget reads what HQ wrote, ticks once, and fits every size',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { root, folder, key, refresh, want, ticks, state } = await fixture(t)
    await refresh()
    await want()
    await refresh()
    const run = promisify(execFile),
      program = join(root, 'TasksWidgetTest')
    await run('/usr/bin/xcrun', [
      'swiftc',
      '-parse-as-library',
      '-module-name',
      'TasksWidgetTest',
      '-target',
      (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx14.0',
      ...['WidgetStore', 'TasksStore', 'TileWidget', 'TasksWidget'].map(
        (name) => `electron/widgets/${name}.swift`,
      ),
      'tests/tasks-widget-native.swift',
      '-o',
      program,
    ])
    const { stdout } = await run(program, [folder, key, key + '.' + widgetKey('inbox'), String(now / 1000)])
    assert.match(stdout, /Verified the Tasks widget/)
    // HQ finishes what the widget ticked: the task once, and only the day that is on the list.
    assert.equal((await ticks()).length, 3)
    await refresh()
    assert.deepEqual(
      [state.sent.sort(), await ticks()],
      [
        [
          ['t_1', 3],
          ['t_2', 7],
        ],
        [],
      ],
    )
  },
)
