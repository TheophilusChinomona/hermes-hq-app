import type { JobFields } from '../src/shared/jobs'
import { expect, jasper, test } from './support/fixture'

type Call = [method: string, query: unknown]
const prompt =
  '# Labels\n\nCheck the **label printer** every morning.\n\n' +
  Array.from({ length: 14 }, (_, i) => `- Shelf ${i + 1} needs a label`).join('\n')

test('Jobs reads schedule words, shows the next run and whole prompt, runs finished work again and brings a problem back', async ({
  hq: { app, page, server, resize },
}, info) => {
  const row = (job_id: string, name: string, more: object) => ({
    job_id,
    name,
    enabled: true,
    state: 'scheduled',
    schedule: '0 9 * * *',
    prompt_preview: 'Labels. Check the label printer',
    deliver: 'inbox',
    last_run_at: '2026-12-01T09:00:00Z',
    next_run_at: '2036-01-01T09:00:00Z',
    ...more,
  })
  server.jobs.set('jasper', [
    row('labels', 'Label check', {}),
    row('busy', 'Proof check', {
      latest_run_status: 'running',
      latest_run_claimed_at: '2026-12-02T09:00:00Z',
      last_status: 'error',
      last_error: 'Old trouble',
    }),
    row('fail', 'Paper order', { last_status: 'error', last_error: 'The shop did not answer' }),
    row('fail2', 'Ink order', { last_status: 'error', last_error: 'No ink' }),
    row('shelves', 'Count shelves', { prompt_preview: '', script: 'count_shelves.py' }),
    row('once', 'Send the parcel', {
      state: 'completed',
      enabled: false,
      schedule: 'once at 2026-12-01 09:00',
      next_run_at: null,
    }),
  ])
  const saved: {
    fields?: Partial<JobFields>
    action: string
    profile: string
    id?: string
    again?: boolean
  }[] = []
  await jasper(page)
  const win = await app.browserWindow(page)
  await win.evaluate(({ webContents }, prompt) => {
    const calls: unknown[] = []
    ;(globalThis as unknown as { jobCalls: unknown[] }).jobCalls = calls
    // The renderer still talks to the fixture gateway. Only this Mac's own scheduler is stood in for.
    webContents.ipc.handle('hq:call', (_event: unknown, ...[method, query]: Call) => {
      if (method !== 'jobDetails') return
      const q = query as { action: string; id?: string }
      if (['create', 'update', 'run'].includes(q.action)) calls.push(q)
      // Only Jasper and Atlas have this blueprint, each with its own fields.
      if (q.action === 'catalog')
        return {
          blueprints:
            (q as { profile?: string }).profile === 'tulip'
              ? []
              : [
                  {
                    key: 'agenda',
                    title: 'Agenda',
                    revision: String((q as { profile?: string }).profile),
                    description: 'Plans a day',
                    fields: [
                      {
                        name: 'team',
                        label: 'Team',
                        type: 'text',
                        options: [],
                        optional: false,
                        strict: false,
                      },
                      ...((q as { profile?: string }).profile === 'atlas'
                        ? [
                            {
                              name: 'room',
                              label: 'Room',
                              type: 'text',
                              default: 'Hall',
                              options: [],
                              optional: false,
                              strict: false,
                            },
                          ]
                        : []),
                    ],
                  },
                ],
          targets: [
            ['telegram', 'Telegram'],
            ['bot-chat:atlas', 'Bot Chat (atlas)'],
          ],
          needsHome: [['discord', 'Discord']],
        }
      if (q.action === 'builtins') return { blueprints: [] }
      if (q.action === 'create') return { id: 'made' }
      if (q.action === 'working') return { working: [{ profile: 'jasper', id: 'shelves' }] }
      if (q.action === 'update' || q.action === 'run') return { id: q.id, dispatch: 'claimed' }
      if (q.action === 'runs')
        return {
          runs: [
            {
              id: 'cron_output:labels:2026-12-01_09-00-00',
              started: 1796115600,
              title: '',
              preview: 'Two are missing',
              state: '',
              session: false,
              output: true,
            },
          ],
        }
      if (q.action === 'output')
        return {
          output:
            '# Run\n\n## Prompt\nCheck the printer\n\n## Response\n\n| Shelf | Label |\n| --- | --- |\n| One | **Missing** |\n',
        }
      if (q.id === 'shelves')
        return {
          id: q.id,
          revision: 'r1',
          scriptOnly: true,
          job: {
            name: 'Count shelves',
            prompt: '',
            schedule: '0 9 * * *',
            deliver: 'local',
            model: '',
            provider: '',
          },
        }
      return {
        id: q.id,
        revision: 'r1',
        scriptOnly: false,
        hasScript: false,
        skills: [],
        fallbacks: [],
        timezone: 'UTC',
        job: {
          name: q.id === 'once' ? 'Send the parcel' : 'Label check',
          prompt,
          schedule: q.id === 'once' ? '2026-12-01T09:00:00' : '0 9 31 * *',
          deliver: 'inbox',
          model: '',
          provider: '',
        },
      }
    })
  }, prompt)
  const calls = () => app.evaluate(() => (globalThis as unknown as { jobCalls: typeof saved }).jobCalls)
  await page.evaluate(() => {
    localStorage.setItem('hq.showInputOutsideChats', 'true')
    navigator.clipboard.writeText = async (text) => {
      document.body.dataset.copied = text
    }
  })
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'Jobs', exact: true })
    .click()
  const jobs = page.locator('.jobs-workspace')
  const summary = (name: string) => jobs.locator('.job-summary').filter({ hasText: name })
  const button = (name: string) => jobs.getByRole('button', { name, exact: true })
  await expect(summary('Proof check')).toContainText('Running')
  await expect(summary('Proof check')).not.toContainText('!')

  // The Bot is still working on this one's result, so it may run again meanwhile.
  await expect(summary('Count shelves')).toContainText('Running')
  await summary('Count shelves').click()
  await expect(jobs.locator('.job-details')).toContainText('Script · count_shelves.py')
  await expect(button('Run now')).toBeEnabled()
  await summary('Count shelves').click()
  await summary('Proof check').click()
  await expect(button('Run now')).toBeDisabled()
  await summary('Proof check').click()

  // The whole prompt, with its formatting, and the saved output with its result first.
  await summary('Label check').click()
  const text = jobs.getByRole('region', { name: 'Prompt' })
  await expect(text.getByRole('heading', { name: 'Labels' })).toBeVisible()
  await expect(text.locator('strong')).toHaveText('label printer')
  await jobs.getByRole('button', { name: 'More · Prompt' }).click()
  await text.getByText('Shelf 14 needs a label').scrollIntoViewIfNeeded()
  await expect(text.getByText('Shelf 14 needs a label')).toBeInViewport()
  await button('History').click()
  await button('View output').click()
  const output = jobs.getByRole('region', { name: 'Saved output' })
  await expect(output.getByRole('cell', { name: 'Missing' })).toBeVisible()
  await expect(output.getByRole('heading', { level: 2 })).toHaveText(['Response', 'Prompt'])
  await page.screenshot({ path: info.outputPath('output.png'), scale: 'css' })
  await jobs.locator('.job-history').getByRole('button', { name: 'Copy', exact: true }).last().click()
  await expect(page.locator('body')).toHaveAttribute('data-copied', /^# Run\n\n## Response/)
  await summary('Label check').click()

  // Every failure at once, then one of them back.
  await button('Dismiss 2 Failures').click()
  const dialog = page.getByRole('dialog', { name: 'Dismiss 2 Failures?' })
  await expect(dialog).toContainText('New failures and overdue runs still appear.')
  await dialog.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(button('Dismiss 2 Failures')).toHaveCount(0)
  await summary('Paper order').click()
  await button('Restore Failure Alert').click()
  await expect(button('Dismiss Failure')).toBeVisible()
  await expect(button('Dismiss issue')).toBeVisible()
  await summary('Paper order').click()

  // A finished job runs once more, and a new time turns it back on.
  await summary('Send the parcel').click()
  await button('Run now').click()
  await expect(jobs.getByRole('group', { name: 'Run job now' })).not.toContainText('stay paused')
  await button('Confirm run').click()
  await expect
    .poll(async () => (await calls()).at(-1))
    .toMatchObject({ action: 'run', id: 'once', again: true })
  await summary('Send the parcel').click()
  await button('Edit').click()
  await jobs.getByLabel('Date', { exact: true }).fill('2036-02-05')
  await expect(jobs.locator('.job-preview')).toContainText('Once on Tue, Feb 5 at 9:00')
  server.jobs.get('jasper')!.find((job) => job.job_id === 'once')!.schedule = 'once at 2036-02-05 09:00'
  await button('Save changes').click()
  await expect
    .poll(async () => (await calls()).at(-1))
    .toMatchObject({ action: 'update', fields: { schedule: '2036-02-05T09:00:00' } })
  await expect
    .poll(() =>
      server.calls
        .filter((c) => c.method === 'cron.manage' && c.params.action === 'resume')
        .map((c) => c.params.name),
    )
    .toEqual(['once'])

  await summary('Label check').click()
  await button('Edit').click()
  const preview = jobs.locator('.job-preview')
  await expect(preview).toContainText('Monthly on day 31 at 9:00')
  await expect(preview).toContainText('Next run: ')
  await expect(preview).toContainText('Months without day 31 skip this run.')
  await button('Cancel').click()

  // A blueprint follows to a Bot that has it, with what was filled in.
  await button('New job').click()
  await jobs.getByLabel('Blueprint', { exact: true }).selectOption('agenda')
  await jobs.getByLabel('Team').fill('South')
  await jobs.getByLabel('Bot', { exact: true }).selectOption('atlas')
  await expect(jobs.getByLabel('Room')).toHaveValue('Hall')
  await expect(jobs.getByLabel('Team')).toHaveValue('South')
  await jobs.getByLabel('Bot', { exact: true }).selectOption('tulip')
  await expect(page.getByText('Tulip doesn’t have this blueprint.')).toBeVisible()
  await expect(jobs.getByLabel('Instructions for Tulip')).toBeVisible()
  await button('Cancel').click()

  // Words, the menu, another Bot, a name from the prompt and two places.
  const field = page.locator('.page-action-field')
  await field.getByRole('textbox').fill('Water the plants every evening at 7')
  const when = field.getByRole('button', { name: /^Set Schedule/ })
  await expect(when).toContainText('Every day at 7:00')
  await when.click()
  await expect(page.getByRole('menuitemradio', { name: 'Daily' })).toHaveAttribute('aria-checked', 'true')
  await page.screenshot({ path: info.outputPath('schedule-menu.png'), scale: 'css' })
  await page.getByRole('menuitemradio', { name: 'Weekdays' }).click()
  await expect(when).toContainText('Weekdays at 7:00')
  await when.click()
  await page.getByRole('menuitem', { name: 'Keep Words in Prompt' }).click()
  await expect(when).not.toContainText('7:00')
  await when.click()
  await page.getByRole('menuitemradio', { name: 'Weekly' }).click()
  await field.getByRole('button', { name: 'Review' }).click()
  await expect(jobs.getByLabel('Instructions for Jasper')).toHaveValue('Water the plants')
  await expect(preview).toContainText('Every Monday at 9:00')
  await expect(preview).toContainText('First run: ')
  await jobs.getByLabel('Bot', { exact: true }).selectOption('atlas')
  await expect(jobs.getByLabel('Instructions for Atlas')).toHaveValue('Water the plants')
  await expect(jobs.getByLabel('Name', { exact: true })).toHaveAttribute('placeholder', 'Water the plants')
  const places = jobs.getByRole('group', { name: 'Send Results To' })
  await places.getByRole('checkbox', { name: 'Telegram' }).check()
  await expect(places).toContainText('Discord needs a home channel first')
  for (const [width, height] of [
    [1440, 910],
    [520, 500],
  ]) {
    await resize(width, height)
    await places.scrollIntoViewIfNeeded()
    expect(await jobs.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    await page.screenshot({ path: info.outputPath('editor-' + width + '.png'), scale: 'css' })
  }
  await button('Create job').click()
  await expect
    .poll(async () => (await calls()).at(-1))
    .toMatchObject({
      action: 'create',
      profile: 'atlas',
      fields: {
        name: 'Water the plants',
        prompt: 'Water the plants',
        schedule: '0 9 * * 1',
        deliver: 'bot-chat,telegram',
      },
    })
  await expect(page.getByText('Job created for Atlas.')).toBeVisible()
  await expect(button('All Bots')).toHaveAttribute('aria-pressed', 'true')
})
