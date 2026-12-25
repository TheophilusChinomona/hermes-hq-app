import type { Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { expect, hermesResponse, jasper, test } from './support/fixture'
import { hasTasks, taskAction } from './support/tasks'

test.use({ withAgent: true, withTasks: true })
test.skip(!hasTasks, 'Requires the local Hermes Tasks add-on')

async function pickView(page: Page, name: string) {
  await page.getByRole('button', { name: /^Task views, / }).press('Enter')
  await page.getByRole('menuitem', { name: new RegExp('^' + name + '(?: |$)') }).click()
}

test('Tasks opens from More, preserves the chat and edits the shared HQ list across views', async ({
  hq: { page, resize, server },
}) => {
  test.slow() // Exercise both layouts and several writes through the installed Tasks add-on.
  await resize(1440, 900)
  await jasper(page)
  const draft = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await draft.fill('Discuss the new renderings.')
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const place = (name: string) => rail.getByRole('button', { name, exact: true })
  await place('More').press('Enter')
  const more = page.getByRole('group', { name: 'More destinations' })
  await more.getByRole('button', { name: 'Pin Tasks', exact: true }).click()
  await more.getByRole('button', { name: 'Tasks', exact: true }).press('Enter')
  const panel = page.getByRole('main', { name: 'Tasks', exact: true })
  const action = (name: string) => panel.getByRole('button', { name, exact: !name.startsWith('Open ') })
  const choice = (name: string) => panel.getByRole('combobox', { name, exact: true })
  const title = panel.getByLabel('Task title', { exact: true })
  const search = panel.getByRole('searchbox', { name: 'Search all tasks' })
  await expect(action('Open Print the review drawings')).toBeVisible({ timeout: 20000 })
  await expect(panel).toContainText('Waiting on you')
  await expect(panel).toContainText('Brushed or satin brass?')
  const header = panel.locator('.work-header')
  const heading = header.getByRole('heading', { name: 'Tasks', exact: true })
  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    for (const theme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(heading).toBeVisible()
      await expect(header).toContainText('Today')
      expect(await header.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await page.mouse.move(8, 8)
      await page.screenshot({ path: 'test-results/tasks-' + width + '-' + theme + '.png', scale: 'css' })
      expect(await panel.locator('.work-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await expect(action('Add task')).toBeInViewport()
    }
  }
  const issues = await new AxeBuilder({ page })
    .include('.tasks-workspace')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(issues.violations.filter((issue) => ['serious', 'critical'].includes(issue.impact || ''))).toEqual(
    [],
  )
  await pickView(page, 'Bots')
  await expect(heading).toBeVisible()
  await expect(header.getByRole('button', { name: 'Task views, Bots' })).toBeVisible()
  await expect(panel).toContainText('Confirm the delivery date')
  await search.fill('review drawings')
  await expect(panel).toContainText('Print the review drawings')
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await pickView(page, 'Design')
  await title.fill('Review the fixture schedule')
  await place('Chat').click()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(title).toHaveValue('Review the fixture schedule')
  await title.press('Enter')
  await action('Open Review the fixture schedule').press('Enter')
  await expect(title).toBeFocused()
  await expect(choice('List')).toHaveValue('design')
  await title.fill('Approve the fixture schedule')
  await choice('Assigned to').selectOption('together')
  await expect(choice('Bot')).toHaveValue('jasper')
  await choice('Bot').selectOption('atlas')
  await choice('Priority').selectOption('1')
  await panel.getByLabel('Tags', { exact: true }).fill('fixtures, Studio')
  await panel.getByLabel('Notes').fill('Check the mounting height.')
  await panel.getByLabel('Due date').fill('2099-03-04')
  await action('Save task').click()
  const label = 'Approve the fixture schedule'
  await expect(action('Open ' + label)).toContainText('With Atlas', hermesResponse)
  await pickView(page, 'Upcoming')
  await expect(action('Open ' + label)).toContainText('#fixtures')
  await pickView(page, 'Design')
  await expect(action('Complete ' + label)).toBeEnabled()
  await action('Complete ' + label).press('Enter')
  await expect(action('Reopen ' + label)).toBeEnabled(hermesResponse)
  await action('Reopen ' + label).press('Enter')
  await expect(action('Complete ' + label)).toBeEnabled(hermesResponse)
  await place('Chat').click()
  await expect(draft).toHaveValue('Discuss the new renderings.')
  await place('Tasks').press('Enter')
  await pickView(page, 'Design')
  await action('Open ' + label).click()
  await expect(panel.getByLabel('Notes')).toHaveValue('Check the mounting height.')
  await action('Review draft').click()
  await expect(draft).toHaveValue(/Approve the fixture schedule/)
  expect(server.calls.filter((call) => call.method === 'prompt.submit')).toHaveLength(0)
})

test('Tasks wins exact search and protects a stale edit made in another HQ client', async ({
  hq: { page },
}) => {
  await jasper(page)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Tasks')
  await search.press('Enter')
  const panel = page.getByRole('main', { name: 'Tasks', exact: true })
  const open = panel.getByRole('button', { name: 'Open Print the review drawings' })
  await expect(open).toBeVisible({ timeout: 20000 })
  const focus = await open.evaluate(async (button: HTMLButtonElement) => {
    button.focus()
    button.click()
    await Promise.resolve()
    return document.activeElement?.getAttribute('aria-label')
  })
  expect(focus).toBe('Task title')
  const title = panel.getByLabel('Task title')
  await title.fill('My unsaved edit')
  await page.evaluate(async () => {
    const profile = 'jasper'
    const list = await window.hq.call('tasks', { profile })
    const item = list.tasks.find((t) => t.title === 'Print the review drawings')!
    await window.hq.call('taskUpdate', {
      profile,
      id: item.id,
      rev: item.rev,
      fields: { title: 'Revised drawings' },
    })
  })
  await panel.getByRole('button', { name: 'Save task' }).click()
  await expect(panel.getByRole('alert')).toContainText('changed in HQ', { timeout: 20000 })
  await expect(title).toHaveValue('My unsaved edit')
  await panel.getByRole('button', { name: 'Reload task' }).click()
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(title).toHaveValue('Revised drawings')
  await title.press('Escape')
  await expect(panel.getByRole('button', { name: 'Open Revised drawings' })).toBeFocused()
})

test('Tasks creates a shared list and saves assigned steps in its first task', async ({
  hq: { page, resize },
}) => {
  test.slow() // Create the list and verify the task and its steps in the local store.
  await jasper(page)
  await resize(520, 500)
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .click()
  const panel = page.getByRole('main', { name: 'Tasks', exact: true })
  const action = (name: string) => panel.getByRole('button', { name, exact: true })
  await pickView(page, 'New list')
  const name = panel.getByLabel('List name')
  await expect(name).toBeFocused()
  await expect(action('Create list')).toBeDisabled()
  await name.fill('Prototypes')
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(name).toHaveValue('Prototypes')
  await name.press('Enter')
  await expect(action('Task views, Prototypes')).toBeVisible()
  const title = panel.getByLabel('Task title')
  await expect(title).toBeFocused()
  await title.fill('Prepare the review')
  await action('Task options').click()
  await panel.getByRole('combobox', { name: 'Assigned to' }).selectOption('together')
  await action('Add step').click()
  await panel.getByLabel('Step title').fill('Check the samples')
  await panel.getByRole('combobox', { name: 'Step owner' }).selectOption('bot')
  expect(await panel.locator('.work-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await action('Add task').click()
  const row = panel.getByRole('button', { name: /Open Prepare the review/ })
  await expect(row).toContainText('0/1 steps')
  await pickView(page, 'Design')
  await expect(row).toHaveCount(0)
  await pickView(page, 'Prototypes')
  await row.click()
  await panel.getByRole('checkbox', { name: /Check the samples.*Jasper/ }).check()
  await action('Save task').click()
  // Reopen the same row immediately, while the list refresh can still be in flight.
  await row.click()
  await expect(panel.getByRole('checkbox', { name: /Check the samples.*Jasper/ })).toBeChecked()
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await action('Cancel').click()
  await expect(row).toContainText('1/1 steps')
})

test('Goals connect scheduled tasks to ordered milestones and survive navigation', async ({
  hq: { page, resize, server },
}) => {
  await jasper(page)
  await resize(520, 500)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .click()
  const panel = page.getByRole('main', { name: 'Tasks', exact: true })
  const action = (name: string) => panel.getByRole('button', { name, exact: true })
  const field = (name: string) => panel.getByLabel(name, { exact: true })
  await pickView(page, 'Goals')
  await action('New goal').click()
  await field('Goal title').fill('Test new bindings')
  await field('Track a number').check()
  await field('Target value').fill('35')
  await field('Unit').fill('samples')
  await action('Add milestone').click()
  await field('Milestone 1').fill('Review cover')
  await field('Milestone date 1').fill('2098-04-03')
  expect(await panel.locator('.work-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await action('Save goal').click()
  const goal = panel.getByRole('button', { name: /Test new bindings/ })
  await expect(goal).toContainText('0 of 35')
  await action('Tasks').click()
  await field('Task title').fill('Proof cover 2098-02-01 at 3pm every week #binding !!!')
  await action('Use details').click()
  await expect(field('Task title')).toHaveValue('Proof cover')
  await expect(field('Due time')).toHaveValue('15:00')
  await panel.getByRole('combobox', { name: 'Reminder' }).selectOption('15')
  await panel
    .getByRole('combobox', { name: 'Goal', exact: true })
    .selectOption({ label: 'Test new bindings' })
  await panel
    .getByRole('combobox', { name: 'Milestone', exact: true })
    .selectOption({ label: 'Review cover' })
  await action('Add task').click()
  await pickView(page, 'Upcoming')
  await expect(panel.getByRole('group', { name: 'Week', exact: true }).getByRole('button')).toHaveCount(7)
  const proof = panel.getByRole('button', { name: /Open Proof cover/ })
  await expect(proof).toContainText('Weekly')
  await taskAction(page, 'Select tasks')
  await field('Select Proof cover').check()
  await field('Bulk action').selectOption('date')
  await field('Reschedule to').fill('2098-02-06')
  await action('Apply').click()
  await expect(field('Bulk action')).toHaveCount(0)
  await proof.click()
  await expect(field('Due date')).toHaveValue('2098-02-06')
  await expect(field('Due time')).toHaveValue('15:00')
  await expect(panel.getByRole('combobox', { name: 'Reminder' })).toHaveValue('15')
  await action('Cancel').click()
  await pickView(page, 'Goals')
  await goal.click()
  await expect(panel.locator('.task-group').filter({ hasText: 'Review cover' })).toContainText('Proof cover')
  expect(server.calls.filter((call) => call.method === 'prompt.submit')).toHaveLength(0)
})

test('Today narrows to waiting requests, keeps a draft and schedules a task from its row', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .click()
  const panel = page.getByRole('main', { name: 'Tasks', exact: true })
  const action = (name: string) => panel.getByRole('button', { name, exact: true })
  const row = panel.getByRole('button', { name: /Open Print the review drawings/ })
  await expect(row).toBeVisible(hermesResponse)
  await action('Hide Tasks sidebar').press('Enter')
  const picker = action('Task views, Today')
  await expect(picker).toBeVisible()
  await action('Show Tasks sidebar').press('Enter')
  await expect(picker).toHaveCount(0)
  await resize(520, 500)
  await expect(action('Upcoming')).toHaveCount(0)
  await page.mouse.move(8, 8)
  await expect(panel.locator('.work-header').getByRole('button', { name: 'Task views, Today' })).toBeVisible()
  await picker.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Today' })).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('menuitem', { name: 'Goals' })).toBeInViewport()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Upcoming' })).toBeFocused()
  await page.screenshot({ path: 'test-results/task-views.png', scale: 'css' })
  await page.keyboard.press('Escape')
  await expect(picker).toBeFocused()
  const title = panel.getByLabel('Task title', { exact: true })
  await title.fill('A draft to keep')
  await action('1 waiting on you').press('Enter')
  await expect(row).toHaveCount(0)
  await expect(panel).toContainText('Brushed or satin brass?')
  await expect(panel).toContainText('0 of 3 done')
  await page.screenshot({ path: 'test-results/tasks-waiting.png', scale: 'css' })
  await action('Show all of Today').press('Enter')
  await expect(row).toBeVisible()
  await expect(title).toHaveValue('A draft to keep')
  await title.fill('')
  const schedule = action('Schedule Print the review drawings')
  await schedule.press('Enter')
  await page.keyboard.press('Escape')
  await expect(schedule).toBeFocused()
  await schedule.press('Enter')
  await page.getByRole('menuitem', { name: 'Tomorrow', exact: true }).click()
  await expect(row).toHaveCount(0, hermesResponse)
  await pickView(page, 'Upcoming')
  await expect(row).toContainText('Tomorrow')
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 10000 })
  await page.mouse.move(8, 8)
  await page.screenshot({ path: 'test-results/tasks-upcoming.png', scale: 'css' })
  await action('Sort and filter tasks').click()
  await panel.getByLabel('Filter by priority').selectOption('1')
  await action('Sort and filter tasks').click()
  await expect(panel).toContainText('High priority')
  await action('Clear filters').click()
  await expect(row).toBeVisible()
})

test('Quick scheduling moves only the due day and keeps the time and reminder', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await jasper(page)
  await page.evaluate(async () => {
    const profile = 'jasper'
    const due = new Date()
    due.setHours(15, 30, 0, 0)
    await window.hq.call('taskCreate', {
      profile,
      fields: {
        title: 'Walk through the lighting plan',
        due: due.toISOString(),
        alert: 15,
        priority: 1,
        section: 'design',
      },
    })
    const printed = await window.hq.call('taskCreate', { profile, fields: { title: 'Send the site photos' } })
    await window.hq.call('taskUpdate', {
      profile,
      id: printed.id,
      rev: printed.rev,
      fields: { status: 'done' },
    })
  })
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'More', exact: true }).click()
  const more = page.getByRole('group', { name: 'More destinations' })
  await more.getByRole('button', { name: 'Pin Tasks', exact: true }).click()
  await more.getByRole('button', { name: 'Tasks', exact: true }).click()
  const panel = page.getByRole('main', { name: 'Tasks', exact: true })
  await expect(panel).toContainText('1 of 5 done', hermesResponse)
  await page.mouse.move(8, 8)
  await expect(panel.locator('.task-group .section-title').filter({ hasText: /^Today/ })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/tasks-day.png', scale: 'css' })
  await panel.getByRole('button', { name: 'Schedule Walk through the lighting plan' }).press('Enter')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Tomorrow' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(panel).toContainText('1 of 4 done', hermesResponse)
  await panel.getByRole('button', { name: 'Upcoming', exact: true }).click()
  const row = panel.getByRole('button', { name: /Open Walk through the lighting plan/ })
  await expect(row).toContainText('Tomorrow')
  await row.click()
  await expect(panel.getByLabel('Due time', { exact: true })).toHaveValue('15:30')
  await expect(panel.getByRole('combobox', { name: 'Reminder' })).toHaveValue('15')
})

