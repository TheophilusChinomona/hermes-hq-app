import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import type { HttpRequest } from '../electron/gatewayHttp'
import { localGoalPage } from '../electron/goalPage'
import { remoteTasks } from '../electron/remoteTasks'
import { taskChange } from '../electron/taskChanges'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { requestText } from '../src/shared/conversationText'
import { browserActivity } from '../src/shared/browserActivity'
import {
  goalNextTask,
  goalOffer,
  goalStall,
  leadDone,
  markTold,
  planToTell,
  sourceWords,
} from '../src/shared/goalCare'
import {
  planTakenRequest,
  quietText,
  smallerStepRequest,
  smallerStepWords,
  updateRequest,
} from '../src/shared/goalChat'
import { checkPageRequest } from '../src/shared/pageAsk'
import { linkPaths, readable } from '../src/shared/readable'
import type { GoalAnswer, TaskChange } from '../src/shared/taskActions'
import { statusChange } from '../src/shared/taskEdits'
import { taskCalendar } from '../src/shared/taskSchedule'
import { normalizeTaskList, serializeTaskFields, type TaskStatus } from '../src/shared/tasks'

const now = Date.parse('2026-05-20T12:00:00Z')
const dates = taskCalendar('en-US', 'UTC', new Date(now))
const ago = (days: number) => new Date(now - days * 864e5).toISOString()
const listOf = (goal: object = {}, tasks: object[] = [], more: object = {}) =>
  normalizeTaskList({
    rev: 9,
    goal_bots: true,
    settings: {},
    goals: [{ id: 'g', rev: 3, title: 'Learn three songs', status: 'active', created_at: ago(40), ...goal }],
    tasks: tasks.map((t, i) => ({
      id: 't' + i,
      rev: 1,
      title: 'Lesson ' + i,
      goal: 'g',
      position: i + 1,
      created_at: ago(30),
      ...t,
    })),
    ...more,
  })
const known = (id: string) => ['default', 'ivy', 'otto'].includes(id)

test('a goal is stalled after 14 full days with open tasks and no sign of life', () => {
  const stall = (goal: object, tasks: object[], kept?: number) => {
    const list = listOf(goal, tasks)
    return goalStall(list.goals![0], list.tasks, dates, now, kept)
  }
  const open = [{ status: 'done', done_at: ago(16) }, {}]
  assert.deepEqual(
    [stall({}, open)?.days, stall({}, open)?.task.id, stall({}, open)?.since],
    [16, 't1', ago(30)],
  )
  assert.equal(stall({}, [{ status: 'done', done_at: ago(13.9) }, {}]), undefined)
  assert.equal(stall({}, [{ status: 'done', done_at: ago(40) }]), undefined)
  assert.equal(stall({ status: 'paused' }, open), undefined)
  for (const life of [
    { kept_at: ago(3) },
    { status_at: ago(3) },
    { measure: { start: 0, now: 1, target: 9, at: ago(3) } },
    { milestones: [{ id: 'm', title: 'M', done: true, done_at: ago(3) }] },
  ])
    assert.equal(stall(life, open), undefined)
  assert.equal(stall({}, open, now - 864e5), undefined)
  // The milestone the goal is on comes first.
  const list = listOf(
    {
      milestones: [
        { id: 'a', title: 'A', done: true },
        { id: 'b', title: 'B' },
      ],
    },
    [{}, { milestone: 'b' }],
  )
  assert.equal(goalNextTask(list.goals![0], list.tasks)?.id, 't1')
})

