import { expect, jasper, test } from './support/fixture'

test.use({ withAgent: true })

type Studio = Parameters<Parameters<typeof test>[2]>[0]['hq']
const sent = (hq: Studio) =>
  hq.server.calls.filter((c) => c.method === 'prompt.submit').map((c) => String(c.params.text))
async function goOffline({ page, server }: Studio) {
  await expect
    .poll(() => page.evaluate(async () => (await window.hq.call('recentChats', undefined))?.selected))
    .toBe('jasper::')
  server.offline = true
  await page.reload()
  await expect(page.getByRole('button', { name: 'Offline · Reconnect' })).toBeEnabled()
}
async function queue({ page }: Studio, text: string) {
  await page.locator('#composer').fill(text)
  await page.locator('#composer').press('Enter')
  await expect(page.locator('#composer')).toHaveValue('')
}

test('messages written offline wait in order and send once after reconnecting', async ({ hq }) => {
  const { page, server } = hq
  await jasper(page)
  await goOffline(hq)
  const list = page.getByRole('region', { name: 'Queued messages' })
  await queue(hq, 'First offline note')
  await expect(list.getByRole('status')).toHaveText('Queued')
  await page.locator('#composer').evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File(['plan'], 'plan.txt', { type: 'text/plain' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(1)
  await queue(hq, 'Second offline note')
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(0)
  await queue(hq, 'Cancel this note')
  await expect(list.getByRole('status')).toHaveText('3 Queued')
  await expect(list).toContainText('Second offline note · plan.txt')
  await list.getByRole('button', { name: 'Cancel queued message' }).last().click()
  await list.getByRole('button', { name: 'Edit queued message' }).first().click()
  await list.getByRole('textbox', { name: 'Queued message' }).fill('First note, edited')
  await list.getByRole('textbox', { name: 'Queued message' }).press('Enter')
  await expect(list).toContainText('First note, edited')
  expect(sent(hq)).toEqual([])

  await page.locator('#composer').fill('Still writing')
  server.offline = false
  await page.locator('.offline-toast').click()
  await expect(list).toHaveCount(0, { timeout: 20_000 })
  await expect.poll(() => sent(hq).length).toBe(2)
  expect(sent(hq)[0]).toBe('First note, edited')
  expect(sent(hq)[1]).toContain('Second offline note')
  await expect(page.locator('#composer')).toHaveValue('Still writing')
  // Nothing goes out a second time on the next refresh.
  await page.reload()
  await expect(page.locator('.cached-chat')).toHaveCount(0)
  await expect(page.locator('#composer')).toHaveValue('Still writing')
  expect(sent(hq)).toHaveLength(2)
})

test('a queue from before a relaunch waits for Resume, and a refusal holds the rest', async ({ hq }) => {
  await jasper(hq.page)
  await goOffline(hq)
  await queue(hq, 'Held note one')
  await queue(hq, 'Held note two')
  hq.server.offline = false
  const next = await hq.relaunch()
  await next.page.locator('.bot-button[data-profile="jasper"]').click()
  const list = next.page.getByRole('region', { name: 'Queued messages' })
  await expect(list.getByRole('status')).toHaveText('Queue Paused · 2 Messages')
  await expect(next.page.locator('.cached-chat')).toHaveCount(0)
  expect(sent(next)).toEqual([])
  next.server.failNext = true
  await list.getByRole('button', { name: 'Resume' }).click()
  await expect(list.getByRole('status')).toHaveText('Queue Paused')
  await expect(list).toContainText('Held note two')
  await expect(next.page.locator('.message').filter({ hasText: 'Held note one' })).toHaveCount(1)
  await list.getByRole('button', { name: 'Resume' }).click()
  await expect(list).toHaveCount(0)
  await expect.poll(() => sent(next)).toEqual(['Held note one', 'Held note two'])
})

test('a reply written offline still names the message it answers', async ({ hq }) => {
  const { page, server } = hq
  await jasper(page)
  await goOffline(hq)
  await page.locator('[data-mid="row:11"] .bubble').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Reply', exact: true }).click()
  await expect(page.locator('.quote-preview')).toBeVisible()
  await queue(hq, 'How many copies?')
  await expect(page.locator('.quote-preview')).toHaveCount(0)
  server.offline = false
  await page.locator('.offline-toast').click()
  await expect
    .poll(() => server.calls.find((c) => c.method === 'prompt.submit')?.params, { timeout: 20_000 })
    .toMatchObject({ text: 'How many copies?', reply_to: { author: 'assistant', row_id: 11 } })
})