test('Tasks keeps manual order through refresh, undoes completion and prepares a reply for review', async ({
  hq: { page, resize, server },
}) => {
  test.slow()
  await jasper(page)
  await resize(520, 500)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .click()
  const panel = page.getByRole('main', { name: 'Tasks' })
  const action = (name: string) => panel.getByRole('button', { name, exact: true })
  const rows = panel.locator('.task-row[draggable="true"]')
  await expect(action('Complete Print the review drawings')).toBeVisible(hermesResponse)
  await action('Sort and filter tasks').click()
  await panel.getByLabel('Sort tasks').selectOption('position')
  await action('Sort and filter tasks').click()
  await expect(rows).toHaveCount(2)
  const first = await rows.first().locator('.task-name').innerText()
  // At minimum height, bring both rows inside the frame before starting the drag.
  await rows.last().scrollIntoViewIfNeeded()
  await rows.first().dragTo(rows.last())
  await expect(rows.last().locator('.task-name')).toHaveText(first, hermesResponse)
  // A second client edits the moved row. Wait for its new revision so the
  // keyboard action cannot run against the old list while Refresh starts.
  const title = await page.evaluate(async (oldTitle) => {
    const profile = 'jasper'
    const { tasks } = await window.hq.call('tasks', { profile })
    const { id, rev } = tasks.find((task) => task.title === oldTitle)!
    const fields = { title: oldTitle + ' for tomorrow' }
    return (await window.hq.call('taskUpdate', { profile, id, rev, fields })).title
  }, first)
  await taskAction(page, 'Refresh tasks')
  await expect(rows.last().locator('.task-name')).toHaveText(title, hermesResponse)
  const moved = rows.last().locator('button[data-task]')
  await moved.focus()
  await expect(moved).toBeFocused()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(rows.first().locator('.task-name')).toHaveText(title, hermesResponse)
  await action('Complete ' + title).click()
  await expect(panel).toContainText('1 of 3 done', hermesResponse)
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await expect(undo).toBeEnabled(hermesResponse)
  await undo.press('Enter')
  await expect(action('Complete ' + title)).toBeVisible(hermesResponse)
  await expect(panel).toContainText('0 of 3 done')
  await action('Reply to Jasper about Choose the finish for the prototype').click()
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue(
    /Brushed or satin brass/,
  )
  expect(server.calls.filter((call) => call.method === 'prompt.submit')).toHaveLength(0)
})

test('A finished day links to tomorrow without hiding completed tasks', async ({ hq: { page, resize } }) => {
  await jasper(page)
  await resize(520, 500)
  await page.evaluate(async () => {
    const profile = 'jasper'
    const { tasks } = await window.hq.call('tasks', { profile })
    for (const task of tasks) {
      if (task.who !== 'bot')
        await window.hq.call('taskUpdate', {
          profile,
          id: task.id,
          rev: task.rev,
          fields: { status: 'done' },
        })
    }
  })
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .click()
  const panel = page.getByRole('main', { name: 'Tasks' })
  await expect(panel).toContainText('You’re all caught up', hermesResponse)
  await expect(panel).toContainText('Completed today')
  await page.screenshot({ path: 'test-results/tasks-finished.png', scale: 'css' })
  await panel.getByRole('button', { name: 'View tomorrow' }).click()
  await expect(panel.getByRole('button', { name: 'Task views, Upcoming' })).toBeVisible()
  await expect(
    panel.getByRole('group', { name: 'Week' }).locator('[aria-pressed="true"]'),
  ).toHaveAccessibleName(/, \d+ tasks?$/)
})