test('finished work is offered once, and Not Yet holds until something under it changes', () => {
  const milestones = [
    { id: 'a', title: 'Warm up', done: false },
    { id: 'b', title: 'First song', done: true },
  ]
  const list = listOf({ milestones }, [
    { milestone: 'a', status: 'done' },
    { milestone: 'a', status: 'done' },
  ])
  const [goal] = list.goals!
  const offer = goalOffer(goal, list.tasks)!
  assert.deepEqual(offer, {
    key: 'milestone:a',
    signature: 't0=1,t1=1',
    milestone: { id: 'a', title: 'Warm up' },
  })
  assert.equal(goalOffer(goal, list.tasks, { [offer.key]: offer.signature }), undefined)
  const more = [...list.tasks, { ...list.tasks[0], id: 't2', position: 3 }]
  assert.equal(goalOffer(goal, more, { [offer.key]: offer.signature })?.signature, 't0=1,t1=1,t2=1')
  assert.equal(goalOffer(goal, [{ ...list.tasks[0], status: 'open' }]), undefined)
  assert.equal(goalOffer({ ...goal, status: 'paused' }, list.tasks), undefined)
  const all = { ...goal, milestones: goal.milestones.map((m) => ({ ...m, done: true })) }
  assert.deepEqual(goalOffer(all, []), { key: 'goal:g', signature: 'a=1,b=1' })
  assert.equal(goalOffer({ ...goal, milestones: [] }, list.tasks), undefined)

  const lead = (goal: object) => leadDone(listOf({ milestones, ...goal }).goals![0])
  const said = { kind: 'done', what: 'a', by: 'ivy', text: 'both lessons are ticked' }
  assert.equal(lead({ offer: said })?.milestone?.title, 'Warm up')
  assert.equal(lead({ offer: { ...said, what: 'goal' } })?.milestone, undefined)
  for (const goal of [
    { offer: { ...said, kept: true } },
    { offer: { ...said, what: 'b' } },
    { offer: said, status: 'paused' },
    {},
  ])
    assert.equal(lead(goal), undefined)
})

test('the lead is asked in the iPhone’s own words, and the smaller step keeps a short bubble', () => {
  const goal = { id: 'goal1', title: 'Draw every day' }
  assert.equal(
    updateRequest(goal),
    'Please look at where “Draw every day” stands now, check its number if you read it, and update where it stands and its Goal Page (goals_update with stands and page). (Goal id goal1)',
  )
  assert.equal(
    planTakenRequest(goal, { milestones: 3, tasks: 4 }),
    'I took your plan for “Draw every day”: 3 milestones and 4 tasks are on it now. Start your own tasks under it now, then tell me where it stands in one line (goals_update with stands). (Goal id goal1)',
  )
  assert(planTakenRequest(goal, { milestones: 0, tasks: 1 }).includes(': 1 task is on it now.'))
  assert(
    planTakenRequest(goal, { milestones: 0, tasks: 0 }).includes(': nothing new is on it, only its set-up.'),
  )
  const smaller = smallerStepRequest(goal, { days: 16, task: { title: 'Finish lesson 2' } })
  assert.equal(
    smaller,
    'Nothing has moved on “Draw every day” in 16 days. The next task, “Finish lesson 2”, hasn\'t been done. Offer me one smaller first step I can do today (goals_offer, kind "tasks"), and ask nothing else. (Goal id goal1)',
  )
  assert.equal(requestText(smaller), smallerStepWords)
  assert.equal(requestText('Nothing has moved on “x” lately'), 'Nothing has moved on “x” lately')
  // A title's invisible marks would stop a quiet request, so they go. Plain titles stay as they are.
  const marked = updateRequest({
    id: 'g',
    title: 'Zero\u200bwidth 🏴\u{e0067}\u{e0062}\u{e007f} see @file:notes',
  })
  const plain = quietText(marked)
  assert(plain.includes('“Zerowidth 🏴 see file:notes”'))
  assert.deepEqual(checkPageRequest(plain, { request: plain, hidden: true }), {
    request: plain,
    hidden: true,
  })
  assert.equal(quietText(updateRequest(goal)), updateRequest(goal))
  // Both quiet requests pass the main process's check for a turn with no bubble, at their longest.
  const long = { id: 'f'.repeat(32), title: 'x'.repeat(200) }
  for (const text of [updateRequest(long), planTakenRequest(long, { milestones: 30, tasks: 20 })])
    assert.deepEqual(checkPageRequest(text, { request: text, hidden: true }), { request: text, hidden: true })
})

