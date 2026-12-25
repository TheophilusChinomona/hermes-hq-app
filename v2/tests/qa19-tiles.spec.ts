import { _electron as electron, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Tile, TilePage } from '../src/shared/tiles'
import { tileWorkKey } from '../electron/tileWork'
import { localSource } from '../electron/connection'
import type { TileWorkItem } from '../src/shared/tileRequests'
import { createAction } from '../src/shared/quickActions'
import { allowSyncedTiles, expect, jasper, test, type Fixture } from './support/fixture'

const pinsKey = 'hermes-hq-sync.pins'
const main = { id: 'main', name: 'Main' }
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true })
const menu = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })

function pin(dir: string, title: string, profile = 'jasper'): Tile {
  const value = join(dir, title + '.html')
  return {
    id: profile + '\u001f' + value,
    kind: 'file',
    profile,
    title,
    value,
    label: title + '.html',
    sessionId: profile + '-main',
    sessionTitle: 'Studio chat',
    pinnedAt: 1,
  }
}

function dashboard(server: Fixture, pins: Tile[], pages: TilePage[] = [main]) {
  const owner = server.profiles[0]
  owner.ui_meta[pinsKey] = { v: 1, at: 5, by: 'Studio', data: { pages, pins, custom: 'kept' } }
  return () => owner.ui_meta[pinsKey].data
}

async function open(page: Page) {
  await button(page.locator('.place-bar'), 'More').click()
  await button(page.getByRole('group', { name: 'More destinations' }), 'Tiles').click()
  const tiles = page.locator('.tiles-workspace')
  await expect(tiles).toBeVisible()
  return tiles
}

function submitted(server: Fixture, request: TileWorkItem, file: string) {
  const owner = server.profiles[0]
  // A completed fictional transcript, including a later unrelated turn. No prompts are submitted.
  server.threads.set(request.sid!, [
    { role: 'user', text: 'Tile request ' + request.id, row_id: 1 },
    { role: 'assistant', text: 'MEDIA: ' + file, row_id: 2 },
    { role: 'user', text: 'Another question', row_id: 3 },
    { role: 'assistant', text: 'MEDIA: /later.html', row_id: 4 },
  ])
  owner.ui_meta[tileWorkKey] = { v: 1, at: Date.now(), data: { open: [request], closed: [] } }
  return () => owner.ui_meta[tileWorkKey].data
}

// A second renderer in the first app could share storage and preview grants.
// Use another Electron process with its own user data and the same fictional gateway.
async function secondClient(dir: string, use: (page: Page, app: ElectronApplication) => Promise<void>) {
  const home = join(dir, 'second-client')
  await mkdir(home)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HQ_BOT_TEST_HOME: home,
    HQ_BOT_HERMES: join(dir, 'hermes'),
    HQ_BOT_NAME: 'Alex Morgan',
    HERMES_HOME: join(home, '.hermes'),
    HERMES_HQ_PUSH_DATA_DIR: join(home, '.hermes', 'plugin-data', 'hermes-hq-push'),
    HERMES_KANBAN_HOME: join(home, '.hermes'),
  }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({
    args: ['--use-mock-keychain', process.cwd()],
    env: env as Record<string, string>,
  })
  try {
    await app.evaluate(({ Notification }) => {
      Notification.prototype.show = () => {}
    })
    const page = await app.firstWindow()
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await jasper(page)
    await use(page, app)
  } finally {
    await app.close()
  }
}

