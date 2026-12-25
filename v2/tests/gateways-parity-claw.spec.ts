import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
import { services } from './support/services'

test('OpenClaw’s Gateway page measures the round trip once or live', async ({ hq }, info) => {
  test.setTimeout(60000)
  const studio = await gateway(false)
  studio.methods['last-heartbeat'] = () => ({})
  try {
    const page = await openStudio(hq, studio)
    const { open } = toolbox(page)
    await open('Gateway status')
    const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
    await panel.getByLabel('OpenClaw section').selectOption('status')
    const row = panel
      .locator('.row')
      .filter({ has: page.getByRole('switch', { name: 'Live latency monitoring' }) })
    await expect(row).toContainText('Check once or turn on Live')
    await row.getByRole('button', { name: 'Ping once' }).click()
    await expect(row).toContainText('1/100 samples')
    await expect(panel.locator('.claw-ping')).toContainText('p95')
    await row.getByRole('switch', { name: 'Live latency monitoring' }).click()
    await expect(row).toContainText('3/100 samples', { timeout: 10000 })
    await row.getByRole('switch', { name: 'Live latency monitoring' }).click()
    await row.scrollIntoViewIfNeeded()
    expect(
      await panel.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2)
    await page.screenshot({ path: info.outputPath('ping.png') })
  } finally {
    studio.close()
  }
})

test('OpenClaw’s Gateway page shows what each provider still allows, and Check asks the channels once', async ({
  hq,
}, info) => {
  test.setTimeout(60000)
  const studio = await gateway(false)
  studio.methods['last-heartbeat'] = () => ({})
  studio.methods['system.info'] = () => ({ machineName: 'Studio', platform: 'linux' })
  let cold = true
  studio.methods['usage.status'] = () => {
    if (cold) {
      cold = false
      return { providers: [], refreshing: true }
    }
    return {
      providers: [
        {
          provider: 'press',
          displayName: 'Press',
          plan: 'Readers',
          windows: [{ label: 'This week', usedPercent: 18, resetAt: Date.now() + 86400000 }],
        },
        { provider: 'paper', displayName: 'Paper', windows: [], error: 'private detail' },
      ],
    }
  }
  try {
    const page = await openStudio(hq, studio)
    await toolbox(page).open('Gateway status')
    const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
    await panel.getByLabel('OpenClaw section').selectOption('status')
    const usage = panel.locator('.section').filter({ hasText: 'Provider usage windows' }).last()
    await expect(usage).toContainText('Press · Readers', { timeout: 10000 })
    await expect(usage.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '82% left')
    await expect(usage).toContainText('The provider could not update these limits.')
    await expect(panel).not.toContainText('private detail')
    const probes = () => studio.calls.filter((c) => c.method === 'health' && c.params.probe === true).length
    expect(probes()).toBe(0)
    const asked = () => studio.calls.filter((c) => c.method === 'usage.status').length
    // The sidebar asks again on its own clock while the gateway is still reading. Let that finish first.
    let reads = -1
    await expect
      .poll(
        () => {
          const settled = asked() === reads
          reads = asked()
          return settled
        },
        { intervals: [2500] },
      )
      .toBe(true)
    await panel.getByRole('button', { name: 'Check', exact: true }).click()
    await expect.poll(probes).toBe(1)
    await expect(panel.getByText('Healthy', { exact: true })).toBeVisible()
    // The page's own summary and the provider list each read the limits again.
    await expect.poll(asked).toBeGreaterThan(reads)
    await usage.scrollIntoViewIfNeeded()
    expect(
      await panel.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2)
    await page.screenshot({ path: info.outputPath('windows.png') })
  } finally {
    studio.close()
  }
})

