import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { jobList, schedule, scheduleText, delivery } from '../electron/claw/cron'

test('Schedule parsing distinguishes intervals, zoned dates and cron expressions and rejects ambiguous delivery', () => {
  for (const [input, ms] of [
    ['every 2 days', 172800000],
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
  for (const s of ['every 0s', 'tomorrow', 'every 5x', '2028-08-20T12:22', '* * *'])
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
