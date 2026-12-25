import type { Ops } from '../src/shared/types'
import type { TaskDetail } from '../src/shared/agent'
import { expect, jasper, test } from './support/fixture'

type Asked = {
  method: 'agentBoard' | 'agentTask' | 'watchBoard'
  query: Partial<Ops['agentBoard'][0] & Ops['agentTask'][0]>
}

// Only this window receives these replies, so no Hermes profile or worker is needed.
test('Undo archives a card just added, and leaves one that changed since', async ({ hq: { app, page } }) => {
  await jasper(page)
  const win = await app.browserWindow(page)
  const control = await win.evaluateHandle(({ webContents }) => {
    const state = {
      cards: [] as TaskDetail[],
      touch: () => {
        state.cards[0].revision = 'later'
      },
    }
    const handle = async (_: unknown, method: Asked['method'], query: Asked['query']) => {
      if (method === 'agentBoard') {
        const made = query.create
        if (made)
          state.cards.unshift({
            id: made.id,
            title: made.title,
            body: made.body,
            status: 'blocked',
            priority: 0,
            revision: 'new',
            editable: true,
            writable: true,
            goalMode: false,
            skills: [],
            parents: [],
            children: [],
            events: [],
            files: [],
            log: '',
            comments: [],
            runs: [],
          })
        return {
          board: 'default',
          boards: [{ slug: 'default', name: 'Default' }],
          tasks: state.cards.filter((c) => c.status !== 'archived'),
          writable: true,
          instance: 'one',
          revision: 'r' + state.cards.length,
          more: false,
          saved: made ? { id: made.id, status: 'blocked', replayed: false } : null,
        }
      }
      if (method === 'agentTask') {
        const card = state.cards.find((c) => c.id === query.id)!
        if (query.change?.action === 'archive' && query.change.revision === card.revision)
          card.status = 'archived'
        return { ...card }
      }
    }
    webContents.ipc.handle('hq:call', handle as never)
    return state
  })
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'Kanban', exact: true })
    .press('Enter')
  const panel = page.locator('.work-scroll')
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  const add = async (title: string) => {
    await button('New task').click()
    await panel.getByLabel('Task title').fill(title)
    await button('Save task').click()
    await expect(panel.getByRole('button', { name: new RegExp(title) })).toBeVisible()
  }
  await add('Order brass hooks')
  await expect(panel).toContainText('Added “Order brass hooks”')
  await button('Undo').click()
  await expect(panel).toContainText('Card removed')
  await expect(panel.getByRole('button', { name: /Order brass hooks/ })).toHaveCount(0)
  await add('Measure the shelf')
  await expect(button('Undo')).toBeVisible()
  await control.evaluate((state) => state.touch())
  await button('Undo').click()
  await expect(panel).toContainText('The card changed. It’s still on the board.')
  await expect(panel.getByRole('button', { name: /Measure the shelf/ })).toBeVisible()
})
