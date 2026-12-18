import { destinations } from '../src/workspace'
import { clawPlaces, clawSections } from '../src/shared/clawSections'
import { nativeGroups } from '../src/shared/native'
import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import type { Page } from '@playwright/test'

// Keep this inventory independent of the renderer. Moving a page, losing one or
// adding a second home should require a placement decision in the same PR.
const settings = {
  'This Mac': [
    'General',
    'Appearance',
    'Chat & browser',
    'Typing & shortcuts',
    'Notifications',
    'Voice & microphone',
    ...(process.platform === 'darwin' ? ['Device Access'] : []),
    'Backup & recovery',
    'About HQ Bot',
  ],
  Bot: [
    'Profile & instructions',
    'Model & reasoning',
    'Tools & permissions',
    'Check-ins',
    'Tile Model',
    'Memory settings',
    'Advanced settings',
  ],
  'Hermes services': [
    'Models & providers',
    'Apps & extensions',
    'Channels & pairing',
    'Vault & keys',
    'Usage',
    'System & setup',
  ],
}

test.use({ withAgent: true, visualReferences: true })

async function checkMarketplace(page: Page, entries: [string, string, string][], bot: string) {
  const bar = page.locator('.place-bar')
  const more = bar.getByRole('button', { name: 'More', exact: true })
  const menu = page.getByRole('group', { name: 'More destinations' })
  const draft = page.locator('#composer')
  await draft.fill('Review the shortlist')
  for (const [name, query, section] of entries) {
    const checkPage = async () => {
      if (section) await expect(page.getByLabel('OpenClaw section')).toHaveValue(section)
      else {
        const dialog = page.getByRole('dialog', { name, exact: true })
        if (name === 'Skills & Plugins')
          await expect(dialog.getByLabel('Install to Bot')).toHaveValue('jasper')
        else {
          await expect(dialog.locator('.row-body > span')).toHaveText(['Built-in Connectors', 'Composio'])
          await expect(dialog.getByText('Nous Research · Built into Hermes')).toBeVisible()
          await expect(dialog.getByLabel('Composio API key')).toHaveCount(0)
        }
      }
      await page.keyboard.press('Escape')
      await expect(draft).toHaveValue('Review the shortlist')
      await expect(page.locator('.chat-title')).toContainText(bot)
    }
    await more.click()
    await expect(menu.getByRole('region', { name: 'Updates available' })).toHaveCount(0)
    const catalogs = menu.getByRole('region', { name: 'Marketplace' })
    await expect(catalogs.locator('.place-option > button:first-child')).toHaveText(entries.map(([title]) => title))
    await expect(menu.locator('.place-option').first()).toContainText(entries[0][0])
    const open = catalogs.getByRole('button', { name, exact: true })
    await expect(open).toHaveCount(1)
    await expect(open).toBeInViewport({ ratio: 1 })
    await open.click()
    await checkPage()

    await more.click()
    await catalogs.getByRole('button', { name: 'Pin ' + name, exact: true }).click()
    await page.keyboard.press('Escape')
    await bar.getByRole('button', { name, exact: true }).click()
    await checkPage()

    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await input.fill('Marketplace')
    await expect(
      page
        .locator('#result-list .result strong')
        .filter({ hasText: /^(Connect Apps|Skills & Plugins|Skills|Plugins)$/ }),
    ).toHaveText(entries.map(([title]) => title))
    await input.fill(name)
    await expect(page.getByRole('option').first()).toContainText(name)
    await input.fill(query)
    await expect(page.getByRole('option').first()).toContainText(name)
    await input.press('Enter')
    await checkPage()
  }
}

