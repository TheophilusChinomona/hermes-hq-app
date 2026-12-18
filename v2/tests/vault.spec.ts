import { test, expect, jasper } from './support/fixture'
import { openSettingsResult, settingsGateway, settingsButton } from './support/settings-gateway'
import { base } from './support/studio'
test('review, edit and remove a website login without displaying its password', async ({
  hq: { page, server, resize },
}, info) => {
  const answer = server.answer.bind(server)
  let item: Record<string, unknown> | undefined
  const secret = 'fixture-password-no-output'
  const writes: string[] = []
  server.answer = (profile, method, q) => {
    if (!method.startsWith('vault.')) return answer(profile, method, q)
    if (q.profile !== 'jasper') throw Error('Wrong profile')
    if (method === 'vault.list') return { items: item ? [item] : [] }
    if (method === 'vault.sources')
      return {
        sources: [
          { name: 'local', display_name: 'Hermes vault', enabled: true, unlocked: true, installed: true },
        ],
      }
    writes.push(method)
    if (method === 'vault.add') {
      if (
        q.origin !== 'https://garden.example.test:8443' ||
        (q.secret as { password: string }).password !== secret
      )
        throw Error('Wrong login')
      item = {
        id: 'item',
        backend: 'local',
        kind: 'login',
        label: q.label,
        origin: q.origin,
        identifier_type: 'email',
        identifier: 'demo@garden.example.test',
        password: secret,
      }
      return { id: 'item' }
    }
    if (method === 'vault.update' && item && q.id === 'item' && !q.secret) {
      item.label = q.label
      return { id: 'item' }
    }
    if (method === 'vault.remove' && q.id === 'item') {
      item = undefined
      return { removed: true }
    }
    throw Error('Unexpected method')
  }
  await jasper(page)
  await settingsButton(page, 'Settings').click()
  await settingsButton(page, 'Vault & keys').click()
  await resize(520, 500)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  const click = async (name: string) => dialog.getByRole('button', { name, exact: true }).click()
  await click('New vault item')
  await dialog.getByLabel('Item name').fill('Seed library')
  await dialog.getByLabel('Website', { exact: true }).fill('https://*.test')
  await dialog.getByLabel('Username, email or phone').fill('demo@garden.example.test')
  const password = dialog.getByLabel('Password', { exact: true })
  await expect(password).toHaveAttribute('type', 'password')
  await password.fill(secret)
  await click('Review item')
  await expect(dialog.getByText(/Use the exact HTTPS website/)).toBeVisible()
  await dialog.getByLabel('Website', { exact: true }).fill('https://garden.example.test:8443/')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('vault-login.png') })
  await click('Review item')
  await expect(dialog.getByText('The exact website is https://garden.example.test:8443.')).toBeVisible()
  await expect(dialog).not.toContainText(secret)
  expect(writes).toEqual([])
  await click('Save item')
  const row = dialog.getByRole('button', { name: /Seed library/ })
  await expect(row).toBeVisible()
  await row.click()
  await expect(password).toHaveValue('')
  await dialog.getByLabel('Item name').fill('Studio garden')
  await click('Review item')
  await click('Save item')
  await dialog.getByRole('button', { name: /Studio garden/ }).click()
  await click('Remove item')
  await click('Confirm removal')
  await expect(dialog.getByText(/No vault items/)).toBeVisible()
  expect(writes).toEqual(['vault.add', 'vault.update', 'vault.remove'])
  expect(await page.evaluate(() => document.body.textContent + JSON.stringify(localStorage))).not.toContain(
    secret,
  )
})
test('1Password persistent access is separate from unlocking and private moves default to off', async ({
  hq,
}, info) => {
  await settingsGateway(
    hq,
    async (app, studio) => {
      const answer = studio.answer.bind(studio)
      studio.answer = (profile, method, q) =>
        method === 'vault.sources'
          ? {
              sources: [
                {
                  name: 'onepassword',
                  display_name: '1Password',
                  enabled: true,
                  unlocked: false,
                  needs_unlock: true,
                  installed: true,
                },
              ],
            }
          : answer(profile, method, q)
      await app.evaluate(({ systemPreferences }, base) => {
        systemPreferences.canPromptTouchID = () => true
        let approved = false
        systemPreferences.promptTouchID = async () => {
          approved = true
        }
        const next = globalThis.fetch
        let connected = false
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          const root = '/api/plugins/hermes-hq-push/vault/onepassword'
          if (url.origin !== base || !url.pathname.startsWith(root)) return next(input, init)
          if (url.searchParams.get('profile') !== 'jasper') return new Response(null, { status: 403 })
          if (url.pathname === root)
            return Response.json({
              supported: true,
              connected,
              ours: connected,
              bots: 2,
              vaults: connected ? ['Garden'] : [],
            })
          const job = 'demo'
          if (url.pathname === root + '/allow') return Response.json({ state: 'waiting', job })
          if (init?.method === 'GET')
            return Response.json({
              state: 'choose',
              job,
              account: 'Studio',
              vaults: [
                { id: '1', name: 'Garden', items: 3 },
                { id: '2', name: 'Family', items: 20 },
              ],
              private: { name: 'Private', logins: 5 },
            })
          const body = JSON.parse(String(init?.body))
          if (!approved || body.create || body.move_private || body.vaults.join() !== '1')
            return new Response(null, { status: 422 })
          connected = true
          return Response.json({ job, state: 'done', saved: 2, vaults: [{ id: '1', name: 'Garden' }] })
        }
      }, base)
    },
    async (page) => {
      await openSettingsResult(page, 'Vault')
      await page.getByRole('button', { name: /1Password access/ }).click()
      const click = (name: string) => settingsButton(page, name).click()
      await click('Allow in 1Password')
      await click('Request access')
      const garden = page.getByRole('switch', { name: 'Garden', exact: true })
      await expect(garden).toBeVisible()
      await expect(page.getByRole('switch', { name: 'Move private logins' })).toHaveAttribute(
        'aria-checked',
        'false',
      )
      await garden.press('Space')
      await click('Review access')
      await expect(page.getByText('Family', { exact: true })).toHaveCount(0)
      await page.screenshot({ path: info.outputPath('one-password.png') })
      await click('Grant access')
      await expect(page.getByText(/Read-only access saved for 2 Bots/)).toBeVisible()
      await click('Done')
      await expect(page.getByText(/Garden · 2 Bots/)).toBeVisible()
      expect(
        await page.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThan(2)
    },
  )
})
