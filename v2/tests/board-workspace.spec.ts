import { AxeBuilder } from '@axe-core/playwright'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { localSource } from '../electron/connection'
import { expect, hermesResponse, jasper, test } from './support/fixture'

test.skip(!localSource(), 'Requires the installed Hermes Kanban helper')
test.use({ withAgent: true })
// These workflows perform multiple reads and writes through the installed Hermes CLI.
test.slow()
const afterHermes = expect.configure(hermesResponse)

// Only the fixture's disposable database is open here. No worker needs to run for
// the board to exercise its running, ready, and completed states.
function populateBoard(home: string) {
  const db = new DatabaseSync(join(home, '.hermes', 'kanban.db'))
  try {
    const add = db.prepare(
      'INSERT INTO tasks (id, title, body, status, priority, assignee, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    const cards = [
      [
        'Compare brass finishes',
        'Place the brushed and satin samples under the same light.',
        'ready',
        3,
        'jasper',
      ],
      ['Print drawings', 'Make six copies of the latest floor plan and elevations.', 'ready', 2, 'atlas'],
      [
        'Set up the materials table',
        'Include white card and space for customer samples.',
        'ready',
        1,
        'tulip',
      ],
      [
        'Prepare review deck',
        'Collect the final renders and annotate the changes since Tuesday.',
        'running',
        2,
        'orbit',
      ],
      [
        'Check supplier lead times',
        'Confirm availability for the two shortlisted finishes.',
        'running',
        1,
        'scout',
      ],
      ['Approve new dimensions', 'Waiting for measurements from the site visit.', 'blocked', 2, 'atlas'],
      ['Book the studio', 'Friday, 10 to 11 AM. Allow time for setup before the review.', 'done', 2, 'cove'],
      ['Send the agenda', 'Reserve ten minutes at the end for questions.', 'done', 1, 'jasper'],
      [
        'Collect reference photos',
        'Add the daylight shots to the shared project folder.',
        'done',
        0,
        'tulip',
      ],
    ] as const
    cards.forEach((card, index) => add.run('studio-' + index, ...card, index + 1))
  } finally {
    db.close()
  }
}

test('Kanban preserves the chat, filters shared work and opens real Hermes task details', async ({
  hq: { page, resize, dir },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const draft = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await draft.fill('Bring the drawings')
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'Kanban', exact: true }).press('Enter')
  const panel = page.locator('.work-scroll')
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  const board = panel.getByRole('region', { name: 'Kanban columns' })
  await afterHermes(panel).toContainText('No tasks here yet')
  await button('New task').click()
  await panel.getByLabel('Task title').fill('Confirm final budget')
  await panel.getByLabel('Task details').fill('Review the estimate with the studio before ordering.')
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(panel.getByLabel('Task title')).toHaveValue('Confirm final budget')
  await button('Save task').click()
  const budget = board.getByRole('button', { name: /Confirm final budget/ })
  await afterHermes(budget).toBeVisible()
  await expect(budget).toContainText('Unassigned')
  await expect(panel).toContainText('Task saved as blocked')
  await budget.press('Enter')
  await afterHermes(button('Unblock')).toBeVisible()
  await expect(panel).toContainText('Run history')
  await button('Edit task').click()
  await panel.getByLabel('Title', { exact: true }).fill('Review final budget')
  await rail.getByRole('button', { name: 'Jobs', exact: true }).click()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('Review final budget')
  await button('Cancel edit').click()
  populateBoard(dir)
  await button('Board').click()
  await expect(budget).toBeFocused()
  await expect(board.getByRole('button')).toHaveCount(10)
  await expect(board.getByRole('heading')).toHaveText([/Ready\s*3/, /Running\s*2/, /Blocked\s*2/, /Done\s*3/])
  await page.mouse.move(110, 32)
  await page.screenshot({ path: 'test-results/workspace-kanban.png', scale: 'css' })
  const search = panel.getByRole('searchbox', { name: 'Search this board' })
  const who = panel.getByRole('combobox', { name: 'Filter by assignee' })
  await who.selectOption('jasper')
  await expect(board.getByRole('button')).toHaveCount(2)
  await search.fill('brass')
  await expect(board.getByRole('button')).toHaveCount(1)
  await search.fill('unrelated')
  await expect(panel).toContainText('No matching tasks')
  await button('Clear filters').click()
  await expect(board.getByRole('button')).toHaveCount(10)
  const beforeRefresh = await budget.elementHandle()
  await button('Refresh Kanban').click()
  await beforeRefresh.waitForElementState('hidden')
  await expect(board.getByRole('button')).toHaveCount(10)
  await expect(budget).toBeVisible()
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.mouse.move(110, 32)
  await page.screenshot({ path: 'test-results/workspace-kanban-light.png', scale: 'css' })
  const result = await new AxeBuilder({ page })
    .include('.work-scroll')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(result.violations.filter((v) => ['serious', 'critical'].includes(v.impact || ''))).toEqual([])
  await resize(520, 500)
  await expect.poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await page.screenshot({ path: 'test-results/workspace-kanban-narrow.png', scale: 'css' })
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(draft).toHaveValue('Bring the drawings')
})

