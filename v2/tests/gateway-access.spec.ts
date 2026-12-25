import type { ElectronApplication, Page } from '@playwright/test'
import { expect, Fixture, jasper, test } from './support/fixture'
import { settingsGateway } from './support/settings-gateway'
import { base, installStudio } from './support/studio'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const attempts = (app: ElectronApplication, value?: number) =>
  app.evaluate((_, value) => {
    const demo = globalThis as typeof globalThis & { studioAttempts: number }
    if (value !== undefined) demo.studioAttempts = value
    return demo.studioAttempts
  }, value)

async function gateways(page: Page) {
  await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Gateways', exact: true })
    .click()
  return page.getByRole('dialog', { name: 'Gateways' })
}
async function address(page: Page) {
  await gateways(page)
  await button(page, 'Add gateway').click()
  await page.getByLabel('Gateway address').fill(base)
  await page.getByLabel('Gateway name (optional)').fill('Studio')
  await page.getByLabel('Gateway name (optional)').press('Enter')
}
function closeStudio(studio: Fixture) {
  for (const socket of studio.gateway.clients) socket.terminate()
  studio.gateway.close()
}

test('Use Another Nous Account signs in through a fresh window, and HQ remembers the choice', async ({
  hq: { app, page },
}, info) => {
  test.setTimeout(120000)
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    // The gateway's page, as an isolated window would load it. It returns to HQ like Nous does.
    await app.evaluate(({ app }) => {
      const demo = globalThis as typeof globalThis & { nousWindows: string[] }
      demo.nousWindows = []
      app.on('session-created', (session) => {
        session.protocol.handle('https', async (request) => {
          demo.nousWindows.push(request.headers.get('cookie') ?? '')
          const query = new URL(request.url).searchParams
          const back = new URL(query.get('redirect_uri')!)
          back.searchParams.set('state', query.get('state')!)
          back.searchParams.set('code', 'fixture-code')
          return new Response('<script>location.replace(' + JSON.stringify(back.href) + ')</script>', {
            headers: { 'content-type': 'text/html' },
          })
        })
      })
    })
    await jasper(page)
    await address(page)
    await expect(button(page, 'Sign in with Nous')).toBeFocused()
    await page.screenshot({ path: info.outputPath('another-account.png') })
    await button(page, 'Use Another Nous Account').click()
    await expect
      .poll(() =>
        app.evaluate(() => (globalThis as typeof globalThis & { nousWindows: string[] }).nousWindows),
      )
      .toEqual([''])
    await expect
      .poll(() => page.evaluate(async () => (await window.hq.call('gatewayList', undefined)).gateways.length))
      .toBe(1)
    expect(await attempts(app)).toBe(0)
    const probe = await page.evaluate((address) => window.hq.call('gatewayProbe', { address }), base)
    expect(probe.separate).toBe(true)
    // The way back to the default browser.
    await attempts(app, 1)
    await page.evaluate(
      (address) => window.hq.call('gatewayAdd', { address, name: 'Studio', separate: false }),
      base,
    )
    expect(await attempts(app)).toBe(2)
    expect(
      (await page.evaluate((address) => window.hq.call('gatewayProbe', { address }), base)).separate,
    ).toBeUndefined()
  } finally {
    closeStudio(studio)
  }
})

