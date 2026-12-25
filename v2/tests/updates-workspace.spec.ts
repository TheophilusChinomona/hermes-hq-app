import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'

test.use({ withAgent: true, visualReferences: true })

test('More puts available updates first and keeps the draft when review closes', async ({
  hq: { app, page, server, resize },
}, info) => {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method === 'plugins.manage' && params.action === 'list' && profile === 'atlas') {
      return {
        plugins: [
          {
            name: 'calendar',
            key: 'calendar',
            version: '1.0',
            source: 'user',
            status: 'enabled',
            update_available: true,
            catalog_version: '2.0',
            catalog_sha: 'a'.repeat(40),
          },
        ],
      }
    }
    return answer(profile, method, params)
  }
  await app.evaluate(() => {
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.pathname === '/api/hermes/update/check' && !url.searchParams.has('force'))
        return Response.json({
          update_available: true,
          can_apply: true,
          current_version: '1.0',
          source_version: '2.0',
        })
      if (url.pathname === '/api/hermes/update/receipt') return Response.json({})
      return next(input, init)
    }
  })
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep this update draft')
  const bar = page.locator('.workspace-rail')
  const more = bar.getByRole('button', { name: 'More', exact: true })
  const menu = page.locator('#workspace-more')
  const updates = menu.getByRole('region', { name: 'Updates available' })
  const phase = (phase: 'downloading' | 'ready' | undefined) =>
    app.evaluate(({ BrowserWindow }, phase) => {
      BrowserWindow.getAllWindows()[0].webContents.send('hq:event', { kind: 'appUpdate', phase })
    }, phase)
  await expect(bar.getByRole('button', { name: 'Settings', exact: true })).toHaveAttribute(
    'data-updates',
    '1',
  )
  await phase('downloading')
  await more.press('Enter')
  await expect(updates.getByRole('status')).toHaveText('Downloading HQ update…')
  await expect(updates.getByText('Restart to update HQ…')).toHaveCount(0)
  await phase('ready')
  const restart = updates.getByRole('button', { name: 'Restart to update HQ…' })
  const hermes = updates.getByRole('button', { name: 'Update Hermes' })
  const atlas = updates.getByRole('button', { name: 'Plugin updates · Atlas, 1 available', exact: true })
  await expect(menu.locator('.place-option').first()).toContainText('Restart to update HQ…')
  await expect(updates.locator('button > span')).toHaveText([
    'Restart to update HQ…',
    'Update Hermes',
    'Plugin updates · Atlas',
  ])
  await expect(atlas.locator('small')).toHaveText('1')
  await expect(atlas).toHaveAttribute('title', 'calendar')
  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(updates).toBeInViewport({ ratio: 1 })
      expect(await menu.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
      await menu.screenshot({
        path: info.outputPath('updates-' + colorScheme + '-' + width + '.png'),
        scale: 'css',
      })
    }
  }
  await page.keyboard.press('Home')
  await expect(restart).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(hermes).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Hermes · 1.0 · Update available · 2.0')).toBeVisible()
  await page.keyboard.press('Escape')
  await phase(undefined)
  await more.click()
  await expect(restart).toHaveCount(0)
  await atlas.press('Enter')
  await expect(page.getByText('Plugins · @atlas')).toBeVisible()
  const dialog = page.locator('dialog.agent-dialog[open]')
  const cdp = await page.context().newCDPSession(page)
  try {
    for (const scheme of ['light', 'dark']) {
      const backdrop = async (transparency: string) => {
        await cdp.send('Emulation.setEmulatedMedia', {
          features: [
            { name: 'prefers-color-scheme', value: scheme },
            { name: 'prefers-reduced-motion', value: 'reduce' },
            { name: 'prefers-reduced-transparency', value: transparency },
          ],
        })
        await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
        return dialog.evaluate((el) => {
          const style = getComputedStyle(el, '::backdrop')
          const alpha = style.backgroundColor.match(/^rgba\(0, 0, 0, ([\d.]+)\)$/)
          return { filter: style.backdropFilter, alpha: Number(alpha?.[1]) }
        })
      }
      const normal = await backdrop('no-preference')
      expect(normal.filter).toContain('blur(')
      expect(normal.alpha).toBeGreaterThan(0)
      await expect(dialog).toHaveCSS('filter', 'none')
      const reduced = await backdrop('reduce')
      expect(reduced.filter).toBe('none')
      expect(reduced.alpha).toBeGreaterThan(normal.alpha)
    }
  } finally {
    await cdp.detach()
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await expect(draft).toHaveValue('Keep this update draft')
  expect(server.calls.some((c) => c.method === 'plugins.manage' && c.params.action === 'update')).toBe(false)
})

