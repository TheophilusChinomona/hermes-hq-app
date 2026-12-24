import { expect, jasper, test } from './support/fixture'
import { taskAction } from './support/tasks'

test.use({ withTasks: 'sample' })

test('Tasks keeps Today, progress and waiting together across sizes and entry points', async ({
  hq: { page, resize },
}, info) => {
  await jasper(page)
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const place = (name: string) => rail.getByRole('button', { name, exact: true })
  const draft = page.locator('#composer')
  await draft.fill('Keep the sample notes')
  await place('More').press('Enter')
  const more = page.getByRole('group', { name: 'More destinations' })
  await more.getByRole('button', { name: 'Pin Tasks', exact: true }).click()
  await more.getByRole('button', { name: 'Tasks', exact: true }).press('Enter')
  const panel = page.getByRole('main', { name: 'Tasks' })
  const header = panel.locator('.work-header')
  const progress = header.getByRole('progressbar', { name: 'Today’s progress' })
  const waiting = header.getByRole('button', { name: '1 waiting on you' })
  const actions = header.getByRole('button', { name: 'Task actions' })
  const search = header.getByRole('searchbox', { name: 'Search all tasks' })
  const row = panel.getByRole('button', { name: /Open Print the review drawings/ })
  await expect(row).toBeVisible()
  for (const [width, height] of [[1440, 900], [520, 500]]) {
    await resize(width, height)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(progress).toHaveAttribute('aria-valuenow', '1')
      await expect(progress).toHaveAttribute('aria-valuemax', '4')
      await expect(header).toContainText('1 of 4 done')
      await expect(waiting).toBeInViewport({ ratio: 1 })
      await expect(actions).toBeInViewport({ ratio: 1 })
      await expect(panel.getByLabel('Task title', { exact: true })).toBeInViewport()
      const bounds = await header.evaluate((el) =>
        ['.page-heading', '.task-header-view > :first-child', '.task-progress', '.task-waiting', '.tasks-toolbar'].map(
          (selector) => {
            const { left, right, top, height, width } = el.querySelector(selector)!.getBoundingClientRect()
            return { left, right, width, y: top + height / 2 }
          },
        ),
      )
      for (const [i, item] of bounds.entries()) {
        expect(item.width).toBeGreaterThan(20)
        expect(Math.abs(item.y - bounds[0].y)).toBeLessThan(2)
        if (i) expect(item.left).toBeGreaterThanOrEqual(bounds[i - 1].right)
      }
      await page.mouse.move(4, 4)
      await page.screenshot({ path: info.outputPath('header-' + width + '-' + colorScheme + '.png'), scale: 'css' })
    }
  }
  await waiting.press('Enter')
  await expect(row).toHaveCount(0)
  await expect(progress).toHaveAttribute('aria-valuemax', '4')
  await header.getByRole('button', { name: 'Show all of Today' }).press('Enter')
  await expect(row).toBeVisible()
  await actions.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Refresh tasks' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(actions).toBeFocused()
  await search.click()
  await search.fill('review drawings')
  await expect(header).toContainText('Search results')
  await expect(row).toBeVisible()
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(waiting).toBeVisible()
  await header.getByRole('button', { name: 'Sort and filter tasks' }).click()
  await expect(panel.getByLabel('Sort tasks')).toBeInViewport()
  await header.getByRole('button', { name: 'Sort and filter tasks' }).click()
  await taskAction(page, 'Refresh tasks')
  await taskAction(page, 'Select tasks')
  await expect(panel.getByLabel('Bulk action')).toBeVisible()
  await panel.getByLabel('Bulk action').press('Escape')
  await taskAction(page, 'Task settings')
  await expect(panel.getByRole('heading', { name: 'Task settings' })).toBeVisible()
  await panel.getByRole('button', { name: 'Tasks', exact: true }).click()
  await place('Chat').click()
  await expect(draft).toHaveValue('Keep the sample notes')
  await place('Tasks').click()
  await expect(waiting).toBeVisible()
  await place('Chat').click()
  await place('Search').click()
  const find = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await find.fill('Tasks')
  await find.press('Enter')
  await expect(waiting).toBeVisible()
})

test('an open task keeps the views beside it and offers a way back', async ({ hq: { page, resize } }, info) => {
  await resize(1440, 900)
  await jasper(page)
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('group', { name: 'More destinations' }).getByRole('button', { name: 'Tasks', exact: true }).click()
  const tasks = page.getByRole('main', { name: 'Tasks' })
  const views = tasks.getByRole('group', { name: 'Task views' })
  const row = tasks.getByRole('button', { name: /Open Print the review drawings/ })
  await expect(views).toBeVisible()
  await row.click()
  await expect(tasks.getByRole('heading', { name: 'Task details' })).toBeVisible()
  await expect(views).toBeVisible()
  await page.screenshot({ path: info.outputPath('task-open.png'), scale: 'css' })
  await tasks.locator('.task-inline').getByRole('button', { name: 'Today', exact: true }).click()
  await expect(tasks.getByRole('heading', { name: 'Task details' })).toHaveCount(0)
  await expect(row).toBeVisible()
  await row.click()
  await views.getByRole('button', { name: /^Upcoming/ }).click()
  await expect(tasks.getByRole('heading', { name: 'Task details' })).toHaveCount(0)
})

