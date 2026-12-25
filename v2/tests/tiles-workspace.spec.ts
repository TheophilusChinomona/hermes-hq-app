import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { allowSyncedTiles, expect, jasper, test } from './support/fixture'

const syncKey = 'hermes-hq-sync.pins'
async function openTiles(page: Page) {
  await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tiles', exact: true })
    .click()
  return page.locator('.tiles-workspace')
}

test('shared HQ tiles render static dashboards on request and keep their Bot, source and layout', async ({
  hq: { app, page, server, dir, resize },
}) => {
  const definitions = [
    [
      'jasper',
      'Studio calendar',
      '2 meetings',
      '10:00   Design review',
      '11:30   Site visit',
      'medium',
      'blue',
    ],
    ['atlas', 'Release status', '8 of 10', 'Ready for review', '2 checks remaining', 'small', 'green'],
    ['scout', 'Train times', '08:40', 'Northbound', 'Platform 2', 'small', 'orange'],
    ['jasper', 'Finishes', '4 samples', 'Brass and copper', 'Bring on Friday', 'small', 'orange'],
    ['atlas', 'Weekly goals', '75%', '3 goals completed', '1 in progress', 'small', 'blue'],
    ['jasper', 'Delivery window', '1–4 PM', 'Studio entrance', 'Friday · 2 parcels', 'medium', 'green'],
  ]
  const pins = await Promise.all(
    definitions.map(async ([profile, title, metric, line, detail, size, tint], i) => {
      const value = join(dir, 'tile-' + i + '.html')
      await writeFile(
        value,
        '<!DOCTYPE html><head><title>' +
          title +
          '</title><style>' +
          'body{color-scheme:light dark;color:CanvasText;background:linear-gradient(152deg,color-mix(in srgb,' +
          tint +
          ' 11%,Canvas),Canvas);box-sizing:border-box;height:100vh;display:flex;flex-direction:column;gap:5vh;font:7vh system-ui;padding:8vh}' +
          'strong{font-size:15vh;letter-spacing:-.05em}small{margin-top:auto}header{font-size:6vh;font-weight:600;text-transform:uppercase;letter-spacing:.06em}</style></head>' +
          '<body><header>' +
          title +
          '</header><strong>' +
          metric +
          '</strong><span>' +
          line +
          '</span><small>' +
          detail +
          '</small>' +
          '<script>document.body.textContent="Tile script ran"</script><img style="display:none" src="https://example.invalid/beacon" onerror="alert(1)"></body>',
      )
      return {
        profile,
        title,
        size,
        value,
        id: profile + '\u001f' + value,
        label: 'tile-' + i + '.html',
        kind: 'file',
        pinnedAt: 1,
        sessionId: profile + '-main',
        sessionTitle: 'Bot Chat',
        version: 2,
      }
    }),
  )
  const meta = server.profiles[0].ui_meta
  meta[syncKey] = {
    v: 1,
    at: 42,
    by: 'Fixture',
    data: {
      pins,
      pages: [
        { id: 'main', name: 'Main' },
        { id: 'other', name: 'Planning' },
      ],
    },
  }
  const requests: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('example.invalid')) requests.push(req.url())
  })
  await allowSyncedTiles(app, pins.map((pin) => pin.value))
  await jasper(page)
  await page.locator('#composer').fill('Keep this draft.')
  await resize(1440, 900)
  const tiles = await openTiles(page)
  await expect(tiles.locator('.dashboard-tile')).toHaveCount(6)
  await expect(tiles.locator('iframe')).toHaveCount(0)
  const issues = await new AxeBuilder({ page })
    .include('.tiles-workspace')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(issues.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))).toEqual([])
  await tiles.getByRole('button', { name: 'Show previews' }).press('Enter')
  const frame = tiles.frameLocator('iframe[title="Studio calendar"]')
  await expect(frame.locator('strong')).toHaveText('2 meetings')
  await expect(frame.locator('script,img[src]')).toHaveCount(0)
  for (const [w, h] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(w, h)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(tiles.getByRole('button', { name: 'Add Tile' })).toBeInViewport()
      const row = await tiles.locator('.tiles-pages').evaluate((rail) =>
        Array.from(rail.querySelectorAll('button'), (button) => {
          const rect = button.getBoundingClientRect()
          return rect.y + rect.height / 2
        }),
      )
      expect(row).toHaveLength(4)
      expect(Math.max(...row) - Math.min(...row)).toBeLessThanOrEqual(1)
      await expect(frame.locator('strong')).toBeVisible()
      if (w === 1440) await expect(tiles.locator('iframe')).toHaveCount(6)
      expect(await tiles.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await page.mouse.move(4, 4)
      await page.screenshot({ path: 'test-results/tiles-' + w + '-' + colorScheme + '.png', scale: 'css' })
    }
  }
  await tiles.getByRole('button', { name: 'Open Studio calendar' }).click()
  const preview = page.getByRole('dialog', { name: 'Studio calendar' })
  await expect(preview.frameLocator('iframe').locator('strong')).toHaveText('2 meetings')
  await writeFile(pins[0].value, '<strong>3 meetings</strong>')
  await preview.getByRole('button', { name: 'Refresh preview' }).click()
  await expect(preview.frameLocator('iframe').locator('strong')).toHaveText('3 meetings')
  await page.keyboard.press('Escape')
  await expect(preview).toHaveCount(0)
  await tiles.getByRole('button', { name: 'Options for Studio calendar' }).click()
  await page.getByRole('menuitem', { name: 'Edit tile' }).click()
  await page.getByLabel('Name (optional)').fill('Calendar')
  await page.getByLabel('Tile size').selectOption('large')
  await page.getByLabel('Tile page', { exact: true }).selectOption('other')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(tiles.locator('.dashboard-tile')).toHaveCount(1)
  await expect(tiles.locator('.dashboard-tile')).toHaveAttribute('data-size', 'large')
  const updated = server.profiles[0].ui_meta[syncKey].data
  expect(updated.pins[0]).toMatchObject({
    profile: 'jasper',
    size: 'large',
    version: 2,
    title: 'Calendar',
    page: 'other',
  })
  expect(updated.pins.slice(1)).toEqual(pins.slice(1))
  await tiles.getByRole('button', { name: 'Refresh tiles' }).click()
  await expect(tiles.getByRole('button', { name: 'Open Calendar' })).toBeVisible()
  await tiles.getByRole('button', { name: 'Search all tiles' }).click()
  await tiles.getByRole('searchbox').fill('atlas')
  await expect(tiles.locator('.dashboard-tile')).toHaveCount(2)
  await tiles.getByRole('button', { name: 'Clear search' }).click()
  await tiles.getByRole('button', { name: 'Options for Calendar' }).click()
  await page.getByRole('menuitem', { name: 'Show in chat' }).click()
  await expect(page.locator('#composer')).toHaveValue('Keep this draft.')
  expect(requests).toEqual([])
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('Tiles adds shared pages and web links, guards edits and confirms deletion', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const tiles = await openTiles(page)
  await expect(tiles).toContainText('No tiles yet')
  const options = tiles.getByRole('button', { name: 'Page options' })
  await options.press('Enter')
  await page.getByRole('menuitem', { name: 'New page' }).press('Enter')
  await page.getByLabel('Page name').fill('Projects')
  await page.getByRole('button', { name: 'Create page' }).click()
  await expect(tiles.getByRole('button', { name: 'Projects' })).toHaveAttribute('aria-pressed', 'true')
  await tiles.getByRole('button', { name: 'Add Tile' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Files' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Web link' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Atlas', exact: true }).click()
  const url = page.getByLabel('Web address')
  const add = page.getByRole('button', { name: 'Add to Tiles' })
  await url.fill('javascript:alert(1)')
  await expect(add).toBeDisabled()
  await url.fill('https://example.org/status')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(url).toHaveValue('https://example.org/status')
  await page.getByLabel('Name (optional)').fill('Build status')
  await add.click()
  await expect(tiles).toContainText('Build status')
  const pins = () => server.profiles[0].ui_meta[syncKey].data.pins
  expect(pins()[0]).toMatchObject({
    kind: 'link',
    id: 'atlas\u001fhttps://example.org/status',
    profile: 'atlas',
  })
  await tiles.getByRole('button', { name: 'Page options' }).click()
  await page.getByRole('menuitem', { name: 'Remove page' }).click()
  await page.getByRole('button', { name: 'Remove page' }).click()
  await expect(tiles.getByRole('button', { name: 'Main' })).toHaveAttribute('aria-pressed', 'true')
  await tiles.getByRole('button', { name: 'Options for Build status' }).click()
  await page.getByRole('menuitem', { name: 'Remove tile' }).click()
  expect(pins()).toHaveLength(1)
  await page.getByRole('button', { name: 'Remove tile' }).click()
  await expect(tiles).toContainText('No tiles yet')
  expect(pins()).toHaveLength(0)
})

test('Tiles can pin a chat file and prepare a separate Bot request for review', async ({
  hq: { page, server, dir },
}) => {
  const path = join(dir, 'friday-review.html')
  await writeFile(path, '<strong>Friday at ten</strong>')
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = '[Agenda](' + path + ')'
  await jasper(page)
  const tiles = await openTiles(page)
  await tiles.getByRole('button', { name: 'Add Tile' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Files' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'From chat' }).click()
  await page.getByRole('searchbox', { name: 'Find a file or link' }).fill('friday')
  await page.getByRole('group', { name: 'Shared in chat' }).getByRole('button', { name: /^friday-review\.html/ }).click()
  await page.getByRole('button', { name: 'Add to Tiles' }).click()
  await expect(tiles.getByRole('button', { name: 'Open Friday Review' })).toBeVisible()
  const draft = tiles.getByRole('textbox', { name: 'Describe a new tile' })
  await draft.fill('Weekly project milestones')
  await expect(tiles.getByRole('button', { name: 'Open Friday Review' })).toBeVisible()
  await tiles.getByRole('button', { name: 'Search all tiles' }).click()
  await tiles.getByRole('searchbox').press('Escape')
  await expect(draft).toHaveValue('Weekly project milestones')
  await draft.press('Enter')
  await expect(page.getByLabel('What should this tile show?')).toHaveValue('Weekly project milestones')
  await page.getByRole('dialog').getByRole('button', { name: 'Atlas', exact: true }).click()
  await page.getByRole('button', { name: 'Review in chat' }).click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(page.locator('#composer')).toHaveValue(/Weekly project milestones/)
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('pinned Tiles and direct search restore this Mac’s page and only approved Bot files', async ({
  hq: { app, page, server, dir, resize },
}) => {
  await resize(1440, 900)
  const value = join(dir, 'approved.html')
  await writeFile(value, '<strong>Approved file</strong>')
  const pin = {
    profile: 'jasper',
    kind: 'file',
    title: 'Agenda',
    value,
    id: 'jasper\u001f' + value,
    label: 'agenda.html',
    page: 'studio',
    sessionId: 'jasper-main',
    sessionTitle: 'Bot Chat',
    pinnedAt: 1,
  }
  server.profiles[0].ui_meta[syncKey] = {
    v: 1,
    at: 42,
    data: {
      pins: [pin],
      pages: [
        { id: 'main', name: 'Main' },
        { id: 'studio', name: 'Studio' },
      ],
    },
  }
  await allowSyncedTiles(app, [value])
  await jasper(page)
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'More' }).click()
  await rail.getByRole('button', { name: 'Pin Tiles', exact: true }).click()
  await page.keyboard.press('Escape')
  const shortcut = page.locator('.place-bar').getByRole('button', { name: 'Tiles', exact: true })
  await shortcut.click()
  const tiles = page.locator('.tiles-workspace')
  await tiles.getByRole('button', { name: 'Studio', exact: true }).click()
  await tiles.getByRole('button', { name: 'Show previews' }).click()
  const frame = tiles.frameLocator('iframe')
  await expect(frame.locator('strong')).toHaveText('Approved file')
  await page.reload()
  await expect(page.locator('.bot-entry').first()).toBeVisible()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Tiles')
  await search.press('Enter')
  await expect(tiles.getByRole('button', { name: 'Studio', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(frame.locator('strong')).toHaveText('Approved file')
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  // Reusing an approved tile ID on a different path must not regrant a preview.
  pin.value = join(dir, 'not-approved.html')
  await writeFile(pin.value, '<strong>Different file</strong>')
  await shortcut.click()
  await expect(tiles.getByRole('button', { name: 'Show previews' })).toBeVisible()
  await expect(tiles.locator('iframe')).toHaveCount(0)
})

test('tile actions stay inert until reviewed and linked schedules can pause a page', async ({
  hq: { app, page, server, dir },
}) => {
  const value = join(dir, 'review.html')
  await writeFile(
    value,
    '<button data-hermes-send="Summarize the studio calendar">Plan my day</button><script>alert(1)</script>',
  )
  const pin = {
    id: 'calendar',
    title: 'Team calendar',
    value,
    profile: 'jasper',
    kind: 'file',
    label: 'review.html',
    sessionId: 'jasper-main',
    sessionTitle: 'Bot Chat',
    pinnedAt: 1,
  }
  server.profiles[0].ui_meta[syncKey] = {
    v: 1,
    at: 22,
    data: { pins: [pin], pages: [{ id: 'main', name: 'Main' }] },
  }
  await allowSyncedTiles(app, [value])
  await jasper(page)
  const tiles = await openTiles(page)
  await tiles.getByRole('button', { name: 'Options for Team calendar' }).click()
  await page.getByRole('menuitem', { name: 'Schedule updates' }).click()
  await page.getByLabel('Existing job').selectOption('studio-0')
  await page.getByRole('button', { name: 'Link job' }).click()
  await tiles.getByRole('button', { name: 'Page options' }).click()
  await page.getByRole('menuitem', { name: 'Page updates' }).click()
  await page.getByRole('button', { name: /Pause page/ }).click()
  await page.getByRole('button', { name: 'Pause updates' }).click()
  await expect.poll(() => server.jobs.get('jasper')![0].enabled).toBe(false)
  await page.getByRole('button', { name: /Resume page/ }).click()
  await page.getByRole('button', { name: 'Resume updates' }).click()
  await expect.poll(() => server.jobs.get('jasper')![0].enabled).toBe(true)
  await expect(page.getByRole('button', { name: /Pause page/ })).toBeEnabled()
  await page.keyboard.press('Escape')
  await tiles.getByRole('button', { name: 'Open Team calendar' }).click()
  const dialog = page.getByRole('dialog', { name: 'Team calendar' })
  await expect(dialog.frameLocator('iframe').getByRole('button')).toBeDisabled()
  await dialog.getByRole('button', { name: 'Plan my day' }).click()
  await expect(page.locator('#composer')).toHaveValue('Summarize the studio calendar')
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('tile ideas prioritize the selected Bot, expand by keyboard and stage only the chosen suggestion',async({
  hq:{page,server,resize},
},info)=>{
  const atlas=server.profiles.find(b=>b.name==='atlas')!
  atlas.ui_meta['hermes-bots'].description='Finance and sales'
  await page.reload()
  await jasper(page)
  const composer=page.locator('#composer')
  await composer.fill('Keep the original tile discussion')
  const tiles=await openTiles(page)
  await tiles.getByRole('button',{name:'Add Tile'}).click()
  const dialog=page.getByRole('dialog')
  const ideas=dialog.getByRole('group',{name:'Tile ideas'})
  const people=dialog.getByRole('group',{name:'Tile Bot'})
  await people.getByRole('button',{name:'Atlas',exact:true}).press('Enter')
  const choices=ideas.getByRole('button')
  await expect(choices).toHaveCount(7)
  await expect(choices.first()).toContainText('Revenue this week')
  await expect(choices.first()).toContainText('Fit')
  await resize(520,500)
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await ideas.getByRole('button',{name:'More Ideas'}).press('Enter')
  await expect(choices.nth(6)).toBeFocused()
  await expect(ideas.getByRole('button',{name:'More Ideas'})).toHaveCount(0)
  expect(await choices.count()).toBeGreaterThan(7)
  const chosen=await choices.nth(6).evaluate(button=>button.textContent!.replace(/Fit$/,'').trim())
  await page.screenshot({path:info.outputPath('tile-ideas-compact.png'),scale:'css'})
  await choices.nth(6).press('Enter')
  const prompt=dialog.getByLabel('What should this tile show?')
  await expect(prompt).toBeFocused()
  await expect(prompt).toHaveValue(chosen!)
  await prompt.fill('')
  await ideas.getByRole('button',{name:/Revenue this week/}).press('Enter')
  await dialog.getByRole('button',{name:'Review in chat'}).press('Enter')
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(composer).toHaveValue(/Revenue this week, with a chart by day/)
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
  await resize(1140,820)
  await jasper(page)
  await expect(composer).toHaveValue('Keep the original tile discussion')
})

test('long page lists scroll independently of Tiles view and page actions', async ({
  hq: { page, server, resize },
}) => {
  const pages = [
    { id: 'main', name: 'Main' },
    ...Array.from({ length: 10 }, (_, i) => ({ id: 'page-' + i, name: 'Studio project ' + i })),
  ]
  server.profiles[0].ui_meta[syncKey] = { v: 1, at: 42, by: 'Fixture', data: { pins: [], pages } }
  await jasper(page)
  await resize(520, 500)
  const tiles = await openTiles(page)
  const grid = tiles.getByRole('button', { name: 'Tiles view, Grid' })
  const options = tiles.getByRole('button', { name: 'Page options' })
  await expect(options).toBeInViewport({ ratio: 1 })
  const initial = await grid.boundingBox()
  const last = tiles.getByRole('button', { name: 'Studio project 9' })
  await last.press('Enter')
  await expect(last).toHaveAttribute('aria-pressed', 'true')
  await expect(last).toBeInViewport({ ratio: 1 })
  await expect(options).toBeInViewport({ ratio: 1 })
  expect(await grid.boundingBox()).toEqual(initial)
  await options.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'New page' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(options).toBeFocused()
})