test.describe('Marketplace', () => {
  test.use({ withWorkspace: true })
  test('Hermes opens Connect Apps and Skills & Plugins in this window through More, pins and search', async ({
    hq: { page, app, resize },
  }) => {
    await app.evaluate(() => {
      const next = globalThis.fetch
      globalThis.fetch = async (input, init) =>
        new URL(input instanceof Request ? input.url : input).hostname === 'hermes-agent.nousresearch.com'
          ? Response.json([])
          : next(input, init)
    })
    await jasper(page)
    await resize(520, 500)
    await checkMarketplace(
      page,
      [
        ['Connect Apps', 'Apps & Integrations', ''],
        ['Skills & Plugins', 'Nous Research', ''],
      ],
      'Jasper',
    )
  })

  test('Connect Apps keeps both providers in this Bot and returns to the chooser', async ({
    hq: { page, app, resize },
  }, info) => {
    await jasper(page)
    await resize(520, 500)
    const bar = page.locator('.place-bar')
    const chat = page.locator('#composer')
    await chat.fill('Review the shortlist')
    const dialog = (name: string) => page.getByRole('dialog', { name, exact: true })
    const chooser = dialog('Connect Apps')
    const builtIn = dialog('Built-in Connectors')
    const composio = dialog('Composio')
    const windows = app.windows().length
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await bar.getByRole('button', { name: 'More', exact: true }).press('Enter')
      const menu = page.locator('#workspace-more')
      const first = menu.getByRole('button', { name: 'Connect Apps', exact: true })
      await expect(first).toBeFocused()
      await expect(menu.getByRole('button', { name: 'Composio', exact: true })).toHaveCount(0)
      await menu.screenshot({ path: info.outputPath('mac-more-' + colorScheme + '.png'), scale: 'css' })
      await first.press('Enter')
      const native = chooser.getByRole('button', { name: /^Built-in Connectors/ })
      await expect(native).toBeVisible()
      await chooser.screenshot({ path: info.outputPath('mac-choose-' + colorScheme + '.png'), scale: 'css' })
      await page.keyboard.press('Tab')
      await expect(native).toBeFocused()
      await native.press('Enter')
      const search = builtIn.getByLabel('Search connectors')
      await expect(builtIn.locator('[data-app="gmail"]')).toBeVisible()
      await expect(builtIn).toContainText('Jasper (@jasper)')
      await expect(builtIn).not.toContainText(/HQ Workspace|Skills/)
      await builtIn.screenshot({ path: info.outputPath('mac-native-' + colorScheme + '.png'), scale: 'css' })
      await search.fill('GitHub')
      await expect(builtIn.locator('[data-app]')).toHaveCount(1)
      await builtIn.locator('[data-app="github"]').click()
      await builtIn.getByRole('button', { name: 'Back to apps', exact: true }).click()
      await expect(search).toHaveValue('GitHub')
      await builtIn.getByRole('button', { name: 'Back to Connect Apps' }).click()
      await chooser.getByRole('button', { name: /^Composio/ }).click()
      await expect(composio.locator('.app-name')).toHaveCount(8)
      await composio.screenshot({ path: info.outputPath('mac-composio-' + colorScheme + '.png'), scale: 'css' })
      await composio.getByRole('button', { name: 'Back to Connect Apps' }).click()
      await expect(chooser).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(chat).toHaveValue('Review the shortlist')
    }

    for (const [query, name] of [['Nous Research connectors', 'Built-in Connectors'], ['Composio', 'Composio']]) {
      await page.getByRole('button', { name: 'Search', exact: true }).click()
      const input = dialog('Search').getByRole('combobox')
      await input.fill(query)
      await expect(page.getByRole('option').first()).toContainText(name)
      await input.press('Enter')
      await expect(dialog(name)).toBeVisible()
      await page.keyboard.press('Escape')
      await bar.getByRole('button', { name: 'More', exact: true }).click()
      await page.locator('#workspace-more').getByRole('button', { name: 'Edit pins' }).click()
      const edit = dialog('Edit pins')
      await edit.getByLabel('Add destination').selectOption({ label: name })
      await edit.getByRole('button', { name: 'Done' }).click()
      await bar.getByRole('button', { name, exact: true }).click()
      await expect(dialog(name)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(chat).toHaveValue('Review the shortlist')
    }
    expect(app.windows()).toHaveLength(windows)
  })

  test('OpenClaw uses this gateway’s Skills and Plugins without opening Hermes or a companion', async ({
    hq,
  }, info) => {
    const studio = await gateway(false)
    try {
      Object.assign(studio.methods, {
        'skills.search': () => ({ results: [] }),
        'skills.status': () => ({ skills: [] }),
        'plugins.list': () => ({ plugins: [] }),
        'plugins.catalog.browse': () => ({ items: [] }),
      })
      const page = await openStudio(hq, studio)
      await checkMarketplace(
        page,
        [
          ['Skills', 'ClawHub', 'skillManager'],
          ['Plugins', 'Plugins', 'pluginManager'],
        ],
        'Nova',
      )
      await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
      await expect(page.locator('#workspace-more')).not.toContainText(/Nous Research|Composio/)
      await page.screenshot({ path: info.outputPath('openclaw-more.png'), scale: 'css' })
      expect(studio.calls.some(({ method }) => /install|chat.send|connectors\./.test(method))).toBe(false)
      expect(hq.app.windows()).toHaveLength(2)
    } finally {
      studio.close()
    }
  })

  test('OpenClaw separates skill discovery from an installed-only plugin list', async ({ hq }) => {
    const studio = await gateway(false)
    try {
      Object.assign(studio.methods, {
        'skills.search': () => ({ results: [] }),
        'plugins.list': () => ({
          plugins: [
            { id: 'paper', name: 'Paper', installed: true },
            { id: 'ink', name: 'Ink', installed: false },
          ],
        }),
        'plugins.catalog.categories': () => ({ categories: [] }),
      })
      const page = await openStudio(hq, studio)
      await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
      const group = page.getByRole('region', { name: 'Marketplace' })
      await expect(group.getByRole('button', { name: 'Skills', exact: true })).toHaveAccessibleDescription(
        'ClawHub · Discover new capabilities',
      )
      const plugins = group.getByRole('button', { name: 'Plugins', exact: true })
      await expect(plugins).toHaveAccessibleDescription('Installed plugins')
      await plugins.click()
      const dialog = page.getByRole('dialog', { name: 'Settings' })
      await expect(dialog.getByRole('button', { name: 'Paper Disabled', exact: true })).toBeVisible()
      await expect(dialog).not.toContainText(/Ink|Plugin catalog|Browse catalog/)
      expect(studio.calls.some(({ method }) => method.startsWith('plugins.catalog.'))).toBe(false)
    } finally {
      studio.close()
    }
  })
})

