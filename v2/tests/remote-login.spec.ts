import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'

const address = 'https://studio.example.invalid:10000'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('a gateway check only asks for the sign-in methods this address offers', async ({
  hq: { app, page, resize },
}, info) => {
  await jasper(page)
  await page.locator('#composer').fill('Local draft')
  // Keep real IPC and the credential-handling path. No browser or remote service is contacted.
  await app.evaluate(({ shell }, address) => {
    shell.openExternal = async () => {
      throw Error('Unexpected browser launch')
    }
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin !== address) throw Error('Unexpected destination')
      const headers = new Headers(init?.headers)
      if (url.pathname === '/waiting/api/status') {
        return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(Error())))
      }
      if (url.pathname === '/dated/api/status') return Response.json({
        release_date:'2026.9.20', auth_required:true, auth_providers:['nous'], auth_flows:['native_pkce'],
      })
      if (url.pathname === '/old/api/status') return Response.json({ version: '1.0' })
      if (url.pathname === '/team/api/status') {
        if (!headers.has('cf-access-client-secret'))
          return new Response(null, { status: 403, headers: { 'cf-ray': 'studio' } })
        return Response.json({ auth_required: true, auth_providers: ['office'] })
      }
      if (url.pathname === '/api/status') {
        if (headers.has('cf-access-client-secret'))
          throw Error('Carried access credential to another address')
        return Response.json({
          auth_required: true,
          auth_providers: ['nous', 'office'],
          auth_flows: ['native_pkce'],
        })
      }
      if (url.pathname.endsWith('/api/auth/providers'))
        return Response.json({ providers: [{ name: 'office', supports_password: true }, { name: 'nous' }] })
      if (url.pathname.endsWith('/auth/password-login'))
        return new Response('private account details', { status: 401 })
      throw Error('Unexpected request')
    }
  }, address)
  await button(page, 'More').click()
  await button(page, 'Gateways').click()
  await button(page, 'Add gateway').press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Add gateway' })
  const field = page.getByLabel('Gateway address')
  const name = page.getByLabel('Gateway name (optional)')
  const next = button(page, 'Continue')
  const alert = dialog.getByRole('alert')
  await expect(field).toBeFocused()
  await expect(next).toBeDisabled()
  await name.fill('Studio')
  await field.fill(address)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw Error('Clipboard unavailable')
        },
      },
    })
  })
  for (const [w, h] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(w, h)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(field).toBeInViewport({ ratio: 1 })
      await expect(next).toBeInViewport({ ratio: 1 })
      await expect(button(page, 'Find your address')).toBeInViewport({ ratio: 1 })
      await page.screenshot({
        path: info.outputPath('gateway-' + colorScheme + '-' + w + '.png'),
        scale: 'css',
      })
    }
  }
  const results = await new AxeBuilder({ page })
    .include('.gateway-login')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(results.violations.filter((v) => ['serious', 'critical'].includes(v.impact || ''))).toEqual([])
  await button(page, 'Find your address').press('Enter')
  await expect(page.getByRole('dialog', { name: 'Find your address' })).toContainText(
    'below the setup QR code',
  )
  await button(page, 'Copy guide link for Mac or Linux').press('Enter')
  await expect(page.getByRole('alert')).toContainText('Couldn’t copy')
  await page.getByText('Show the message').press('Enter')
  const privacy = page.getByRole('switch', { name: 'Private Tailscale network' })
  await expect(privacy).toBeChecked()
  await expect(page.locator('.gateway-message')).toContainText('Do not enable public access')
  await expect(page.locator('.gateway-message')).not.toContainText(address)
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      document.body.dataset.fixtureCopy = text
    }
  })
  await button(page, 'Copy message for Hermes').click()
  await expect(page.locator('body')).toHaveAttribute(
    'data-fixture-copy',
    await page.locator('.gateway-message').innerText(),
  )
  await privacy.press('Space')
  await expect(button(page, 'Copy message for Hermes')).toBeVisible()
  await expect(page.locator('.gateway-message')).toContainText('public HTTPS address')
  await page.keyboard.press('Escape')
  await expect(field).toBeFocused()
  await expect(name).toHaveValue('Studio')
  await expect(field).toHaveValue(address)
  await field.fill('http://studio.example.invalid')
  await field.press('Enter')
  await expect(alert).toContainText('HTTPS')
  await field.fill(address + '/waiting')
  await field.press('Enter')
  await expect(button(page, 'Cancel check')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue(address + '/waiting')
  await field.fill(address + '/old')
  await field.press('Enter')
  await expect(alert).toContainText('Update Hermes')
  await field.fill(address + '/dated')
  await field.press('Enter')
  await expect(dialog.getByRole('status')).toContainText('2026.9.20')
  await button(page, 'Check again').click()
  await expect(button(page, 'Continue anyway')).toBeVisible()
  await button(page, 'Continue anyway').click()
  await expect(button(page, 'Sign in with Nous')).toBeVisible()
  await button(page, 'Back').click()
  await field.fill(address + '/team')
  await next.click()
  const client = page.getByLabel('Access client ID')
  const secret = page.getByLabel('Access client secret')
  await expect(client).toBeFocused()
  await expect(field).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('gateway-access.png'), scale: 'css' })
  await expect(button(page, 'Check access')).toBeDisabled()
  await client.fill('fixture')
  await secret.fill('test-only')
  await secret.press('Enter')
  const username = page.getByLabel('Gateway username')
  const password = page.getByLabel('Gateway password')
  await expect(username).toBeFocused()
  await expect(dialog.getByRole('button', { name: 'Browser', exact: true })).toHaveCount(0)
  await expect(button(page, 'Sign in')).toBeDisabled()
  await username.fill('Alex')
  await password.fill('fictional')
  await button(page, 'Back').click()
  await expect(secret).toHaveValue('')
  await expect(field).toHaveValue(address + '/team')
  await page.keyboard.press('Escape')
  await field.fill(address + '/api/status/')
  await expect(secret).toHaveCount(0)
  await next.click()
  await expect(button(page, 'Sign in with Nous')).toBeFocused()
  await expect(dialog).toContainText(address)
  await expect(dialog).not.toContainText('/api/status')
  await page.screenshot({ path: info.outputPath('gateway-methods.png'), scale: 'css' })
  await button(page, 'Password').press('Enter')
  await expect(username).toHaveValue('')
  await expect(password).toHaveValue('')
  await expect(username).toBeFocused()
  await page.screenshot({ path: info.outputPath('gateway-password.png'), scale: 'css' })
  await username.fill('Alex')
  await password.fill('fictional')
  await password.press('Enter')
  await expect(alert).toContainText('Check both and try again')
  await expect(dialog).not.toContainText('private account details')
  await expect(username).toHaveValue('Alex')
  await expect(password).toHaveValue('')
  await expect(password).toBeFocused()
  await expect(button(page, 'Sign in')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(name).toHaveValue('Studio')
  await expect(field).toHaveValue(address + '/api/status/')
  await page.keyboard.press('Escape')
  await expect(button(page, 'Add gateway')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Local draft')
  expect(app.windows()).toHaveLength(1)
})

