import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { boundaries } from '../electron/claw/activity'
import { joinEvents, shownEvents, toolNames } from '../src/shared/clawFeed'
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
test('Live activity collects tool calls from every session, once each, across refreshes', async () => {
  const packets: { page: string; data: { kind: string; feed?: string; events?: { id: string; status: string }[] } }[] = []
  const a = workbench(
    {
      'sessions.list': () => ({ sessions: [{ key: sessionKey, agentId, title: 'Ink', status: 'running' }] }),
      'audit.run.inspect': ({ runId }) => ({ run: { status: 'started', sessionKey: runId } }),
    },
    { live: (packet) => void packets.push(packet as never) },
  )
  const view = await a.visit(await a.open('activity'), 'Live activity')
  const tool = (phase: string, extra: Record<string, unknown> = {}, name = 'agent') =>
    a.event(name, {
      runId: 'r1',
      sessionKey,
      ...(name === 'agent' ? { stream: 'tool' } : {}),
      data: { phase, toolCallId: 'c1', ...extra },
    })
  tool('start', { name: 'read_file' })
  tool('result', { result: { exitCode: 2 }, summary: 'Missing token=private-value-123456' }, 'session.tool')
  a.event('agent', { runId: 'r1', sessionKey, stream: 'assistant', data: { text: 'Never listed' } })
  a.event('agent', { runId: 'r1', sessionKey, stream: 'tool', hidden: true, data: { type: 'thinking', phase: 'start', name: 'plan' } })
  a.event('agent', { runId: 'r2', sessionKey, stream: 'item', data: { kind: 'answer_candidate', itemId: 'i', status: 'selected' } })
  const next = (await a.service.run({ profile: 'main', action: 'refresh', page: view.id })).panel!
  assert.equal(next.feed!.id, view.feed!.id)
  assert.deepEqual(next.feed!.events.map((e) => [e.tool, e.status, e.who]), [
    ['Answer candidate', 'done', 'main · Ink'],
    ['read_file', 'error', 'main · Ink'],
  ])
  assert.doesNotMatch(JSON.stringify(next), /private-value|Never listed/)
  tool('start', { name: 'write_file', toolCallId: 'c2' })
  await new Promise((done) => setTimeout(done, 200))
  const [newest] = packets.at(-1)!.data.events!
  assert.deepEqual([newest.id, newest.status], ['r1:tool:c2', 'running'])
  assert.equal(packets.at(-1)!.data.feed, view.feed!.id)
  const run = (
    await a.service.run({ profile: 'main', action: 'visit', page: next.id, id: next.feed!.inspect!.id, values: { runId: 'r1' } })
  ).panel!
  assert.deepEqual(a.sent('audit.run.inspect').at(-1)?.runId, 'r1')
  assert.equal(run.feed, undefined)
  // Calls made while a run is open are there on the way back.
  tool('start', { name: 'press', toolCallId: 'c3' })
  const back = (await a.service.run({ profile: 'main', action: 'back', page: run.id })).panel!
  assert.equal(back.feed!.events[0].tool, 'press')
  assert.equal(a.listeners.size > 0, true)
  // A refresh that fails leaves the page on screen, so its feed goes on.
  const list = a.methods['sessions.list']
  a.methods['sessions.list'] = () => {
    throw Error('Timed out')
  }
  await assert.rejects(a.service.run({ profile: 'main', action: 'refresh', page: back.id }), /Timed out/)
  tool('start', { name: 'fold', toolCallId: 'c4' })
  a.methods['sessions.list'] = list
  const again = (await a.service.run({ profile: 'main', action: 'refresh', page: back.id })).panel!
  assert.deepEqual(again.feed!.events.slice(0, 2).map((e) => e.tool), ['fold', 'press'])
  a.event('connection.closed', {})
  a.service.clear()
})
test('the feed joins page and streamed calls, and filters by tool, result and text', () => {
  const event = (id: string, seq: number, extra = {}) => ({
    id, seq, at: 1, sessionKey, who: 'main · Ink', runId: 'r', tool: 'read', status: 'running' as const, detail: '', ...extra,
  })
  const joined = joinEvents([event('a', 1), event('b', 2)], [event('a', 3, { status: 'done', tool: 'write' })])
  assert.deepEqual(joined.map((e) => [e.id, e.status]), [['a', 'done'], ['b', 'running']])
  assert.deepEqual(toolNames(joined), ['read', 'write'])
  const all = { query: '', status: 'all', tool: 'all' }
  assert.equal(shownEvents(joined, { ...all, status: 'done' }).length, 1)
  assert.equal(shownEvents(joined, { ...all, tool: 'read' })[0].id, 'b')
  assert.equal(shownEvents(joined, { ...all, query: 'INK' }).length, 2)
  assert.equal(joinEvents(Array.from({ length: 150 }, (_, i) => event('e' + i, i + 1))).length, 120)
})