for (const [width, height] of [
  [1440, 900],
  [520, 500],
]) {
  const compact = width <= 800
  test(`Settings pages take at most ${compact ? 3 : 2} clicks from chat at ${width}px`, async ({
    hq: { page, resize },
  }) => {
    await jasper(page)
    await resize(width, height)
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: compact ? 'dark' : 'light' })
    const draft = page.locator('#composer')
    await draft.fill('Keep the samples')
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
    const nav = dialog.getByRole('navigation', { name: 'Settings' })
    for (const [group, names] of Object.entries(settings)) {
      for (const name of names) {
        await test.step(`${group} → ${name}`, async () => {
          await page.getByRole('button', { name: 'Settings', exact: true }).click()
          if (compact) await dialog.getByRole('button', { name: 'Settings navigation' }).click()
          if (name === 'General') {
            await expect(nav.getByRole('group').getByRole('button')).toHaveText(Object.values(settings).flat())
            await expect(nav.getByRole('button', { name: /^Gateways · Local Hermes/ })).toBeVisible()
          }
          const item = nav
            .getByRole('group', { name: group, exact: true })
            .getByRole('button', { name, exact: true })
          await item.click()
          await expect(dialog.locator('.agent-top h2')).toHaveText(name)
          await expect(dialog.locator('.agent-top h2')).toBeInViewport()
          await page.keyboard.press('Escape')
          await expect(dialog).toBeHidden()
          await expect(draft).toHaveValue('Keep the samples')
          await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
        })
      }
    }
  })
}

