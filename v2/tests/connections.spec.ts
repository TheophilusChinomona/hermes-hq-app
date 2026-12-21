import { accountAction, expect, jasper, test } from './support/fixture'

test('Connect apps keeps Workspace optional', async ({ hq: { page } }) => {
  await jasper(page)
  await accountAction(page, 'Connect apps')
  await expect(page.locator('.app-name').first()).toBeVisible()
  await expect(page.locator('.app-workspace')).toHaveCount(0)
})

test.describe('Connection management', () => {
  test.use({ withWorkspace: true })

  test('separates expired access, preserves the draft and returns keyboard focus', async ({
    hq: { page, server, resize },
  }, info) => {
    await jasper(page)
    const draft = page.locator('#composer')
    await draft.fill('Keep the connection notes')
    const original = server.answer.bind(server)
    server.answer = (profile, method, params) => {
      if (method === 'connectors.list')
        return {
          available: true,
          connectors: [
            { connector: 'gmail', enabled: true, connected: true, connection_status: 'active' },
            { connector: 'slack', enabled: true, connected: true, connection_status: 'expired' },
            { connector: 'github', enabled: false, connected: true, connection_status: 'active' },
          ],
        }
      if (method === 'connectors.connect')
        return { targets: [{ name: 'slack', state: 'connected' }], settled: true }
      return original(profile, method, params)
    }
    await accountAction(page, 'Connect apps')
    const dialog = page.getByRole('dialog', { name: 'Connect apps' })
    const button = (name: string) => dialog.getByRole('button', { name, exact: true })
    await expect(dialog).toContainText('Jasper (@jasper)')
    await expect(dialog.locator('.apps-header')).toContainText('1 connected')
    await expect(dialog.locator('h3').first()).toHaveText('Needs attention')
    for (const theme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      for (const [w, h] of [
        [1440, 900],
        [520, 500],
      ]) {
        await resize(w, h)
        await expect(button('Refresh connections')).toBeInViewport()
        await expect(dialog.locator('.app-workspace')).toHaveCount(0)
        expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await dialog.screenshot({ path: info.outputPath(`connections-${theme}-${w}.png`), scale: 'css' })
      }
    }
    // Provider selection now belongs to More → Connect Apps on the same gateway.
    for (const link of ['Connectors', 'Composio']) await expect(button(link)).toHaveCount(0)
    await dialog.getByRole('combobox', { name: 'App category' }).selectOption('Developer')
    await expect(dialog.locator('[data-app="github"]')).toBeVisible()
    await expect(dialog.locator('[data-app="gmail"]')).toHaveCount(0)
    await dialog.getByRole('searchbox').fill('unfinished')
    await button('Show all apps and skills').press('Enter')
    await expect(dialog.locator('[data-app="gmail"]')).toBeVisible()
    await button('Needs attention').press('Enter')
    const slack = dialog.locator('.app-name')
    await expect(slack).toHaveCount(1)
    await expect(slack).toContainText('Access expired')
    await slack.press('Enter')
    await expect(button('Back to apps')).toBeFocused()
    await button('Back to apps').press('Enter')
    await expect(slack).toBeFocused()
    await button('Reconnect Slack').press('Enter')
    await expect
      .poll(() => server.calls.filter((c) => c.method === 'connectors.connect').map((c) => c.params))
      .toEqual([{ profile: 'jasper', owner: { type: 'account' }, connectors: ['slack'], reconnect: true }])
    await button('Connected').click()
    await expect(dialog.locator('.app-name')).toHaveCount(1)
    await expect(dialog.locator('.app-name')).toContainText('Gmail')
    await button('Manage Gmail connected account').press('Enter')
    await expect(button('Reconnect')).toBeVisible()
    await expect(dialog).toContainText('Bot permissions')
    await page.keyboard.press('Escape')
    await expect(draft).toHaveValue('Keep the connection notes')
  })
})
