import { expect, jasper, test } from './support/fixture'
import { button, card, favorites, item, seed, stored } from './support/favorites'

test.use({ withAgent: true })

test('a page card opens any page of More, including one saved on iPhone, and the editor lists them all', async ({
  hq: { page },
}, info) => {
  await jasper(page)
  await seed(page, [
    item('page', 'Status', { page: 'command-center' }),
    item('page', 'Star Map', { page: 'star-map' }),
    item('page', 'Logins', { page: 'passwords' }),
    item('page', 'Board', { page: 'kanban' }),
    item('page', 'Gone', { page: 'plugin-page.old_page' }),
  ])
  await expect(card(page, 'Gone')).toContainText('This page is unavailable here.')
  for (const name of ['Status', 'Star Map', 'Logins', 'Board'])
    await expect(card(page, name)).not.toContainText('unavailable')
  await button(card(page, 'Status'), 'Status').click()
  await expect(page.locator('dialog[open]')).toContainText('Gateway maintenance')
  await page.keyboard.press('Escape')
  await button(card(page, 'Star Map'), 'Star Map').click()
  await expect(page.locator('dialog[open]')).toContainText('Star Map')
  await page.keyboard.press('Escape')
  await button(card(page, 'Status'), 'Edit Status').click()
  const editor = page.locator('dialog.qa-dialog')
  const pages = editor.getByLabel('Destination')
  await expect(pages.locator('option')).toContainText([
    'Kanban',
    'Usage',
    'Status & Maintenance',
    'Connect Apps',
    'Bot Profiles',
    'Passwords',
    'Settings',
  ])
  await expect(pages).toHaveValue('command-center')
  await editor.screenshot({ path: info.outputPath('editor.png'), scale: 'css' })
  // Saved under the id iPhone uses, so the card works on both.
  await pages.selectOption({ label: 'Passwords' })
  await button(editor, 'Save action').click()
  await expect
    .poll(async () => (await stored(page)).find((a) => a.name === 'Status'))
    .toMatchObject({ page: 'passwords', pageName: 'Passwords' })
  await button(card(page, 'Board'), 'Board').click()
  await expect(page.getByRole('main', { name: 'Kanban' })).toBeVisible()
})

test('Upcoming Jobs joins every Bot, marks a failure and retries only after confirmation', async ({
  hq: { page, server },
}, info) => {
  const next = new Date(Date.now() + 3600_000).toISOString()
  const row = (job_id: string, name: string, extra = {}) => ({
    job_id,
    name,
    enabled: true,
    state: 'scheduled',
    schedule: '0 8 * * *',
    next_run_at: next,
    last_status: 'ok',
    ...extra,
  })
  server.jobs.set('jasper', [row('a', 'Morning notes')])
  server.jobs.set('atlas', [
    row('b', 'Release check', {
      last_status: 'error',
      last_error: 'Sample failure',
      last_run_at: '2026-01-02T08:00:00Z',
    }),
    row('c', 'Paused digest', { state: 'paused' }),
  ])
  await jasper(page)
  await seed(page, [item('job-card', 'Upcoming', { bot: 'jasper', job: undefined, size: 'wide' })])
  const jobs = card(page, 'Upcoming')
  await expect(jobs.locator('.qa-job')).toHaveCount(2)
  await expect(jobs.locator('.qa-job').nth(0)).toContainText('Release check')
  await expect(jobs.locator('.qa-job').nth(0)).toContainText('Atlas · Last run failed')
  await expect(jobs.locator('.qa-job').nth(1)).toContainText('Morning notes')
  await expect(jobs).not.toContainText('Paused digest')
  await jobs.screenshot({ path: info.outputPath('jobs.png'), scale: 'css' })
  await button(jobs.locator('.qa-job').nth(0), 'Retry').click()
  await expect(button(jobs, 'Confirm run')).toBeVisible()
  await button(jobs, 'Cancel').click()
  await expect(button(jobs.locator('.qa-job').nth(1), 'Run now')).toBeVisible()
  await button(jobs, 'Release check').click()
  await expect(page.getByRole('main', { name: 'Jobs' })).toContainText('Atlas')
})

test('Browser & Screen offers both views while nothing runs, and shows a Bot whose chat is not open', async ({
  hq: { page, server },
}, info) => {
  await jasper(page)
  await seed(page, [
    item('live-peek', 'Look', { bot: 'atlas', size: 'wide' }),
    item('live-peek', 'Tiny', { bot: 'atlas', size: 'small' }),
  ])
  const look = card(page, 'Look')
  await expect(look).toContainText('No live browser')
  await expect(button(look, 'Watch Browser')).toBeEnabled()
  await expect(button(look, 'Bot Screen')).toBeEnabled()
  await expect(card(page, 'Tiny').getByRole('button', { name: 'Watch Browser' })).toHaveCount(0)
  await look.screenshot({ path: info.outputPath('idle.png'), scale: 'css' })
  // Cove's chat was never opened in this window.
  server.send('cove', 'cove-main', 'tool.start', { tool_id: 'x', name: 'computer_use', args: {} })
  await expect(look).toContainText('Computer · @cove')
  await expect(look).toContainText('Using its screen')
  await expect(button(look, 'Watch')).toBeEnabled()
  await expect(favorites(page)).toBeVisible()
})