test('a plan taken here is told to its lead once', () => {
  const offer = {
    id: 'o1',
    kind: 'plan',
    state: 'accepted',
    bot: 'ivy',
    goal: 'g',
    added: ['a', 'b'],
    made_milestones: ['m'],
  }
  const news = (change: object = {}, goal: object = {}, told = {}, more: object = {}) =>
    planToTell(
      listOf({ lead: 'ivy', ...goal }, [], { offers: [{ ...offer, ...change }], ...more }),
      'o1',
      told,
    )
  assert.deepEqual(news()?.offer.made, { tasks: 2, milestones: 1 })
  assert.equal(news()?.goal.id, 'g')
  assert.equal(news({}, {}, { o1: now }), undefined)
  for (const change of [{ state: 'new' }, { kind: 'tasks' }, { goal: 'gone' }, { id: 'o2' }])
    assert.equal(news(change), undefined)
  for (const goal of [{ lead: null }, { status: 'paused' }]) assert.equal(news({}, goal), undefined)
  assert.equal(news({}, {}, {}, { goal_bots: false }), undefined)
  const old = Object.fromEntries(Array.from({ length: 220 }, (_, i) => ['p' + i, now - i * 1000]))
  const told = markTold({ ...old, ancient: now - 31 * 864e5 }, 'o1', now)
  assert.equal(Object.keys(told).length, 200)
  assert(told.o1 && !told.ancient && !told.p219)
})

test('a goal keeps its color and who reads its number, and the reader’s words say when it looked', () => {
  const measure = {
    start: 0,
    target: 1000,
    now: 340,
    unit: 'testers',
    source: { bot: 'ivy', what: 'TestFlight' },
    at: ago(9),
    checked_at: ago(0),
  }
  const [goal] = listOf({ color: 'pink', measure }).goals!
  assert.equal(goal.color, 'pink')
  assert.equal(listOf({ color: 'mauve' }).goals![0].color, '')
  const words = (more: object = {}) =>
    sourceWords({ ...goal.measure!, ...more }, dates, (id) => (id === 'ivy' ? 'Ivy' : id))
  assert.equal(words().replace(/\s/g, ' '), 'TestFlight · 12:00 PM')
  assert.equal(words({ checked_at: '' }), 'TestFlight · May 11')
  assert.equal(words({ source: { bot: 'ivy', what: ' ' }, checked_at: '', at: '' }), 'Ivy')
  assert.equal(words({ source: 'you' }), '')

  const save = (fields: object) =>
    taskChange({ kind: 'goal', fields: { ...goal, ...fields } } as TaskChange, known) as Extract<
      TaskChange,
      { kind: 'goal' }
    >
  assert.equal(save({}).fields.color, 'pink')
  assert.equal('color' in save({ color: '' }).fields, false)
  assert.throws(() => save({ color: 'mauve' }), /color/)
  assert.deepEqual(save({}).fields.measure, {
    start: 0,
    target: 1000,
    now: 340,
    unit: 'testers',
    source: { bot: 'ivy', what: 'TestFlight' },
  })
  // A number that did not change is left out, and null still removes it.
  const { measure: __, ...rest } = goal
  const saved = taskChange({ kind: 'goal', fields: rest } as TaskChange, known) as Extract<
    TaskChange,
    { kind: 'goal' }
  >
  assert.equal('measure' in saved.fields, false)
  assert.equal(save({ measure: null }).fields.measure, null)
  const { source: _, ...plain } = goal.measure!
  assert.equal('source' in save({ measure: plain }).fields.measure!, false)
  for (const source of [
    { bot: 'ghost', what: '' },
    { bot: 'ivy', what: 'x'.repeat(81) },
    { bot: 'ivy' },
    'me',
    null,
  ])
    assert.throws(() => save({ measure: { ...plain, source } }))
})

