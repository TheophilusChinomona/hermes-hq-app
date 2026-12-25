import type { ElectronApplication, Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
import { shareFile } from './support/share'
import { localSource } from '../electron/connection'

test.skip(process.platform === 'linux', 'Separate windows in the Mac and Windows apps')
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true })
async function detach(app: ElectronApplication, page: Page) {
  const opened = app.waitForEvent('window')
  await page.getByRole('button', { name: 'Open Settings in a separate window', exact: true }).press('Enter')
  const child = await opened
  await expect(child.locator('html')).toHaveAttribute('data-utility', 'settings')
  return child
}
async function front(app: ElectronApplication, page: Page) {
  const win = await app.browserWindow(page)
  await win.evaluate((w) => w.focus())
  await win.dispose()
}

test.describe('with an OpenClaw gateway', () => {
  test('cancelling Quit at the second gateway keeps both windows’ live activity', async ({ hq }) => {
    const studio = await gateway(false)
    const { app, page } = hq
    try {
      const remote = await openStudio(hq, studio, true)
      for (const owner of [page, remote]) {
        await owner.evaluate(() => window.hq.call('liveTool', { token: crypto.randomUUID(), tool: 'voice', active: true }))
      }
      const ask = () => app.evaluate(({ app, dialog }) => {
        const prompts: string[] = []
        dialog.showMessageBoxSync = (...args: unknown[]) => {
          const options = args.at(-1) as Electron.MessageBoxSyncOptions
          prompts.push(options.message)
          return prompts.length === 1 ? 1 : 0
        }
        app.quit()
        return prompts
      })
      const both = ['End live activity and close?', 'End live activity and close?']
      expect(await ask()).toEqual(both)
      // Cancelling in window two must leave the first activity registered too.
      expect(await ask()).toEqual(both)
      expect(app.windows()).toHaveLength(2)
    } finally {
      await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1 }).catch(() => {})
      studio.close()
    }
  })

  test('a shared file, the Dock icons and a table file work from its window', async ({ hq }) => {
    const studio = await gateway(false)
    try {
      studio.messages.push({
        role: 'assistant',
        timestamp: Date.now(),
        content: [{ type: 'text', text: '| Place | Cost |\n| --- | --- |\n| North | 2 |\n| South | 3 |' }],
      })
      const page = await openStudio(hq, studio, true, { title: 'Nova', message: 'North' })
      await hq.app.evaluate(({ ShareMenu }) => {
        ShareMenu.prototype.popup = () => Reflect.set(globalThis, 'tablePopup', true)
      })
      // Sharing a table and the Dock icon belong to the Mac.
      const mac = process.platform === 'darwin'
      await page.getByRole('button', { name: 'Expand table' }).press('Enter')
      if (mac) {
      await page.getByRole('button', { name: 'Share table' }).press('Enter')
      await page.getByRole('menuitem', { name: 'Share CSV file…' }).press('Enter')
      await expect.poll(() => hq.app.evaluate(() => Reflect.get(globalThis, 'tablePopup'))).toBe(true)
      }
      await page.keyboard.press('Escape')
      await front(hq.app, page)
      // The Share menu and files opened with the app are the Mac's too.
      if (mac) {
      const path = await shareFile(hq.dir)
      await hq.app.evaluate(({ app }, path) => {
        app.emit('open-file', { preventDefault() {} } as Electron.Event, path)
      }, path)
      const share = page.getByRole('dialog', { name: 'Share with a Bot' })
      await expect(share).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(share).toHaveCount(0)
      }
      await page.getByRole('button', { name: 'Settings', exact: true }).first().press('Enter')
      const panel = settings(page)
      await panel.getByRole('button', { name: 'Settings navigation' }).press('Enter')
      await panel.getByRole('button', { name: 'Appearance', exact: true }).press('Enter')
      if (mac) await expect(panel.getByRole('group', { name: 'Dock icons' }).getByRole('button')).toHaveCount(20)
    } finally {
      studio.close()
    }
  })

  test('its live terminal connects in a separate Settings window and closes with it', async ({ hq }) => {
    const studio = await gateway(false)
    try {
      const session = { sessionId: 'one', title: 'Proofing', shell: '/bin/zsh', cwd: '/Samples', attached: true, owner: 'agent:main' }
      const buffer = 'Press ready\r\n'
      Object.assign(studio.methods, {
        'terminal.list': () => ({ sessions: [session] }),
        'terminal.attach': () => ({ ...session, buffer, seq: buffer.length }),
        'terminal.close': () => ({ ok: true }),
        'terminal.input': () => ({ ok: true }),
        'terminal.resize': () => ({ ok: true }),
      })
      const page = await openStudio(hq, studio, true)
      await toolbox(page).open('Gateway status')
      await toolbox(page).view('liveWorkspace')
      const child = await detach(hq.app, page)
      const { item, apply } = toolbox(child)
      await item('Terminal').click()
      await apply('Take over')
      await expect(child.locator('.claw-live-terminal')).toContainText('Press ready')
    } finally {
      studio.close()
    }
  })
})

test.describe('with Mac services', () => {
  test.skip(process.platform !== 'darwin', 'Shortcuts belong to the Mac')
  test.use({ withAgent: true, withMacServices: true })
  test('a Shortcut gets its reply while an OpenClaw window is in front', async ({ hq }) => {
    const studio = await gateway(false)
    try {
      await jasper(hq.page)
      const page = await openStudio(hq, studio, true)
      await front(hq.app, page)
      const reply = await hq.app.evaluate(() =>
        Promise.race([
          (globalThis as unknown as { testShortcut(action: string, input: object): Promise<{ result?: unknown }> }).testShortcut('bots', {}),
          new Promise<{ result?: unknown }>((done) => setTimeout(() => done({}), 10000)),
        ]),
      )
      expect(reply.result).toBeTruthy()
    } finally {
      studio.close()
    }
  })
})

test.describe('in a separate Settings window', () => {
  test.use({ withAgent: true })
  test('the largest attachment and hardware acceleration show the saved choice', async ({ hq: { app, page } }) => {
    await jasper(page)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const panel = settings(await detach(app, page))
    const largest = panel.getByLabel('Largest attachment', { exact: true })
    await largest.selectOption('25')
    await expect(largest).toHaveValue('25')
    const hardware = panel.getByRole('switch', { name: 'Hardware acceleration' })
    const before = await hardware.getAttribute('aria-checked')
    await hardware.press('Space')
    await expect(hardware).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true')
    await expect(panel.getByRole('button', { name: 'Restart HQ Bot' })).toHaveCount(1)
  })
  test('interactive Hermes setup shows its terminal output', async ({ hq: { app, page } }) => {
    test.skip(!localSource(), 'Requires an installed Hermes source')
    // A failure here leaves the session running. Let the app close without an answer to its prompt.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 1
    })
    await jasper(page)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const panel = settings(await detach(app, page))
    const button = (name: string) => panel.getByRole('button', { name, exact: true })
    await button('System & setup').click()
    await button('Interactive setup').click()
    await panel.getByRole('button', { name: /^Hermes setup/ }).click()
    await button('Start Hermes setup').click()
    await expect(panel.locator('.xterm-rows')).toContainText('Interactive test on profile jasper')
    await button('End session').click()
    await button('End session now').click()
    await expect(panel.locator('.xterm')).toHaveCount(0)
  })
})
