import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { nativeImageSize } from './support/picture'
import { test, expect, jasper } from './support/fixture'
import { widgetKey } from '../src/shared/tileWidgets'

test.skip(process.platform !== 'darwin', 'Requires Mac')
test.use({ withMacServices: true })

test('a tile is added to the desktop, drawn at its widget’s size in both looks, and opens from it', async ({
  hq: { app, page, server, dir },
}, info) => {
  const value = join(dir, 'linen.html')
  const pin = 'jasper\u001f' + value
  const write = (words: string) =>
    writeFile(
      value,
      `<!doctype html><title>Linen</title><style>body{color-scheme:light dark;background:Canvas;color:CanvasText;font:24px system-ui}</style><h1>${words}</h1><script>document.body.textContent='ran'</script>`,
    )
  await write('12 swatches')
  server.profiles[0].ui_meta['hermes-hq-sync.pins'] = {
    v: 1,
    at: Date.now(),
    by: 'Phone',
    data: {
      pages: [{ id: 'main', name: 'Main' }],
      pins: [
        {
          id: pin,
          profile: 'jasper',
          kind: 'file',
          value,
          label: 'linen.html',
          title: 'Linen order',
          sessionId: '',
          sessionTitle: '',
          pinnedAt: 1,
          size: 'small',
          page: 'main',
        },
        {
          id: 'jobs',
          profile: 'jasper',
          kind: 'file',
          value: join(dir, 'jobs.tile.json'),
          label: 'jobs.tile.json',
          title: 'Stock',
          sessionId: '',
          sessionTitle: '',
          pinnedAt: 1,
          size: 'small',
          page: 'main',
        },
        {
          id: 'chart',
          profile: 'jasper',
          kind: 'file',
          value: join(dir, 'chart.html'),
          label: 'chart.html',
          title: 'Chart',
          sessionId: '',
          sessionTitle: '',
          pinnedAt: 1,
          size: 'small',
          page: 'main',
        },
      ],
    },
  } as never
  await writeFile(
    join(dir, 'chart.html'),
    `<!doctype html><html><body style="margin:0;background:#123"><canvas width="400" height="400"></canvas><script>
    const c = document.querySelector('canvas').getContext('2d'); c.fillStyle = '#e33'; c.fillRect(20, 20, 120, 120)</script></body></html>`,
  )
  await writeFile(
    join(dir, 'jobs.tile.json'),
    JSON.stringify({
      cards: [
        { kind: 'metric', title: 'Rolls', value: '48', change: '+6', tone: 'good', points: [3, 5, 4, 8] },
      ],
    }),
  )
  await app.evaluate(({ dialog }) => {
    const asked = globalThis as unknown as { asked: number }
    asked.asked = 0
    dialog.showMessageBox = (async () => {
      asked.asked++
      return { response: 1, checkboxChecked: false }
    }) as never
  })
  await jasper(page)
  const folder = join(dir, 'widgets')
  const pictures = async () =>
    (await readdir(join(folder, 'pictures')).catch(() => [])).filter((name) => name.endsWith('.jpg')).sort()
  await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tiles', exact: true })
    .click()
  expect(await pictures()).toEqual([])
  await page.getByRole('button', { name: /Options for Linen order|Linen order options/ }).click()
  await page.getByRole('menuitem', { name: 'Add to Desktop…' }).click()
  const guide = page.getByRole('dialog', { name: 'Add to Desktop' })
  await expect(guide).toContainText('“Linen order” on Your Desktop')
  await expect(guide).toContainText(
    'Control-click the new widget, choose Edit “Tile”, and choose “Linen order”.',
  )
  await page.screenshot({ path: info.outputPath('guide.png') })
  await guide.getByRole('button', { name: 'Done' }).click()
  await expect.poll(async () => (await pictures()).length, { timeout: 20000 }).toBe(6)
  const index = JSON.parse(await readFile(join(folder, 'index.json'), 'utf8'))
  expect(index).toMatchObject({
    state: 'live',
    tiles: [
      { name: 'Linen order', bot: 'Jasper', main: true },
      { name: 'Stock', off: true },
      { name: 'Chart', off: true },
    ],
  })
  expect(JSON.stringify(index)).not.toContain('linen.html')
  const id: string = index.tiles[0].id
  expect(id.split('.')[1]).toBe(widgetKey(pin))
  const read = (family: string, look: string) =>
    readFile(join(folder, 'pictures', `${id}.${family}.${look}.jpg`))
  expect(nativeImageSize(await read('medium', 'l'))).toEqual([728, 340])
  const [light, dark] = await Promise.all([read('large', 'l'), read('large', 'd')])
  await mkdir(info.outputPath(), { recursive: true })
  await copyFile(join(folder, 'pictures', `${id}.large.l.jpg`), info.outputPath('light.jpg'))
  await copyFile(join(folder, 'pictures', `${id}.large.d.jpg`), info.outputPath('dark.jpg'))
  expect(light.equals(dark)).toBe(false)
  expect(await app.evaluate(() => (globalThis as unknown as { asked: number }).asked)).toBe(1)
  // HQ's own cards are drawn as well, once their preview is on.
  await page.getByRole('button', { name: 'Show previews' }).click()
  await expect.poll(async () => (await pictures()).length, { timeout: 20000 }).toBe(18)
  const stock: string = index.tiles[1].id
  await copyFile(join(folder, 'pictures', `${stock}.medium.d.jpg`), info.outputPath('card.jpg'))
  await copyFile(join(folder, 'pictures', `${index.tiles[2].id}.small.l.jpg`), info.outputPath('chart.jpg'))
  // A page that changed is drawn again.
  await write('40 swatches')
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('hq-tile-refresh', { detail: 'x' })))
  await expect.poll(async () => (await read('large', 'l')).equals(light), { timeout: 20000 }).toBe(false)
  const reloads = await app.evaluate(
    () =>
      (globalThis as unknown as { macAttempts: { action: string }[] }).macAttempts.filter(
        (entry) => entry.action === 'reloadWidgets',
      ).length,
  )
  expect(reloads).toBeGreaterThan(1)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'Chat', exact: true })
    .click()
  await expect(page.locator('.tiles-workspace')).toHaveCount(0)
  const [account, key] = id.split('.')
  await app.evaluate(
    ({ app }, url) => app.emit('open-url', { preventDefault() {} } as Electron.Event, url),
    `hermes://widget/tile?id=${key}&account=${account}`,
  )
  await expect(page.getByRole('dialog', { name: 'Linen order' })).toBeVisible()
  await expect(
    page.getByRole('dialog', { name: 'Linen order' }).getByRole('button', { name: 'Add to Desktop…' }),
  ).toBeVisible()
})