test('a quick answer writes one thing on a goal and nothing else', async () => {
  const calls: HttpRequest[] = []
  const { ops } = remoteTasks(
    async (request) => {
      calls.push(request)
      if (request.method === 'PATCH' && (request.body as { rev: number }).rev !== 3)
        throw new GatewayHttpError(409)
      return { enabled: true, rev: 1, tasks: [], goals: [{ id: 'g', rev: 3, title: 'G' }] }
    },
    { known },
    () => 'one',
  )
  const answer = (fields: unknown, rev = 3) =>
    ops.taskChange({
      profile: 'default',
      change: { kind: 'goalAnswer', task: { id: 'g', rev }, fields: fields as GoalAnswer },
    })
  const milestones = [{ id: 'm', title: 'M', due: null, done: true }]
  for (const fields of [
    { status: 'paused' },
    { status: 'achieved' },
    { keep: true },
    { offer_answer: 'keep' },
    { offer_answer: 'done' },
    { milestones },
  ]) {
    calls.length = 0
    await answer(fields)
    assert.deepEqual(
      [calls[0].method, calls[0].path, calls[0].body],
      ['PATCH', '/api/plugins/hermes-hq-push/goals/g', { rev: 3, ...fields }],
    )
  }
  calls.length = 0
  for (const bad of [
    { status: 'gone' },
    { keep: false },
    { offer_answer: 'yes' },
    { title: 'x' },
    {},
    { keep: true, status: 'paused' },
    { milestones: [{ id: 'm', title: '' }] },
  ])
    await assert.rejects(answer(bad))
  assert.equal(calls.length, 0)
  await assert.rejects(answer({ keep: true }, 2), /changed in HQ/)
})

test('every task status can be set, and nothing else is one', () => {
  for (const status of ['open', 'working', 'ready', 'needs_you', 'done'])
    assert.deepEqual(serializeTaskFields({ status }), { status })
  assert.throws(() => serializeTaskFields({ status: 'later' }), /status/)
})

test('done, and coming back from it, are the circle’s own click, and the rest are plain changes', () => {
  const change = (from: TaskStatus, to: TaskStatus) => statusChange({ status: from }, to)
  assert.deepEqual(
    [
      change('open', 'working'),
      change('ready', 'needs_you'),
      change('done', 'working'),
      change('needs_you', 'open'),
    ],
    [{ status: 'working' }, { status: 'needs_you' }, { status: 'working' }, { status: 'open' }],
  )
  assert.deepEqual(
    [change('working', 'done'), change('done', 'open'), change('ready', 'ready')],
    ['toggle', 'toggle', undefined],
  )
})

test('notes read as lines, and a path in them opens its file', () => {
  const long =
    'Elm & Oak: 4 Example Road, open until nine and quiet on weekdays. Copper Kettle: 12 Sample Lane, closed on Mondays, with a patio. Ask J. Wren first.'
  assert.equal(
    readable(long),
    '- **Elm & Oak:** 4 Example Road, open until nine and quiet on weekdays.\n- **Copper Kettle:** 12 Sample Lane, closed on Mondays, with a patio. Ask J. Wren first.',
  )
  assert.equal(readable('Two sizes: small; large; extra.'), 'Two sizes: small; large; extra.')
  assert.equal(readable('A line\n' + long), 'A line\n' + long)
  const items =
    'The review flagged a few parts that need another look before printing: the cover stock and its grain; the colour of the thread; the final page count.'
  assert(
    readable(items).endsWith(
      ':\n- the cover stock and its grain\n- the colour of the thread\n- the final page count',
    ),
  )
  assert.equal(
    linkPaths('See /Users/me/notes/brief.md, and ~/plans/a(1).md.'),
    'See [brief.md](/Users/me/notes/brief.md), and ~/plans/a(1).md.',
  )
  for (const text of [
    '`/Users/me/a.md`',
    '[a](/Users/me/a.md)',
    'and/or yes/no.',
    'https://example.com/Users/me/a.md',
    '/Users/me/folder',
  ])
    assert.equal(linkPaths(text), text)
})

