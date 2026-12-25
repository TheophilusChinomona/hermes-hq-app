import type { ElectronApplication, Page } from '@playwright/test'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'
import { openSettingsResult, settingsGateway } from './support/settings-gateway'

test.skip(process.platform === 'linux', 'Mac and Windows settings and gateways')

const hosted = 'https://otto.agents.nousresearch.com'
type Demo = typeof globalThis & {
  status: string
  opened: string[]
  down: boolean
  posts: { path: string; body: Record<string, unknown> }[]
}
async function addStudio(app: ElectronApplication, page: Page, studio: Fixture, address = base) {
  await installStudio(app, studio, false, address)
  await app.evaluate(() => Object.assign(globalThis, { studioAttempts: 1 }))
  await jasper(page)
  await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Otto' }), address)
  await expect.poll(() => app.windows().length).toBe(2)
  const remote = app.windows().find((w) => w !== page)!
  await jasper(remote)
  return remote
}
const stop = (studio: Fixture) => {
  for (const socket of studio.gateway.clients) socket.terminate()
  studio.gateway.close()
}

test('a hosted gateway shows its agent, opens its Desktop and signs out of it from its own page', async ({
  hq: { app, page },
}, info) => {
  test.setTimeout(120000)
  const studio = new Fixture()
  try {
    const remote = await addStudio(app, page, studio, hosted)
    await app.evaluate(({ shell, BrowserWindow, net: system }, hosted) => {
      const demo = globalThis as Demo
      demo.status = 'running'
      demo.opened = []
      const net = globalThis.fetch
      const load = BrowserWindow.prototype.loadURL
      BrowserWindow.prototype.loadURL = function (url, options) {
        if (url !== hosted + '/') return load.call(this, url, options)
        demo.opened.push('desktop')
        const { protocol } = this.webContents.session
        if (!protocol.isProtocolHandled('https'))
          protocol.handle(
            'https',
            () => new Response('<h1>Hosted desktop</h1>', { headers: { 'content-type': 'text/html' } }),
          )
        return load.call(this, url, options)
      }
      shell.openExternal = async (raw) => {
        const url = new URL(raw)
        const callback = new URL(url.searchParams.get('redirect_uri')!)
        callback.searchParams.set('state', url.searchParams.get('state')!)
        callback.searchParams.set('code', 'synthetic-code')
        await system.fetch(callback.href)
      }
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin !== 'https://portal.nousresearch.com') return net(input, init)
        if (url.pathname === '/api/oauth/register') return Response.json({ client_id: 'demo' })
        if (url.pathname === '/api/oauth/token')
          return Response.json({ access_token: 'fixture-portal', refresh_token: 'r', expires_in: 3600 })
        const { id, method, params } = JSON.parse(String(init?.body))
        const respond = (result: unknown) =>
          Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'mcp-session-id': 'one' } })
        if (method === 'initialize') return respond({ protocolVersion: '2025-06-18' })
        if (method === 'notifications/initialized') return new Response(null, { status: 202 })
        if (method === 'tools/list')
          return respond({
            tools: [
              {
                name: 'agents',
                inputSchema: { properties: { action: { enum: ['list'] }, id: { type: 'string' } } },
              },
              {
                name: 'agent',
                inputSchema: {
                  properties: {
                    action: { enum: ['create', 'start', 'stop', 'restart'] },
                    id: { type: 'string' },
                    name: { type: 'string' },
                    region: { type: 'string', enum: ['iad', 'lhr'], default: 'iad' },
                  },
                },
              },
            ],
          })
        const args = params.arguments
        if (args.action === 'list')
          return respond({
            structuredContent: {
              agents: [
                {
                  id: 'otto',
                  name: 'Otto',
                  status: demo.status,
                  dashboardUrl: hosted,
                  region: 'lhr',
                  size: { key: 'standard' },
                },
              ],
            },
          })
        demo.opened.push(args.action)
        demo.status = args.action === 'stop' ? 'stopped' : 'running'
        return respond({ structuredContent: { accepted: true } })
      }
    }, hosted)
    const opened = () => app.evaluate(() => (globalThis as Demo).opened)
    const switcher = remote.getByRole('button', { name: /^Switch gateway/ }).first()
    // Without a Portal sign-in the Desktop still opens, with a sign-in of its own.
    await switcher.click()
    const shown = app.waitForEvent('window')
    await remote.getByRole('menuitem', { name: 'Open Hermes Desktop' }).click()
    const desktop = await shown
    await expect(desktop.getByRole('heading')).toHaveText('Hosted desktop')
    await switcher.click()
    await remote.getByRole('menuitem', { name: 'Manage gateways' }).click()
    const panel = remote.getByRole('dialog', { name: 'Gateways', exact: true })
    await panel.getByRole('button', { name: 'Sign Out of Hermes Desktop' }).click()
    await expect.poll(() => desktop.isClosed()).toBe(true)
    await panel.getByRole('button', { name: /^Sign In to Nous Portal/ }).click()
    const cloud = remote.locator('.cloud-dialog')
    await expect(cloud).toContainText('running · standard · London', { timeout: 15000 })
    await cloud.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(panel).toContainText('Running · Standard · $0.60 a day')
    await remote.screenshot({ path: info.outputPath('hosted.png') })
    // Regions go by their city. The nearest one is chosen and says so.
    await panel.getByRole('button', { name: /^Hermes Cloud/ }).click()
    await cloud.getByRole('button', { name: 'Create agent' }).click()
    const region = cloud.getByRole('combobox', { name: /region/i })
    await expect(region.locator('option:checked')).toHaveText(/^(London|Virginia).* · Closest to you$/)
    await expect(region.locator('option').filter({ hasText: /London|Virginia/ })).toHaveCount(2)
    await cloud.getByRole('button', { name: 'Back', exact: true }).click()
    await cloud.getByRole('button', { name: 'Done', exact: true }).click()
    await panel.getByRole('button', { name: 'Stop', exact: true }).click()
    await expect(cloud.getByRole('heading')).toHaveText('Stop agent')
    await cloud.getByRole('button', { name: 'Review change' }).click()
    await cloud.getByRole('button', { name: 'Confirm stop agent' }).click()
    await expect(cloud).toContainText('Request accepted.')
    await cloud.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(panel).toContainText('Stopped · Standard · $0.13 a day')
    await expect(panel.getByRole('button', { name: 'Start', exact: true })).toBeVisible()
    expect(await opened()).toEqual(['desktop', 'stop'])
    await remote.keyboard.press('Escape')
    await switcher.click()
    await remote.getByRole('menuitem', { name: 'Manage Agent' }).click()
    await expect(cloud).toContainText('Agent details')
  } finally {
    stop(studio)
  }
})

