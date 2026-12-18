import type { ElectronApplication } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test.use({ withAgent: true, visualReferences: true })

async function installSavedAccount(app: ElectronApplication, studio: Fixture) {
  await installStudio(app, studio)
  // Begin after the intentionally cancelled first sign-in in the remote-login fixture.
  await app.evaluate(() => {
    Object.assign(globalThis, { studioAttempts: 1 })
  })
}

test('Settings search follows the Bot, moves between fields and leaves chat in place', async ({
  hq: { page, resize },
}, info) => {
  await jasper(page)
  await page.locator('#composer').fill('Keep the swatches here')
  await resize(1440, 900)
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  const nav = panel.getByRole('navigation')
  const search = nav.getByRole('combobox', { name: 'Search settings' })
  const selected = nav.getByRole('listbox').getByRole('option', { selected: true })
  const heading = panel.locator('.agent-top h2')
  await expect(panel.getByText('This window')).toBeVisible()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.mouse.move(4, 220)
    await page.screenshot({ path: info.outputPath('general-' + colorScheme + '.png'), scale: 'css' })
  }
  await nav.getByLabel('Hermes profile').selectOption('atlas')
  await search.fill('billing')
  await expect(selected).toContainText('Usage')
  await expect(selected).toContainText('Hermes services · Atlas')
  await search.fill('my profile')
  await search.press('Enter')
  await expect(panel.locator('[data-setting-focus="My profile"]')).toBeFocused()
  await search.fill('time zone')
  await expect(selected).toContainText('Time zone')
  await search.press('Enter')
  await expect(panel.getByLabel('Time zone', { exact: true })).toBeFocused()
  await search.fill('dark mode')
  await search.press('Enter')
  await expect(panel.getByLabel('Theme', { exact: true })).toBeFocused()
  await search.fill('accent')
  await search.press('Enter')
  await expect(panel.getByLabel('Accent color', { exact: true })).toBeFocused()
  await search.fill('model')
  await expect(selected).toHaveCount(1)
  await page.screenshot({ path: info.outputPath('matches.png'), scale: 'css' })
  const first = await selected.textContent()
  await search.press('ArrowDown')
  await expect(selected).not.toHaveText(first!)
  await search.press('ArrowUp')
  await expect(selected).toHaveText(first!)
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(nav.getByLabel('Hermes profile')).toHaveValue('atlas')
  await search.fill('permissions')
  await search.press('Enter')
  await expect(heading).toHaveText('Tools & permissions')
  await expect(panel.locator('.agent-top')).toContainText('Atlas')
  await resize(520, 500)
  await panel.getByRole('button', { name: 'Settings navigation' }).press('Enter')
  await search.fill('website sign-ins')
  await search.press('Enter')
  await expect(heading).toHaveText('Chat & browser')
  await expect(panel.getByLabel('Keep website sign-ins')).toBeFocused()
  await expect(panel.getByLabel('Keep website sign-ins')).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Keep the swatches here')
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
})

