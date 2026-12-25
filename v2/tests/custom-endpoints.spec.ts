import { expect, test, jasper, Fixture } from './support/fixture'
import { base, installStudio } from './support/studio'

type Demo = typeof globalThis & {
  studioAttempts: number
  changes: string[]
  rotate: () => void
  upgrade: () => void
}

test('Mac custom provider reviews protect the saved key, current default and selected Bot', async ({
  hq: { page, app },
}) => {
  test.setTimeout(110000)
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate(({}, base) => {
      const mock = globalThis as Demo
      mock.studioAttempts = 1
      mock.changes = []
      const saved = {
        id: 'study',
        name: 'Study',
        base_url: 'https://studio.example/v1',
        api_mode: '',
        model: 'writer',
        has_api_key: true,
        can_clear_current_key: false,
        api_key_preview: 'fixture-secret',
        is_current: false,
        source: 'providers',
      }
      mock.rotate = () => {
        saved.api_key_preview = 'rotated'
      }
      mock.upgrade = () => {
        saved.can_clear_current_key = true
      }
      let rows = [saved]
      const next = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        const root = '/api/providers/custom-endpoints'
        if (url.origin === base && url.pathname === '/api/env')
          return Response.json({
            OPENROUTER_API_KEY: { is_set: false, category: 'provider', is_password: true },
          })
        if (url.origin !== base || !url.pathname.startsWith(root)) return next(input, init)
        if (
          new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access' ||
          url.searchParams.get('profile') !== 'jasper'
        )
          return new Response(null, { status: 403 })
        const path = url.pathname.slice(root.length)
        if (init?.method === 'POST' && path === '/study/activate') {
          saved.is_current = true
          mock.changes.push('default')
        } else if (init?.method === 'DELETE' && path === '/study') {
          rows = []
          mock.changes.push('delete')
        } else if (init?.method === 'POST' && !path) {
          const body = JSON.parse(String(init.body))
          if (body.id !== 'study' || body.base_url !== saved.base_url)
            return new Response(null, { status: 400 })
          saved.model = body.model
          if ('api_key' in body) {
            if (body.api_key !== '' || body.clear_current_key !== true)
              return new Response(null, { status: 400 })
            saved.has_api_key = false
            mock.changes.push('clear')
          } else mock.changes.push('keep')
        } else if (path || (init?.method && init.method !== 'GET')) return new Response(null, { status: 400 })
        return Response.json({
          ok: true,
          endpoints: rows,
          current: saved.is_current ? { provider: 'study', model: saved.model } : {},
        })
      }
    }, base)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const changes = () => app.evaluate(() => (globalThis as Demo).changes)
    const button = (name: string) => remote.getByRole('button', { name, exact: true })
    const dialog = (name: string) => remote.getByRole('dialog', { name, exact: true })
    const study = remote.getByRole('button', { name: /Study.*studio\.example/ })
    const shot = async (name: string) => {
      await expect
        .poll(() => remote.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1)
      await remote.screenshot({ path: 'test-results/provider-' + name + '.png', scale: 'css' })
    }
    await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await button('Settings').click()
    await button('Models & providers').click()
    await button('Custom endpoints').click()
    await expect(study).toBeVisible()
    await expect(remote.locator('body')).not.toContainText('fixture-secret')
    await study.click()
    const model = remote.getByLabel('Model ID', { exact: true })
    // A new address never inherits the saved key.
    const address = remote.getByLabel('Base URL', { exact: true })
    const ready = button('Review endpoint')
    await address.fill('https://moved.example/v1')
    await expect(remote.getByText(/saved key belongs to the old address/)).toBeVisible()
    await expect(ready).toBeDisabled()
    await remote.getByLabel(/^API key/).fill('fixture-new-key')
    await expect(ready).toBeEnabled()
    await address.fill('http://workshop.lan:8080/v1')
    await expect(remote.getByLabel(/^API key/)).toHaveValue('')
    await remote.getByLabel(/^API key/).fill('fixture-new-key')
    await expect(ready).toBeDisabled()
    await expect(button('Discover models')).toBeDisabled()
    await shot('unencrypted-light')
    await remote.getByRole('switch', { name: 'Connect without encryption' }).click()
    await expect(ready).toBeEnabled()
    await expect(button('Discover models')).toBeEnabled()
    await address.fill('https://studio.example/v1')
    await expect(remote.getByRole('switch', { name: 'Connect without encryption' })).toHaveCount(0)
    await model.fill('writer-2')
    await expect(button('Remove provider')).toHaveCount(0)
    await button('Review endpoint').click()
    await expect(dialog('Review endpoint')).toContainText('Keep the existing key')
    await expect(button('Back to editing')).toBeFocused()
    await remote.keyboard.press('Escape')
    await expect(dialog('Review endpoint')).toBeHidden()
    await expect(model).toHaveValue('writer-2')
    expect(await changes()).toEqual([])
    await button('Review endpoint').click()
    await button('Save endpoint').click()
    await expect(study).toContainText('writer-2')
    await study.click()
    await button('Make default').click()
    const activate = dialog('Change default provider')
    await expect(activate).toContainText('@jasper')
    await shot('default-light')
    await activate.getByRole('button', { name: 'Make default' }).click()
    await expect(study).toContainText('Default')
    await study.click()
    await expect(remote.getByText(/Choose another default before removing/)).toBeVisible()
    await expect(button('Remove saved key')).toHaveCount(0)
    await button('Cancel').click()
    await app.evaluate(() => (globalThis as Demo).upgrade())
    await remote.keyboard.press('Escape')
    await expect(dialog('Settings')).toBeHidden()
    const shell = await app.browserWindow(remote)
    try {
      await shell.evaluate((win) => win.setSize(520, 500))
    } finally {
      await shell.dispose()
    }
    await remote.waitForFunction(() => innerWidth === 520 && innerHeight === 500)
    await remote.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await button('Search').click()
    const search = dialog('Search').getByRole('combobox')
    await search.fill('Custom endpoints')
    await search.press('Enter')
    await study.click()
    await expect(button('Make default')).toHaveCount(0)
    await button('Remove saved key').click()
    await expect(remote.getByLabel(/API key · Removed/)).toBeDisabled()
    await button('Keep saved key').click()
    await button('Remove saved key').click()
    await button('Review endpoint').click()
    await expect(dialog('Review endpoint')).toContainText(
      'Remove the saved key from this endpoint and the current model',
    )
    await shot('clear-dark')
    await button('Save endpoint').click()
    await study.click()
    await expect(button('Remove saved key')).toHaveCount(0)
    await button('Remove provider').click()
    const review = dialog('Remove provider')
    await expect(review).toContainText('clears the Bot’s current provider')
    await expect(review).not.toContainText('saved key')
    await review.getByRole('button', { name: 'Cancel' }).click()
    expect(await changes()).toEqual(['keep', 'default', 'clear'])
    await button('Remove provider').click()
    await app.evaluate(() => (globalThis as Demo).rotate())
    await review.getByRole('button', { name: 'Remove provider' }).click()
    await expect(review.getByRole('alert')).toContainText('changed')
    await review.getByRole('button', { name: 'Cancel' }).click()
    await button('Cancel').click()
    await study.click()
    await button('Remove provider').click()
    await shot('delete-dark')
    await review.getByRole('button', { name: 'Remove provider' }).click()
    await expect(study).toHaveCount(0)
    await button('Add Provider…').click()
    await expect(remote.getByText('Very fast open models')).toBeVisible()
    await shot('add-provider-dark')
    // Hermes has its own key for OpenRouter, so that row leads there.
    await remote.getByRole('button', { name: /^Ollama/ }).click()
    await expect(remote.getByLabel('Endpoint name', { exact: true })).toHaveValue('Ollama')
    await expect(remote.getByLabel('Base URL', { exact: true })).toHaveValue('http://127.0.0.1:11434/v1')
    await expect(remote.getByRole('switch', { name: 'Connect without encryption' })).toHaveCount(0)
    await button('Cancel').click()
    await button('Add Provider…').click()
    await remote.getByRole('button', { name: /^OpenRouter/ }).click()
    await expect(remote.getByRole('heading', { name: 'OPENROUTER_API_KEY' })).toBeVisible()
    expect(await changes()).toEqual(['keep', 'default', 'clear', 'delete'])
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
