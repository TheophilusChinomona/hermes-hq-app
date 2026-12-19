import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
import { openSettingsResult, settingsButton, settingsGateway } from './support/settings-gateway'
import { shareFile } from './support/share'
import { base } from './support/studio'
import { openViewer } from './support/viewer'

test.skip(process.platform !== 'darwin', 'Mac windows and services')

test.describe('local Hermes', () => {
  test.use({ withAgent: true, withTasks: true })

  test('cancelling Quit leaves everything running', async ({ hq: { app, page, server, dir } }) => {
    await jasper(page)
    server.display.mode = 'mac'
    const screen = await openViewer(app, page, 'screen', async () => {
      await page.getByRole('button', { name: 'Chat actions', exact: true }).click()
      await page.getByRole('menuitem', { name: 'View screen', exact: true }).press('Enter')
    })
    await expect(screen.getByRole('button', { name: 'Take control' })).toBeEnabled()
    try {
      const asked = await app.evaluate(async ({ app, dialog }) => {
        const calls: string[] = []
        dialog.showMessageBoxSync = (...args: unknown[]) => {
          calls.push((args.at(-1) as Electron.MessageBoxSyncOptions).message)
          return 0
        }
        app.quit()
        await new Promise((done) => setTimeout(done, 1500))
        return calls
      })
      expect(asked).toEqual(['End live activity and close?'])
      await app.evaluate(
        ({ app }, path) => app.emit('open-file', { preventDefault() {} } as Electron.Event, path),
        await shareFile(dir),
      )
      await expect(page.getByRole('dialog', { name: 'Share with a Bot' })).toBeVisible()
      await expect(screen.getByRole('button', { name: 'Take control' })).toBeEnabled()
    } finally {
      await app.evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = () => 1
      })
    }
    const closed = app.waitForEvent('close')
    await app.evaluate(({ app }) => app.quit()).catch(() => {})
    await closed
  })

  test('a plugin installed by name keeps its report on screen', async ({ hq: { page, server } }) => {
    const original = server.answer.bind(server)
    server.answer = (profile, method, p) => {
      if (method === 'plugins.manage' && p.action === 'inspect')
        return { ok: true, agent: true, sha: 'a'.repeat(40), agent_name: 'Beacon' }
      if (method === 'plugins.manage' && p.action === 'install')
        return { ok: true, restart_required: true, missing_env: ['BEACON_KEY'] }
      return original(profile, method, p)
    }
    await jasper(page)
    await page.getByRole('button', { name: 'More', exact: true }).first().click()
    await page.getByRole('button', { name: 'Skills & Plugins', exact: true }).click()
    const d = page.getByRole('dialog', { name: 'Skills & Plugins' })
    await d.getByRole('button', { name: 'Install by name or URL' }).click()
    await d.getByLabel('GitHub repository').fill('studio/beacon')
    await d.getByRole('button', { name: 'Review plugin' }).click()
    await d.getByRole('button', { name: 'Install Beacon' }).click()
    await expect(d.getByText(/Plugin installed/)).toBeVisible()
    await expect(d.getByText(/BEACON_KEY/)).toBeVisible()
    await expect(d.getByText(/Restart the gateway/)).toBeVisible()
    await d.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(d.getByLabel('GitHub repository')).toBeVisible()
  })

  test('Today moves to the next day while Tasks stays open', async ({ hq: { page } }) => {
    const tasks = (page: Page) =>
      page.evaluate(async () => (await window.hq.call('tasks', { profile: 'default' })).tasks)
    await page.addInitScript(() => {
      const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
      localStorage.setItem('hq.settings', JSON.stringify({ ...prefs, timezone: 'America/Chicago' }))
    })
    await page.clock.install({ time: new Date('2027-03-10T23:58:00-06:00') })
    await page.reload()
    await jasper(page)
    await page.evaluate(() =>
      window.hq.call('taskCreate', { profile: 'default', fields: { title: 'Collect the plates', due: '2027-03-11' } }),
    )
    await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'More', exact: true }).press('Enter')
    await page.getByRole('group', { name: 'More destinations' }).getByRole('button', { name: 'Tasks', exact: true }).press('Enter')
    const panel = page.getByRole('main', { name: 'Tasks', exact: true })
    const title = panel.getByLabel('Task title', { exact: true })
    await expect(title).toBeVisible()
    await expect(panel.getByText('Collect the plates')).toHaveCount(0)
    await page.clock.fastForward('05:00')
    await expect(panel.getByText('Collect the plates')).toBeVisible()
    await title.fill('Added after midnight')
    await panel.getByRole('button', { name: 'Add task', exact: true }).click()
    await expect
      .poll(async () => (await tasks(page)).find((t) => t.title === 'Added after midnight')?.due)
      .toBe('2027-03-11')
  })
})