function workDestination(page: Page, id: string, label: string, width: number) {
  if (id === 'skills') return page.locator('.apps-dialog')
  // On wide windows the Sessions list opens beside the chat. Compact
  // windows use the full directory for the same pin, More and search routes.
  const role = id === 'sessions' && width >= 760 ? 'complementary' : 'main'
  return page.getByRole(role, { name: label, exact: true })
}

test('every local work destination opens in two clicks via More and one when pinned', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const more = rail.getByRole('button', { name: 'More', exact: true })
  const menu = page.getByRole('group', { name: 'More destinations' })
  for (const [id, { label }] of Object.entries(destinations)) {
    await test.step(label, async () => {
      const pin = rail.locator('.place-bar').getByRole('button', { name: label, exact: true })
      const target = workDestination(page, id, label, 1440)
      const wasPinned = await pin.isVisible()
      await more.click()
      await menu.getByRole('button', { name: label, exact: true }).click()
      await expect(target).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.locator('#composer')).toBeVisible()

      const toggle = async (action: string) => {
        await more.click()
        await menu.getByRole('button', { name: action + ' ' + label, exact: true }).click()
        await page.keyboard.press('Escape')
      }
      if (!wasPinned) await toggle('Pin')
      await pin.click()
      await expect(target).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(target).toBeHidden()
      if (!wasPinned) await toggle('Unpin')
    })
  }
})

test('group creation stays visible from Bots and opens directly through Search', async ({ hq: {page} }) => {
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Compare the samples')
  for (const route of ['Bots', 'Search']) {
    if (route === 'Bots') {
      await page.getByRole('button', {name: 'Create chat or group'}).click()
      await page.getByRole('menuitem', {name: 'New group chat'}).click()
    } else {
      await page.getByRole('button', {name: 'Search', exact: true}).click()
      const search = page.getByRole('combobox').first()
      await search.fill('New group chat')
      await search.press('Enter')
    }
    await expect(page.getByLabel('Group name')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(draft).toHaveValue('Compare the samples')
    await expect(page.locator('.chat-title')).toContainText('Jasper')
  }
})

async function directSearch(page: Page, label: string, query = label) {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill(query)
  await expect(page.getByRole('option').first().locator('strong')).toHaveText(label)
  await input.press('Enter')
}

for (const [width, height] of [[1440, 900], [520, 500]]) {
  for (const group of ['work', 'settings'] as const) {
    test(`QA05 direct search opens every local ${group} destination at ${width}px without disturbing the chat`, async ({
      hq: { page, resize },
    }) => {
      await jasper(page)
      await resize(width, height)
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: width === 520 ? 'dark' : 'light' })
      const draft = page.locator('#composer')
      await draft.fill('Keep this unsent')
      const entries: [string, string][] = group === 'settings'
        ? Object.values(settings).flat().map(name => ['setting', name])
        : Object.entries(destinations).map(([id, { label }]) => [id, label])
      for (const [id, label] of entries) {
        await test.step(label, async () => {
          await directSearch(page, label)
          if (id === 'setting') {
            const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
            await expect(dialog.locator('.agent-top h2')).toHaveText(label)
            await expect(dialog.locator('.agent-top h2')).toBeInViewport()
          } else {
            const target = workDestination(page, id, label, width)
            await expect(target).toBeVisible()
          }
          await page.keyboard.press('Escape')
          await expect(draft).toBeVisible()
          await expect(draft).toHaveValue('Keep this unsent')
          await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
        })
      }
    })
  }
}

