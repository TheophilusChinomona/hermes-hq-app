import { test, expect } from './support/fixture'
import { settingsGateway, settingsButton } from './support/settings-gateway'
import { base } from './support/studio'
test('Composio connects and names a toolkit separately from Bot access and signs out in stages', async ({
  hq,
}, info) => {
  let active = false
  const key = 'DEMO_KEY_ONLY_28'
  await settingsGateway(
    hq,
    async (app, studio) => {
      const original = studio.answer.bind(studio)
      studio.answer = (p, m, q) => {
        if (m === 'mcp.servers.list')
          return {
            servers:
              p === 'jasper' && active
                ? [
                    {
                      name: 'composio',
                      url: 'https://backend.composio.dev/tool_router/v3/trs_1/mcp',
                      source: 'config',
                      enabled: true,
                    },
                  ]
                : [],
          }
        if (m === 'mcp.servers.add' && p === 'jasper') {
          active = true
          return { ok: true }
        }
        if (m === 'mcp.servers.remove' && p === 'jasper') {
          active = false
          return { ok: true, removed: true }
        }
        if (m === 'reload.mcp') return { ok: true }
        return original(p, m, q)
      }
      await app.evaluate(
        ({ shell }, { base, key }) => {
          let saved = '',
            alias = '',
            connected = false,
            retry = false
          const open = shell.openExternal,
            next = globalThis.fetch
          shell.openExternal = async (raw, opts) => {
            if (raw === 'https://composio.dev/toolkits') {
              process.env.HQ_PUBLIC_DIRECTORY = raw
              return
            }
            if (raw === 'https://connect.composio.dev/mock?code=private-demo-code') {
              connected = true
              return
            }
            return open(raw, opts)
          }
          globalThis.fetch = async (input, init) => {
            const url = new URL(input instanceof Request ? input.url : input)
            const path = url.pathname
            if (
              url.origin === base &&
              path.startsWith('/api/env') &&
              url.searchParams.get('profile') === 'jasper'
            ) {
              if (path.endsWith('/reveal')) return Response.json({ value: saved })
              if (init?.method === 'PUT') saved = JSON.parse(String(init.body)).value
              if (init?.method === 'DELETE') saved = ''
              return Response.json({ ok: true, COMPOSIO_API_KEY: { is_set: saved !== '' } })
            }
            if (url.origin !== 'https://backend.composio.dev') return next(input, init)
            process.env.HQ_PROJECT_API_USED = 'yes'
            if (new Headers(init?.headers).get('x-api-key') !== key)
              return new Response(null, { status: 401 })
            const body = init?.body ? JSON.parse(String(init.body)) : {}
            if (path.endsWith('/session'))
              return Response.json({
                session_id: 'trs_1',
                mcp: { url: 'https://backend.composio.dev/tool_router/v3/trs_1/mcp' },
                config: { user_id: body.user_id },
              })
            if (path.endsWith('/toolkits') && url.searchParams.get('search') === 'Gmail')
              return Response.json({ items: [{ slug: 'gmail', name: 'Gmail' }] })
            if (path.endsWith('/toolkits') && url.searchParams.get('search') === 'Archive') {
              const cursor = url.searchParams.get('cursor')
              const linked = { slug: 'archive-a', name: 'Archive A', connected_account: { status: 'ACTIVE' } }
              if (url.searchParams.get('is_connected')) return Response.json({ items: [linked] })
              if (!cursor)
                return Response.json({
                  items: [{ slug: 'archive-b', name: 'Archive B' }],
                  next_cursor: 'next',
                })
              if (!retry) {
                retry = true
                return new Response(null, { status: 429 })
              }
              if (cursor === 'next') return Response.json({ items: [linked], next_cursor: 'last' })
              return Response.json({
                items: [linked, { slug: 'archive-z', name: 'Archive Z', is_no_auth: true }],
              })
            }
            if (path.endsWith('/toolkits') && url.searchParams.get('search') === 'Slow') {
              process.env.HQ_SLOW_STARTED = 'yes'
              await new Promise((resolve) => setTimeout(resolve, 600))
              process.env.HQ_SLOW_FINISHED = 'yes'
              return Response.json({ items: [{ slug: 'slow', name: 'Slow' }] })
            }
            if (path.endsWith('/toolkits'))
              return Response.json({
                items: [{ slug: 'notes', name: 'Studio Notes', meta: { description: 'Studio notebooks' } }],
              })
            if (path.endsWith('/tools')) return Response.json({ items: [{ name: 'Read a notebook' }] })
            if (path.endsWith('/link')) {
              alias = body.alias
              return Response.json({
                redirect_url: 'https://connect.composio.dev/mock?code=private-demo-code',
                connected_account_id: 'ca_1',
              })
            }
            if (path.endsWith('/connected_accounts'))
              return Response.json({ items: connected ? [{ id: 'ca_1', status: 'ACTIVE', alias }] : [] })
            if (path.endsWith('/ca_1')) {
              if (init?.method === 'PATCH') alias = body.alias
              if (init?.method === 'DELETE') connected = false
              return Response.json({ ok: true })
            }
            throw Error('Unexpected Composio request')
          }
        },
        { base, key },
      )
    },
    async (page) => {
      const click = (name: string) => settingsButton(page, name).first().click()
      await click('More')
      const apps = page.getByRole('button', { name: 'Connect Apps', exact: true })
      await expect(apps).toHaveAccessibleDescription('Built-in Connectors and Composio')
      await apps.click()
      const picker = page.getByRole('dialog', { name: 'Connect Apps', exact: true })
      const provider = picker.getByRole('button', { name: /^Composio/ })
      await expect(provider).toContainText('More apps · Uses a project key')
      await provider.click()
      const d = page.getByRole('dialog', { name: 'Composio', exact: true })
      const follow = (label: RegExp) => d.getByRole('button', { name: label }).click()
      const search = d.getByLabel('Search all apps')
      const order = d.getByLabel('Sort apps')
      const letter = d.getByLabel('First letter')
      const names = d.locator('.app-name strong')
      await expect(d.locator('.app-name')).toHaveCount(8)
      await expect(d.getByLabel('Composio API key')).toHaveCount(0)
      await d.screenshot({ path: info.outputPath('popular-apps.png'), scale: 'css' })
      await search.fill('Zotero')
      await expect(names).toHaveText(['Zotero'])
      await search.press('Escape')
      await expect(search).toHaveValue('')
      await order.selectOption('desc')
      await expect(names).toHaveCount(50)
      await names.last().scrollIntoViewIfNeeded()
      await expect(search).toBeInViewport()
      await expect(order).toBeInViewport()
      await click('Next apps')
      await expect(d.getByText('51–100')).toBeVisible()
      await expect(names.first()).toBeInViewport()
      await letter.selectOption('Z')
      await expect(names.first()).toHaveText(/^Z/)
      await expect(d.getByText('51–100')).toHaveCount(0)
      await search.fill('Gmail')
      await expect(names).toHaveCount(0)
      await click('Reset')
      await search.fill('calendar')
      await expect(names.first()).toHaveText('Google Calendar')
      await d.locator('[data-app="googlecalendar"]').press('Enter')
      await expect(d.getByLabel('Composio API key')).toBeVisible()
      await click('Cancel')
      await expect(search).toHaveValue('calendar')
      await search.fill('')
      await click('Composio website')
      expect(await hq.app.evaluate(() => process.env.HQ_PUBLIC_DIRECTORY)).toBe(
        'https://composio.dev/toolkits',
      )
      expect(await hq.app.evaluate(() => process.env.HQ_PROJECT_API_USED)).toBeUndefined()
      await click('Connect project')
      await expect(d.getByLabel('Composio API key')).toBeVisible()
      await click('Cancel')
      await follow(/Gmail/)
      await d.getByLabel('Project name on this Mac').fill('Studio')
      await d.getByLabel('Composio API key').fill(key)
      await click('Review project')
      await click('Verify and save project')
      await expect(d.getByLabel('Search Composio')).toHaveValue('Gmail')
      await expect(d.locator('.app-name')).toHaveText(['Gmail'])
      expect(active).toBe(false)
      await click('Manage project and Bot access')
      await follow(/Bot access/)
      await d.getByRole('switch', { name: 'Composio for @jasper' }).click()
      await click('Review Bot access')
      expect(active).toBe(false)
      await click('Apply Bot access')
      await expect(d.getByText(/Bot access verified/)).toBeVisible()
      expect(active).toBe(true)
      await page.keyboard.press('Escape')
      await click('More')
      await expect(apps).toHaveText('Connect Apps')
      await apps.click()
      await expect(provider).toContainText('Project connected')
      await provider.click()
      await expect(d.getByLabel('Search Composio')).toBeVisible()
      await expect(d.locator('.app-name .brand')).toHaveCount(1)
      await d.screenshot({ path: info.outputPath('composio-catalog.png'), scale: 'css' })
      const live = d.getByLabel('Search Composio')
      const filter = d.getByLabel('Filter apps')
      await live.fill('Slow')
      await expect(d.getByRole('status')).toContainText('Loading')
      await expect.poll(() => hq.app.evaluate(() => process.env.HQ_SLOW_STARTED)).toBe('yes')
      await live.fill('Archive')
      await expect(d.getByRole('alert')).toContainText('Composio is busy')
      await expect(names).toHaveText(['Archive B'])
      await click('Try again')
      await order.selectOption('asc')
      await expect.poll(() => hq.app.evaluate(() => process.env.HQ_SLOW_FINISHED)).toBe('yes')
      await expect(names).toHaveText(['Archive A', 'Archive B', 'Archive Z'])
      await order.selectOption('desc')
      await expect(names).toHaveText(['Archive Z', 'Archive B', 'Archive A'])
      await expect(live).toHaveValue('Archive')
      await d.screenshot({ path: info.outputPath('sorted-composio.png'), scale: 'css' })
      const win = await hq.app.browserWindow(page)
      try {
        await win.evaluate((w) => w.setSize(1440, 900))
        await page.waitForFunction(() => innerWidth === 1440 && innerHeight === 900)
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
          await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
          await expect(d.locator('[data-app="archive-a"] small')).toHaveText('Connected')
          await d.screenshot({
            path: info.outputPath('composio-filters-' + colorScheme + '.png'),
            scale: 'css',
          })
        }
        await win.evaluate((w) => w.setSize(520, 500))
      } finally {
        await win.dispose()
      }
      await filter.selectOption('No sign-in')
      await expect(names).toHaveText(['Archive Z'])
      await filter.selectOption('Connected')
      await expect(names).toHaveText(['Archive A'])
      await click('Reset')
      await expect(names).toHaveText(['Studio Notes'])
      await follow(/Studio Notes/)
      await d.getByLabel(/New account name/).fill('Work Home')
      await click('Start sign-in')
      await click('Open connect.composio.dev')
      await click('Check connection')
      await expect(d.getByText('work-home')).toBeVisible()
      await click('Rename')
      await d.getByLabel('Account name', { exact: true }).fill('studio')
      await click('Save name')
      await expect(d.getByText('studio', { exact: true })).toBeVisible()
      await d.screenshot({ path: info.outputPath('composio.png'), scale: 'css' })
      expect(await page.evaluate(() => document.body.innerText + JSON.stringify(localStorage))).not.toMatch(
        /DEMO_KEY_ONLY_28|private-demo-code/,
      )
      await click('Disconnect')
      await click('Disconnect account')
      await expect(d.getByText('Account disconnected.')).toBeVisible()
      expect(active).toBe(true)
      await click('Back to apps')
      await expect(d.locator('[data-app="notes"]')).toBeFocused()
      await click('Manage project and Bot access')
      await follow(/Bot access/)
      await d.getByRole('switch', { name: 'Composio for @jasper' }).click()
      await click('Review Bot access')
      await click('Apply Bot access')
      await expect.poll(() => active).toBe(false)
      await click('Unlink gateway project')
      await click('Unlink project')
      await expect(settingsButton(page, 'Connect project')).toBeVisible()
      await page.keyboard.press('Escape')
      await click('More')
      await apps.click()
      await expect(provider).toContainText('More apps · Uses a project key')
    },
  )
})
