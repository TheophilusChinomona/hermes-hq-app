import assert from 'node:assert/strict'
import test from 'node:test'
import { clawJobFacts, clawJobs, hermesJobs } from '../electron/jobAttention'
import {
  addSeen,
  jobAttention,
  jobCount,
  jobFacts,
  jobKey,
  jobMarks,
  jobsBadgeClear,
  jobsRunning,
  nextJobRead,
  overdueGrace,
  seenLimit,
  type JobFacts,
  type JobRows,
} from '../src/shared/jobAttention'

const now = Date.parse('2026-11-20T12:00:00Z')
// The same cases as the iPhone's JobsBadgeTests.
const job = (job_id: string, extra: Partial<JobFacts> = {}): JobFacts => ({
  job_id,
  last_status: 'ok',
  last_run_at: '2026-11-20T11:00:00Z',
  next_run_at: '2026-11-20T13:00:00Z',
  ...extra,
})
const failed = (id: string, extra: Partial<JobFacts> = {}) => job(id, { last_status: 'error', ...extra })
const overdue = (id: string, extra: Partial<JobFacts> = {}) =>
  job(id, { next_run_at: '2026-11-20T11:00:00Z', ...extra })
const listed = (jobs: JobFacts[], at = now, profile = 'otto'): JobRows => new Map([[profile, { jobs, at }]])
const fixed = (jobs: JobFacts[], dismissed = {}, at = now) =>
  jobCount(listed(jobs, at), dismissed, [], 'whenFixed')

test('every job that needs attention counts, and paused, finished or running ones never do', () => {
  assert.equal(
    fixed([
      failed('a'),
      job('b', { last_status: 'Failed' }),
      job('c', { last_status: null, last_error: 'Timed out' }),
      overdue('d'),
      job('e', { state: 'error' }),
      job('fine'),
    ]),
    5,
  )
  assert.equal(
    fixed([
      failed('a', { state: 'paused' }),
      failed('b', { enabled: false }),
      overdue('c', { state: 'completed' }),
      failed('d', { latest_run_status: 'claimed', latest_run_claimed_at: '2026-11-20T11:59:00Z' }),
      failed('e', { bot_working: 'queued' }),
    ]),
    0,
  )
  // A claim older than the last run has ended.
  assert.equal(
    fixed([failed('a', { latest_run_status: 'running', latest_run_claimed_at: '2026-11-20T10:00:00Z' })]),
    1,
  )
})

test('a run counts as late only after the grace, as of the read', () => {
  const late = job('a', { next_run_at: '2026-11-20T11:50:00Z' })
  assert.equal(fixed([late]), 0)
  assert.equal(fixed([late], {}, now + 6 * 60_000), 1)
})

test('When Seen counts a job again for a new reason only', () => {
  const rows = listed([failed('a'), overdue('b')])
  const seen = jobMarks(rows, {})
  assert.equal(jobCount(rows, {}, seen, 'whenSeen'), 0)
  assert.equal(jobCount(rows, {}, seen, 'whenFixed'), 2)
  const next = listed([failed('a', { last_run_at: '2026-11-20T11:30:00Z' }), overdue('b'), failed('c')])
  assert.equal(jobCount(next, {}, seen, 'whenSeen'), 2)
  // The same id belongs to a different job on another Bot.
  assert.equal(jobCount(listed([failed('a')], now, 'wren'), {}, seen, 'whenSeen'), 1)
  assert.equal(jobsBadgeClear(undefined), 'whenFixed')
  assert.equal(jobsBadgeClear('whenSeen'), 'whenSeen')
})

test('only the listed Bots are counted', () => {
  const rows: JobRows = new Map([
    ['otto', { jobs: [failed('a')], at: now }],
    ['ivy', { jobs: [failed('a')], at: now }],
  ])
  assert.equal(jobCount(rows, {}, [], 'whenFixed'), 2)
  assert.equal(jobCount(rows, {}, [], 'whenFixed', ['ivy', 'juno']), 1)
})

test('a dismissed failure stays dismissed until another run fails or the next one is late', () => {
  const item = failed('a', { last_error: 'Sample failure' })
  const { dismissal } = jobAttention(item, now)
  const dismissed = { [jobKey('otto', 'a')]: dismissal }
  assert.equal(dismissal, item.last_run_at)
  assert.equal(fixed([item], dismissed), 0)
  assert.equal(jobAttention(item, now, dismissal).issue, '')
  // Editing the schedule doesn't bring it back.
  assert.equal(fixed([{ ...item, next_run_at: '2026-11-20T15:00:00Z' }], dismissed), 0)
  assert.equal(fixed([{ ...item, last_run_at: '2026-11-20T11:40:00Z' }], dismissed), 1)
  const due = Date.parse(item.next_run_at!) + overdueGrace + 1000
  const late = jobAttention(item, due, dismissal)
  assert.equal(late.needs, true)
  assert.equal(late.failed, false)
  assert.match(late.issue, /Overdue/)
  // That can be dismissed too, until the job changes.
  assert.equal(jobAttention(item, due, late.dismissal).needs, false)
  assert.equal(jobAttention(item, due, late.dismissal).issue, '')
  assert.equal(
    jobAttention({ ...item, next_run_at: '2026-11-20T13:01:00Z' }, due, late.dismissal).needs,
    true,
  )
})

