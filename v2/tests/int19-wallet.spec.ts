import { expect, jasper, test } from './support/fixture'
import { services } from './support/services'
import { openSettingsResult, settingsButton } from './support/settings-gateway'

const root = '/api/plugins/hermes-hq-push/vault/link'
const shop = { name: 'shop', url: 'https://mcp.shop.com/', enabled: true, source: 'config', auth: 'oauth' }
test.use({ withAgent: true })

for (const [width, height] of [
  [1440, 900],
  [520, 500],
]) {
  test(
    'Shopping & payments at ' + width + 'px opens from Vault and Search without granting access',
    async ({ hq: { app, server, page, resize } }, info) => {
      const opened = await app.evaluateHandle(({ shell }) => {
        const urls: string[] = []
        shell.openExternal = async (url) => {
          urls.push(url)
        }
        return urls
      })
      const answer = server.answer.bind(server)
      server.answer = (profile, method, q) => {
        if (method === 'mcp.servers.list') return { servers: [] }
        if (method === 'vault.list' && profile === 'jasper')
          return {
            items: ['payment', 'address'].map((kind) => ({
              id: 'sample-' + kind,
              label: 'Sample',
              kind,
              backend: 'local',
            })),
          }
        return answer(profile, method, q)
      }
      const calls = services(server, (q) =>
        q.path === root && q.method === 'GET' && q.profile === 'default'
          ? { supported: true, authenticated: false, can_install: true }
          : 404,
      )
      await jasper(page)
      await resize(width, height)
      const button = (name: string) => settingsButton(page, name)
      const pins = () =>
        page
          .locator('.workspace-rail .rail-pins button')
          .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')))
      const initialPins = await pins()
      expect(initialPins.length).toBeGreaterThan(0)
      const draft = page.locator('#composer')
      await draft.fill('Keep the paper list')
      await button('Settings').click()
      const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
      if (width <= 800) await button('Settings navigation').click()
      await button('Vault & keys').click()
      await dialog.getByRole('button', { name: /Shopping & payments/ }).click()
      await expect(dialog.locator('.agent-top h2')).toHaveText('Shopping & payments')
      await expect(dialog).toContainText('Vault · @jasper')
      await expect(dialog).toContainText('1 payment card · 1 address')
      await expect(button('Connect Link')).toBeEnabled()
      await button('Connect Link').press('Enter')
      await expect(dialog).toContainText('Link command-line tool')
      await expect(button('Cancel')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(button('Connect Link')).toBeFocused()
      await button('Set up Shop Pay').press('Space')
      await expect(dialog).toContainText('mcp.shop.com for @default')
      await expect(dialog).toContainText('separate sign-in')
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
        await button('Install Shop Pay').evaluate((el) =>
          el.closest('fieldset')?.scrollIntoView({ block: 'center' }),
        )
        expect(
          await dialog.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThan(2)
        await page.screenshot({
          path: info.outputPath('shop-consent-' + width + '-' + colorScheme + '.png'),
          scale: 'css',
        })
      }
      await button('Cancel').press('Enter')
      await expect(button('Set up Shop Pay')).toBeFocused()
      await button('Vault').press('Enter')
      await expect(dialog.locator('.agent-top h2')).toHaveText('Vault & keys')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await openSettingsResult(page, 'Shopping & payments')
      await expect(button('Set up Shop Pay')).toBeVisible()
      await expect(dialog).toContainText('Vault · @jasper')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(draft).toHaveValue('Keep the paper list')
      await expect(page.locator('.chat-title')).toContainText('Jasper')
      expect(await pins()).toEqual(initialPins)
      expect(await opened.jsonValue()).toEqual([])
      expect(calls.filter((q) => q.path === root && q.method !== 'GET')).toEqual([])
      expect(
        server.calls.filter(
          (c) =>
            c.method === 'prompt.submit' ||
            c.method === 'mcp.servers.add' ||
            c.method.startsWith('mcp.servers.oauth.'),
        ),
      ).toEqual([])
      await opened.dispose()
    },
  )
}

test('Shop Pay needs separate consent to enable, sign in or remove, and refusal never becomes an approval', async ({
  hq: { app, server, page, resize },
}, info) => {
  let enabled = false
  let callback = ''
  const writes: string[] = []
  const answer = server.answer.bind(server)
  server.answer = (profile, method, q) => {
    if (!method.startsWith('mcp.servers.')) return answer(profile, method, q)
    if (method === 'mcp.servers.list') return { servers: profile === 'default' ? [{ ...shop, enabled }] : [] }
    if (!method.startsWith('mcp.servers.oauth.')) return answer(profile, method, q)
    if (profile !== 'default' || q.profile !== profile) throw Error('Wrong shopping account')
    writes.push(method)
    if (method === 'mcp.servers.oauth.start') {
      callback = String(q.client_redirect_uri)
      if (callback !== 'http://127.0.0.1:12345/callback') throw Error('Expected the Shop loopback')
      return {
        ok: true,
        session_id: 'demo-sign-in',
        auth_url:
          'https://shop.example.test/allow?state=fictional&redirect_uri=' + encodeURIComponent(callback),
      }
    }
    if (method === 'mcp.servers.oauth.cancel') return { ok: true }
    throw Error('Unexpected provider action')
  }
  services(server, (q) => {
    if (q.path === root) return { supported: false }
    if (q.path !== '/api/mcp/servers/shop/enabled') return 404
    if (q.profile !== 'default' || q.method !== 'PUT') throw Error('Wrong connector')
    writes.push(q.method)
    enabled = q.body.enabled === true
    return { ok: true }
  })
  const opened = await app.evaluateHandle(({ shell }) => {
    const urls: string[] = []
    shell.openExternal = async (raw) => {
      urls.push(new URL(raw).origin)
    }
    return urls
  })
  await jasper(page)
  await resize(520, 500)
  await openSettingsResult(page, 'Shopping & payments')
  const button = (name: string) => settingsButton(page, name)
  await button('Enable connector').press('Enter')
  await expect(page.getByText('Enable shop for @default?')).toBeVisible()
  expect(writes).toEqual([])
  await button('Confirm change').press('Enter')
  await button('Sign in with browser').press('Enter')
  await expect(page.getByText(/Shop may share your order history/)).toBeVisible()
  await button('Open shop.example.test').scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('account-review.png'), scale: 'css' })
  expect(await opened.jsonValue()).toEqual([])
  await expect(button('Cancel sign-in')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByText('Sign-in cancelled.')).toBeVisible()
  await expect(fetch(callback)).rejects.toThrow()
  await button('Sign in with browser').click()
  await button('Open shop.example.test').evaluate((el: HTMLButtonElement) => {
    el.click()
    el.click()
  })
  await expect(page.getByText(/Finish in your browser/)).toBeVisible()
  expect(await opened.jsonValue()).toEqual(['https://shop.example.test'])
  expect((await fetch(callback + '?state=fictional&error=access_denied', { redirect: 'error' })).status).toBe(
    200,
  )
  await button('Check sign-in').press('Enter')
  await expect(page.getByText('Sign-in was not approved.')).toBeVisible()
  await expect(button('Sign in with browser')).toBeEnabled()
  await button('Disconnect Shop Pay').click()
  await button('Cancel').click()
  await button('Disable connector').click()
  await button('Confirm change').click()
  await expect(button('Enable connector')).toBeEnabled()
  expect(writes).toEqual([
    'PUT',
    'mcp.servers.oauth.start',
    'mcp.servers.oauth.cancel',
    'mcp.servers.oauth.start',
    'mcp.servers.oauth.cancel',
    'PUT',
  ])
  expect(
    server.calls.filter((c) => c.method === 'prompt.submit' || c.method === 'mcp.servers.remove'),
  ).toEqual([])
  await opened.dispose()
})
