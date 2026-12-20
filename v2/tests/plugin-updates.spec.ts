import { expect, test, jasper } from './support/fixture'
test.use({ withAgent: true })

test('plugin notices group by Bot, review exact versions, preserve a partial result and route a restart for review', async ({
  hq: { page, server, resize },
}, info) => {
  const original = server.answer.bind(server)
  let automatic = false
  const applied = new Set<string>()
  server.answer = (profile, method, p) => {
    if (method !== 'plugins.manage') return original(profile, method, p)
    if (p.action === 'auto_update') {
      if (p.enable !== undefined) automatic = p.enable
      return { auto_apply: automatic, check_hours: 12 }
    }
    if (p.action === 'update') {
      if (p.name === 'calendar' && !p.accept_capabilities)
        return {
          ok: false,
          consent_required: true,
          delta_lines: ['Read other calendars'],
          sha: 'd'.repeat(40),
        }
      applied.add(p.name)
      return { ok: true, restart_required: true }
    }
    const names = profile === 'jasper' ? ['calendar', 'mail'] : profile === 'atlas' ? ['calendar'] : []
    return {
      plugins: names.map((name) => ({
        key: name,
        name,
        version: applied.has(name) && profile === 'jasper' ? '2.0' : '1.0',
        source: 'user',
        update_available: !applied.has(name) || profile !== 'jasper',
        catalog_sha: 'd'.repeat(40),
        catalog_version: '2.0',
        installed_sha: 'a'.repeat(40),
        status: 'enabled',
      })),
      check_results:
        p.action === 'check' ? [{ name: 'stamps', update_available: null, reason: 'Offline' }] : undefined,
    }
  }
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft in Jasper')
  const settings = page.getByRole('button', { name: 'Settings', exact: true })
  await expect(settings).toHaveAttribute('data-updates', '2')
  const calls = () => server.calls.filter((c) => c.method === 'plugins.manage')
  expect(calls().every((c) => c.params.action === 'list')).toBe(true)
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  await resize(520, 500)
  await settings.press('Enter')
  await expect(panel.getByRole('button', { name: /Review updates for Atlas/ })).toBeVisible()
  const dismiss = panel.getByRole('button', { name: /Dismiss plugin update badge/ })
  await dismiss.press('Enter')
  await expect(dismiss).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(settings).not.toHaveAttribute('data-updates')
  await expect(draft).toHaveValue('Keep this draft in Jasper')
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await expect(settings).not.toHaveAttribute('data-updates')
  await draft.fill('Keep this draft in Jasper')
  await settings.press('Enter')
  await expect(dismiss).toHaveCount(0)
  await panel.getByRole('button', { name: /Review updates for Jasper/ }).press('Enter')
  await expect(panel.locator('.agent-top h2')).toHaveText('Plugin updates')
  // Opening review fetches the installed list without starting a manual check.
  await expect(button('Check for plugin updates')).toBeEnabled()
  const cog = page.locator('.workspace-rail [aria-label="Settings"]')
  await expect(cog).not.toHaveAttribute('data-updates')
  await button('Check for plugin updates').click()
  await expect(cog).toHaveAttribute('data-updates', '2')
  await expect(panel.getByText('stamps · Offline')).toBeVisible()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(panel.locator('.plugin-manager')).toBeVisible()
    expect(
      await panel.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2)
    await page.screenshot({ path: info.outputPath('plugins-' + colorScheme + '.png') })
  }
  const auto = panel.getByRole('switch', { name: 'Automatic plugin updates' })
  await auto.press('Space')
  expect(automatic).toBe(false)
  await button('Save automatic updates').press('Enter')
  await expect(panel.getByText('Automatic updates enabled.')).toBeVisible()
  await button('Refresh installed plugins').press('Enter')
  await expect(auto).toHaveAttribute('aria-checked', 'true')
  await button('Review all updates').press('Enter')
  await expect(panel.getByText(/calendar 1.0 → 2.0/)).toBeVisible()
  expect(applied.size).toBe(0)
  await button('Update 2 plugins').press('Enter')
  await expect(panel.getByRole('alert')).toContainText('Updated 1 of 2')
  await expect(panel).toContainText('Review the new permissions separately.')
  expect([...applied]).toEqual(['mail'])
  await button('Refresh installed plugins').click()
  await button('Update calendar').click()
  await button('Update calendar').click()
  await expect(panel.getByText('Read other calendars')).toBeVisible()
  expect(applied.has('calendar')).toBe(false)
  await button('Update calendar').press('Enter')
  await expect(panel.getByText('Plugin updated.')).toBeVisible()
  await button('Review gateway restart').press('Enter')
  await expect(panel.getByText('Gateway maintenance', { exact: true }).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Keep this draft in Jasper')
  await expect(settings).toHaveAttribute('data-updates', '1')
  await settings.click()
  await panel.getByRole('button', { name: /Review updates for Atlas/ }).click()
  await expect(panel.getByText('Plugins · @atlas')).toBeVisible()
  await expect(button('Update calendar')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Keep this draft in Jasper')
  expect(
    calls()
      .filter((c) => c.params.action === 'update' || c.params.enable !== undefined)
      .every((c) => c.profile === 'jasper'),
  ).toBe(true)
})

test('an install from Git shows the inspected commit, and removal rejects a stale review', async ({
  hq: { page, server },
}) => {
  let installed = false,
    sha = 'c'.repeat(40)
  const original = server.answer.bind(server)
  server.answer = (profile, method, p) => {
    if (method !== 'plugins.manage' || profile !== 'jasper') return original(profile, method, p)
    if (p.action === 'inspect')
      return {
        ok: true,
        agent: true,
        agent_name: 'ink',
        sha,
        capabilities: { declared: ['drawing'], hash: 'sample' },
      }
    if (p.action === 'install')
      return {
        ok: (installed =
          p.identifier === 'studio/ink' &&
          p.inspected_sha === sha &&
          p.capability_consent?.hash === 'sample'),
      }
    if (p.action === 'remove') {
      installed = false
      return { ok: true }
    }
    return {
      plugins: installed
        ? [{ name: 'ink', key: 'ink', source: 'user', version: '1.0', installed_sha: sha }]
        : [],
    }
  }
  await jasper(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  await button('Apps & extensions').click()
  await panel.getByText('Install and update plugins').click()
  await panel.getByLabel('GitHub repository').fill('https://github.com/studio/ink')
  await button('Review plugin').click()
  await expect(panel).toContainText('Commit ' + sha)
  expect(installed).toBe(false)
  await button('Install ink').click()
  await expect(panel.getByText('Plugin installed.')).toBeVisible()
  expect(installed).toBe(true)
  await button('Done').click()
  await button('Manage installed plugins').click()
  await button('Remove ink').click()
  await expect(panel).toContainText(sha)
  sha = 'd'.repeat(40)
  await button('Remove ink').click()
  await expect(panel.getByRole('alert')).toContainText('plugin changed')
  expect(installed).toBe(true)
  await button('Manage installed plugins').click()
  await button('Remove ink').click()
  await expect(panel).toContainText(sha)
  await button('Remove ink').press('Enter')
  await expect(panel.getByText('Plugin removed.')).toBeVisible()
  expect(installed).toBe(false)
  expect(
    server.calls.filter((c) => c.method === 'plugins.manage' && c.params.action === 'remove'),
  ).toHaveLength(1)
})
