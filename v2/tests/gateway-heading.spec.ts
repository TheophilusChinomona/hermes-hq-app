import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test.skip(process.platform === 'linux', 'All Gateways Together belongs to the Mac and Windows apps')

test('another gateway’s row opens its chat list, and its heading reconnects or signs in again', async ({
  hq: { app, page, resize },
}, info) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & { studioAttempts: number }).studioAttempts = 1
    })
    await resize(1360, 840)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await remote.locator('#composer').fill('Keep this draft')
    await page.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
    await page.bringToFront()
    const group = page.locator('.side-scroll').getByRole('region', { name: 'Studio Bots' })
    const milo = group.getByRole('button', { name: /^Milo, Studio/ })
    await milo.click({ button: 'right' })
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem')).toHaveText(['Open Chat', 'View Chats'])
    await page.screenshot({ path: info.outputPath('remote-row.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(milo).toBeFocused()
    await milo.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'View Chats' }).press('Enter')
    // The list opens over the chat that was there. Nothing is selected yet.
    await expect(remote.getByRole('dialog', { name: 'Chat history' })).toContainText('Bot Chat')
    expect(studio.calls.some((c) => c.profile === 'milo' && c.method === 'session.list')).toBe(true)
    await expect(remote.locator('.chat-title')).toContainText('Jasper')
    await remote.keyboard.press('Escape')
    await expect(remote.locator('#composer')).toHaveValue('Keep this draft')

    await page.bringToFront()
    const heading = group.getByRole('button', { name: 'Studio gateway actions' })
    await heading.click()
    await expect(menu.getByRole('menuitem', { name: 'Focus gateway' })).toBeEnabled()
    await expect(menu.getByRole('menuitem', { name: /Reconnect|Wake|Sign In Again/ })).toHaveCount(0)
    await menu.getByRole('menuitem', { name: 'Manage Gateways…' }).click()
    await expect(page.getByRole('dialog', { name: 'Gateways' })).toBeVisible()
    await page.keyboard.press('Escape')

    // The same section as other windows would report it.
    const { id } = await remote.evaluate(() => window.hq.call('gatewayTabs', {}))
    const win = await app.browserWindow(page)
    const asked = await win.evaluateHandle(({ webContents }, id) => {
      const state = { section: { state: 'offline', signedOut: true } as object, reconnects: [] as string[] }
      webContents.ipc.handle('hq:call', (_event: unknown, method: string, input: { id: string }) => {
        if (method === 'gatewayWake' || method === 'gatewayReconnect') {
          state.reconnects.push(input.id)
          state.section = { state: 'offline' }
          return method === 'gatewayWake' ? false : undefined
        }
        if (method !== 'gatewayDirectory')
          return method === 'gatewayList'
            ? { active: '', gateways: [{ id, name: 'Studio', base: 'https://studio.example.invalid:10000' }] }
            : undefined
        return [{ id, name: 'Studio', bots: [], ...state.section }]
      })
      return state
    }, id)
    const status = group.locator('.side-create')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(status).toHaveText('Signed out · Sign In Again…')
    await heading.click()
    await expect(menu.getByRole('menuitem').first()).toHaveText('Sign In Again…')
    await page.keyboard.press('Escape')
    await status.click()
    const signIn = page.getByRole('dialog', { name: 'Sign in again' })
    await expect(signIn.locator('input').first()).toHaveValue(/studio\.example\.invalid/)
    await page.keyboard.press('Escape')
    await asked.evaluate((state) => {
      state.section = { state: 'offline', sleeping: true }
    })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(status).toHaveText('Sleeping · Wake Gateway')
    await heading.click()
    await expect(menu.getByRole('menuitem', { name: 'Manage in Hermes Cloud' })).toBeVisible()
    await menu.getByRole('menuitem', { name: 'Wake Gateway' }).click()
    await expect(status).toHaveText('Offline · Reconnect')
    // The machine started, but its gateway did not answer.
    await expect(page.locator('.toast')).toContainText('Couldn’t reach Studio. Try again in a moment.')
    await status.click()
    await expect.poll(() => asked.evaluate((state) => state.reconnects)).toEqual([id, id])
    await win.evaluate(({ webContents }) => webContents.ipc.removeHandler('hq:call'))
    await asked.dispose()
    await win.dispose()
    await expect(page.evaluate(() => window.hq.call('gatewayReconnect', { id: 'nowhere' }))).rejects.toThrow(
      /offline gateway/,
    )
    await page.evaluate((id) => window.hq.call('gatewayReconnect', { id }), id)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(milo).toBeVisible()
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
