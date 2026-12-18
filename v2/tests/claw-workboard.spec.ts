import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
test('OpenClaw Workboard reviews keyboard and pointer moves and reconciles conflicting edits', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    const card = {
      id: 'card',
      title: 'Match inks',
      status: 'todo',
      notes: 'Order a sample pack',
      agentId: 'main',
      priority: 'high',
      updatedAt: 10,
    }
    const desk = { key: 'agent:main:desk', columnId: 'first', title: 'Print run' }
    Object.assign(studio.methods, {
      'workboard.cards.list': () => ({
        boards: [
          { id: 'default', name: 'Print tasks', kind: 'cards' },
          { id: 'desk', name: 'Sessions', kind: 'sessions' },
        ],
        cards: [card],
        statuses: ['todo', 'review', 'done'],
      }),
      'workboard.cards.move': ({
        status,
        expectedUpdatedAt,
      }: {
        status: string
        expectedUpdatedAt: number
      }) => {
        if (card.updatedAt !== expectedUpdatedAt) return { ok: false }
        card.status = status
        card.updatedAt++
        return { ok: true }
      },
      'workboard.cards.update': ({ patch }: { patch: { notes: string } }) => {
        card.notes = patch.notes
        card.updatedAt++
        return { ok: true }
      },
      'workboard.sessionsBoard.read': () => ({
        columns: [
          { id: 'first', label: 'Inbox' },
          { id: 'last', label: 'Done' },
        ],
        sessions: [desk, { key: 'agent:main:cron:run', title: 'Recurring job', columnId: 'first' }],
      }),
      'workboard.sessionsBoard.move': ({ columnId }: { columnId: string }) => {
        desk.columnId = columnId
        return { ok: true }
      },
    })
    const page = await openStudio(hq, studio, true)
    const { item, click, view, open } = toolbox(page)
    await open('Manage Workboard')
    await item('Print tasks').click()
    const match = page.locator('.claw-card-info').filter({ hasText: 'Match inks' })
    await match.focus()
    await match.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('board.png') })
    await match.press('Alt+ArrowRight')
    await expect(page.getByText('Review · Move card')).toBeVisible()
    expect(card.status).toBe('todo')
    await click('Move card')
    await expect.poll(() => card.status).toBe('review')
    await match.click()
    await click('Edit card')
    await page.getByLabel('Notes', { exact: true }).fill('Use blue ink')
    await click('Review changes')
    card.updatedAt++
    card.notes = 'Print a proof'
    await click('Edit card')
    await expect(page.getByText('Print a proof')).toBeVisible()
    expect(studio.calls.filter((c) => c.method === 'workboard.cards.update')).toHaveLength(0)
    await click('Apply my changes')
    await click('Apply my changes')
    await expect(page.getByText('Card updated.')).toBeVisible()
    expect(card.notes).toBe('Use blue ink')
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await view('activity')
    await view('workboard')
    await item('Sessions').click()
    await expect(page.getByText('Recurring job')).toHaveCount(0)
    await page.getByLabel('Board layout').selectOption('list')
    const press = page.locator('.claw-card-info').filter({ hasText: 'Print run' })
    const target = page.locator('.claw-lane[aria-label="Done"]')
    await target.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('sessions.png') })
    await press.dragTo(target)
    await expect(page.getByText('Review · Move session')).toBeVisible()
    await click('Move session')
    await expect(target).toContainText('Print run')
    expect(studio.calls.find((c) => c.method === 'workboard.sessionsBoard.move')?.params).toEqual({
      boardId: 'desk',
      sessionKey: desk.key,
      columnId: 'last',
    })
  } finally {
    studio.close()
  }
})
