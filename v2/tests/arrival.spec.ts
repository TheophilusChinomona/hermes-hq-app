import { here } from './support/platform'
import { expect, test } from './support/fixture'

test('the first connection on a new Mac brings the Bot in once and leads to its chat', async ({
  hq: { page, app },
}, info) => {
  await expect(page.locator('#composer')).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'You’re connected' })).toHaveCount(0)
  await app.evaluate(() => {
    process.env.HQ_BOT_TEST_ARRIVAL = '1'
  })
  await page.reload()
  const arrival = page.getByRole('dialog', { name: 'You’re connected' })
  await expect(arrival).toBeVisible()
  await expect(arrival).toContainText(here('Connected to Hermes on this Mac'))
  await expect(arrival).toContainText(/Bot found · \w+/)
  await expect(arrival).toContainText(/more agents? came with it/)
  await expect(arrival.getByRole('button', { name: 'Open chat' })).toBeFocused()
  await page.waitForTimeout(2300)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.screenshot({ path: info.outputPath('arrival-' + colorScheme + '.png'), scale: 'css' })
  }
  await arrival.getByRole('button', { name: 'Open chat' }).click()
  await expect(arrival).toHaveCount(0)
  await expect(page.locator('#composer')).toBeVisible()
  await page.reload()
  await expect(page.locator('#composer')).toBeVisible()
  await page.waitForTimeout(800)
  await expect(arrival).toHaveCount(0)
})
