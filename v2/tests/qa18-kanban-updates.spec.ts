import type { AgentOps, CardEstimate, TaskDetail } from '../src/shared/agent'
import type { Ops } from '../src/shared/types'
import { expect, jasper, test, type Session } from './support/fixture'

type Method = 'agentBoard' | 'agentTask' | 'watchBoard' | 'agentCardEstimate' | 'agentCardEvidence'
type Request = { [M in Method]: [method: M, query: Ops[M][0]] }[Method]

// Only this test window receives these replies. No Hermes profile, worker or model
// is needed to put two reads in flight or to finish an estimate after navigation.
async function controlledBoard({ app, page }: Session, openCard = true) {
  await jasper(page)
  const win = await app.browserWindow(page)
  const control = await win.evaluateHandle(({ webContents }) => {
    const card: TaskDetail = {
      id: 'layout',
      title: 'Check layout',
      body: 'Measure the gutter.',
      status: 'running',
      priority: 4,
      revision: 'first',
      editable: true,
      writable: true,
      goalMode: false,
      skills: [],
      parents: [{ id: 'proof', title: 'Prepare proof', status: 'done', priority: 1 }],
      children: [],
      events: [],
      files: [{ id: 1, name: 'draft.txt', size: 5, at: 100 }],
      log: 'First pass',
      comments: [],
      runs: [],
    }
    const boards = [
      { slug: 'default', name: 'Default' },
      { slug: 'print', name: 'Print' },
    ]
    const state = {
      card,
      currentBoard: 'default',
      readOnly: (readOnly: boolean) => webContents.send('hq:event', { kind: 'utilityAccess', readOnly }),
      watches: [] as (string | undefined)[],
      estimates: [] as AgentOps['agentCardEstimate'][0][],
      reads: 0,
      hold: false,
      release: () => {},
      finish: (_answer?: CardEstimate) => {},
      files: 0,
      retrieve: (_name?: string) => {},
      notify: (board = 'default') => webContents.send('hq:event', { kind: 'boardChanged', board }),
    }
    webContents.ipc.handle('hq:call', async (_: unknown, ...[method, query]: Request) => {
      if (method === 'watchBoard') state.watches.push(query.board)
      if (method === 'agentBoard') {
        return {
          board: query.board || state.currentBoard,
          boards,
          tasks: query.archived ? [] : [card],
          writable: card.writable,
          revision: 'one',
          more: false,
        }
      }
      if (method === 'agentTask') {
        state.reads++
        const snapshot =
          query.id === 'proof'
            ? { ...card, ...card.parents[0], parents: [], children: [card], files: [], log: 'Proof only' }
            : { ...card }
        if (state.hold) {
          state.hold = false
          await new Promise<void>((resolve) => {
            state.release = resolve
          })
        }
        return snapshot
      }
      if (method === 'agentCardEstimate') {
        state.estimates.push(query)
        return new Promise<CardEstimate>((resolve, reject) => {
          state.finish = (answer) => (answer ? resolve(answer) : reject(Error('Estimator unavailable.')))
        })
      }
      if (method === 'agentCardEvidence') {
        state.files++
        return new Promise((resolve) => {
          state.retrieve = (name = 'draft.txt') => resolve({ name, data: 'ZHJhZnQ=' })
        })
      }
    })
    return state
  })
  await win.dispose()
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'Kanban', exact: true })
    .press('Enter')
  const panel = page.locator('.work-scroll')
  const button = (name: string | RegExp) =>
    panel.getByRole('button', { name, exact: typeof name === 'string' })
  if (openCard) {
    await button(/Check layout/).press('Enter')
    await expect(button('Estimate effort')).toBeVisible()
  }
  return { control, panel, button }
}

