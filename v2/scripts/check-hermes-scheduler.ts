import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { jobOperations } from '../electron/jobs'
import type { Hermes } from '../electron/gateway'
import type { CronManageResult } from '../vendor/hermes/gateway-contract.generated'

export async function checkHermesScheduler(service: Hermes, dir: string) {
  const profile = 'default'
  assert.equal(await readFile(join(dir, '.hq-test'), 'utf8'), '1')
  assert.equal(service.profiles.rows.get(profile)?.path, join(dir, '.hermes'))
  const { jobDetails } = jobOperations(service.profiles)
  const fields = {
    name: 'Reading room hours',
    prompt: 'When does the test library close? Reply with only the time.',
    schedule: '15 9 * * 1',
    deliver: 'local',
    model: '',
    provider: '',
  }
  const { id } = await jobDetails({ profile, action: 'create', fields })
  assert.ok(id)
  const manage = async (action: 'list' | 'pause' | 'resume' | 'remove') => {
    const res = (await service.rpc(
      profile,
      'cron.manage',
      action === 'list' ? { action, include_disabled: true } : { action, name: id },
    )) as CronManageResult
    assert.ok(!res.error && res.success !== false, action + ': ' + res.error)
    return res
  }
  const current = async () => (await manage('list')).jobs?.find((job) => job.job_id === id)
  const history = async () => (await jobDetails({ profile, id, action: 'runs' })).runs ?? []
  const started = await current()
  assert.equal(started?.enabled, true)
  const before = await jobDetails({ profile, id, action: 'get' })
  await jobDetails({
    profile,
    id,
    action: 'update',
    expected: before.revision!,
    fields: { name: 'After school' },
  })
  assert.equal((await current())!.name, 'After school')
  const selected = (await jobDetails({ profile, action: 'choices' })).choices!.find((row) => row.id === id)!
  const once = async (count: number, paused: boolean) => {
    const result = await jobDetails({ profile, id, action: 'run', expected: selected.revision })
    assert.equal(result.id, id)
    assert.equal((await current())!.enabled, !paused)
    assert.equal(result.dispatch, 'claimed')
    let runs = await history()
    for (let i = 0; i < 16 && (runs.length < count || runs[0].state === 'Running'); ++i) {
      await delay(600)
      runs = await history()
    }
    assert.equal(runs.length, count, JSON.stringify(runs.map((r) => [r.state, r.output])))
    const latest = runs[0]
    const output = latest.output
      ? (await jobDetails({ profile, action: 'output', id, run: latest.id })).output
      : (await service.history({ profile, sid: latest.id, cursor: '' })).rows.findLast(
          (r) => r.role === 'assistant',
        )?.text
    assert.ok(output?.includes('library closes'), 'Expected the loopback provider response in local history')
    const state = await current()
    assert.equal(state!.enabled, !paused)
    if (paused) assert.equal(state!.state, 'paused')
    console.log(
      'Scheduler completed run ' + count + ' with the original schedule ' + (paused ? 'paused.' : 'active.'),
    )
  }
  await manage('pause')
  assert.equal((await current())?.enabled, false)
  await once(1, true)
  await manage('resume')
  assert.equal((await current())?.enabled, true)
  await once(2, false)
  await manage('remove')
  assert.equal(await current(), undefined)
  await assert.rejects(jobDetails({ profile, action: 'run', id }), /no longer exists/)
  console.log(
    'Created, edited, paused, ran, resumed and retired one recurring job on a disposable Hermes gateway.',
  )
}