test.describe('push', () => {
  test.use({ withMacServices: true })
  test('a separate Settings window follows Mac push registration', async ({ hq }) => {
    const { app } = hq
    await settingsGateway(
      hq,
      async (app) => {
        await app.evaluate(({}, base) => {
          const next = globalThis.fetch
          globalThis.fetch = async (input, init) => {
            const url = new URL(input instanceof Request ? input.url : input)
            const path = '/api/plugins/hermes-hq-push/'
            if (url.origin !== base || !url.pathname.startsWith(path)) return next(input, init)
            return Response.json({ ok: true, seal: true, macPushTopics: ['com.hqbot.preview2.mac'] })
          }
        }, base)
      },
      async (remote) => {
        await openSettingsResult(remote, 'Notifications')
        const toggle = (page: Page) => page.getByRole('switch', { name: 'Notify when closed' })
        await toggle(remote).click()
        await remote.getByRole('dialog', { name: 'Notify when closed' }).getByRole('button', { name: 'Enable push' }).click()
        await expect(toggle(remote)).toHaveAttribute('aria-checked', 'true')
        const opened = app.waitForEvent('window')
        await settingsButton(remote, 'Open Settings in a separate window').press('Enter')
        const child = await opened
        await expect(toggle(child)).toHaveAttribute('aria-checked', 'true')
        await expect(child.getByText(/Apple push is on/)).toBeVisible()
        // Notifications were turned off in System Settings while the Mac slept.
        await app.evaluate(({ powerMonitor }) => {
          ;(globalThis as unknown as { pushFixture: { permission: string } }).pushFixture.permission = 'denied'
          powerMonitor.emit('resume')
        })
        await expect(child.getByRole('alert').filter({ hasText: 'System Settings' })).toBeVisible()
        await expect(child.getByText(/Apple push is on/)).toHaveCount(0)
      },
    )
  })
})

test.describe('OpenClaw', () => {
  test('a live terminal can be left after the gateway reconnects', async ({ hq }) => {
    const studio = await gateway(false)
    try {
      const session = { sessionId: 'one', shell: '/bin/zsh', cwd: '/Samples', attached: false, owner: 'conn' }
      Object.assign(studio.methods, {
        'terminal.list': () => ({ sessions: [session] }),
        'terminal.attach': () => ({ ...session, buffer: 'ready\r\n', seq: 7 }),
        'terminal.input': () => ({ ok: true }),
        'terminal.resize': () => ({ ok: true }),
      })
      const page = await openStudio(hq, studio, true)
      const { item, open, apply, button } = toolbox(page)
      await open('Live workspace')
      await item('Terminal').click()
      await apply('Attach')
      const terminal = page.locator('.claw-live-terminal')
      await expect(terminal).toContainText('ready')
      const signIns = studio.auth.length
      studio.disconnect()
      await expect(terminal).toContainText('Gateway disconnected')
      await expect.poll(() => studio.auth.length, { timeout: 30000 }).toBeGreaterThan(signIns)
      await expect(async () => {
        if (await button('Reopen Live workspace').isVisible()) await button('Reopen Live workspace').click()
        else if (await terminal.count()) await button('Terminal').click()
        await expect(terminal).toHaveCount(0, { timeout: 1000 })
        await expect(page.getByLabel('OpenClaw section')).toBeEnabled({ timeout: 1000 })
        await expect(page.locator('.claw-panel [role=alert]')).toHaveCount(0, { timeout: 1000 })
      }).toPass({ timeout: 20000 })
    } finally {
      studio.close()
    }
  })

  test('a screenshot saved on the gateway is shown when live view is unavailable', async ({ hq }) => {
    const path = '/Samples/.openclaw/media/browser/proof.jpg'
    const requests: { source: string | null; access?: string }[] = []
    const image = Buffer.from(
      await hq.app.evaluate(({ nativeImage }) =>
        nativeImage
          .createFromBitmap(Buffer.alloc(560 * 295 * 4, Buffer.from([188, 145, 60, 255])), { width: 560, height: 295 })
          .toJPEG(82)
          .toString('base64'),
      ),
      'base64',
    )
    const studio = await gateway(false, false, (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const access = req.headers.authorization
      const ok = url.pathname === '/__openclaw__/assistant-media' && url.searchParams.get('source') === path && !!access
      requests.push({ source: url.searchParams.get('source'), access })
      res.writeHead(ok ? 200 : 404, { 'Content-Type': 'image/jpeg' }).end(ok ? image : undefined)
    })
    try {
      const tab = { targetId: 'A', url: 'https://sample.example/proof', title: 'Proofing' }
      studio.methods['browser.request'] = ({ path: route }) => {
        if (route === '/') return { running: true, profile: 'Default' }
        if (route === '/tabs') return { tabs: [tab] }
        if (route === '/screenshot') return { ok: true, path, targetId: 'A', url: tab.url }
        return route === '/screencast' ? {} : { ok: true }
      }
      const page = await openStudio(hq, studio, true)
      const { open, item, apply } = toolbox(page)
      await open('Live workspace')
      await item('Browser').click()
      await apply('Watch tab')
      const view = page.locator('.claw-browser')
      await expect(view).toContainText('Screenshot')
      await expect(view.locator('img')).toBeVisible()
      expect(requests.at(-1)).toEqual({ source: path, access: expect.stringMatching(/^Bearer \S+$/) })
    } finally {
      studio.close()
    }
  })
})
