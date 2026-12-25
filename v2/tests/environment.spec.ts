import { test, expect } from './support/fixture'
import { base } from './support/studio'
import { settingsGateway, settingsButton, openSettingsResult } from './support/settings-gateway'
type State = typeof globalThis & { approval: string[] }
test('a remote Bot reveals one variable only through fresh Mac approval and a native sheet', async ({
  hq,
}) => {
  test.skip(process.platform !== 'darwin')
  await settingsGateway(
    hq,
    async (app) =>
      app.evaluate(({ systemPreferences, dialog }, base) => {
        const demo = globalThis as State
        demo.approval = []
        systemPreferences.canPromptTouchID = () => true
        systemPreferences.promptTouchID = async () => {
          demo.approval.push('device')
        }
        dialog.showMessageBox = (async (_win: unknown, options: Electron.MessageBoxOptions) => {
          if (options.detail !== 'only-in-native-sheet' || !options.signal) throw Error('Wrong sheet')
          demo.approval.push('sheet')
          return { response: 0, checkboxChecked: false }
        }) as typeof dialog.showMessageBox
        const next = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || !url.pathname.startsWith('/api/env')) return next(input, init)
          if (
            url.searchParams.get('profile') !== 'jasper' ||
            new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access'
          )
            return new Response(null, { status: 403 })
          if (url.pathname === '/api/env')
            return Response.json({
              GARDEN_KEY: { is_set: true, is_password: true, redacted_value: 'private-tail' },
            })
          if (url.pathname === '/api/env/reveal' && JSON.parse(String(init?.body)).key === 'GARDEN_KEY') {
            demo.approval.push('read')
            return Response.json({ key: 'GARDEN_KEY', value: 'only-in-native-sheet' })
          }
          return new Response(null, { status: 404 })
        }
      }, base),
    async (page) => {
      const remoteWindow = await hq.app.browserWindow(page)
      const id = await remoteWindow.evaluate((win) => win.id)
      await remoteWindow.dispose()
      await hq.app.evaluate(({ BrowserWindow }, id) => {
        // A headless worker does not own foreground focus. Simulate the
        // elected remote host only. Loss of focus is exercised separately.
        const win = BrowserWindow.fromId(id)!
        BrowserWindow.getFocusedWindow = () => win
        win.isVisible = () => true
        win.isFocused = () => true
      }, id)
      await openSettingsResult(page, 'Keys & environment')
      await page.getByRole('button', { name: /GARDEN_KEY/ }).click()
      const show = settingsButton(page, 'Reveal with device approval')
      await show.focus()
      await show.press('Enter')
      await expect
        .poll(() => hq.app.evaluate(() => (globalThis as State).approval))
        .toEqual(['device', 'read', 'sheet'])
      await show.click()
      await expect.poll(() => hq.app.evaluate(() => (globalThis as State).approval.length)).toBe(6)
      expect(await page.evaluate(() => document.body.textContent + JSON.stringify(localStorage))).not.toMatch(
        /only-in-native-sheet|private-tail/,
      )
      expect(
        await page.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    },
  )
})

test('a known key names its provider and opens the page that issues it', async ({ hq }) => {
  test.skip(process.platform !== 'darwin')
  await settingsGateway(
    hq,
    async (app) =>
      app.evaluate((_, base) => {
        const next = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || url.pathname !== '/api/env') return next(input, init)
          return Response.json({
            GARDEN_KEY: { is_set: false, is_password: true, url: 'https://garden.example.com/keys' },
            ORCHARD_KEY: { is_set: false, is_password: true, url: 'file:///Users/me/keys' },
          })
        }
      }, base),
    async (page) => {
      await openSettingsResult(page, 'Keys & environment')
      // The gateway sign-in is over, so what opens now came from this page.
      await hq.app.evaluate(({ shell }) => {
        const demo = globalThis as State & { visited: string[] }
        demo.visited = []
        shell.openExternal = async (url) => {
          demo.visited.push(url)
        }
      })
      const visit = settingsButton(page, 'Get a Key')
      await page.getByRole('button', { name: /ORCHARD_KEY/ }).click()
      await expect(settingsButton(page, 'Cancel').or(page.getByLabel(/value/i)).first()).toBeVisible()
      await expect(visit).toHaveCount(0)
      await openSettingsResult(page, 'Keys & environment')
      await page.getByRole('button', { name: /GARDEN_KEY/ }).click()
      await visit.click()
      await expect
        .poll(() => hq.app.evaluate(() => (globalThis as State & { visited: string[] }).visited))
        .toEqual(['https://garden.example.com/keys'])
    },
  )
})
