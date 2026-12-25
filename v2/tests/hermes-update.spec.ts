import type { ElectronApplication, Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { expect, Fixture, jasper, test } from './support/fixture'
import { services } from './support/services'
import { base, installStudio } from './support/studio'
import { openSettingsResult } from './support/settings-gateway'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function gateways(page: Page) {
  await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Gateways', exact: true })
    .click()
  return page.getByRole('dialog', { name: 'Gateways' })
}
/** A second gateway that can be updated, is asked for its status and has logs. */
async function studioServices(app: ElectronApplication) {
  await app.evaluate((_, base) => {
    const demo = globalThis as typeof globalThis & { studioAttempts: number; studioPosts: string[] }
    demo.studioAttempts = 1
    demo.studioPosts = []
    let version = '0.22.5'
    let polls = 0
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin !== base) return next(input, init)
      const key = (init?.method ?? 'GET') + ' ' + url.pathname
      if (key === 'GET /api/status')
        return Response.json({
          auth_required: true,
          auth_providers: ['nous'],
          auth_flows: ['native_pkce'],
          version,
          gateway_running: true,
          active_sessions: 2,
          gateway_platforms: {
            telegram: { state: 'connected' },
            slack: { state: 'fatal', error_message: 'Sign in again. token=fictional' },
          },
        })
      if (!/^\/api\/(hermes\/update|actions|logs)/.test(url.pathname)) return next(input, init)
      if (new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access')
        return new Response(null, { status: 401 })
      if (key.startsWith('POST')) demo.studioPosts.push(key)
      if (url.pathname === '/api/logs')
        return Response.json({
          lines:
            url.searchParams.get('level') === 'ERROR'
              ? ['2026-12-01 09:00:02,1 ERROR gateway: Slack signed out']
              : [
                  '2026-12-01 09:00:00,1 INFO gateway: ready',
                  '2026-12-01 09:00:02,1 ERROR gateway: Slack signed out',
                ],
        })
      if (key.endsWith('/check'))
        return Response.json(
          version === '0.23.0'
            ? { update_available: false, behind: 0, current_version: version }
            : {
                update_available: true,
                can_apply: true,
                behind: 2,
                current_version: version,
                source_version: '0.23.0',
                install_method: 'git',
                channel: 'stable',
                channel_selectable: true,
                commits: [
                  { sha: 'a1', summary: 'Faster session lists' },
                  { sha: 'b2', summary: 'Cron jobs keep their model' },
                ],
              },
        )
      if (key.endsWith('/active-work'))
        return Response.json({
          active_work: [{ id: 'job-1', profile: 'otto', title: 'Morning briefing' }],
          count: 1,
        })
      if (key.endsWith('/receipt')) return Response.json({ summary: {} })
      if (key === 'POST /api/hermes/update')
        return Response.json({ ok: true, name: 'hermes-update', action_id: 'update-0001' })
      const lines = [
        '=== hermes-update started now',
        '⏳ Waiting up to 1905s for in-flight turns on ai.hermes.gateway-otto to finish before the update...',
      ]
      if (++polls === 3) throw Error('offline')
      if (polls > 3) version = '0.23.0'
      return Response.json(
        polls === 1
          ? { action_id: 'update-0001', running: true, lines }
          : {
              action_id: 'update-0001',
              running: polls === 2,
              exit_code: polls === 2 ? null : 0,
              lines: [...lines, 'Installing Hermes 0.23.0'],
            },
      )
    }
  }, base)
}
const posts = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as typeof globalThis & { studioPosts: string[] }).studioPosts)

