import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import type { ShortcutResult } from '../src/shared/macShortcuts'

test.skip(process.platform !== 'darwin', 'Requires Mac')
test.use({ withAgent: true, withMacServices: true })

test('Run Job picks an OpenClaw job, runs it once and returns only that run’s result', async ({ hq }) => {
  const studio = await gateway(false)
  const job: Record<string, unknown> = {
    id: 'paper',
    name: 'Morning paper',
    agentId: 'maple',
    enabled: false,
    schedule: { kind: 'cron', expr: '0 8 * * *' },
  }
  const entries: Record<string, unknown>[] = [
    { jobId: 'paper', runId: 'r1', runAtMs: 1000, status: 'ok', summary: 'Yesterday' },
  ]
  Object.assign(studio.methods, {
    'cron.list': () => ({ jobs: [job] }),
    'cron.get': () => ({ job }),
    'cron.runs': () => ({ entries }),
    'cron.run': () => {
      entries.unshift({
        jobId: 'paper',
        runId: 'r2',
        runAtMs: Date.now(),
        status: 'ok',
        summary: 'Two stories today',
      })
      return { ok: true, runId: 'r2' }
    },
  })
  const run = (command: string, args = {}) =>
    hq.app.evaluate(
      (_, q) =>
        (
          globalThis as unknown as {
            testShortcut: (
              command: string,
              args: unknown,
            ) => Promise<{ result?: ShortcutResult; error?: string }>
          }
        ).testShortcut(q.command, q.args),
      { command, args },
    )
  try {
    await openStudio(hq, studio, true)
    const pick = async () => (await run('jobs')).result!.choices!.find((row) => row.name === 'Morning paper')!
    const choice = await pick()
    expect(choice.detail).toContain('Maple')
    expect(await run('runJob', { job: choice.id, wait: true })).toMatchObject({
      result: { text: 'Two stories today' },
    })
    expect((await run('runJob', { job: choice.id, wait: false })).error).toBeUndefined()
    expect(studio.calls.filter((call) => call.method === 'cron.run').map((call) => call.params)).toEqual([
      { id: 'paper', mode: 'force' },
      { id: 'paper', mode: 'force' },
    ])
    job.agentId = 'main'
    expect((await run('runJob', { job: choice.id, wait: true })).error).toContain('This job changed.')
    expect(studio.calls.filter((call) => call.method === 'cron.run')).toHaveLength(2)
  } finally {
    studio.close()
  }
})
