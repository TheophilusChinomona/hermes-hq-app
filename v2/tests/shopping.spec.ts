import { expect, test } from './support/fixture'
import { settingsGateway, openSettingsResult, settingsButton } from './support/settings-gateway'
import { base } from './support/studio'
test('shopping wallets have separate setup and sign-out, preserve the Bot and never issue an order', async ({
  hq,
}, info) => {
  let shop = false,
    authenticated = false,
    approved = false
  const writes: string[] = []
  await settingsGateway(
    hq,
    async (app, studio) => {
      const answer = studio.answer.bind(studio)
      studio.answer = (profile, method, q) => {
        if (!method.startsWith('mcp.servers.')) return answer(profile, method, q)
        if (profile !== 'default' || q.profile !== profile) throw Error('Wrong wallet owner')
        if (method === 'mcp.servers.list')
          return {
            servers: shop
              ? [
                  {
                    name: 'shop',
                    source: 'config',
                    enabled: true,
                    auth: 'oauth',
                    url: 'https://mcp.shop.com/',
                    oauth_tokens_present: authenticated,
                  },
                ]
              : [],
          }
        if (method !== 'mcp.servers.oauth.poll') writes.push(method)
        if (
          method === 'mcp.servers.add' &&
          q.name === 'shop' &&
          (q.config as { url: string }).url === 'https://mcp.shop.com/'
        ) {
          shop = true
          return { ok: true, name: 'shop' }
        }
        if (method === 'mcp.servers.oauth.start') {
          const uri = String(q.client_redirect_uri)
          if (uri !== 'http://127.0.0.1:12345/callback') throw Error('Wrong callback port')
          return {
            ok: true,
            auth_url:
              'https://shop.example.test/authorize?state=demo-sign-in&redirect_uri=' +
              encodeURIComponent(uri),
            session_id: 'example-session',
          }
        }
        if (method === 'mcp.servers.oauth.callback') {
          approved =
            q.code === 'demo-code' && q.state === 'demo-sign-in' && q.session_id === 'example-session'
          return { ok: approved }
        }
        if (method === 'mcp.servers.oauth.poll') {
          authenticated = approved
          return { ok: true, status: approved ? 'approved' : 'pending' }
        }
        if (method === 'mcp.servers.remove') {
          shop = false
          return { ok: true, removed: true }
        }
        throw Error('Unexpected connector request')
      }
      await app.evaluate(({ shell, net }, base) => {
        const studioBrowser = shell.openExternal
        const next = globalThis.fetch
        let verified = false,
          link = false
        shell.openExternal = async (raw) => {
          const url = new URL(raw)
          if (url.origin + url.pathname === base + '/auth/native/authorize') return studioBrowser(raw)
          if (url.origin === 'https://app.link.com') {
            verified = true
            return
          }
          if (url.origin === 'https://shop.example.test') {
            const callback = new URL(url.searchParams.get('redirect_uri')!)
            callback.searchParams.set('code', 'demo-code')
            callback.searchParams.set('state', url.searchParams.get('state')!)
            if (callback.origin !== 'http://127.0.0.1:12345')throw Error('Unexpected destination')
            await net.fetch(callback.href)
            return
          }
          throw Error('Unexpected external destination')
        }
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          const root = '/api/plugins/hermes-hq-push/vault/link'
          if (url.origin !== base || !url.pathname.startsWith(root)) return next(input, init)
          if (url.searchParams.get('profile') !== 'default') return new Response(null, { status: 403 })
          if (url.pathname === root) {
            if (init?.method === 'DELETE') link = false
            return Response.json({
              supported: true,
              can_install: true,
              authenticated: link,
              cli_installed: link,
              plugin_enabled: link,
              mcp_configured: link,
              cards: link ? [{ id: 'hidden-card', brand: 'visa', last4: '4321', token: 'hidden-token' }] : [],
            })
          }
          if (url.pathname === root + '/connect') return Response.json({ state: 'installing', job: 'demo' })
          if (url.pathname === root + '/connect/demo') {
            if (verified) {
              link = true
              return Response.json({ state: 'done', job: 'demo' })
            }
            return Response.json({
              state: 'authorize',
              job: 'demo',
              phrase: 'garden bench',
              verification_url: 'https://app.link.com/device?code=demo',
            })
          }
          throw Error('Unexpected wallet request')
        }
      }, base)
    },
    async (page) => {
      await openSettingsResult(page, 'Shopping & payments')
      const click = (name: string) => settingsButton(page, name).click()
      const copies = await page.evaluateHandle(() => {
        const writes: string[] = []
        navigator.clipboard.writeText = async (text) => {
          writes.push(text)
        }
        return writes
      })
      await expect(settingsButton(page, 'Copy phrase')).toHaveCount(0)
      await click('Connect Link')
      await click('Start Link setup')
      await click('Check Link status')
      await expect(page.getByText('garden bench')).toBeVisible()
      expect(await copies.jsonValue()).toEqual([])
      await settingsButton(page, 'Copy phrase').press('Enter')
      await expect.poll(() => copies.jsonValue()).toEqual(['garden bench'])
      await copies.dispose()
      await click('Open app.link.com')
      await click('Check Link status')
      await expect(page.getByText('Visa ····4321')).toBeVisible()
      await expect(settingsButton(page, 'Copy phrase')).toHaveCount(0)
      await click('Set up Shop Pay')
      await click('Install Shop Pay')
      await click('Sign in with browser')
      await click('Open shop.example.test')
      await click('Check sign-in')
      await expect(page.getByText('Signed in to shop.')).toBeVisible()
      await expect(page.getByText('Vault · @jasper')).toBeVisible()
      expect(await page.evaluate(() => document.body.textContent + JSON.stringify(localStorage))).not.toMatch(
        /demo-code|hidden-token|hidden-card|example-session/,
      )
      expect(
        await page.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThan(2)
      await page.screenshot({ path: info.outputPath('shopping.png') })
      await click('Disconnect Shop Pay')
      await click('Remove connector')
      await expect(settingsButton(page, 'Set up Shop Pay')).toBeVisible()
      await expect(page.getByText('Visa ····4321')).toBeVisible()
      await click('Disconnect Link')
      await click('Confirm disconnect')
      await expect(page.getByText('Link disconnected.')).toBeVisible()
      // A status read is not a write. A slow PC can fit one in while the sign-in finishes.
      expect(writes.filter((method) => method !== 'mcp.servers.status')).toEqual([
        'mcp.servers.add',
        'mcp.servers.oauth.start',
        'mcp.servers.oauth.callback',
        'mcp.servers.remove',
      ])
    },
  )
})
