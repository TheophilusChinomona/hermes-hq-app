import type { ElectronApplication, Page } from '@playwright/test'
import { Fixture, expect, jasper } from './fixture'
import { base, installStudio } from './studio'

export async function settingsGateway(
  { page, app }: { page: Page; app: ElectronApplication },
  prepare: (app: ElectronApplication, studio: Fixture) => Promise<void>,
  check: (remote: Page) => Promise<void>,
) {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & { studioAttempts: number }).studioAttempts = 1
    })
    await prepare(app, studio)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((p) => p !== page)!
    await jasper(remote)
    const shell = await app.browserWindow(remote)
    try {
      await shell.evaluate((win) => {
        win.setSize(520, 500)
        win.focus()
      })
    } finally {
      await shell.dispose()
    }
    await remote.waitForFunction(() => innerWidth === 520 && innerHeight === 500)
    await remote.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await check(remote)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
}
export const settingsButton = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export async function openSettingsResult(page: Page, name: string) {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  if (await dialog.isVisible()) {
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
  await settingsButton(page, 'Search').click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill(name)
  await search.press('Enter')
  await expect(page.locator('.agent-top h2')).toHaveText(name)
}