test('A board event during a slow log read queues one fresh read and ignores other boards', async ({
  hq,
}) => {
  const { control, panel, button } = await controlledBoard(hq)
  await panel.getByText('Worker log', { exact: true }).press('Enter')
  const log = panel.locator('.kanban-evidence pre')
  await expect(log).toHaveText('First pass')
  const before = await control.evaluate((s) => {
    s.notify('print')
    return s.reads
  })
  await hq.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  expect(await control.evaluate((s) => s.reads)).toBe(before)
  const reads = await control.evaluate((s) => {
    s.hold = true
    s.card.log = 'Second pass'
    s.notify()
    return s.reads
  })
  await expect.poll(() => control.evaluate((s) => s.reads)).toBe(reads + 1)
  await control.evaluate((s) => {
    s.card.log = 'Third pass'
    s.card.revision = 'third'
    s.notify()
    s.notify()
  })
  // Flush the event delivery before completing the first read.
  await hq.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  await control.evaluate((s) => s.release())
  await expect(log).toHaveText('Third pass', { timeout: 3000 })
  expect(await control.evaluate((s) => s.reads)).toBe(reads + 2)

  await control.evaluate((s) => {
    s.hold = true
    s.card.log = 'Old task tail'
    s.notify()
  })
  await expect.poll(() => control.evaluate((s) => s.reads)).toBe(reads + 3)
  await button(/Prepare proof/).click()
  await panel.getByText('Worker log', { exact: true }).press('Enter')
  await expect(log).toHaveText('Proof only')
  await control.evaluate((s) => s.release())
  await expect(panel.getByRole('heading', { name: 'Prepare proof' })).toBeVisible()
  await expect(log).toHaveText('Proof only')
})

test('Removing evidence closes its preview and a late read cannot reopen it on a linked card', async ({
  hq,
}) => {
  const { control, panel, button } = await controlledBoard(hq)
  const urls = await hq.page.evaluateHandle(() => {
    const active = new Set<string>()
    const create = URL.createObjectURL
    const revoke = URL.revokeObjectURL
    URL.createObjectURL = (blob) => {
      const url = create(blob)
      active.add(url)
      return url
    }
    URL.revokeObjectURL = (url) => {
      active.delete(url)
      revoke(url)
    }
    return active
  })
  await button(/draft.txt/).click()
  await expect.poll(() => control.evaluate((s) => s.files)).toBe(1)
  await control.evaluate((s) => s.retrieve('replacement.txt'))
  await expect(panel.getByRole('alert')).toContainText('This file changed')
  await expect(panel.getByRole('link', { name: 'Save file' })).toHaveCount(0)
  expect(await urls.evaluate((s) => s.size)).toBe(0)
  await button('Try again').press('Enter')
  await expect.poll(() => control.evaluate((s) => s.files)).toBe(2)
  await control.evaluate((s) => s.retrieve())
  await expect(button('Close preview')).toBeVisible()
  await expect.poll(() => urls.evaluate((s) => s.size)).toBe(1)
  await control.evaluate((s) => {
    s.card.files = []
    s.notify()
  })
  await expect(button(/draft.txt/)).toHaveCount(0)
  await expect(button('Close preview')).toHaveCount(0)
  await expect.poll(() => urls.evaluate((s) => s.size)).toBe(0)
  await control.evaluate((s) => {
    s.card.files = [{ id: 2, name: 'draft.txt', size: 5, at: 200 }]
    s.notify()
  })
  await button(/draft.txt/).click()
  await expect.poll(() => control.evaluate((s) => s.files)).toBe(3)
  await button(/Prepare proof/).click()
  await expect(panel.getByRole('heading', { name: 'Prepare proof' })).toBeVisible()
  await control.evaluate((s) => s.retrieve())
  await hq.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  await expect(button('Close preview')).toHaveCount(0)
  // The late file may be held for a few milliseconds before it is let go.
  await hq.page.waitForTimeout(250)
  await expect.poll(() => urls.evaluate((s) => s.size)).toBe(0)
})