test('Show Task Progress hides the OpenClaw checklist, and the desktop look draws its lines behind chats', async ({
  hq,
}, info) => {
  test.setTimeout(60000)
  const studio = await gateway(false)
  studio.methods['progressCard.get'] = ({ sessionKey }) => ({
    sessionKey,
    card: { revision: 1, steps: [{ step: 'Mix the ink', status: 'in_progress' }] },
  })
  try {
    const page = await openStudio(hq, studio)
    const { open } = toolbox(page)
    await expect(page.locator('.activity-pill')).toBeVisible()
    await open('Show Task Progress')
    const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
    const progress = panel.getByRole('switch', { name: 'Show Task Progress' })
    await expect(progress).toBeChecked()
    const links = panel.getByRole('combobox', { name: 'Open links in' })
    await expect(links.locator('option')).toContainText(['Default browser', ...(process.platform === 'darwin' ? ['Safari'] : []), 'Beside chat'])
    await progress.click()
    await expect(progress).not.toBeChecked()
    await page.keyboard.press('Escape')
    await expect(page.locator('.activity-pill')).toHaveCount(0)

    const root = page.locator('html')
    await expect(root).not.toHaveAttribute('data-chat-background', 'lines')
    await open('Appearance')
    await panel.getByRole('switch', { name: 'Desktop look' }).click()
    await expect(root).toHaveAttribute('data-chat-background', 'lines')
    const lines = panel.getByRole('radio', { name: 'Contour Lines' })
    await expect(lines).toBeChecked()
    await lines.locator('..').scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('lines.png') })
    const chat = panel.getByRole('radiogroup', { name: 'Chat background' })
    await chat.getByText('Dots', { exact: true }).click()
    await expect(root).toHaveAttribute('data-chat-background', 'dots')
    await chat.getByText('Contour Lines', { exact: true }).click()
    await expect(root).toHaveAttribute('data-chat-background', 'lines')
  } finally {
    studio.close()
  }
})

test.describe('Subagents', () => {
  test.use({ withAgent: true })
  test('Subagent routing offers its missing plugin, reviews it and notices the new modes', async ({
    hq: { page, server, resize },
  }, info) => {
    let installed = false
    const posts: string[] = []
    services(server, ({ path, method }) => {
      if (method !== 'GET') posts.push(path)
      if (path === '/api/delegation/routing')
        return {
          configured: 'default',
          backends: [{ name: 'default' }],
          profiles: ['jasper'],
          model_map: { options: [] },
          profile_routes: { profiles: [] },
        }
      if (path === '/api/config') return { delegation: {} }
      return 404
    })
    const answer = server.answer.bind(server)
    server.answer = (profile, method, params) => {
      if (method === 'plugins.list' && installed)
        return {
          plugins: [
            { name: 'advanced-delegation', key: 'advanced-delegation', version: '1.0.0', enabled: true },
          ],
        }
      return answer(profile, method, params)
    }
    await jasper(page)
    await resize(520, 500)
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Subagent routing')
    await search.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
    const row = panel.locator('.setup-plugin')
    await expect(row).toContainText('Not Installed')
    await expect(row.getByRole('button', { name: 'Install…' })).toBeEnabled()
    await page.screenshot({ path: info.outputPath('delegation.png') })
    expect(posts).toEqual([])
    installed = true
    await panel.getByRole('button', { name: 'Reload model settings' }).click()
    await expect(row).toContainText('Waiting for a restart')
    await expect(panel.getByRole('button', { name: 'Check Again' })).toBeEnabled()
  })

  test('Turning on Advanced Delegation shows why Hermes refused', async ({
    hq: { page, server, resize },
  }) => {
    services(server, ({ path }) =>
      path === '/api/delegation/routing'
        ? {
            configured: 'default',
            backends: [{ name: 'default' }],
            profiles: ['jasper'],
            model_map: { options: [] },
            profile_routes: { profiles: [] },
          }
        : path === '/api/config'
          ? { delegation: {} }
          : 404,
    )
    const plugin = {
      name: 'advanced-delegation',
      key: 'advanced-delegation',
      version: '1.0.0',
      description: 'Model and profile routes',
      source: 'user',
      status: 'not enabled',
    }
    const answer = server.answer.bind(server)
    server.answer = (profile, method, params) => {
      if (method === 'plugins.manage' && params.action === 'toggle')
        throw Object.assign(
          new Error(
            "Cannot enable plugin 'advanced-delegation' while it is running profile 'wren' elsewhere.",
          ),
          { code: 5026 },
        )
      if (method === 'plugins.list' || method === 'plugins.manage') return { plugins: [plugin] }
      return answer(profile, method, params)
    }
    await jasper(page)
    await resize(520, 500)
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Subagent routing')
    await search.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
    await panel.locator('.setup-plugin').getByRole('button', { name: 'Turn On' }).click()
    await expect(panel.getByRole('alert')).toContainText("running profile 'wren' elsewhere")
    await expect(panel).not.toContainText('Turned on Advanced Delegation')
  })
})
