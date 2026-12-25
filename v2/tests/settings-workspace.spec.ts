import { here } from './support/platform'
import { test, expect, jasper } from './support/fixture'
import { settingsButton, settingsGateway } from './support/settings-gateway'

test.use({ withAgent: true, visualReferences: true })

test('one Settings window separates Mac preferences, Bot changes and account usage', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await page.locator('#composer').fill('Keep the samples side by side')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  const nav = dialog.getByRole('navigation', { name: 'Settings' })
  const group = (name: string) => nav.getByRole('group', { name, exact: true })
  const open = async (section: string, name: string) => {
    const item = group(section).getByRole('button', { name, exact: true })
    await item.click()
    await expect(item).toHaveAttribute('aria-current', 'page')
    await expect(dialog.locator('.agent-top h2')).toHaveText(name)
    await expect(page.getByRole('dialog')).toHaveCount(1)
  }
  const capture = async (name: string) => {
    await page.mouse.move(4, 220)
    await page.screenshot({
      path: 'test-results/settings-' + name + '.png',
      scale: 'css',
      animations: 'disabled',
    })
  }
  await expect(nav.getByLabel('Hermes profile')).toHaveValue('jasper')
  await expect(dialog.locator('.agent-top')).toContainText(here('This Mac'))
  await expect(dialog.getByRole('button', { name: /^Gateways/ })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^HQ Workspace settings/ })).toHaveCount(0)
  await open(here('This Mac'), 'Appearance')
  await expect(dialog.getByText('Show suggestions')).toHaveCount(0)
  await capture('appearance')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await open('Bot', 'Tools & permissions')
  await expect(dialog.getByRole('switch', { name: 'Use files' })).toBeChecked()
  await expect(dialog.locator('.agent-top')).toContainText('Jasper')
  await capture('tools')
  await open('Hermes services', 'Usage')
  await expect(dialog.getByText('Jasper · Current chat')).toBeVisible()
  await nav.getByLabel('Hermes profile').selectOption('atlas')
  await expect(dialog.getByText('Provider usage · Atlas')).toBeVisible()
  await expect(dialog.getByText(/Current chat/)).toHaveCount(0)
  await open(here('This Mac'), 'Voice & microphone')
  await expect(dialog.getByText('Speaking voice for Atlas')).toBeVisible()
  await open('Bot', 'Tools & permissions')
  await expect(dialog.locator('.agent-top')).toContainText('Atlas')
  await resize(520, 500)
  await dialog.getByRole('button', { name: 'Settings navigation' }).click()
  await expect(nav.getByRole('button', { name: 'Tools & permissions' })).toBeFocused()
  await capture('compact')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
  await expect(page.locator('#composer')).toHaveValue('Keep the samples side by side')
})

test('About can copy version details on a remote gateway without granting clipboard reads', async ({ hq }) => {
  await settingsGateway(
    hq,
    async () => {},
    async (page) => {
      const draft = page.locator('#composer')
      await draft.fill('Keep this draft')
      await settingsButton(page, 'Settings').click()
      await settingsButton(page, 'Settings navigation').click()
      await settingsButton(page, 'About HQ Bot').click()

      // Exercise Electron's permission policy before intercepting the OS clipboard write.
      const permissions = await page.evaluate(async () => {
        const state = async (name: string, source = navigator) =>
          (await source.permissions.query({ name: name as PermissionName })).state
        const frame = document.body.appendChild(document.createElement('iframe'))
        const embedded = await state('clipboard-write', frame.contentWindow!.navigator)
        frame.remove()
        return { write: await state('clipboard-write'), read: await state('clipboard-read'), embedded }
      })
      expect(permissions).toEqual({ write: 'granted', read: 'denied', embedded: 'denied' })
      const expected = await page.evaluate(async () => {
        navigator.clipboard.writeText = async (text) => {
          document.body.dataset.copied = text
        }
        const { version, platform, system } = await window.hq.call('host', undefined)
        return `HQ Bot ${version} · Hermes remote · online · ${platform} ${system}`
      })
      await settingsButton(page, 'Copy version details').press('Enter')
      await expect(page.locator('.toast')).toHaveText('Copied to clipboard')
      await expect(page.locator('body')).toHaveAttribute('data-copied', expected)
      await page.keyboard.press('Escape')
      await expect(draft).toHaveValue('Keep this draft')
    },
  )
})

test('billing search opens Usage and only shows plan details supplied by the provider', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  let report: Record<string, unknown> = { available: true }
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) =>
    method === 'usage.bars' ? report : answer(profile, method, params)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill('billing')
  await input.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  await expect(dialog.locator('.agent-top h2')).toHaveText('Usage')
  await expect(dialog.getByText('No plan or allowance reported by this provider.')).toBeVisible()
  await expect(dialog.getByText(/^(Plan|Active|Renews|Status)$/)).toHaveCount(0)
  report = { available: true, plan_name: 'Studio', status: 'Paused', topup_remaining_display: '$4' }
  await dialog.getByRole('button', { name: 'Refresh usage' }).click()
  await expect(dialog.getByText('Paused', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Studio', { exact: true }).first()).toBeVisible()
  await expect(dialog.getByText('$4 remaining')).toBeVisible()
  await expect(dialog.getByText('Renews')).toHaveCount(0)
  await page.screenshot({ path: 'test-results/settings-usage.png', scale: 'css' })
})