test('adding and switching gateways from Settings preserves each window and draft', async ({
  hq: { app, page, resize },
}, info) => {
  const studio = new Fixture()
  try {
    await installSavedAccount(app, studio)
    await jasper(page)
    const draft = page.locator('#composer')
    await draft.fill('Local draft')
    await resize(520, 500)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
    const add = panel.getByRole('button', { name: 'Add gateway', exact: true })
    await expect(add).toBeInViewport({ ratio: 1 })
    await add.press('Enter')
    const address = page.getByLabel('Gateway address')
    await expect(address).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(add).toBeFocused()
    await add.click()
    await address.fill(base)
    await page.getByLabel('Gateway name (optional)').fill('Studio')
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    const opened = app.waitForEvent('window')
    await page.getByRole('button', { name: 'Sign in with Nous', exact: true }).click()
    const remote = await opened
    await jasper(remote)
    await remote.locator('#composer').fill('Studio draft')
    await remote.getByRole('button', { name: 'Settings', exact: true }).click()
    const remotePanel = remote.getByRole('dialog', { name: 'Settings', exact: true })
    await expect(remotePanel.getByRole('button', { name: /^Local Hermes .*Switch$/ })).toBeInViewport()
    await remotePanel.getByRole('button', { name: /^Local Hermes .*Switch$/ }).press('Enter')
    const other = panel.getByRole('button', { name: /^Studio .*Switch$/ })
    await expect(other).toBeInViewport({ ratio: 1 })
    for (const [width, height] of [
      [520, 500],
      [1440, 900],
    ]) {
      await resize(width, height)
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await page.mouse.move(4, 220)
        await expect(other).toBeInViewport({ ratio: 1 })
        expect(await panel.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
        await page.screenshot({
          path: info.outputPath('switch-' + width + '-' + colorScheme + '.png'),
          scale: 'css',
          caret: 'hide',
        })
      }
    }
    const scan = await new AxeBuilder({ page })
      .include('.settings-dialog')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .setLegacyMode()
      .analyze()
    expect(
      scan.violations
        .filter((v) => ['critical', 'serious'].includes(v.impact || ''))
        .map((v) => [v.id, v.nodes.map((n) => n.target), v.nodes[0].failureSummary]),
    ).toEqual([])
    await other.click()
    await expect.poll(() => app.windows().length).toBe(2)
    const local = await page.evaluate(() => window.hq.call('gatewayList', undefined))
    const studioWindow = await remote.evaluate(() => window.hq.call('gatewayList', undefined))
    expect(local.active).toBe('')
    expect(studioWindow.active).toBe(local.gateways[0].id)
    await remote.keyboard.press('Escape')
    await expect(remote.locator('#composer')).toHaveValue('Studio draft')
    await expect(draft).toHaveValue('Local draft')
    const finder = panel.getByRole('combobox', { name: 'Search settings' })
    await finder.fill('Studio')
    await expect(panel.getByRole('listbox').getByRole('option', { selected: true })).toContainText(
      'Switch to Studio',
    )
    await finder.press('Enter')
    await expect(finder).toHaveValue('')
    await expect(remote.locator('#composer')).toHaveValue('Studio draft')
    await panel.getByRole('button', { name: 'Manage gateways' }).click()
    const directory = page.getByRole('dialog', { name: 'Gateways', exact: true })
    await expect(directory.getByRole('button', { name: /^Studio .*Switch$/ })).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: info.outputPath('management.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(panel).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(draft).toHaveValue('Local draft')
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test.describe('Combined Mac tabs', () => {
  test.use({ withMacServices: true })

  test('a request from another gateway protects a pending change in the destination window', async ({
    hq: { app, page, resize },
  }) => {
    test.skip(process.platform !== 'darwin', 'Combined tabs are a Mac feature')
    const studio = new Fixture()
    try {
      await installSavedAccount(app, studio)
      await jasper(page)
      await resize(1440, 900)
      await page.locator('#composer').fill('Keep this local')
      const opened = app.waitForEvent('window')
      await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
      const remote = await opened
      await jasper(remote)
      await remote.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
      await panel.getByRole('button', { name: 'Device Access' }).click()
      await panel.getByRole('button', { name: 'Contacts', exact: true }).click()
      const permission = panel.getByRole('switch', { name: 'Email addresses' })
      await permission.press('Space')
      await expect(permission).toBeChecked()
      await remote.evaluate(() => window.hq.call('gatewayUse', { id: '', profile: 'atlas' }))
      await expect(panel.getByRole('alertdialog', { name: 'Unsaved changes' })).toBeVisible()
      await panel.getByRole('button', { name: 'Keep editing' }).click()
      await expect(permission).toBeChecked()
      await expect(page.locator('#composer')).toHaveValue('Keep this local')
      await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
    } finally {
      for (const socket of studio.gateway.clients) socket.terminate()
      studio.gateway.close()
    }
  })
})