test('late runs, errors and unconfirmed deliveries can be dismissed, and saved dismissals keep working', () => {
  for (const item of [
    overdue('a'),
    job('b', { state: 'error' }),
    job('c', { last_delivery_error: 'Retry later' }),
  ]) {
    const before = jobAttention(item, now)
    assert.ok(before.issue)
    const after = jobAttention(item, now, before.dismissal)
    assert.equal(after.issue, '')
    assert.equal(after.needs, false)
  }
  // Dismissed on the page between five and fifteen minutes late.
  const item = overdue('a', { next_run_at: '2026-11-20T11:50:00Z' })
  assert.equal(jobAttention(item, now + 6 * 60_000, jobAttention(item, now).dismissal).needs, false)
  assert.ok(
    !jobAttention(failed('d', { last_run_at: null, last_error: 'Private text' }), now).dismissal.includes(
      'Private',
    ),
  )
})

test('seen marks are bounded, and unchanged marks keep the same list', () => {
  const seen = addSeen([], ['a'])
  assert.equal(addSeen(seen, ['a']), seen)
  assert.equal(
    addSeen(
      seen,
      Array.from({ length: seenLimit + 20 }, (_, i) => 'mark-' + i),
    ).length,
    seenLimit,
  )
})

test('the next read follows the soonest run', () => {
  const at = (item: JobFacts, read = now) => nextJobRead(listed([item], read), now)?.at
  assert.equal(at(job('a')), Date.parse('2026-11-20T13:00:03Z'))
  assert.equal(at(job('a', { next_run_at: '2026-11-20T11:59:00Z' })), now + 40_000)
  assert.equal(at(job('a', { next_run_at: '2026-11-20T11:50:00Z' })), Date.parse('2026-11-20T12:05:01Z'))
  assert.equal(at(overdue('a')), undefined)
  assert.equal(at(job('a', { state: 'paused' })), undefined)
  assert.equal(at(job('a', { state: 'running' })), now + 90_000)
  const rows: JobRows = new Map([
    ['otto', { jobs: [job('a')], at: now }],
    ['ivy', { jobs: [job('b')], at: now }],
    ['wren', { jobs: [job('c', { next_run_at: '2026-11-20T18:00:00Z' })], at: now }],
  ])
  assert.deepEqual(nextJobRead(rows, now)?.profiles, ['otto', 'ivy'])
})

test('Hermes reads every Bot over one connection, keeps older gateways apart and isolates a failure', async () => {
  const calls: unknown[] = []
  const profiles = { rows: new Map(['default', 'ivy', 'wren', 'juno'].map((id) => [id, {}])) }
  const row = { ...failed('a'), name: 'Brief', prompt_preview: 'Private instructions' }
  const runner = {
    job_id: 'r',
    name: 'Task prep',
    prompt_preview: 'Work through Tasks prep.',
    last_status: 'error',
  }
  const client = (socket: string) => ({
    async request(_method: string, params: { profile?: string }) {
      calls.push([socket, params.profile])
      if (params.profile === 'juno') throw Error('Sample failure')
      if (socket === 'wren') return { success: true, jobs: [job('own')] }
      return { success: true, jobs: [row, runner], ...(params.profile === 'ivy' ? { scoped: 'ivy' } : {}) }
    },
  })
  const reads = await hermesJobs({ client, profiles } as never, [
    'default',
    'ivy',
    'wren',
    'juno',
    'ivy',
    'unknown',
  ])
  const found = new Map(reads.map((r) => [r.profile, r.jobs]))
  assert.deepEqual(found.get('ivy'), [failed('a')])
  assert.deepEqual(found.get('default'), [failed('a')])
  assert.deepEqual(found.get('wren'), [job('own')])
  assert.equal(found.has('juno'), true)
  assert.equal(found.get('juno'), undefined)
  assert.equal(found.has('unknown'), false)
  assert.deepEqual(
    calls.filter((call) => (call as string[])[0] !== 'default'),
    [['wren', undefined]],
  )
  await assert.rejects(hermesJobs({ client, profiles } as never, 'ivy'), /Choose the Bots/)
})