test('the browser’s question reaches the task, on one line', () => {
  const row = {
    id: 'a'.repeat(24),
    profile: 'ivy',
    session_id: 'chat',
    control: 'bot',
    ask: ' Sign in\n please ',
  }
  const read = (ask: string) =>
    browserActivity({ schema: 'dispatch-browser.list.v3', browsers: [{ ...row, ask }] })![0]
  assert.equal(read(row.ask).ask, 'Sign in please')
  assert.equal('ask' in read(''), false)
})

test('this Mac shows the drawn goal page, and falls back to its words', async () => {
  const words = { summary: 'Going well', next: '', blocks: [] }
  let scope: string | undefined = 'one'
  let fail = false,
    switching = false
  const asked: HttpRequest[] = []
  const read = localGoalPage(
    async () => words,
    async (request, limit) => {
      asked.push(request)
      assert.equal(limit, 2 * 1024 * 1024)
      if (switching) scope = 'two'
      if (fail) throw new GatewayHttpError(404)
      return Buffer.from('<h1>Page</h1>')
    },
    known,
    () => scope,
  )
  const request = { profile: 'default', id: 'goal:g/1', names: { ivy: 'Ivy', ghost: 'Ghost' } }
  assert.deepEqual(await read(request), { ...words, html: '<h1>Page</h1>' })
  assert.deepEqual(
    [asked[0].path, asked[0].query],
    ['/api/plugins/hermes-hq-push/goals/g%2F1/page', { names: '{"ivy":"Ivy"}' }],
  )
  assert.deepEqual(await read({ ...request, id: 'task' }), words)
  assert.equal(asked.length, 1)
  fail = true
  assert.deepEqual(await read(request), words)
  switching = true
  await assert.rejects(read(request), /connection changed/)
})

// A small stand-in for the add-on's Store. It keeps only what a quick answer touches.
const addon = `
import sqlite3
EDIT_KEYS = ()
class TaskError(Exception):
    status_code = 400
class Store:
    def __init__(self, path):
        self.path = path
        self.goal = {"id": "g", "rev": 3, "title": "G", "status": "active"}
    def _write_db(self):
        db = sqlite3.connect(self.path)
        db.execute("create table if not exists meta(key,value)")
        db.commit()
        db.execute("begin immediate")
        return db
    def update_route(self, *_): pass
    def goals_on(self): return True
    def get_settings(self): return {}
    def get_goal(self, id): return self.goal if id == "g" else None
    def update_goal(self, id, rev, fields):
        with self._write_db():
            self.goal = {**self.goal, "rev": rev + 1, "sent": fields}
        return self.goal
    def list_response(self, since):
        return {"rev": 5, "tasks": [], "goals": [self.goal]}
`
const python = `
import json, os, runpy, sys, tempfile
from pathlib import Path
m = runpy.run_path('electron/agent.py')
os.environ.pop('HERMES_HQ_PUSH_DATA_DIR', None); os.environ.pop('DISPATCH_PUSH_DATA_DIR', None)
with tempfile.TemporaryDirectory(**({'ignore_cleanup_errors': True} if os.name == 'nt' else {})) as root:
    home = Path(root).resolve(); plugin = home / 'plugins' / 'hermes-hq-push'; plugin.mkdir(parents=True)
    (plugin / 'tasks.py').write_text(sys.argv[1])
    change = {'kind': 'goalAnswer', 'task': {'id': 'g', 'rev': 3}, 'fields': {'keep': True}}
    print(json.dumps(m['shared_tasks']({'profile': 'default', 'change': change}, home, 'taskChange')))
`
test('on this Mac a quick answer goes to the add-on as it is', () => {
  const list = JSON.parse(execFileSync('python3', ['-c', python, addon], { encoding: 'utf8' }))
  assert.deepEqual([list.goals[0].rev, list.goals[0].sent], [4, { keep: true }])
})
