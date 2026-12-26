import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'

test.use({ withAgent: true })

type Server = { send: (profile: string, sid: string, type: string, payload: Record<string, unknown>) => unknown }
const reply = (server: Server, turn_id: string, text: string) => {
  server.send('jasper', 'jasper-main', 'message.start', { turn_id })
  server.send('jasper', 'jasper-main', 'message.complete', { text, status: 'completed' })
}
const suggest = (server: Server, turn_id: string, text: string) =>
  server.send('jasper', 'jasper-main', 'prompt.suggestion', { text, turn_id })

async function turnOn(page: Page) {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('combobox')
  await search.fill('autocomplete')
  await search.press('Enter')
  const toggle = page.getByRole('switch', { name: 'Suggest next message' })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(toggle).toHaveCount(0)
}

test('the message box suggests nothing until the switch is on', async ({ hq: { page, server } }) => {
  await jasper(page)
  const box = page.locator('#composer')
  reply(server, 'turn-1', 'Three samples fit.')
  suggest(server, 'turn-1', 'Order the first sample')
  await expect(page.getByRole('log', { name: 'Messages' }).getByText('Three samples fit.')).toBeVisible()
  await page.waitForTimeout(300)
  await expect(page.locator('.prompt-suggestion')).toHaveCount(0)
  await box.press('Tab')
  await expect(box).toHaveValue('')
  await expect(box).not.toBeFocused()
  // The one Hermes already sent is there as soon as the switch goes on.
  await turnOn(page)
  await expect(page.locator('.prompt-suggestion')).toContainText('Order the first sample')
})

test('a suggested message fills the draft and never sends', async ({ hq: { page, server } }, info) => {
  await jasper(page)
  await turnOn(page)
  const box = page.locator('#composer')
  const ghost = page.locator('.prompt-suggestion')
  await box.focus()
  const idle = (await box.boundingBox())!
  reply(server, 'turn-1', 'Three samples fit.')
  suggest(server, 'turn-1', 'Order the first sample')
  await expect(ghost).toContainText('Order the first sample')
  await expect(box).toHaveAccessibleDescription('Suggested message: Order the first sample. Press Tab to use it.')
  expect((await box.boundingBox())!).toEqual(idle)
  await page.screenshot({ path: info.outputPath('suggestion.png'), scale: 'css' })

  await box.press('Enter')
  await expect(ghost).toBeVisible()
  await box.pressSequentially('Wait')
  await expect(ghost).toHaveCount(0)
  await box.fill('')
  await expect(ghost).toBeVisible()

  await box.press('Tab')
  await expect(box).toHaveValue('Order the first sample')
  await expect(box).toBeFocused()
  await expect(ghost).toHaveCount(0)
  expect(await box.evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe('Order the first sample'.length)
  await box.press('ControlOrMeta+z')
  await expect(box).toHaveValue('')
  await box.press('ArrowRight')
  await expect(box).toHaveValue('Order the first sample')
  await box.fill('')
  await page.getByRole('button', { name: 'Use suggestion' }).click()
  await expect(box).toHaveValue('Order the first sample')
  await expect(box).toBeFocused()
  await box.fill('')

  await box.press('Escape')
  await expect(ghost).toHaveCount(0)
  reply(server, 'turn-2', 'Two are in stock.')
  suggest(server, 'turn-1', 'Order the first sample')
  await page.waitForTimeout(300)
  await expect(ghost).toHaveCount(0)
  const long = 'Compare the two samples again under the same light and write down which finish looks closer to the old one'
  suggest(server, 'turn-2', long)
  await expect(ghost).toContainText(long)
  expect((await box.boundingBox())!.height).toBe(idle.height)
  await page.setViewportSize({ width: 620, height: 700 })
  const [text, tab, field] = await Promise.all([
    ghost.locator('span').boundingBox(),
    ghost.getByRole('button').boundingBox(),
    box.boundingBox(),
  ])
  expect(text!.x + text!.width).toBeLessThanOrEqual(tab!.x)
  expect(tab!.x + tab!.width).toBeLessThanOrEqual(field!.x + field!.width + 0.5)
  await page.screenshot({ path: info.outputPath('long.png'), scale: 'css' })
  for (const size of ['large', 'larger']) {
    await page.evaluate((value) => (document.documentElement.dataset.chatSize = value), size)
    const line = await box.evaluate((e) => parseFloat(getComputedStyle(e).lineHeight))
    const [over, under] = [(await ghost.boundingBox())!, (await box.boundingBox())!]
    expect(over.height).toBeCloseTo(line, 0)
    expect(over.y).toBeCloseTo(under.y, 0)
  }
  await page.screenshot({ path: info.outputPath('larger.png'), scale: 'css' })

  server.send('jasper', 'jasper-main', 'message.start', { turn_id: 'turn-3' })
  await expect(ghost).toHaveCount(0)
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('a half-typed message is never completed', async ({ hq: { page, server } }) => {
  await jasper(page)
  await turnOn(page)
  const box = page.locator('#composer')
  await box.fill('Compare the samples')
  await box.press('Enter')
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(1)
  reply(server, 'turn-1', 'They match.')
  await expect(page.getByRole('log', { name: 'Messages' }).getByText('They match.')).toBeVisible()
  await box.fill('Compare')
  await page.waitForTimeout(300)
  await box.press('End')
  await box.press('ArrowRight')
  await expect(box).toHaveValue('Compare')
  await expect(page.locator('.prompt-suggestion')).toHaveCount(0)
})