test('private-network http:// probes cleanly and specific backend network errors are not duplicated', async ({
  hq: { app, page },
}) => {
  const privateHttp = 'http://192.168.1.50:9119'
  const privateHttps = 'https://192.168.1.50:9119'
  await jasper(page)
  await app.evaluate(
    (_electron, { privateHttp, privateHttps, address }) => {
      let mode: 'http-ok' | 'wrong-version' | 'self-signed' | 'local-net' = 'http-ok'
      ;(globalThis as typeof globalThis & { setProbeMode?: (m: typeof mode) => void }).setProbeMode = (m) => {
        mode = m
      }
      globalThis.fetch = async (input) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (mode === 'http-ok' && url.origin === privateHttp && url.pathname === '/api/status') {
          return Response.json({
            auth_required: true,
            auth_providers: ['nous'],
            auth_flows: ['native_pkce'],
          })
        }
        if (mode === 'wrong-version' && url.origin === privateHttps) {
          throw new TypeError('fetch failed', {
            cause: Object.assign(new Error('wrong version number'), { code: 'ERR_SSL_WRONG_VERSION_NUMBER' }),
          })
        }
        if (mode === 'self-signed' && url.origin === address) {
          throw new TypeError('fetch failed', {
            cause: Object.assign(new Error('self signed'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }),
          })
        }
        if (mode === 'local-net' && url.origin === address) {
          throw new TypeError('fetch failed', {
            cause: Object.assign(new Error('host unreachable'), { code: 'EHOSTUNREACH' }),
          })
        }
        throw Error('Unexpected probe request')
      }
    },
    { privateHttp, privateHttps, address },
  )

  await button(page, 'More').click()
  await button(page, 'Gateways').click()
  await button(page, 'Add gateway').click()
  const dialog = page.getByRole('dialog', { name: 'Add gateway' })
  const field = page.getByLabel('Gateway address')
  const alert = dialog.getByRole('alert')

  await field.fill(privateHttp)
  await field.press('Enter')
  await expect(dialog).toContainText(privateHttp)
  await expect(button(page, 'Sign in with Nous')).toBeVisible()
  await button(page, 'Back').click()

  await app.evaluate(() => (globalThis as typeof globalThis & { setProbeMode: (m: string) => void }).setProbeMode('wrong-version'))
  await field.fill(privateHttps)
  await field.press('Enter')
  await expect(alert).toContainText('plain HTTP')
  await expect(alert).not.toContainText('Keep the other computer awake')

  await app.evaluate(() => (globalThis as typeof globalThis & { setProbeMode: (m: string) => void }).setProbeMode('self-signed'))
  await field.fill(address)
  await field.press('Enter')
  await expect(alert).toContainText('Keychain Access')
  await expect(alert).not.toContainText('Keep the other computer awake')

  await app.evaluate(() => (globalThis as typeof globalThis & { setProbeMode: (m: string) => void }).setProbeMode('local-net'))
  await field.fill(address)
  await field.press('Enter')
  await expect(alert).toContainText('Local Network')
  await expect(alert).not.toContainText('Keep the other computer awake')

  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
})