test('OpenClaw notices use the current management grant and exclude uninstalled suggestions', async ({
  hq,
}) => {
  test.skip(process.platform !== 'darwin')
  const studio = await gateway(false)
  try {
    let available = true
    studio.methods['update.status'] = () => (available ? { updateAvailable: { latestVersion: '2.0' } } : {})
    const names = ['Calendar', 'Experimental Workspace Integration', 'Mail', 'Search', 'Tasks', 'Weather']
    studio.methods['plugins.list'] = () => ({
      plugins: [
        ...names.map((name) => ({
          id: name.toLowerCase().replaceAll(' ', '-'),
          name,
          installed: true,
          updateAvailable: available,
        })),
        { id: 'notes', name: 'Notes', installed: false, updateAvailable: true },
      ],
    })
    const page = await openStudio(hq, studio, true)
    const more = page.locator('.place-bar').getByRole('button', { name: 'More', exact: true })
    const updates = page.getByRole('region', { name: 'Updates available' })
    await more.click()
    const plugins = updates.getByRole('button', { name: 'Plugin updates, 6 available', exact: true })
    await expect(updates.locator('button > span')).toHaveText(['Update OpenClaw', 'Plugin updates'])
    await expect(plugins.locator('small')).toHaveText('6')
    await expect(plugins).toHaveAttribute('title', names.join(', '))
    await updates.getByText('Update OpenClaw').click()
    await expect(page.getByLabel('OpenClaw section')).toHaveValue('updates')
    await page.keyboard.press('Escape')
    await more.click()
    await plugins.click()
    await expect(page.getByLabel('OpenClaw section')).toHaveValue('pluginManager')
    await page.keyboard.press('Escape')
    const count = () => studio.calls.filter((c) => c.method === 'update.status').length
    const previous = count()
    available = false
    await more.click()
    await expect.poll(count).toBeGreaterThan(previous)
    await expect(updates).toHaveCount(0)
    await expect(page.locator('#workspace-more .place-option').first()).toContainText('Plugins')
    expect(
      studio.calls.some(
        (c) =>
          c.method === 'update.run' ||
          c.method === 'plugins.install' ||
          (c.method === 'update.status' && c.params.refreshCheckout),
      ),
    ).toBe(false)
  } finally {
    studio.close()
  }
})

test('OpenClaw lists what waits for you first in More and counts it on the button', async ({ hq }) => {
  test.skip(process.platform !== 'darwin')
  const studio = await gateway(false)
  try {
    let asked = false
    studio.methods['question.list'] = () => ({
      questions: asked
        ? [{ id: 'q1', status: 'pending', questions: [{ question: 'Which paper stock?' }] }]
        : [],
    })
    studio.methods['channels.status'] = () => ({})
    const page = await openStudio(hq, studio, true)
    const more = page.locator('.place-bar').getByRole('button', { name: 'More', exact: true })
    await expect
      .poll(() => studio.calls.filter((c) => c.method === 'question.list').length, { timeout: 15_000 })
      .toBeGreaterThan(0)
    await expect(more).not.toHaveAttribute('data-updates')
    asked = true
    studio.event('question.requested', { id: 'q1', sessionKey: 'agent:main:other' })
    await expect(more).toHaveAttribute('data-updates', '1')
    await expect(more).toHaveAttribute('data-waiting', 'true')
    await more.click()
    const needs = page.getByRole('region', { name: 'Needs you' })
    await expect(page.locator('#workspace-more section').first()).toContainText('Needs you')
    await needs.getByRole('button', { name: /Question to answer/ }).click()
    await expect(page.getByLabel('OpenClaw section')).toHaveValue('questions')
    await page.keyboard.press('Escape')
    asked = false
    studio.event('question.resolved', { id: 'q1' })
    await expect(more).not.toHaveAttribute('data-updates')
  } finally {
    studio.close()
  }
})
