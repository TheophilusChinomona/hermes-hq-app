import { expect, jasper, test } from './support/fixture'

test('words selected in a reply can be looked up, read aloud and found in the chat', async ({
  hq: { page, app },
}) => {
  await jasper(page)
  await app.evaluate(({ BrowserWindow }) => {
    const state = globalThis as unknown as { lookedUp: number }
    state.lookedUp = 0
    for (const window of BrowserWindow.getAllWindows())
      window.webContents.showDefinitionForSelection = () => {
        state.lookedUp++
      }
  })
  const words = page.locator('.message.assistant .markdown p', { hasText: 'Ten minutes with the samples' })
  await words.evaluate((el) => {
    const range = new Range()
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!
    range.setStart(text, 6)
    range.setEnd(text, 17)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
  })
  await words.click({ button: 'right', position: { x: 60, y: 8 } })
  const menu = page.locator('.menu')
  await expect(menu.getByRole('menuitem', { name: 'Read selection aloud' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Find in chat' })).toBeVisible()
  // Look Up is the Mac's own dictionary.
  if (process.platform !== 'darwin') return expect(menu.getByRole('menuitem', { name: /^Look Up/ })).toHaveCount(0)
  await menu.getByRole('menuitem', { name: /^Look Up “.+”/ }).click()
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { lookedUp: number }).lookedUp))
    .toBe(1)
})

test('one step goes back to the very first message, however many pages away', async ({
  hq: { page, server },
}) => {
  const rows = server.threads.get('jasper-main')!
  rows.splice(
    0,
    rows.length,
    ...Array.from({ length: 420 }, (_, i) => ({
      row_id: i + 1,
      role: i % 2 ? 'assistant' : 'user',
      text: 'Note number ' + (i + 1),
    })),
  )
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat')
  await expect(chat).toContainText('Note number 420')
  await expect(chat.getByRole('button', { name: 'Load earlier messages' })).toBeAttached()
  await page.getByRole('button', { name: 'Chat actions' }).click()
  await page.getByRole('menuitem', { name: 'Go to first message' }).click()
  await expect(chat.getByText('Note number 1', { exact: true })).toBeInViewport({ timeout: 20000 })
  await expect(chat.getByRole('button', { name: 'Load earlier messages' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Scroll to bottom' }).click()
  await expect(chat.getByText('Note number 420', { exact: true })).toBeInViewport()
  await page.keyboard.press('ControlOrMeta+Home')
  await expect(chat.getByText('Note number 1', { exact: true })).toBeInViewport()
})

test('a thread that opens with files shows them on its row', async ({ hq: { page, server } }) => {
  await jasper(page)
  await page.locator('.chat .assistant .bubble').last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reply in a thread' }).click()
  await page.getByRole('textbox', { name: 'Reply in thread' }).fill('Compare these')
  await page.keyboard.press('Enter')
  await expect
    .poll(() =>
      [...server.threads].some(([, rows]) => rows.some((row) => String(row.text).includes('Compare these'))),
    )
    .toBe(true)
  const pane = page.getByRole('complementary', { name: 'Reply thread' })
  await expect(pane.locator('.assistant .bubble')).toContainText('Compare these')
  await page.keyboard.press('Escape')
  const [, rows] = [...server.threads].find(([, rows]) =>
    rows.some((row) => String(row.text).includes('Compare these')),
  )!
  const first = rows.find((row) => String(row.text).includes('Compare these'))!
  first.text = '@file:`/Users/me/plan.pdf`\n@image:`/Users/me/lamp.png`\n' + first.text
  await page.reload()
  await page.getByTitle('Jasper', { exact: true }).click()
  const marker = page.locator('.thread-marker')
  // Opening the thread reads its saved messages, as scrolling to a newer one does.
  await marker.click()
  await expect(pane).toContainText('plan.pdf')
  await page.keyboard.press('Escape')
  await expect(marker.locator('.thread-file')).toHaveText('plan.pdf', { timeout: 15000 })
  await expect(marker.locator('.thread-photo')).toHaveCount(1)
  await expect(marker).toHaveAttribute('aria-description', /1 photo, File, plan\.pdf/)
  await page.screenshot({ path: 'test-results/thread-media.png' })
})

test('a used-up plan leads to that provider’s accounts', async ({ hq: { page, server } }) => {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) =>
    method === 'model.options' && profile === 'jasper'
      ? {
          providers: [
            {
              slug: 'openai-codex',
              name: 'OpenAI Codex',
              authenticated: true,
              models: ['gpt-6'],
              usage: { windows: [{ label: 'Weekly', used_percent: 97 }] },
            },
          ],
        }
      : answer(profile, method, params)
  await page.reload()
  await jasper(page)
  await page.getByRole('button', { name: /Model and controls for/ }).click()
  await page.getByRole('button', { name: 'Thinking & controls', exact: true }).click()
  await page.getByRole('button', { name: 'Add backup OpenAI Codex account…' }).click()
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toContainText(
    'Add another openai-codex account',
  )
})
