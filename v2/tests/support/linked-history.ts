import type { ElectronApplication, Page } from '@playwright/test'
import { Fixture, expect } from './fixture'
import { base, installStudio } from './studio'

/** Two fictional authenticated endpoints with the ordinary linked-chat IPC. */
export async function linkedHistory(hq: { app: ElectronApplication; page: Page }, rows: Record<string, unknown>[], active?: string) {
  const { app, page } = hq
  const studio = new Fixture()
  studio.threads.set('jasper-main', rows)
  if (active) studio.active.set('jasper-main', active)
  const close = () => {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
  try {
    await installStudio(app, studio)
    await app.evaluate(() => { (globalThis as any).studioAttempts = 1 })
    await page.evaluate(address => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find(window => window !== page)!
    await expect(remote.locator('.bot-button[data-profile="jasper"]')).toBeVisible()
    await remote.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Add Bots from gateways')
    await search.press('Enter')
    const picker = page.getByRole('dialog', { name: 'Add Bots from gateways' })
    const toggle = picker.getByRole('switch', { name: /Jasper.*Studio/ })
    await toggle.click()
    await expect(toggle).toBeChecked()
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.getByTitle('Jasper · @jasper · Studio', { exact: true }).click()
    const chat = page.locator('dialog.linked-chat')
    await expect(chat).toBeVisible()
    return { studio, chat, remote, close }
  } catch (error) { close(); throw error }
}