test('a gateway in no window shows its version, is updated step by step and confirms the new one', async ({
  hq: { app, page, resize },
}, info) => {
  test.setTimeout(120000)
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await studioServices(app)
    await jasper(page)
    await page.locator('#composer').fill('Keep this draft')
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    await app
      .windows()
      .find((w) => w !== page)!
      .close()
    await page.bringToFront()
    const dialog = await gateways(page)
    const row = dialog.locator('.gateway-choice', { hasText: 'Studio' })
    await expect(row).toContainText('Hermes 0.22.5 · 0.23.0 available')
    await page.screenshot({ path: info.outputPath('versions.png') })
    await row.getByRole('button', { name: 'Update Hermes on Studio' }).click()
    const sheet = page.getByRole('dialog', { name: 'Update Hermes' })
    await expect(sheet.getByRole('status')).toHaveText('Update Hermes on Studio')
    await expect(sheet).toContainText('0.22.5 → 0.23.0')
    await expect(sheet).toContainText('Cron jobs keep their model')
    await expect(sheet).toContainText('Morning briefing')
    await expect(sheet.getByLabel('Hermes update channel')).toHaveValue('stable')
    expect(await posts(app)).toEqual([])
    await resize(520, 500)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      expect(
        await sheet.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThan(2)
      await page.screenshot({ path: info.outputPath('review-' + colorScheme + '.png') })
    }
    const { violations } = await new AxeBuilder({ page })
      .include('.update-sheet')
      .analyze()
      .catch(() => ({ violations: [] }))
    expect(violations.map((v) => v.id)).toEqual([])
    await button(page, 'Update').click()
    await expect(sheet).toContainText('Finishing replies on Otto · up to 32 min')
    await page.screenshot({ path: info.outputPath('waiting.png') })
    // Closing the sheet leaves the update running, and its row brings it back.
    await button(page, 'Hide').click()
    await expect(sheet).toHaveCount(0)
    await expect(row).toContainText('Updating Studio…')
    await row.getByRole('button', { name: 'Show update' }).click()
    await expect(sheet.getByRole('status')).toHaveText('Updated to 0.23.0', { timeout: 30000 })
    await expect(sheet.locator('.step-list li[data-state="done"]')).toHaveCount(5)
    await sheet.getByRole('button', { name: 'Show Update Output' }).click()
    await expect(sheet.locator('.update-log')).toContainText('Installing Hermes 0.23.0')
    await page.screenshot({ path: info.outputPath('updated.png') })
    await button(page, 'Done').click()
    await expect(row).toContainText('Hermes 0.23.0')
    await expect(row.getByRole('button', { name: 'Update Hermes on Studio' })).toHaveCount(0)
    expect(await posts(app)).toEqual(['POST /api/hermes/update'])
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Keep this draft')
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('a remote gateway shows its status, each messaging app and its logs', async ({
  hq: { app, page },
}, info) => {
  test.setTimeout(120000)
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await studioServices(app)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await remote.emulateMedia({ reducedMotion: 'reduce' })
    await button(remote, 'Settings').click()
    const panel = remote.getByRole('dialog', { name: 'Settings', exact: true })
    await panel.getByRole('navigation').getByRole('button', { name: 'System status', exact: true }).click()
    await panel.getByRole('button', { name: /^Gateway maintenance/ }).click()
    const status = panel.locator('.section', { hasText: 'Active chats' })
    await expect(status).toContainText('Hermes 0.22.5')
    await expect(status).toContainText('Running')
    const apps = panel.locator('.section', { hasText: 'Messaging platforms' })
    await expect(apps).toContainText('TelegramConnected')
    await expect(apps).toContainText('Sign in again. token=[redacted]')
    await expect(panel).toContainText('Faster session lists')
    await remote.screenshot({ path: info.outputPath('status.png') })
    await status.getByRole('button', { name: 'Recent logs' }).click()
    const logs = panel.getByRole('list', { name: 'Log output' })
    await expect(logs.getByRole('listitem').first()).toContainText('Slack signed out')
    await expect(logs.getByRole('listitem')).toHaveCount(2)
    await panel.getByLabel('Log level').selectOption('errors')
    await expect(logs.getByRole('listitem')).toHaveCount(1)
    await remote.screenshot({ path: info.outputPath('logs.png') })
    await logs.getByRole('listitem').click({ button: 'right' })
    await expect(remote.getByRole('menuitem', { name: 'Copy line' })).toBeVisible()
    await remote.keyboard.press('Escape')
    await button(remote, 'Gateway maintenance').click()
    await apps.getByRole('button', { name: /^Slack, Error/ }).click()
    await expect(panel.getByRole('heading', { name: 'Channels & pairing' })).toBeVisible()
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('Wake Gateway starts a sleeping gateway from its section menu', async ({ hq: { app, page } }, info) => {
  test.skip(process.platform !== 'darwin')
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await studioServices(app)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    await app
      .windows()
      .find((w) => w !== page)!
      .close()
    // Only Nous Portal can say an agent sleeps. Stand in for that answer and for the start it would send.
    await app.evaluate(({ ipcMain }) => {
      type Handler = (event: unknown, key: string, payload: unknown) => Promise<unknown>
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
      const call = handlers.get('hq:call')!
      const demo = globalThis as typeof globalThis & { woken: unknown[]; awake?: boolean }
      demo.woken = []
      handlers.set('hq:call', async (event, key, payload) => {
        if (key === 'gatewayWake') {
          demo.woken.push(payload)
          await new Promise((done) => setTimeout(done, 1500))
          demo.awake = true
          return
        }
        const result = await call(event, key, payload)
        return key === 'gatewayDirectory' && !demo.awake
          ? (result as { id: string }[]).map((row) =>
              row.id ? { ...row, sleeping: true, state: 'offline', bots: [] } : row,
            )
          : result
      })
    })
    await page.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
    const section = page.getByRole('region', { name: 'Studio Bots' })
    await expect(section.getByRole('button', { name: 'Sleeping' })).toBeVisible()
    await section.hover()
    await section.getByRole('button', { name: 'Studio gateway actions' }).click()
    await expect(page.getByRole('menuitem', { name: 'Manage in Hermes Cloud' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('wake.png') })
    await page.getByRole('menuitem', { name: 'Wake Gateway' }).click()
    await expect(section.getByRole('button', { name: 'Waking…' })).toBeVisible()
    await expect(section.getByRole('button', { name: /Sleeping|Waking/ })).toHaveCount(0)
    expect(
      await app.evaluate(() => (globalThis as typeof globalThis & { woken: unknown[] }).woken.length),
    ).toBe(1)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('Diagnostics shows this launch and copies a report without private details', async ({
  hq: { page, resize },
}, info) => {
  await jasper(page)
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      document.body.dataset.copied = text
    }
  })
  await page.evaluate(() =>
    window.hq.call('diagnostics', { action: 'error', message: 'Could not load the shelf. token=fictional' }),
  )
  await button(page, 'Settings').click()
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  const finder = panel.getByRole('combobox', { name: 'Search settings' })
  await finder.fill('crash reports')
  await finder.press('Enter')
  await panel.getByRole('button', { name: 'Diagnostics', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Diagnostics' })
  await expect(dialog).toContainText('Could not load the shelf. token=[redacted]')
  await expect(dialog).toContainText('App ready')
  await expect(dialog.locator('.section', { hasText: 'Reconnects since launch' })).toContainText('Connected')
  // Detailed logging starts on. Sending timings waits for a choice, and both stay where they are put.
  const detailed = dialog.getByRole('switch', { name: 'Detailed Logging' })
  const performance = dialog.getByRole('switch', { name: 'Send Performance Logs to Hermes' })
  await expect(detailed).toBeChecked()
  await expect(performance).not.toBeChecked()
  await expect(button(page, 'Mark a Slow Moment')).toHaveCount(0)
  await performance.click()
  await expect(performance).toBeChecked()
  await button(page, 'Mark a Slow Moment').click()
  await expect(button(page, 'Marked')).toBeVisible()
  await performance.click()
  await expect(performance).not.toBeChecked()
  await expect(button(page, 'Mark a Slow Moment')).toHaveCount(0)
  await detailed.click()
  await expect(detailed).not.toBeChecked()
  const kept = await page.evaluate(() => window.hq.call('diagnostics', { action: 'read' }))
  expect(kept!.logging).toEqual({ detailed: false, performance: false })
  await detailed.click()
  await expect(detailed).toBeChecked()
  await resize(520, 500)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    expect(
      await dialog.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2)
    await page.screenshot({ path: info.outputPath('diagnostics-' + colorScheme + '.png') })
  }
  await button(page, 'Copy Diagnostics').click()
  const copied = await page.evaluate(() => document.body.dataset.copied!)
  expect(copied).toMatch(/^HQ diagnostics\n/)
  expect(copied).not.toContain('fictional')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(panel).toBeVisible()
})

test('HQ offers its add-ons after connecting, installs one for every Bot and asks the main Bot to restart', async ({
  hq: { app, page, server, resize },
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(120000)
  server.profiles = server.profiles.filter((bot) => ['default', 'atlas', 'jasper'].includes(bot.name))
  const disk = new Map<string, { name: string; version: string }[]>()
  let loaded = false
  services(server, ({ path }) => {
    if (path === '/api/plugins/hermes-hq-push/status')
      return loaded ? { ok: true, pluginVersion: '0.9.94' } : 404
    if (path === '/api/plugins/hermes-hq-browser/health')
      return loaded ? { protocol: 3, version: '3.13.2', installed: true, drift: [] } : 404
    return 404
  })
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method === 'prompt.submit' && String(params.text).includes('hermes-hq-push'))
      setTimeout(() => {
        loaded = true
      }, 500)
    if (method !== 'plugins.manage') return answer(profile, method, params)
    const rows = disk.get(profile) ?? []
    if (params.action === 'install') {
      const name = String(params.identifier).split('/').at(-1)!
      disk.set(profile, [...rows, { name, version: name.endsWith('browser') ? '3.13.2' : '0.9.94' }])
      return { ok: true, name }
    }
    return { plugins: rows.map((row) => ({ key: row.name, source: 'user', status: 'enabled', ...row })) }
  }
  await app.evaluate(() => {
    process.env.HQ_BOT_TEST_OFFERS = '1'
  })
  await page.reload()
  await jasper(page)
  await page.locator('#composer').fill('Unsent note')
  const sheet = page.getByRole('dialog', { name: 'HQ add-ons' })
  await expect(sheet.getByRole('status')).toHaveText('Set Up the Add-ons?', { timeout: 20000 })
  await expect(sheet).toContainText('For all 3 Bots')
  // What the first setup brings, newest first, with the rest behind one click.
  await expect(sheet).toContainText('What’s Included')
  await expect(sheet).toContainText('New · 0.9.94')
  await expect(sheet).toContainText('New · 3.13.2')
  await expect(sheet.locator('.update-changes').first().locator('li')).toHaveCount(4)
  await sheet.getByRole('button', { name: 'Show 2 Earlier Updates' }).first().click()
  await expect(sheet.locator('.update-changes').first().locator('li')).toHaveCount(6)
  await sheet.getByRole('button', { name: 'Show Fewer' }).click()
  await resize(520, 500)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    expect(
      await sheet.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2)
    await page.screenshot({ path: info.outputPath('add-ons-' + colorScheme + '.png') })
  }
  await resize(1440, 910)
  // Not Now leaves a reminder in More, which opens the same sheet.
  await button(page, 'Not Now').click()
  expect([...disk.keys()]).toEqual([])
  // Notifications says what is missing and keeps the choice of who restarts Hermes.
  await openSettingsResult(page, 'Notifications')
  // The row also says why, so its name goes on.
  await expect(page.getByRole('button', { name: /^Add-on Needed/ })).toBeVisible()
  const byHand = page.getByRole('switch', { name: 'I’ll Restart Hermes Myself' })
  await byHand.click()
  await expect(page.getByText('After an add-on update, you restart it on its computer.')).toBeVisible()
  await byHand.click()
  await expect(byHand).not.toBeChecked()
  await page.keyboard.press('Escape')
  // The offer never comes back by itself.
  await page.reload()
  await jasper(page)
  await page.waitForTimeout(5000)
  await expect(sheet).toHaveCount(0)
  await page.locator('.workspace-rail').getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('region', { name: 'Updates available' })
    .getByRole('button', { name: 'Add-on Needed' })
    .click()
  await expect(sheet.getByRole('switch', { name: 'I’ll Restart Hermes Myself' })).not.toBeChecked()
  await button(page, 'Set Up').click()
  await expect(sheet.locator('h3')).toHaveText('Both Add-ons Are On', { timeout: 40000 })
  await page.screenshot({ path: info.outputPath('add-ons-on.png') })
  expect([...disk].map(([profile, rows]) => [profile, rows.map((row) => row.name)])).toEqual([
    ['default', ['hermes-hq-push', 'hermes-hq-browser']],
    ['jasper', ['hermes-hq-push']],
    ['atlas', ['hermes-hq-push']],
  ])
  const asked = server.calls.filter((call) => call.method === 'prompt.submit')
  expect(asked.map((call) => call.profile)).toEqual(['default'])
  await button(page, 'Done').click()
  await jasper(page)
  await expect(page.locator('#composer')).toHaveValue('Unsent note')
})
