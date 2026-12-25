import type { Ops } from '../src/shared/types'
import type { TaskDetail, TaskInfo } from '../src/shared/agent'
import { expect, jasper, test } from './support/fixture'

type Request = { [M in 'agentTask' | 'agentBoard' | 'jobDetails']: [method: M, query: Ops[M][0]] }[
  'agentTask' | 'agentBoard' | 'jobDetails']

test('a Kanban card says why it is stuck, that it will not run and how long it has been going', async ({
  hq: { app, page, resize },
}, info) => {
  await jasper(page)
  const win = await app.browserWindow(page)
  const control = await win.evaluateHandle(({ webContents }) => {
    const now = Date.now() / 1000
    const cards: (TaskInfo & Partial<TaskDetail>)[] = [
      {
        id: 'ask',
        title: 'Choose the paper',
        status: 'blocked',
        priority: 3,
        assignee: 'jasper',
        blockKind: 'needs_input',
        problems: [
          {
            severity: 'warning',
            title: 'Waiting on you',
            count: 2,
            detail: 'It asked a question it cannot answer. ' + 'More words. '.repeat(30),
            actions: [
              { kind: 'unblock', label: 'Unblock' },
              { kind: 'cli_hint', label: 'Check the profile', command: 'hermes doctor' },
            ],
          },
          {
            severity: 'error',
            title: 'Worker stopped',
            count: 1,
            detail: '',
            actions: [{ kind: 'unblock', label: 'Try again' }],
          },
        ],
        lastError: 'Printer not found',
      },
      {
        id: 'wait',
        title: 'Fold the cover',
        status: 'blocked',
        priority: 1,
        assignee: 'jasper',
        blockKind: 'dependency',
      },
      { id: 'lost', title: 'Pack the samples', status: 'ready', priority: 1 },
      {
        id: 'busy',
        title: 'Check the proof',
        status: 'running',
        priority: 1,
        assignee: 'jasper',
        startedAt: now - 750,
      },
    ]
    webContents.ipc.handle('hq:call', (_event: unknown, ...[method, q]: Request) => {
      if (method === 'agentBoard')
        return {
          board: 'default',
          instance: 'one',
          revision: 'r',
          boards: [{ slug: 'default', name: 'Studio' }],
          tasks: cards,
          writable: true,
          more: false,
          fallback: '',
        }
      if (method === 'agentTask')
        return {
          skills: [],
          parents: [],
          children: [],
          events: [],
          files: [],
          comments: [],
          runs: [],
          log: '',
          revision: 'r',
          writable: true,
          editable: true,
          goalMode: false,
          fallback: '',
          body: '',
          ...cards.find((c) => c.id === q.id)!,
        }
    })
    return cards
  })
  await win.dispose()
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Kanban', exact: true })
    .click()
  const card = (id: string) => page.locator('#kanban-task-' + id)
  await expect(card('ask')).toContainText('Needs your input')
  await expect(card('wait')).toContainText('Waiting on another task')
  await expect(card('lost')).toContainText('No one assigned, won’t run')
  await expect(card('busy')).toContainText('Running 12 min')
  await page.screenshot({ path: info.outputPath('board.png'), scale: 'css' })

  const back = () => page.getByRole('button', { name: 'Board', exact: true }).click()
  await card('ask').click()
  const first = page.getByRole('region', { name: 'Waiting on you ×2' })
  await expect(first.getByRole('button', { name: 'Unblock' })).toHaveCount(1)
  await first.getByRole('button', { name: 'Show More' }).click()
  await expect(first.getByRole('button', { name: 'Show Less' })).toBeVisible()
  await expect(
    page.getByRole('region', { name: 'Worker stopped' }).getByRole('button', { name: 'Try again' }),
  ).toBeVisible()
  await expect(page.getByRole('region', { name: 'Last Error' })).toContainText('Printer not found')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.screenshot({ path: info.outputPath('problems-' + colorScheme + '.png'), scale: 'css' })
  }
  // Leave this Mac's own clipboard alone.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      document.body.dataset.copied = text
    }
  })
  await first.getByRole('button', { name: /Check the profile/ }).click()
  await expect(page.locator('body')).toHaveAttribute('data-copied', 'hermes doctor')
  await first.getByRole('button', { name: 'Unblock' }).click()
  await expect(page.getByRole('heading', { name: 'Unblock task' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel edit' }).click()
  await back()
  await card('wait').click()
  await expect(page.getByRole('region', { name: 'Waiting on another task' })).toContainText(
    'Add a comment with what it needs',
  )
  await expect(page.getByRole('button', { name: 'Unblock', exact: true })).toHaveCount(1)
  await back()
  await card('lost').click()
  await page.getByRole('region', { name: 'Won’t Run Yet' }).getByRole('button', { name: 'Assign' }).click()
  await expect(page.getByLabel('Task assignee')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel edit' }).click()
  await back()
  await card('busy').click()
  await expect(page.locator('.kanban-working')).toContainText('Jasper is working on it')
  await expect(page.locator('.kanban-working')).toContainText('12 min so far')
  await resize(520, 500)
  expect(await page.locator('.kanban-working').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await control.dispose()
})

test('a weekly job takes several days and keeps at least one', async ({ hq: { page, resize } }, info) => {
  await jasper(page)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Jobs', exact: true })
    .click()
  await page.getByRole('button', { name: 'New job' }).click()
  await page.getByLabel('Frequency').selectOption('weekly')
  const days = page.getByRole('group', { name: 'Days' })
  const day = (name: string) => days.getByRole('button', { name, exact: true })
  await day('Wednesday').click()
  await day('Friday').press('Space')
  await expect(page.getByText('0 8 * * 1,3,5')).toBeVisible()
  await expect(day('Friday')).toHaveAttribute('aria-pressed', 'true')
  await page.screenshot({ path: info.outputPath('days.png'), scale: 'css' })
  await resize(520, 500)
  expect(await days.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await page.screenshot({ path: info.outputPath('days-small.png'), scale: 'css' })
  for (const name of ['Monday', 'Wednesday', 'Friday']) await day(name).click()
  await expect(page.getByText('0 8 * * 5')).toBeVisible()
})
