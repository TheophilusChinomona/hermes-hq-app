import { test, expect } from './support/fixture'
import { gateway, openStudio, sid } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'

test('Live activity follows tool calls, filters them and inspects a run', async ({ hq }, info) => {
  test.skip(process.platform !== 'darwin')
  const studio = await gateway(false)
  try {
    Object.assign(studio.methods, {
      'audit.run.inspect': ({ runId }: { runId: string }) => ({
        run: { status: 'started', toolName: 'Run ' + runId },
      }),
    })
    const page = await openStudio(hq, studio, true)
    const { click, open } = toolbox(page)
    await open('OpenClaw Activity')
    await click('Live activity')
    await expect(page.getByText('New activity appears here while this view is open.')).toBeVisible()
    const tool = (call: string, phase: string, name: string, extra = {}) =>
      studio.event('agent', {
        runId: 'r1',
        sessionKey: sid,
        stream: 'tool',
        data: { toolCallId: call, phase, name, ...extra },
      })
    tool('a', 'start', 'read_file', { summary: 'notes.md' })
    tool('b', 'start', 'press_check')
    const rows = page.locator('.claw-feed-row')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('press_check')
    tool('a', 'result', 'read_file', { isError: true, error: 'No such file' })
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('No such file')
    await page.getByLabel('Filter by status').selectOption('error')
    await expect(rows).toHaveCount(1)
    await page.screenshot({ path: info.outputPath('feed.png') })
    await page.getByLabel('Filter by status').selectOption('all')
    await page.getByLabel('Filter by tool').selectOption('press_check')
    await expect(rows).toHaveCount(1)
    await click('Expand all')
    await click('Collapse all')
    await click('Clear activity entries')
    await expect(rows).toHaveCount(0)
    tool('c', 'start', 'write_file')
    await expect(rows).toHaveCount(1)
    await rows.first().click()
    await expect(page.locator('.claw-panel')).toContainText('r1 · started')
    // Going back finds the feed as it was left, with the cleared calls still cleared.
    tool('d', 'start', 'fold_paper')
    await page.locator('.claw-navigation').getByRole('button', { name: 'Live activity' }).click()
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('fold_paper')
  } finally {
    studio.close()
  }
})

test('A job is built from pickers, copied, and its run and notes open', async ({ hq }, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    const jobs: Record<string, any>[] = [
      {
        id: 'other',
        name: 'Ink order',
        agentId: 'maple',
        enabled: true,
        schedule: { kind: 'cron', expr: '0 8 * * *' },
        sessionTarget: 'isolated',
        wakeMode: 'now',
        payload: { kind: 'agentTurn', message: 'Order ink' },
      },
    ]
    let notes = 'Forty sheets left'
    Object.assign(studio.methods, {
      'cron.list': () => ({ jobs }),
      'cron.get': ({ id }: { id: string }) => ({ job: jobs.find((j) => j.id === id) }),
      'cron.add': (job: Record<string, unknown>) => {
        jobs.push({ id: 'new' + jobs.length, ...job })
        return { job: jobs.at(-1) }
      },
      'cron.status': () => ({ enabled: true, jobs: jobs.length }),
      'channels.status': () => ({ channelOrder: ['sample'], channelLabels: { sample: 'Sample chat' } }),
      'cron.runs': () => ({
        entries: [
          {
            jobId: 'other',
            jobName: 'Ink order',
            runId: 'r1',
            status: 'ok',
            summary: 'Ordered',
            runAtMs: Date.now() - 60000,
          },
        ],
      }),
      'cron.history': () => ({ messages: [{ role: 'assistant', content: 'Two bottles ordered' }] }),
      'cron.scratch.get': () => ({ scratch: { content: notes }, currentRevision: 1, maxBytes: 4000 }),
      'cron.scratch.set': ({ content }: { content: string }) => {
        notes = content
        return { ok: true, currentRevision: 2 }
      },
    })
    const page = await openStudio(hq, studio, true)
    const { click, item, open } = toolbox(page)
    await open('Manage scheduled jobs')
    await click('New job')
    await page.getByLabel('Frequency').selectOption('once')
    const once = page.getByLabel('Date and time')
    await once.click({ position: { x: 14, y: 12 } })
    await page.keyboard.type('12252027')
    await expect(once).toHaveValue(/^2027-12-25T/)
    await page.getByLabel('Frequency').selectOption('weekly')
    await page.getByRole('button', { name: 'Friday', exact: true }).click()
    await page.getByLabel('Time', { exact: true }).fill('08:30')
    await page.getByLabel('Cron time zone').fill('America/Chicago')
    await expect(page.getByText(/First run · /)).toBeVisible()
    await page.getByLabel('Runs in').selectOption('current')
    await page.getByLabel('Instructions').fill('Count the paper')
    await page.getByLabel('Model', { exact: true }).selectOption('sample/proofreader')
    await page.getByLabel('Thinking level').selectOption('high')
    await expect(page.getByLabel('Channel', { exact: true })).toHaveCount(0)
    await page.getByLabel('Delivery', { exact: true }).selectOption('announce')
    await page.getByLabel('Channel', { exact: true }).selectOption('sample')
    await page.getByLabel('Recipient or HTTPS webhook').fill('studio')
    await page.getByLabel('Channel', { exact: true }).selectOption('last')
    await expect(page.getByLabel('Recipient or HTTPS webhook')).toHaveValue('')
    await page.locator('.claw-days').scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('form.png') })
    await click('Review changes')
    await click('New job')
    await expect(page.getByText('Scheduled job created.')).toBeVisible()
    expect(jobs[1]).toMatchObject({
      name: 'Count the paper',
      schedule: { kind: 'cron', expr: '30 8 * * 1,5', tz: 'America/Chicago' },
      sessionTarget: 'current',
      payload: { model: 'sample/proofreader', thinking: 'high' },
      delivery: { mode: 'announce', channel: 'last' },
    })
    await item('Count the paper').click()
    await click('Clone job')
    await expect(page.getByLabel('Job name')).toHaveValue('Count the paper (Copy)')
    await click('Cancel')
    await item('Job scratchpad').click()
    await click('Edit scratchpad')
    await page.getByLabel('Scratchpad', { exact: true }).fill('Ten sheets left')
    await click('Review changes')
    await click('Edit scratchpad')
    await expect(page.getByText('Ten sheets left')).toBeVisible()
    await click('Scheduled job')
    await click('Manage scheduled jobs')
    await item('Scheduler status and all runs').click()
    await expect(page.getByText('Enabled · 2 jobs')).toBeVisible()
    await page.getByText(/^OK · Ink order/).click()
    await expect(page.getByText('Two bottles ordered')).toBeVisible()
    await page.screenshot({ path: info.outputPath('run.png') })
    await click('Cron runs and status')
    await click('Manage scheduled jobs')
    await item('All Bots').click()
    await expect(
      page
        .locator('.claw-panel')
        .getByText(/Maple/)
        .first(),
    ).toBeVisible()
    await page.screenshot({ path: info.outputPath('all.png') })
  } finally {
    studio.close()
  }
})
