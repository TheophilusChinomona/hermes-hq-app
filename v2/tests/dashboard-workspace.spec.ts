import { AxeBuilder } from '@axe-core/playwright'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { accountAction, allowSyncedTiles, expect, jasper, test } from './support/fixture'
import { localSource } from '../electron/connection'
import { tileWorkKey } from '../electron/tileWork'
const key = 'hermes-hq-sync.pins'
async function open(page: Page) {
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tiles', exact: true })
    .click()
  return page.locator('.tiles-workspace')
}
function html(data: unknown) {
  return (
    '<script id="hq-tile" type="application/json">' +
    JSON.stringify(data) +
    '</script><script>throw Error("never")</script>'
  )
}
const trend = {
  kind: 'trend',
  title: 'Monthly revenue',
  value: '$24,680',
  points: [6, 9, 8, 15, 12, 13, 11, 14, 18, 17, 22, 24],
  tone: 'good',
  change: '↑ 18.2%',
  caption: 'Compared with last month',
}
const goal = { kind: 'progress', title: 'Launch checklist', value: 18, max: 25, shape: 'ring' }
const chart = {
  kind: 'chart',
  title: 'Weekly signups',
  labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  points: [28, 36, 21, 54, 42, 60, 49],
}
test('Add Tile starts with a prompt and keeps the draft while exploring other sources', async ({
  hq: { page, resize },
}) => {
  const tiles = await open(page)
  await resize(520, 500)
  await expect(tiles.getByText('No tiles yet')).toBeVisible()
  const add = tiles.getByRole('button', { name: 'Add Tile' })
  await expect(add).toBeInViewport()
  await expect(tiles.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await add.press('Enter')
    const picker = page.getByRole('dialog', { name: 'Add Tile' })
    const prompt = picker.getByPlaceholder('What should it show?')
    await expect(prompt).toBeFocused()
    for (const name of ['Ask a Bot', 'Live data', 'Files']) {
      await expect(picker.getByRole('button', { name, exact: true })).toBeInViewport()
    }
    await page.screenshot({ path: 'test-results/tiles-add-' + colorScheme + '.png', scale: 'css' })
    await resize(1280, 920)
    const ideas = picker.getByRole('group', { name: 'Tile ideas' })
    await expect(ideas.getByRole('button')).toHaveCount(7)
    const jobs = ideas.getByRole('button', { name: /Jobs that ran/ }).locator('svg')
    await expect(jobs).toHaveAttribute('data-hq-tone', 'orange')
    const jobsColor = await jobs.evaluate((el) => getComputedStyle(el).color)
    await page.screenshot({ path: 'test-results/tiles-add-wide-' + colorScheme + '.png', scale: 'css' })
    await picker.getByRole('button', { name: 'Hermes', exact: true }).press('Space')
    await expect(ideas.getByRole('button').first()).toContainText('Jobs that ran today, and any that failed')
    await expect(ideas.getByRole('button').first()).toContainText('Fit')
    await expect(jobs).toHaveCSS('color', jobsColor)
    const atlas = picker.getByRole('button', { name: 'Atlas', exact: true })
    await atlas.press('Space')
    await ideas.getByRole('button', { name: 'More Ideas' }).press('Enter')
    await expect(ideas.getByRole('button')).toHaveCount(18)
    await expect(ideas.getByRole('button').nth(6)).toBeFocused()
    const suggestion = 'Website and server status'
    await ideas.getByRole('button', { name: suggestion }).press('Enter')
    await expect(prompt).toBeFocused()
    await expect(ideas).toHaveCount(0)
    await picker.getByRole('button', { name: 'Live data' }).click()
    await expect(picker.getByRole('button', { name: 'Token usage' })).toHaveAttribute('aria-pressed', 'true')
    await picker.getByRole('button', { name: 'Files', exact: true }).click()
    for (const name of ['Add a file', 'From chat', 'Web link']) {
      await expect(picker.getByRole('button', { name })).toBeInViewport()
    }
    await picker.getByRole('button', { name: 'Ask a Bot' }).click()
    await expect(prompt).toHaveValue(suggestion)
    await expect(atlas).toHaveAttribute('aria-pressed', 'true')
    await prompt.fill('')
    await resize(520, 500)
    await page.keyboard.press('Escape')
    await expect(add).toBeFocused()
  }
})
test('native dashboards stay private until approved, keep good data on failure and collect comments', async ({
  hq: { app, server, page, dir, resize },
}) => {
  const data = [
    trend,
    goal,
    chart,
    {
      kind: 'status',
      title: 'Studio services',
      items: [
        { label: 'Website', value: 'Online', tone: 'good' },
        { label: 'Builds', value: 'Passing', tone: 'good' },
        { label: 'Deploys', value: 'Paused' },
      ],
    },
    {
      cards: [
        {
          kind: 'text',
          title: 'Studio briefing',
          text: 'The new site is live. Signups are up and three projects are ready for review.',
        },
        chart,
        goal,
      ],
      source: 'Studio reports',
    },
    {
      kind: 'metrics',
      title: 'Pipeline',
      items: [
        { label: 'Leads', value: 52 },
        { label: 'Qualified', value: 18 },
        { label: 'Proposals', value: 7 },
        { label: 'Won', value: 4 },
      ],
    },
    {
      kind: 'list',
      title: 'Up next',
      items: [
        { label: 'Site visit', value: '9 AM' },
        { label: 'Review', value: '11 AM' },
      ],
    },
  ]
  const pins = await Promise.all(
    data.map(async (d, i) => {
      const value = join(dir, i + '.html')
      await writeFile(value, html(d))
      return {
        id: String(i),
        profile: 'jasper',
        sessionId: 'jasper-main',
        sessionTitle: 'Studio',
        pinnedAt: 1,
        kind: 'file',
        label: i + '.html',
        value,
        title: d.title || 'Studio briefing',
        size: i === 4 ? 'medium' : 'small',
      }
    }),
  )
  server.profiles[0].ui_meta[key] = { v: 1, at: 10, data: { pins, pages: [{ id: 'main', name: 'Main' }] } }
  await allowSyncedTiles(app, pins.map((pin) => pin.value))
  const tiles = await open(page)
  await expect(tiles.locator('.native-tile')).toHaveCount(0)
  await expect(tiles.getByRole('button', { name: 'Show preview for Monthly revenue' })).toBeVisible()
  await page.screenshot({ path: 'test-results/tiles-approve.png', scale: 'css' })
  await tiles.getByRole('button', { name: 'Show preview for Monthly revenue' }).press('Enter')
  await expect(tiles.locator('.native-tile')).toHaveCount(1)
  await expect(tiles.getByRole('button', { name: 'Show preview for Launch checklist' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await tiles.getByRole('button', { name: 'Show previews' }).press('Enter')
  for (const w of [1440, 520]) {
    await resize(w, w === 520 ? 500 : 900)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(tiles.locator('.native-tile').first()).toContainText('$24,680')
      if (w === 1440) {
        const colors = []
        for (const [kind, tone] of Object.entries({ trend: 'blue', chart: 'indigo', progress: 'teal' })) {
          const card = tiles.locator(`[data-kind="${kind}"]`)
          await expect(card).toHaveAttribute('data-hq-tone', tone)
          colors.push(await card.locator('svg').evaluate((svg) => getComputedStyle(svg).color))
        }
        expect(new Set(colors).size).toBe(3)
        const change = tiles.locator('[data-kind="trend"] [data-tone="good"]')
        await expect(change).toHaveCSS(
          'color',
          await change.evaluate((el) => {
            const probe = document.createElement('span')
            probe.style.color = 'var(--positive)'
            el.append(probe)
            const color = getComputedStyle(probe).color
            probe.remove()
            return color
          }),
        )
      }
      await expect(tiles.locator('iframe')).toHaveCount(0)
      expect(await tiles.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await page.mouse.move(1, 1)
      await page.screenshot({
        path: 'test-results/native-tiles-' + w + '-' + colorScheme + '.png',
        scale: 'css',
      })
    }
  }
  const axe = await new AxeBuilder({ page }).include('.tiles-workspace').setLegacyMode().analyze()
  expect(
    axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact || '')).map((v) => v.id),
  ).toEqual([])
  await tiles.getByRole('button', { name: 'Open Monthly revenue' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Monthly revenue' })
  await expect(dialog).toContainText('$24,680')
  const refresh = dialog.getByRole('button', { name: 'Refresh preview' })
  await writeFile(pins[0].value, html({ ...trend, value: '$31,000' }))
  await refresh.click()
  await expect(dialog).toContainText('$31,000')
  await writeFile(pins[0].value, html({ ...trend, points: [1, null] }))
  await refresh.click()
  await expect(dialog.getByRole('alert')).toContainText('last available')
  await expect(dialog).toContainText('$31,000')
  await page.keyboard.press('Escape')
  await tiles.getByRole('button', { name: 'Open Studio briefing' }).click()
  const report = page.getByRole('dialog', { name: 'Studio briefing' })
  await report.getByRole('button', { name: 'Comment on Weekly signups' }).click()
  await report.locator('textarea').fill('Compare with last week')
  await report.getByRole('button', { name: 'Add comment' }).click()
  await report.getByRole('button', { name: 'Comment on Launch checklist' }).click()
  await report.locator('textarea').fill('List blockers')
  await report.getByRole('button', { name: 'Review in chat' }).click()
  await expect(page.locator('#composer')).toHaveValue(
    /Weekly signups.*Compare with last week[\s\S]+Launch checklist.*List blockers/,
  )
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})
test('live jobs and legacy JSON change without model turns and layout edits support drag and undo', async ({
  hq: { app, page, server, dir, resize },
}) => {
  await resize(1440, 900)
  const file = join(dir, 'issues.html')
  const legacy = (n: number) => '<p>Brief</p><script type="application/json">{"count":' + n + '}</script>'
  await writeFile(file, legacy(8))
  server.profiles[0].ui_meta[key] = {
    v: 1,
    at: 10,
    data: {
      pins: [
        {
          id: 'issues',
          label: 'issues.html',
          kind: 'file',
          value: file,
          profile: 'jasper',
          pinnedAt: 1,
          sessionTitle: '',
          sessionId: '',
        },
      ],
      pages: [
        { id: 'main', name: 'Main' },
        { id: 'work', name: 'Work' },
      ],
    },
  }
  await allowSyncedTiles(app, [file])
  const tiles = await open(page)
  await tiles.getByRole('button', { name: 'Add Tile' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Live data' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Scheduled jobs' }).click()
  await page.getByRole('button', { name: 'Add to Tiles' }).click()
  await expect(tiles.locator('.native-status')).toContainText('Total5')
  await tiles.getByRole('button', { name: 'Open Issues' }).click()
  const dialog = page.getByRole('dialog', { name: 'Issues' })
  await expect(dialog.locator('strong')).toHaveText('8')
  await writeFile(file, legacy(9))
  await dialog.getByRole('button', { name: 'Refresh preview' }).click()
  await expect(dialog.locator('strong')).toHaveText('9')
  await page.keyboard.press('Escape')
  const pins = () => server.profiles[0].ui_meta[key].data.pins
  await tiles.getByRole('button', { name: 'Edit', exact: true }).press('Enter')
  await expect(tiles.getByRole('button', { name: 'Remove Issues' })).toBeVisible()
  await page.screenshot({ path: 'test-results/tiles-edit.png', scale: 'css' })
  await tiles.getByRole('button', { name: 'Remove Issues' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  const grip = tiles.getByRole('button', { name: 'Resize Issues' })
  const rect = (await grip.boundingBox())!
  await page.mouse.move(rect.x + 10, rect.y + 10)
  await page.mouse.down()
  await page.mouse.move(rect.x + 260, rect.y + 10, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => pins()[1].size).toBe('medium')
  await tiles.getByRole('button', { name: 'Undo tile change' }).click()
  await expect.poll(() => pins()[1].size).toBe('small')
  await tiles
    .getByRole('button', { name: 'Move Issues', exact: true })
    .dragTo(tiles.locator('article').first())
  await expect.poll(() => pins()[0].id).toBe('issues')
  await tiles
    .getByRole('button', { name: 'Move Issues', exact: true })
    .dragTo(tiles.getByRole('button', { name: 'Work', exact: true }))
  await expect.poll(() => pins()[0].page).toBe('work')
  await tiles.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(tiles.getByRole('button', { name: 'Add Tile', exact: true })).toBeVisible()
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})
test('a completed Bot turn offers the requested dashboard in chat and pins it in one write', async ({
  hq: { server, page, dir },
}) => {
  const tiles = await open(page)
  await tiles.getByRole('button', { name: 'Add Tile' }).click()
  await page.getByLabel('What should this tile show?').fill('hold for studio dashboard')
  await page.getByRole('button', { name: 'Review in chat' }).click()
  const input = page.locator('#composer')
  await expect(input).toHaveValue(/hq-tile/)
  await input.press('Enter')
  const req = () => server.profiles[0].ui_meta[tileWorkKey]?.data.open[0]
  await expect.poll(() => req()?.sid).toBeTruthy()
  const files = [join(dir, 'goals.html'), join(dir, 'revenue.html')]
  await writeFile(files[0], html(goal))
  await writeFile(files[1], html(trend))
  server.complete(req().profile, files.map((v) => 'MEDIA: ' + v).join('\n'), req().sid)
  await page.getByRole('button', { name: 'Add 2 to Tiles' }).click({ timeout: 8000 })
  await expect(tiles.locator('.native-tile')).toHaveCount(2)
  expect(server.profiles[0].ui_meta[key].data.pins.map((p: { value: string }) => p.value)).toEqual(files)
  // Both arrive in one write. Marking each as its own Version 1 follows.
  type Pin = { value: string; version?: number }
  const writes = server.calls.filter((c) => c.method === 'profiles.configure' && c.params.ui_meta?.[key])
    .map((c) => c.params.ui_meta[key].data.pins as Pin[])
  expect(writes.map((pins) => pins.map((p) => p.value))).toEqual(writes.map(() => files))
  expect(writes.filter((pins) => pins.every((p) => !p.version))).toHaveLength(1)
})
test('a detached dashboard follows preview approvals and stays open while chatting without desktop access', async ({
  hq: { app, page, server, dir },
}) => {
  await page.clock.install()
  const file = join(dir, 'goals.html')
  await writeFile(file, html(goal))
  server.profiles[0].ui_meta[key] = {
    v: 1,
    at: 10,
    data: {
      pins: [
        {
          id: 'goals',
          label: 'goals.html',
          kind: 'file',
          value: file,
          profile: 'jasper',
          pinnedAt: 1,
          sessionTitle: '',
          sessionId: '',
        },
      ],
      pages: [{ id: 'main', name: 'Main' }],
    },
  }
  await allowSyncedTiles(app, [file])
  const tiles = await open(page)
  await tiles.getByRole('button', { name: 'Page options' }).click()
  const detached = app.waitForEvent('window')
  await page.getByRole('menuitem', { name: 'Open dashboard window' }).click()
  const win = await detached
  const report = await app.browserWindow(win)
  const owner = await app.browserWindow(page)
  // Leave part of the presentation visible when clicking back in the owner.
  await owner.evaluate((w) => w.setBounds({x: 0, y: 40, width: 720, height: 640}))
  await report.evaluate((w) => w.setBounds({x: 520, y: 40, width: 540, height: 540}))
  await expect(win.getByText(/Show previews/)).toBeVisible()
  expect(await win.evaluate(() => typeof window.hq)).toBe('undefined')
  await tiles.getByRole('button', { name: 'Show previews' }).click()
  await expect(win.locator('.native-tile')).toContainText('72%')
  await page.emulateMedia({ contrast: 'more' })
  await expect(win.locator('html')).toHaveAttribute('data-contrast', 'high')
  const ring = tiles.locator('.tile-progress svg')
  await expect(win.locator('.tile-progress svg')).toHaveCSS(
    'color',
    await ring.evaluate((el) => getComputedStyle(el).color),
  )
  await win.getByRole('button', { name: 'Report view' }).press('Enter')
  await report.evaluate((w) => w.hide())
  await expect(win.locator('.native-tile')).toHaveCount(0)
  await tiles.getByRole('button', { name: 'Hide previews' }).click()
  await report.evaluate((w) => w.show())
  await expect(win.getByText(/Show previews/)).toBeVisible()
  await expect(win.getByRole('button', { name: 'Report view' })).toHaveAttribute('aria-pressed', 'true')
  await expect(win.locator('.native-tile')).toHaveCount(0)
  await tiles.getByRole('button', { name: 'Show previews' }).click()
  await page.locator('.place-bar').getByRole('button', { name: 'Chat' }).click()
  await expect(win.locator('.native-tile')).toContainText('72%')
  await owner.evaluate((w) => w.hide())
  await writeFile(file, html({ ...goal, value: 25 }))
  await page.clock.fastForward(31000)
  await expect(win.locator('.native-tile')).toContainText('100%')
  await report.evaluate((w) => w.minimize())
  await expect(win.locator('.native-tile')).toHaveCount(0)
  await writeFile(file, html({ ...goal, value: 5 }))
  const reads = () => server.calls.filter(c => c.method === 'profiles.list' && c.params.include_sessions === false).length
  const before = reads()
  await page.clock.fastForward(61000)
  expect(reads()).toBe(before)
  await report.evaluate((w) => { w.restore(); w.show() })
  await expect(win.locator('.native-tile')).toContainText('20%')
  await owner.evaluate((w) => w.show())
  await win.close()
  await report.dispose()
  await owner.dispose()
})
test('a protected report opens offline with the right password only', async ({
  hq: { app, page, server, dir },
}) => {
  const value = join(dir, 'goals.html')
  const inbox = {
    kind: 'list',
    selection: 'email',
    title: 'Inbox',
    mailbox: 'studio@example.com',
    items: [{ id: 'private-message-id', label: 'Studio', value: 'Print proofs' }],
  }
  await writeFile(value, html({ cards: [goal, inbox] }))
  server.profiles[0].ui_meta[key] = {
    v: 1,
    at: 10,
    data: {
      pins: [
        {
          id: 'goals',
          label: 'goals.html',
          kind: 'file',
          value,
          profile: 'jasper',
          pinnedAt: 1,
          sessionTitle: '',
          sessionId: '',
        },
      ],
      pages: [{ id: 'main', name: 'Main' }],
    },
  }
  const dest = join(dir, 'protected.html')
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
  }, dest)
  await allowSyncedTiles(app, [value])
  const tiles = await open(page)
  await tiles.getByRole('button', { name: 'Open Goals' }).click()
  await expect(page.getByRole('checkbox', { name: /Print proofs/ })).toBeVisible()
  await page.getByRole('button', { name: 'Save password-protected report' }).click()
  const form = page.getByRole('dialog', { name: 'Save protected report' })
  await form.locator('input').first().fill('fictional password')
  await form.locator('input').last().fill('fictional password')
  await form.getByRole('button', { name: 'Save copy' }).click()
  await expect(form).toHaveCount(0)
  expect(await readFile(dest, 'utf8')).not.toContain('Launch checklist')
  const detached = app.waitForEvent('window')
  await app.evaluate(async ({ BrowserWindow }, path) => {
    const win = new BrowserWindow({
      show: false,
      // The exported copy opens outside HQ, whose own session only loads bundled files.
      webPreferences: { partition: 'offline-report', sandbox: true, nodeIntegration: false, contextIsolation: true },
    })
    await win.loadFile(path)
  }, dest)
  const copy = await detached
  await copy.locator('input').fill('wrong')
  await copy.getByRole('button', { name: 'Open report' }).click()
  await expect(copy.getByRole('alert')).toContainText('Check')
  await copy.locator('input').fill('fictional password')
  await copy.getByRole('button', { name: 'Open report' }).click()
  await expect(copy.frameLocator('iframe').locator('body')).toContainText('72%')
  await expect(copy.frameLocator('iframe').locator('body')).toContainText('Print proofs')
  await expect(copy.frameLocator('iframe').locator('button, input, .tile-mail-controls')).toHaveCount(0)
  await expect(copy.frameLocator('iframe').locator('body')).not.toContainText('private-message-id')
  await copy.close()
})

test.describe('Local Bot usage', () => {
  const installed = !!localSource()
  test.use({ withAgent: installed ? true : 'sample-usage' })
  test('live usage stays scoped to a local Bot and cannot be requested by a shared file', async ({
    hq: { app, page, dir, server },
  }) => {
    const value = join(dir, 'outside.html')
    await writeFile(value, html({ live: 'usage' }))
    server.profiles[0].ui_meta[key] = {
      v: 1,
      at: 10,
      data: {
        pins: [
          {
            id: 'outside',
            label: 'outside.html',
            kind: 'file',
            value,
            profile: 'jasper',
            pinnedAt: 1,
            sessionTitle: '',
            sessionId: '',
          },
        ],
        pages: [{ id: 'main', name: 'Main' }],
      },
    }
    await allowSyncedTiles(app, [value])
    const tiles = await open(page)
    await tiles.getByRole('button', { name: 'Open Outside' }).click()
    await expect(page.getByRole('dialog', { name: 'Outside' })).toContainText('connect a local Bot')
    await page.keyboard.press('Escape')
    await tiles.getByRole('button', { name: 'Add Tile' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Live data' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Token usage' }).click()
    await page.getByRole('button', { name: 'Add to Tiles' }).click()
    const usage = tiles.locator('.native-tile')
    await expect(usage).toContainText('Tokens · 7 days', { timeout: 24000 })
    if (!installed) await expect(usage).toContainText('300')
    expect(server.profiles[0].ui_meta[key].data.pins).toContainEqual(
      expect.objectContaining({ profile: 'jasper', value: expect.stringMatching(/^hq-live:\/\/usage\//) }),
    )
    expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
  })
})

test.describe('Local Bot tools', () => {
  test.use({ withAgent: true })
  test('Tile tools require approval and use the bundled server with a scoped directory', async ({
    hq: { page, server },
  }) => {
    await jasper(page)
    await accountAction(page, 'Advanced Bot settings')
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings
      .getByRole('navigation', { name: 'Settings' })
      .getByRole('button', { name: 'Apps & extensions' })
      .click()
    await settings.getByRole('button', { name: /Manage MCP servers/ }).click()
    await settings.getByRole('button', { name: /Tile tools/ }).click()
    const add = settings.getByRole('button', { name: 'Add server', exact: true })
    await expect(add).toBeDisabled()
    expect(server.servers).not.toContain('hq-tiles')
    await settings.getByRole('checkbox', { name: /Allow this action/ }).check()
    await add.click()
    await expect.poll(() => server.servers).toContain('hq-tiles')
    const call = server.calls.find((c) => c.method === 'mcp.servers.add')
    expect(call?.params.config.command).toBe('node')
    expect(call?.params.config.args[0]).toMatch(/[\\/]tile-tools\.cjs$/)
    expect(call?.params.config.args[1]).toMatch(/[\\/]tiles[\\/][a-f0-9]{64}$/)
  })
})

test('a picked JSON report renders natively and HTML bindings retain their custom layout', async ({
  hq: { page, server, app, dir },
}) => {
  const value = join(dir, 'studio.html')
  await writeFile(
    value,
    '<section><span data-hq-field="leads"></span> leads</section><script type="application/json">{"leads":17}</script>',
  )
  server.profiles[0].ui_meta[key] = {
    v: 1,
    at: 10,
    data: {
      pins: [
        {
          id: 'studio',
          label: 'studio.html',
          kind: 'file',
          value,
          profile: 'jasper',
          pinnedAt: 1,
          sessionTitle: '',
          sessionId: '',
        },
      ],
      pages: [{ id: 'main', name: 'Main' }],
    },
  }
  await allowSyncedTiles(app, [value])
  const tiles = await open(page)
  await tiles.getByRole('button', { name: 'Show previews' }).click()
  await expect(tiles.frameLocator('iframe').locator('section')).toHaveText('17 leads')
  const file = join(dir, 'launch.tile.json')
  await writeFile(file, JSON.stringify({ cards: [goal, chart] }))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, file)
  await tiles.getByRole('button', { name: 'Add Tile' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Files' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Add a file' }).click()
  await page.getByRole('button', { name: 'Choose file' }).click()
  await page.getByRole('button', { name: 'Add to Tiles' }).click()
  await expect(tiles.locator('.native-tile')).toContainText('72%')
  await expect(tiles.locator('.native-tile')).toContainText('+ 1 more')
})

test('email triage idea requests a selectable list without sending', async ({ hq: { page, server } }) => {
  const tiles = await open(page)
  await tiles.getByRole('button', { name: 'Add Tile' }).click()
  const picker = page.getByRole('dialog', { name: 'Add Tile' })
  await picker.getByRole('button', { name: /Unread emails I can select/ }).click()
  await expect(picker.getByLabel('Tile format')).toHaveValue('email')
  await picker.getByRole('button', { name: 'Review in chat' }).click()
  await expect(page.locator('#composer')).toHaveValue(/must never modify mail.*"selection":"email"/)
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

for (const action of ['File', 'Trash'] as const) {
  test(
    'email triage reviews only selected messages for ' + action,
    async ({ hq: { app, page, server, dir, resize } }) => {
      const card = {
        kind: 'list',
        selection: 'email',
        title: 'Inbox',
        mailbox: 'studio@example.com',
        seconds: 0,
        items: [
          { id: 'm-01', label: 'Paper House', value: 'Your print order is ready' },
          { id: 'm-02', label: 'Studio team', value: 'Friday design review' },
          { id: 'm-03', label: 'Ink & Fold', value: 'Your receipt for sample books' },
          { id: 'm-04', label: 'Studio team', value: 'Friday design review' },
        ],
      }
      const value = join(dir, 'inbox.html')
      await writeFile(value, html(card))
      const pin = {
        id: 'inbox',
        value,
        kind: 'file',
        title: 'Mail review',
        profile: 'atlas',
        sessionId: '',
        sessionTitle: '',
        label: 'inbox.html',
        size: 'medium',
        pinnedAt: 1,
      }
      server.profiles[0].ui_meta[key] = {
        v: 1,
        at: 10,
        data: { pins: [pin], pages: [{ id: 'main', name: 'Main' }] },
      }
      await allowSyncedTiles(app, [value])
      const tiles = await open(page)
      await resize(1440, 900)
      await page.emulateMedia({ colorScheme: action === 'File' ? 'light' : 'dark', reducedMotion: 'reduce' })
      await tiles.getByRole('button', { name: 'Show preview for Mail review' }).click()
      await expect(tiles.locator('.native-tile')).toContainText('Paper House')
      await expect(tiles.locator('input[type=checkbox]')).toHaveCount(0)
      await tiles.getByRole('button', { name: 'Open Mail review' }).click()
      const report = page.getByRole('dialog', { name: 'Mail review' })
      const rows = report.getByRole('checkbox')
      const choose = report.getByRole('button', { name: action, exact: true })
      await expect(choose).toBeDisabled()
      await rows.nth(1).press('Space')
      await expect(rows.nth(1)).toBeChecked()
      await report.getByRole('button', { name: 'Clear', exact: true }).click()
      await expect(rows.nth(1)).not.toBeChecked()
      await expect(rows.first()).toBeFocused()
      await report.getByText('Your print order is ready').click()
      await rows.nth(2).check()
      await expect(report.getByRole('status')).toHaveText('2 selected')
      await expect(report.getByRole('button', { name: 'Refresh preview' })).toBeDisabled()
      await choose.click()
      const review = report.getByRole('button', { name: 'Review in chat' })
      await report.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(review).toHaveCount(0)
      await expect(choose).toBeFocused()
      await choose.click()
      if (action === 'File') {
        const folder = report.getByLabel('Folder or label')
        await folder.fill('  ')
        await expect(review).toBeDisabled()
        await folder.fill('Receipts')
      }
      await expect(report).toContainText('Ask Atlas')
      const audit = await new AxeBuilder({ page }).include('.tile-mail').setLegacyMode().analyze()
      expect(
        audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact || '')).map((v) => v.id),
      ).toEqual([])
      await report
        .locator('.native-tile')
        .screenshot({ path: 'test-results/email-' + action + '.png', scale: 'css' })
      await resize(520, 500)
      expect(await report.locator('.native-tile').evaluate((el) => el.scrollWidth - el.clientWidth)).toEqual(
        0,
      )
      if (action === 'Trash') {
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: 'Keep editing' }).click()
        await expect(rows.first()).toBeChecked()
        await writeFile(value, html({ ...card, items: card.items.slice(1) }))
        await review.click()
        await expect(report.getByRole('alert')).toContainText('tile changed')
        await expect(rows.first()).toBeChecked()
        await writeFile(value, html(card))
      }
      await review.click()
      const draft = page.locator('#composer')
      await expect(draft).toHaveValue(action === 'File' ? /existing folder or label "Receipts"/ : /to Trash/)
      await expect(draft).toHaveValue(/studio@example.com\nMessage IDs: \["m-01","m-03"\]/)
      if (action === 'File') {
        // A second selection must never replace an unsent request for the same Bot.
        const original = await draft.inputValue()
        await resize(1080, 800)
        await page.getByRole('button', { name: 'Settings', exact: true }).click()
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
        await settings.getByLabel('Interface text', { exact: true }).selectOption('largest')
        await page.keyboard.press('Escape')
        await page.emulateMedia({ colorScheme: 'dark', contrast: 'more', reducedMotion: 'reduce' })
        await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
        await page
          .getByRole('group', { name: 'More destinations' })
          .getByRole('button', { name: 'Tiles', exact: true })
          .click()
        await tiles.getByRole('button', { name: 'Open Mail review' }).click()
        await expect(rows.first()).not.toBeChecked()
        await rows.nth(1).check()
        await resize(520, 500)
        await report.getByRole('button', { name: 'Trash', exact: true }).click()
        await review.click()
        await expect(report.getByRole('alert')).toContainText('unsent new chat')
        await expect(report.getByRole('alert')).toBeInViewport()
        await expect(rows.nth(1)).toBeChecked()
        await report.getByRole('button', { name: 'Clear', exact: true }).click()
        await page.keyboard.press('Escape')
        await expect(report).toBeHidden()
        await page.keyboard.press('Escape')
        await expect(draft).toHaveValue(original)
      }
      expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
    },
  )
}