test('an offline gateway in the combined list reconnects, and a signed-out one asks for its sign-in', async ({
  hq: { app, page, resize },
}) => {
  test.setTimeout(120000)
  const studio = new Fixture()
  try {
    const remote = await addStudio(app, page, studio)
    await resize(1360, 840)
    await page.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
    await app.evaluate(() => {
      const demo = globalThis as Demo
      demo.down = false
      const next = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        if (
          demo.down &&
          new URL(input instanceof Request ? input.url : input).pathname === '/api/auth/ws-ticket'
        )
          return new Response(null, { status: 401 })
        return next(input, init)
      }
    })
    const group = page.getByRole('region', { name: 'Otto Bots' })
    await expect(group.getByRole('button', { name: /^Jasper/ })).toBeVisible()
    const drop = async (down: boolean) => {
      await app.evaluate((_, down) => {
        ;(globalThis as Demo).down = down
      }, down)
      for (const socket of studio.gateway.clients) socket.terminate()
    }
    await remote.evaluate(() => {
      ;(window as unknown as { hold: boolean }).hold = true
    })
    await drop(true)
    await expect(group.getByRole('button', { name: 'Offline' })).toBeVisible({ timeout: 30000 })
    const actions = group.getByRole('button', { name: 'Otto gateway actions' })
    await actions.click({ force: true })
    await page.getByRole('menuitem', { name: 'Reconnect' }).click()
    await expect(group.getByRole('button', { name: 'Signed out' })).toBeVisible({ timeout: 30000 })
    await actions.click({ force: true })
    await expect(page.getByRole('menuitem', { name: 'Reconnect' })).toHaveCount(0)
    await page.getByRole('menuitem', { name: 'Sign In Again…' }).click()
    await expect(page.getByLabel('Gateway address')).toHaveValue(/studio\.example\.invalid/)
    await page.keyboard.press('Escape')
    await app.evaluate(() => {
      ;(globalThis as Demo).down = false
    })
    // The other window keeps its page. Only its connection is asked for again.
    await page.evaluate(async () => {
      const { gateways } = await window.hq.call('gatewayList', undefined)
      await window.hq.call('gatewayReconnect', { id: gateways[0].id })
    })
    await expect(group.getByRole('button', { name: /^Jasper/ })).toBeVisible({ timeout: 30000 })
    expect(await remote.evaluate(() => (window as unknown as { hold: boolean }).hold)).toBe(true)
    await expect(page.evaluate(() => window.hq.call('gatewayReconnect', { id: 'nowhere' }))).rejects.toThrow(
      /offline gateway/,
    )
  } finally {
    stop(studio)
  }
})

