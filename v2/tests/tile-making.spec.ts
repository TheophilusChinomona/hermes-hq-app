import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, jasper, test, type Fixture } from './support/fixture'

const pins = 'hermes-hq-sync.pins'
async function tilesPage(page: Page) {
  await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tiles', exact: true })
    .click()
  return page.locator('.tiles-workspace')
}
const asks = (server: Fixture) => server.calls.filter((c) => c.method === 'prompt.submit')
const work = (server: Fixture) => server.profiles[0].ui_meta['hermes-hq-sync.tileRequests']?.data

test('HTML with updates is made, scheduled and pinned by the Bot without a draft', async ({
  hq: { page, server, dir },
}, info) => {
  const path = join(dir, 'Milestones.html')
  await writeFile(path, '<h1>Three milestones</h1>')
  server.profiles[0].ui_meta[pins] = {
    v: 1,
    at: 3,
    data: {
      pins: [],
      pages: [
        { id: 'main', name: 'Main' },
        { id: 'plans', name: 'Plans' },
      ],
    },
  }
  await jasper(page)
  await page.locator('#composer').fill('Keep this draft')
  const tiles = await tilesPage(page)
  await tiles.getByRole('button', { name: 'Add Tile' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add Tile' })
  await sheet.getByLabel('What should this tile show?').fill('hold project milestones')
  await sheet.getByRole('button', { name: 'Jasper', exact: true }).click()
  await expect(sheet.getByLabel('Tile updates')).toHaveCount(0)
  await sheet.getByLabel('Tile format').selectOption('scheduled')
  await sheet.getByLabel('Tile updates').selectOption({ label: 'Every Hour' })
  await sheet.getByLabel('Tile page').selectOption('plans')
  await sheet.getByLabel('Tile size').selectOption('medium')
  await expect(sheet).toContainText('creates and pins a scheduled HTML tile')
  await page.screenshot({ path: info.outputPath('new-tile.png'), scale: 'css' })
  await sheet.getByRole('button', { name: 'Make', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect.poll(() => asks(server).length).toBe(1)
  const call = asks(server)[0]
  expect(call.params.text).toContain('running hourly (cron: 0 * * * *)')
  expect(call.params.text).toContain('Medium (2×1 wide)')
  const sid = call.params.session_id
  expect(sid).not.toBe('jasper-main')
  const row = tiles.locator('.tile-request')
  await expect(row).toContainText('hold project milestones')
  await expect(row.getByRole('button', { name: 'Stop' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('making.png'), scale: 'css' })
  await expect.poll(() => work(server)?.open.length).toBe(1)
  expect(JSON.stringify(work(server))).not.toContain('milestones')
  // It pins even when Tiles is not on screen.
  await page.locator('.place-bar').getByRole('button', { name: 'Chat' }).click()
  await expect(page.locator('#composer')).toHaveValue('Keep this draft')
  server.complete('jasper', 'Updated hourly.\n\nMEDIA:' + path, sid)
  await expect
    .poll(() => server.profiles[0].ui_meta[pins].data.pins[0]?.value, { timeout: 20_000 })
    .toBe(path)
  expect(server.profiles[0].ui_meta[pins].data.pins[0]).toMatchObject({
    size: 'medium',
    page: 'plans',
    sessionId: sid,
  })
  await expect.poll(() => work(server).open.length).toBe(0)
  await tilesPage(page)
  await expect(row).toHaveCount(0)
  await tiles.getByRole('button', { name: 'Plans' }).click()
  await expect(tiles.frameLocator('iframe').locator('h1')).toHaveText('Three milestones')
})

test('a tile changes in the background, is drawn again, and a question or a problem opens its chat', async ({
  hq: { page, server, dir },
}, info) => {
  const path = join(dir, 'Workshop.html')
  await writeFile(path, '<h1>First plan</h1>')
  const pin = {
    id: 'jasper\u001f' + path,
    title: 'Workshop',
    profile: 'jasper',
    kind: 'file',
    value: path,
    label: 'Workshop.html',
    sessionId: 'jasper-main',
    sessionTitle: 'Studio chat',
    pinnedAt: 1,
  }
  server.profiles[0].ui_meta[pins] = {
    v: 1,
    at: 3,
    data: { pins: [pin], pages: [{ id: 'main', name: 'Main' }] },
  }
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = '[Workshop](' + path + ')'
  await jasper(page)
  const tiles = await tilesPage(page)
  await tiles.getByRole('button', { name: 'Show preview for Workshop' }).click()
  const shown = tiles.frameLocator('iframe').locator('h1')
  await expect(shown).toHaveText('First plan')
  const change = async () => {
    await tiles.getByRole('button', { name: 'Options for Workshop' }).click()
    await page.getByRole('menuitem', { name: 'Change with Bot' }).click()
    return page.getByRole('dialog', { name: 'Change with Bot' })
  }
  const sheet = await change()
  await sheet.getByLabel('What Should Change?').fill('hold the totals')
  await sheet.getByRole('button', { name: 'Bar Chart' }).click()
  await expect(sheet.getByLabel('What Should Change?')).toHaveValue('hold the totals, make it a bar chart')
  await page.screenshot({ path: info.outputPath('change-tile.png'), scale: 'css' })
  await sheet.getByRole('button', { name: 'Change', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(tiles.locator('.dashboard-tile')).toContainText('Jasper is changing it…')
  await expect.poll(() => asks(server).length).toBe(1)
  const sid = asks(server)[0].params.session_id
  await tiles.getByRole('button', { name: 'Options for Workshop' }).click()
  await expect(page.getByRole('menuitem', { name: 'Changing…' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('changing.png'), scale: 'css' })
  await page.keyboard.press('Escape')
  await writeFile(path, '<h1>Bar chart</h1>')
  server.complete('jasper', 'It is a bar chart now.\n\nMEDIA:' + path, sid)
  await expect(shown).toHaveText('Bar chart', { timeout: 20_000 })
  await expect(tiles.locator('.tile-request')).toHaveCount(0)
  await expect(tiles.locator('.dashboard-tile')).not.toContainText('is changing it')
  await expect.poll(() => server.profiles[0].ui_meta[pins].data.pins[0].sessionId).toBe(sid)
  expect(server.profiles[0].ui_meta[pins].data.pins).toHaveLength(1)

  const again = await change()
  await again.getByLabel('What Should Change?').fill('hold last month')
  await again.getByRole('button', { name: 'Change', exact: true }).click()
  await expect.poll(() => asks(server).length).toBe(2)
  const next = asks(server)[1].params.session_id
  server.complete('jasper', 'Which month should I compare with?', next)
  const row = tiles.locator('.tile-request')
  await expect(row).toContainText('Jasper Needs You', { timeout: 30_000 })
  await expect(row).toContainText('didn’t say the change is done')
  await page.screenshot({ path: info.outputPath('needs-you.png'), scale: 'css' })
  await row.getByRole('button', { name: 'Open Chat' }).click()
  await expect(page.getByText('Which month should I compare with?')).toBeVisible()
})

test('a changed tile keeps its version before it moves to the new chat, once and without a false error', async ({
  hq: { app, page, server, dir },
}) => {
  const path = join(dir, 'Prices.html')
  await writeFile(path, '<h1>Old table</h1>')
  server.profiles[0].ui_meta[pins] = {
    v: 1,
    at: 3,
    data: {
      pages: [{ id: 'main', name: 'Main' }],
      pins: [
        {
          id: 'jasper\u001f' + path,
          title: 'Prices',
          profile: 'jasper',
          kind: 'file',
          value: path,
          label: 'Prices.html',
          sessionId: 'jasper-main',
          sessionTitle: 'Studio chat',
          pinnedAt: 1,
        },
      ],
    },
  }
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = '[Prices](' + path + ')'
  await jasper(page)
  // A gateway's files take many round trips to read. The tile must not change under them.
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, key: string, payload: { action?: string }) => Promise<unknown>
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
    const call = handlers.get('hq:call')!
    const log: string[] = ((globalThis as typeof globalThis & { tileLog: string[] }).tileLog = [])
    handlers.set('hq:call', async (event, key, payload) => {
      const step =
        key === 'tileVersions' && payload.action === 'keep'
          ? 'keep'
          : key === 'tiles' && payload.action === 'chat'
            ? 'chat'
            : ''
      if (step) log.push(step + ' starts')
      if (step === 'keep') await new Promise((done) => setTimeout(done, 800))
      const result = await call(event, key, payload)
      if (step) log.push(step + ' ends')
      return result
    })
  })
  const log = () => app.evaluate(() => (globalThis as typeof globalThis & { tileLog: string[] }).tileLog)
  const tiles = await tilesPage(page)
  await tiles.getByRole('button', { name: 'Show preview for Prices' }).click()
  await tiles.getByRole('button', { name: 'Options for Prices' }).click()
  await page.getByRole('menuitem', { name: 'Change with Bot' }).click()
  const sheet = page.getByRole('dialog', { name: 'Change with Bot' })
  await sheet.getByLabel('What Should Change?').fill('hold it as a chart')
  await sheet.getByRole('button', { name: 'Change', exact: true }).click()
  await expect.poll(() => asks(server).length).toBe(1)
  await expect.poll(async () => (await log()).filter((s) => s === 'keep ends').length).toBeGreaterThan(0)
  await expect.poll(async () => (await log()).at(-1)).toBe('keep ends')
  const before = (await log()).length
  await writeFile(path, '<h1>New chart</h1>')
  server.complete('jasper', 'Done.\n\nMEDIA:' + path, asks(server)[0].params.session_id)
  await expect(page.locator('.toast')).toContainText('Prices Changed', { timeout: 20_000 })
  expect((await log()).slice(before)).toEqual(['keep starts', 'keep ends', 'chat starts', 'chat ends'])
  const history = JSON.parse(await readFile(join(dir, 'Prices.versions', 'versions.json'), 'utf8')) as {
    versions: { kind: string; what?: string }[]
  }
  expect(history.versions).toMatchObject([{ kind: 'first' }, { kind: 'changed', what: 'hold it as a chart' }])
})

test('a refused ask stays in the sheet', async ({ hq: { page, server } }) => {
  await jasper(page)
  const tiles = await tilesPage(page)
  await tiles.getByRole('button', { name: 'Add Tile' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add Tile' })
  await sheet.getByLabel('What should this tile show?').fill('Weekly notes')
  await sheet.getByLabel('Tile format').selectOption('scheduled')
  server.failNext = true
  await sheet.getByRole('button', { name: 'Make', exact: true }).click()
  await expect(sheet.getByRole('alert')).toContainText('Please try again')
  await expect(sheet.getByLabel('What should this tile show?')).toHaveValue('Weekly notes')
  await expect(tiles.locator('.tile-request')).toHaveCount(0)
})
