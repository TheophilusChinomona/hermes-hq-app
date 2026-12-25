import { Resvg } from '@resvg/resvg-js'
import type { Page } from '@playwright/test'
import { QRCodeSVG } from 'qrcode.react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, jasper, test } from './support/fixture'
import { base } from './support/studio'
import { settingsGateway } from './support/settings-gateway'

type Demo = typeof globalThis & { accessSeen: (string | null)[]; shared?: string }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const picture = (text: string) =>
  Buffer.from(
    new Resvg(
      renderToStaticMarkup(createElement(QRCodeSVG, { value: text, size: 480, marginSize: 4 })).replace(
        '<svg ',
        '<svg xmlns="http://www.w3.org/2000/svg" ',
      ),
    )
      .render()
      .asPng(),
  )
const setup = (change: object = {}) =>
  Buffer.from(
    JSON.stringify({ url: 'wss://claw.example.com', bootstrapToken: 'fixture-boot', ...change }),
  ).toString('base64url')
async function choose(page: Page, buffer: Buffer) {
  await page.getByLabel('QR code image').setInputFiles({ name: 'code.png', mimeType: 'image/png', buffer })
}

test('a gateway QR code is read from a picture or the clipboard, and opens the right sign-in', async ({
  hq: { page, app },
}, info) => {
  test.skip(process.platform !== 'darwin', 'Only the Mac reads QR codes')
  await jasper(page)
  await page.evaluate(() => window.hq.call('gatewayList', undefined))
  await button(page, 'Search').click()
  await page.getByRole('combobox').fill('Add gateway')
  await page
    .getByRole('option', { name: /^Add gateway/ })
    .first()
    .click()
  await button(page, 'Read a QR code').click()
  const reader = page.getByRole('dialog', { name: 'Read a QR code' })
  await expect(reader).toContainText('HQ Connect')
  await page.screenshot({ path: info.outputPath('reader.png') })

  await choose(page, Buffer.from('not a picture'))
  await expect(reader.getByRole('alert')).toHaveText('Couldn’t read the selected image.')
  await choose(
    page,
    Buffer.from(
      new Resvg(
        '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#fff"/></svg>',
      )
        .render()
        .asPng(),
    ),
  )
  await expect(reader.getByRole('alert')).toHaveText('No QR code found in that image.')
  await choose(page, picture('https://otto:private@studio.example.com'))
  await expect(reader.getByRole('alert')).toContainText('isn’t for a gateway')

  // The clipboard belongs to the person running the tests, so only the app's reading of it is replaced.
  // HQ only reads it for its focused window, which a test window may not be.
  const clip = (png: string) =>
    app.evaluate(({ BrowserWindow, clipboard }, png) => {
      for (const win of BrowserWindow.getAllWindows()) win.isFocused = () => true
      clipboard.read = async () =>
        (png
          ? [{ types: ['image/png'], getType: async () => new Blob([Buffer.from(png, 'base64')]) }]
          : []) as never
    }, png)
  await clip('')
  await button(page, 'Use Copied Image').click()
  await expect(reader.getByRole('alert')).toContainText('no image on the clipboard')
  await clip(
    picture('hermes://connect?url=' + encodeURIComponent('https://studio.example.com:8443')).toString(
      'base64',
    ),
  )
  await button(page, 'Use Copied Image').click()
  await expect(page.getByLabel('Gateway address')).toHaveValue('https://studio.example.com:8443')

  // An OpenClaw code moves to its own sign-in, which still shows the address before it connects.
  await button(page, 'Read a QR code').click()
  await choose(page, picture(setup()))
  const claw = page.getByRole('dialog', { name: 'Connect to OpenClaw' })
  await expect(claw.locator('.gateway-destination')).toContainText('wss://claw.example.com')
  await expect(claw.getByLabel('OpenClaw setup code')).toHaveValue(setup())
  await expect(claw.getByLabel('OpenClaw setup code')).toHaveAttribute('type', 'password')
  await button(page, 'Read a QR code').click()
  await expect(reader).toContainText('/pair qr')
  await choose(page, picture(setup({ expiresAtMs: 1000 })))
  await expect(reader.getByRole('alert')).toContainText('expired')
  await choose(page, picture('hermes://connect?url=' + encodeURIComponent('https://studio.example.com')))
  await expect(reader.getByRole('alert')).toContainText('isn’t an OpenClaw setup code')
  await choose(page, picture('https://claw.example.com'))
  await expect(claw.getByLabel('Gateway address')).toHaveValue('wss://claw.example.com/')
  await button(page, 'Behind Cloudflare Access?').click()
  await claw.getByLabel('Gateway token').fill('fixture-token')
  await expect(button(page, 'Connect')).toBeDisabled()
  await claw.getByLabel('Access client ID').fill('fixture-client')
  await claw.getByLabel('Access client secret').fill('fixture-secret')
  await expect(button(page, 'Connect')).toBeEnabled()
  // Another address never gets the token typed for this one.
  await claw.getByLabel('Gateway address').fill('wss://other.example.com')
  await expect(claw.getByLabel('Access client secret')).toHaveValue('')

  await button(page, 'Token').click()
  const token = claw.getByLabel('Gateway token')
  await token.fill('fixture-token')
  await button(page, 'Show secret').click()
  await expect(token).toHaveAttribute('type', 'text')
  await expect(token).toHaveValue('fixture-token')
  await page.screenshot({ path: info.outputPath('shown.png') })
  await button(page, 'Hide secret').click()
  await expect(token).toHaveAttribute('type', 'password')
  await button(page, 'Show secret').click()
  await button(page, 'Password').click()
  await expect(claw.getByLabel('Gateway password')).toHaveAttribute('type', 'password')
  await button(page, 'Setup code').click()
  await expect(button(page, 'Show secret')).toHaveCount(0)
})