// The sidebar can cache the sample tasks before the first window is ready.
const largeListTest = test.extend({ largeTaskList: true })
largeListTest('large task searches survive replacement, keyboard selection, Back and unrelated editor typing', async ({
  hq: { page },
}) => {
  await jasper(page)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .click()
  const tasks = page.getByRole('main', { name: 'Tasks' })
  const search = tasks.getByRole('searchbox', { name: 'Search all tasks' })
  const title = tasks.getByLabel('Task title', { exact: true })
  await search.fill('fixture 1170')
  await search.fill('no results')
  await search.fill('fixture 1199')
  const row = tasks.getByRole('button', { name: /Open Archived fixture 1199/ })
  await expect(row).toBeVisible()
  await expect(tasks.locator('[data-task]')).toHaveCount(1)
  await row.press('Enter')
  await expect(title).toHaveValue('Archived fixture 1199')
  await tasks.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(search).toHaveValue('fixture 1199')
  await expect(row).toBeFocused()
  const reads = await page.evaluateHandle(() => {
    const original = String.prototype.toLocaleLowerCase
    const counter = {
      reads: 0,
      restore: () => {
        String.prototype.toLocaleLowerCase = original
      },
    }
    String.prototype.toLocaleLowerCase = function (...args) {
      if (String(this).startsWith('Archived fixture ')) counter.reads++
      return original.apply(this, args)
    }
    return counter
  })
  try {
    await title.pressSequentially('Independent draft')
    await expect(title).toHaveValue('Independent draft')
    await expect(row).toBeVisible()
    expect(await reads.evaluate((counter) => counter.reads)).toBe(0)
  } finally {
    await reads.evaluate((counter) => counter.restore())
    await reads.dispose()
  }
})

test('shared tasks send one first request only on explicit send, including after a plain save', async ({
  hq: { page, server, resize },
}, info) => {
  await jasper(page)
  const editor = page.locator('#composer')
  await editor.fill('Keep these notes')
  const panel = page.getByRole('main', { name: 'Tasks', exact: true })
  const action = (name: string) => panel.getByRole('button', { name, exact: true })
  const prompts = () => server.calls.filter((c) => c.method === 'prompt.submit')
  const list = () => page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
  for (const mode of ['Add and send', 'Send help request', 'Save and send']) {
    await resize(1140, 820)
    await page
      .getByRole('navigation', { name: 'Workspace' })
      .getByRole('button', { name: 'More', exact: true })
      .click()
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Tasks', exact: true })
      .click()
    const title = 'Review the samples for ' + mode
    const before = prompts().length
    await panel.getByLabel('Task title', { exact: true }).fill(title)
    await action('Task options').click()
    await expect(action('Add and send')).toHaveCount(0)
    await panel.getByRole('combobox', { name: 'Assigned to' }).selectOption('together')
    await panel.getByRole('combobox', { name: 'Bot', exact: true }).selectOption('atlas')
    await panel.getByRole('textbox', { name: 'Notes' }).fill('Check the paper weight')
    await expect(action('Add and send')).toBeEnabled()
    if (mode !== 'Add and send') {
      await action('Add task').click()
      await expect(panel.getByLabel('Task title', { exact: true })).toHaveValue('')
      await panel.getByRole('searchbox', { name: 'Search all tasks' }).fill(title)
      await panel.getByRole('button', { name: 'Open ' + title }).click()
      if (mode === 'Save and send')
        await panel.getByRole('textbox', { name: 'Notes' }).fill('Check the paper weight again')
    }
    expect(prompts()).toHaveLength(before)
    await resize(520, 500)
    await page.emulateMedia({
      colorScheme: mode === 'Send help request' ? 'light' : 'dark',
      reducedMotion: 'reduce',
    })
    // The add-on refreshes the saved revision before enabling the first request.
    await expect(action(mode)).toBeEnabled()
    await action(mode).focus()
    await expect(action(mode)).toBeInViewport()
    await page.screenshot({ path: info.outputPath(mode.replaceAll(' ', '-') + '.png'), scale: 'css' })
    await action(mode).press('Enter')
    await expect.poll(() => prompts().length, { timeout: 15000 }).toBe(before + 1)
    const saved = (await list()).tasks.filter((t) => t.title === title)
    expect(saved).toHaveLength(1)
    expect(saved[0].chat?.profile).toBe('atlas')
    expect(prompts().at(-1)).toMatchObject({
      profile: 'atlas',
      params: {
        session_id: saved[0].chat!.session_id,
        text: expect.stringContaining('ask me which parts'),
      },
    })
    const text = prompts().at(-1)!.params.text
    expect(text).toContain(title)
    expect(text).toContain(
      mode === 'Save and send' ? 'Check the paper weight again' : 'Check the paper weight',
    )
    expect(text).toContain('(Task id ' + saved[0].id + ')')
    await resize(1140, 820)
    await jasper(page)
    await expect(editor).toHaveValue('Keep these notes')
    expect(prompts()).toHaveLength(before + 1)
  }
})

test('failed chat creation leaves a single saved task and an unsent, editable recovery path', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const answer = server.answer.bind(server)
  let refuse = true
  server.answer = (profile, method, params) => {
    if (refuse && method === 'session.create' && params.hidden) {
      refuse = false
      throw Error('Please try again')
    }
    return answer(profile, method, params)
  }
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
  const title = 'Try the new layout'
  await panel.getByLabel('Task title', { exact: true }).fill(title)
  await action('Task options').click()
  await panel.getByRole('combobox', { name: 'Assigned to' }).selectOption('together')
  await action('Add and send').click()
  await expect(page.getByText(/Task saved. Couldn’t send the help request/)).toBeVisible()
  await panel.getByRole('searchbox', { name: 'Search all tasks' }).fill(title)
  await panel.getByRole('button', { name: 'Open ' + title }).click()
  await expect(action('Send help request')).toBeEnabled()
  await action('Review draft').click()
  await expect(page.locator('#composer')).toHaveValue(/ask me which parts/)
  const list = await page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
  expect(list.tasks.filter((t) => t.title === title)).toHaveLength(1)
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})
