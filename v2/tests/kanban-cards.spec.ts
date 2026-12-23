import type { ChatCard } from '../src/shared/kanbanCards'
import type { Ops } from '../src/shared/types'
import { expect, jasper, test } from './support/fixture'

type Method = 'agentChatCards' | 'agentTask' | 'agentBoard'
type Request = { [M in Method]: [method: M, query: Ops[M][0]] }[Method]

test('Cards show this chat’s live work, open the matching board and return to the draft', async ({
  hq: { app, page, resize },
}) => {
  await page.clock.install()
  await jasper(page)
  const chat = page.locator('.chat')
  const draft = chat.getByLabel('Prompt', { exact: true })
  await draft.fill('Keep the paper samples together')
  const pill = chat.locator('.activity-pill')
  const shelf = chat.getByRole('region', { name: 'Activity', exact: true })
  await expect(pill).toHaveCount(0)
  const win = await app.browserWindow(page)
  const control = await win.evaluateHandle(({ webContents }) => {
    const base = { sessionId: 'jasper-main', board: 'print', assignee: 'otto' }
    const rows: ChatCard[] = [
      { ...base, status: 'running', id: 'proof', title: 'Check the proof', assignee: 'Otto', startedAt: Date.now() / 1000 - 225 },
      { ...base, board: 'paper', status: 'review', id: 'proof', title: 'Review the paper' },
      { ...base, status: 'todo', id: 'fold', title: 'Fold the sample', waitingOn: 'Check the proof' },
      { ...base, status: 'running', id: 'other', title: 'Another chat', sessionId: 'atlas-main' },
    ]
    const state = {
      rows,
      fallback: false,
      reads: 0,
      opened: [] as string[],
      notify: () => webContents.send('hq:event', { kind: 'boardChanged', board: 'print' }),
    }
    webContents.ipc.handle('hq:call', (_event: unknown, ...[method, q]: Request) => {
      if (method === 'agentChatCards') {
        state.reads++
        return state.rows
      }
      if (method === 'agentBoard') return {
        board: state.fallback ? 'default' : q.board || 'default', boards: [{ slug: 'print', name: 'Print' }], tasks: [], writable: false,
      }
      if (method === 'agentTask') {
        state.opened.push([q.profile, q.board, q.id].join('/'))
        return {
          ...rows[0], priority: 1, writable: false, skills: [], parents: [], children: [],
          events: [], files: [], comments: [], runs: [], body: 'Inspect the margins.',
        }
      }
    })
    return state
  })
  await win.dispose()
  await page.clock.fastForward(16_000)
  await control.evaluate((s) => s.notify())
  await expect(pill).toHaveText('3 cards')
  const toggle = shelf.locator('[data-kind=cards]')
  await expect(chat.locator('.chat-title .working')).toHaveCount(1)
  await pill.press('Enter')
  await expect(toggle).toContainText('2 running · 1 waiting')
  await toggle.press('Enter')
  const proof = shelf.getByRole('button', { name: /Check the proof Otto/ })
  await expect(proof).toContainText('Otto · Running 4m')
  await expect(shelf).toContainText('Waiting on Check the proof')
  await expect(shelf).not.toContainText('Another chat')
  await proof.press('Escape')
  await expect(toggle).toBeFocused()
  await toggle.press('Enter')
  for (const [width, height] of [[1440, 900], [520, 500]]) {
    await resize(width, height)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(proof).toBeInViewport({ ratio: 1 })
      await expect(draft).toBeInViewport({ ratio: 1 })
      expect(await shelf.locator('.activity-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    }
  }
  const visibility = (hidden: boolean) => page.evaluate((value) => {
    if (value) Object.defineProperty(document, 'hidden', { configurable: true, value })
    else Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await visibility(true)
  const reads = await control.evaluate((s) => s.reads)
  await page.clock.fastForward(65_000)
  expect(await control.evaluate((s) => s.reads)).toBe(reads)
  await visibility(false)
  await expect(proof).toContainText('Running 5m')
  await proof.press('Enter')
  const task = page.getByRole('region', { name: 'Task details' })
  await expect(task).toContainText('Inspect the margins.')
  expect(await control.evaluate((s) => s.opened[0])).toBe('jasper/print/proof')
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Keep the paper samples together')
  await control.evaluate((s) => {
    s.rows = [{ ...s.rows[2], status: 'ready', waitingOn: undefined }]
    s.notify()
  })
  await expect(shelf).toContainText('1 waiting')
  await expect(shelf).toContainText('Waiting to start')
  await expect(chat.locator('.chat-title .working')).toHaveCount(0)
  await control.evaluate((s) => { s.fallback = true })
  await shelf.getByRole('button', { name: /Fold the sample/ }).press('Enter')
  await expect(page.getByText('This board is no longer available.')).toBeVisible()
  expect(await control.evaluate((s) => s.opened.some((id) => id.includes('/default/')))).toBe(false)
  await page.keyboard.press('Escape')
  await control.evaluate((s) => {
    s.rows = []
    s.notify()
  })
  await expect(shelf).toHaveCount(0)
  await expect(pill).toHaveCount(0)
  await expect(draft).toHaveValue('Keep the paper samples together')
})