test('the setup message can be shared, and common setup problems have fixes', async ({
  hq: { page, app },
}, info) => {
  await jasper(page)
  await app.evaluate(({ ShareMenu }) => {
    ShareMenu.prototype.popup = function () {
      ;(globalThis as Demo).shared = 'shown'
    }
  })
  await button(page, 'Search').click()
  await page.getByRole('combobox').fill('Add gateway')
  await page
    .getByRole('option', { name: /^Add gateway/ })
    .first()
    .click()
  await button(page, 'Find your address').click()
  if (process.platform === 'darwin') {
    await button(page, 'Share message…').click()
    await expect.poll(() => app.evaluate(() => (globalThis as Demo).shared)).toBe('shown')
  }
  await page.getByText('If Terminal shows a problem').click()
  await expect(page.locator('.gateway-problems')).toContainText('Needs Node.js 20')
  await expect(page.locator('.gateway-problems code').first()).toHaveText('hermes gateway run')
  await page.screenshot({ path: info.outputPath('problems.png') })
  await page.getByLabel(/Where does your Bot run/).selectOption('Windows')
  await expect(page.getByText('If Terminal shows a problem')).toHaveCount(0)
})

test('a saved gateway’s address can be copied and its Cloudflare Access token changed or removed', async ({
  hq,
}, info) => {
  test.setTimeout(120000)
  const { app } = hq
  await settingsGateway(
    hq,
    async (app) => {
      await app.evaluate(({}, base) => {
        const demo = globalThis as Demo
        demo.accessSeen = []
        const next = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin === base && url.pathname === '/api/auth/ws-ticket')
            demo.accessSeen.push(new Headers(init?.headers).get('cf-access-client-secret'))
          return next(input, init)
        }
      }, base)
    },
    async (remote) => {
      const last = () => app.evaluate(() => (globalThis as Demo).accessSeen.at(-1))
      await remote.evaluate(() => {
        navigator.clipboard.writeText = async (text) => {
          document.body.dataset.fixtureCopy = text
        }
      })
      await remote.evaluate(() => window.hq.call('gatewayList', undefined))
      await button(remote, 'Search').click()
      await remote.getByRole('combobox').fill('Gateways')
      await remote
        .getByRole('option', { name: /^(Manage gateways|Gateways)/ })
        .first()
        .click()
      const gateways = remote.getByRole('dialog', { name: 'Gateways', exact: true })
      await gateways.getByRole('button', { name: 'Copy address of Studio' }).click()
      await expect(remote.locator('body')).toHaveAttribute('data-fixture-copy', base)
      await remote.evaluate(() => {
        document.body.dataset.fixtureCopy = ''
      })
      await gateways.locator('.gateway-current').click({ button: 'right' })
      await remote.getByRole('menuitem', { name: 'Copy address' }).click()
      await expect(remote.locator('body')).toHaveAttribute('data-fixture-copy', base)

      const row = gateways.getByRole('button', { name: 'Cloudflare Access' })
      await expect(row).toContainText('Off')
      await row.click()
      const form = remote.getByRole('dialog', { name: 'Cloudflare Access' })
      await expect(form.getByRole('button', { name: 'Remove' })).toHaveCount(0)
      await form.getByLabel('Access client ID').fill('fixture-client')
      await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled()
      await form.getByLabel('Access client secret').fill('fixture-secret')
      await remote.screenshot({ path: info.outputPath('access.png') })
      await form.getByRole('button', { name: 'Save' }).click()
      await expect(form).toHaveCount(0)
      await expect(row).toContainText('On')
      await expect.poll(last).toBe('fixture-secret')
      await row.click()
      await expect(form.getByLabel('Access client ID')).toHaveValue('fixture-client')
      await expect(form.getByLabel('Access client secret')).toHaveValue('')
      await form.getByRole('button', { name: 'Remove' }).click()
      await expect(row).toContainText('Off')
      await expect.poll(last).toBeNull()
    },
  )
})