test('page names, icons and order round-trip without changing another client’s selection or drafts', async ({
  hq: { page, server, dir, resize },
}, testInfo) => {
  const studio = { id: 'studio', name: 'Studio', symbol: 'briefcase', future: 3 }
  const board = dashboard(server, [], [main, studio, { id: 'other', name: 'Plans' }])
  await jasper(page)
  await page.locator('#composer').fill('Keep the studio brief')
  const tiles = await open(page)
  const options = button(tiles, 'Page options')
  await options.press('Enter')
  await menu(page, 'Rename page').press('Enter')
  const name = page.getByLabel('Page name')
  await expect(name).toBeFocused()
  await name.fill('Home')
  await page.getByLabel('Page icon').selectOption('house.fill')
  await name.press('Enter')
  await expect(button(tiles, 'Home')).toHaveAttribute('aria-pressed', 'true')
  await expect(options).toBeFocused()
  await button(tiles, 'Studio').click()
  await resize(520, 500)
  await options.click()
  await menu(page, 'Rename page').click()
  await expect(page.getByLabel('Page icon')).toHaveValue('briefcase')
  await name.fill('Materials')
  await page.screenshot({ path: testInfo.outputPath('rename-dark.png'), scale: 'css' })
  await button(page, 'Save name').click()
  await expect(button(tiles, 'Materials')).toHaveAttribute('aria-pressed', 'true')
  expect(board().pages[1]).toEqual({ ...studio, name: 'Materials' })
  await button(tiles, 'Materials').dragTo(button(tiles, 'Plans'))
  await expect(tiles.locator('[data-tile-page]')).toHaveText(['Home', 'Plans', 'Materials'])
  await button(tiles, 'Materials').dragTo(button(tiles, 'Home'))
  await expect(tiles.locator('[data-tile-page]')).toHaveText(['Home', 'Materials', 'Plans'])
  await button(tiles, 'Materials').dragTo(button(tiles, 'Plans'))
  await expect(tiles.locator('[data-tile-page]')).toHaveText(['Home', 'Plans', 'Materials'])
  expect(board().pages[0]).toEqual({ ...main, name: 'Home', symbol: 'house.fill' })
  await secondClient(dir, async (other) => {
    const second = await open(other)
    await expect(second.locator('[data-tile-page]')).toHaveText(['Home', 'Plans', 'Materials'])
    await expect(button(second, 'Home')).toHaveAttribute('aria-pressed', 'true')
    await button(second, 'Page options').click()
    await expect(menu(other, 'Remove page')).toBeDisabled()
    await expect(menu(other, 'Move page later')).toBeDisabled()
    await other.keyboard.press('Escape')
    await button(second, 'Plans').press('Shift+F10')
    await menu(other, 'Move page later').press('Enter')
    await expect(second.locator('[data-tile-page]')).toHaveText(['Home', 'Materials', 'Plans'])
    await expect(button(second, 'Home')).toHaveAttribute('aria-pressed', 'true')
    await other.keyboard.press('Escape')
    await expect(other.locator('#composer')).toHaveValue('')
  })
  await button(tiles, 'Refresh tiles').click()
  await expect(tiles.locator('[data-tile-page]')).toHaveText(['Home', 'Materials', 'Plans'])
  await expect(button(tiles, 'Materials')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Keep the studio brief')
  expect(board().custom).toBe('kept')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('a failed board refresh keeps the last approved preview, local text and a working retry', async ({
  hq: { app, page, dir, server },
}) => {
  const one = pin(dir, 'Agenda')
  await writeFile(one.value, '<strong>Morning review</strong>')
  dashboard(server, [one])
  await allowSyncedTiles(app, [one.value])
  await jasper(page)
  const tiles = await open(page)
  await button(tiles, 'Show preview for Agenda').press('Enter')
  const report = tiles.frameLocator('iframe').locator('strong')
  await expect(report).toHaveText('Morning review')
  const description = tiles.getByLabel('Describe a new tile')
  await description.fill('Pending notes')
  const original = server.answer.bind(server)
  let offline = true
  server.answer = (profile, method, args) => {
    if (offline && method === 'profiles.list' && args.include_sessions === false)
      throw Error('Studio gateway unavailable')
    return original(profile, method, args)
  }
  await button(tiles, 'Refresh tiles').click()
  await expect(page.getByRole('alert')).toContainText('Studio gateway unavailable')
  await expect(report).toHaveText('Morning review')
  await expect(description).toHaveValue('Pending notes')
  await writeFile(one.value, '<strong>Afternoon review</strong>')
  offline = false
  await button(tiles, 'Try again').press('Enter')
  await expect(report).toHaveText('Afternoon review')
  await expect(description).toHaveValue('Pending notes')
  // Temporarily unavailable, then restored with the same approved file identity.
  const moved = join(dir, 'away.html')
  await rename(one.value, moved)
  await button(tiles, 'Refresh tiles').click()
  await expect(button(tiles, 'Retry Agenda')).toBeVisible()
  await expect(report).toHaveText('Afternoon review')
  await rename(moved, one.value)
  await writeFile(one.value, '<strong>Evening review</strong>')
  await button(tiles, 'Retry Agenda').click()
  await expect(report).toHaveText('Evening review')
  await expect(button(tiles, 'Retry Agenda')).toHaveCount(0)
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('unavailable owners keep their pins, without offering previews or running scheduled reads', async ({
  hq: { app, page, server, dir },
}) => {
  const missing = { ...pin(dir, 'Archive', 'retired'), jobId: 'studio-0' }
  const hidden = { ...pin(dir, 'Plans', 'atlas'), jobId: 'studio-0' }
  const active = pin(dir, 'Today')
  for (const p of [missing, hidden, active]) await writeFile(p.value, '<strong>' + p.title + '</strong>')
  const data = dashboard(server, [missing, hidden, active])
  server.profiles.find((p) => p.name === 'atlas')!.ui_meta['hermes-bots'].hidden = true
  await page.reload()
  await allowSyncedTiles(app, [active.value])
  await jasper(page)
  // The board may have a fresher view of owners than the chat sidebar.
  server.profiles = server.profiles.filter((p) => p.name !== 'tulip')
  const tiles = await open(page)
  await expect(tiles.getByText(/Bot unavailable/)).toHaveCount(2)
  await button(tiles, 'Show previews').click()
  await expect(tiles.locator('iframe')).toHaveCount(1)
  await expect(tiles.frameLocator('iframe').locator('strong')).toHaveText('Today')
  await button(tiles, 'Options for Plans').click()
  for (const action of ['Show in chat', 'Manage updates', 'Duplicate with Bot', 'Versions'])
    await expect(menu(page, action)).toHaveCount(0)
  await expect(menu(page, 'Remove tile')).toBeEnabled()
  await page.keyboard.press('Escape')
  await button(tiles, 'Add Tile').click()
  await expect(button(page.getByRole('group', { name: 'Tile Bot' }), 'Atlas')).toHaveCount(0)
  await expect(button(page.getByRole('group', { name: 'Tile Bot' }), 'Tulip')).toHaveCount(0)
  expect(
    server.calls.filter((c) => c.method === 'cron.manage' && ['atlas', 'retired'].includes(c.profile)),
  ).toEqual([])
  expect(data().pins).toEqual([missing, hidden, active])
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  data().pins.push({ ...pin(dir, 'Past', 'tulip'), jobId: 'studio-0' })
  server.jobs.set('tulip', [{ ...server.jobs.get('jasper')![0] }])
  await button(page, 'Search').click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Tile Model')
  await search.press('Enter')
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await expect(settings).toContainText('Unavailable schedules')
  await expect(settings).toContainText('0 active')
  expect(server.calls.filter((c) => c.method === 'cron.manage' && c.profile === 'tulip')).toEqual([])
})

test('a change asked in Tiles keeps the design before it and the new one with what was asked', async ({
  hq: { page, app, server, dir },
}) => {
  const report = pin(dir, 'Workshop')
  await writeFile(report.value, '<h1>Early plan</h1>')
  const board = dashboard(server, [report])
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions
      process.env.QA19_ASKED = (process.env.QA19_ASKED ?? '') + options.buttons![1] + ';'
      return { response: 1, checkboxChecked: false }
    }
  })
  await jasper(page)
  const tiles = await open(page)
  await button(tiles, 'Show preview for Workshop').click()
  await expect(tiles.frameLocator('iframe').locator('h1')).toHaveText('Early plan')
  await button(tiles, 'Options for Workshop').click()
  await menu(page, 'Change with Bot').click()
  await expect(page.getByRole('dialog', { name: 'Change with Bot' })).toContainText(
    'HQ keeps the current design in Versions.',
  )
  await page.getByLabel('What should change?').fill('hold for totals')
  // The Bot is asked in a chat of its own, without a draft to review.
  await button(page.getByRole('dialog', { name: 'Change with Bot' }), 'Change').click()
  const history = () =>
    readFile(join(dir, 'Workshop.versions', 'versions.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => undefined)
  await expect.poll(async () => (await history())?.versions).toMatchObject([{ number: 1, kind: 'first' }])
  const sid = () => server.profiles[0].ui_meta[tileWorkKey]?.data.open[0]?.sid
  await expect.poll(sid, { timeout: 25_000 }).toBeTruthy()
  await writeFile(report.value, '<h1>Plan with totals</h1>')
  server.complete('jasper', 'Totals are in. MEDIA: ' + report.value, sid())
  await expect
    .poll(async () => (await history())?.versions)
    .toMatchObject([{ number: 1 }, { number: 2, kind: 'changed', what: 'hold for totals' }])
  expect(await readFile(join(dir, 'Workshop.versions', 'v1.html'), 'utf8')).toBe('<h1>Early plan</h1>')
  await expect.poll(() => board().pins[0].version).toBe(2)
  await open(page)
  await button(tiles, 'Options for Workshop').click()
  await menu(page, 'Versions').click()
  const versions = page.getByRole('dialog', { name: 'Versions of Workshop' })
  await expect(versions).toContainText('Version 2 · Current')
  await expect(versions).toContainText('hold for totals')
  expect(await app.evaluate(() => process.env.QA19_ASKED ?? '')).not.toContain('Save version')
})

test('version review rejects a concurrent change, confirms rollback and refreshes the board and share preview', async ({
  hq: { page, app, server, dir, resize },
}, testInfo) => {
  const report = pin(dir, 'Workshop')
  const html = (title: string) => '<h2>' + title + '</h2><script>throw Error("never")</script>'
  await writeFile(report.value, html('Early plan'))
  const board = dashboard(server, [report])
  const png = join(dir, 'workshop.png')
  await app.evaluate(({ dialog, ShareMenu }, filePath) => {
    dialog.showMessageBox = async () => ({
      response: Number(process.env.QA19_CONFIRM || 0),
      checkboxChecked: false,
    })
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    if (process.platform === 'darwin')
      ShareMenu.prototype.popup = function () {
        process.env.QA19_SHARE_PREVIEW = 'shown'
      }
    process.env.QA19_CONFIRM = '1'
  }, png)
  await jasper(page)
  const tiles = await open(page)
  await button(tiles, 'Show preview for Workshop').click()
  const gridTitle = tiles.frameLocator('iframe').locator('h2')
  await expect(gridTitle).toHaveText('Early plan')
  await button(tiles, 'Options for Workshop').click()
  await menu(page, 'Versions').click()
  const versions = page.getByRole('dialog', { name: 'Versions of Workshop' })
  // Opening Versions keeps the design as it was found, without asking.
  await expect(versions).toContainText('Version 1 · Current')
  await expect(versions).toContainText('The tile when versions began')
  await writeFile(report.value, html('Second plan'))
  await button(versions, 'Refresh versions').click()
  await expect(versions).toContainText('Version 2 · Current')
  await expect(versions).toContainText('Changed in a chat')
  await expect(button(versions, 'Save version')).toHaveCount(0)
  await expect.poll(() => board().pins[0].version).toBe(2)
  await page.keyboard.press('Escape')
  await expect(gridTitle).toHaveText('Second plan')
  await button(tiles, 'Page options').click()
  const detached = app.waitForEvent('window')
  await menu(page, 'Open dashboard window').click()
  const monitor = await detached
  const monitorTitle = monitor.frameLocator('iframe').locator('h2')
  await expect(monitorTitle).toHaveText('Second plan')
  await secondClient(dir, async (other, client) => {
    await allowSyncedTiles(client, [report.value])
    const second = await open(other)
    await expect(button(second, 'Show preview for Workshop')).toBeVisible()
    await expect(second.locator('iframe')).toHaveCount(0)
    await button(second, 'Options for Workshop').click()
    await menu(other, 'Versions').click()
    const history = other.getByRole('dialog', { name: 'Versions of Workshop' })
    await history.getByRole('button', { name: /^Version 1/ }).click()
    await expect(history.frameLocator('iframe').locator('h2')).toHaveText('Early plan')
    await expect(history.frameLocator('iframe').locator('script')).toHaveCount(0)
    await other.keyboard.press('Escape')
    await expect(button(second, 'Show preview for Workshop')).toBeVisible()
  })
  await button(tiles, 'Options for Workshop').click()
  await menu(page, 'Versions').click()
  const first = versions.getByRole('button', { name: /^Version 1/ })
  await first.click()
  const restore = button(versions, 'Restore version…')
  await expect(restore).toBeVisible()
  await writeFile(report.value, html('Unpublished changes'))
  await restore.click()
  await expect(versions).toContainText('Refresh versions before continuing')
  await button(versions, 'Refresh versions').click()
  await first.click()
  await app.evaluate(() => {
    process.env.QA19_CONFIRM = '0'
  })
  await restore.click()
  await expect(restore).toBeEnabled()
  expect(await readFile(report.value, 'utf8')).toBe(html('Unpublished changes'))
  await app.evaluate(() => {
    process.env.QA19_CONFIRM = '1'
  })
  await restore.click()
  await expect(versions).toContainText('Version 1 · Current')
  await expect(versions).toContainText('Version 3')
  await expect.poll(() => board().pins[0].version).toBe(1)
  expect(await readFile(join(dir, 'Workshop.versions', 'v3.html'), 'utf8')).toBe(html('Unpublished changes'))
  await page.keyboard.press('Escape')
  await expect(gridTitle).toHaveText('Early plan')
  await expect(tiles.getByRole('button', { name: /Open Workshop/ })).toHaveAttribute(
    'aria-description',
    'Version 1',
  )
  await expect(monitorTitle).toHaveText('Early plan')
  await monitor.close()
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await tiles.getByRole('button', { name: /Open Workshop/ }).click()
  const preview = page.getByRole('dialog', { name: 'Workshop', exact: true })
  await expect(preview.frameLocator('iframe').locator('h2')).toHaveText('Early plan')
  await preview.screenshot({ path: testInfo.outputPath('restored-light.png'), scale: 'css' })
  await button(preview, 'Save tile as PNG').click()
  await expect
    .poll(() =>
      readFile(png)
        .then((bytes) => bytes.subarray(1, 4).toString())
        .catch(() => ''),
    )
    .toBe('PNG')
  if (process.platform === 'darwin') {
    await button(preview, 'Share tile image').click()
    await expect.poll(() => app.evaluate(() => process.env.QA19_SHARE_PREVIEW)).toBe('shown')
  }
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('duplicate review preserves local drafts, and only the requested copy is pinned by another client', async ({
  hq: { app, page, server, dir },
}) => {
  const source = pin(dir, 'Workshop')
  const copy = pin(dir, 'Variation')
  const content = '<h1>Original workshop</h1>'
  await writeFile(source.value, content)
  await writeFile(copy.value, '<h1>Studio variation</h1>')
  const data = dashboard(server, [source], [main, { id: 'design', name: 'Design' }])
  await allowSyncedTiles(app, [source.value])
  await jasper(page)
  const one = await open(page)
  await button(one, 'Show preview for Workshop').click()
  await button(one, 'Add Tile').click()
  await page.getByLabel('What should this tile show?').fill('Use a monthly view')
  await button(page, 'Review in chat').click()
  const draft = page.locator('#composer')
  await expect(draft).toHaveValue(/Use a monthly view/)
  const text = await draft.inputValue()
  expect(server.profiles[0].ui_meta[tileWorkKey]).toBeUndefined()
  await open(page)
  await expect(one.locator('.tile-request')).toContainText('Draft')
  await button(one, 'Add Tile').click()
  await page.getByLabel('What should this tile show?').fill('Show totals')
  await button(page, 'Review in chat').click()
  await expect(page.getByRole('dialog', { name: 'Add Tile' })).toContainText('unsent new chat')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /Discard/ }).click()
  const keys = await page.evaluate(
    async () => (await window.hq.call('tiles', { action: 'list' })).previewKeys,
  )
  const request: TileWorkItem = {
    id: randomUUID(),
    kind: 'duplicate',
    profile: 'jasper',
    sid: 'jasper-variation',
    sourceKey: keys[source.id],
    page: 'design',
    size: 'tall',
    at: Date.now(),
  }
  const work = submitted(server, request, copy.value)
  await secondClient(dir, async (other) => {
    const two = await open(other)
    await expect(button(two, 'Show preview for Workshop')).toBeVisible()
    const row = two.locator('.tile-request')
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('Ready to review · Variation.html')
    await expect(row).not.toContainText('later.html')
    await button(row, 'Add tile').click()
    await expect(button(two, 'Design')).toHaveAttribute('aria-pressed', 'true')
    await expect(two.frameLocator('iframe').locator('h1')).toHaveText('Studio variation')
    await expect.poll(() => work().open).toEqual([])
    expect(work().closed[0].id).toBe(request.id)
    expect(data().pins[0]).toMatchObject({
      value: copy.value,
      size: 'tall',
      page: 'design',
      sessionId: request.sid,
    })
    expect(data().pins[1]).toEqual(source)
    await other.keyboard.press('Escape')
    await expect(other.locator('#composer')).toHaveValue('')
  })
  await button(one, 'Refresh tiles').click()
  await button(one, 'Design').click()
  await expect(button(one, 'Show preview for Variation')).toBeVisible()
  await expect(one.locator('.tile-request')).toContainText('Draft')
  await button(one, 'Open draft').click()
  await expect(draft).toHaveValue(text)
  expect(await readFile(source.value, 'utf8')).toBe(content)
  expect(JSON.stringify(server.profiles[0].ui_meta)).not.toContain('Use a monthly view')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('a failed initial request sync offers retry, and a failed dismissal stays local across restarts', async ({
  hq: { page, server, dir },
}) => {
  const result = pin(dir, 'Gallery')
  await writeFile(result.value, '<h1>Gallery</h1>')
  dashboard(server, [])
  const owner = server.profiles[0]
  owner.ui_meta[tileWorkKey] = { v: 2, data: {} }
  await jasper(page)
  const tiles = await open(page)
  const retry = button(tiles, 'Retry tile request sync')
  await expect(retry).toBeVisible()
  const work = submitted(
    server,
    {
      id: randomUUID(),
      kind: 'new',
      profile: 'jasper',
      sid: 'jasper-gallery',
      at: Date.now(),
      page: 'main',
      size: 'medium',
    },
    result.value,
  )
  await retry.click()
  const row = tiles.locator('.tile-request')
  await expect(row).toContainText('Ready to review · Gallery.html')
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method === 'profiles.configure' && params.ui_meta?.[tileWorkKey])
      throw Error('Studio temporarily offline')
    return answer(profile, method, params)
  }
  await button(row, 'Dismiss New tile').click()
  await expect(row).toHaveCount(0)
  expect(work().open).toHaveLength(1)
  await page.reload()
  await jasper(page)
  await open(page)
  await expect(button(tiles, 'Refresh tiles')).toBeVisible()
  await button(tiles, 'Refresh tiles').click()
  await expect(button(tiles, 'Refresh tiles')).toBeEnabled()
  await expect(row).toHaveCount(0)
  await secondClient(dir, async (other) => {
    const two = await open(other)
    await expect(two.locator('.tile-request')).toContainText('Ready to review · Gallery.html')
  })
  await expect(row).toHaveCount(0)
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('a failed page update cannot pause a replacement pin with the same path and job on retry', async ({
  hq: { page, server, dir },
}) => {
  const first = { ...pin(dir, 'Calendar'), jobId: 'studio-0' }
  const second = { ...pin(dir, 'Summary', 'atlas'), jobId: 'studio-0' }
  await writeFile(second.value, '<h1>Studio summary</h1>')
  server.threads.get(second.sessionId)!.push({ role: 'assistant', text: 'MEDIA: ' + second.value, row_id: 2 })
  server.jobs.set('atlas', [{ ...server.jobs.get('jasper')![0] }])
  const data = dashboard(server, [first, second])
  const answer = server.answer.bind(server)
  let fail = true
  server.answer = (profile, method, params) => {
    if (fail && profile === 'atlas' && method === 'cron.manage' && params.action === 'pause')
      return { success: false, error: 'Fictional schedule outage' }
    return answer(profile, method, params)
  }
  await jasper(page)
  const tiles = await open(page)
  const review = async () => {
    await button(tiles, 'Page options').click()
    await menu(page, 'Page updates').click()
  }
  await review()
  const updates = page.locator('.tile-updates')
  await button(updates, 'Pause page (2)').click()
  await button(updates, 'Pause updates').click()
  await expect(updates).toContainText('1 of 2 updated.')
  await expect(updates).toContainText('Fictional schedule outage')
  const operations = () =>
    server.calls
      .filter((c) => c.method === 'cron.manage' && c.params.action !== 'list')
      .map((c) => [c.profile, c.params.action])
  const attempted = [
    ['jasper', 'pause'],
    ['atlas', 'pause'],
  ]
  expect(operations()).toEqual(attempted)
  fail = false
  await secondClient(dir, async (other) => {
    // This client replaces the pin, keeping its native profile/path id and the same job link.
    const saved = await other.evaluate(async ({ profile, value, id, sessionId, jobId }) => {
      await window.hq.call('history', { profile, sid: sessionId, cursor: '' })
      const { at } = await window.hq.call('tiles', { action: 'list' })
      const removed = await window.hq.call('tiles', { action: 'unpin', id, at })
      const added = await window.hq.call('tiles', {
        action: 'pin',
        profile,
        value,
        sessionId,
        link: false,
        page: 'main',
        size: 'small',
        title: 'Summary',
        at: removed.at,
      })
      return window.hq.call('tiles', { action: 'job', id, jobId, at: added.at })
    }, second)
    expect(saved.pins[0]).toMatchObject({ id: second.id, jobId: second.jobId, sessionId: second.sessionId })
    expect(data().pins[0].pinnedAt).not.toBe(second.pinnedAt)
  })
  await button(updates, 'Retry failed updates (1)').click()
  await button(updates, 'Pause updates').click()
  await expect(updates).toContainText('linked job changed')
  expect(operations()).toEqual(attempted)
  expect(server.jobs.get('atlas')![0].enabled).toBe(true)
  await page.keyboard.press('Escape')
  await button(tiles, 'Refresh tiles').click()
  await review()
  await button(updates, 'Pause page (1)').click()
  await button(updates, 'Pause updates').click()
  await expect(button(updates, 'Resume page (2)')).toBeVisible()
  expect(operations()).toEqual([...attempted, ['atlas', 'pause']])
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('Favorites refreshes approved dashboard cards at several sizes and respects gateway and pin identity', async ({
  hq: { app, page, server, dir, resize },
}) => {
  const report = pin(dir, 'Print')
  const data = dashboard(server, [report])
  await writeFile(report.value, '<strong>Proof one</strong><script>throw Error("offline")</script>')
  await allowSyncedTiles(app, [report.value])
  await jasper(page)
  await resize(1440, 900)
  const sizes = ['small', 'wide', 'large'] as const
  const cards = sizes.map((size) => ({
    ...createAction('dashboard-tile', 'main', 'jasper'),
    name: size + ' report',
    pin: report.id,
    size,
  }))
  const foreign = {
    ...createAction('dashboard-tile', 'main', 'jasper'),
    name: 'Different account',
    pin: report.id,
    gatewayId: 'elsewhere',
  }
  await page.evaluate(
    (tiles) => {
      const settings = JSON.parse(localStorage.getItem('hq.settings')!)
      localStorage.setItem('hq.settings', JSON.stringify({ ...settings, quickBoard: { tiles, pages: [] } }))
    },
    [...cards, foreign],
  )
  await page.reload()
  const favorites = page.getByRole('main', { name: 'Favorites' })
  const card = (name: string) => favorites.getByRole('article', { name, exact: true })
  async function openFavorites() {
    await button(page.locator('.place-bar'), 'More').click()
    await button(page.getByRole('group', { name: 'More destinations' }), 'Favorites').click()
    await expect(favorites).toBeVisible()
  }
  await openFavorites()
  await expect(card(foreign.name)).toContainText('another gateway')
  await expect(favorites.locator('iframe')).toHaveCount(0)
  await button(card(cards[0].name), 'Review preview in Tiles').click()
  const tiles = page.locator('.tiles-workspace')
  await button(tiles, 'Show preview for Print').click()
  await expect(tiles.frameLocator('iframe').locator('strong')).toHaveText('Proof one')
  await openFavorites()
  async function reviewed(text: string) {
    for (const { size, name } of cards) {
      const item = card(name)
      await item.scrollIntoViewIfNeeded()
      await expect(item).toHaveAttribute('data-size', size)
      await expect(item.frameLocator('iframe').locator('strong')).toHaveText(text)
      await expect(item.frameLocator('iframe').locator('script')).toHaveCount(0)
    }
    await expect(card(foreign.name).locator('iframe')).toHaveCount(0)
  }
  await reviewed('Proof one')
  await writeFile(report.value, '<strong>Proof two</strong>')
  await button(favorites, 'Refresh cards').click()
  await reviewed('Proof two')
  data().pins = []
  await button(favorites, 'Refresh cards').click()
  for (const { name } of cards) await expect(card(name)).toContainText('Tile unavailable')
  await expect(favorites.locator('iframe')).toHaveCount(0)
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test.describe('Tiles with the disposable local scheduler', () => {
  test.use({ withAgent: true })
  test('create and edit a schedule for the owning Bot, review a run and stage failure recovery without sending', async ({
    hq: { page, server, dir },
  }) => {
    test.skip(!localSource(), 'Requires the installed Hermes scheduler')
    test.setTimeout(120000)
    const report = pin(dir, 'Exhibition', 'atlas')
    await writeFile(report.value, '<h2>Exhibition</h2>')
    const board = dashboard(server, [report])
    await jasper(page)
    await page.locator('#composer').fill('Studio notes to keep')
    const tiles = await open(page)
    await button(tiles, 'Options for Exhibition').click()
    await menu(page, 'Schedule updates').click()
    const updates = page.locator('.tile-updates')
    await button(updates, 'New schedule').click()
    const editor = updates.locator('.job-editor')
    const time = editor.getByLabel('Time', { exact: true })
    await expect(editor.getByLabel('Instructions for Atlas')).toHaveValue(/Exhibition\.html/)
    await expect(
      editor
        .getByRole('group', { name: 'Send Results To' })
        .getByRole('checkbox', { name: 'Run History Only' }),
    ).toBeChecked()
    await expect(time).toHaveValue('08:00')
    await time.fill('09:45')
    await button(editor, 'Create job').click()
    const timeout = { timeout: 42000 }
    await expect(updates).toHaveCount(0, timeout)
    const id = board().pins[0].jobId
    expect(id).toBeTruthy()
    const read = () =>
      page.evaluate(
        async (id) => (await window.hq.call('jobDetails', { profile: 'atlas', id, action: 'get' })).job,
        id,
      )
    const job = await read()
    expect(job).toMatchObject({ name: 'Refresh Exhibition', deliver: 'local', schedule: '45 9 * * *' })
    // The fixture's RPC listing is separate from the disposable profile on disk.
    server.jobs.set('atlas', [
      {
        ...job,
        job_id: id,
        enabled: true,
        state: 'scheduled',
        last_status: 'error',
        last_error: 'Fixture source unavailable',
      },
    ])
    await button(tiles, 'Refresh tiles').click()
    await button(tiles, 'Review schedule for Exhibition').click()
    await expect(updates).toContainText('Fixture source unavailable')
    await button(updates, 'Run history').click()
    await expect(updates).toContainText('No runs yet.', timeout)
    await button(updates, 'Update now').click()
    await expect(updates).toContainText('Run this job now?')
    await button(updates, 'Cancel').click()
    await button(updates, 'Edit schedule').click()
    await expect(time).toHaveValue('09:45', timeout)
    await time.fill('10:15')
    await button(editor, 'Save changes').click()
    await expect(editor).toHaveCount(0, timeout)
    expect(await read()).toEqual({ ...job, schedule: '15 10 * * *' })
    expect(board().pins[0].jobId).toBe(id)
    await button(updates, 'Ask Bot to fix').click()
    await expect(page.locator('#composer')).toHaveValue(/Investigate the latest failure.*Exhibition\.html/)
    await jasper(page)
    await expect(page.locator('#composer')).toHaveValue('Studio notes to keep')
    expect(
      server.calls.filter(
        (c) => c.method === 'prompt.submit' || (c.method === 'cron.manage' && c.params.action !== 'list'),
      ),
    ).toEqual([])
  })
})

test('reviewed in-place changes follow the matching Bot chat and retain the original pin', async ({
  hq: { app, page, dir, server },
}) => {
  const source = { ...pin(dir, 'Editorial', 'atlas'), size: 'banner' as const, version: 4 }
  await writeFile(source.value, '<p>First draft</p>')
  const board = dashboard(server, [source])
  await allowSyncedTiles(app, [source.value])
  await jasper(page)
  await page.locator('#composer').fill('Keep my Jasper notes')
  const tiles = await open(page)
  await button(tiles, 'Show preview for Editorial').click()
  await expect(tiles.frameLocator('iframe').locator('p')).toHaveText('First draft')
  const keys = await page.evaluate(
    async () => (await window.hq.call('tiles', { action: 'list' })).previewKeys,
  )
  const request: TileWorkItem = {
    id: randomUUID(),
    profile: 'atlas',
    kind: 'change',
    page: 'main',
    size: 'banner',
    sid: 'atlas-revision',
    at: Date.now(),
    sourceKey: keys[source.id],
  }
  const work = submitted(server, request, source.value)
  await button(tiles, 'Refresh tiles').click()
  const row = tiles.locator('.tile-request')
  await expect(row).toContainText('Tile change · Atlas')
  await expect(row).toContainText('Ready to review')
  await writeFile(source.value, '<p>Revised draft</p>')
  await button(row, 'Refresh tile').click()
  await expect(tiles.frameLocator('iframe').locator('p')).toHaveText('Revised draft')
  await expect.poll(() => work().open).toEqual([])
  expect(board().pins).toHaveLength(1)
  // The changed design is kept beside the move, and this tile had no history yet.
  await expect.poll(() => board().pins[0].version).toBe(1)
  expect(board().pins[0]).toMatchObject({
    ...source,
    version: 1,
    sessionId: request.sid,
    sessionTitle: expect.any(String),
    chatAt: expect.any(Number),
  })
  await button(tiles, 'Options for Editorial').click()
  await menu(page, 'Show in chat').click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await jasper(page)
  await expect(page.locator('#composer')).toHaveValue('Keep my Jasper notes')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})
