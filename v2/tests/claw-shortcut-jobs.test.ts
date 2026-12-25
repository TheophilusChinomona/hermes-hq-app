import assert from 'node:assert/strict'
import test from 'node:test'
import { workbench } from './support/claw-tools'
import { allowsRead } from '../src/shared/readOnly'

function fixture() {
  const job: Record<string, unknown> = {
    id: 'paper',
    name: 'Morning paper',
    agentId: 'main',
    enabled: false,
    schedule: { kind: 'cron', expr: '0 8 * * *' },
  }
  const entries: Record<string, unknown>[] = [
    { jobId: 'paper', runId: 'r1', runAtMs: 1000, status: 'ok', summary: 'Yesterday' },
  ]
  const a = workbench({
    'agents.list': () => ({ defaultId: 'main', agents: [{ id: 'main' }, { id: 'maple' }] }),
    'cron.list': () => ({
      jobs: [
        job,
        { id: 'loose', name: 'No owner' },
        { id: 'other', name: 'Maple job', agentId: 'maple' },
        { name: 'No id' },
      ],
    }),
    'cron.get': () => ({ job }),
    'cron.run': () => ({ ok: true, runId: 'r2' }),
    'cron.runs': () => ({ entries }),
  })
  return { ...a, job, entries }
}
const run = { action: 'run', profile: 'main', id: 'paper', wait: true } as const

test('Shortcuts lists each OpenClaw job once under its owner, paused ones included', async () => {
  const { service } = fixture()
  assert.deepEqual((await service.job({ action: 'choices', profile: 'main' })).choices, [
    { id: 'paper', profile: 'main', name: 'Morning paper' },
    { id: 'loose', profile: 'main', name: 'No owner' },
    { id: 'other', profile: 'maple', name: 'Maple job' },
  ])
})
test('a run is forced once, names its earlier runs, and reads only this job’s results', async () => {
  const { service, sent, entries } = fixture()
  const started = await service.job(run)
  assert.deepEqual(sent('cron.run'), [{ id: 'paper', mode: 'force' }])
  assert.deepEqual(
    [started.name, started.runId, started.seen, started.readable],
    ['Morning paper', 'r2', ['r1'], true],
  )
  entries.unshift(
    { jobId: 'other', runId: 'r2', summary: 'Not ours' },
    { jobId: 'paper', runId: 'r2', ts: 9000, durationMs: 4000, status: 'running' },
  )
  const { runs } = await service.job({ action: 'runs', profile: 'main', id: 'paper' })
  assert.deepEqual(runs, [
    { key: 'r2', runId: 'r2', started: 5000, active: true, text: 'Running' },
    { key: 'r1', runId: 'r1', started: 1000, active: false, text: 'Yesterday' },
  ])
})
test('a changed owner, a run in progress, a missing grant and an unclear answer all stop with their own words', async () => {
  const a = fixture()
  await assert.rejects(a.service.job({ ...run, profile: 'maple' }), /This job changed/)
  await assert.rejects(a.service.job({ ...run, id: 'gone' }), /This job changed/)
  a.job.state = { runningAtMs: 5 }
  await assert.rejects(a.service.job(run), /already running/)
  delete a.job.state
  a.state.admin = false
  await assert.rejects(a.service.job(run), /administrator access/)
  a.state.admin = true
  a.state.writable = false
  await assert.rejects(a.service.job(run), /administrator access/)
  a.state.writable = true
  assert.equal(a.sent('cron.run').length, 0)
  for (const [reply, words] of [
    [{ ran: false }, /didn’t confirm/],
    [{}, /didn’t confirm/],
    [{ ok: true, jobId: 'other' }, /didn’t confirm/],
    [{ ok: false }, /didn’t confirm/],
  ] as const) {
    a.methods['cron.run'] = () => ({ ...reply })
    await assert.rejects(a.service.job(run), words)
  }
  a.methods['cron.run'] = () => {
    throw Error('timed out')
  }
  await assert.rejects(a.service.job(run), /couldn’t confirm whether/)
  // Without run history the job still starts, and nothing claims to know its result.
  a.methods['cron.run'] = () => ({ queued: true })
  delete a.methods['cron.runs']
  assert.deepEqual([(await a.service.job(run)).readable], [false])
  assert.equal(allowsRead('clawJob', run), false)
  assert.equal(allowsRead('clawJob', { action: 'runs' }), true)
})
