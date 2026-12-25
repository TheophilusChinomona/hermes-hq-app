import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { jobList, schedule, scheduleText, delivery, turnedOff } from '../electron/claw/cron'
import { date } from '../electron/claw/fields'

test('Schedule parsing distinguishes intervals, zoned dates and cron expressions and rejects ambiguous delivery', () => {
  for (const [input, ms] of [
    ['every 2 days', 172800000],
    ['every 2 weeks', 1209600000],
    ['every 1.5h', 5400000],
    ['every 5 minutes', 300000],
    ['every 1.7s', 1700],
  ] as const) {
    const s = schedule({ schedule: input, anchor: '127' })
    assert.deepEqual(s, { kind: 'every', everyMs: ms, anchorMs: 127 })
    assert.deepEqual(schedule({ schedule: scheduleText(s), anchor: '127' }), s)
  }
  assert.deepEqual(schedule({ schedule: '0 9 * * MON-FRI', tz: 'America/Chicago', stagger: '0' }), {
    kind: 'cron',
    expr: '0 9 * * MON-FRI',
    tz: 'America/Chicago',
    staggerMs: 0,
  })
  const at = '2028-08-20T14:45:00Z'
  assert.deepEqual(schedule({ schedule: at }), { kind: 'at', at })
  assert.equal(schedule({ schedule: 'every hour' }).expr, '0 * * * *')
  assert.equal(schedule({ schedule: 'weekdays at 9am' }).expr, '0 9 * * 1-5')
  assert.equal(schedule({ schedule: 'weekdays at 12:30 pm' }).expr, '30 12 * * 1-5')
  for (const s of ['every 0s', 'every 3 months', 'every 2 weeks at noon', 'tomorrow', 'every 5x', '2028-08-20T12:22', '* * *'])
    assert.throws(() => schedule({ schedule: s }))
  assert.throws(() => schedule({ schedule: '* * * * *', tz: 'InvalidZone' }))
  assert.throws(() => delivery({ mode: 'webhook', to: 'http://example.org' }))
  assert.throws(() => delivery({ mode: 'announce', channel: 'test' }))
  assert.throws(() => delivery({ mode: 'none', to: 'hidden' }))
})
test('Job pagination includes disabled jobs and rejects stalled pages', async () => {
  const args: unknown[] = []
  const result = await jobList(async (method, params) => {
    assert.equal(method, 'cron.list')
    args.push(params)
    return params.offset
      ? { items: [{ id: 'a' }, { id: 'b', enabled: false }] }
      : { jobs: [{ id: 'a' }], total: 2 }
  })
  assert.deepEqual(result, [{ id: 'a' }, { id: 'b', enabled: false }])
  assert.deepEqual(args, [
    { includeDisabled: true, limit: 200 },
    { includeDisabled: true, limit: 200, offset: 1 },
  ])
  await assert.rejects(
    jobList(async () => ({ jobs: [{ id: 'a' }], hasMore: true })),
    /next page/,
  )
})
function fixture() {
  const job = {
    id: 'abc',
    name: 'Daily proof',
    description: 'Former schedule',
    agentId: 'main',
    enabled: true,
    configRevision: '1',
    payload: { kind: 'agentTurn', message: 'Prepare notes' },
    schedule: { kind: 'cron', expr: '0 9 * * *' },
    sessionTarget: 'isolated',
    wakeMode: 'now',
    state: { lastRunAtMs: 1 },
  }
  const a = workbench({
    'agents.list': () => ({ defaultId: 'main', agents: [{ id: 'main' }, { id: 'maple' }] }),
    'cron.list': () => ({ jobs: [{ id: 'other', agentId: 'maple', name: 'Other job' }, job] }),
    'cron.get': () => ({ job }),
    'cron.update': ({ patch }) => {
      Object.assign(job, patch)
      return { job }
    },
    'cron.run': () => ({ ran: true }),
    'cron.add': () => ({ id: 'new' }),
    'cron.remove': () => ({ removed: true }),
    'cron.runs': () => ({
      entries: [
        { jobId: 'abc', status: 'ok', summary: 'Proof selected' },
        { jobId: 'other', summary: 'Other job' },
      ],
    }),
  })
  const detail = async () => a.visit(await a.open('schedules'), 'Open job')
  return { a, job, detail }
}
test('Scheduled jobs stay scoped to the selected agent, including reviews, run history and live state changes', async () => {
  const { a, job, detail } = fixture()
  const list = await a.open('schedules')
  assert.ok(!JSON.stringify(list).includes('Other job'))
  const create = await a.review(list, 'New job', {
    name: 'Morning',
    prompt: 'Check proofs',
    schedule: 'every 6h',
    enabled: 'false',
  })
  assert.ok(create.sensitive)
  assert.equal(a.sent('cron.add').length, 0)
  await a.confirm(list, create.token)
  assert.deepEqual(a.sent('cron.add'), [
    {
      name: 'Morning',
      agentId: 'main',
      payload: { kind: 'agentTurn', message: 'Check proofs' },
      enabled: false,
      sessionTarget: 'isolated',
      schedule: { kind: 'every', everyMs: 21600000 },
      wakeMode: 'now',
      deleteAfterRun: false,
      delivery: { mode: 'none' },
    },
  ])
  const previous = await detail()
  const stale = await a.review(previous, 'Pause job')
  job.configRevision = '2'
  await assert.rejects(a.confirm(previous, stale.token), /changed/)
  assert.equal(a.sent('cron.update').length, 0)
  const selected = await detail()
  const next = await a.review(selected, 'Pause job')
  job.state.lastRunAtMs++
  const paused = (await a.confirm(selected, next.token)).panel!
  assert.deepEqual(a.sent('cron.update'), [
    { id: 'abc', patch: { enabled: false }, expectedConfigRevision: '2' },
  ])
  const info = await a.apply(paused, 'Edit schedule', { schedule: 'every 4h', description: '' })
  assert.deepEqual(job.schedule, { kind: 'every', everyMs: 14400000 })
  assert.equal(job.description, '')
  const edited = await a.apply(info, 'Edit instructions', {
    prompt: 'Summarize proofs',
    model: 'sample/writer',
  })
  assert.deepEqual(job.payload, {
    kind: 'agentTurn',
    message: 'Summarize proofs',
    model: 'sample/writer',
    timeoutSeconds: null,
    thinking: null,
  })
  const delivery = await a.apply(edited, 'Edit delivery', {
    mode: 'announce',
    channel: 'sample',
    to: 'studio',
    thread: 'proof',
  })
  assert.deepEqual(a.sent('cron.update').at(-1)?.patch, {
    delivery: { mode: 'announce', channel: 'sample', to: 'studio', threadId: 'proof', bestEffort: false },
  })
  const result = await a.apply(delivery, 'Run now')
  assert.deepEqual(a.sent('cron.run'), [{ id: 'abc', mode: 'force' }])
  const runs = await a.visit(result, 'Run history')
  assert.ok(JSON.stringify(runs).includes('Proof selected') && !JSON.stringify(runs).includes('Other job'))
  assert.deepEqual(a.sent('cron.runs'), [{ id: 'abc', scope: 'job', limit: 200 }])
  const final = await detail()
  job.agentId = 'maple'
  await assert.rejects(a.apply(final, 'Delete job'), /changed/)
  assert.equal(a.sent('cron.remove').length, 0)
  a.service.clear()
})
test('Read-only job history stays accessible without editing or scheduling anything', async () => {
  const { a, detail } = fixture()
  a.state.writable = false
  assert.deepEqual(
    a.actions(await detail()).map((a) => a.label),
    ['Run history'],
  )
  assert.equal(
    a.calls.every((c) => ['agents.list', 'cron.get', 'cron.list'].includes(c.method)),
    true,
  )
  a.service.clear()
})
test('clearing a saved thread, account or channel sends null, and a new job leaves them out', async () => {
  const { a, job, detail } = fixture()
  const saved = {
    mode: 'announce',
    channel: 'sample',
    to: 'studio',
    accountId: 'work',
    threadId: 77,
    bestEffort: false,
  }
  const patch = () => a.sent('cron.update').at(-1)?.patch
  Object.assign(job, { delivery: saved })
  await a.apply(await detail(), 'Edit delivery', { to: 'desk', account: '', thread: '' })
  assert.deepEqual(patch(), {
    delivery: {
      mode: 'announce',
      channel: 'sample',
      to: 'desk',
      accountId: null,
      threadId: null,
      bestEffort: false,
    },
  })
  Object.assign(job, { delivery: saved })
  await a.apply(await detail(), 'Edit delivery', {
    mode: 'none',
    channel: '',
    to: '',
    account: '',
    thread: '',
  })
  assert.deepEqual(patch(), {
    delivery: { mode: 'none', channel: null, to: null, accountId: null, threadId: null },
  })
  const form = { channel: 'sample', to: 'studio', account: '', thread: '', best: 'false' }
  assert.deepEqual(delivery({ ...form, mode: 'announce' }), {
    mode: 'announce',
    channel: 'sample',
    to: 'studio',
    bestEffort: false,
  })
  assert.deepEqual(delivery({ ...form, mode: 'none', channel: '', to: '' }), { mode: 'none' })
  a.service.clear()
})
test('a job the gateway turned off says when and why in the list and on its page', async () => {
  const { a, job, detail } = fixture()
  const atMs = Date.UTC(2028, 5, 4, 9)
  const off = { reason: 'consecutive-failures', atMs, consecutiveErrors: 10 }
  Object.assign(job, { enabled: false, state: { lastRunAtMs: 1, autoDisabled: off } })
  const words = 'Turned off by the gateway on ' + date(atMs) + ' after 10 failed runs'
  for (const panel of [await a.open('schedules'), await detail()])
    assert.ok(JSON.stringify(panel).includes(words))
  const state = (reason: string, consecutiveErrors?: number) =>
    turnedOff({ enabled: false, state: { autoDisabled: { reason, consecutiveErrors } } })
  assert.equal(state('schedule-errors', 3), 'Turned off by the gateway after 3 schedule errors')
  assert.equal(state('schedule-errors', 1), 'Turned off by the gateway after 1 schedule error')
  assert.equal(state('something-new', 2), 'Turned off by the gateway')
  assert.equal(turnedOff({ enabled: false, state: {} }), '')
  assert.equal(turnedOff({ enabled: true, state: { autoDisabled: off } }), '')
  a.service.clear()
})
test('clearing a saved stagger runs the job exactly on schedule', async () => {
  const { a, job, detail } = fixture()
  const sent = () => a.sent('cron.update').at(-1)?.patch
  Object.assign(job, { schedule: { kind: 'cron', expr: '0 9 * * *', staggerMs: 60000 } })
  await a.apply(await detail(), 'Edit schedule', { stagger: '' })
  assert.deepEqual((sent() as { schedule: unknown }).schedule, { kind: 'cron', expr: '0 9 * * *', staggerMs: 0 })
  Object.assign(job, { schedule: { kind: 'cron', expr: '0 * * * *', staggerMs: 0 } })
  await a.apply(await detail(), 'Edit schedule', { stagger: '', schedule: '0 */3 * * *' })
  assert.deepEqual((sent() as { schedule: unknown }).schedule, { kind: 'cron', expr: '0 */3 * * *', staggerMs: 0 })
  Object.assign(job, { schedule: { kind: 'cron', expr: '0 9 * * *' } })
  await a.apply(await detail(), 'Edit schedule', { name: 'Morning brief' })
  assert.deepEqual((sent() as { schedule: unknown }).schedule, { kind: 'cron', expr: '0 9 * * *' })
  a.service.clear()
})
test('every Bot’s jobs share one list, and a new job there can choose its Bot', async () => {
  const { a } = fixture()
  Object.assign(a.methods, {
    'cron.status': () => ({ enabled: true, jobs: 2, nextWakeAtMs: Date.now() + 3600000 }),
    'channels.status': () => ({ channelOrder: ['sample'], channelLabels: { sample: 'Sample chat' } }),
    'models.list': () => ({
      models: [
        { id: 'writer', provider: 'sample', name: 'Writer' },
        { id: 'retired', provider: 'sample', available: false },
      ],
    }),
  })
  const list = await a.open('schedules')
  assert.match(JSON.stringify(list), /Enabled · 2 jobs · Next wake/)
  const every = await a.visit(list, 'All jobs')
  assert.ok(JSON.stringify(every).includes('Daily proof') && JSON.stringify(every).includes('@maple'))
  const form = a.actions(every).find((c) => c.label === 'New job')!.fields
  const options = (key: string) => form.find((f) => f.key === key)?.options?.map(([id]) => id)
  assert.deepEqual(options('model'), ['', 'sample/writer'])
  assert.deepEqual(options('channel'), ['last', 'sample'])
  assert.deepEqual(options('target'), ['isolated', 'main', 'current'])
  await a.apply(every, 'New job', {
    agent: 'maple',
    prompt: 'Sort the\nproofs',
    schedule: 'every monday at 8:30',
    target: 'current',
    model: 'sample/writer',
    thinking: 'high',
    mode: 'announce',
    channel: 'last',
    now: 'true',
  })
  assert.deepEqual(a.sent('cron.add'), [
    {
      agentId: 'maple',
      name: 'Sort the proofs',
      schedule: { kind: 'cron', expr: '30 8 * * 1' },
      wakeMode: 'now',
      deleteAfterRun: false,
      sessionTarget: 'current',
      payload: { kind: 'agentTurn', message: 'Sort the\nproofs', model: 'sample/writer', thinking: 'high' },
      delivery: { mode: 'announce', channel: 'last', bestEffort: false },
      enabled: true,
    },
  ])
  assert.deepEqual(a.sent('cron.run'), [{ id: 'new', mode: 'force' }])
  a.service.clear()
})
test('answers hidden by another choice are never sent', async () => {
  const { a } = fixture()
  const review = await a.review(await a.open('schedules'), 'New job', {
    prompt: 'Check ink',
    target: 'main',
    model: 'sample/writer',
    timeout: '90',
    mode: 'announce',
    channel: 'sample',
    to: 'studio',
    schedule: 'every 2h',
    tz: 'America/Chicago',
  })
  assert.ok(!review.items.some(([name]) => ['Model', 'Delivery', 'Cron time zone'].includes(name)))
  const list = await a.open('schedules')
  await a.apply(list, 'New job', {
    prompt: 'Check ink',
    target: 'main',
    model: 'sample/writer',
    mode: 'announce',
    schedule: 'every 2h',
    tz: 'America/Chicago',
  })
  const [sent] = a.sent('cron.add')
  assert.deepEqual(sent.payload, { kind: 'systemEvent', text: 'Check ink' })
  assert.deepEqual(sent.delivery, { mode: 'none' })
  assert.deepEqual(sent.schedule, { kind: 'every', everyMs: 7200000 })
  a.service.clear()
})
test('Clone job starts from the saved job and keeps its model, session and destination', async () => {
  const { a, job, detail } = fixture()
  Object.assign(job, {
    sessionTarget: 'session:agent:main:orders',
    payload: { kind: 'agentTurn', message: 'Prepare notes', model: 'retired/one', thinking: 'xhigh' },
    schedule: { kind: 'cron', expr: '0 9 * * *', tz: 'America/Chicago', staggerMs: 500 },
    delivery: { mode: 'announce', channel: 'sample', to: 'studio', threadId: 'proof', bestEffort: true },
  })
  Object.assign(a.methods, { 'models.list': () => ({ models: [{ id: 'writer', provider: 'sample' }] }) })
  await a.apply(await detail(), 'Clone job')
  assert.deepEqual(a.sent('cron.add'), [
    {
      agentId: 'main',
      name: 'Daily proof (Copy)',
      description: 'Former schedule',
      schedule: job.schedule,
      wakeMode: 'now',
      deleteAfterRun: false,
      sessionTarget: 'session:agent:main:orders',
      payload: job.payload,
      delivery: { mode: 'announce', channel: 'sample', to: 'studio', threadId: 'proof', bestEffort: true },
      enabled: true,
    },
  ])
  a.service.clear()
})
test('run history filters by result, delivery, text and order', async () => {
  const { a, detail } = fixture()
  a.methods['cron.runs'] = () => ({
    entries: [
      { runId: 'c', status: 'timeout', error: 'No paper', deliveryStatus: 'failed', runAtMs: 3e12 },
      { runId: 'b', status: 'ok', summary: 'Ink ready', deliveryStatus: 'delivered', runAtMs: 2e12, durationMs: 1500, usage: { total_tokens: 1200 } },
      { runId: 'a', status: 'skipped', runAtMs: 1.9e12 },
    ],
  })
  const all = await a.visit(await detail(), 'Run history')
  const runs = (panel: typeof all) => panel.groups.find((g) => g.title === 'Runs')!.rows
  assert.deepEqual(runs(all).map((r) => r.title.split(' · ')[0]), ['Timeout', 'OK', 'Skipped'])
  assert.equal(runs(all)[0].tone, 'bad')
  assert.equal(runs(all)[1].detail, 'Ink ready · 1.5s · 1.2K tokens · Delivered')
  const failed = await a.visit(all, 'Filter runs', { status: 'error' })
  assert.match(runs(failed)[0].detail!, /^No paper/)
  assert.equal(runs(failed).length, 1)
  const again = await a.visit(await detail(), 'Run history')
  const oldest = await a.visit(again, 'Filter runs', { delivery: 'not', sort: 'oldest' })
  assert.deepEqual(runs(oldest).map((r) => r.title.split(' · ')[0]), ['Skipped', 'Timeout'])
  a.service.clear()
})
test('all runs list every job, and a run opens its own conversation', async () => {
  const { a } = fixture()
  const runs = (q: Record<string, unknown>) => ({
    entries: q.scope === 'all' ? [{ jobId: 'other', jobName: 'Other job', runId: 'r1', agentId: 'maple', status: 'ok', sessionKey: 'agent:maple:cron:other' }] : [],
  })
  a.methods['cron.runs'] = runs
  a.methods['cron.history'] = ({ cursor }) =>
    cursor
      ? { messages: [{ role: 'assistant', content: 'Second page' }] }
      : {
          messages: [
            { role: 'user', content: 'Count the paper' },
            { role: 'assistant', content: [{ type: 'thinking', thinking: 'Hidden plan' }, { type: 'text', text: 'Forty sheets' }] },
          ],
          activity: ['Read stock', { kind: 'delivery' }],
          nextCursor: 'two',
        }
  const all = await a.visit(await a.open('schedules'), 'All runs')
  const filtered = await a.visit(all, 'Filter runs', { status: 'ok' })
  assert.deepEqual(a.sent('cron.runs').at(-1), { scope: 'all', limit: 100, status: 'ok' })
  const run = await a.visit(filtered, 'Open run')
  assert.deepEqual(a.sent('cron.history'), [{ id: 'other', limit: 100, runId: 'r1' }])
  assert.match(JSON.stringify(run), /Count the paper.*Forty sheets/)
  assert.doesNotMatch(JSON.stringify(run), /Hidden plan/)
  const more = await a.visit(run, 'Load more messages')
  assert.match(JSON.stringify(more), /Forty sheets.*Second page/)
  assert.equal(a.sent('cron.history')[1].cursor, 'two')
  a.service.clear()
})
test('a scratchpad keeps the draft when another run wrote it first', async () => {
  const { a, detail } = fixture()
  let content = 'Old notes',
    revision = 4
  Object.assign(a.methods, {
    'cron.scratch.get': () => ({ scratch: { content }, currentRevision: revision, maxBytes: 20 }),
    'cron.scratch.set': (q: Record<string, unknown>) => {
      if (q.expectedRevision !== revision) return { ok: false, reason: 'revision-conflict' }
      content = String(q.content ?? '')
      revision++
      return { ok: true, currentRevision: revision }
    },
  })
  const pad = await a.visit(await detail(), 'Job scratchpad')
  await assert.rejects(a.review(pad, 'Edit scratchpad', { content: 'x'.repeat(21) }), /Check Scratchpad|1 bytes/)
  await assert.rejects(a.review(pad, 'Edit scratchpad', { content: 'é'.repeat(15) }), /Remove 10 bytes/)
  revision = 9
  content = 'Newer notes'
  const kept = await a.apply(pad, 'Edit scratchpad', { content: 'My draft' })
  assert.match(kept.notice!, /changed elsewhere \(revision-conflict\)/)
  assert.ok(JSON.stringify(kept).includes('Newer notes') && JSON.stringify(kept).includes('My draft'))
  const saved = await a.apply(kept, 'Restore draft')
  assert.equal(content, 'My draft')
  assert.equal(saved.notice, 'Scratchpad saved.')
  await a.apply(saved, 'Clear scratchpad')
  assert.equal(a.sent('cron.scratch.set').at(-1)?.content, null)
  a.service.clear()
})
test('a job another device saved without a recipient or time limit can still be edited and copied', async () => {
  const { a, job, detail } = fixture()
  const patch = () => a.sent('cron.update').at(-1)?.patch as Record<string, Record<string, unknown>>
  Object.assign(job, {
    payload: { kind: 'agentTurn', message: 'Prepare notes', timeoutSeconds: 0 },
    delivery: { mode: 'announce', channel: 'sample' },
  })
  await a.apply(await detail(), 'Edit delivery', { best: 'true' })
  assert.deepEqual(patch().delivery, { mode: 'announce', channel: 'sample', bestEffort: true })
  await assert.rejects(a.review(await detail(), 'Edit delivery', { channel: 'other' }), /exact recipient/)
  await a.apply(await detail(), 'Edit instructions', { prompt: 'New notes' })
  assert.deepEqual(patch().payload, { kind: 'agentTurn', message: 'New notes', model: null, thinking: null })
  Object.assign(job, {
    payload: { kind: 'agentTurn', message: 'Prepare notes', timeoutSeconds: 0 },
    delivery: { mode: 'webhook', to: 'https://hooks.example.com/ink' },
  })
  const page = await detail()
  assert.doesNotMatch(JSON.stringify(a.actions(page).find((c) => c.label === 'Clone job')), /hooks\.example/)
  await a.apply(page, 'Clone job')
  const copy = a.sent('cron.add')[0]
  assert.deepEqual(copy.payload, { kind: 'agentTurn', message: 'Prepare notes' })
  assert.deepEqual(copy.delivery, { mode: 'webhook', to: 'https://hooks.example.com/ink', bestEffort: false })
  a.service.clear()
})
test('clearing the model while moving a job to another session really clears it', async () => {
  const { a, job, detail } = fixture()
  Object.assign(job, { payload: { kind: 'agentTurn', message: 'Prepare notes', model: 'sample/writer' } })
  await a.apply(await detail(), 'Edit instructions', { target: 'current', model: '' })
  assert.deepEqual(a.sent('cron.update')[0].patch, {
    sessionTarget: 'current',
    payload: { kind: 'agentTurn', message: 'Prepare notes', model: null, thinking: null, timeoutSeconds: null },
  })
  a.service.clear()
})
