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

test('large task searches survive replacement, keyboard selection, Back and unrelated editor typing', async ({
  hq: { page, app },
}) => {
  await jasper(page)
  await app.evaluate(() => {
    process.env.HQ_FIXTURE_LARGE_LIST = '1'
  })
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