test('wallpapers, a custom color and theme cards are chosen by eye and kept', async ({
  hq: { page, resize },
}, info) => {
  test.setTimeout(90000)
  await jasper(page)
  await resize(1360, 900)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.locator('#composer').fill('Keep this')
  await openSettingsResult(page, 'Appearance')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings')!))
  await panel.getByLabel('Chat wallpapers').and(panel.locator('select')).selectOption('photographic')
  const gallery = panel.getByRole('radiogroup', { name: 'Chat wallpapers' })
  await gallery.getByRole('radio', { name: 'Alpine Lake' }).check({ force: true })
  await expect(page.locator('html')).toHaveAttribute('data-chat-background', 'photo')
  const picture = () => page.locator('.wall-chat').evaluate((el) => getComputedStyle(el).backgroundImage)
  await expect.poll(picture).toMatch(/photoLake-light/)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await expect.poll(picture).toMatch(/photoLake-dark/)
  await panel.getByRole('switch', { name: 'Blur chat background' }).click()
  await expect.poll(picture).toMatch(/image\/avif/)
  expect((await saved()).wallpapers.chat).toMatchObject({ preset: 'photoLake', blur: true })
  await gallery.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('gallery.png') })
  await panel.getByLabel('App wallpapers').and(panel.locator('select')).selectOption('solids')
  await panel.getByLabel('Custom app background color').fill('#336699')
  await expect(panel.locator('.wall-app')).toHaveCSS('background-image', /oklch|oklab|color/)
  expect((await saved()).wallpapers.app).toMatchObject({ color: '#336699' })
  await expect(
    panel
      .getByRole('button', { name: 'Choose photo for app background' })
      .locator('xpath=ancestor::div[contains(@class,"row")]'),
  ).toContainText('Custom Color')
  await page.screenshot({ path: info.outputPath('solids.png') })
  await panel.getByRole('button', { name: /^Browse themes/ }).click()
  const themes = page.getByRole('dialog', { name: 'Themes', exact: true })
  await expect(themes.getByRole('group', { name: 'Dark Only' }).getByRole('radio')).toHaveCount(6)
  await themes.locator('label', { hasText: 'Ember' }).click()
  await expect(themes.getByRole('radio', { name: /^Ember/ })).toBeChecked()
  await page.screenshot({ path: info.outputPath('themes.png') })
  await themes.getByRole('button', { name: 'Done' }).click()
  await expect(panel.getByLabel('App look', { exact: true })).toHaveValue('skin:ember')
  await page.keyboard.press('Escape')
  await page.screenshot({ path: info.outputPath('chat.png') })
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-chat-background', 'photo')
  await expect(page.locator('#composer')).toHaveValue('Keep this')
})

