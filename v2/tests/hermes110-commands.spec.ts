import { expect, jasper, test } from './support/fixture'
import type { Fixture } from './support/fixture'
import type { Page } from '@playwright/test'

test.use({ withAgent: true })

function commands(server: Fixture, answers: Record<string, () => unknown>) {
  const base = server.answer.bind(server)
  const names = ['goal', 'loop', 'review', 'status', 'btw']
  server.answer = (profile, method, params) => {
    if (method === 'commands.catalog')
      return {
        pairs: names.map((n) => ['/' + n, n]),
        commands: Object.fromEntries(names.map((n) => ['/' + n, { slash_exec: true }])),
      }
    return answers[method]?.() ?? base(profile, method, params)
  }
}
async function pastePicture(page: Page) {
  await page.locator('#composer').evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'chart.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.attachment-tray')).toContainText('chart.png')
}

test('set a goal after one review and send its first message once', async ({ hq: { page, server } }) => {
  commands(server, { 'slash.exec': () => ({ type: 'send', message: 'Goal: write the guide', display: '/goal Write the guide' }) })
  await jasper(page)
  await page.locator('#composer').fill('/goal Write the guide')
  await page.locator('#composer').press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('keeps working across turns')
  await dialog.getByRole('button', { name: 'Set goal' }).click()
  await expect(page.locator('#composer')).toHaveValue('')
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(1)
  expect(server.calls.filter((c) => c.method === 'slash.exec').map((c) => c.params.command)).toEqual(['/goal Write the guide'])
})

test('a reviewer takes the file and a report refuses it without losing it', async ({ hq: { page, server } }) => {
  commands(server, { 'slash.exec': () => ({ type: 'exec', output: 'Looks right.', attachments_used: true }) })
  await jasper(page)
  const box = page.locator('#composer')
  await pastePicture(page)
  await box.fill('/status')
  await box.press('Enter')
  await expect(page.getByRole('alert')).toContainText('/status does not take attachments')
  expect(server.calls.some((c) => c.method === 'slash.exec')).toBe(false)
  await page.keyboard.press('Escape')
  await expect(page.locator('.attachment-tray')).toContainText('chart.png')
  await box.fill('/review the chart')
  await box.press('Enter')
  await expect(page.getByRole('dialog')).toContainText('Files with this command: chart.png')
  await page.getByRole('button', { name: 'Run /review' }).click()
  await expect(page.getByRole('dialog')).toContainText('Looks right.')
  await page.keyboard.press('Escape')
  await expect(page.locator('.attachment-tray')).toHaveCount(0)
})