test('OpenRouter shows uncapped credits in the rail and Usage settings for the selected session', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  let amount = '$12.34'
  server.answer = (profile, method, params) => {
    if (profile !== 'jasper') return answer(profile, method, params)
    if (method === 'session.resume') {
      const base = answer(profile, method, params) as { info: Record<string, unknown> }
      return { ...base, info: { ...base.info, provider: 'openrouter' } }
    }
    if (method === 'model.options') return {
      provider: 'openrouter',
      providers: [{ slug: 'openrouter', name: 'OpenRouter', models: ['studio'], authenticated: true }],
    }
    if (method === 'session.account_usage') return {
      nous_route: false,
      lines: ['Provider: openrouter', 'Credits balance: ' + amount, 'API key usage: $7.66 total • $0.20 today'],
    }
    return answer(profile, method, params)
  }
  await jasper(page)
  const meter = page.locator('.limit-stack').getByRole('button', { name: /OpenRouter/ })
  await expect(meter).toHaveAccessibleName(/OpenRouter.*\$12\.34/)
  await expect(meter.locator('circle.limit-arc')).toHaveCount(0)
  await meter.click()
  const panel = page.locator('.limit-providers')
  await expect(panel).toContainText('$12.34 credits left')
  await expect(panel).toContainText('$7.66 spent on this key • $0.20 today')
  const reads = () => server.calls.filter((call) => call.method === 'session.account_usage')
  expect(reads().map((call) => [call.profile, call.params.session_id])).toEqual([['jasper', 'jasper-main']])
  amount = '$0.00'
  await page.getByRole('button', { name: 'Refresh usage limits' }).click()
  await expect(panel).toContainText('$0.00 credits left')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('OpenRouter')
  await search.press('Enter')
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await expect(settings.getByText('$0.00 credits left')).toBeVisible()
  await expect(settings.getByText(/spent on this key/)).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(meter).toHaveCount(0)
  expect(reads().every((call) => call.profile === 'jasper')).toBe(true)
})

test('Usage settings displays allowances from non-Nous providers when reported by the catalog', async ({
  hq: { page, server },
}) => {
  // Install the catalog before the first read. A key without limits no
  // longer schedules a second read that could pick up a late fixture.
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method === 'usage.bars') return { available: false }
    if (method === 'model.options' && !params.picker_usage) {
      return {
        provider: 'openai-codex',
        providers: [
          {
            slug: 'openai-codex',
            name: 'OpenAI Codex',
            authenticated: true,
            models: ['gpt-6'],
            usage: { windows: [{ label: 'Weekly', used_percent: 38 }] },
          },
        ],
      }
    }
    return answer(profile, method, params)
  }
  await jasper(page)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill('billing')
  await input.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  await expect(dialog.getByText('OpenAI Codex')).toBeVisible()
  await expect(dialog.getByText('62% left')).toBeVisible()
  await expect(dialog.getByText('No plan or allowance reported by this provider.')).toHaveCount(0)
})

test('Nous billing follows the selected Bot, distinguishes a free plan and shows masked account details', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  const answer = server.answer.bind(server)
  let free = false
  server.answer = (profile, method, params) =>
    method === 'billing.state'
      ? free
        ? { free_tier_account: true, free_tier_model: 'Willow' }
        : {
            logged_in: true,
            org_name: 'Bot Studio',
            balance_display: '$17.50',
            card: { brand: 'Visa', last4: '4321' },
            usage: {
              available: true,
              plan_name: 'Plus',
              renews_display: 'September',
              topup_bar: { remaining_display: '$18', total_display: '$20', fill_fraction: 0.9 },
            },
          }
      : answer(profile, method, params)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill('invoices')
  await input.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await expect(panel.getByText('Visa •••• 4321')).toBeVisible()
  await expect(panel.getByText('Plus · Renews September')).toBeVisible()
  await expect(panel.getByRole('progressbar', { name: 'Top-up remaining' })).toHaveJSProperty('value', 0.9)
  expect(server.calls.find((row) => row.method === 'billing.state')?.profile).toBe('jasper')
  for (const [width, height] of [[1440, 900], [520, 500]]) {
    await resize(width, height)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const detail = panel.getByText('$18 of $20 left', { exact: true })
      await expect(detail).toBeVisible()
      const lines = await detail.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return range.getClientRects().length
      })
      expect(lines, `Top-up detail at ${width}px in ${colorScheme} mode`).toBe(1)
    }
  }
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  free = true
  await panel.getByRole('button', { name: 'Refresh billing' }).press('Enter')
  await expect(panel.getByText('Free tier · Willow')).toBeVisible()
  await expect(panel.getByText('$17.50')).toHaveCount(0)
})