test('a linked gateway’s version, desktop themes, restart choice, link browser and providers are set in Settings', async ({
  hq,
}, info) => {
  test.setTimeout(150000)
  await settingsGateway(
    hq,
    async (app) =>
      app.evaluate(() => {
        const demo = globalThis as Demo
        demo.posts = []
        const keys: Record<string, unknown> = {
          MAKER_API_KEY: {
            is_set: true,
            provider: 'maker',
            category: 'provider',
            is_password: true,
            provider_label: 'Maker',
            url: 'https://maker.example.com/keys',
          },
          ACME_API_KEY: {
            is_set: true,
            provider: 'acme',
            category: 'provider',
            is_password: true,
            provider_label: 'Acme',
          },
        }
        const next = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          const body = init?.body ? JSON.parse(String(init.body)) : {}
          if (init?.method && init.method !== 'GET') demo.posts.push({ path: url.pathname, body })
          switch (url.pathname) {
            case '/api/status':
              return Response.json({
                auth_required: true,
                auth_providers: ['nous'],
                auth_flows: ['native_pkce'],
                version: '0.23.6',
              })
            case '/api/files/mkdir':
            case '/api/fs/write-text':
              return Response.json({ ok: true })
            case '/api/env':
              if (init?.method === 'DELETE') {
                delete keys[body.key]
                return Response.json({ ok: true, found: true })
              }
              return Response.json({ ...keys, SPARE: { is_set: false } })
            case '/api/providers/custom-endpoints':
              return Response.json({ endpoints: [], current: {} })
            case '/api/credentials/pool':
              return Response.json({ providers: [] })
            case '/api/providers/oauth':
              return Response.json({ providers: [] })
          }
          return next(input, init)
        }
      }),
    async (page) => {
      const { app } = hq
      const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
      await openSettingsResult(page, 'About HQ Bot')
      await expect(panel).toContainText('0.23.6')
      await expect(panel).toContainText('Studio · online')
      await openSettingsResult(page, 'Appearance')
      await panel.getByRole('button', { name: 'Add to Studio' }).click()
      await expect(panel.getByRole('status').filter({ hasText: 'pick Hermes HQ' })).toBeVisible()
      const posts = await app.evaluate(() => (globalThis as Demo).posts)
      expect(
        posts.filter((post) => post.path.startsWith('/api/f')).map((post) => [post.path, post.body.path]),
      ).toEqual([
        ['/api/files/mkdir', '~/.hermes/desktop-plugins/hermes-hq-theme'],
        ['/api/fs/write-text', '~/.hermes/desktop-plugins/hermes-hq-theme/plugin.js'],
      ])
      await openSettingsResult(page, 'Notifications')
      const mine = panel.getByRole('switch', { name: 'I’ll Restart Hermes Myself' })
      await mine.click()
      await expect(mine).toBeChecked()
      await openSettingsResult(page, 'Chat & browser')
      await expect(panel.getByLabel('Open links in').locator('option')).toContainText([
        'Default browser',
        'Beside chat',
      ])
      await openSettingsResult(page, 'Provider accounts')
      await expect(panel.getByRole('switch', { name: 'Acme in model menus' })).toBeChecked()
      await panel.getByRole('button', { name: 'Select', exact: true }).click()
      await panel.getByRole('checkbox', { name: /Acme/ }).check()
      await panel.getByRole('checkbox', { name: /Maker/ }).check()
      await expect(panel).toContainText('2 Selected')
      await page.screenshot({ path: info.outputPath('providers.png') })
      await panel.getByRole('button', { name: 'Turn Off', exact: true }).click()
      await expect(panel.getByRole('switch', { name: 'Maker in model menus' })).not.toBeChecked()
      await panel.getByRole('button', { name: 'Select', exact: true }).click()
      await panel.getByRole('checkbox', { name: /Acme/ }).check()
      await panel.getByRole('button', { name: 'Remove…', exact: true }).click()
      const ask = page.getByRole('dialog', { name: 'Remove 1 Provider?' })
      await expect(ask).toContainText('1 key is removed from the gateway')
      await ask.getByRole('button', { name: 'Remove', exact: true }).click()
      await expect(panel.getByRole('switch', { name: 'Acme in model menus' })).toHaveCount(0)
      await expect(panel.getByRole('switch', { name: 'Maker in model menus' })).toBeVisible()
    },
  )
})
