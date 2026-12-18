import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, jasper, test } from './support/fixture'
import { hasTasks, taskAction } from './support/tasks'
import { localSource } from '../electron/connection'

test.use({ withAgent: true, withTasks: true, withMacServices: true })
test.skip(!hasTasks || process.platform !== 'darwin', 'Requires the Mac app with the local Tasks add-on')

test('Tasks reviews open reminders on this Mac and imports selected rows once without changing chat', async ({
  hq: { page, resize, dir },
}, info) => {
  page.setDefaultTimeout(7000)
  await jasper(page)
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await prompt.fill('Keep the paper quote here.')
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'More', exact: true }).press('Enter')
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .press('Enter')
  const tasks = page.getByRole('main', { name: 'Tasks', exact: true })
  const button = (name: string) => tasks.getByRole('button', { name, exact: true })
  await taskAction(page, 'Task settings')
  await button('Import from Apple Reminders').press('Enter')
  await resize(520, 500)
  const review = button('Review open reminders')
  await review.press('Enter')
  const linen = tasks.getByRole('checkbox', { name: /Ask about linen/ })
  const printer = tasks.getByRole('checkbox', { name: /Confirm printer/ })
  await expect(linen).toBeChecked()
  await expect(tasks).toContainText('2028-05-09 · weekly')
  await printer.press('Space')
  await expect(tasks).toContainText('1 selected')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await expect(button('Import selected')).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: info.outputPath(colorScheme + '.png'), scale: 'css' })
    expect(await tasks.locator('.reminder-import').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  }
  await button('Cancel').press('Enter')
  await review.press('Enter')
  await expect(printer).toBeChecked()
  await printer.press('Space')
  await button('Import selected').press('Enter')
  await expect(tasks).toContainText('Imported 1 reminder.', { timeout: 15000 })
  await review.press('Enter')
  await expect(tasks).toContainText('1 already imported')
  await expect(printer).toBeChecked()
  await expect(linen).toHaveCount(0)
  await button('Import selected').press('Enter')
  await expect(tasks).toContainText('Imported 1 reminder.')
  await review.press('Enter')
  await expect(tasks).toContainText('Already imported.')
  await expect(button('Import selected')).toHaveCount(0)
  const rows = JSON.parse(
    execFileSync(
      // Use the same SQLite runtime that created the add-on's WAL database.
      localSource()!.python,
      [
        '-I',
        '-c',
        [
          'import json,sqlite3,sys',
          'from pathlib import Path',
          'db=sqlite3.connect(Path(sys.argv[1]).as_uri()+"?mode=ro", uri=True)',
          'print(json.dumps([(title,notes,due,repeat,who,json.loads(source)) for title,notes,due,repeat,who,source in db.execute("select title,notes,due,repeat,who,source from tasks order by title") if json.loads(source).get("kind")=="reminders"]))',
        ].join('\n'),
        join(dir, '.hermes', 'plugin-data', 'hermes-hq-push', 'tasks.db'),
      ],
      { encoding: 'utf8' },
    ),
  )
  expect(rows).toEqual([
    [
      'Ask about linen',
      'Choose A4.',
      '2028-05-09',
      'weekly',
      'me',
      { kind: 'reminders', reminder_id: 'paper-1' },
    ],
    [
      'Confirm printer',
      '',
      expect.stringContaining('2028-05-10T15:00:00'),
      null,
      'me',
      { kind: 'reminders', reminder_id: 'paper-2' },
    ],
  ])
  await button('Cancel').press('Escape')
  await expect(button('Task actions')).toBeVisible()
  await resize(1280, 800)
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(prompt).toHaveValue('Keep the paper quote here.')
})