for (const index of [0, 1, 2]) {
  test(`QA05 OpenClaw direct search opens the selected section on this gateway, group ${index + 1}`, async ({ hq }) => {
    const studio = await gateway(false)
    try {
      Object.assign(studio.methods, {
        'cron.list': () => ({ jobs: [] }),
        'projects.list': () => ({ projects: [] }),
        'skills.search': () => ({ results: [] }),
        'skills.status': () => ({ skills: [] }),
        'plugins.list': () => ({ plugins: [] }),
        'plugins.catalog.browse': () => ({ items: [] }),
      })
      const page = await openStudio(hq, studio)
      await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([520, 500])
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: index % 2 ? 'dark' : 'light' })
      const draft = page.locator('#composer')
      await draft.fill('Unsent for Nova')
      for (const [key, name] of Object.entries(clawSections).filter((_, i) => i % 3 === index)) {
        await test.step(name, async () => {
          const label = key === 'skillManager' ? 'Skills' : key === 'pluginManager' ? 'Plugins' : name
          await directSearch(page, label, 'OpenClaw ' + name)
          await expect(page.getByLabel('OpenClaw section')).toHaveValue(key)
          await page.keyboard.press('Escape')
          await expect(draft).toBeVisible()
          await expect(draft).toHaveValue('Unsent for Nova')
          await expect(page.locator('.chat-title')).toContainText('Nova')
        })
      }
      expect(studio.calls.filter(({ method }) => /\.(?:send|install|update|delete|write|set)$/.test(method))).toEqual([])
    } finally {
      studio.close()
    }
  })
}

for (const { group, entries } of nativeGroups.filter(({ group }) => group.startsWith('OpenClaw · '))) {
  test(`QA05 ${group} pins open the same account from chat by name and after a restart`, async ({ hq }) => {
    const studio = await gateway(false)
    try {
      Object.assign(studio.methods, {
        'skills.search': () => ({ results: [] }),
        'skills.status': () => ({ skills: [] }),
        'plugins.list': () => ({ plugins: [] }),
        'plugins.catalog.browse': () => ({ items: [] }),
      })
      const page = await openStudio(hq, studio)
      const remote = await hq.app.browserWindow(page)
      try {
        await remote.evaluate(win => win.setSize(1440, 900))
      } finally {
        await remote.dispose()
      }
      await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([1440, 900])
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const draft = page.locator('#composer')
      await draft.fill('For Nova only')
      const bar = page.locator('.place-bar')
      const more = bar.getByRole('button', { name: 'More', exact: true })
      const menu = page.getByRole('group', { name: 'More destinations' })
      await more.click()
      await menu.getByRole('button', { name: 'Edit pins', exact: true }).click()
      const editor = page.getByRole('dialog', { name: 'Edit pins' })
      for (const { id } of entries) await editor.getByLabel('Add destination').selectOption(id)
      await editor.getByRole('button', { name: 'Done' }).click()
      await page.reload()
      await expect(draft).toHaveValue('For Nova only')
      for (const { id, title } of entries) {
        await test.step(title, async () => {
          const key = clawPlaces[id]!
          const check = async () => {
            await expect(page.getByLabel('OpenClaw section')).toHaveValue(key)
            await page.keyboard.press('Escape')
            await expect(draft).toBeVisible()
            await expect(draft).toHaveValue('For Nova only')
            await expect(page.locator('.chat-title')).toContainText('Nova')
          }
          if (group === 'OpenClaw · Work' || ['skillManager', 'pluginManager'].includes(key)) {
            await more.click()
            const region = group === 'OpenClaw · Work' ? 'Workspace' : 'Marketplace'
            await menu.getByRole('region', { name: region, exact: true })
              .getByRole('button', { name: title, exact: true }).click()
            await check()
          }
          await bar.getByRole('button', { name: title, exact: true }).click()
          await check()
          // The read-only Agent files view and the full editor share a name.
          // Both results must remain available for that label.
          const label = ['skillManager', 'pluginManager'].includes(key) ? title : clawSections[key]
          if (key === 'agentFiles') {
            await page.getByRole('button', { name: 'Search', exact: true }).click()
            await page.getByRole('dialog', { name: 'Search' }).getByRole('combobox').fill(title)
            await page.getByRole('option').filter({ hasText: label }).click()
          } else await directSearch(page, label, title)
          await check()
        })
      }
    } finally {
      studio.close()
    }
  })
}
