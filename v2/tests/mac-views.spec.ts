import { test, expect, jasper } from './support/fixture'
import { services } from './support/services'
import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

async function search(page: Page, name: string) {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const field = page.getByRole('combobox')
  await field.fill(name)
  await field.press('Enter')
}

test('Tiles can change layout and hide grid names without changing the shared board or local preview grants', async ({
  hq: { page, server, dir, resize },
}, testInfo) => {
  const pins = await Promise.all(
    ['Calendar', 'Press notes', 'Final review'].map(async (title, i) => {
      const value = join(dir, 'print-' + i + '.txt')
      await writeFile(value, 'Fictional paper sample ' + i)
      return {
        profile: 'jasper',
        title,
        value,
        id: 'jasper\u001f' + value,
        kind: 'file',
        size: i === 2 ? 'medium' : 'small',
        label: title,
        pinnedAt: 1,
        sessionId: 'jasper-main',
        sessionTitle: 'Print chat',
        version: 2,
      }
    }),
  )
  const document = { v: 1, at: 42, by: 'Fixture', data: { pins, pages: [{ id: 'main', name: 'Main' }] } }
  server.profiles[0].ui_meta['hermes-hq-sync.pins'] = document
  await jasper(page)
  await page.locator('#composer').fill('Keep the print brief')
  await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tiles', exact: true })
    .click()
  const tiles = page.locator('.tiles-workspace')
  const view = tiles.getByRole('button', { name: /^Tiles view,/ })
  const changeView = async (name: string) => {
    await view.press('Enter')
    await page.getByRole('menuitemradio', { name }).click()
  }
  const names = page.getByRole('menuitemcheckbox', { name: 'Show tile names' })
  const group = tiles.locator('.tiles-grid')
  await expect(group.locator('.dashboard-tile')).toHaveCount(3)
  await view.press('Enter')
  await names.press('Space')
  await expect(group.getByRole('button', { name: /Open Calendar/ })).toBeVisible()
  await expect(group.locator('.tile-caption > .sr-only')).toHaveCount(3)
  await changeView('Cards')
  await expect(group).toHaveAttribute('data-view', 'cards')
  await expect(group.getByText('Jasper · Print chat', { exact: true }).first()).toBeVisible()
  await tiles.screenshot({ path: testInfo.outputPath('cards.png') })
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  // The view menu dismisses on resize. Let Chromium dispatch the pending
  // resize event before opening it in the compact layout.
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())))
  await changeView('List')
  await expect(tiles.getByRole('button', { name: 'Show previews' })).toHaveCount(0)
  await expect(group.locator('.tile-face')).toHaveCount(0)
  await expect(group.getByRole('button', { name: /Open Final review/ })).toBeVisible()
  expect(await tiles.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('list.png') })
  await tiles.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(group).toHaveAttribute('data-view', 'grid')
  await tiles.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(view).toHaveAccessibleName('Tiles view, List')
  await changeView('Grid')
  await view.press('Enter')
  await expect(names).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
  await expect(view).toBeFocused()
  await expect(group.locator('[data-size=medium]')).toHaveCount(1)
  expect(
    (await new AxeBuilder({ page }).include('.tiles-workspace').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).setLegacyMode().analyze()).violations.filter((v) =>
      ['serious', 'critical'].includes(v.impact || ''),
    ),
  ).toEqual([])
  expect(
    server.calls.filter(
      (c) => c.method === 'profiles.configure' && c.params.ui_meta?.['hermes-hq-sync.pins'],
    ),
  ).toHaveLength(0)
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings')!).tilePreviews || []),
  ).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Keep the print brief')
})

