import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
import { taskIdeas } from '../electron/taskIdeas'
import { lookedWords } from '../src/shared/ideasLook'
import { allowsRead } from '../src/shared/readOnly'
import { isStale, taskCounts, taskDates, taskGroups } from '../src/shared/taskViews'
import { normalizeTask, normalizeTaskList } from '../src/shared/tasks'

const now = new Date('2026-05-20T12:00:00Z')
const dates = taskDates('en-US', 'UTC', now)

test('ideas can be looked for, dated and brought back through the routes the iPhone uses', async () => {
  const calls: HttpRequest[] = []
  let scope: string | undefined = 'one',
    writable = true,
    wrote = 0,
    answer: unknown = {}
  const http: GatewayHttp = async (request) => {
    calls.push(request)
    if (answer instanceof Error) throw answer
    return answer as Record<string, unknown>
  }
  const ideas = taskIdeas(
    http,
    (write) => (write && !writable ? undefined : scope),
    () => {
      wrote++
    },
  )
  answer = { on: true, at: '07:15', ran_at: '2026-05-20T09:00:00Z', looking: true, note: 'private' }
  assert.deepEqual(await ideas.taskIdeas(), {
    on: true,
    at: '07:15',
    ranAt: '2026-05-20T09:00:00Z',
    looking: true,
  })
  answer = { on: 'yes', at: '25:99', ran_at: 'soon' }
  assert.deepEqual(await ideas.taskIdeas(), { on: false, at: '07:30', ranAt: '', looking: false })
  assert.equal(wrote, 0)
  answer = { started: false }
  assert.deepEqual(await ideas.taskIdeasLook(), { started: false })
  answer = {}
  await ideas.taskIdeaRestore({ id: 'i 1' })
  assert.deepEqual(
    calls.map((c) => [c.method, c.path.split('/tasks')[1], c.profile]),
    [
      ['GET', '/ideas', 'default'],
      ['GET', '/ideas', 'default'],
      ['POST', '/ideas/run', 'default'],
      ['POST', '/ideas/i%201/restore', 'default'],
    ],
  )
  assert.equal(wrote, 2)
  for (const id of ['', 'a/b', 'x'.repeat(129), 7 as never])
    await assert.rejects(ideas.taskIdeaRestore({ id }), /check the changes/)
  answer = new GatewayHttpError(409)
  await assert.rejects(ideas.taskIdeaRestore({ id: 'i1' }), /suggestion changed/)
  answer = new GatewayHttpError(404)
  await assert.rejects(ideas.taskIdeasLook(), /Update the HQ Tasks add-on/)
  writable = false
  const sent = calls.length
  await assert.rejects(ideas.taskIdeasLook(), /Reconnect/)
  assert.equal(calls.length, sent)
  scope = undefined
  await assert.rejects(ideas.taskIdeas(), /Reconnect/)
  assert(allowsRead('taskIdeas', undefined))
  assert(!allowsRead('taskIdeasLook', undefined))
  assert(!allowsRead('taskIdeaRestore', { id: 'i1' }))
  assert(!allowsRead('goalChat', {}))
})

test('the last look is said as on the iPhone', () => {
  const said = (ranAt: string) =>
    lookedWords({ at: '07:30', ranAt }, 'en-US', 'UTC', now).looked.replace(/ /g, ' ')
  assert.equal(said(''), 'Looks at 7:30 AM')
  assert.equal(said('2026-05-20T11:59:30Z'), 'Looked just now')
  assert.equal(said('2026-05-20T11:18:00Z'), 'Looked 42 min ago')
  assert.equal(said('2026-05-20T08:50:00Z'), 'Looked 3 h ago')
  assert.equal(said('2026-05-19T08:00:00Z'), 'Looked Yesterday')
  assert.equal(said('2026-05-02T08:00:00Z'), 'Looked May 2')
})

test('a Bot’s dateless task asks to be kept after two quiet weeks', () => {
  const old = {
    id: 'a',
    rev: 1,
    title: 'Old',
    status: 'open',
    created_by: 'ivy',
    created_at: '2026-04-01T00:00:00Z',
    updated_at: '2026-05-06T12:00:00Z',
  }
  const stale = (change = {}) => isStale(normalizeTask({ ...old, ...change }), now.getTime())
  assert(stale())
  for (const change of [
    { updated_at: '2026-05-06T12:00:01Z' },
    { due: '2026-08-01' },
    { created_by: 'you' },
    { created_by: null },
    { status: 'working' },
    { status: 'done' },
    { updated_at: '', created_at: '' },
  ])
    assert(!stale(change), JSON.stringify(change))
  assert(stale({ updated_at: '' }))
  const list = normalizeTaskList({
    rev: 1,
    sections: [{ id: 's', name: 'Shop' }],
    tasks: [
      old,
      { ...old, id: 'older', updated_at: '2026-04-20T00:00:00Z' },
      { ...old, id: 'filed', section: 's' },
      { id: 'mine', rev: 1, title: 'Mine', created_by: 'you' },
      { ...old, id: 'theirs', who: 'bot', bot: 'ivy' },
    ],
  })
  const groups = taskGroups(list, 'inbox', '', dates, (id) => id, '', now.getTime())
  assert.deepEqual(
    groups.map((g) => [g.label, !!g.stale, g.rows.map((t) => t.id)]),
    [
      ['Inbox', false, ['mine']],
      ['Still Need These?', true, ['older', 'a']],
    ],
  )
})

test('each main view counts the open tasks it shows', () => {
  const list = normalizeTaskList({
    rev: 1,
    sections: [{ id: 's', name: 'Shop' }],
    goals: [
      { id: 'g', title: 'A' },
      { id: 'h', title: 'B', status: 'paused' },
    ],
    tasks: [
      { id: '1', due: '2026-05-20' },
      { id: '2', due: '2026-05-01' },
      { id: '3', status: 'needs_you', who: 'bot', bot: 'ivy' },
      { id: '4', due: '2026-06-01' },
      { id: '5', section: 's' },
      { id: '6', status: 'done', done_at: '2026-05-20T01:00:00Z' },
      { id: '7', who: 'bot', bot: 'ivy' },
    ].map((t) => ({ rev: 1, title: t.id, ...t })),
  })
  // The list's own next task sits in Today but is counted on the list.
  assert.deepEqual(taskCounts(list, dates, now.getTime()), {
    today: 3,
    upcoming: 1,
    inbox: 3,
    bots: 2,
    goals: 1,
  })
})