test('an older gateway is asked for other Bots only until it shows that it ignores them', async () => {
  const ids = ['default', ...Array.from({ length: 11 }, (_, i) => 'bot' + i)]
  const calls: string[] = []
  const client = (socket: string) => ({
    async request() {
      calls.push(socket)
      return { success: true, jobs: [job(socket)] }
    },
  })
  const reads = await hermesJobs(
    { client, profiles: { rows: new Map(ids.map((id) => [id, {}])) } } as never,
    ids,
  )
  assert.deepEqual(
    new Map(reads.map((r) => [r.profile, r.jobs![0].job_id])),
    new Map(ids.map((id) => [id, id])),
  )
  // Four at a time, so at most the first four reached the primary Bot.
  assert.ok(calls.filter((socket) => socket === 'default').length <= 4)
  for (const id of ids.slice(1)) assert.equal(calls.filter((socket) => socket === id).length, 1)
})

test('OpenClaw jobs are read once and grouped by agent', async () => {
  const wire = {
    valid: () => true,
    async request() {
      return {
        jobs: [
          {
            id: 'a',
            agentId: 'nova',
            enabled: true,
            state: {
              nextRunAtMs: now + 3600_000,
              lastRunAtMs: now - 3600_000,
              lastRunStatus: 'error',
              lastError: 'Sample failure',
            },
          },
          { id: 'b', enabled: false, state: { lastStatus: 'error' } },
          {
            id: 'c',
            enabled: true,
            state: { lastStatus: 'error', lastRunAtMs: now - 3600_000, runningAtMs: now - 1000 },
          },
        ],
      }
    },
  }
  const reads = await clawJobs(wire as never, ['main', 'nova'], 'main')
  const rows: JobRows = new Map(reads.map(({ profile, jobs }) => [profile, { jobs: jobs!, at: now }]))
  assert.equal(jobCount(rows, {}, [], 'whenFixed', ['nova']), 1)
  assert.equal(jobCount(rows, {}, [], 'whenFixed', ['main']), 0)
  assert.equal(clawJobFacts({ id: 'd', state: { nextRunAtMs: 'x' } }).next_run_at, undefined)
  assert.deepEqual(jobFacts({ job_id: 'x', prompt_preview: 'Private', name: 'Brief' }), { job_id: 'x' })
})

test('the upcoming list joins every Bot’s jobs: running, failed, late, then the next due', async () => {
  const { upcomingJobs } = await import('../src/shared/jobAttention')
  const row = (id: string, extra: object = {}) =>
    ({ name: id, last_status: 'ok', next_run_at: '2026-11-20T13:00:00Z', ...extra, job_id: id }) as never
  const lists = [
    {
      profile: 'otto',
      jobs: [
        row('soon', { next_run_at: '2026-11-20T12:30:00Z' }),
        row('paused', { state: 'paused' }),
        row('late', { next_run_at: '2026-11-20T11:00:00Z' }),
        row('someday', { next_run_at: null }),
      ],
    },
    {
      profile: 'ivy',
      jobs: [
        row('broken', { last_status: 'error', last_run_at: '2026-11-20T11:00:00Z' }),
        row('busy', { bot_working: 'queued' }),
        row('done', { state: 'completed' }),
        row('off', { enabled: false }),
        row('later'),
      ],
    },
  ]
  const rows = upcomingJobs(lists, {}, now)
  assert.deepEqual(
    rows.map((r) => r.profile + '/' + r.job.job_id),
    ['ivy/busy', 'ivy/broken', 'otto/late', 'otto/soon', 'ivy/later', 'otto/someday'],
  )
  assert.deepEqual(
    rows.slice(0, 4).map((r) => [r.running, r.failed, r.overdue]),
    [
      [true, false, false],
      [false, true, false],
      [false, false, true],
      [false, false, false],
    ],
  )
  // A failure dismissed on this Mac goes back among the others.
  const key = jobKey('ivy', 'broken')
  const { dismissal } = jobAttention(lists[1].jobs[0], now)
  assert.equal(upcomingJobs(lists, { [key]: dismissal }, now)[1].job.job_id, 'late')
})

test('running jobs are counted for the icon, per Bot, and a finished claim is not running', () => {
  const out = job('a', { latest_run_status: 'running', latest_run_claimed_at: '2026-11-20T11:59:00Z' })
  const rows: JobRows = new Map([
    ['otto', { jobs: [out, job('b'), job('c', { bot_working: 'queued' })], at: now }],
    [
      'ivy',
      {
        jobs: [
          { ...out, enabled: false },
          job('d', { latest_run_status: 'running', latest_run_claimed_at: '2026-11-20T10:00:00Z' }),
        ],
        at: now,
      },
    ],
  ])
  assert.equal(jobsRunning(rows), 2)
  assert.equal(jobsRunning(rows, ['ivy', 'gone']), 0)
})
