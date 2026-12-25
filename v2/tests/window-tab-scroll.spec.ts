import type { Locator } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'

test.skip(process.platform === 'linux', 'Window tabs belong to the Mac and Windows apps')

test('a held tab scrolls past the edge, Escape cancels, and dropping does not switch chats', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const bar = page.getByRole('tablist', { name: 'Open chats' })
  const tabs = bar.getByRole('tab')
  const badge = page.locator('.window-overflow span')
  for (const name of ['Atlas', 'Tulip', 'Orbit', 'Cove']) {
    await page.locator('.sidebar').getByTitle(name, { exact: true }).click()
    await expect(tabs.last()).toHaveAccessibleName(name)
  }
  const order = await tabs.allTextContents()
  const draft = page.locator('#composer')
  await draft.fill('Keep the Cove draft')
  await expect(badge).toHaveCount(0)
  await resize(520, 500)
  await expect(badge).toHaveText(/^\+\d+$/)
  const view = (await bar.boundingBox())!
  const offset = () => bar.evaluate((el) => el.scrollLeft)
  const remaining = () => bar.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft)
  await expect.poll(remaining).toBeLessThanOrEqual(1)
  await expect.poll(offset).toBeGreaterThan(0)

  async function dragToEdge(tab: Locator, x: number) {
    const box = (await tab.boundingBox())!
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + box.width / 2, y)
    await page.mouse.down()
    await page.mouse.move(x, y)
  }

  // Do not move the pointer again. Scrolling should continue until the first tab.
  await dragToEdge(tabs.last(), view.x + 2)
  await expect.poll(offset).toBeLessThanOrEqual(1)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(tabs).toHaveText(order)
  await expect.poll(remaining).toBeLessThanOrEqual(1)

  await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2)
  await page.mouse.wheel(0, -1000)
  await expect.poll(offset).toBeLessThanOrEqual(1)
  await dragToEdge(tabs.first(), view.x + view.width - 2)
  await expect.poll(remaining).toBeLessThanOrEqual(1)
  await page.mouse.up()
  await expect(tabs).toHaveText([...order.slice(1), order[0]])
  await expect(bar.getByRole('tab', { name: 'Cove' })).toHaveAttribute('aria-selected', 'true')
  await expect(draft).toHaveValue('Keep the Cove draft')
  await resize(1440, 900)
  await expect(badge).toHaveCount(0)
})