test('an older Hermes is updated after signing in, then its window opens', async ({
  hq: { app, page },
}, info) => {
  test.setTimeout(120000)
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate((_, base) => {
      const demo = globalThis as typeof globalThis & { updateSteps: string[] }
      demo.updateSteps = []
      let updated = false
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
            release_date: updated ? '2026.10.2' : '2026.9.20',
          })
        if (!url.pathname.startsWith('/api/hermes/update') && !url.pathname.startsWith('/api/actions/'))
          return next(input, init)
        if (new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access')
          return new Response(null, { status: 401 })
        demo.updateSteps.push(key)
        if (key.endsWith('/check'))
          return Response.json({
            update_available: true,
            can_apply: true,
            current_version: '0.21.0',
            source_version: '0.22.3',
          })
        if (key.endsWith('/active-work'))
          return Response.json({
            active_work: [{ id: 'job-1', profile: 'otto', title: 'Morning briefing' }],
            count: 1,
          })
        if (key === 'POST /api/hermes/update')
          return Response.json({ ok: true, name: 'hermes-update', pid: 41, action_id: 'update-0001' })
        polls++
        // The gateway restarts part way through.
        if (polls === 2) throw Error('offline')
        if (polls > 2) updated = true
        // The restarted gateway no longer knows the run. Only its release says the update went in.
        if (updated) return Response.json({ name: 'hermes-update', running: false, lines: [] })
        return Response.json({
          name: 'hermes-update',
          action_id: 'update-0001',
          pid: 41,
          running: true,
          exit_code: null,
          lines: ['Installing Hermes 0.22.3'],
        })
      }
    }, base)
    await attempts(app, 1)
    await jasper(page)
    await address(page)
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('status')).toContainText('2026.9.20')
    await expect(button(page, 'Check again')).toBeVisible()
    await expect(button(page, 'Continue anyway')).toBeVisible()
    await page.screenshot({ path: info.outputPath('older.png') })
    await button(page, 'Update Hermes').click()
    await button(page, 'Sign in with Nous').click()
    await expect(dialog).toContainText('0.21.0 → 0.22.3')
    await expect(dialog).toContainText('Morning briefing')
    expect(app.windows()).toHaveLength(1)
    await page.screenshot({ path: info.outputPath('review.png') })
    await button(page, 'Update Hermes').click()
    await expect(dialog.getByRole('status')).toContainText('Updating Hermes')
    await expect(dialog).toContainText('Installing Hermes')
    await page.screenshot({ path: info.outputPath('updating.png') })
    await expect.poll(() => app.windows().length, { timeout: 30000 }).toBe(2)
    await expect(dialog).toBeHidden()
    const steps = await app.evaluate(
      () => (globalThis as typeof globalThis & { updateSteps: string[] }).updateSteps,
    )
    expect(steps.filter((step) => step.startsWith('POST'))).toEqual(['POST /api/hermes/update'])
  } finally {
    closeStudio(studio)
  }
})

test('Sign Out removes this window’s gateway and returns to the next one', async ({ hq }, info) => {
  test.setTimeout(120000)
  await settingsGateway(
    hq,
    async () => {},
    async (remote) => {
      const dialog = await gateways(remote)
      await dialog.getByRole('button', { name: 'Sign Out', exact: true }).click()
      const ask = remote.getByRole('dialog', { name: 'Sign out of Studio?' })
      await expect(ask).toContainText('Its drafts on this ')
      await expect(ask).toContainText('Your bots and chats stay on Studio.')
      await expect(button(remote, 'Cancel')).toBeFocused()
      await remote.screenshot({ path: info.outputPath('sign-out.png') })
      await button(remote, 'Cancel').click()
      await expect(dialog.getByRole('button', { name: 'Sign Out', exact: true })).toBeFocused()
      await dialog.getByRole('button', { name: 'Sign Out', exact: true }).click()
      const closed = remote.waitForEvent('close')
      await ask.getByRole('button', { name: 'Sign Out', exact: true }).click()
      await closed
      await expect.poll(() => hq.app.windows().length).toBe(1)
      await expect
        .poll(() => hq.page.evaluate(async () => (await window.hq.call('gatewayList', undefined)).gateways))
        .toEqual([])
      // The next Nous sign-in asks who you are.
      // Its saved data is still being deleted when it leaves the list.
      await expect
        .poll(
          async () =>
            (await hq.page.evaluate((address) => window.hq.call('gatewayProbe', { address }), base)).separate,
        )
        .toBe(true)
    },
  )
})

test('an unencrypted OpenClaw gateway on a private network connects only after a warning', async ({
  hq: { page },
}, info) => {
  await jasper(page)
  await gateways(page)
  await button(page, 'Connect to OpenClaw').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Gateway address').fill('ws://print-shop.home.arpa:18789')
  await dialog.getByLabel('Gateway name (optional)').fill('Print shop')
  await dialog.getByLabel('Gateway token').fill('fictional-token')
  await button(page, 'Connect').click()
  const warning = page.getByRole('dialog', { name: 'Connect Without Encryption?' })
  await expect(warning).toContainText('"Print shop" (ws://print-shop.home.arpa:18789)')
  await expect(warning).toContainText('Only continue on a network you trust.')
  await expect(button(page, 'Cancel')).toBeFocused()
  await page.screenshot({ path: info.outputPath('warning.png') })
  await button(page, 'Cancel').click()
  await expect(dialog.getByLabel('Gateway token')).toHaveValue('fictional-token')
  await expect(
    page.evaluate(() =>
      window.hq.call('openClawAdd', {
        address: 'ws://print-shop.home.arpa:18789',
        name: 'Print shop',
        method: 'token',
        secret: 'fictional-token',
      }),
    ),
  ).rejects.toThrow('Confirm the unencrypted connection')
  await button(page, 'Connect').click()
  await button(page, 'Connect Anyway').click()
  // Nothing answers at this name. The attempt itself was allowed.
  await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 30000 })
  await expect(dialog.getByRole('alert')).not.toContainText('Confirm the unencrypted')
})
