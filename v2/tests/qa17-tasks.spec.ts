import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { addonTask, hasTasks, taskAction } from './support/tasks'

test.use({ withAgent: true, withTasks: true })
test.skip(!hasTasks, 'Requires the local Hermes Tasks add-on')

async function studio(page: Page) {
  // Set the fixture zone before the new renderer reads preferences. Startup
  // writes from the previous document can race a change just before reload.
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem('hq.settings', JSON.stringify({ ...prefs, timezone: 'America/Chicago' }))
  })
  await page.reload()
  await jasper(page)
  await page.clock.setFixedTime(new Date('2027-03-12T19:00:00Z'))
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const panel = page.getByRole('main', { name: 'Tasks', exact: true })
  const action = (name: string) => panel.getByRole('button', { name, exact: true })
  const field = (name: string) => panel.getByLabel(name, { exact: true })
  const read = () => page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
  return { rail, panel, action, field, read }
}

test('preview, assign and plan a weekly task with steps across the spring clock change', async ({
  hq: { page, server, resize },
}, info) => {
  test.slow()
  await resize(1440, 900)
  const { rail, panel, action, field, read } = await studio(page)
  const choice = (name: string) => panel.getByRole('combobox', { name, exact: true })
  const draft = page.locator('#composer')
  await draft.fill('Keep the paper notes here')
  await rail.getByRole('button', { name: 'More', exact: true }).press('Enter')
  const more = page.getByRole('group', { name: 'More destinations' })
  await more.getByRole('button', { name: 'Pin Tasks', exact: true }).click()
  await more.getByRole('button', { name: 'Tasks', exact: true }).press('Enter')
  await action('New list').click()
  await field('List name').fill('Paper proofs')
  await field('List name').press('Enter')
  const title = field('Task title')
  await expect(title).toBeFocused()
  await title.fill('Send weekly report')
  await expect(action('Use details')).toHaveCount(0)
  const words = 'Check 2 proofs every Sunday at 9am #Press #press !high'
  await title.fill(words)
  await action('Keep as typed').press('Enter')
  await expect(title).toHaveValue(words)
  await expect(action('Use details')).toHaveCount(0)
  await title.fill(words + ' ')
  await expect(panel.locator('.task-preview')).toContainText('Check 2 proofs')
  await expect(panel.locator('.task-preview')).toContainText('weekly · High priority · #Press')
  await page.screenshot({ path: info.outputPath('weekly-preview.png'), scale: 'css' })
  await action('Use details').press('Enter')
  await expect(title).toHaveValue('Check 2 proofs')
  await expect(field('Due date')).toHaveValue('2027-03-14')
  await expect(field('Due time')).toHaveValue('09:00')
  await expect(choice('Repeat')).toHaveValue('weekly')
  await expect(choice('Priority')).toHaveValue('1')
  await expect(field('Tags')).toHaveValue('Press')
  await choice('Assigned to').selectOption('together')
  await expect(choice('Bot')).toHaveValue('jasper')
  await choice('Bot').selectOption('atlas')
  await choice('Reminder').selectOption('15')
  await action('Add step').click()
  await field('Step title').fill('Select paper')
  await action('Add step').click()
  await field('Step title').last().fill('Compare color')
  await field('Step owner').last().selectOption('bot')
  await action('Move step 2 up').click()
  await field('Compare color · Atlas').check()
  await action('Add task').press('Enter')
  const row = panel.getByRole('button', { name: /^Open Check 2 proofs/ })
  await expect(row).toContainText('With Atlas')
  await expect(row).toContainText('1/2 steps')
  const list = await read()
  const proof = list.tasks.find((t) => t.title === 'Check 2 proofs')!
  expect(proof).toMatchObject({
    status: 'open',
    who: 'together',
    bot: 'atlas',
    section: list.sections!.find((s) => s.name === 'Paper proofs')!.id,
    due: '2027-03-14T09:00:00-05:00',
    alert: 15,
    repeat: 'weekly',
    tags: ['Press'],
    priority: 1,
    steps: [
      { title: 'Compare color', who: 'bot', done: true },
      { title: 'Select paper', who: 'me', done: false },
    ],
  })
  await page.evaluate(() =>
    window.hq.call('taskCreate', {
      profile: 'jasper',
      fields: { title: 'Review proofs independently', due: '2027-03-14' },
    }),
  )
  await taskAction(page, 'Refresh tasks')
  await action('Upcoming').press('Enter')
  await expect(action('Sun 2027-03-14, 2 tasks')).toBeVisible()
  await action('Sort and filter tasks').click()
  await field('Filter by Bot').selectOption('atlas')
  await action('Sun 2027-03-14, 1 task').press('Enter')
  await expect(row).toBeVisible()
  await expect(panel).not.toContainText('Review proofs independently')
  await action('Complete Check 2 proofs').press('Enter')
  await expect(row).toHaveCount(0)
  await expect(action('Sun 2027-03-14, 0 tasks')).toHaveAttribute('aria-pressed', 'true')
  await action('Next week').press('Enter')
  await expect(action('Sun 2027-03-21, 1 task')).toHaveAttribute('aria-pressed', 'true')
  await expect(row).toContainText('0/2 steps')
  const rolled = (await read()).tasks.find((t) => t.id === proof.id)!
  expect(rolled).toMatchObject({
    status: 'open',
    section: proof.section,
    due: '2027-03-21T09:00:00-05:00',
    alert: 15,
    repeat: 'weekly',
    steps: proof.steps!.map((step) => ({ ...step, done: false })),
  })
  expect(rolled.rev).toBeGreaterThan(proof.rev)
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await expect(draft).toHaveValue('Keep the paper notes here')
  await rail.getByRole('button', { name: 'Tasks', exact: true }).press('Enter')
  await action('Paper proofs').click()
  await expect(row).toContainText('0/2 steps')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('bulk rescheduling is atomic in a clock gap and preserves the second 1:30 in a repeated hour', async ({
  hq: { page, resize },
}, info) => {
  const { rail, panel, action, field, read } = await studio(page)
  const rows = await page.evaluate(async () => {
    const add = (title: string, due: string) =>
      window.hq.call('taskCreate', {
        profile: 'jasper',
        fields: { title, due, alert: 30, section: 'design' },
      })
    return [
      await add('Keep second hour', '2027-11-07T01:30:00-06:00'),
      await add('Keep early shift', '2027-11-06T02:30:00-05:00'),
      await add('Keep date only', '2027-03-13'),
    ]
  })
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await rail.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Tasks')
  await search.press('Enter')
  await panel.getByRole('searchbox', { name: 'Search all tasks' }).fill('Keep ')
  async function selectAll(operation: string) {
    await taskAction(page, 'Select tasks')
    await action('Select all shown').click()
    await expect(panel).toContainText('3 selected')
    await field('Bulk action').selectOption(operation)
  }
  async function apply() {
    await action('Apply').press('Enter')
    await expect(field('Bulk action')).toHaveCount(0)
  }
  await selectAll('date')
  await field('Reschedule to').fill('2027-03-14')
  await action('Apply').press('Enter')
  const warning = panel.getByRole('alert')
  await expect(warning).toContainText(/clock change skips .*2:30.*“Keep early shift”/)
  await expect(field('Reschedule to')).toHaveAccessibleDescription(/Choose another day/)
  await expect(field('Reschedule to')).toHaveAttribute('aria-invalid', 'true')
  const selected = async () => {
    const list = await read()
    return rows.map((item) => list.tasks.find((t) => t.id === item.id)!)
  }
  expect(await selected()).toEqual(rows)
  await warning.scrollIntoViewIfNeeded()
  expect(await panel.locator('.work-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await page.screenshot({ path: info.outputPath('bulk-clock.png'), scale: 'css' })
  await field('Reschedule to').fill('2027-11-07')
  await expect(warning).toBeHidden()
  await apply()
  const changed = await selected()
  expect(changed.map((t) => t.due)).toEqual([
    '2027-11-07T01:30:00-06:00',
    '2027-11-07T02:30:00-06:00',
    '2027-11-07',
  ])
  expect(changed.every((t) => t.alert === 30 && t.section === 'design')).toBe(true)
  const reminders = await page.evaluate(() =>
    window.hq.call('taskReminders', { profile: 'atlas', previews: false }),
  )
  expect(reminders).toContainEqual({ id: rows[0].id, due: rows[0].due, title: '', alert: 30 })

  await selectAll('priority')
  await field('New priority').selectOption('1')
  await apply()
  await selectAll('move')
  await field('Move to list').selectOption('')
  await apply()
  await action('Complete Keep date only').click()
  await expect(action('Reopen Keep date only')).toBeEnabled()
  const closed = (await selected())[2]
  await selectAll('complete')
  await apply()
  const completed = await selected()
  expect(completed.every((t) => t.status === 'done')).toBe(true)
  expect(completed[2]).toEqual(closed)
  await selectAll('open')
  await apply()
  const reopened = await selected()
  expect(reopened.map((t) => t.due)).toEqual(changed.map((t) => t.due))
  for (const task of reopened)
    expect(task).toMatchObject({ section: null, priority: 1, alert: 30, status: 'open' })
})

test('a task created in the editor keeps its calendar time when another client checks it off', async ({
  hq: { page, dir },
}) => {
  const { rail, panel, action, field, read } = await studio(page)
  await rail.getByRole('button', { name: 'More', exact: true }).press('Enter')
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .press('Enter')
  await field('Task title').fill('Check samples tomorrow at 9:15am every day')
  await action('Use details').press('Enter')
  await action('Add task').press('Enter')
  await expect(field('Task title')).toHaveValue('')
  const task = (await read()).tasks.find((row) => row.title === 'Check samples')!
  expect(task.due).toBe('2027-03-13T09:15:00-06:00')
  addonTask(join(dir, '.hermes'), task.id, { status: 'done' })
  await taskAction(page, 'Refresh tasks')
  await action('Upcoming').press('Enter')
  await action('Sun 2027-03-14, 1 task').press('Enter')
  await panel.getByRole('button', { name: /^Open Check samples/ }).press('Enter')
  await expect(field('Due date')).toHaveValue('2027-03-14')
  await expect(field('Due time')).toHaveValue('09:15')
})