test('Estimate approval and delayed results belong to the chosen card and board', async ({ hq }) => {
  const { control, panel, button } = await controlledBoard(hq)
  await button('Estimate effort').press('Enter')
  await expect(panel).toContainText('Model charges may apply')
  await button('Cancel').press('Enter')
  expect(await control.evaluate((s) => s.estimates)).toEqual([])
  await button('Estimate effort').click()
  await button('Request estimate').click()
  await expect(panel).toContainText('Estimating effort')
  await button(/Prepare proof/).click()
  await expect(button('Estimate effort')).toBeVisible()
  await control.evaluate((s) =>
    s.finish({ complexity: 'M', tokens: 1240, model: 'fixture', rationale: 'Two layout passes.' }),
  )
  await expect(panel).not.toContainText('Two layout passes.')
  await button('Board').click()
  const board = panel.getByLabel('Kanban board')
  await board.selectOption('print')
  await expect(board).toHaveValue('print')
  await button(/Check layout/).click()
  await expect(button('Estimate effort')).toBeVisible()
  await expect(panel).not.toContainText('Two layout passes.')
  await button('Board').click()
  await board.selectOption('default')
  await expect(board).toHaveValue('default')
  await button(/Check layout/).click()
  await expect(panel).toContainText('Two layout passes.')
  await expect(button('Estimate again')).toBeVisible()
  expect(await control.evaluate((s) => s.estimates)).toEqual([
    { profile: 'jasper', board: 'default', id: 'layout', revision: 'first' },
  ])
  await control.evaluate((s) => s.readOnly(true))
  await expect(button('Estimate again')).toHaveCount(0)
  await expect(panel).toContainText('Two layout passes.')
  await control.evaluate((s) => {
    s.card.body = 'Measure all four margins.'
    s.card.revision = 'revised'
    s.notify()
  })
  await expect(panel).toContainText('Measure all four margins.')
  await expect(panel).not.toContainText('Two layout passes.')
})

test('An estimate failure remains on its card after following a dependency and needs explicit retry', async ({
  hq,
}) => {
  const { control, panel, button } = await controlledBoard(hq)
  await button('Estimate effort').click()
  await button('Request estimate').click()
  await expect(panel).toContainText('Estimating effort')
  await button(/Prepare proof/).click()
  await expect(button('Estimate effort')).toBeVisible()
  await control.evaluate((s) => s.finish())
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await button(/Check layout/).click()
  await expect(panel.getByRole('alert')).toContainText('Estimator unavailable')
  await button('Estimate effort').click()
  expect(await control.evaluate((s) => s.estimates.length)).toBe(1)
  await button('Request estimate').click()
  await expect.poll(() => control.evaluate((s) => s.estimates.length)).toBe(2)
  await control.evaluate((s) =>
    s.finish({ complexity: 'S', tokens: 800, model: 'fixture', rationale: 'Small print run.' }),
  )
  await expect(panel).toContainText('Small print run.')
  await expect(panel.getByRole('alert')).toHaveCount(0)
})

test('A permission change during estimate confirmation leaves only read access', async ({ hq }) => {
  const { control, panel, button } = await controlledBoard(hq)
  await button('Estimate effort').click()
  await expect(button('Request estimate')).toBeVisible()
  await control.evaluate((s) => {
    s.card.writable = false
    s.notify()
  })
  await expect(panel).toContainText('This board is read only.')
  await expect(button('Request estimate')).toHaveCount(0)
  await expect(button('Estimate effort')).toHaveCount(0)
  await expect(button('Reclaim')).toHaveCount(0)
  expect(await control.evaluate((s) => s.estimates)).toEqual([])
  await button(/Prepare proof/).click()
  await expect(panel.getByRole('heading', { name: 'Prepare proof' })).toBeVisible()
})

test('The visible board owns its event stream and read-only mode cancels a pending board removal', async ({
  hq,
}) => {
  const { control, panel, button } = await controlledBoard(hq, false)
  await expect(panel.getByLabel('Kanban board')).toHaveValue('default')
  await expect.poll(() => control.evaluate((s) => s.watches.at(-1))).toBe('default')
  await control.evaluate((s) => {
    s.currentBoard = 'print'
    s.notify()
  })
  await expect(panel.getByLabel('Kanban board')).toHaveValue('print')
  await expect.poll(() => control.evaluate((s) => s.watches.at(-1))).toBe('print')
  await button('Manage boards').click()
  await button('Delete board').click()
  await panel.getByLabel('Type print to confirm').fill('print')
  await expect(panel).toContainText('“Print” and its 1 task for every profile')
  await expect(button('Permanently delete board')).toBeEnabled()
  await control.evaluate((s) => s.readOnly(true))
  await expect(panel).toContainText('This board is read only.')
  await expect(button('Permanently delete board')).toHaveCount(0)
  await expect(panel.getByLabel('Board name')).toBeDisabled()
  await button('Cancel').click()
  await expect(button('New task')).toBeDisabled()
  await button(/Check layout/).click()
  await expect(panel).toContainText('This board is read only.')
  await expect(button('Reclaim')).toHaveCount(0)
  await expect(button('Estimate effort')).toHaveCount(0)
})
