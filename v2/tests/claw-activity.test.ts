import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { boundaries } from '../electron/claw/activity'
const sessionKey = 'agent:main:desk',
  agentId = 'main'
test('Activity keeps local bucket boundaries, summary scope, people filters and live auto-refresh separate', async () => {
  const now = new Date(2026, 10, 2, 2, 3)
  for (const [range, n] of Object.entries({ all: 13, week: 9, month: 32, day: 26 })) {
    const edges = boundaries(range, now)
    assert.equal(edges.length, n)
    assert.ok(edges.every((x, i) => i === 0 || x > edges[i - 1]))
    assert.ok(edges[n - 2] <= now.getTime() && edges[n - 1] > now.getTime())
  }
  const rows = [
    { key: sessionKey, derivedTitle: 'Ink', updatedAt: Date.now(), activitySummary: { canEnsure: true } },
    {
      key: 'agent:main:job',
      createdVia: 'cron',
      title: 'Recurring proof',
      activitySummary: { canEnsure: true },
    },
  ]
  const a = workbench({
    'sessions.list': () => ({ sessions: rows, people: [{ identity: { id: 'one' }, label: 'Taylor' }] }),
    'sessions.activitySummary.ensure': () => ({
      sessions: [{ key: sessionKey, activitySummary: { summary: 'Ready to print' } }],
    }),
  })
  const view = await a.open('activity')
  assert.doesNotMatch(JSON.stringify(view), /Recurring proof/)
  assert.equal(a.sent('sessions.activitySummary.ensure').length, 0)
  assert.equal((await a.visit(view, 'Live activity')).refreshAfter, 5000)
  const feed = await a.visit(await a.open('activity'), 'Filter sessions', {
    range: 'day',
    person: 'one',
    query: 'proof',
  })
  const request = a.sent('sessions.list').at(-1)
  assert.equal(request?.involvingProfileId, 'one')
  assert.equal(request?.activeMinutes, 1440)
  assert.equal(request?.search, 'proof')
  const recap = await a.apply(feed, 'Generate missing recaps')
  assert.match(JSON.stringify(recap), /Ready to print/)
  assert.deepEqual(a.sent('sessions.activitySummary.ensure'), [{ sessions: [{ key: sessionKey, agentId }] }])
})
test('Audit falls back only on unknown methods, omits unsupported legacy filters and pages decisions independently', async () => {
  const a = workbench({
    'audit.activity.list': () => {
      throw Object.assign(Error(), { code: 'UNKNOWN_METHOD' })
    },
    'audit.list': () => ({ items: [{ id: 'event', runId: 'one', action: 'sent' }], nextCursor: 'events2' }),
    'audit.run.inspect': () => ({
      identity: { context: { invoker: { label: 'Studio', token: 'never' } } },
      decisionDisplays: [{ summary: 'Read only' }],
      executions: [{ executionId: 'ex' }],
      nextDecisionCursor: 'd2',
      nextExecutionCursor: 'x2',
    }),
  })
  const list = await a.visit(await a.open('activity'), 'Audit history')
  const kindOptions = a.actions(list).find((action) => action.label === 'Filter events')!.fields[0].options!
  assert.equal(kindOptions.some(([id]) => id === 'message'), false)
  const filtered = await a.visit(list, 'Filter events', { kind: 'all', status: 'succeeded' })
  const second = await a.visit(filtered, 'Earlier events')
  assert.deepEqual(a.sent('audit.list').at(-1), { limit: 60, status: 'succeeded', cursor: 'events2' })
  const run = await a.visit(second, 'Inspect run')
  assert.match(JSON.stringify(run), /Studio/)
  assert.doesNotMatch(JSON.stringify(run), /never/)
  const decisions = await a.visit(run, 'More decisions')
  assert.deepEqual(a.sent('audit.run.inspect').at(-1), {
    runId: 'one',
    decisionLimit: 30,
    executionLimit: 25,
    decisionCursor: 'd2',
  })
  await a.visit(decisions, 'Inspect execution')
  assert.deepEqual(a.sent('audit.run.inspect').at(-1), { executionId: 'ex', decisionLimit: 30 })
})
test('Image listing accepts only scoped lookups, pages four at a time and never follows an external link before review', async () => {
  const downloaded: string[] = []
  const url = 'https://studio.example.org/paper?ticket=never-expose'
  const a = workbench(
    {
      'artifacts.list': () => ({
        nextCursor: 'more',
        artifacts: [
          { id: 'art', type: 'image', filename: 'map.jpg' },
          { id: 'private', sessionKey: 'other' },
        ],
      }),
      'artifacts.download': () => ({ url }),
    },
    {
      gateway: () => 'wss://gateway.test',
      download: async (url) => {
        downloaded.push(url)
        return Buffer.from('image')
      },
      save: async () => true,
    },
  )
  const panel = await a.open('activity')
  await assert.rejects(a.visit(panel, 'Find artifacts', { agentId: 'main' }), /session or run/)
  for (const badAgent of ['a'.repeat(65), 'bad agent', '../main', 'constructor']) {
    await assert.rejects(
      a.visit(panel, 'Find artifacts', { agentId: badAgent, sessionKey }),
      /valid agent ID/,
    )
  }
  assert.equal(a.sent('artifacts.list').length, 0)
  const results = await a.visit(panel, 'Find artifacts', { agentId, sessionKey, images: 'true' })
  const older = await a.visit(results, 'Older pictures')
  assert.deepEqual(a.sent('artifacts.list')[1], {
    agentId,
    sessionKey,
    type: 'image',
    limit: 4,
    cursor: 'more',
  })
  assert.equal(a.actions(older).filter((o) => o.label === 'Save file').length, 1)
  const remote = await a.apply(older, 'Save file')
  assert.deepEqual(a.sent('artifacts.download'), [{ agentId, sessionKey, artifactId: 'art' }])
  assert.deepEqual(downloaded, [])
  assert.doesNotMatch(JSON.stringify(remote), /never-expose/)
  await a.apply(remote, 'Save file')
  assert.deepEqual(downloaded, [url])
})
test('Accepting tasks verifies the exact suggestion and sends only mode-specific fields', async () => {
  const item = { id: 'a', title: 'Print', prompt: 'Use blue', cwd: '/studio' }
  const a = workbench({
    'taskSuggestions.list': () => ({ suggestions: [item] }),
    'taskSuggestions.accept': () => ({ key: sessionKey }),
    'taskSuggestions.dismiss': () => ({}),
  })
  const tasks = await a.visit(await a.open('activity'), 'Task suggestions')
  await assert.rejects(a.review(tasks, 'Accept task', { cwd: 'relative' }), /absolute/)
  item.prompt = 'Use green'
  await assert.rejects(a.apply(tasks, 'Accept task'), /changed/)
  assert.equal(a.sent('taskSuggestions.accept').length, 0)
  await a.apply(await a.visit(await a.open('activity'), 'Task suggestions'), 'Accept task', {
    cloud: 'ignored',
    mode: 'session',
  })
  assert.deepEqual(a.sent('taskSuggestions.accept'), [{ taskId: 'a', mode: 'session', cwd: '/studio' }])
})