test('Kanban creates ready work, opens dependencies and previews card evidence', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await resize(520, 500)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'Kanban', exact: true })
    .click()
  const panel = page.locator('.work-scroll')
  const action = (name: string) => panel.getByRole('button', { name, exact: true })
  const choice = (name: string) => panel.getByRole('combobox', { name, exact: true })
  await action('New board').click()
  await panel.getByLabel('Board name').fill('Studio plans')
  await action('Create board').click()
  await afterHermes(choice('Kanban board')).toHaveValue('studio-plans')
  await action('Manage boards').click()
  await panel.getByLabel('Board name').fill('Sample review')
  await action('Save name').click()
  await afterHermes(choice('Kanban board')).toHaveValue('studio-plans')
  await action('New task').click()
  await panel.getByLabel('Task title').fill('Check the printer')
  await expect(choice('Starting stage')).toHaveValue('blocked')
  await expect(action('Save task')).toBeVisible()
  await choice('Starting stage').selectOption('ready')
  await expect(panel).toContainText('Hermes can dispatch this task immediately')
  await choice('New task assignee').selectOption('jasper')
  await panel.getByLabel('Skills').fill('preflight')
  await panel.getByLabel('Goal mode').check()
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await action('Queue task').click()
  await afterHermes(panel.getByRole('button', { name: /Check the printer/ })).toBeVisible()
  await action('New task').click()
  await panel.getByLabel('Task title').fill('Print brochure')
  await panel.getByText('Depends on (0)').click()
  await panel.locator('.kanban-depends').getByLabel('Check the printer').check()
  await action('Save task').click()
  await panel.getByRole('button', { name: /Print brochure/ }).click()
  await expect(panel).toContainText('Dependencies')
  await panel.getByRole('button', { name: /Check the printer/ }).click()
  await expect(panel).toContainText('Goal mode · preflight')
  await action('Attach evidence').click()
  await panel
    .getByLabel('File or image')
    .setInputFiles({ name: 'reference.txt', mimeType: 'text/plain', buffer: Buffer.from('CMYK draft') })
  await action('Upload evidence').click()
  await panel.getByRole('button', { name: /reference.txt/ }).click()
  await afterHermes(panel.locator('.kanban-evidence pre')).toContainText('CMYK draft')
  await action('Close preview').click()
  await action('Estimate effort').click()
  await expect(panel).toContainText('Model charges may apply')
  await action('Cancel').click()
  await action('Board').click()
  await action('Manage boards').click()
  await action('Archive board').click()
  await panel.getByLabel('Type studio-plans to confirm').fill('studio-plans')
  await action('Confirm archive').click()
  await afterHermes(choice('Kanban board')).toHaveValue('default')
})

test('Undo takes back a card just added, but never one that changed since', async ({ hq: { page } }) => {
  await jasper(page)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'Kanban', exact: true })
    .press('Enter')
  const panel = page.locator('.work-scroll')
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  const board = panel.getByRole('region', { name: 'Kanban columns' })
  const add = async (title: string) => {
    await button('New task').click()
    await panel.getByLabel('Task title').fill(title)
    await button('Save task').click()
    await afterHermes(board.getByRole('button', { name: new RegExp(title) })).toBeVisible()
  }
  await afterHermes(panel).toContainText('No tasks here yet')
  await add('Order brass hooks')
  await afterHermes(panel).toContainText('Added “Order brass hooks”')
  await button('Undo').click()
  await afterHermes(board.getByRole('button', { name: /Order brass hooks/ })).toHaveCount(0)

  await add('Measure the shelf')
  await page.evaluate(async () => {
    const { board, tasks } = await window.hq.call('agentBoard', { profile: 'jasper' })
    const { id } = tasks.find((task) => task.title === 'Measure the shelf')!
    const { revision } = await window.hq.call('agentTask', { profile: 'jasper', board, id })
    await window.hq.call('agentTask', {
      profile: 'jasper',
      board,
      id,
      change: { action: 'comment', revision, text: 'Two metres' },
    })
  })
  await button('Undo').click()
  await afterHermes(panel).toContainText('The card changed. It’s still on the board.')
  await expect(board.getByRole('button', { name: /Measure the shelf/ })).toBeVisible()
})