test('Star Map switches between a graph and a list while preserving a selected record, filters and the chat', async ({
  hq: { page, server, resize },
}, testInfo) => {
  const calls = services(server, ({ path, query }) => {
    if (path === '/api/learning/graph')
      return {
        nodes: [
          { id: 'a', label: 'Paper', kind: 'memory', category: 'Reference' },
          { id: 'b', label: 'Print proofs', category: 'Studio' },
          { id: 'c', label: 'Ink', kind: 'memory', category: 'Sample' },
        ],
        edges: [
          { source: 'a', target: 'b' },
          { source: 'b', target: 'c' },
        ],
      }
    if (path === '/api/learning/node')
      return { id: query.get('id'), content: 'Connected sample ' + query.get('id') }
    return 404
  })
  await jasper(page)
  await page.locator('#composer').fill('Keep the map draft')
  await search(page, 'Star Map')
  const panel = page.getByRole('dialog', { name: 'Star Map' })
  await expect(panel).toBeVisible()
  const map = panel.getByRole('group', { name: 'Connected records' })
  const category = map.getByLabel('Zoom to category')
  await category.selectOption('Studio')
  await expect(category).toHaveValue('Studio')
  await map.locator('canvas').press('ArrowRight')
  await map.locator('canvas').press('Home')
  await expect(category).toHaveValue('')
  await map.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await map.getByRole('button', { name: 'Fit all records', exact: true }).click()
  await map.getByRole('button', { name: 'Print proofs' }).press('Enter')
  await expect(panel.getByText('Connected sample b')).toBeVisible()
  await panel.getByLabel('Star Map view').selectOption('list')
  await expect(map).toHaveCount(0)
  await expect(panel.getByText('Connected sample b')).toBeVisible()
  await panel.getByRole('button', { name: /Paper/ }).click()
  await expect(panel.getByText('Connected sample a')).toBeVisible()
  await panel.getByRole('button', { name: 'All records', exact: true }).click()
  await panel.getByLabel('Record type').selectOption('Skill')
  await panel.getByRole('button', { name: /Print proofs/ }).click()
  await resize(520, 500)
  await panel.getByLabel('Star Map view').selectOption('map')
  await expect(map.getByRole('button', { name: 'Ink' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('map.png') })
  await panel.getByRole('button', { name: 'All records', exact: true }).click()
  await expect(panel.getByLabel('Record type')).toHaveValue('Skill')
  await expect(panel.getByRole('button', { name: /Ink/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Keep the map draft')
  expect(calls.filter((c) => c.path.includes('/learning/')).every((c) => c.profile === 'jasper')).toBe(true)
})
test('tool usage order, individual tools and alphabetical fallback stay within the selected Bot', async ({
  hq: { page, server, resize },
}, testInfo) => {
  const original = server.answer.bind(server)
  server.answer = (profile, method, q) => {
    const result = original(profile, method, q)
    if (method === 'profiles.describe' && q.name === 'jasper')
      return {
        ...(result as object),
        toolsets: [
          { name: 'design', label: 'Design', enabled: true },
          { name: 'files', label: 'Files', enabled: true },
        ],
      }
    return result
  }
  let missing = false
  const history = services(server, ({ path }) => {
    if (path === '/api/tools/toolsets')
      return [
        { name: 'design', tools: ['draw'] },
        { key: 'files', tools: ['search_files', 'save_sample'] },
      ]
    if (path === '/api/analytics/usage' && !missing)
      return {
        tools: [
          { tool: 'draw', count: 2 },
          { tool: 'save_sample', count: 8 },
          { tool: 'search_files', count: 5 },
        ],
      }
    return 404
  })
  await jasper(page)
  await search(page, 'Tools & permissions')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  const tools = panel.locator('.section').filter({ hasText: 'Toolsets' }).last()
  const sort = panel.getByLabel('Sort tools', { exact: true })
  await expect(sort).toHaveValue('most')
  const first = tools.locator('.row').first()
  await expect(first).toContainText('Files')
  await first.getByText('13 calls in the past year').click()
  await expect(first).toContainText('save_sample · 8')
  await resize(520, 500)
  await page.screenshot({ path: testInfo.outputPath('tools.png') })
  await sort.selectOption('least')
  await expect(first).toContainText('Design')
  await panel.getByLabel('Search tools').fill('search_files')
  await expect(first).toContainText('Files')
  await panel.getByRole('button',{name:'Close dialog'}).click()
  await resize(1440, 900)
  await search(page, 'Tools & permissions')
  await expect(sort).toHaveValue('least')
  await page.keyboard.press('Escape')
  missing = true
  await search(page, 'Tools & permissions')
  await expect(first).toContainText('Design')
  await expect(sort).toHaveCount(0)
  expect(
    history.filter(
      (r) => r.path === '/api/analytics/usage' && r.profile === 'jasper' && r.query.get('days') === '365',
    ).length,
  ).toBeGreaterThan(1)
})
